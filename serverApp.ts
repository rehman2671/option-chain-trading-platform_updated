import {installPaperBreachWorker} from './src/server/engine/ema15m/paperBreachIncidentWorker.js';
/**
 * Option Chain Trading Platform - Full Stack Express Server
 * Serves deterministic option math engine, margin/basket execution API,
 * auto-indexed SQLite database, and Gemini AI narration layer.
 */

import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import path from 'path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { dbEngine } from './src/server/db.js';
import { globalMarketFeed } from './src/server/engine/marketFeed.js';
import { activeProvider } from './src/server/engine/providers/index.js';
import {installNativePaperObservationWorker} from './src/server/engine/ema15m/nativePaperObservationWorker.js';
import type {NativePaperQuoteProvider} from './src/server/engine/ema15m/nativePaperObservationArchive.js';
import { calculateOrderAndBasketMargin } from './src/server/engine/marginEngine.js';
import {paperId,paperPremium,paperReason,updateOwnedPaperRisk,validManualPaperLeg} from './src/server/engine/paperManualMutation.js';
import {manualPaperSnapshotExpiry} from './src/server/engine/manualPaperMtmEvidence.js';
import {applyVerifiedManualPaperMark,applyVerifiedManualPaperGroup} from './src/server/engine/verifiedManualPaperMark.js';
import {readBoundedPaperMtmPage} from './src/server/engine/boundedPaperMtmPage.js';
import {pruneOrphanPaperMarkWatermarks} from './src/server/engine/paperMarkWatermarkMaintenance.js';
import {deliverManualPaperReviews,inspectOwnerPaperReviewReceipts,readOwnerPaperReviewLedger,backfillOwnerModeledPaperReviews,inspectOwnerModeledReviewCoverage} from './src/server/engine/manualPaperReviewOutbox.js';
import {randomUUID} from 'node:crypto';
import {runSharedPaperMaintenanceTick,PAPER_MAINTENANCE_INTERVAL_MS} from './src/server/engine/sharedPaperMaintenanceTick.js';
import {validPaperRequestKey,paperAdmissionRequestHash,readPaperAdmissionReceipt,checkPaperAdmissionReceipt,commitPaperAdmissionWithReceipt} from './src/server/engine/paperAdmissionReceipts.js';
import {readPaperPortfolioEvidence,buildPaperPortfolioLedger,closeOwnedPaperGroup,closeOwnedPaperLeg,resetOwnedPaperPositions} from './src/server/engine/paperPortfolioIntegrity.js';
import {readPaperAdmissionSnapshot,modeledPaperAdmissionAvailable,standalonePaperRequirement,commitUnchangedPaperAdmission,PAPER_ADMISSION_ROW_LIMIT} from './src/server/engine/paperAdmissionSnapshot.js';
import { globalBasketEngine } from './src/server/engine/basketEngine.js';
import { runOptionBacktest } from './src/server/engine/backtestEngine.js';
import { startFullHistoricalSync, getSyncStatus, recoverObservedHistoricalGaps } from './src/server/engine/historicalService.js';
import { generateAiNarration } from './src/server/ai/narrator.js';
import { globalAutonomousEngine } from './src/server/engine/autonomousEngine.js';
import { globalStrategyPlatformEngine } from './src/server/engine/strategyPlatformEngine.js';
import { globalEma15mEngine } from './src/server/engine/ema15mEngine.js';
import { globalNotificationService } from './src/server/engine/notificationService.js';
import { startTelegramMonitor, getTelegramMonitorStatus } from './src/server/engine/telegramMonitor.js';
import { PaperPosition, TradingPillarId, Ema15mInstrument } from './src/types.js';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { browserMutationAllowed } from './src/server/release/browserMutationGuard.js';
import { authRouter, attachUser, getUserFromRequest, requireAuth, requireSuperAdmin } from './src/server/auth.js';
import { quantRouter } from './src/quant/api/quantRouter.js';
import { performUpstoxTOTPLogin, getUpstoxAuthStatus, initializeUpstoxAutoRefreshCron, setManualAccessToken } from './src/server/engine/upstoxAuthService.js';
import { globalUpstoxStreamer } from './src/server/engine/upstoxStreamerV3.js';
import { PRIMARY_COVERAGE_SYMBOLS } from './src/shared/marketConfig.js';
import { quantScheduler } from './src/quant/scheduler/quantScheduler.js';
import { tradeReviewEngine } from './src/quant/learning/tradeReviewEngine.js';
import { liveExecutionService } from './src/server/engine/ema15m/liveExecutionService.js';
import { getNrmlLiveStatus } from './src/server/engine/ema15m/adaptiveNrmlLiveReleaseInterlock.js';
import {assertPaperStagingAdmission} from './src/server/release/paperStagingAdmission.js';
import {
  reviewNrmlBrokerReadOnly
} from './src/server/engine/ema15m/adaptiveNrmlBrokerSnapshotAudit.js';
import {reviewNrmlGttChildReadOnly} from
  './src/server/engine/ema15m/adaptiveNrmlGttChildLineageAudit.js';
import {reviewNrmlStopLifecycleTwoPassReadOnly} from
  './src/server/engine/ema15m/adaptiveNrmlStopLifecycleTwoPassReview.js';
import {reviewGttEntryOriginalNrmlBuyReadOnly} from
  './src/server/engine/ema15m/adaptiveNrmlGttEntryBuyProvenance.js';
import {reviewExistingNrmlDayStopReadOnly} from
  './src/server/engine/ema15m/adaptiveExistingNrmlDayStopReadOnly.js';
import {
  reviewMultiweekNrmlCarryDebitRisk,immutableOriginalDebitMatchesReceipt
} from './src/server/engine/ema15m/adaptiveNrmlMultiweekCarryDebitRisk.js';
import {reviewExistingSingleSellGttTwoPassReadOnly} from
  './src/server/engine/ema15m/adaptiveExistingNrmlSingleSellGttReadOnly.js';
import {reviewTriggeredSingleSellGttTwoPassReadOnly} from
  './src/server/engine/ema15m/adaptiveExistingNrmlSingleSellGttChildFillReview.js';
import {reviewSingleSellGttRestartTwoPassReadOnly} from
  './src/server/engine/ema15m/adaptiveNrmlMissingGttRestartQuarantine.js';
import {auditMissingGttHistoricalExitJoin} from
  './src/server/engine/ema15m/adaptiveNrmlMissingGttHistoricalExitJoin.js';
import {reviewNrmlRestartReadOnly} from
  './src/server/engine/ema15m/adaptiveNrmlRestartQuarantine.js';
import {reviewBrokerExitFillReadOnly} from
  './src/server/engine/ema15m/adaptiveLiveExitSettlementAudit.js';
import {prepareDurableSellChildEvidence} from
  './src/server/engine/ema15m/adaptiveDurableSellChildEvidence.js';
import {previewDurableExitSettlement} from
  './src/server/engine/ema15m/adaptiveExitSettlementPreview.js';
import {fetchOriginalBuyTradeEvidenceReadOnly} from
  './src/server/engine/ema15m/adaptiveDurableBuyTradeEvidence.js';
import {previewJointBuySellReceipts} from
  './src/server/engine/ema15m/adaptiveJointTradeReceiptReconciliation.js';
import {reviewAccountWideExposureBrokerReadOnly} from
  './src/server/engine/ema15m/adaptiveAccountWideExposureReview.js';
import {reviewHistoricalFoTradeHistoryReadOnly} from
  './src/server/engine/ema15m/adaptiveHistoricalFoTradeReview.js';
import { getAdaptiveResearchPreview, type AdaptiveInstrument } from './src/server/engine/ema15m/adaptiveResearchService.js';

const app = express();
app.set('trust proxy', 1);
// Container hosting assigns PORT. Reject ambiguous or invalid port values.
const PORT = (() => {
  const raw=process.env.PORT?.trim() || '3000';
  if(!/^\d{1,5}$/.test(raw))throw Error('INVALID_SERVER_LISTEN_PORT');
  const parsed=Number(raw);
  if(!Number.isSafeInteger(parsed)||parsed<1||parsed>65535)
    throw Error('INVALID_SERVER_LISTEN_PORT');
  return parsed;
})();

app.use(express.json());
app.use(cookieParser());
app.use('/api',(req,res,next)=>{
  if (!browserMutationAllowed({method:req.method,hasSessionCookie:!!(req.cookies?.session_token||req.cookies?.auth_token),
    origin:req.get('origin'),fetchSite:req.get('sec-fetch-site'),requestOrigin:req.protocol+'://'+req.get('host')}))
    return res.status(403).json({error:'Cross-origin cookie mutation denied'});
  next();
});
app.use(attachUser);
app.use('/api/auth', authRouter);
// Quant actions and EMA trade/account data require a verified login.
app.use('/api/quant', requireAuth as any, quantRouter);
app.use('/api/ema15m', requireAuth as any);

// Authenticate and attach user (with guest/session fallback for paper trading)
app.use(['/api/basket', '/api/autonomous', '/api/paper-trading'], requireAuth as any);
const expensiveApiLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Request rate limit exceeded' } });

// Paper Trading Virtual Terminal Engine
const PAPER_VIRTUAL_CAPITAL = 1000000; // 10 Lakhs Initial Virtual Capital

async function getPaperPortfolioData(userId?: string | null, limit?: number, offset?: number) {
  if(!userId||!paperId(userId)||userId==='GLOBAL')throw Error('PAPER_PORTFOLIO_OWNER_REQUIRED');
  const db=dbEngine.getRawDatabase();
  const pageSize=limit??200,pageOffset=offset??0;
  const {allPositions,evidence}=db.transaction(()=>{
    const page=dbEngine.loadAllPaperPositions(userId,pageSize,pageOffset);
    try{
      const complete=readPaperPortfolioEvidence(db,userId);
      if(page.length!==Math.max(0,Math.min(pageSize,complete.snapshot.rows.length-pageOffset)))throw Error('PAPER_PORTFOLIO_PAGE_UNCONFIRMED');
      return {allPositions:page,evidence:complete};
    }catch{return {allPositions:page,evidence:null};}
  })();
  const positions=allPositions.filter(p=>p.status==='OPEN'),closedPositions=allPositions.filter(p=>p.status==='CLOSED');
  const groupsMap=new Map<string,PaperPosition[]>();
  for(const p of allPositions){const gid=p.strategyGroupId||p.id;const legs=groupsMap.get(gid)||[];legs.push(p);groupsMap.set(gid,legs);}
  const groups=Array.from(groupsMap,([strategyGroupId,legs])=>{
    const full=evidence?.groups.get(strategyGroupId);
    const open=full?.open??legs.filter(l=>l.status==='OPEN').length;
    const closed=full?.closed??legs.filter(l=>l.status==='CLOSED').length;
    const status:'OPEN'|'CLOSED'|'PARTIAL'=open?(closed?'PARTIAL':'OPEN'):'CLOSED';
    return {strategyGroupId,strategyName:legs[0].strategyName,symbol:legs[0].symbol,status,legs,
      netPnl:full?.pnl??Number(legs.reduce((sum,l)=>sum+(l.pnl||0),0).toFixed(2)),
      openedAt:legs.reduce((earliest,l)=>l.openedAt<earliest?l.openedAt:earliest,legs[0].openedAt),
      legsComplete:!!full&&legs.length===open+closed};
  });
  let ledger={totalCapital:PAPER_VIRTUAL_CAPITAL,availableMargin:0,usedMargin:0,realizedPnl:0,unrealizedPnl:0,winCount:0,lossCount:0};
  let ledgerStatus:'MODELED_COMPLETE'|'UNAVAILABLE'='UNAVAILABLE';
  if(evidence){
    try{ledger=await buildPaperPortfolioLedger(evidence,PAPER_VIRTUAL_CAPITAL);ledgerStatus='MODELED_COMPLETE';}catch{/* never substitute page totals */}
  }
  return {ledger,ledgerStatus,ledgerModel:'MODELED_STANDALONE_NO_HEDGE_CREDIT',positions,closedPositions,groups,
    pagination:{limit:pageSize,offset:pageOffset,totalRows:evidence?.snapshot.rows.length??null,
      complete:!!evidence&&pageOffset===0&&allPositions.length===evidence.snapshot.rows.length}};
}

function updatePaperPositionsMTM(targetUserId?: string | null,globalCursor:string|null=null):string|null {
  const db=dbEngine.getRawDatabase();
  const global=targetUserId===undefined;
  if(!global&&!targetUserId)return null;
  const page=readBoundedPaperMtmPage(db,global?null:targetUserId!,global?globalCursor:null);
  // An owner with an unexpectedly oversized legacy ledger requires review;
  // do not treat a partial owner refresh as a complete portfolio mutation.
  if(!global&&!page.complete)return null;
  const openPositions=page.positions;
  const processedGroups=new Set<string>();
  for(const pos of openPositions){
    try{
      if(pos.strategyGroupId&&pos.userId){
        const key=JSON.stringify([pos.userId,pos.strategyGroupId]);
        if(processedGroups.has(key))continue;
        processedGroups.add(key);
        applyVerifiedManualPaperGroup(db,pos.userId,pos.strategyGroupId,p=>{
          const expiry=manualPaperSnapshotExpiry(p);
          return expiry===null?null:globalMarketFeed.peekCachedPaperSnapshot(p.symbol,expiry);
        },Date.now());
        continue;
      }
      const expiry=manualPaperSnapshotExpiry(pos);
      if(expiry===null)continue;
      applyVerifiedManualPaperMark(db,pos,globalMarketFeed.peekCachedPaperSnapshot(pos.symbol,expiry),Date.now());
    }catch{/* Unavailable evidence does not settle a position. */}
  }
  return global?page.nextCursor:null;
}

// Shared DB-only tick: no broker calls or network awaits inside this transaction.
setInterval(() => {
  try {
    const db=dbEngine.getRawDatabase();
    const now=Date.now();
    runSharedPaperMaintenanceTick(db,now,cursor=>{
      const next={...cursor,mtmCursor:updatePaperPositionsMTM(undefined,cursor.mtmCursor)};
      const reviews=deliverManualPaperReviews(db,cursor.reviewCursor,(pos,exitPrice,pnl,reason,closedAt)=>{
        dbEngine.saveTradeReviewFromPaperPosition(pos,exitPrice,pnl,reason,closedAt);
      });
      if(reviews.status==='OK')next.reviewCursor=reviews.nextCursor;
      const backfill=backfillOwnerModeledPaperReviews(db,cursor.backfillCursor);
      if(backfill.status==='OK')next.backfillCursor=backfill.nextCursor;
      if(now-cursor.lastWatermarkMs>=60000){
        const result=pruneOrphanPaperMarkWatermarks(db,cursor.watermarkCursor,now);
        if(result.status==='OK'){next.watermarkCursor=result.nextCursor;next.lastWatermarkMs=now;}
      }
      return next;
    });
  } catch (err) {
    console.error('Error in paper trading MTM loop:', err);
  }
}, PAPER_MAINTENANCE_INTERVAL_MS);

async function startServer() {
  // Main/Google AI Studio application keeps its ordinary startup path.
  // Paper staging is EXPLICIT only, or enforced by the locked image
  // entrypoint. The broker-disabled Docker entrypoint forcibly sets
  // PAPER_RC_LOCKED=1 before loading this module; a hosting env override
  // cannot accidentally turn that image into a live trading server.
  // Validate admission BEFORE opening SQLite, HTTP, background jobs or WS.
  const paperStaging = (
    process.env.PAPER_STAGING_MODE === '1' ||
    process.env.PAPER_RC_LOCKED === '1'
  ) ? assertPaperStagingAdmission(process.env) : null;
  if(paperStaging){
    // Staging data is explicitly external to the application bundle.
    const stagingDbDir=process.env.PAPER_STAGING_DB_DIR!;
    fs.mkdirSync(stagingDbDir,{recursive:true,mode:0o700});
    const dirStat=fs.lstatSync(stagingDbDir);
    if(!dirStat.isDirectory()||dirStat.isSymbolicLink())
      throw Error('PAPER_STAGING_DB_DIRECTORY_INVALID');
    fs.accessSync(stagingDbDir,fs.constants.R_OK|fs.constants.W_OK|fs.constants.X_OK);
  }
  // Initialize Auto-Indexed SQLite Database Engine
  await dbEngine.initialize();

  // -------------------------------------------------------------
  // API ENDPOINTS
  // -------------------------------------------------------------

  // Paper/staging release contract, no account/order/credential details.
  app.get('/api/release/status',(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.json({
      mode:paperStaging?'PAPER_STAGING_RC':'NOT_CERTIFIED',
      paperOnly:!!paperStaging,
      liveBrokerOrdersAuthorized:paperStaging?false:null,
      nrmlTradingAuthorized:false,
      externalBrokerAttestationVerified:false,
      exchangeNativeStopCertified:false,
      profitabilityCertified:false,
      requiresHumanReleaseApproval:true
    });
  });
  // Deny ALL Upstox HTTP auth/session/token entrypoints in paper staging.
  // Even an authenticated operator must not activate broker tokens from
  // a read-only staging deployment after startup admission.
  app.use('/api/upstox',(req,res,next)=>{
    if(paperStaging){
      res.status(403).json({error:'PAPER_STAGING_BROKER_ACCESS_DISABLED'});
      return;
    }
    next();
  });

  // In a shared paper staging tenant, guest identity would otherwise
  // write to a shared (userId=null) virtual portfolio. Require an actual
  // authenticated user for every paper account mutation/read in RC mode.
  if(paperStaging){
    app.use('/api/paper-trading',requireAuth as any);
  }

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Task 4: Comprehensive System Health Endpoint (Extended for Phase I Background Collection)
  app.get('/api/system/health', (req, res) => {
    try {
      const mode = activeProvider.getProviderMode();
      const brokerStatus = globalMarketFeed.getBrokerStatus();
      const rowCounts = dbEngine.getTableRowCounts();
      const activeView = globalMarketFeed.getActiveView();
      const backgroundStatus = globalMarketFeed.getBackgroundCollectionStatus();
      const collectionCoverage = dbEngine.getSymbolCollectionCoverage();

      let subSources = {
        practiceEngine: mode === 'PRACTICE',
        nseOptionChain: mode === 'PRACTICE',
        upstoxBroker: mode === 'LIVE' && brokerStatus.isConnected
      };

      // Merge last capture time from memory with SQLite persistence stats per symbol
      const symbolHealth: Record<string, any> = {};
      const allSymbols = PRIMARY_COVERAGE_SYMBOLS;
      for (const sym of allSymbols) {
        const dbStats = collectionCoverage[sym] || { lastPersistedAt: null, totalChainRows: 0, totalTicks: 0, distinctDays: 0 };
        symbolHealth[sym] = {
          lastCapturedInMemory: backgroundStatus.lastCaptureTimes[sym] || null,
          lastPersistedAtDB: dbStats.lastPersistedAt,
          totalChainRows: dbStats.totalChainRows,
          totalSpotTicks: dbStats.totalTicks,
          distinctDaysHistory: dbStats.distinctDays,
          isActivelyViewed: globalMarketFeed.isSymbolActivelyViewed(sym)
        };
      }

      res.json({
        status: 'ok',
        mode,
        connectionStatus: {
          overallConnected: brokerStatus.isConnected,
          statusMessage: brokerStatus.message,
          subSources
        },
        activeView,
        backgroundCollection: {
          intervalPerSymbolSec: backgroundStatus.intervalPerSymbolSec,
          fullCycleSec: backgroundStatus.fullCycleSec,
          symbolCount: backgroundStatus.symbolCount,
          symbols: symbolHealth
        },
        lastRefresh: new Date().toISOString(),
        rowCounts,
        websocket: {
          enabled: mode === 'LIVE',
          connected: mode === 'LIVE' && brokerStatus.isConnected
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Task 1: Active View Endpoint for Frontend Polling Optimization
  app.post('/api/system/active-view', (req, res) => {
    try {
      const { symbol, expiry } = req.body;
      if (symbol) {
        globalMarketFeed.setActiveView(symbol, expiry);
      }
      res.json({ success: true, activeView: globalMarketFeed.getActiveView(symbol) });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/system/active-view', (req, res) => {
    const symbol = req.query.symbol as string | undefined;
    res.json(globalMarketFeed.getActiveView(symbol));
  });

  // Helper to determine the effective public base URL for OAuth callbacks
  const getEffectiveBaseUrl = (req?: express.Request): string => {
    if (req) {
      const fProto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
      const fHost = (req.headers['x-forwarded-host'] as string) || req.get('host');
      if (fHost && !fHost.includes('localhost') && !fHost.includes('0.0.0.0')) {
        return `${fProto}://${fHost}`;
      }
    }
    if (process.env.UPSTOX_REDIRECT_URI) {
      try {
        const u = new URL(process.env.UPSTOX_REDIRECT_URI);
        return `${u.protocol}//${u.host}`;
      } catch {}
    }
    if (process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL') && !process.env.APP_URL.includes('localhost')) {
      return process.env.APP_URL.replace(/\/$/, '');
    }
    return 'https://option-chain-trading-platform.ai.studio';
  };

  // Upstox Login Redirect Handler
  app.get('/api/upstox/login', requireSuperAdmin as any, (req, res) => {
    const apiKey = process.env.UPSTOX_API_KEY;
    const baseUrl = getEffectiveBaseUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI || `${baseUrl}/api/upstox/callback`;

    if (!apiKey) {
      return res.status(400).send(`
        <!DOCTYPE html>
        <html>
          <body style="font-family: sans-serif; background: #0f172a; color: #f8fafc; padding: 40px;">
            <h2 style="color: #f43f5e;">Missing UPSTOX_API_KEY</h2>
            <p>Please set <code>UPSTOX_API_KEY</code> and <code>UPSTOX_API_SECRET</code> environment variables first.</p>
          </body>
        </html>
      `);
    }

    const authUrl = `https://api.upstox.com/v2/login/authorization/dialog?response_type=code&client_id=${encodeURIComponent(apiKey)}&redirect_uri=${encodeURIComponent(redirectUri)}`;
    res.redirect(authUrl);
  });

  // Upstox Authorize Route Alias (1-Click Fallback Redirect)
  app.get('/api/upstox/authorize', (req, res) => {
    res.redirect('/api/upstox/login');
  });

  // Upstox Login Callback Handler
  app.get('/api/upstox/callback', requireSuperAdmin as any, async (req, res) => {
    const code = req.query.code as string;
    const apiKey = process.env.UPSTOX_API_KEY;
    const apiSecret = process.env.UPSTOX_API_SECRET;
    const baseUrl = getEffectiveBaseUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI || `${baseUrl}/api/upstox/callback`;

    if (!code) {
      return res.status(400).send(`
        <!DOCTYPE html>
        <html>
          <body style="font-family: sans-serif; background: #0f172a; color: #f8fafc; padding: 40px;">
            <h2 style="color: #f43f5e;">Missing authorization code</h2>
            <p>Upstox login redirect did not supply a code parameter.</p>
          </body>
        </html>
      `);
    }

    if (!apiKey || !apiSecret) {
      return res.status(400).send(`
        <!DOCTYPE html>
        <html>
          <body style="font-family: sans-serif; background: #0f172a; color: #f8fafc; padding: 40px;">
            <h2 style="color: #f43f5e;">Missing UPSTOX_API_KEY or UPSTOX_API_SECRET</h2>
            <p>Please set <code>UPSTOX_API_KEY</code> and <code>UPSTOX_API_SECRET</code> environment variables first.</p>
          </body>
        </html>
      `);
    }

    try {
      const tokenRes = await fetch('https://api.upstox.com/v2/login/authorization/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Accept': 'application/json'
        },
        body: new URLSearchParams({
          code,
          client_id: apiKey,
          client_secret: apiSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code'
        }).toString()
      });

      const tokenJson: any = await tokenRes.json();
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.errors?.[0]?.message || tokenJson.message || 'Failed to exchange authorization code for access token');
      }

      const accessToken = tokenJson.access_token;

      // Automatically activate, validate, connect streamer, persist to .env, and notify Telegram
      await setManualAccessToken(accessToken);

      // Return instant 1-second auto-redirect back to terminal
      res.send(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>Upstox Connected</title>
            <meta http-equiv="refresh" content="2;url=/">
            <style>
              body {
                margin: 0;
                height: 100vh;
                display: flex;
                align-items: center;
                justify-content: center;
                background: #020617;
                font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
                color: #f8fafc;
              }
              .card {
                background: #0f172a;
                border: 1px solid #10b981;
                border-radius: 16px;
                padding: 36px 44px;
                text-align: center;
                box-shadow: 0 25px 50px -12px rgba(16, 185, 129, 0.25);
                max-width: 460px;
              }
              .badge {
                display: inline-block;
                background: #064e3b;
                color: #34d399;
                font-weight: 700;
                font-size: 11px;
                padding: 4px 12px;
                border-radius: 9999px;
                text-transform: uppercase;
                margin-bottom: 16px;
                letter-spacing: 0.05em;
              }
              h1 { font-size: 20px; color: #10b981; margin: 0 0 8px; font-weight: 800; }
              p { color: #94a3b8; font-size: 13px; margin: 0 0 20px; line-height: 1.5; }
              .spinner {
                width: 28px;
                height: 28px;
                border: 3px solid #1e293b;
                border-top-color: #10b981;
                border-radius: 50%;
                animation: spin 0.8s linear infinite;
                margin: 0 auto 16px;
              }
              @keyframes spin { to { transform: rotate(360deg); } }
              a {
                display: inline-block;
                background: #10b981;
                color: #020617;
                font-weight: bold;
                text-decoration: none;
                padding: 9px 24px;
                border-radius: 8px;
                font-size: 12px;
                transition: opacity 0.2s;
              }
              a:hover { opacity: 0.9; }
            </style>
          </head>
          <body>
            <div class="card">
              <div class="badge">1-Tap Fast Connect Success</div>
              <div class="spinner"></div>
              <h1>Upstox Streamer Connected!</h1>
              <p>WebSocket V3 Protobuf market feed is active.<br>Redirecting you to Delta Chain Terminal...</p>
              <a href="/">Return to Terminal Now</a>
            </div>
            <script>
              setTimeout(() => { window.location.replace('/'); }, 1200);
            </script>
          </body>
        </html>
      `);
    } catch (err: any) {
      res.status(500).send(`
        <!DOCTYPE html>
        <html>
          <body style="font-family: sans-serif; background: #0f172a; color: #f8fafc; padding: 40px;">
            <h2 style="color: #f43f5e;">Upstox Session Generation Failed</h2>
            <p>Error: ${err.message || 'Invalid authorization code or credentials'}</p>
          </body>
        </html>
      `);
    }
  });

  // Upstox Auth Status (Credentials check, Token health, Expiry)
  app.get('/api/upstox/status', (req, res) => {
    const status = getUpstoxAuthStatus();
    res.json(status);
  });

  // Upstox V3 WebSocket Streamer Status (Zero-lag Protobuf stream metrics)
  app.get('/api/upstox/streamer-status', (req, res) => {
    res.json(globalUpstoxStreamer.getStatus());
  });

  // Upstox Automated TOTP Login Trigger (Executes headless TOTP refresh)
  app.post('/api/upstox/auto-login', requireSuperAdmin as any, async (req, res) => {
    try {
      const serverBaseUrl = getEffectiveBaseUrl(req);
      const result = await performUpstoxTOTPLogin(serverBaseUrl);
      if (result.success) {
        res.json({
          status: 'success',
          message: result.message,
          expiresAt: result.expiresAt
        });
      } else {
        res.status(result.error === 'MISSING_API_CREDENTIALS' || result.error === 'MISSING_TOTP_CREDENTIALS' ? 400 : 422).json({
          status: 'error',
          message: result.message,
          error: result.error,
          fallbackUrl: result.fallbackUrl
        });
      }
    } catch (err: any) {
      res.status(500).json({
        status: 'error',
        message: err.message || 'Failed to execute automated TOTP login'
      });
    }
  });

  // Upstox Set Token Endpoint (Sync token from residential bridge daemon or manual input)
  app.post('/api/upstox/set-token', requireSuperAdmin as any, async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      const token = req.body.accessToken || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null);
      if (!token) {
        return res.status(400).json({ success: false, message: 'Missing accessToken in body or Bearer token in Authorization header' });
      }

      const result = await setManualAccessToken(token);
      if (result.success) {
        res.json({ success: true, message: result.message });
      } else {
        res.status(400).json({ success: false, message: result.message });
      }
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Get Live Option Chain Snapshot with Black-Scholes Greeks, Max Pain, PCR
  app.get('/api/option-chain', async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'NIFTY';
      const expiry = req.query.expiry as string | undefined;
      const snapshot = await globalMarketFeed.getSnapshotAsync(symbol, expiry);
      res.json(snapshot);
    } catch (err: any) {
      console.warn('[OPTION CHAIN API WARN] Fallback to sync snapshot:', err?.message);
      try {
        const symbol = (req.query.symbol as string) || 'NIFTY';
        const expiry = req.query.expiry as string | undefined;
        const snapshot = globalMarketFeed.getSnapshot(symbol, expiry);
        res.json(snapshot);
      } catch (fallbackErr: any) {
        res.status(500).json({ error: fallbackErr.message });
      }
    }
  });

  // Get Statistically Significant Unusual OI Anomalies (>2.0σ)
  app.get('/api/anomalies', (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'NIFTY';
      const anomalies = globalMarketFeed.getAnomalies(symbol);
      res.json(anomalies);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get Event-Reactive Shock & IV Skew Divergence State
  app.get('/api/event-reactive-state', (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'NIFTY';
      const state = globalMarketFeed.getEventReactiveState(symbol);
      res.json(state);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ========================================================
  // 5-PILLAR PERSONAL AI TRADING PLATFORM REST API ENDPOINTS
  // ========================================================

  // 1. Get 5-Pillar Taxonomy and Strategy Blueprints
  app.get('/api/platform/taxonomy', (req, res) => {
    try {
      const taxonomy = globalStrategyPlatformEngine.getTaxonomy();
      res.json(taxonomy);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 2. Get Live Multi-Asset Universe Quotes & Indicators
  app.get('/api/platform/asset-universe', (req, res) => {
    try {
      const assetClass = req.query.assetClass as string | undefined;
      const assets = globalStrategyPlatformEngine.getAssetUniverse(assetClass);
      res.json(assets);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 3. Get Real-Time Strategy Scanner Signals
  app.get('/api/platform/signals', (req, res) => {
    try {
      const pillarId = req.query.pillar as TradingPillarId | undefined;
      const signals = globalStrategyPlatformEngine.getLiveSignals(pillarId);
      res.json(signals);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 4. Get Sector Rotation Momentum Matrix
  app.get('/api/platform/sector-rotation', (req, res) => {
    try {
      const sectors = globalStrategyPlatformEngine.getSectorRotation();
      res.json(sectors);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 5. One-Click Execute Strategy Signal into Paper Trading
  app.post('/api/platform/execute-signal', requireAuth as any, async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const { signal } = req.body;
      if (!signal) {
        return res.status(400).json({ error: 'Signal object is required' });
      }

      const timestamp = new Date().toISOString();
      const strategyGroupId = `grp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const positionsCreated: PaperPosition[] = [];

      // If signal contains multi-leg options
      if (signal.legs && signal.legs.length > 0) {
        for (const leg of signal.legs) {
          const posId = `pos-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
          const legEntry = leg.entryPrice || leg.currentLtp || 100;
          // Calculate realistic option premium Stop Loss & Target (Options use premium points, not spot price)
          const optionSl = leg.action === 'BUY' 
            ? Number((legEntry * 0.65).toFixed(1)) 
            : Number((legEntry * 1.45).toFixed(1));
          const optionTarget = leg.action === 'BUY' 
            ? Number((legEntry * 1.50).toFixed(1)) 
            : Number((legEntry * 0.25).toFixed(1));

          const newPos: PaperPosition = {
            id: posId,
            strategyGroupId,
            legLabel: leg.customLabel || `${leg.action} ${leg.strikePrice} ${leg.type}`,
            symbol: signal.symbol,
            strategyName: `${signal.pillarName} - ${signal.strategyName}`,
            strikePrice: leg.strikePrice,
            type: leg.type,
            action: leg.action,
            quantity: leg.quantity * leg.lotSize,
            lotSize: leg.lotSize,
            entryPrice: legEntry,
            currentPrice: leg.currentLtp || legEntry,
            pnl: 0,
            pnlPercent: 0,
            stopLoss: optionSl,
            targetPrice: optionTarget,
            openedAt: timestamp,
            status: 'OPEN',
            expiry: leg.expiry || '2026-08-27',
            userId: userId || undefined
          };
          dbEngine.savePaperPosition(newPos, userId);
          positionsCreated.push(newPos);
        }
      } else {
        // Single instrument Equity / Future / Commodity position
        const posId = `pos-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const lotSize = signal.assetClass === 'COMMODITY' ? (signal.symbol === 'NATURALGAS' ? 1250 : signal.symbol === 'CRUDEOIL' ? 100 : signal.symbol === 'COPPER' ? 2500 : 1) : (signal.symbol === 'RELIANCE' ? 250 : signal.symbol === 'TCS' ? 175 : signal.symbol === 'TATAMOTORS' ? 575 : 100);
        const newPos: PaperPosition = {
          id: posId,
          strategyGroupId,
          legLabel: `${signal.direction} ${signal.symbol} @ ₹${signal.entryPrice}`,
          symbol: signal.symbol,
          strategyName: `${signal.pillarName} - ${signal.strategyName}`,
          strikePrice: 0,
          type: 'CE',
          action: signal.direction === 'SELL' ? 'SELL' : 'BUY',
          quantity: lotSize,
          lotSize,
          entryPrice: signal.entryPrice,
          currentPrice: signal.entryPrice,
          pnl: 0,
          pnlPercent: 0,
          stopLoss: signal.stopLoss,
          targetPrice: signal.target1,
          openedAt: timestamp,
          status: 'OPEN',
          expiry: '2026-08-27',
          userId: userId || undefined
        };
        dbEngine.savePaperPosition(newPos, userId);
        positionsCreated.push(newPos);
      }

      res.json({
        success: true,
        message: `Successfully executed signal '${signal.strategyName}' on ${signal.symbol} into Paper Trading Terminal.`,
        strategyGroupId,
        positions: positionsCreated
      });
    } catch (err: any) {
      console.error('Error executing platform signal:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Section 5A: Margin Calculator Endpoint (Order Margins & Basket Margin Check)
  app.post('/api/margin/check', async (req, res) => {
    try {
      const marginReq = req.body;
      const brokerProvider = globalMarketFeed.getBrokerClient();
      const result = await calculateOrderAndBasketMargin(marginReq, brokerProvider);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Section 5B: Basket Order Execution with Application-Level Atomicity & Fallback
  app.post('/api/basket/execute', expensiveApiLimiter, async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const { strategyId, strategyName, symbol, legs } = req.body;
      if(!userId)return res.status(401).json({error:'Authentication required'});
      const portfolio = await getPaperPortfolioData(userId);
      if(portfolio.ledgerStatus!=='MODELED_COMPLETE')return res.status(409).json({error:'Complete modeled paper ledger unavailable'});
      // Client-provided balances are never authoritative, even for simulation.
      const marginToUse = portfolio.ledger.availableMargin;
      const result = await globalBasketEngine.executeBasketOrder(
        strategyId,
        strategyName || 'Custom Strategy',
        symbol || 'NIFTY',
        legs,
        marginToUse,
        userId
      );
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get Executed Basket Orders History & Reconciliation Logs
  app.get('/api/basket/list', async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
      const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
      const baskets = globalBasketEngine.getAllBaskets(userId, limit, offset);
      const recon = await globalBasketEngine.runReconciliationCheck();
      res.json({ baskets, reconciliation: recon });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Historical Option Strategy Backtester
  app.post('/api/backtest/run', async (req, res) => {
    try {
      const config = req.body;
      const result = await runOptionBacktest(config);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Historical Batch Sync Endpoints (Jan 2024 - Present across 1m, 3m, 5m, 15m, 30m, 60m, day)
  app.post('/api/historical/sync-all', requireSuperAdmin as any, expensiveApiLimiter, async (req, res) => {
    try {
      const status = await startFullHistoricalSync();
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Explicit operator review only; no inferred full-session coverage or synthetic repairs.
  app.post('/api/historical/recover-gaps', requireSuperAdmin as any, expensiveApiLimiter, async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {symbol,fromDate,toDate}=req.body??{};
    if(typeof symbol!=='string'||typeof fromDate!=='string'||typeof toDate!=='string')
      return res.status(400).json({error:'Exact symbol and civil date range required'});
    const result=await recoverObservedHistoricalGaps(symbol,fromDate,toDate);
    if(result.status==='INVALID_REQUEST')return res.status(400).json(result);
    if(result.status==='BUSY')return res.status(409).json(result);
    if(result.status==='UNAVAILABLE')return res.status(503).json(result);
    return res.json(result);
  });

  app.get('/api/historical/sync-status', (req, res) => {
    res.json(getSyncStatus());
  });

  // AI Interpretation & Narration Endpoint (Gemini @google/genai)
  app.post('/api/ai/narrate', requireAuth as any, expensiveApiLimiter, async (req, res) => {
    try {
      const { symbol, userPrompt } = req.body;
      const narration = await generateAiNarration(symbol || 'NIFTY', userPrompt);
      res.json(narration);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Database Introspection API (Auto-Index & Migration Status)
  app.get('/api/db/schema', requireSuperAdmin as any, (req, res) => {
    try {
      const schema = dbEngine.getSchemaInfo();
      res.json(schema);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/db/migrations', requireSuperAdmin as any, (req, res) => {
    try {
      const migrations = dbEngine.getMigrationHistory();
      res.json(migrations);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/db/export-ddl', requireSuperAdmin as any, (req, res) => {
    try {
      const ddl = dbEngine.exportDDLScript();
      res.type('text/plain').send(ddl);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Paper Trading Terminal API
  app.get('/api/paper-trading/portfolio', async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user?.id;
      if (!userId) return res.status(401).json({error:'Authentication required'});
      res.setHeader('Cache-Control','no-store');
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
      const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
      if((limit!==undefined&&(typeof req.query.limit!=='string'||!/^\d+$/.test(req.query.limit)||!Number.isSafeInteger(limit)||limit<1||limit>1000))||
         (offset!==undefined&&(typeof req.query.offset!=='string'||!/^\d+$/.test(req.query.offset)||!Number.isSafeInteger(offset)||offset<0||offset>1000000)))return res.status(400).json({error:'Invalid paper portfolio pagination'});
      updatePaperPositionsMTM(userId);
      const portfolio = await getPaperPortfolioData(userId, limit, offset);
      res.json(portfolio);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Historical local modeled review evidence, not global quant reviews.
  app.get('/api/paper-trading/review-receipts',expensiveApiLimiter,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const owner=getUserFromRequest(req)?.id;
    if(!owner)return res.status(401).json({error:'Authentication required'});
    try{
      const summary=inspectOwnerPaperReviewReceipts(dbEngine.getRawDatabase(),owner);
      return res.status(summary.status==='UNAVAILABLE'?503:200).json(summary);
    }catch{return res.status(503).json({error:'Paper review receipt evidence unavailable'});}
  });

  app.get('/api/paper-trading/owner-review-coverage',expensiveApiLimiter,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const owner=getUserFromRequest(req)?.id;
    if(!owner)return res.status(401).json({error:'Authentication required'});
    try{
      const coverage=inspectOwnerModeledReviewCoverage(dbEngine.getRawDatabase(),owner);
      return res.status(coverage.status==='UNAVAILABLE'?503:coverage.status==='CONFLICT'?409:200).json(coverage);
    }catch{return res.status(503).json({error:'Owner modeled review coverage unavailable'});}
  });

  app.get('/api/paper-trading/review-ledger',expensiveApiLimiter,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const owner=getUserFromRequest(req)?.id;
    if(!owner)return res.status(401).json({error:'Authentication required'});
    const limit=req.query.limit===undefined?20:Number(req.query.limit);
    const offset=req.query.offset===undefined?0:Number(req.query.offset);
    if((req.query.limit!==undefined&&(typeof req.query.limit!=='string'||!/^\d+$/.test(req.query.limit)))||
       (req.query.offset!==undefined&&(typeof req.query.offset!=='string'||!/^\d+$/.test(req.query.offset)))||
       !Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>1000)
      return res.status(400).json({error:'Invalid paper review ledger pagination'});
    try{
      const snapshot=req.query.snapshot;
      if(snapshot!==undefined&&(typeof snapshot!=='string'||!/^[a-f0-9]{64}$/.test(snapshot)))return res.status(400).json({error:'Invalid review ledger snapshot'});
      const ledger=readOwnerPaperReviewLedger(dbEngine.getRawDatabase(),owner,limit,offset,typeof snapshot==='string'?snapshot:undefined);
      return res.status(ledger.status==='UNAVAILABLE'?503:ledger.status==='SNAPSHOT_CHANGED'?409:200).json(ledger);
    }catch{return res.status(503).json({error:'Paper review ledger unavailable'});}
  });

  // BUG 6 & BUG 5: /start endpoint replaces /order with margin gate and multi-leg group placement
  const manualPaperAdmission=new Set<string>();
  app.get('/api/paper-trading/admissions/:key', expensiveApiLimiter, (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const owner=getUserFromRequest(req)?.id;
    if(!owner)return res.status(401).json({error:'Authentication required'});
    if(!validPaperRequestKey(req.params.key))return res.status(400).json({error:'Invalid admission request key'});
    try{
      const receipt=readPaperAdmissionReceipt(dbEngine.getRawDatabase(),owner,req.params.key);
      if(!receipt)return res.status(404).json({error:'No historical paper admission receipt found'});
      return res.json({receipt});
    }catch{return res.status(503).json({error:'Paper admission receipt unavailable'});}
  });
  app.post('/api/paper-trading/start', async (req, res) => {
    let heldOwner:string|undefined;
    let requestKey:string|undefined;
    try {
      const user = getUserFromRequest(req);
      const userId = user?.id;
      if (!userId) return res.status(401).json({error:'Authentication required'});
      const { strategyName, symbol, legs } = req.body??{};
      if(!Array.isArray(legs)||legs.length<1||legs.length>20||legs.some(l=>!validManualPaperLeg(l))||
       (strategyName!==undefined&&(!paperReason(strategyName)))||(symbol!==undefined&&(typeof symbol!=='string'||!/^[A-Z0-9:_-]{1,40}$/.test(symbol))))
        return res.status(400).json({error:'Invalid paper strategy, product, quantity, lot, strike or premium'});
      res.setHeader('Cache-Control','no-store');
      const suppliedKey=req.get('Idempotency-Key');
      if(suppliedKey!==undefined&&!validPaperRequestKey(suppliedKey))return res.status(400).json({error:'Invalid admission request key'});
      requestKey=suppliedKey;
      const requestHash=requestKey?paperAdmissionRequestHash(symbol,strategyName,legs):undefined;
      if(requestKey&&requestHash){
        const prior=checkPaperAdmissionReceipt(dbEngine.getRawDatabase(),userId,requestKey,requestHash);
        if(prior)return res.json({success:true,replayed:true,strategyGroupId:prior.strategyGroupId,receipt:prior});
      }
      if(manualPaperAdmission.has(userId))return res.status(409).json({error:'Paper admission already active; refresh before retrying'});
      if(manualPaperAdmission.size>=32)return res.status(503).json({error:'Paper admission capacity reached'});
      manualPaperAdmission.add(userId);heldOwner=userId;


      const admissionDb=dbEngine.getRawDatabase();
      const snapshot=readPaperAdmissionSnapshot(admissionDb,userId);
      if(snapshot.rows.length+legs.length>PAPER_ADMISSION_ROW_LIMIT)return res.status(409).json({error:'Paper admission history limit reached'});
      const userAvailableMargin=await modeledPaperAdmissionAvailable(snapshot,PAPER_VIRTUAL_CAPITAL);
      if(!Number.isFinite(userAvailableMargin)||userAvailableMargin<0)return res.status(409).json({error:'Virtual margin unavailable'});

      // Margin Check (BUG 5)
      const marginReq = {
        symbol: symbol || 'NIFTY',
        legs: legs.map((l: any) => ({
          symbol: symbol || 'NIFTY',
          strikePrice: Number(l.strikePrice),
          type: l.type,
          action: l.action,
          quantity: Number(l.quantity) || 1,
          lotSize: Number(l.lotSize) || 50,
          price: Number(l.currentLtp) || 100, // BUG 1 FIX: ALWAYS send currentLtp
          product: (l.product as 'MIS' | 'NRML') || 'NRML'
        })),
        userAvailableMargin
      };

      const marginResult = await calculateOrderAndBasketMargin(marginReq);
      const admissionRequiredMargin=await standalonePaperRequirement(marginReq.legs);
      if(admissionRequiredMargin>userAvailableMargin)return res.status(400).json({error:'Insufficient modeled standalone virtual margin',admissionRequiredMargin,admissionAvailableMargin:userAvailableMargin});
      if (marginResult.hasSufficientMargin!==true||!Number.isFinite(marginResult.requiredMarginWithCushion)||marginResult.requiredMarginWithCushion<0||marginResult.requiredMarginWithCushion>userAvailableMargin) {
        return res.status(400).json({
          error: `Insufficient virtual margin for paper trade. Required: ₹${marginResult.requiredMarginWithCushion.toLocaleString('en-IN')}, Available: ₹${userAvailableMargin.toLocaleString('en-IN')}`,
          marginResult
        });
      }

      // Generate ONE strategyGroupId for the whole call (BUG 4)
      const strategyGroupId = `group-${randomUUID()}`;
      const createdPositions: PaperPosition[] = [];

      for (const l of legs) {
        const posId = `pos-${randomUUID()}`;
        const lotSize = Number(l.lotSize) || 50;
        const totalQty = (Number(l.quantity) || 1) * lotSize;
        const entryPrice = Number(l.currentLtp) || 100; // BUG 1 FIX: entryPrice = currentLtp!

        const legLabel = l.legLabel || l.customLabel || `${l.action} ${l.type} ${l.strikePrice}`;

        const pos: PaperPosition = {
          id: posId,
          strategyGroupId,
          legLabel,
          symbol: symbol || 'NIFTY',
          strategyName: strategyName || (legs.length === 1 ? `Single ${l.type}` : `Multi-Leg Strategy (${legs.length} legs)`),
          strikePrice: Number(l.strikePrice),
          type: l.type,
          action: l.action,
          quantity: totalQty,
          lotSize,
          entryPrice,
          currentPrice: entryPrice,
          pnl: 0,
          pnlPercent: 0,
          status: 'OPEN',
          openedAt: new Date().toISOString(),
          expiry: l.expiry || 'CURRENT'
        };

        createdPositions.push(pos);
      }

      if(getUserFromRequest(req)?.id!==userId)return res.status(401).json({error:'Session changed before paper admission'});
      const write=()=>dbEngine.createPaperPositionsAtomically(createdPositions,userId);
      let receipt;
      if(requestKey&&requestHash){
        const result=commitPaperAdmissionWithReceipt(admissionDb,userId,requestKey,requestHash,snapshot.digest,strategyGroupId,createdPositions.map(p=>p.id),write);
        receipt=result.receipt;
        if(result.replayed)return res.json({success:true,replayed:true,strategyGroupId:receipt.strategyGroupId,receipt});
      }else commitUnchangedPaperAdmission(admissionDb,userId,snapshot.digest,createdPositions.length,write);
      try{updatePaperPositionsMTM(userId);}catch{console.error('Paper admission committed; MTM refresh unavailable');}
      res.json({
        success: true,
        strategyGroupId,
        positions: createdPositions,
        admissionRequiredMargin,admissionAvailableMargin:userAvailableMargin,
        admissionModel:'MODELED_STANDALONE_NO_HEDGE_CREDIT',
        receipt,replayed:false,
        marginResult
      });
    } catch (err: any) {
      console.error('Error in /api/paper-trading/start');
      if(err instanceof Error&&err.message==='PAPER_REQUEST_KEY_CONFLICT')return res.status(409).json({error:'Request key already used for different paper admission'});
      res.status(503).json({error:'Paper admission unavailable; refresh portfolio and check historical receipt if a request key was supplied',requestKey});
    }finally{if(heldOwner)manualPaperAdmission.delete(heldOwner);}
  });

  // POST /api/paper-trading/close/:id - closes single leg
  app.post(['/api/paper-trading/close', '/api/paper-trading/close/:id'], async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user?.id;
      if (!userId) return res.status(401).json({error:'Authentication required'});
      const id = req.params.id || req.body?.id;
      if (!paperId(id)) {
        return res.status(400).json({ error: 'Valid position ID is required' });
      }

      const exitPriceParam = req.body?.exitPrice;
      const closeReasonParam = req.body?.reason ?? 'Manual Square Off';
      if(!paperReason(closeReasonParam)||(exitPriceParam!==undefined&&!paperPremium(exitPriceParam)))return res.status(400).json({error:'Invalid paper exit premium or reason'});

      let settled:ReturnType<typeof closeOwnedPaperLeg>;
      try{settled=closeOwnedPaperLeg(dbEngine.getRawDatabase(),userId,id,closeReasonParam,exitPriceParam,true);}
      catch(e){const code=e instanceof Error?e.message:'';return res.status(code==='PAPER_GROUP_INVALID_LEG'?409:503).json({error:'Paper close rejected or unconfirmed; refresh portfolio'});}
      if(!settled)return res.status(404).json({error:'Open paper position not found'});
      // Durable review receipt was committed with the paper settlement.
      const settlement={closedIds:[settled.row.id],exitPrice:settled.exitPrice,pnl:settled.pnl,source:settled.source,brokerFillVerified:false};
      try{updatePaperPositionsMTM(userId);const portfolio=await getPaperPortfolioData(userId);return res.json({success:true,...settlement,portfolio});}
      catch{return res.json({success:true,...settlement,portfolioRefreshRequired:true});}
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/paper-trading/close-group/:groupId - closes whole strategy
  app.post(['/api/paper-trading/close-group', '/api/paper-trading/close-group/:groupId'], async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user?.id;
      if (!userId) return res.status(401).json({error:'Authentication required'});
      const groupId = req.params.groupId || req.body?.groupId;
      if (!paperId(groupId)) {
        return res.status(400).json({ error: 'Valid group ID is required' });
      }

      const reason=req.body?.reason??'Manual Strategy Close';
      if(!paperReason(reason))return res.status(400).json({error:'Invalid paper close reason'});
      let settled:ReturnType<typeof closeOwnedPaperGroup>;
      try{settled=closeOwnedPaperGroup(dbEngine.getRawDatabase(),userId,groupId,reason,true);}
      catch(e){const code=e instanceof Error?e.message:'';return res.status(code==='PAPER_GROUP_INVALID_LEG'||code==='PAPER_GROUP_TOO_LARGE'?409:503).json({error:'Paper group close rejected or unconfirmed; refresh portfolio'});}
      if(!settled.length)return res.status(404).json({error:'No open legs found for strategy group'});
      // Durable review receipts were committed atomically for all settled legs.
      // Confirmed transaction is not reversed by an unavailable presentation ledger.
      try{updatePaperPositionsMTM(userId);const portfolio=await getPaperPortfolioData(userId);return res.json({success:true,closedIds:settled.map(item=>item.row.id),portfolio});}
      catch{return res.json({success:true,closedIds:settled.map(item=>item.row.id),portfolioRefreshRequired:true});}
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // PATCH or POST risk endpoints (/api/paper-trading/update-sl-target or /api/paper-trading/:id/risk)
  app.all(['/api/paper-trading/update-sl-target', '/api/paper-trading/:id/risk'], async (req, res) => {
    if(!['POST','PATCH'].includes(req.method))return res.status(405).json({error:'Use POST or PATCH'});
    try{
      const userId=getUserFromRequest(req)?.id;
      if(!userId)return res.status(401).json({error:'Authentication required'});
      const id=req.params.id||req.body?.id;
      if(!paperId(id)||(req.params.id&&req.body?.id!==undefined&&req.body.id!==id))return res.status(400).json({error:'Valid position ID required'});
      const result=updateOwnedPaperRisk(dbEngine.getRawDatabase(),userId,id,req.body);
      if(result.status!=='OK')return res.status(result.status==='INVALID'?400:result.status==='NOT_FOUND'?404:503).json({error:'Paper risk update rejected or unconfirmed'});
      const position=dbEngine.getPaperPositionById(id,userId);
      if(!position||position.status!=='OPEN'||(position.stopLoss??null)!==result.stopLoss||(position.targetPrice??null)!==result.targetPrice)return res.status(503).json({error:'Paper risk update unconfirmed; refresh portfolio'});
      res.json({success:true,position});
    }catch{return res.status(503).json({error:'Paper risk update unavailable'});}
  });

  app.post('/api/paper-trading/reset', async (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user?.id;
      if (!userId) return res.status(401).json({error:'Authentication required'});
      const deletedCount=resetOwnedPaperPositions(dbEngine.getRawDatabase(),userId);
      try{const portfolio=await getPaperPortfolioData(userId);return res.json({success:true,deletedCount,portfolio});}
      catch{return res.json({success:true,deletedCount,portfolioRefreshRequired:true});}
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // --- PHASE J: AUTONOMOUS STRATEGY RUNNER API ENDPOINTS ---

  // Get Autonomous Runner System Health, Safety Limits & Active Status
  app.get('/api/autonomous/status', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const status = globalAutonomousEngine.getStatus(userId);
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get All Autonomous Strategies
  app.get('/api/autonomous/strategies', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const strats = dbEngine.getAllAutonomousStrategies(userId);
      res.json(strats);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Create New Autonomous Strategy (Defaults to armed: false)
  app.post('/api/autonomous/strategies', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const stratData = req.body;
      const newStrat = {
        id: `auto-${Date.now()}`,
        name: stratData.name || 'Autonomous Strategy',
        symbol: stratData.symbol || 'NIFTY',
        armed: false, // RULE 2: Default armed: false on creation
        productType: stratData.productType || 'NRML',
        legs: stratData.legs || [],
        entryRules: stratData.entryRules || { all: [{ field: 'ivRank', operator: '>', value: 50 }] },
        adjustmentRules: stratData.adjustmentRules,
        exitRules: stratData.exitRules,
        maxPositionSize: stratData.maxPositionSize || 5,
        status: 'DISARMED',
        createdAt: new Date().toISOString()
      };
      dbEngine.saveAutonomousStrategy(newStrat, userId);
      dbEngine.addAutonomousLog({
        id: `log-${Date.now()}`,
        strategyId: newStrat.id,
        strategyName: newStrat.name,
        timestamp: new Date().toISOString(),
        eventType: 'DISARMED',
        details: { action: 'CREATED', armed: false, symbol: newStrat.symbol }
      });
      res.json(newStrat);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Update / Arm / Disarm Autonomous Strategy
  app.put('/api/autonomous/strategies/:id', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const { id } = req.params;
      const existing = dbEngine.getAutonomousStrategy(id, userId);
      if (!existing) {
        return res.status(404).json({ error: 'Autonomous strategy not found' });
      }

      const updates = req.body;
      if (!updates || typeof updates!=='object' || Array.isArray(updates)) return res.status(400).json({error:'Invalid strategy updates'});
      if (existing.activeBasketId || existing.status === 'IN_POSITION') {
        if (updates.armed === true && existing.errorMessage) return res.status(409).json({error:'Unresolved basket must be reconciled before rearming'});
        if (Object.keys(updates).some(k=>k!=='armed')) return res.status(409).json({error:'Position-bearing strategy is immutable until reconciled'});
        if (updates.armed!==false) return res.status(409).json({error:'Position-bearing strategy cannot be rearmed by this endpoint'});
        dbEngine.saveAutonomousStrategy({...existing,armed:false},userId);
        return res.json({...existing,armed:false});
      }
      const allowed = ['name','symbol','armed','productType','legs','entryRules','adjustmentRules','exitRules','maxPositionSize'];
      if (Object.keys(updates).some(k=>!allowed.includes(k))) return res.status(400).json({error:'Unsupported strategy update'});
      if (updates.armed !== undefined && typeof updates.armed !== 'boolean') return res.status(400).json({error:'Invalid armed state'});
      const wasArmed = existing.armed;
      const updatedStrat = {...existing,...updates,id,userId};


      if (updatedStrat.armed && updatedStrat.status === 'DISARMED') {
        updatedStrat.status = 'WATCHING';
      } else if (!updatedStrat.armed) {
        updatedStrat.status = 'DISARMED';
      }

      dbEngine.saveAutonomousStrategy(updatedStrat, userId);

      if (wasArmed !== updatedStrat.armed) {
        dbEngine.addAutonomousLog({
          id: `log-${Date.now()}`,
          strategyId: updatedStrat.id,
          strategyName: updatedStrat.name,
          timestamp: new Date().toISOString(),
          eventType: updatedStrat.armed ? 'ARMED' : 'DISARMED',
          details: { armed: updatedStrat.armed, status: updatedStrat.status }
        });
      }

      res.json(updatedStrat);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Delete Autonomous Strategy
  app.delete('/api/autonomous/strategies/:id', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const { id } = req.params;
      const existing = dbEngine.getAutonomousStrategy(id, userId);
      if (!existing) return res.status(404).json({error:'Autonomous strategy not found'});
      if (existing.activeBasketId || existing.status==='IN_POSITION') return res.status(409).json({error:'Reconcile active basket before deleting strategy'});
      dbEngine.deleteAutonomousStrategy(id, userId);
      dbEngine.addAutonomousLog({
        id: `log-${Date.now()}`,
        strategyId: id,
        strategyName: existing?.name || id,
        timestamp: new Date().toISOString(),
        eventType: 'DISARMED',
        details: { action: 'DELETED' }
      });
      res.json({ success: true, id });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Global Kill Switch Endpoint
  app.post('/api/autonomous/kill-switch', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : 'ANONYMOUS';
      const reason = req.body?.reason || 'User clicked Kill Switch button';
      const result = globalAutonomousEngine.triggerKillSwitch(userId, reason);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Reset Global Kill Switch Endpoint
  app.post('/api/autonomous/kill-switch/reset', requireSuperAdmin as any, (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : 'ANONYMOUS';
      globalAutonomousEngine.resetKillSwitch(userId);
      res.json({ success: true, message: 'Kill Switch reset. Individual strategies may now be armed.' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Task 1: Simulated Circuit Breaker Verification Endpoint
  app.post('/api/autonomous/test-circuit-breaker', requireSuperAdmin as any, (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : 'ANONYMOUS';
      if (activeProvider.getProviderMode() !== 'PRACTICE') return res.status(409).json({ error: 'Circuit breaker test is practice-only' });
      const simulatedLoss = Number(req.body?.simulatedLoss) || -15000;
      if (!Number.isFinite(simulatedLoss) || simulatedLoss >= 0) return res.status(400).json({error:'Invalid simulated loss'});
      dbEngine.addAutonomousLog({
        id: `log-test-${Date.now()}`,
        strategyId: 'SIMULATED_TEST',
        strategyName: 'Simulated Loss Test',
        timestamp: new Date().toISOString(),
        eventType: 'EXIT_TRIGGERED',
        details: { pnl: simulatedLoss, note: 'Simulated loss for circuit breaker verification' }
      }, userId);

      const dailyPnl = dbEngine.getDailyAutonomousPnl(userId);
      const status = globalAutonomousEngine.getStatus(userId);

      // Trigger kill switch if threshold is breached
      if (dailyPnl <= status.safetyLimits.dailyLossThreshold && !status.isKillSwitchEngaged) {
        globalAutonomousEngine.triggerKillSwitch(
          userId,
          `Daily Loss Circuit Breaker breached via test trigger: Today P&L ₹${dailyPnl.toLocaleString()} <= threshold ₹${status.safetyLimits.dailyLossThreshold.toLocaleString()}`
        );
      }

      const updatedStatus = globalAutonomousEngine.getStatus(userId);

      res.json({
        simulatedLossLogged: simulatedLoss,
        currentDailyAutonomousPnl: dailyPnl,
        isKillSwitchEngaged: updatedStatus.isKillSwitchEngaged,
        killSwitchReason: updatedStatus.killSwitchReason
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Task 2: System Margin API Endpoint (Fetches real margin from active provider)
  app.get('/api/system/margin', requireSuperAdmin as any, async (req, res) => {
    try {
      const marginInfo = await activeProvider.getAvailableMargin();
      res.json(marginInfo || { available: 1000000, source: 'PRACTICE' });
    } catch (err: any) {
      console.warn('[SYSTEM MARGIN WARN] Error getting provider margin, fallback to default:', err?.message);
      res.json({ available: 1000000, source: 'PRACTICE' });
    }
  });

  // Audit Logs Endpoint
  app.get('/api/autonomous/logs', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : null;
      const strategyId = req.query.strategyId as string | undefined;
      const limit = req.query.limit !== undefined ? Math.min(Math.max(1, Number(req.query.limit) || 100), 500) : 100;
      const offset = req.query.offset !== undefined ? Math.max(0, Number(req.query.offset) || 0) : 0;
      const logs = dbEngine.getAutonomousLogs(strategyId, limit, userId, offset);
      res.json(logs);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ========================================================
  // 15-MINUTE 23 EMA / 50 EMA CROSSOVER ALERT SYSTEM ROUTES
  // ========================================================

  // 1. Get Live Status of All 3 Monitored Instruments (NIFTY 50, BANK NIFTY, SENSEX)
  app.get('/api/ema15m/status', (req, res) => {
    try {
      const statusList = globalEma15mEngine.getAllStatus();
      const marketHours = globalEma15mEngine.getMarketHoursStatus();
      res.json({
        instruments: statusList,
        marketHours,
        isEngineRunning: true,
        timestamp: new Date().toISOString()
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 2. Get 15-Minute Candles with Full Indicator Suite (EMA 23/50, RSI 14, VWAP, Bollinger Bands, ATR) for Charting
  app.get('/api/ema15m/candles', (req, res) => {
    try {
      const symbol = (req.query.symbol as string || 'NIFTY').toUpperCase() as Ema15mInstrument;
      const limit = Number(req.query.limit) || 100;
      const timeframe = (req.query.timeframe as string || '15m').toLowerCase();
      const range = req.query.range as string | undefined;
      const startDate = req.query.startDate as string | undefined;
      const endDate = req.query.endDate as string | undefined;
      const candles = globalEma15mEngine.getCandles(symbol, limit, timeframe, range, startDate, endDate);
      res.json(candles);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 2b. Force Sync Real Market Candles from Live Exchanges
  app.post('/api/ema15m/sync', requireAuth as any, async (req, res) => {
    try {
      const symbol = (req.body?.symbol || req.query?.symbol || 'NIFTY').toUpperCase() as Ema15mInstrument;
      const candles = await globalEma15mEngine.syncRealMarketData(symbol, 600);
      res.json({
        success: true,
        symbol,
        count: candles.length,
        latestPrice: candles[candles.length - 1]?.close,
        message: `Successfully synchronized ${candles.length} real market candles for ${symbol}`
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Adaptive Swing v2 RESEARCH PREVIEW: bounded, read-only, no broker order actions.
  // Returns explicit NO_TRADE when sideways/uncertain; scenarios cannot arm LIVE.
  app.get('/api/ema15m/adaptive-preview', requireAuth as any, async (req, res) => {
    const instrument = String(req.query.instrument || 'NIFTY').toUpperCase();
    const scenario = req.query.bias === undefined ? undefined : String(req.query.bias).toUpperCase();
    if (!['NIFTY', 'BANKNIFTY', 'SENSEX'].includes(instrument) ||
        (scenario !== undefined && !['BULLISH', 'BEARISH'].includes(scenario))) {
      return res.status(400).json({ error: 'Invalid instrument or research scenario bias' });
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      const preview = await getAdaptiveResearchPreview(
        instrument as AdaptiveInstrument,
        scenario as 'BULLISH' | 'BEARISH' | undefined
      );
      res.json(preview);
    } catch (err: any) {
      console.error('[EMA ADAPTIVE] Read-only research preview failed:', err?.message || err);
      res.status(503).json({
        mode: 'RESEARCH_ONLY', executionAuthorized: false,
        error: 'Adaptive research temporarily unavailable'
      });
    }
  });

  // 3. Get Crossover Signal History with Optional Filtering
  app.get('/api/ema15m/signals', (req, res) => {
    try {
      const symbol = req.query.symbol as string | undefined;
      const signalType = req.query.signalType as string | undefined;
      const limit = req.query.limit !== undefined ? Math.min(Math.max(1, Number(req.query.limit) || 100), 500) : 100;
      const offset = req.query.offset !== undefined ? Math.max(0, Number(req.query.offset) || 0) : 0;
      const signals = dbEngine.getEma15mSignals(symbol, signalType, limit, offset);
      res.json(signals);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 4. Run 15-Minute 23/50 EMA Strategy Backtester
  app.post('/api/ema15m/backtest', (req, res) => {
    try {
      const config = req.body;
      if (!config.instrument) {
        return res.status(400).json({ error: 'Instrument is required' });
      }
      const result = globalEma15mEngine.runBacktest(config);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 5. Get Notification Settings (Sanitizes telegramBotToken for non-admin viewers)
  app.get('/api/ema15m/settings', (req, res) => {
    try {
      const user = getUserFromRequest(req);
      const userId = user ? user.id : 'GLOBAL';
      const settings = dbEngine.getEmaNotificationSettings(userId);
      const isPrivileged = user && user.role === 'SUPERADMIN';
      const sanitized = {
        ...settings,
        telegramBotToken: settings.telegramBotToken
          ? (isPrivileged ? settings.telegramBotToken : '••••••••••••')
          : ''
      };
      res.json(sanitized);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Phase90: allow operators to inspect the NRML live-mode request and
  // unresolved broker-native stop release conditions. Read-only; no orders.
  app.get('/api/ema15m/nrml-live-status', requireSuperAdmin as any, (req, res) => {
    const user = (req as any).user;
    const userId = user ? user.id : 'GLOBAL';
    const settings = dbEngine.getEmaNotificationSettings(userId);
    res.setHeader('Cache-Control', 'no-store');
    res.json(getNrmlLiveStatus(
      settings.upstoxProductType || 'MIS',
      settings.liveBrokerExecutionEnabled
    ));
  });

  // Phase91: SUPERADMIN read-only live broker snapshot REVIEW, never a stop
  // placement or live NRML release. Explicit expected account/lot is a
  // comparison target, not independent verification of source ownership.
  app.post('/api/ema15m/nrml-broker-review', requireSuperAdmin as any, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const {expectedAccountId,instrumentKey,expectedLongQuantity,lotSize} =
      req.body || {};
    if(typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128||
       typeof instrumentKey!=='string'||instrumentKey.length<1||
       instrumentKey.length>256||
       !Number.isSafeInteger(expectedLongQuantity)||expectedLongQuantity<=0||
       !Number.isSafeInteger(lotSize)||lotSize<=0||
       expectedLongQuantity%lotSize!==0)
      return res.status(400).json({
        error: 'Exact account, instrument and positive lot-multiple expected NRML long quantity required.'
      });
    // UpstoxProvider's safe getVerifiedNrmlPositionRows() returns null on
    // error; do NOT use generic getPositions() (empty on API failure).
    // No broker order placement/modification/cancellation method is called.
    const report=await reviewNrmlBrokerReadOnly(activeProvider as any,{
      expectedAccountId,instrumentKey,expectedLongQuantity,lotSize
    });
    return res.json(report);
  });

  // Phase92: exact GTT STOPLOSS rule -> generated order -> exchange ref
  // research diagnostic. SUPERADMIN only, read-only; no live release.
  app.post('/api/ema15m/nrml-gtt-child-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {expectedAccountId,instrumentKey,gttOrderId,
      expectedLongQuantity,lotSize}=req.body||{};
    if(typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128||
       typeof instrumentKey!=='string'||instrumentKey.length<1||
       instrumentKey.length>256||
       typeof gttOrderId!=='string'||
       !/^GTT-[A-Za-z0-9-]{1,240}$/.test(gttOrderId)||
       !Number.isSafeInteger(expectedLongQuantity)||expectedLongQuantity<=0||
       !Number.isSafeInteger(lotSize)||lotSize<=0||
       expectedLongQuantity%lotSize!==0)
      return res.status(400).json({
        error:'Exact authenticated-account comparison target, option contract, GTT ID and positive lot-multiple quantity required.'
      });
    const report=await reviewNrmlGttChildReadOnly(activeProvider as any,{
      expectedAccountId,instrumentKey,gttOrderId,expectedLongQuantity,lotSize
    });
    return res.json(report);
  });

  // Phase108: SUPERADMIN read-only two-pass NRML GTT/child/position drift.
  // Multiple GETs are non-atomic; NEVER release live order or settle P&L.
  app.post('/api/ema15m/nrml-stop-lifecycle-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {expectedAccountId,instrumentKey,gttOrderId,
      expectedLongQuantity,lotSize}=req.body||{};
    if(typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128||
       typeof instrumentKey!=='string'||instrumentKey.length<1||
       instrumentKey.length>256||
       typeof gttOrderId!=='string'||
       !/^GTT-[A-Za-z0-9-]{1,240}$/.test(gttOrderId)||
       !Number.isSafeInteger(expectedLongQuantity)||expectedLongQuantity<=0||
       !Number.isSafeInteger(lotSize)||lotSize<=0||
       expectedLongQuantity%lotSize!==0)
      return res.status(400).json({
        error:'Exact broker account, NRML option, GTT and lot-multiple quantity are required.'
      });
    try{
      const report=await reviewNrmlStopLifecycleTwoPassReadOnly(
        activeProvider as any,{
          expectedAccountId,instrumentKey,gttOrderId,
          expectedLongQuantity,lotSize
        });
      return res.json(report);
    }catch{
      // Do not expose broker token, order identifiers or network errors.
      return res.status(503).json({
        state:'GTT_OR_CHILD_BROKER_SOURCE_INCOMPLETE',
        reasonCodes:['TWO_PASS_BROKER_OBSERVATIONS_UNAVAILABLE'],
        independentExchangeChildAckCertified:false,
        liveNrmlBuyAuthorized:false,brokerWrites:0,localWrites:0
      });
    }
  });

  // Phase109: Upstox v3 MULTIPLE GTT ENTRY -> original immutable BUY
  // provenance, STOPLOSS leg and no independent exchange ACK. GET-only.
  app.post('/api/ema15m/nrml-gtt-entry-provenance-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,gttOrderId}=req.body||{};
    if(typeof positionId!=='string'||!(/^[A-Za-z0-9_-]{1,128}$/).test(positionId)||
       typeof expectedAccountId!=='string'||
       !(/^[A-Za-z0-9_-]{1,128}$/).test(expectedAccountId)||
       typeof gttOrderId!=='string'||
       !(/^GTT-[A-Za-z0-9_-]{1,124}$/).test(gttOrderId))
      return res.status(400).json({
        error:'Unique durable NRML position, matching account and GTT id required.'
      });
    try{
      const matches=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(matches.length!==1||matches[0].productType!=='NRML'||
         matches[0].brokerAccountId!==expectedAccountId||
         !matches[0].brokerInstrumentKey||
         !['NSE_FO|','BSE_FO|'].some(prefix=>
           matches[0].brokerInstrumentKey!.startsWith(prefix))||
         !matches[0].entryBrokerOrderId||
         !Number.isSafeInteger(matches[0].quantity)||
         matches[0].quantity<=0||
         !Number.isSafeInteger(matches[0].lotSize)||
         matches[0].lotSize<=0||
         matches[0].quantity%matches[0].lotSize!==0)
        return res.status(409).json({
          error:'Original unique durable NRML option/lot/account evidence required.'
        });
      const p=matches[0],before=dbEngine.readEmaJointBuySellEvidence(positionId);
      const receipt=before.originalBuyReceipt;
      if(!receipt||!before.position||!before.entryAttempt||
         before.position.id!==p.id||
         before.position.brokerAccountId!==expectedAccountId||
         before.entryAttempt.id!==p.attemptId||
         before.entryAttempt.brokerAccountId!==expectedAccountId||
         !Array.isArray(before.originalBuyTrades)||
         before.originalBuyTrades.length===0||
         receipt.positionId!==p.id||
         receipt.accountId!==expectedAccountId||
         receipt.attemptId!==p.attemptId||
         receipt.instrumentKey!==p.brokerInstrumentKey||
         receipt.orderId!==p.entryBrokerOrderId||
         receipt.product!=='NRML'||
         receipt.originalQuantity!==p.quantity||
         typeof receipt.exchangeOrderId!=='string'||
         !/^[A-Za-z0-9_-]{1,128}$/.test(receipt.exchangeOrderId)||
         receipt.tradeCount!==before.originalBuyTrades.length||
         before.entryAttempt.brokerOrderId!==receipt.orderId||
         before.entryAttempt.orderStatus!=='FILLED')
        return res.status(409).json({
          error:'Immutable original BUY receipt and entry trade IDs missing or inconsistent.'
        });
      const broker=activeProvider as any;
      const started=broker?.getBrokerAuthEpoch?.();
      if(!Number.isSafeInteger(started)||started<1)
        return res.status(503).json({
          error:'Native broker session generation unavailable.'
        });
      const report=await reviewGttEntryOriginalNrmlBuyReadOnly(broker,{
        positionId,expectedAccountId,gttOrderId,
        instrumentKey:p.brokerInstrumentKey,
        originalBuyOrderId:receipt.orderId,
        originalBuyExchangeOrderId:receipt.exchangeOrderId,
        originalQuantity:p.quantity,lotSize:p.lotSize
      },before.originalBuyTrades);
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      const authAfter=broker.getLiveConnectionStatus?.();
      if(broker.getBrokerAuthEpoch()!==started||
         authAfter?.isConnected!==true||
         authAfter?.userId!==expectedAccountId||
         JSON.stringify(before)!==JSON.stringify(after))
        return res.status(409).json({
          state:'BROKER_ACCOUNT_OR_DURABLE_BUY_LEDGER_CHANGED_DURING_READ',
          nativeStopOrderExchangeAckCertified:false,
          liveNrmlBuyAuthorized:false,brokerWrites:0,localWrites:0
        });
      // Return no raw GTT/child IDs, tokens, accounts or trade receipts.
      return res.json(report);
    }catch{
      return res.status(503).json({
        error:'Read-only GTT/immutable BUY provenance evidence unavailable.'
      });
    }
  });

  // Phase110: SUPERADMIN existing native SELL DAY SL/SL-M research only.
  // DAY stop != overnight positional protection; NO BUY, SELL or GTT writes.
  app.post('/api/ema15m/nrml-existing-day-stop-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,stopOrderId}=req.body||{};
    const properId=(v:unknown)=>typeof v==='string'&&
      /^[A-Za-z0-9_-]{1,128}$/.test(v);
    if(!properId(positionId)||!properId(expectedAccountId)||
       !properId(stopOrderId))
      return res.status(400).json({
        error:'Exact durable position, broker account and existing SELL stop order ID required.'
      });
    try{
      const records=dbEngine.getOpenEmaLivePositions();
      const selected=records.filter(p=>p.id===positionId);
      if(selected.length!==1||selected[0].productType!=='NRML'||
         selected[0].brokerAccountId!==expectedAccountId||
         typeof selected[0].brokerInstrumentKey!=='string'||
         !['NSE_FO|','BSE_FO|'].some(pre=>
           selected[0].brokerInstrumentKey!.startsWith(pre))||
         !properId(selected[0].entryBrokerOrderId)||
         selected[0].entryBrokerOrderId===stopOrderId||
         !Number.isSafeInteger(selected[0].quantity)||
         !Number.isSafeInteger(selected[0].lotSize)||
         selected[0].quantity<=0||selected[0].lotSize<=0||
         selected[0].quantity%selected[0].lotSize!==0)
        return res.status(409).json({
          error:'Unique original NRML long, contract, filled BUY ID and whole lot required.'
        });
      const p=selected[0];
      const broker=activeProvider as any;
      const epoch=broker?.getBrokerAuthEpoch?.();
      if(!Number.isSafeInteger(epoch)||epoch<1)
        return res.status(503).json({
          error:'Local broker authentication generation unavailable.'
        });
      const report=await reviewExistingNrmlDayStopReadOnly(broker,{
        expectedAccountId,instrumentKey:p.brokerInstrumentKey!,
        originalBuyOrderId:p.entryBrokerOrderId!,
        stopOrderId,originalLongQuantity:p.quantity,lotSize:p.lotSize
      });
      const after=dbEngine.getOpenEmaLivePositions()
        .filter(x=>x.id===positionId);
      const auth=broker.getLiveConnectionStatus?.();
      if(broker.getBrokerAuthEpoch?.()!==epoch||
         auth?.isConnected!==true||auth?.userId!==expectedAccountId||
         after.length!==1||
         JSON.stringify(p)!==JSON.stringify(after[0]))
        return res.status(409).json({
          state:'BROKER_ACCOUNT_OR_DURABLE_NRML_POSITION_CHANGED_DURING_REVIEW',
          brokerExchangeStopAckIndependentlyCertified:false,
          overnightOptionGapProtectionCertified:false,
          liveNrmlBuyAuthorized:false,brokerWrites:0,localWrites:0
        });
      return res.json(report);
    }catch{
      return res.status(503).json({
        error:'Read-only native DAY stop order or local position unavailable.'
      });
    }
  });

  // Phase111: multi-week long-option premium debit risk & uncovered
  // overnight transitions. SUPERADMIN, broker GETs only, NO LIVE release.
  app.post('/api/ema15m/nrml-multiweek-carry-risk-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,side,declaredExpiryDate,
      horizonWeeks,declaredDebitBudgetINR,stopOrderId}=req.body||{};
    const safeId=(v:unknown)=>typeof v==='string'&&
      /^[A-Za-z0-9_-]{1,128}$/.test(v);
    if(!safeId(positionId)||!safeId(expectedAccountId)||
       !['LONG_CALL','LONG_PUT'].includes(side)||
       ![1,2,4,8].includes(horizonWeeks)||
       typeof declaredExpiryDate!=='string'||
       !/^\d{4}-\d\d-\d\d$/.test(declaredExpiryDate)||
       typeof declaredDebitBudgetINR!=='number'||
       !Number.isFinite(declaredDebitBudgetINR)||
       declaredDebitBudgetINR<=0||
       (stopOrderId!==undefined&&!safeId(stopOrderId)))
      return res.status(400).json({
        error:'Exact NRML position/account, declared CALL/PUT, expiry, 1/2/4/8 weeks and positive debit risk budget required.'
      });
    try{
      const current=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(current.length!==1||current[0].productType!=='NRML'||
         current[0].brokerAccountId!==expectedAccountId||
         typeof current[0].brokerInstrumentKey!=='string'||
         !['NSE_FO|','BSE_FO|'].some(prefix=>
           current[0].brokerInstrumentKey!.startsWith(prefix))||
         !safeId(current[0].entryBrokerOrderId)||
         !Number.isSafeInteger(current[0].quantity)||
         current[0].quantity<=0||
         !Number.isSafeInteger(current[0].lotSize)||
         current[0].lotSize<=0||
         current[0].quantity%current[0].lotSize!==0||
         typeof current[0].entryPrice!=='number'||
         !Number.isFinite(current[0].entryPrice)||
         current[0].entryPrice<=0||
         (stopOrderId!==undefined&&
           stopOrderId===current[0].entryBrokerOrderId))
        return res.status(409).json({
          error:'Original unique durable fully-paid NRML long and whole lot evidence required.'
        });
      const p=current[0];
      const original=dbEngine.readEmaJointBuySellEvidence(positionId);
      const receipt=original.originalBuyReceipt;
      if(!receipt||!original.position||!original.entryAttempt||
         !Array.isArray(original.originalBuyTrades)||
         original.originalBuyTrades.length===0||
         original.position.id!==p.id||
         original.position.brokerAccountId!==expectedAccountId||
         original.entryAttempt.id!==p.attemptId||
         original.entryAttempt.orderStatus!=='FILLED'||
         original.entryAttempt.brokerOrderId!==p.entryBrokerOrderId||
         receipt.positionId!==p.id||
         receipt.accountId!==expectedAccountId||
         receipt.orderId!==p.entryBrokerOrderId||
         receipt.originalQuantity!==p.quantity||
         receipt.product!=='NRML'||
         receipt.tradeCount!==original.originalBuyTrades.length||
         !immutableOriginalDebitMatchesReceipt({
           originalQuantity:p.quantity,entryUnitPremiumINR:p.entryPrice,
           exchangeOrderId:receipt.exchangeOrderId,
           tradeCount:receipt.tradeCount,
           trades:original.originalBuyTrades
         })||
         typeof receipt.brokerReportedAveragePrice!=='number'||
         !Number.isFinite(receipt.brokerReportedAveragePrice)||
         Math.abs(receipt.brokerReportedAveragePrice-p.entryPrice)>0.011)
        return res.status(409).json({
          error:'Original immutable BUY receipt and durable unit premium disagree.'
        });
      const broker=activeProvider as any;
      const auth=broker?.getLiveConnectionStatus?.();
      const epoch=broker?.getBrokerAuthEpoch?.();
      if(auth?.isConnected!==true||auth?.userId!==expectedAccountId||
         !Number.isSafeInteger(epoch)||epoch<1||
         typeof broker.getVerifiedNrmlPositionRows!=='function'||
         typeof broker.getOrderBook!=='function'||
         typeof broker.getGttOrders!=='function')
        return res.status(503).json({
          error:'Authenticated broker epoch and current account read-only GETs required.'
        });
      const same=()=>{
        const a=broker.getLiveConnectionStatus();
        return a?.isConnected===true&&a.userId===expectedAccountId&&
          broker.getBrokerAuthEpoch()===epoch;
      };
      const fetchCensus=async()=>{
        const [positions,orderBook,gttOrders]=await Promise.all([
          broker.getVerifiedNrmlPositionRows(),
          broker.getOrderBook(),broker.getGttOrders()
        ]);
        return {positions,orderBook,gttOrders};
      };
      const first=await fetchCensus();
      if(!same())return res.status(409).json({
        error:'Broker account or authentication epoch changed during carry review.'
      });
      const dayStop=stopOrderId!==undefined?
        await reviewExistingNrmlDayStopReadOnly(broker,{
          expectedAccountId,
          instrumentKey:p.brokerInstrumentKey!,
          originalBuyOrderId:p.entryBrokerOrderId!,
          stopOrderId,originalLongQuantity:p.quantity,lotSize:p.lotSize
        }):null;
      if(!same())return res.status(409).json({
        error:'Broker session changed during native DAY stop review.'
      });
      const last=await fetchCensus();
      if(!same()||JSON.stringify(first)!==JSON.stringify(last))
        return res.status(409).json({
          error:'Broker account/position/order/GTT snapshots changed during carry review.'
        });
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      const afterPosition=dbEngine.getOpenEmaLivePositions()
        .filter(x=>x.id===positionId);
      if(afterPosition.length!==1||
         JSON.stringify(p)!==JSON.stringify(afterPosition[0])||
         JSON.stringify(original)!==JSON.stringify(after))
        return res.status(409).json({
          error:'Durable NRML journal or original BUY receipt changed during review.'
        });
      const report=reviewMultiweekNrmlCarryDebitRisk({
        expectedAccountId,
        instrumentKey:p.brokerInstrumentKey!,
        originalBuyOrderId:p.entryBrokerOrderId!,
        product:'NRML',side,originalQuantity:p.quantity,
        lotSize:p.lotSize,
        observedAt:new Date().toISOString(),
        declaredExpiryDate,horizonWeeks,
        originalUnitPremiumINR:p.entryPrice,
        declaredDebitBudgetINR,
        ...(stopOrderId===undefined?{}:{
          inspectedDayStopOrderId:stopOrderId
        })
      },{...last,existingDayStopReport:dayStop});
      // Even a valid debit budget has no approval or overnight exchange ACK.
      return res.json(report);
    }catch{
      return res.status(503).json({
        error:'Read-only NRML multiweek debit/expiry/stop review unavailable.'
      });
    }
  });

  // Phase112: existing SINGLE GTT ENTRY SELL/BELOW, NOT a new BUY, NOT
  // exchange-native stop or live permission. Eight broker GETs; no writes.
  app.post('/api/ema15m/nrml-existing-single-sell-gtt-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,gttOrderId,horizonWeeks}=req.body||{};
    const properId=(v:unknown)=>typeof v==='string'&&
      /^[A-Za-z0-9_-]{1,128}$/.test(v);
    if(!properId(positionId)||!properId(expectedAccountId)||
       typeof gttOrderId!=='string'||
       !/^GTT-[A-Za-z0-9-]{1,124}$/.test(gttOrderId)||
       ![1,2,4,8].includes(horizonWeeks))
      return res.status(400).json({
        error:'Unique NRML position/account/GTT and 1/2/4/8 week horizon required.'
      });
    try{
      const positions=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(positions.length!==1||positions[0].status!=='OPEN'||
         positions[0].productType!=='NRML'||
         positions[0].brokerAccountId!==expectedAccountId||
         typeof positions[0].brokerInstrumentKey!=='string'||
         !['NSE_FO|','BSE_FO|'].some(pre=>
           positions[0].brokerInstrumentKey!.startsWith(pre))||
         !properId(positions[0].entryBrokerOrderId)||
         !Number.isSafeInteger(positions[0].quantity)||
         !Number.isSafeInteger(positions[0].lotSize)||
         positions[0].quantity<=0||positions[0].lotSize<=0||
         positions[0].quantity%positions[0].lotSize!==0)
        return res.status(409).json({
          error:'Exactly one open NRML long and original whole-lot BUY required.'
        });
      const p=positions[0],prior=dbEngine.readEmaJointBuySellEvidence(positionId);
      const receipt=prior.originalBuyReceipt;
      if(!receipt||!prior.position||!prior.entryAttempt||
         prior.position.id!==p.id||
         prior.position.brokerAccountId!==expectedAccountId||
         prior.entryAttempt.id!==p.attemptId||
         prior.entryAttempt.brokerAccountId!==expectedAccountId||
         prior.entryAttempt.orderStatus!=='FILLED'||
         prior.entryAttempt.brokerOrderId!==p.entryBrokerOrderId||
         receipt.positionId!==p.id||
         receipt.accountId!==expectedAccountId||
         receipt.attemptId!==p.attemptId||
         receipt.orderId!==p.entryBrokerOrderId||
         receipt.product!=='NRML'||
         receipt.instrumentKey!==p.brokerInstrumentKey||
         receipt.originalQuantity!==p.quantity||
         !immutableOriginalDebitMatchesReceipt({
           originalQuantity:p.quantity,
           entryUnitPremiumINR:p.entryPrice,
           exchangeOrderId:receipt.exchangeOrderId,
           tradeCount:receipt.tradeCount,
           trades:prior.originalBuyTrades
         }))
        return res.status(409).json({
          error:'Immutable original filled NRML BUY trade provenance missing or inconsistent.'
        });
      const broker=activeProvider as any;
      const auth=broker?.getLiveConnectionStatus?.();
      const epoch=broker?.getBrokerAuthEpoch?.();
      if(auth?.isConnected!==true||auth.userId!==expectedAccountId||
         !Number.isSafeInteger(epoch)||epoch<1)
        return res.status(503).json({
          error:'Authenticated broker account/session unavailable.'
        });
      const result=await reviewExistingSingleSellGttTwoPassReadOnly(broker,{
        expectedAccountId,instrumentKey:p.brokerInstrumentKey!,
        originalBuyOrderId:p.entryBrokerOrderId!,
        gttOrderId,originalLongQuantity:p.quantity,
        lotSize:p.lotSize,horizonWeeks,observedAt:new Date().toISOString()
      });
      const finalAuth=broker.getLiveConnectionStatus?.();
      const finalPosition=dbEngine.getOpenEmaLivePositions()
        .filter(x=>x.id===positionId);
      const latest=dbEngine.readEmaJointBuySellEvidence(positionId);
      if(broker.getBrokerAuthEpoch?.()!==epoch||
         finalAuth?.isConnected!==true||
         finalAuth?.userId!==expectedAccountId||
         finalPosition.length!==1||
         JSON.stringify(p)!==JSON.stringify(finalPosition[0])||
         JSON.stringify(prior)!==JSON.stringify(latest))
        return res.status(409).json({
          state:'BROKER_OR_DURABLE_BUY_JOURNAL_CHANGED_DURING_SELL_GTT_REVIEW',
          exchangeNativeStopAckCertified:false,
          liveNrmlBuyAuthorized:false,brokerWrites:0,localWrites:0
        });
      return res.json(result);
    }catch{
      return res.status(503).json({
        error:'Read-only existing SINGLE SELL GTT broker audit unavailable.'
      });
    }
  });

  // Phase113: SUPERADMIN read-only GTT ENTRY SELL generated LIMIT child,
  // trade-ID/fill/net conservation. No native stop or closure approval.
  app.post('/api/ema15m/nrml-single-sell-gtt-child-fill-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,gttOrderId}=req.body||{};
    const properId=(x:unknown)=>typeof x==='string'&&
      /^[A-Za-z0-9_-]{1,128}$/.test(x);
    if(!properId(positionId)||!properId(expectedAccountId)||
       typeof gttOrderId!=='string'||
       !/^GTT-[A-Za-z0-9-]{1,124}$/.test(gttOrderId))
      return res.status(400).json({
        error:'Exact NRML durable position, account and GTT order ID required.'
      });
    try{
      const all=dbEngine.getOpenEmaLivePositions();
      const selected=all.filter(p=>p.id===positionId);
      if(selected.length!==1||
         !['OPEN','EXIT_PENDING'].includes(selected[0].status)||
         selected[0].productType!=='NRML'||
         selected[0].brokerAccountId!==expectedAccountId||
         typeof selected[0].brokerInstrumentKey!=='string'||
         !['NSE_FO|','BSE_FO|'].some(pre=>
           selected[0].brokerInstrumentKey!.startsWith(pre))||
         !properId(selected[0].entryBrokerOrderId)||
         !Number.isSafeInteger(selected[0].quantity)||
         !Number.isSafeInteger(selected[0].lotSize)||
         selected[0].quantity<=0||selected[0].lotSize<=0||
         selected[0].quantity%selected[0].lotSize!==0||
         all.filter(p=>p.brokerAccountId===expectedAccountId&&
           p.productType==='NRML'&&
           p.brokerInstrumentKey===selected[0].brokerInstrumentKey).length!==1)
        return res.status(409).json({
          error:'Unique same-account original NRML option long and whole lot required.'
        });
      const p=selected[0],before=dbEngine.readEmaJointBuySellEvidence(positionId);
      const receipt=before.originalBuyReceipt;
      if(!receipt||!before.position||!before.entryAttempt||
         !Array.isArray(before.originalBuyTrades)||
         before.position.id!==p.id||
         before.position.brokerAccountId!==expectedAccountId||
         before.entryAttempt.id!==p.attemptId||
         before.entryAttempt.brokerAccountId!==expectedAccountId||
         before.entryAttempt.orderStatus!=='FILLED'||
         before.entryAttempt.brokerOrderId!==p.entryBrokerOrderId||
         receipt.positionId!==p.id||receipt.accountId!==expectedAccountId||
         receipt.attemptId!==p.attemptId||
         receipt.orderId!==p.entryBrokerOrderId||
         receipt.product!=='NRML'||
         receipt.instrumentKey!==p.brokerInstrumentKey||
         receipt.originalQuantity!==p.quantity||
         !immutableOriginalDebitMatchesReceipt({
           originalQuantity:p.quantity,
           entryUnitPremiumINR:p.entryPrice,
           exchangeOrderId:receipt.exchangeOrderId,
           tradeCount:receipt.tradeCount,
           trades:before.originalBuyTrades
         }))
        return res.status(409).json({
          error:'Original immutable BUY receipt and historical trade IDs inconsistent.'
        });
      const broker=activeProvider as any;
      const auth=broker?.getLiveConnectionStatus?.();
      const epoch=broker?.getBrokerAuthEpoch?.();
      if(auth?.isConnected!==true||auth.userId!==expectedAccountId||
         !Number.isSafeInteger(epoch)||epoch<1)
        return res.status(503).json({
          error:'Broker account and local authentication session unavailable.'
        });
      const result=await reviewTriggeredSingleSellGttTwoPassReadOnly(broker,{
        expectedAccountId,instrumentKey:p.brokerInstrumentKey!,
        originalBuyOrderId:p.entryBrokerOrderId!,
        gttOrderId,originalLongQuantity:p.quantity,lotSize:p.lotSize
      });
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      const afterPositions=dbEngine.getOpenEmaLivePositions();
      const final=afterPositions.filter(x=>x.id===positionId);
      const lastAuth=broker.getLiveConnectionStatus?.();
      if(broker.getBrokerAuthEpoch?.()!==epoch||
         lastAuth?.isConnected!==true||
         lastAuth.userId!==expectedAccountId||
         final.length!==1||
         afterPositions.filter(x=>x.brokerAccountId===expectedAccountId&&
           x.productType==='NRML'&&
           x.brokerInstrumentKey===p.brokerInstrumentKey).length!==1||
         JSON.stringify(p)!==JSON.stringify(final[0])||
         JSON.stringify(before)!==JSON.stringify(after))
        return res.status(409).json({
          state:'BROKER_ACCOUNT_OR_DURABLE_NRML_RECEIPTS_CHANGED_DURING_REVIEW',
          brokerExchangeNativeProtectiveStopAckCertified:false,
          automaticPositionClosureAuthorized:false,
          liveNrmlBuyAuthorized:false,brokerWrites:0,localWrites:0
        });
      return res.json(result);
    }catch{
      return res.status(503).json({
        error:'Read-only GTT child order/SELL fills/NRML net review unavailable.'
      });
    }
  });

  // Phase114: missing/triggered/cancelled SINGLE SELL GTT after restart.
  // SUPERADMIN GET-only; no auto SELL retry, CLOSED or P&L.
  app.post('/api/ema15m/nrml-single-sell-gtt-restart-quarantine-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,gttOrderId}=req.body||{};
    const properId=(x:unknown)=>typeof x==='string'&&
      /^[A-Za-z0-9_-]{1,128}$/.test(x);
    if(!properId(positionId)||!properId(expectedAccountId)||
       typeof gttOrderId!=='string'||
       !/^GTT-[A-Za-z0-9-]{1,124}$/.test(gttOrderId))
      return res.status(400).json({
        error:'Exact durable NRML position/account/GTT required for restart quarantine.'
      });
    try{
      const all=dbEngine.getOpenEmaLivePositions();
      const matching=all.filter(p=>p.id===positionId);
      if(matching.length!==1||
         !['OPEN','EXIT_PENDING'].includes(matching[0].status)||
         matching[0].productType!=='NRML'||
         matching[0].brokerAccountId!==expectedAccountId||
         typeof matching[0].brokerInstrumentKey!=='string'||
         !['NSE_FO|','BSE_FO|'].some(prefix=>
           matching[0].brokerInstrumentKey!.startsWith(prefix))||
         !properId(matching[0].entryBrokerOrderId)||
         !Number.isSafeInteger(matching[0].quantity)||
         !Number.isSafeInteger(matching[0].lotSize)||
         matching[0].quantity<=0||matching[0].lotSize<=0||
         matching[0].quantity%matching[0].lotSize!==0||
         all.filter(x=>x.brokerAccountId===expectedAccountId&&
           x.productType==='NRML'&&
           x.brokerInstrumentKey===matching[0].brokerInstrumentKey).length!==1)
        return res.status(409).json({
          error:'Unique durable same-account original NRML option whole-lot long required.'
        });
      const p=matching[0],before=dbEngine.readEmaJointBuySellEvidence(positionId);
      const receipt=before.originalBuyReceipt;
      if(!receipt||!before.position||!before.entryAttempt||
         !Array.isArray(before.originalBuyTrades)||
         before.position.id!==p.id||
         before.position.brokerAccountId!==expectedAccountId||
         before.entryAttempt.id!==p.attemptId||
         before.entryAttempt.brokerAccountId!==expectedAccountId||
         before.entryAttempt.orderStatus!=='FILLED'||
         before.entryAttempt.brokerOrderId!==p.entryBrokerOrderId||
         receipt.positionId!==p.id||receipt.accountId!==expectedAccountId||
         receipt.attemptId!==p.attemptId||
         receipt.orderId!==p.entryBrokerOrderId||
         receipt.product!=='NRML'||
         receipt.instrumentKey!==p.brokerInstrumentKey||
         receipt.originalQuantity!==p.quantity||
         !immutableOriginalDebitMatchesReceipt({
           originalQuantity:p.quantity,
           entryUnitPremiumINR:p.entryPrice,
           exchangeOrderId:receipt.exchangeOrderId,
           tradeCount:receipt.tradeCount,
           trades:before.originalBuyTrades
         }))
        return res.status(409).json({
          error:'Original durable filled NRML BUY and trade provenance unavailable.'
        });
      const broker=activeProvider as any;
      const startAuth=broker?.getLiveConnectionStatus?.();
      const startEpoch=broker?.getBrokerAuthEpoch?.();
      if(startAuth?.isConnected!==true||
         startAuth.userId!==expectedAccountId||
         !Number.isSafeInteger(startEpoch)||startEpoch<1)
        return res.status(503).json({
          error:'Authenticated broker account and local session required.'
        });
      const report=await reviewSingleSellGttRestartTwoPassReadOnly(broker,{
        expectedAccountId,
        instrumentKey:p.brokerInstrumentKey!,
        originalBuyOrderId:p.entryBrokerOrderId!,
        gttOrderId,originalLongQuantity:p.quantity,lotSize:p.lotSize
      });
      const finalAuth=broker.getLiveConnectionStatus?.();
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      const finalPositions=dbEngine.getOpenEmaLivePositions();
      const fresh=finalPositions.filter(x=>x.id===positionId);
      if(broker.getBrokerAuthEpoch?.()!==startEpoch||
         finalAuth?.isConnected!==true||
         finalAuth.userId!==expectedAccountId||
         fresh.length!==1||
         finalPositions.filter(x=>x.brokerAccountId===expectedAccountId&&
           x.productType==='NRML'&&
           x.brokerInstrumentKey===p.brokerInstrumentKey).length!==1||
         JSON.stringify(p)!==JSON.stringify(fresh[0])||
         JSON.stringify(before)!==JSON.stringify(after))
        return res.status(409).json({
          state:'BROKER_ACCOUNT_OR_DURABLE_NRML_RECEIPTS_CHANGED_DURING_RESTART',
          duplicateSellRetryAuthorized:false,
          closedPositionWriteAuthorized:false,
          liveNrmlBuyAuthorized:false,brokerWrites:0,localWrites:0
        });
      return res.json(report);
    }catch{
      return res.status(503).json({
        error:'Read-only NRML GTT restart broker census unavailable.'
      });
    }
  });

  // Phase115: only when an existing SINGLE SELL GTT disappeared:
  // Phase114 current GTT + Phase104 complete historical FO BUY/SELL IDs
  // + fresh NRML net. No GTT/order writes, CLOSED or P&L.
  app.post('/api/ema15m/nrml-missing-gtt-historical-sell-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId,gttOrderId}=req.body||{};
    const idOk=(x:unknown)=>typeof x==='string'&&
      /^[A-Za-z0-9_-]{1,128}$/.test(x);
    if(!idOk(positionId)||!idOk(expectedAccountId)||
       typeof gttOrderId!=='string'||
       !/^GTT-[A-Za-z0-9-]{1,124}$/.test(gttOrderId))
      return res.status(400).json({
        error:'Exact durable NRML position, broker account and missing GTT id required.'
      });
    try{
      const positions=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(positions.length!==1||positions[0].status!=='EXIT_PENDING'||
         positions[0].productType!=='NRML'||
         positions[0].brokerAccountId!==expectedAccountId||
         typeof positions[0].brokerInstrumentKey!=='string'||
         !['NSE_FO|','BSE_FO|'].some(pre=>
           positions[0].brokerInstrumentKey!.startsWith(pre))||
         !idOk(positions[0].entryBrokerOrderId)||
         !idOk(positions[0].exitBrokerOrderId)||
         !Number.isSafeInteger(positions[0].quantity)||
         !Number.isSafeInteger(positions[0].lotSize)||
         positions[0].quantity<=0||positions[0].lotSize<=0||
         positions[0].quantity%positions[0].lotSize!==0||
         !positions[0].entryTimestamp)
        return res.status(409).json({
          error:'Unique EXIT_PENDING original NRML option and durable SELL attempt required.'
        });
      const p=positions[0],before=dbEngine.readEmaJointBuySellEvidence(positionId);
      const receipt=before.originalBuyReceipt;
      if(!receipt||!before.position||!before.entryAttempt||
         before.position.id!==p.id||
         before.position.brokerAccountId!==expectedAccountId||
         before.position.exitFilledQuantity!==0||
         before.entryAttempt.id!==p.attemptId||
         before.entryAttempt.orderStatus!=='FILLED'||
         before.entryAttempt.brokerOrderId!==p.entryBrokerOrderId||
         receipt.positionId!==p.id||
         receipt.accountId!==expectedAccountId||
         receipt.attemptId!==p.attemptId||
         receipt.orderId!==p.entryBrokerOrderId||
         receipt.instrumentKey!==p.brokerInstrumentKey||
         receipt.product!=='NRML'||receipt.originalQuantity!==p.quantity||
         !immutableOriginalDebitMatchesReceipt({
           originalQuantity:p.quantity,entryUnitPremiumINR:p.entryPrice,
           exchangeOrderId:receipt.exchangeOrderId,
           tradeCount:receipt.tradeCount,
           trades:before.originalBuyTrades
         })||
         !Array.isArray(before.trades)||before.trades.length===0||
         !Array.isArray(before.observations)||
         before.observations.length===0)
        return res.status(409).json({
          error:'Immutable original BUY and same-position SELL child receipts incomplete.'
        });
      const last=before.observations[before.observations.length-1];
      if(last.brokerOrderId!==p.exitBrokerOrderId||
         last.requestedQuantity!==p.quantity||
         typeof last.filledQuantity!=='number'||
         !Number.isSafeInteger(last.filledQuantity)||
         last.filledQuantity<=0||last.filledQuantity>p.quantity)
        return res.status(409).json({
          error:'Durable original exit SELL observation not fully attributable.'
        });
      const broker=activeProvider as any;
      const startAuth=broker?.getLiveConnectionStatus?.();
      const localEpoch=broker?.getBrokerAuthEpoch?.();
      const historyEpoch=broker?.getHistoricalFoAuthEpoch?.();
      if(startAuth?.isConnected!==true||
         startAuth.userId!==expectedAccountId||
         !Number.isSafeInteger(localEpoch)||localEpoch<1||
         !Number.isSafeInteger(historyEpoch)||historyEpoch<1||
         typeof broker.getVerifiedLivePositionQuantity!=='function'||
         typeof broker.getHistoricalFoTradesPage!=='function')
        return res.status(503).json({
          error:'Authenticated Upstox GTT, historical FO, account epoch or net unavailable.'
        });
      const same=()=>{
        const a=broker.getLiveConnectionStatus();
        return a?.isConnected===true&&a.userId===expectedAccountId&&
          broker.getBrokerAuthEpoch()===localEpoch&&
          broker.getHistoricalFoAuthEpoch()===historyEpoch;
      };
      const gttScope={
        expectedAccountId,
        instrumentKey:p.brokerInstrumentKey!,
        originalBuyOrderId:p.entryBrokerOrderId!,
        gttOrderId,originalLongQuantity:p.quantity,lotSize:p.lotSize
      };
      const initial=await reviewSingleSellGttRestartTwoPassReadOnly(
        broker,gttScope
      );
      if(!same())return res.status(409).json({
        error:'Broker account/session changed after missing GTT restart review.'
      });
      if(!['MISSING_GTT_PARENT_REQUIRES_BROKER_HISTORY_MANUAL_REVIEW',
            'MISSING_GTT_ORPHAN_SELL_CHILD_MANUAL_REVIEW']
          .includes(initial.state)||initial.brokerReadPasses!==2)
        return res.status(409).json({
          state:'ORIGINAL_GTT_PARENT_NOT_STABLY_MISSING_FOR_HISTORICAL_JOIN',
          liveNrmlBuyAuthorized:false,
          automaticPositionClosureAuthorized:false,
          realisedPnlWriteAuthorized:false,brokerWrites:0,localWrites:0
        });
      const indianDay=(d:Date):string=>{
        const parts=new Intl.DateTimeFormat('en-GB',{
          timeZone:'Asia/Kolkata',
          year:'numeric',month:'2-digit',day:'2-digit'
        }).formatToParts(d);
        const f=(t:string)=>parts.find(x=>x.type===t)?.value||'';
        return f('year')+'-'+f('month')+'-'+f('day');
      };
      const entryTimestamp=new Date(p.entryTimestamp);
      if(!Number.isFinite(entryTimestamp.getTime()))
        return res.status(409).json({
          error:'Original broker option entry date is invalid.'
        });
      const entryDate=indianDay(entryTimestamp),now=indianDay(new Date());
      const exchange=p.brokerInstrumentKey!.startsWith('NSE_FO|')?
        'NFO' as const:'BFO' as const;
      const history=await reviewHistoricalFoTradeHistoryReadOnly(broker,{
        expectedAccountId,startDate:entryDate,endDate:now,
        entryTradeDate:entryDate,asOfDate:now,
        underlyingSymbol:p.instrument,optionType:p.optionType,
        strikePrice:p.strikePrice,expiryDate:p.expiryDate,
        exchange,originalBuyQuantity:p.quantity,
        exitedSellQuantity:last.filledQuantity
      },before.originalBuyTrades,before.trades);
      if(!same())return res.status(409).json({
        error:'Broker authentication epoch changed during historical FO GET.'
      });
      const freshNet=await broker.getVerifiedLivePositionQuantity(
        p.brokerInstrumentKey!,'NRML'
      );
      if(!same())return res.status(409).json({
        error:'Broker account switched during NRML net GET.'
      });
      const repeated=await reviewSingleSellGttRestartTwoPassReadOnly(
        broker,gttScope
      );
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      const final=dbEngine.getOpenEmaLivePositions()
        .filter(x=>x.id===positionId);
      if(!same()||repeated.brokerReadPasses!==2||
         repeated.state!==initial.state||
         JSON.stringify(initial)!==JSON.stringify(repeated)||
         final.length!==1||
         JSON.stringify(p)!==JSON.stringify(final[0])||
         JSON.stringify(before)!==JSON.stringify(after))
        return res.status(409).json({
          state:'BROKER_GTT_OR_DURABLE_BUY_SELL_RECEIPT_DRIFT_DURING_HISTORICAL_JOIN',
          duplicateSellRetryAuthorized:false,
          automaticPositionClosureAuthorized:false,
          realisedPnlWriteAuthorized:false,liveNrmlBuyAuthorized:false,
          brokerWrites:0,localWrites:0
        });
      return res.json(auditMissingGttHistoricalExitJoin({
        originalLongQuantity:p.quantity,lotSize:p.lotSize,
        immutableBuyTradeCount:before.originalBuyTrades.length,
        immutableSellTradeCount:before.trades.length,
        immutableSellFilledQuantity:last.filledQuantity
      },{restart:repeated,history,freshBrokerNet:freshNet}));
    }catch{
      return res.status(503).json({
        error:'Read-only missing GTT and historical F&O trade provenance unavailable.'
      });
    }
  });

  // Phase95: durable local NRML position/entry journal against read-only
  // Upstox account positions, ordinary orderbook, and full GTT list after
  // restart. A review NEVER dispatches a BUY/SELL or retries unknown ACKs.
  app.post('/api/ema15m/nrml-restart-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>256||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>256)
      return res.status(400).json({
        error:'Exact durable position ID and expected broker account required.'
      });
    try{
      const positions=dbEngine.getOpenEmaLivePositions();
      const matches=positions.filter(p=>p.id===positionId);
      if(matches.length!==1||matches[0].productType!=='NRML'||
         matches[0].brokerAccountId!==expectedAccountId)
        return res.status(409).json({
          error:'No uniquely matching open NRML durable position and broker account.'
        });
      const p=matches[0];
      const entryAttempt=dbEngine.getEmaLiveOrderAttemptById(p.attemptId);
      const report=await reviewNrmlRestartReadOnly(activeProvider as any,{
        expectedAccountId,expectedPositionId:positionId,
        journalPositions:positions,entryAttempt
      });
      return res.json(report);
    }catch{
      return res.status(503).json({
        error:'Durable NRML journal or read-only broker review unavailable.'
      });
    }
  });

  // Phase98: SUPERADMIN read-only SELL-fill diagnostic. Neither an
  // Upstox placeOrder ACK nor even a consistent broker-reported trade set
  // authorises automatic CLOSED/P&L, NRML live BUY or duplicate SELL retry.
  app.post('/api/ema15m/live-exit-fill-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>256||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>256)
      return res.status(400).json({
        error:'Exact durable exit position and connected broker-account comparison target required.'
      });
    try{
      const matches=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(matches.length!==1||matches[0].status!=='EXIT_PENDING'||
         matches[0].brokerAccountId!==expectedAccountId||
         !matches[0].exitBrokerOrderId)
        return res.status(409).json({
          error:'No unique matching EXIT_PENDING broker-acknowledged position to inspect.'
        });
      const p=matches[0];
      // A position with previously recorded SELL fills requires a persisted
      // per-child requested size and lifecycle ledger, not a reconstructed
      // order quantity from a potentially already-updated cumulative field.
      if(p.exitFilledQuantity!==0||
         !Number.isSafeInteger(p.quantity)||p.quantity<=0||
         !Number.isSafeInteger(p.lotSize)||p.lotSize<=0||
         p.quantity%p.lotSize!==0||
         !p.brokerInstrumentKey)
        return res.status(409).json({
          error:'Original submitted SELL quantity or native option lot not independently reconstructable.'
        });
      const brokerAuth=typeof (activeProvider as any)?.getLiveConnectionStatus==='function'
        ?(activeProvider as any).getLiveConnectionStatus():null;
      if(brokerAuth?.isConnected!==true||
         brokerAuth?.userId!==expectedAccountId)
        return res.status(503).json({
          error:'Connected broker account could not be independently matched.'
        });
      const report=await reviewBrokerExitFillReadOnly(activeProvider as any,{
        instrumentKey:p.brokerInstrumentKey,
        product:p.productType,
        orderId:p.exitBrokerOrderId,
        requestedSellQuantity:p.quantity,
        lotSize:p.lotSize
      });
      return res.json(report);
    }catch{
      return res.status(503).json({
        error:'Read-only live exit fill evidence review unavailable.'
      });
    }
  });

  // Phase99: explicit SUPERADMIN local evidence capture. Reads actual Upstox
  // child, unique trades, full order book and latest native portfolio, then
  // appends immutable local trade IDs/child observation in one SQLite TX.
  // This route writes ONLY local diagnostic journal; never sends a broker
  // order, creates GTT, changes position CLOSED, books P&L or permits retry.
  app.post('/api/ema15m/live-exit-evidence-capture',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>128||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128)
      return res.status(400).json({
        error:'Exact pending position and expected broker account required.'
      });
    try{
      const matches=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(matches.length!==1||matches[0].status!=='EXIT_PENDING'||
         matches[0].brokerAccountId!==expectedAccountId||
         !matches[0].exitBrokerOrderId||!matches[0].brokerInstrumentKey||
         matches[0].exitFilledQuantity!==0||
         !Number.isSafeInteger(matches[0].quantity)||
         !Number.isSafeInteger(matches[0].lotSize)||
         matches[0].quantity<=0||matches[0].lotSize<=0||
         matches[0].quantity%matches[0].lotSize!==0)
        return res.status(409).json({
          error:'Pending child original requested quantity/account/lot not reconstructable.'
        });
      const p=matches[0],provider=activeProvider as any;
      const auth=typeof provider?.getLiveConnectionStatus==='function'
        ?provider.getLiveConnectionStatus():null;
      if(auth?.isConnected!==true||auth?.userId!==expectedAccountId||
         ['getOrderDetails','getOrderTrades','getOrderBook',
          'getVerifiedLivePositionQuantity'].some(k=>typeof provider?.[k]!=='function'))
        return res.status(503).json({
          error:'Authenticated broker read-only evidence methods unavailable.'
        });
      const childId=p.exitBrokerOrderId!;
      const [order,trades,orderBook]=await Promise.all([
        provider.getOrderDetails(childId),provider.getOrderTrades(childId),
        provider.getOrderBook()
      ]);
      // Child fill must be observed BEFORE the last broker net GET.
      const brokerNetAfterTrades=await provider.getVerifiedLivePositionQuantity(
        p.brokerInstrumentKey,p.productType
      );
      const prepared=prepareDurableSellChildEvidence({
        positionId:p.id,accountId:expectedAccountId,
        request:{
          instrumentKey:p.brokerInstrumentKey,product:p.productType,
          orderId:childId,requestedSellQuantity:p.quantity,lotSize:p.lotSize
        },
        evidence:{order,trades,orderBook,brokerNetAfterTrades}
      });
      if(!prepared.ok)return res.status(409).json({
        state:'BROKER_EVIDENCE_CONFLICT_NOT_CAPTURED',
        reasonCode:prepared.reason,
        automaticClosureAuthorized:false,brokerWrites:0
      });
      // DB transaction repeats account/child/status/size checks atomically.
      // It never mutates ema_live_positions, realised P&L or broker state.
      const capture=dbEngine.appendEmaExitChildTradeEvidence(prepared.prepared);
      return res.status(capture.state==='EVIDENCE_CONFLICT'?409:200).json(capture);
    }catch{
      return res.status(503).json({
        error:'Local SELL evidence journal or broker read-only capture unavailable.'
      });
    }
  });

  // Phase100: read-only, intentionally non-authorising preview of durable
  // SELL child/trades and locally saved original BUY against a fresh broker
  // net snapshot. Never mutates local position/P&L, broker order or GTT.
  app.post('/api/ema15m/live-exit-settlement-preview',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>128||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128)
      return res.status(400).json({
        error:'Valid durable position and expected broker account required.'
      });
    try{
      const positions=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(positions.length!==1||positions[0].status!=='EXIT_PENDING'||
         positions[0].brokerAccountId!==expectedAccountId||
         !positions[0].brokerInstrumentKey)
        return res.status(409).json({
          error:'Unique pending broker position and expected account could not be matched.'
        });
      const p=positions[0],provider=activeProvider as any;
      const conn=typeof provider?.getLiveConnectionStatus==='function'
        ?provider.getLiveConnectionStatus():null;
      if(conn?.isConnected!==true||conn?.userId!==expectedAccountId||
         typeof provider?.getVerifiedLivePositionQuantity!=='function')
        return res.status(503).json({
          error:'Authenticated broker net read unavailable.'
        });
      // Broker GET only. A later portfolio observation reduces stale-net
      // risk but does not make local/broker sources atomic.
      const freshBrokerNetQuantity=await provider.getVerifiedLivePositionQuantity(
        p.brokerInstrumentKey,p.productType
      );
      const raw=dbEngine.readEmaExitSettlementEvidence(positionId);
      // Never echo raw local broker IDs, trade IDs, prices or auth tokens.
      const result=previewDurableExitSettlement({
        positionId,accountId:expectedAccountId
      },{...raw,freshBrokerNetQuantity});
      return res.json(result);
    }catch{
      return res.status(503).json({
        error:'Read-only settlement preview currently unavailable.'
      });
    }
  });

  // Phase101: original BUY per-trade provenance, independent of later
  // SELL. Requires explicit SUPERADMIN action and authenticated account,
  // uses ONLY Upstox GET order/details, trades and order book; writes
  // private local immutable receipts, never broker orders or P&L/CLOSED.
  app.post('/api/ema15m/original-buy-evidence-capture',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>128||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128)
      return res.status(400).json({
        error:'Original durable position and expected broker account required.'
      });
    try{
      const rows=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(rows.length!==1||rows[0].brokerAccountId!==expectedAccountId||
         !rows[0].brokerInstrumentKey||!rows[0].entryBrokerOrderId||
         !Number.isSafeInteger(rows[0].quantity)||
         !Number.isSafeInteger(rows[0].lotSize)||
         rows[0].quantity<=0||rows[0].lotSize<=0||
         rows[0].quantity%rows[0].lotSize!==0)
        return res.status(409).json({
          error:'No unique, attributable original option position and lot.'
        });
      const p=rows[0],attempt=dbEngine.getEmaLiveOrderAttemptById(p.attemptId);
      if(!attempt||attempt.brokerAccountId!==expectedAccountId||
         attempt.brokerInstrumentKey!==p.brokerInstrumentKey||
         attempt.brokerOrderId!==p.entryBrokerOrderId||
         attempt.orderStatus!=='FILLED'||
         attempt.filledQuantity!==p.quantity||
         attempt.requestedQuantity!==p.quantity||
         typeof attempt.averageFillPrice!=='number')
        return res.status(409).json({
          error:'Original fully filled BUY journal and exact broker child cannot be reconciled.'
        });
      const broker=activeProvider as any;
      const auth=typeof broker?.getLiveConnectionStatus==='function'
        ?broker.getLiveConnectionStatus():null;
      if(auth?.isConnected!==true||auth?.userId!==expectedAccountId)
        return res.status(503).json({
          error:'Connected broker account not verified.'
        });
      const prepared=await fetchOriginalBuyTradeEvidenceReadOnly(broker,{
        positionId:p.id,accountId:expectedAccountId,
        attemptId:p.attemptId,orderId:p.entryBrokerOrderId,
        instrumentKey:p.brokerInstrumentKey,
        product:p.productType,originalQuantity:p.quantity,
        lotSize:p.lotSize,entryFillPrice:attempt.averageFillPrice
      });
      if(!prepared.ok)return res.status(409).json({
        state:'ORIGINAL_BUY_EVIDENCE_NOT_CAPTURED',
        reasonCode:prepared.reason,
        automaticClosureAuthorized:false,
        realisedPnlWriteAuthorized:false,
        liveNrmlBuyAuthorized:false,brokerWrites:0
      });
      const capture=dbEngine.appendEmaOriginalBuyTradeEvidence(
        prepared.prepared
      );
      return res.status(capture.state==='BUY_RECEIPT_CONFLICT'?409:200)
        .json(capture);
    }catch{
      return res.status(503).json({
        error:'Original BUY read-only broker receipts or private journal unavailable.'
      });
    }
  });

  // Phase102: joint original BUY + SELL trade-ID snapshot, READ ONLY.
  // This endpoint is NOT a settlement, P&L post, release or duplicate order
  // retry. Protected by SUPERADMIN, exact broker identity, redacted output.
  app.post('/api/ema15m/joint-receipt-reconciliation-preview',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>128||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128)
      return res.status(400).json({
        error:'Exact pending position and broker account are required.'
      });
    try{
      const records=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(records.length!==1||records[0].status!=='EXIT_PENDING'||
         records[0].brokerAccountId!==expectedAccountId||
         !records[0].brokerInstrumentKey)
        return res.status(409).json({
          error:'No unique pending option position matches the expected broker account.'
        });
      const position=records[0],broker=activeProvider as any;
      const conn=typeof broker?.getLiveConnectionStatus==='function'
        ?broker.getLiveConnectionStatus():null;
      if(conn?.isConnected!==true||conn?.userId!==expectedAccountId||
         typeof broker?.getVerifiedLivePositionQuantity!=='function')
        return res.status(503).json({
          error:'Authenticated broker account or native position GET unavailable.'
        });
      const freshBrokerNetQuantity=await broker.getVerifiedLivePositionQuantity(
        position.brokerInstrumentKey,position.productType);
      const snapshot=dbEngine.readEmaJointBuySellEvidence(positionId);
      const review=previewJointBuySellReceipts({
        positionId,accountId:expectedAccountId
      },{...snapshot,freshBrokerNetQuantity});
      // Never leak private receipts/order IDs, option contract, prices or
      // account identifiers; pure review only exposes static reasons/counts.
      return res.json(review);
    }catch{
      return res.status(503).json({
        error:'Joint local receipts or broker read-only reconciliation unavailable.'
      });
    }
  });

  // Phase103: a read-only broker ACCOUNT order/GTT/position census on the
  // exact selected option, alongside the private immutable BUY/SELL ledger.
  // Current-day broker endpoints cannot certify historical completeness.
  app.post('/api/ema15m/account-wide-exposure-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>128||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128)
      return res.status(400).json({
        error:'Exact pending position and broker account are required.'
      });
    try{
      const positions=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(positions.length!==1||positions[0].status!=='EXIT_PENDING'||
         positions[0].brokerAccountId!==expectedAccountId||
         !positions[0].brokerInstrumentKey||
         !positions[0].entryBrokerOrderId||
         !positions[0].exitBrokerOrderId||
         !Number.isSafeInteger(positions[0].quantity)||
         !Number.isSafeInteger(positions[0].lotSize)||
         positions[0].quantity<=0||positions[0].lotSize<=0||
         positions[0].quantity%positions[0].lotSize!==0)
        return res.status(409).json({
          error:'No unique scoped pending option with original BUY and SELL IDs.'
        });
      const p=positions[0];
      const before=dbEngine.readEmaJointBuySellEvidence(positionId);
      const source=before.observations;
      const latest=source[source.length-1] as Record<string,unknown>|undefined;
      // Never infer exited volume from a mutable local exit_filled_quantity.
      // Exactly one child is supported and its final durable observation
      // must match the original option position and requested SELL size.
      if(!before.position||source.length===0||!latest||
         latest.positionId!==positionId||
         latest.accountId!==expectedAccountId||
         latest.brokerOrderId!==p.exitBrokerOrderId||
         latest.requestedQuantity!==p.quantity||
         !Number.isSafeInteger(latest.filledQuantity)||
         (latest.filledQuantity as number)<0||
         (latest.filledQuantity as number)>p.quantity)
        return res.status(409).json({
          error:'Durable exact SELL child observation unavailable; cannot census scope.'
        });
      const report=await reviewAccountWideExposureBrokerReadOnly(
        activeProvider as any,{
          expectedAccountId,instrumentKey:p.brokerInstrumentKey,
          product:p.productType,
          originalBuyOrderId:p.entryBrokerOrderId,
          exitSellOrderId:p.exitBrokerOrderId,
          originalBuyQuantity:p.quantity,
          confirmedExitFilledQuantity:latest.filledQuantity as number,
          lotSize:p.lotSize
        });
      // DB read AGAIN after the broker awaits so local journal changes
      // cannot be mistaken for a single coherent account snapshot.
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      if(JSON.stringify(before)!==JSON.stringify(after))
        return res.status(409).json({
          state:'DURABLE_LEDGER_CHANGED_DURING_BROKER_REVIEW',
          automaticPositionClosureAuthorized:false,
          netRealisedPnlAuthorized:false,
          liveNrmlBuyAuthorized:false,
          brokerWrites:0,localWrites:0
        });
      const joint=previewJointBuySellReceipts({
        positionId,accountId:expectedAccountId
      },{...after,freshBrokerNetQuantity:report.brokerNetLongQuantity});
      // Do not return original BUY/SELL raw ledgers, order IDs, broker
      // packets, fee figures or even indicative profits in this account
      // exposure view. The join remains source evidence, NOT clearance.
      return res.json({
        ...report,jointReceiptState:joint.state,
        jointReceiptIndependentSettlementCertified:false
      });
    }catch{
      return res.status(503).json({
        error:'Account read-only broker census or local receipt review unavailable.'
      });
    }
  });

  // Phase104: FO historical trades over the entire local option lifetime.
  // A historical FO trade row has no reliable original order_id or option
  // instrument token, so matches remain broker-reported corroboration ONLY.
  // Every exchange/account settlement, charge, stop and live gate stays OFF.
  app.post('/api/ema15m/historical-fo-trade-review',
    requireSuperAdmin as any,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {positionId,expectedAccountId}=req.body||{};
    if(typeof positionId!=='string'||positionId.length<1||
       positionId.length>128||
       typeof expectedAccountId!=='string'||expectedAccountId.length<1||
       expectedAccountId.length>128)
      return res.status(400).json({
        error:'Exact durable position and expected broker account required.'
      });
    try{
      const positions=dbEngine.getOpenEmaLivePositions()
        .filter(p=>p.id===positionId);
      if(positions.length!==1||positions[0].status!=='EXIT_PENDING'||
         positions[0].brokerAccountId!==expectedAccountId||
         !positions[0].brokerInstrumentKey||
         !positions[0].entryTimestamp||
         !Number.isSafeInteger(positions[0].quantity)||
         positions[0].quantity<=0||
         !Number.isSafeInteger(positions[0].lotSize)||
         positions[0].lotSize<=0||
         positions[0].quantity%positions[0].lotSize!==0)
        return res.status(409).json({
          error:'Unique exact option/account and full original BUY provenance required.'
        });
      const p=positions[0],broker=activeProvider as any;
      const auth=typeof broker?.getLiveConnectionStatus==='function'
        ?broker.getLiveConnectionStatus():null;
      if(auth?.isConnected!==true||auth?.userId!==expectedAccountId||
         typeof broker?.getHistoricalFoTradesPage!=='function'||
         typeof broker?.getVerifiedLivePositionQuantity!=='function'||
         typeof broker?.getHistoricalFoAuthEpoch!=='function')
        return res.status(503).json({
          error:'Authenticated broker historical FO and native net GETs unavailable.'
        });
      const authEpochStart=broker.getHistoricalFoAuthEpoch();
      if(!Number.isSafeInteger(authEpochStart)||authEpochStart<1)
        return res.status(503).json({
          error:'Authenticated broker epoch evidence not available.'
        });
      const before=dbEngine.readEmaJointBuySellEvidence(positionId);
      if(!before.originalBuyReceipt||before.originalBuyTrades.length===0||
         before.trades.length===0||
         !before.position||
         before.position.exitFilledQuantity!==0||
         before.observations.length===0)
        return res.status(409).json({
          error:'Complete immutable original BUY and current SELL trade receipts are required.'
        });
      const last=before.observations[before.observations.length-1];
      if(last.brokerOrderId!==p.exitBrokerOrderId||
         last.requestedQuantity!==p.quantity||
         typeof last.filledQuantity!=='number'||
         !Number.isSafeInteger(last.filledQuantity)||
         last.filledQuantity<=0||last.filledQuantity>p.quantity)
        return res.status(409).json({
          error:'Exact original SELL child execution total cannot be reconstructed.'
        });
      // Use NSE trading-zone calendar dates, not UTC date boundaries,
      // so a late UTC day never omits an Indian trading-day execution.
      const indiaDate=(d:Date):string=>{
        const parts=new Intl.DateTimeFormat('en-GB',{
          timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',
          year:'numeric'
        }).formatToParts(d);
        const part=(type:string)=>parts.find(x=>x.type===type)?.value||'';
        return part('year')+'-'+part('month')+'-'+part('day');
      };
      const entryDateObj=new Date(p.entryTimestamp);
      if(!Number.isFinite(entryDateObj.getTime()))
        return res.status(409).json({
          error:'Original option entry trading date missing or invalid.'
        });
      const entryDate=indiaDate(entryDateObj);
      const asOfDate=indiaDate(new Date());
      const exchange=p.brokerInstrumentKey.startsWith('NSE_FO|')?'NFO':
        p.brokerInstrumentKey.startsWith('BSE_FO|')?'BFO':null;
      if(!exchange)return res.status(409).json({
        error:'Native NSE/BSE FO exchange contract scope not independently matched.'
      });
      const history=await reviewHistoricalFoTradeHistoryReadOnly(broker,{
        expectedAccountId,startDate:entryDate,endDate:asOfDate,
        entryTradeDate:entryDate,asOfDate,
        underlyingSymbol:p.instrument,optionType:p.optionType,
        strikePrice:p.strikePrice,expiryDate:p.expiryDate,
        exchange,originalBuyQuantity:p.quantity,
        exitedSellQuantity:last.filledQuantity
      },before.originalBuyTrades,before.trades);
      // Preserve a single local credential generation from history through
      // the independent native net GET, not just an unchanged account ID.
      if(broker.getHistoricalFoAuthEpoch()!==authEpochStart)
        return res.status(409).json({
          state:'BROKER_AUTH_EPOCH_CHANGED_DURING_READ_ONLY_REVIEW',
          automaticPositionClosureAuthorized:false,
          realisedPnlWriteAuthorized:false,liveNrmlBuyAuthorized:false,
          brokerWrites:0,localWrites:0
        });
      // Fresh portfolio read follows all historical pagination, never
      // replace a missing exact net with fabricated zero.
      const freshBrokerNetQuantity=await broker.getVerifiedLivePositionQuantity(
        p.brokerInstrumentKey,p.productType
      );
      const authAfter=broker.getLiveConnectionStatus();
      const after=dbEngine.readEmaJointBuySellEvidence(positionId);
      if(authAfter?.isConnected!==true||
         authAfter?.userId!==expectedAccountId||
         broker.getHistoricalFoAuthEpoch()!==authEpochStart||
         JSON.stringify(before)!==JSON.stringify(after))
        return res.status(409).json({
          state:'BROKER_ACCOUNT_OR_DURABLE_LEDGER_CHANGED_DURING_REVIEW',
          independentExchangeExecutionCertified:false,
          automaticPositionClosureAuthorized:false,
          realisedPnlWriteAuthorized:false,liveNrmlBuyAuthorized:false,
          brokerWrites:0,localWrites:0
        });
      const joint=previewJointBuySellReceipts({
        positionId,accountId:expectedAccountId
      },{...after,freshBrokerNetQuantity});
      if(!['BROKER_REPORTED_BUY_AND_SELL_FLAT_NOT_CERTIFIED',
         'BROKER_REPORTED_BUY_AND_SELL_PARTIAL_NOT_SETTLED']
          .includes(joint.state))
        return res.status(409).json({
          state:'JOINT_LEDGER_OR_CURRENT_BROKER_NET_NOT_RECONCILED',
          jointReceiptState:joint.state,
          independentExchangeExecutionCertified:false,
          automaticPositionClosureAuthorized:false,
          realisedPnlWriteAuthorized:false,liveNrmlBuyAuthorized:false,
          brokerWrites:0,localWrites:0
        });
      return res.json({...history,jointReceiptState:joint.state,
        jointReceiptIndependentExchangeCertified:false});
    }catch{
      return res.status(503).json({
        error:'Read-only historical FO GET or private trade ledger review unavailable.'
      });
    }
  });

  // 6. Save Notification Settings (Strictly requires authenticated user)
  app.post('/api/ema15m/settings', requireSuperAdmin as any, (req, res) => {
    try {
      const user = (req as any).user;
      const userId = user ? user.id : 'GLOBAL';
      const settings = req.body;
      // A generic MIS live toggle must never silently arm NRML order routing.
      // A separate broker-native protective stop release does not exist yet.
      if (settings?.upstoxProductType === 'NRML' &&
          settings?.liveBrokerExecutionEnabled === true) {
        return res.status(409).json({
          error: 'NRML live BUY release blocked until broker-native stop/GTT child ACK, position reconciliation and independent risk signoff.',
          nrmlStatus: getNrmlLiveStatus('NRML', true)
        });
      }
      dbEngine.saveEmaNotificationSettings(settings, userId);
      if (userId !== 'GLOBAL') {
        dbEngine.saveEmaNotificationSettings(settings, 'GLOBAL');
      }
      const updated = dbEngine.getEmaNotificationSettings(userId);
      res.json({ success: true, settings: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Safe operational diagnostics: no bot credentials, chat IDs or broker account IDs.
  app.get('/api/ema15m/telegram-monitor-status', requireSuperAdmin as any, (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.json(getTelegramMonitorStatus());
  });

  // 7. Send Test Alert (Telegram or Email)
  app.post('/api/ema15m/test-notification', requireSuperAdmin as any, expensiveApiLimiter, async (req, res) => {
    try {
      res.setHeader('Cache-Control','no-store');
      const { channel, target, botToken } = req.body??{};
      if (!channel || (channel !== 'TELEGRAM' && channel !== 'EMAIL')) {
        return res.status(400).json({ error: 'Channel must be TELEGRAM or EMAIL' });
      }
      if((target!==undefined&&(typeof target!=='string'||target.length>254))||
        (botToken!==undefined&&(typeof botToken!=='string'||botToken.length>256)))return res.status(400).json({error:'Invalid notification configuration'});
      const result = await globalNotificationService.testNotification(channel, target, botToken);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Notification test unavailable; acceptance unconfirmed' });
    }
  });

  // 8. Trigger Mock Crossover for Testing / Verification (Isolated from live execution)
  app.post('/api/ema15m/mock-crossover', requireSuperAdmin as any, expensiveApiLimiter, (req, res) => {
    try {
      const { symbol, targetType } = req.body;
      const inst = (symbol || 'NIFTY').toUpperCase() as Ema15mInstrument;
      const type = (targetType || 'BULLISH') as 'BULLISH' | 'BEARISH';
      if (activeProvider.getProviderMode() !== 'PRACTICE') return res.status(409).json({error:'Mock crossover is practice-only'});
      if (!['NIFTY','BANKNIFTY','SENSEX'].includes(inst) || !['BULLISH','BEARISH'].includes(type)) return res.status(400).json({error:'Invalid mock crossover'});
      const result = globalEma15mEngine.triggerMockCrossover(inst, type);
      res.json({
        success: true,
        message: `Triggered mock ${type} crossover on ${inst}`,
        ...result
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 9. Get Notification Dispatch Audit Logs
  app.get('/api/ema15m/notification-logs', requireSuperAdmin as any, (req, res) => {
    try {
      const signalId = req.query.signalId as string | undefined;
      const limit = Number(req.query.limit) || 50;
      const logs = dbEngine.getEmaNotificationLogs(signalId, limit);
      res.json(logs);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 10. Get EMA Paper Trading Positions & Trade History
  app.get('/api/ema15m/paper-trades', (req, res) => {
    try {
      const instrument = req.query.instrument as string | undefined;
      const status = req.query.status as string | undefined;
      const limit = req.query.limit !== undefined ? Math.min(Math.max(1, Number(req.query.limit) || 100), 500) : 100;
      const offset = req.query.offset !== undefined ? Math.max(0, Number(req.query.offset) || 0) : 0;
      const trades = dbEngine.getEmaPaperTrades(instrument, status, limit, offset);
      res.json(trades);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 11. Get EMA Paper Trading P&L Performance Summary
  app.get('/api/ema15m/paper-summary', (req, res) => {
    try {
      const summary = dbEngine.getEmaPaperTradingSummary();
      const statusList = globalEma15mEngine.getAllStatus();
      const dataSource = globalEma15mEngine.getDataSource();
      res.json({
        ...summary,
        dataSource: dataSource.source,
        dataSourceMessage: dataSource.message,
        instruments: statusList.map(s => ({
          instrument: s.instrument,
          currentPrice: s.currentPrice,
          activePaperTrade: s.activePaperTrade
        }))
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 12. Manually Square Off / Close an EMA Paper Trade (Pure simulation, NEVER touches broker)
  app.post('/api/ema15m/paper-trades/close', requireSuperAdmin as any, (req, res) => {
    try {
      const { id, exitPrice, reason } = req.body;
      if (!id) {
        return res.status(400).json({ error: 'Trade ID is required' });
      }
      const trades = dbEngine.getEmaPaperTrades('ALL', 'OPEN', 100);
      const trade = trades.find(t => t.id === id);
      if (!trade) {
        return res.status(404).json({ error: 'Open paper trade not found' });
      }

      const closePrice = exitPrice !== undefined ? Number(exitPrice) : trade.currentPrice;
      if (!Number.isFinite(closePrice) || closePrice <= 0) return res.status(400).json({error:'Invalid exit premium'});
      const closed = dbEngine.closeEmaPaperTrade(id, closePrice, reason || 'MANUAL_SQUARE_OFF');
      if (closed) {
        try {
          const grossPnl = (closePrice - trade.entryPrice) * (trade.quantity || 1);
          const netPnl = grossPnl - 40;
          tradeReviewEngine.recordFromEmaTrade(
            trade,
            closePrice,
            grossPnl,
            netPnl,
            reason || 'MANUAL_SQUARE_OFF',
            new Date().toISOString()
          );
        } catch (revErr) {
          console.error('[EMA CLOSE] Error recording trade review:', revErr);
        }
        const summary = dbEngine.getEmaPaperTradingSummary();
        res.json({ success: true, message: `Trade ${id} closed successfully @ ₹${closePrice}`, summary });
      } else {
        res.status(500).json({ error: 'Failed to close trade' });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 13. Toggle EMA Automatic Paper Trading Setting
  app.post('/api/ema15m/paper-trades/toggle', requireSuperAdmin as any, (req, res) => {
    try {
      const user = (req as any).user;
      const userId = user ? user.id : 'GLOBAL';
      const settings = dbEngine.getEmaNotificationSettings(userId);
      const enabled = req.body?.enabled === undefined ? !settings.autoPaperTradingEnabled : req.body.enabled;
      if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean' });
      settings.autoPaperTradingEnabled = enabled;
      dbEngine.saveEmaNotificationSettings(settings, userId);
      if (userId !== 'GLOBAL') {
        const globalSettings = dbEngine.getEmaNotificationSettings('GLOBAL');
        globalSettings.autoPaperTradingEnabled = enabled;
        dbEngine.saveEmaNotificationSettings(globalSettings, 'GLOBAL');
      }
      const updated = dbEngine.getEmaNotificationSettings(userId);
      res.json({
        success: true,
        autoPaperTradingEnabled: updated.autoPaperTradingEnabled,
        settings: updated
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 14. Toggle Live Upstox Broker Execution (Independent pipeline - does not turn off paper trading)
  app.post('/api/ema15m/live-trading/toggle', requireSuperAdmin as any, (req, res) => {
    try {
      const user = (req as any).user;
      const userId = user ? user.id : 'GLOBAL';
      const settings = dbEngine.getEmaNotificationSettings(userId);
      const enabled = req.body?.enabled === undefined ? !settings.liveBrokerExecutionEnabled : req.body.enabled;
      if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean' });
      if (enabled && settings.upstoxProductType === 'NRML') {
        return res.status(409).json({
          error: 'NRML live trading requested but not armed: native broker protective SELL stop/GTT and child ACK remain unverified.',
          nrmlStatus: getNrmlLiveStatus('NRML', true)
        });
      }
      settings.liveBrokerExecutionEnabled = enabled;
      dbEngine.saveEmaNotificationSettings(settings, userId);
      if (userId !== 'GLOBAL') {
        const globalSettings = dbEngine.getEmaNotificationSettings('GLOBAL');
        globalSettings.liveBrokerExecutionEnabled = enabled;
        dbEngine.saveEmaNotificationSettings(globalSettings, 'GLOBAL');
      }
      dbEngine.logEmaExecution({
        id: `exec-toggle-${Date.now()}`,
        timestamp: new Date().toISOString(),
        level: enabled ? 'WARN' : 'INFO',
        stage: 'SAFETY_CHECK',
        instrument: 'ALL',
        message: enabled
          ? '⚠️ LIVE BROKER AUTO-TRADING ARMED: Real orders will execute on Upstox upon confirmed 15m candle close crossovers.'
          : '🛡️ LIVE BROKER AUTO-TRADING DISARMED: Real orders suppressed. Paper trading operates independently.'
      });
      const updated = dbEngine.getEmaNotificationSettings(userId);
      res.json({
        success: true,
        liveBrokerExecutionEnabled: updated.liveBrokerExecutionEnabled,
        settings: updated
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 15. Fetch EMA Execution Audit Logs
  app.get('/api/ema15m/execution-logs', requireSuperAdmin as any, (req, res) => {
    try {
      const limit = Number(req.query.limit) || 100;
      const instrument = req.query.instrument as string | undefined;
      const logs = dbEngine.getEmaExecutionLogs(limit, instrument);
      res.json({ success: true, logs });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 16. Clear EMA Execution Audit Logs
  app.post('/api/ema15m/execution-logs/clear', requireSuperAdmin as any, (req, res) => {
    try {
      dbEngine.clearEmaExecutionLogs();
      res.json({ success: true, message: 'Execution logs cleared' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // -------------------------------------------------------------
  // DUAL EXECUTION: UPSTOX LIVE BROKER ENDPOINTS
  // -------------------------------------------------------------

  // 17. Live Execution Summary
  app.get('/api/ema15m/live-summary', requireSuperAdmin as any, (req, res) => {
    try {
      const summary = dbEngine.getEmaLiveTradingSummary();
      res.json({ success: true, summary });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 18. Live Broker Positions
  app.get('/api/ema15m/live-positions', requireSuperAdmin as any, (req, res) => {
    try {
      const instrument = req.query.instrument as string | undefined;
      const status = req.query.status as string | undefined;
      const positions = dbEngine.getEmaLivePositions(instrument, status);
      res.json({ success: true, positions });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 19. Live Order Attempts (including rejections and 0 filled qty)
  app.get('/api/ema15m/live-attempts', requireSuperAdmin as any, (req, res) => {
    try {
      const instrument = req.query.instrument as string | undefined;
      const limit = Number(req.query.limit) || 100;
      const attempts = dbEngine.getEmaLiveOrderAttempts(instrument, limit);
      res.json({ success: true, attempts });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 20. Manual Square-Off for Live Upstox Position (Executes real broker exit order)
  app.post('/api/ema15m/live-positions/close', requireSuperAdmin as any, async (req, res) => {
    try {
      const { id, reason } = req.body;
      if (!id) {
        return res.status(400).json({ error: 'Position ID is required' });
      }
      const exitResult = await liveExecutionService.requestLiveExit(id, reason || 'MANUAL_USER_EXIT');
      res.json({ success: true, ...exitResult });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 21. Structured Execution Events
  app.get('/api/ema15m/execution-events', requireSuperAdmin as any, (req, res) => {
    try {
      const limit = Number(req.query.limit) || 100;
      const stage = req.query.stage as string | undefined;
      const instrument = req.query.instrument as string | undefined;
      const events = dbEngine.getEmaExecutionEvents(limit, stage, instrument);
      res.json({ success: true, events });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });


  // -------------------------------------------------------------
  // VITE DEVELOPMENT MIDDLEWARE / PRODUCTION STATIC FALLBACK
  // -------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Option Chain Trading Platform Server running on http://0.0.0.0:${PORT}`);
    if(!paperStaging){
      initializeUpstoxAutoRefreshCron(process.env.APP_URL || `http://localhost:${PORT}`);
    }
    if (!paperStaging && process.env.UPSTOX_ACCESS_TOKEN) {
      console.log('[UPSTOX] Starting Upstox V3 Protobuf WebSocket Streamer...');
      globalUpstoxStreamer.connect(process.env.UPSTOX_ACCESS_TOKEN).catch(e => console.warn('[UPSTOX V3 STREAMER] Startup error:', e.message));
    }

    if (!paperStaging) startTelegramMonitor();
    // Disabled by default and never installed in locked paper staging.
    if(!paperStaging&&process.env.NATIVE_PAPER_OBSERVATION_WORKER_ENABLED==='true'){
      try{
        const provider=activeProvider as unknown as NativePaperQuoteProvider;
        if(['getLiveConnectionStatus','getBrokerAuthEpoch','getLiveOptionQuote'].every(k=>typeof (provider as unknown as Record<string,unknown>)[k]==='function'))
          installNativePaperObservationWorker(dbEngine.getRawDatabase(),provider,()=>process.env.NATIVE_PAPER_OBSERVATION_WORKER_ENABLED==='true'&&process.env.PAPER_STAGING_MODE!=='1'&&process.env.PAPER_RC_LOCKED!=='1');
      }catch{console.warn('[NATIVE PAPER OBSERVATIONS] Worker unavailable.');}
    }

    if(!paperStaging&&process.env.PAPER_BREACH_WORKER_ENABLED==='true'&&process.env.PAPER_RC_LOCKED!=='1'){
      try{installPaperBreachWorker(dbEngine.getRawDatabase(),()=>process.env.PAPER_BREACH_WORKER_ENABLED==='true'&&process.env.PAPER_STAGING_MODE!=='1'&&process.env.PAPER_RC_LOCKED!=='1');}
      catch{console.warn('[PAPER BREACH] Worker unavailable.');}
    }
    // Initialize background engines asynchronously without blocking port 3000 startup probe
    globalEma15mEngine.initialize().catch(err => {
      console.warn('[EMA 15M ENGINE] Async initialization note:', err.message);
    });
    quantScheduler.initialize().catch(err => {
      console.warn('[QUANT SCHEDULER] Async initialization note:', err.message);
    });
  });
}

process.on('uncaughtException', (err) => {
  console.error('[SERVER] Uncaught exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[SERVER] Unhandled rejection at:', promise, 'reason:', reason);
});

startServer().catch((err) => {
  console.error('Fatal error starting dev server:', err);
});
