/**
 * Notification Service for 15-Minute 23 EMA / 50 EMA Crossover Alert System
 * Supports Telegram Bot API, SMTP Email (Nodemailer), and Audit Logging.
 */

import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { formatTelegramSignal, sendTelegram, signalAlertTiming, type TelegramSignalSource } from './telegramAlertTransport.js';
import { dbEngine } from '../db.js';
import {dispatchClaimedNotification,readNotificationDeliveryState} from './notificationDeliveryLedger.js';
import { Ema15mSignal, EmaNotificationLog, EmaNotificationSettings } from '../../types.js';

export class NotificationService {
  private static instance: NotificationService | null = null;
  private mailTransporter: ReturnType<typeof nodemailer.createTransport> | null = null;

  private constructor() {
    this.initMailTransporter();
  }

  public static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService();
    }
    return NotificationService.instance;
  }

  private initMailTransporter(): void {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT) || 465;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (host && user && pass) {
      try {
        this.mailTransporter = nodemailer.createTransport({
          host,
          port,
          secure: port === 465,
          requireTLS:port!==465,
          connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,
          auth: { user, pass }
        });
      } catch (err) {
        console.warn('[NOTIF SERVICE] Failed to initialize mail transporter.');
      }
    }
  }

  /**
   * Dispatches alerts for a newly confirmed 15m EMA crossover signal
   */
  public async dispatchSignalAlerts(signal: Ema15mSignal, userId?: string | null, source: TelegramSignalSource = 'UNKNOWN'): Promise<{
    telegram: 'SUCCESS' | 'FAILED' | 'SKIPPED';
    email: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  }> {
    const scope=userId||signal.userId||'GLOBAL';
    const results:{telegram:'SUCCESS'|'FAILED'|'SKIPPED';email:'SUCCESS'|'FAILED'|'SKIPPED'}={telegram:'SKIPPED',email:'SKIPPED'};
    if(signal.userId&&signal.userId!==scope)return results;
    const settings=scope==='GLOBAL'?dbEngine.getEmaNotificationSettings():dbEngine.getExplicitAlertDestinations(scope);
    if(!settings)return results;
    let db;
    try{db=dbEngine.getRawDatabase();}catch{return {telegram:'FAILED',email:'FAILED'};}
    // Channels fail independently. The claim is durable before a transport call.
    // An unknown acknowledgement is never auto-retried after restart.
    await Promise.all([
      (async()=>{
        if(!settings.telegramEnabled)return;
        if(!settings.telegramChatId||!settings.telegramBotToken)return;
        results.telegram=await dispatchClaimedNotification(db,{scope,signalId:signal.id,channel:'TELEGRAM'},
          ()=>this.sendTelegramAlert(signal,settings.telegramBotToken!,settings.telegramChatId!,source));
      })(),
      (async()=>{
        if(!settings.emailEnabled||!settings.emailAddress)return;
        results.email=await dispatchClaimedNotification(db,{scope,signalId:signal.id,channel:'EMAIL'},
          ()=>this.sendEmailAlert(signal,settings.emailAddress!,source));
      })()
    ]);
    // Re-read persisted acknowledgement rather than allowing a duplicate
    // blocked call to downgrade an already accepted channel.
    if(settings.telegramEnabled&&readNotificationDeliveryState(db,{scope,signalId:signal.id,channel:'TELEGRAM'})==='ACCEPTED')results.telegram='SUCCESS';
    if(settings.emailEnabled&&readNotificationDeliveryState(db,{scope,signalId:signal.id,channel:'EMAIL'})==='ACCEPTED')results.email='SUCCESS';
    const overallStatus=(results.telegram==='SUCCESS'||results.email==='SUCCESS')&&
      (!settings.telegramEnabled||results.telegram==='SUCCESS')&&(!settings.emailEnabled||results.email==='SUCCESS')?'DELIVERED':
      results.telegram==='SUCCESS'||results.email==='SUCCESS'?'PARTIAL':
      results.telegram==='FAILED'||results.email==='FAILED'?'FAILED':'SKIPPED';
    // Existing signal summary is global, not a per-recipient delivery ledger.
    if(scope==='GLOBAL'||signal.userId===scope)dbEngine.updateEmaSignalNotificationStatus(signal.id,overallStatus);

    return results;
  }

  /**
   * Formats and sends message to Telegram Bot
   */
  public async sendTelegramAlert(signal: Ema15mSignal, botToken: string, chatId: string, source: TelegramSignalSource = 'UNKNOWN'): Promise<boolean> {
    const attempted = Date.now();
    const timing = signalAlertTiming(signal, attempted);
    const result = await sendTelegram(botToken, chatId, formatTelegramSignal(signal, source, attempted));
    dbEngine.logEmaNotification({
      id: 'tg-' + randomUUID(), signalId: signal.id, channel: 'TELEGRAM',
      status: result.ok ? 'SUCCESS' : 'FAILED',
      attemptedAt: new Date(attempted).toISOString(),
      errorMessage: result.ok ? undefined : result.code,
      payload: { ...timing, source, transport: result }
    });
    if (!result.ok) console.warn('[NOTIF SERVICE] Telegram dispatch:', result.code);
    return result.ok;
  }

  /**
   * Formats and sends email notification
   */
  public async sendEmailAlert(signal:Ema15mSignal,recipientEmail:string,source:TelegramSignalSource='UNKNOWN',testOnly=false):Promise<boolean>{
    if(!this.mailTransporter)this.initMailTransporter();
    const attemptedAt=new Date().toISOString();
    const valid=typeof recipientEmail==='string'&&recipientEmail.length<=254&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipientEmail);
    let accepted=false;
    try{
      if(!valid||!this.mailTransporter)throw Error('SMTP configuration unavailable');
      const text=testOnly?'EMAIL CONNECTIVITY TEST — NOT A TRADING SIGNAL\nServer time: '+attemptedAt:formatTelegramSignal(signal,source);
      const info=await this.mailTransporter.sendMail({from:process.env.SMTP_FROM||process.env.SMTP_USER,to:recipientEmail,
        subject:testOnly?'EMA email connectivity test — NOT A TRADING SIGNAL':'EMA 15-minute crossover observation',text});
      accepted=Array.isArray(info?.accepted)&&info.accepted.length===1&&
        String(info.accepted[0]).toLowerCase()===recipientEmail.toLowerCase()&&Array.isArray(info.rejected)&&info.rejected.length===0;
    }catch{accepted=false;}
    dbEngine.logEmaNotification({id:'em-'+randomUUID(),signalId:signal.id,channel:'EMAIL',status:accepted?'SUCCESS':'FAILED',
      attemptedAt,errorMessage:accepted?undefined:'SMTP_ACCEPTANCE_UNCONFIRMED',
      payload:{source,testOnly,transport:accepted?'SMTP_ACCEPTED_NOT_DEVICE_DELIVERY':'UNCONFIRMED'}});
    return accepted;
  }

  /**
   * Test notification utility for checking user settings
   */
  public async testNotification(
    channel: 'TELEGRAM' | 'EMAIL',
    target?: string,
    botTokenInput?: string
  ): Promise<{ success: boolean; message: string }> {
    const dummySignal: Ema15mSignal = {
      id: `test-signal-${Date.now()}`,
      instrument: 'NIFTY',
      timeframe: '15m',
      signalType: 'BULLISH',
      price: 24150.75,
      ema23: 24120.50,
      ema50: 24095.10,
      emaDifference: 25.40,
      candleTimestamp: new Date().toISOString(),
      signalConfirmedAt: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };

    const currentSettings = dbEngine.getEmaNotificationSettings();

    if (channel === 'TELEGRAM') {
      const botToken = botTokenInput || currentSettings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
      const chatId = target || currentSettings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
      if (!botToken || !chatId) {
        return {
          success: false,
          message: !botToken && !chatId
            ? 'Both Telegram Bot Token and Chat ID are missing. Enter them in the settings dialog.'
            : !botToken
              ? 'Telegram Bot Token is missing. Enter your Bot Token from @BotFather.'
              : 'Telegram Chat ID is missing. Enter your numeric Chat ID or channel username.'
        };
      }
      const result = await sendTelegram(botToken, chatId, '🧪 TELEGRAM CONNECTIVITY TEST — NOT A TRADING SIGNAL\nServer time: ' + new Date().toISOString());
      return {
        success: result.ok,
        message: result.ok
          ? 'Telegram accepted the test message in ' + result.elapsedMs + ' ms. Check the destination chat; device delivery is not confirmed.'
          : 'Telegram test failed: ' + result.code + ' (' + result.elapsedMs + ' ms).' +
            (result.retryAfterSeconds !== undefined ? ' Retry after ' + result.retryAfterSeconds + 's.' : '')
      };
    } else {
      const email = target || currentSettings.emailAddress || process.env.SMTP_USER;
      if (!email) {
        return { success: false, message: 'No target email address provided. Please enter a valid recipient email.' };
      }
      const ok = await this.sendEmailAlert(dummySignal, email, 'MOCK', true);
      return {
        success: ok,
        message: ok
          ? 'SMTP accepted the test message; mailbox/device delivery is not confirmed.'
          : 'Failed to send test email. Please check your recipient email address and ensure SMTP is accessible.'
      };
    }
  }
  /**
   * Sends an arbitrary formatted message to the configured Telegram bot & chat
   */
  public async sendDirectTelegramMessage(text: string, customBotToken?: string, customChatId?: string): Promise<boolean> {
    const settings = dbEngine.getEmaNotificationSettings();
    const botToken = customBotToken || settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const chatId = customChatId || settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;

    if (!botToken || !chatId) {
      return false;
    }

    const result = await sendTelegram(botToken, chatId, text, true);
    if (!result.ok) console.warn('[NOTIF SERVICE] Direct Telegram dispatch:', result.code);
    return result.ok;
  }
}

export const globalNotificationService = NotificationService.getInstance();
