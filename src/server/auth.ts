import {readPaperIncidents,acknowledgePaperIncident,retryExhaustedPaperDelivery} from './engine/ema15m/paperBreachIncidentWorker.js';
import {readOwnerRecoverySnapshot} from './release/ownerRecoverySnapshot.js';
import {reviewNativePaperRisk} from './engine/ema15m/nativePaperRiskReview.js';
import {getNativePaperObservationWorker} from './engine/ema15m/nativePaperObservationWorker.js';
import {captureNativePaperObservation,readNativePaperObservations,type NativePaperQuoteProvider} from './engine/ema15m/nativePaperObservationArchive.js';
import {createAdaptivePaperSignalEntry,readAdaptivePaperSignalEntry} from './engine/ema15m/adaptivePaperSignalEntry.js';
import {configurePositionalPaperAdmission,createPositionalPaperScenario,appendPositionalPaperScenario,appendPositionalPaperBatch,simulatePendingPositionalExit,reviewStoredPositionalPremiumRisk,readPositionalPaperScenario,listPositionalPaperScenarios} from './engine/ema15m/durablePositionalPaperScenario.js';
import { Request, Response, NextFunction, Router } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import rateLimit from 'express-rate-limit';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { dbEngine } from './db.js';
import {validEmailInput,validLoginPassword,validNewPassword,validTotp,validMfaSecret,mfaState} from './release/authInputPolicy.js';
import { User } from '../types.js';
import { createPasswordResetToken, hashPasswordResetToken, passwordResetDeliveryConfig, type PasswordResetDeliveryConfig } from './release/passwordResetSecurity.js';

const JWT_SECRET = (() => {
  const configured = process.env.JWT_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set to a strong secret in production');
  }
  // Development/test sessions never share a predictable hardcoded signing key.
  return crypto.randomBytes(48).toString('hex');
})();

export interface AuthenticatedRequest extends Request {
  user?: User | null;
}

/**
  * Helper to issue session JWT cookie
  */
export function setAuthCookie(res: Response, user: User) {
  const sv=dbEngine.getUserSessionVersion(user.id);
  if (sv===null) throw Error('ACTIVE_SESSION_REQUIRED');
  const token = jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role, picture: user.picture, purpose:'session', sv },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.cookie('session_token', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: '/'
  });
  return token;
}

/**
 * Clear session cookie
 */
export function clearAuthCookie(res: Response) {
  res.cookie('session_token', '', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: 0,
    path: '/'
  });
}

/**
 * Extract authenticated user from request cookie or header
 */
function getVerifiedSessionPrincipal(req:Request):{user:User;sessionVersion:number}|null {
  try {
    let token = req.cookies?.session_token || req.cookies?.auth_token;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }
    if (!token && req.headers['x-auth-token']) {
      token = req.headers['x-auth-token'] as string;
    }
    // Session credentials in URLs leak through history, referrers and access logs.
    if (token) {
      const decoded = jwt.verify(token, JWT_SECRET, {algorithms:['HS256']}) as any;
      const userId = decoded?.sub;
      if (typeof userId==='string' && decoded?.purpose==='session' && Number.isSafeInteger(decoded.sv) && dbEngine.getUserSessionVersion(userId)===decoded.sv) {
        const user = dbEngine.findUserById(userId);
        if (user) {
          // If deactivated by Admin, deny session
          if (user.isActive === false || user.is_active === 0) {
            return null;
          }
          return {user,sessionVersion:decoded.sv};
        }
      }
    }

    // Never impersonate the most recently authenticated user for an anonymous request.

    return null;
  } catch (err) {
    return null;
  }
}

export function getUserFromRequest(req:Request,allowFallback:boolean=false):User|null {
  return getVerifiedSessionPrincipal(req)?.user??null;
}

/**
 * Express middleware to attach user to request
 */
export function attachUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  req.user = getUserFromRequest(req, false);
  next();
}

/**
 * Middleware requiring verified authentication without fallback
 */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = getUserFromRequest(req, false);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  req.user = user;
  next();
}

export function requireStrictAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = getUserFromRequest(req, false);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please log in with valid credentials.' });
  }
  req.user = user;
  next();
}

/**
 * Middleware requiring Master Administrator role
 */
export function requireSuperAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  if (user.role !== 'SUPERADMIN') {
    return res.status(403).json({ error: 'Access denied: Master Administrator privileges required.' });
  }
  req.user = user;
  next();
}

/** Explicit SMTP delivery only; never log recovery tokens, links, recipients or provider errors. */
async function sendResetEmail(config: PasswordResetDeliveryConfig, to: string, resetLink: string): Promise<boolean> {
  try {
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      requireTLS: config.port !== 465,
      auth: { user: config.user, pass: config.pass },
      tls: { rejectUnauthorized: true },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
    await transporter.sendMail({
      from: { name: 'Option Chain Platform', address: config.from },
      to,
      subject: 'Password Reset Request',
      text: 'Reset your password using this one-time link (expires in 1 hour):\n' + resetLink
    });
    return true;
  } catch {
    console.warn('[AUTH] Password reset email delivery failed.');
    return false;
  }
}

// Rate limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  // Use Express's trusted-proxy IP resolution, never a raw forwarded header.
  message: { error: 'Too many authentication attempts. Please try again in 15 minutes.' }
});

const resendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  // Use Express's trusted-proxy IP resolution, never a raw forwarded header.
  message: { error: 'Too many resend requests. Please wait 15 minutes.' }
});

export const authRouter = Router();

/**
 * POST /api/auth/login — Strictly Authorized Login (Password + Optional TOTP Authenticator)
 */
authRouter.post('/login', authLimiter, async (req: Request, res: Response) => {
  try {
    res.setHeader('Cache-Control','no-store');
    const { email, password, totpCode } = req.body || {};
    if (!validEmailInput(email) || !validLoginPassword(password) || (totpCode!==undefined && totpCode!=='' && !validTotp(totpCode))) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const userRow = dbEngine.findUserByEmail(cleanEmail);

    if (!userRow || !userRow.password_hash) {
      return res.status(401).json({ error: 'Invalid credentials. Access restricted to authorized accounts.' });
    }

    if (userRow.is_active === 0) {
      return res.status(403).json({ error: 'Account has been disabled by Administrator. Contact Master Admin.' });
    }

    const matches = await bcrypt.compare(password, userRow.password_hash);
    if (!matches || dbEngine.getUserSessionVersion(userRow.id)!==userRow.session_version) {
      return res.status(401).json({ error: 'Invalid credentials. Access restricted to authorized accounts.' });
    }

    // Check if 2FA Authenticator MFA is enabled on this account
    const mfa=mfaState(userRow.mfa_enabled,userRow.mfa_secret);
    if(mfa==='INVALID')return res.status(403).json({error:'Account authentication configuration requires administrator review.'});
    if (mfa==='REQUIRED') {
      if (!totpCode) {
        // Issue temporary 5-minute token for 2FA step
        const tempToken = jwt.sign(
          { tempUserId: userRow.id, purpose: 'mfa_verification', sv:userRow.session_version },
          JWT_SECRET,
          { expiresIn: '5m' }
        );
        return res.json({
          success: true,
          mfaRequired: true,
          tempToken,
          email: userRow.email,
          message: 'Two-factor authentication required. Please enter 6-digit Authenticator code.'
        });
      }

      // Verify supplied TOTP code
      const verifyRes = verifySync({
        token: String(totpCode).trim(),
        secret: userRow.mfa_secret
      });

      if (!verifyRes || !verifyRes.valid) {
        return res.status(401).json({ error: 'Invalid 6-digit Authenticator code. Please check your app.' });
      }
    }

    if (userRow.email_verified !== 1) {
      dbEngine.verifyUserEmail(userRow.id);
    }

    const user = dbEngine.findUserById(userRow.id)!;
    dbEngine.updateLastLogin(user.id);
    const token = setAuthCookie(res, user);

    return res.json({
      success: true,
      user,
      token
    });
  } catch (err: any) {
    console.error('[AUTH] Login failed.');
    return res.status(500).json({ error: 'Login failed due to server error' });
  }
});

/**
 * POST /api/auth/login/mfa — Verify MFA Step with temporary token
 */
authRouter.post('/login/mfa', authLimiter, async (req: Request, res: Response) => {
  try {
    res.setHeader('Cache-Control','no-store');
    const { tempToken, totpCode } = req.body || {};
    if (typeof tempToken!=='string' || !tempToken || tempToken.length>4096 || !validTotp(totpCode)) {
      return res.status(400).json({ error: 'Temporary token and 6-digit TOTP code are required' });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(tempToken, JWT_SECRET, {algorithms:['HS256']});
    } catch {
      return res.status(401).json({ error: 'MFA session expired. Please log in again.' });
    }

    if (decoded?.purpose !== 'mfa_verification' || !decoded?.tempUserId) {
      return res.status(401).json({ error: 'Invalid MFA verification token' });
    }

    const userRow = dbEngine.findUserByEmail(
      (dbEngine.findUserById(decoded.tempUserId)?.email || '')
    );

    if (!userRow || mfaState(userRow.mfa_enabled,userRow.mfa_secret)!=='REQUIRED' || !Number.isSafeInteger(decoded.sv) || dbEngine.getUserSessionVersion(userRow.id)!==decoded.sv) {
      return res.status(400).json({ error: 'MFA is not configured for this account' });
    }

    if (userRow.is_active === 0) {
      return res.status(403).json({ error: 'Account has been disabled by Administrator' });
    }

    const verifyRes = verifySync({
      token: String(totpCode).trim(),
      secret: userRow.mfa_secret
    });

    if (!verifyRes || !verifyRes.valid) {
      return res.status(401).json({ error: 'Invalid 6-digit code. Please check your Authenticator app.' });
    }

    const user = dbEngine.findUserById(userRow.id)!;
    dbEngine.updateLastLogin(user.id);
    const token = setAuthCookie(res, user);

    return res.json({
      success: true,
      user,
      token
    });
  } catch (err: any) {
    console.error('[AUTH] MFA login verification failed.');
    return res.status(500).json({ error: 'Failed to verify MFA token' });
  }
});

/**
 * -------------------------------------------------------------
 * MASTER ADMIN USER MANAGEMENT ENDPOINTS (SUPERADMIN ONLY)
 * -------------------------------------------------------------
 */

/**
 * GET /api/auth/admin/users — List all fixed users and their operational status
 */
authRouter.get('/admin/users', requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const users = dbEngine.getAllUsers();
    return res.json({ success: true, users });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to retrieve user list' });
  }
});

/**
 * POST /api/auth/admin/users/:id/toggle-status — Enable or Disable User Account
 */
authRouter.post('/admin/users/:id/toggle-status', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const targetUserId = req.params.id;
    const targetUser = dbEngine.findUserById(targetUserId);

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || 'vinuparab86@gmail.com').toLowerCase();
    if (targetUser.role === 'SUPERADMIN' || targetUser.email.toLowerCase() === adminEmail || req.user?.id === targetUserId) {
      return res.status(400).json({ error: 'Cannot disable Master SuperAdmin account.' });
    }

    const currentActive = targetUser.is_active !== undefined ? targetUser.is_active !== 0 : targetUser.isActive !== false;
    const newActive = !currentActive;
    dbEngine.setUserActiveStatus(targetUserId, newActive);

    const updated = dbEngine.findUserById(targetUserId);
    if(!updated || updated.isActive!==newActive)return res.status(503).json({error:'Account status write not confirmed.'});
    return res.json({
      success: true,
      message: `User ${targetUser.email} is now ${newActive ? 'ENABLED' : 'DISABLED'}.`,
      user: updated
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to toggle account status' });
  }
});

/**
 * POST /api/auth/admin/users/:id/reset-password — Admin Overrides Operator Password
 */
authRouter.post('/admin/users/:id/reset-password', requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const targetUserId = req.params.id;
    const { newPassword } = req.body || {};

    if (!validNewPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 8 characters and at most 72 UTF-8 bytes.' });
    }

    const targetUser = dbEngine.findUserById(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    dbEngine.setUserPassword(targetUserId, passwordHash);
    const saved=dbEngine.findUserByEmail(targetUser.email);
    if(!saved || saved.id!==targetUserId || saved.password_hash!==passwordHash)return res.status(503).json({error:'Password write not confirmed.'});

    return res.json({
      success: true,
      message: `Password for ${targetUser.email} has been updated successfully.`
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to reset user password' });
  }
});

/**
 * POST /api/auth/admin/users/:id/mfa/generate — Generate Base32 TOTP Secret and QR Code for Authenticator
 */
authRouter.post('/admin/users/:id/mfa/generate', requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const targetUserId = req.params.id;
    const targetUser = dbEngine.findUserById(targetUserId);

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.setHeader('Cache-Control','no-store');
    const secret = generateSecret();
    const serviceName = 'OptionPlatform';
    const otpauth = generateURI({
      issuer: serviceName,
      label: targetUser.email,
      secret
    });
    const qrCodeDataUrl = await QRCode.toDataURL(otpauth, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#000000', light: '#ffffff' }
    });

    return res.json({
      success: true,
      secret,
      qrCodeDataUrl,
      otpauth,
      user: targetUser
    });
  } catch (err: any) {
    console.error('[AUTH] MFA generation failed.');
    return res.status(500).json({ error: 'Failed to generate Authenticator MFA setup' });
  }
});

/**
 * POST /api/auth/admin/users/:id/mfa/enable — Verify Code and Activate MFA for User
 */
authRouter.post('/admin/users/:id/mfa/enable', requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const targetUserId = req.params.id;
    const { secret, token } = req.body || {};

    if (!validMfaSecret(secret) || !validTotp(token)) {
      return res.status(400).json({ error: 'Secret and verification code are required' });
    }

    const targetUser = dbEngine.findUserById(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const verifyRes = verifySync({
      token: String(token).trim(),
      secret: secret.trim()
    });

    if (!verifyRes || !verifyRes.valid) {
      return res.status(400).json({ error: 'Verification code is invalid. Please make sure time is synced on your phone.' });
    }

    dbEngine.setUserMfaSecret(targetUserId, secret.trim(), true);
    const saved=dbEngine.findUserByEmail(targetUser.email);
    if(!saved || saved.id!==targetUserId || saved.mfa_enabled!==1 || saved.mfa_secret!==secret.trim())return res.status(503).json({error:'MFA activation not confirmed.'});
    const updated = dbEngine.findUserById(targetUserId);

    return res.json({
      success: true,
      message: `Google Authenticator MFA successfully enabled for ${targetUser.email}`,
      user: updated
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to enable MFA' });
  }
});

/**
 * POST /api/auth/admin/users/:id/mfa/disable — Turn off MFA for User
 */
authRouter.post('/admin/users/:id/mfa/disable', requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const targetUserId = req.params.id;
    const targetUser = dbEngine.findUserById(targetUserId);

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    dbEngine.setUserMfaSecret(targetUserId, null, false);
    const saved=dbEngine.findUserByEmail(targetUser.email);
    if(!saved || saved.id!==targetUserId || saved.mfa_enabled!==0 || saved.mfa_secret!==null)return res.status(503).json({error:'MFA deactivation not confirmed.'});
    const updated = dbEngine.findUserById(targetUserId);

    return res.json({
      success: true,
      message: `MFA disabled for ${targetUser.email}`,
      user: updated
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to disable MFA' });
  }
});

/**
 * POST /api/auth/forgot-password — Initiate password reset email
 */
authRouter.post('/forgot-password', authLimiter, async (req: Request, res: Response) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim() || email.length > 254) {
      return res.status(400).json({ error: 'Email address is required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const config = passwordResetDeliveryConfig(process.env);
    const userRow = config ? dbEngine.findUserByEmail(cleanEmail) : null;

    if (config && userRow && userRow.password_hash && userRow.is_active === 1) {
      const { token, digest } = createPasswordResetToken();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      dbEngine.setResetToken(userRow.id, digest, expiresAt);
      const resetLink = new URL('/reset-password', config.baseUrl);
      resetLink.searchParams.set('token', token);

      if (!(await sendResetEmail(config, cleanEmail, resetLink.toString()))) {
        dbEngine.clearResetTokenIfMatches(userRow.id, digest);
      }
    }

    // Generic response to prevent email enumeration
    return res.json({
      success: true,
      message: 'If an eligible account exists and email delivery is configured, password reset instructions will be sent.'
    });
  } catch (err) {
    console.error('[AUTH] Password reset request failed.');
    return res.status(500).json({ error: 'Failed to process password reset request' });
  }
});

/**
 * POST /api/auth/reset-password — Complete password reset
 */
authRouter.post('/reset-password', authLimiter, async (req: Request, res: Response) => {
  try {
    const { token, newPassword } = req.body || {};
    const digest = hashPasswordResetToken(token);
    if (!digest || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'Invalid reset token or password' });
    }

    if (newPassword.length < 8 || Buffer.byteLength(newPassword, 'utf8') > 72) {
      return res.status(400).json({ error: 'Password must be at least 8 characters and at most 72 UTF-8 bytes' });
    }

    const userRow = dbEngine.findUserByResetToken(digest);
    const expires = Date.parse(userRow?.reset_token_expires_at || '');
    if (!userRow || userRow.is_active !== 1 || !userRow.password_hash || !Number.isFinite(expires) || expires <= Date.now()) {
      return res.status(400).json({ error: 'Invalid or expired password reset token' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    if (!dbEngine.consumeResetToken(userRow.id, digest, passwordHash, new Date().toISOString())) {
      return res.status(400).json({ error: 'Invalid or expired password reset token' });
    }

    // A reset link proves mailbox access, not MFA. Never issue an authenticated session here.
    clearAuthCookie(res);
    return res.json({
      success: true,
      message: 'Password reset successfully. Please log in with your new password.'
    });
  } catch (err) {
    console.error('[AUTH] Password reset completion failed.');
    return res.status(500).json({ error: 'Failed to reset password' });
  }
});

/**
 * POST /api/auth/logout — Log out user and clear cookie
 */
authRouter.post('/logout', (req: Request, res: Response) => {
  res.setHeader('Cache-Control','no-store');
  try{
    const principal=getVerifiedSessionPrincipal(req);
    if(principal){
      dbEngine.revokeUserSessions(principal.user.id);
      const current=dbEngine.getUserSessionVersion(principal.user.id);
      if(current===null||current<=principal.sessionVersion)
        return res.status(503).json({error:'Session revocation not confirmed.'});
    }
    clearAuthCookie(res);
    return res.json({success:true,message:'Logged out successfully'});
  }catch{return res.status(503).json({error:'Session revocation unavailable.'});}
});

/**
 * GET /api/auth/me — Get active session state
 */
authRouter.get('/me', (req: Request, res: Response) => {
  res.setHeader('Cache-Control','no-store');
  const user = getUserFromRequest(req);
  if (!user) {
    return res.json({ authenticated: false, user: null, token: null });
  }
  res.setHeader('Cache-Control','no-store');
  const token = setAuthCookie(res, user);
  return res.json({ authenticated: true, user, token });
});


/** Owner-only, read-only preparation recovery. No client-provided account
 * identifiers, no order calls and no release or retry actions. */
authRouter.get('/broker-preparation/recovery',async(req:Request,res:Response)=>{
  res.setHeader('Cache-Control','no-store');
  const result=await readOwnerRecoverySnapshot({
    principal:()=>{const session=getVerifiedSessionPrincipal(req);return session?{userId:session.user.id,sessionVersion:session.sessionVersion}:null;},
    loadProvider:async()=>{
      const {activeProvider}=await import('./engine/providers/index.js');
      return activeProvider as unknown as {
        getLiveConnectionStatus?:()=>{isConnected:boolean;userId?:string};
        getBrokerAuthEpoch?:()=>number;
      };
    },
    inspect:(principal,connection,now)=>dbEngine.inspectAuthorizedBrokerPreparation(principal,connection,now),
    mapping:()=>process.env.BROKER_PREPARATION_OWNER_MAP,
    clock:()=>Date.now()
  });
  if(result.status!==200)return res.status(result.status).json({error:result.error});
  return res.json(result.value);
});


/** Owner-triggered reconciliation changes only local journal metadata.
 * The broker order ID is derived from a persisted intent or unique native
 * order-book tag; all native calls are read-only. No release/retry. */
const recoveryLimiter=rateLimit({windowMs:60000,max:6,standardHeaders:true,legacyHeaders:false});
authRouter.post('/broker-preparation/recovery/:intentId/reconcile',recoveryLimiter,async(req:Request,res:Response)=>{
  res.setHeader('Cache-Control','no-store');
  const original=getVerifiedSessionPrincipal(req);
  if(!original)return res.status(401).json({error:'Authentication required.'});
  const intentId=req.params.intentId;
  if(typeof intentId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(intentId))return res.status(400).json({error:'Invalid intent identity.'});
  try{
    const {activeProvider}=await import('./engine/providers/index.js');
    const current=getVerifiedSessionPrincipal(req);
    if(!current||current.user.id!==original.user.id||current.sessionVersion!==original.sessionVersion)
      return res.status(401).json({error:'Authentication required.'});
    const provider=activeProvider as unknown as import('./release/ownerOrderRecovery.js').OwnerRecoveryProvider;
    if(!['getLiveConnectionStatus','getBrokerAuthEpoch','getOrderBook','getOrderDetails','getOrderTrades'].every(k=>typeof (provider as unknown as Record<string,unknown>)[k]==='function'))
      return res.status(503).json({error:'Native recovery unavailable.'});
    const result=await dbEngine.reconcileAuthorizedBrokerPreparation({userId:current.user.id,sessionVersion:current.sessionVersion},provider,intentId);
    const after=getVerifiedSessionPrincipal(req);
    if(!after||after.user.id!==original.user.id||after.sessionVersion!==original.sessionVersion)return res.status(401).json({error:'Authentication required.'});
    if(result.status==='DENIED')return res.status(403).json({error:'Recovery target unavailable.'});
    return res.json(result);
  }catch{return res.status(503).json({error:'Recovery unavailable; capital retained.'});}
});


/** Owner-scoped native zero-fill review. Updates local review metadata only.
 * A review result is never a release authorization or a proof of account flatness. */
authRouter.post('/broker-preparation/recovery/:intentId/capital-review',recoveryLimiter,async(req:Request,res:Response)=>{
 res.setHeader('Cache-Control','no-store');
 const original=getVerifiedSessionPrincipal(req);
 if(!original)return res.status(401).json({error:'Authentication required.'});
 const intentId=req.params.intentId;
 if(typeof intentId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(intentId))return res.status(400).json({error:'Invalid intent identity.'});
 try{
  const {activeProvider}=await import('./engine/providers/index.js');
  const current=getVerifiedSessionPrincipal(req);
  if(!current||current.user.id!==original.user.id||current.sessionVersion!==original.sessionVersion)return res.status(401).json({error:'Authentication required.'});
  const provider=activeProvider as unknown as import('./release/ownerCapitalReview.js').OwnerCapitalReviewProvider;
  if(!['getLiveConnectionStatus','getBrokerAuthEpoch','getBrokerCapitalReleaseReview'].every(k=>typeof (provider as unknown as Record<string,unknown>)[k]==='function'))
   return res.status(503).json({error:'Native capital review unavailable.'});
  const result=await dbEngine.reviewAuthorizedBrokerCapital({userId:current.user.id,sessionVersion:current.sessionVersion},provider,intentId);
  const after=getVerifiedSessionPrincipal(req);
  if(!after||after.user.id!==original.user.id||after.sessionVersion!==original.sessionVersion)return res.status(401).json({error:'Authentication required.'});
  if(result.status==='DENIED')return res.status(403).json({error:'Terminal no-fill recovery target unavailable.'});
  return res.json(result);
 }catch{return res.status(503).json({error:'Review unavailable; capital retained.'});}
});


// Explicit owner-operated hypothetical research journal. No provider imports,
// real account identity, automated execution, or broker writes.
const paperScenarioLimiter=rateLimit({windowMs:60000,max:30,standardHeaders:true,legacyHeaders:false});
function positionalPaperRoute(req:Request,res:Response,action:'list'|'create'|'append'|'batch'|'simulate'|'premium'|'read'){
 res.setHeader('Cache-Control','no-store');
 const session=getVerifiedSessionPrincipal(req);
 if(!session)return res.status(401).json({error:'Authentication required.'});
 const principal={userId:session.user.id,sessionVersion:session.sessionVersion};
 const id=req.params.scenarioId;
 if(action!=='list'&&(typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(id)))return res.status(400).json({error:'Invalid scenario identity'});
 try{
  const db=dbEngine.getRawDatabase();
  if(action==='read'&&req.query.asOf!==undefined&&typeof req.query.asOf!=='string')return res.status(400).json({error:'Invalid evaluation clock'});
  const result=action==='list'?listPositionalPaperScenarios(db,principal):
   action==='create'?createPositionalPaperScenario(db,principal,id as string,req.body):
   action==='append'?appendPositionalPaperScenario(db,principal,id as string,req.body):
   action==='batch'?appendPositionalPaperBatch(db,principal,id as string,req.body):
   action==='simulate'?simulatePendingPositionalExit(db,principal,id as string,req.body):
   action==='premium'?reviewStoredPositionalPremiumRisk(db,principal,id as string,req.body):
   readPositionalPaperScenario(db,principal,id as string,req.query.asOf as string|undefined);
  return res.status(result.status==='OK'?(action==='create'?201:200):result.status==='DENIED'?403:result.status==='INVALID'?400:result.status==='CONFLICT'?409:503).json(result);
 }catch{return res.status(503).json({error:'Offline scenario storage unavailable',orderAuthorized:false,liveExecutionAuthorized:false});}
}
authRouter.post('/positional-paper-admission-policy',paperScenarioLimiter,(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const session=getVerifiedSessionPrincipal(req);
 if(!session)return res.status(401).json({error:'Authentication required.'});
 try{
  const result=configurePositionalPaperAdmission(dbEngine.getRawDatabase(),{userId:session.user.id,sessionVersion:session.sessionVersion},req.body);
  return res.status(result.status==='OK'?201:result.status==='DENIED'?403:result.status==='INVALID'?400:result.status==='CONFLICT'?409:503).json(result);
 }catch{return res.status(503).json({error:'Offline admission policy unavailable',orderAuthorized:false,liveExecutionAuthorized:false});}
});
authRouter.post('/paper-breach-delivery/:id/retry',paperScenarioLimiter,(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const session=getVerifiedSessionPrincipal(req);
 if(!session)return res.status(401).json({error:'Authentication required.'});
 const r=retryExhaustedPaperDelivery(dbEngine.getRawDatabase(),{userId:session.user.id,sessionVersion:session.sessionVersion},Number(req.params.id),req.body?.eventKind,req.body?.expectedNextAt);
 return res.status(r.status==='OK'?200:r.status==='DENIED'?403:r.status==='INVALID'?400:r.status==='CONFLICT'?409:503).json(r);
});
authRouter.get('/paper-breach-incidents',paperScenarioLimiter,(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const session=getVerifiedSessionPrincipal(req);
 if(!session)return res.status(401).json({error:'Authentication required.'});
 const r=readPaperIncidents(dbEngine.getRawDatabase(),{userId:session.user.id,sessionVersion:session.sessionVersion});
 return res.status(r.status==='OK'?200:r.status==='DENIED'?403:503).json(r);
});
authRouter.post('/paper-breach-incidents/:id/acknowledge',paperScenarioLimiter,(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const session=getVerifiedSessionPrincipal(req);
 if(!session)return res.status(401).json({error:'Authentication required.'});
 const r=acknowledgePaperIncident(dbEngine.getRawDatabase(),{userId:session.user.id,sessionVersion:session.sessionVersion},Number(req.params.id),req.body?.expectedLastSeen);
 return res.status(r.status==='OK'?200:r.status==='DENIED'?403:r.status==='INVALID'?400:r.status==='CONFLICT'?409:503).json(r);
});
authRouter.get('/positional-paper',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'list'));
authRouter.get('/positional-paper/:scenarioId',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'read'));
authRouter.post('/positional-paper/:scenarioId',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'create'));
authRouter.post('/positional-paper/:scenarioId/events',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'append'));

authRouter.post('/positional-paper/:scenarioId/event-batch',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'batch'));
authRouter.post('/positional-paper/:scenarioId/simulate-exit',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'simulate'));

function adaptivePaperSignalRoute(req:Request,res:Response,create:boolean){
 res.setHeader('Cache-Control','no-store');
 const session=getVerifiedSessionPrincipal(req);
 if(!session)return res.status(401).json({error:'Authentication required.'});
 const id=req.params.scenarioId;
 if(typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(id))return res.status(400).json({error:'Invalid scenario identity'});
 try{
  const db=dbEngine.getRawDatabase(),p={userId:session.user.id,sessionVersion:session.sessionVersion};
  const result=create?createAdaptivePaperSignalEntry(db,p,id,req.body):readAdaptivePaperSignalEntry(db,p,id);
  return res.status(result.status==='OK'?(create?201:200):result.status==='NO_TRADE'?422:result.status==='INVALID'?400:result.status==='DENIED'?403:result.status==='CONFLICT'?409:503).json(result);
 }catch{return res.status(503).json({error:'Simulated replay unavailable',orderAuthorized:false,liveExecutionAuthorized:false});}
}
authRouter.post('/positional-paper/:scenarioId/from-signal',paperScenarioLimiter,(req,res)=>adaptivePaperSignalRoute(req,res,true));
authRouter.get('/positional-paper/:scenarioId/signal-evidence',paperScenarioLimiter,(req,res)=>adaptivePaperSignalRoute(req,res,false));

authRouter.post('/positional-paper/:scenarioId/premium-review',paperScenarioLimiter,(req,res)=>positionalPaperRoute(req,res,'premium'));

authRouter.get('/positional-paper/:scenarioId/native-observations',paperScenarioLimiter,(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const s=getVerifiedSessionPrincipal(req);
 if(!s)return res.status(401).json({error:'Authentication required.'});
 const id=req.params.scenarioId;
 if(typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(id))return res.status(400).json({error:'Invalid scenario identity'});
 try{
  const r=readNativePaperObservations(dbEngine.getRawDatabase(),{userId:s.user.id,sessionVersion:s.sessionVersion},id);
  return res.status(r.status==='OK'?200:r.status==='DENIED'?403:r.status==='INVALID'?400:503).json(r);
 }catch{return res.status(503).json({error:'Observation history unavailable'});}
});
authRouter.post('/positional-paper/:scenarioId/native-observations',recoveryLimiter,async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const original=getVerifiedSessionPrincipal(req);
 if(!original)return res.status(401).json({error:'Authentication required.'});
 const id=req.params.scenarioId;
 if(typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(id)||req.body!=null&&(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length))
  return res.status(400).json({error:'Only scenario identity is accepted'});
 try{
  const {activeProvider}=await import('./engine/providers/index.js');
  const s=getVerifiedSessionPrincipal(req);
  if(!s||s.user.id!==original.user.id||s.sessionVersion!==original.sessionVersion)return res.status(401).json({error:'Authentication required.'});
  const provider=activeProvider as unknown as NativePaperQuoteProvider;
  if(!['getLiveConnectionStatus','getBrokerAuthEpoch','getLiveOptionQuote'].every(k=>typeof (provider as unknown as Record<string,unknown>)[k]==='function'))return res.status(503).json({error:'Native quote capture unavailable'});
  const r=await captureNativePaperObservation(dbEngine.getRawDatabase(),{userId:s.user.id,sessionVersion:s.sessionVersion},provider,id);
  const after=getVerifiedSessionPrincipal(req);
  if(!after||after.user.id!==original.user.id||after.sessionVersion!==original.sessionVersion)return res.status(401).json({error:'Authentication required.'});
  return res.status(r.status==='OK'?201:r.status==='DENIED'?403:r.status==='INVALID'?400:r.status==='CONFLICT'||r.status==='BUSY'?409:503).json(r);
 }catch{return res.status(503).json({error:'Native quote capture unavailable'});}
});

function nativePaperWorkerRoute(req:Request,res:Response,write:boolean){
 res.setHeader('Cache-Control','no-store');
 const s=getVerifiedSessionPrincipal(req);
 if(!s)return res.status(401).json({error:'Authentication required.'});
 const id=req.params.scenarioId;
 if(typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(id))return res.status(400).json({error:'Invalid scenario identity'});
 if(write&&(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length!==1||typeof req.body.enabled!=='boolean'))
  return res.status(400).json({error:'Explicit enabled boolean required'});
 const worker=getNativePaperObservationWorker();
 if(!worker)return res.status(503).json({error:'Native observation worker not configured',orderAuthorized:false,liveExecutionAuthorized:false});
 try{
  const p={userId:s.user.id,sessionVersion:s.sessionVersion};
  const r=write?worker.configure(p,id,req.body.enabled):worker.status(p,id);
  return res.status(r.status==='OK'?200:r.status==='DENIED'?403:r.status==='INVALID'?400:r.status==='CONFLICT'?409:503).json(r);
 }catch{return res.status(503).json({error:'Native observation worker unavailable'});}
}
authRouter.get('/positional-paper/:scenarioId/native-worker',paperScenarioLimiter,(req,res)=>nativePaperWorkerRoute(req,res,false));
authRouter.post('/positional-paper/:scenarioId/native-worker',recoveryLimiter,(req,res)=>nativePaperWorkerRoute(req,res,true));

authRouter.post('/positional-paper/:scenarioId/native-risk-review',paperScenarioLimiter,(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const s=getVerifiedSessionPrincipal(req);
 if(!s)return res.status(401).json({error:'Authentication required.'});
 const id=req.params.scenarioId;
 if(typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(id))return res.status(400).json({error:'Invalid scenario identity'});
 try{
  const r=reviewNativePaperRisk(dbEngine.getRawDatabase(),{userId:s.user.id,sessionVersion:s.sessionVersion},id,req.body);
  return res.status(r.status==='OK'?200:r.status==='DENIED'?403:r.status==='INVALID'?400:503).json(r);
 }catch{return res.status(503).json({error:'Native paper risk review unavailable'});}
});
