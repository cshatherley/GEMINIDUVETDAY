/**
 * THE RECORD STANDS — Session Authentication, Rate Limiting & Cost Usage Ledger
 *
 * Ensures every player gets a cryptographically signed, isolated session ID,
 * enforces optional personal passcode or Firebase Auth ID token verification,
 * prevents public paid-API abuse, and tracks provider spend in real time.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { SERVER_CONFIG, setRuntimeVaultKeys, type ProviderRuntimeOverrides } from '../config.js';
import { DomainRepository } from '../storage/store.js';

const SESSION_SECRET =
  process.env.SESSION_SIGNING_SECRET ||
  process.env.SESSION_HMAC_SECRET ||
  crypto.createHash('sha256').update(`the-record-stands-${process.cwd()}`).digest('hex');

export interface AuthenticatedPlayer {
  playerId: string;
  authMode: 'SIGNED_SESSION' | 'PASSCODE_VERIFIED' | 'FIREBASE_AUTH';
  email?: string;
}

declare global {
  namespace Express {
    interface Request {
      player?: AuthenticatedPlayer;
    }
  }
}

export function issueSignedSessionToken(playerId: string, passcodeVerified: boolean): string {
  const payload = JSON.stringify({
    pid: playerId,
    pcv: passcodeVerified,
    iat: Date.now(),
  });
  const b64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

export function verifySignedSessionToken(
  token: string | undefined
): { playerId: string; passcodeVerified: boolean } | null {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (typeof parsed?.pid !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(parsed.pid)) {
      return null;
    }
    return { playerId: parsed.pid, passcodeVerified: Boolean(parsed.pcv) };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

// Sliding-window rate limiter per player/IP
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(bucketKey: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const existing = (rateBuckets.get(bucketKey) || []).filter((ts) => ts > windowStart);
  if (existing.length >= maxPerMinute) {
    rateBuckets.set(bucketKey, existing);
    return false;
  }
  existing.push(now);
  rateBuckets.set(bucketKey, existing);
  return true;
}

export async function authenticateRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // 1. Optional Firebase ID Token support when Firebase Web App is configured
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer fb:')) {
      const idToken = authHeader.slice('Bearer fb:'.length).trim();
      const cfgPath = path.resolve('firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const adminAppMod = await import('firebase-admin/app');
        const adminAuthMod = await import('firebase-admin/auth');
        const app =
          adminAppMod.getApps().length > 0
            ? adminAppMod.getApps()[0]!
            : adminAppMod.initializeApp({ projectId: raw.projectId });
        const decoded = await adminAuthMod.getAuth(app).verifyIdToken(idToken);
        req.player = {
          playerId: `fb_${decoded.uid.slice(0, 36)}`,
          authMode: 'FIREBASE_AUTH',
          email: decoded.email,
        };
        next();
        return;
      }
    }

    // 2. Signed Session Token (Header or HttpOnly Cookie)
    const cookies = parseCookies(req.headers.cookie);
    const rawToken =
      (req.headers['x-court-session'] as string | undefined) || cookies['court_session'];
    let verified = verifySignedSessionToken(rawToken);

    const passcodeRequired = Boolean(SERVER_CONFIG.accessPasscode);
    const suppliedPasscode = (req.headers['x-court-passcode'] as string | undefined) || '';
    const passcodeMatches =
      passcodeRequired &&
      suppliedPasscode.length > 0 &&
      suppliedPasscode === SERVER_CONFIG.accessPasscode;

    if (passcodeRequired && !verified?.passcodeVerified && !passcodeMatches) {
      res.status(401).json({
        error: 'PASSCODE_REQUIRED',
        message: 'Enter your Chambers Access Passcode to unlock live AI services.',
      });
      return;
    }

    if (!verified) {
      const freshPlayerId = `counsel_${crypto.randomBytes(12).toString('hex')}`;
      const token = issueSignedSessionToken(freshPlayerId, passcodeMatches || !passcodeRequired);
      res.setHeader(
        'Set-Cookie',
        `court_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.setHeader('X-Court-Session-Issued', token);
      verified = { playerId: freshPlayerId, passcodeVerified: passcodeMatches || !passcodeRequired };
    } else if (passcodeMatches && !verified.passcodeVerified) {
      const upgraded = issueSignedSessionToken(verified.playerId, true);
      res.setHeader(
        'Set-Cookie',
        `court_session=${encodeURIComponent(upgraded)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.setHeader('X-Court-Session-Issued', upgraded);
      verified.passcodeVerified = true;
    }

    const rateKey = `${verified.playerId}:${req.ip || 'local'}`;
    if (!checkRateLimit(rateKey, SERVER_CONFIG.limits.apiRequestsPerMinutePerSession)) {
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many requests in the past minute. Please pause briefly, Counsel.',
      });
      return;
    }

    req.player = {
      playerId: verified.playerId,
      authMode: passcodeRequired ? 'PASSCODE_VERIFIED' : 'SIGNED_SESSION',
    };
    next();
  } catch (err) {
    res.status(401).json({
      error: 'AUTH_INVALID',
      message: err instanceof Error ? err.message : 'Session authentication failed',
    });
  }
}

// Usage & Spend Ledger (Zero keys/secrets stored)
export interface UsageLedgerRecord {
  id: string;
  entries: Array<{
    timestamp: string;
    caseId?: string;
    jobId?: string;
    provider: 'openai' | 'anthropic' | 'talkingavatar' | 'fish' | 'qwen';
    operation: string;
    model: string;
    inputTokens?: number;
    outputTokens?: number;
    durationSec?: number;
    mediaCount?: number;
    estimatedCostUsd: number;
    latencyMs: number;
  }>;
  totalEstimatedCostUsd: number;
}

const usageRepo = new DomainRepository<UsageLedgerRecord>('usage_ledger');

export async function recordProviderUsage(entry: {
  caseId?: string;
  jobId?: string;
  provider: 'openai' | 'anthropic' | 'talkingavatar' | 'fish' | 'qwen';
  operation: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  durationSec?: number;
  mediaCount?: number;
  estimatedCostUsd: number;
  latencyMs: number;
}): Promise<void> {
  const bucketId = entry.caseId || entry.jobId || 'global_runtime';
  await usageRepo.transact(bucketId, (curr) => {
    const base: UsageLedgerRecord = curr || {
      id: bucketId,
      entries: [],
      totalEstimatedCostUsd: 0,
    };
    base.entries.push({
      timestamp: new Date().toISOString(),
      ...entry,
    });
    base.totalEstimatedCostUsd = Number(
      (base.totalEstimatedCostUsd + entry.estimatedCostUsd).toFixed(6)
    );
    return { next: base, result: undefined };
  });
}

export async function getUsageSummary(bucketId?: string): Promise<{
  totalEstimatedCostUsd: number;
  callCount: number;
  byProvider: Record<string, { calls: number; costUsd: number }>;
}> {
  const all = bucketId
    ? ([await usageRepo.get(bucketId)].filter(Boolean) as UsageLedgerRecord[])
    : await usageRepo.listAll();
  let totalEstimatedCostUsd = 0;
  let callCount = 0;
  const byProvider: Record<string, { calls: number; costUsd: number }> = {};
  for (const rec of all) {
    for (const e of rec.entries) {
      totalEstimatedCostUsd += e.estimatedCostUsd;
      callCount += 1;
      const p = byProvider[e.provider] || { calls: 0, costUsd: 0 };
      p.calls += 1;
      p.costUsd = Number((p.costUsd + e.estimatedCostUsd).toFixed(6));
      byProvider[e.provider] = p;
    }
  }
  return {
    totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(5)),
    callCount,
    byProvider,
  };
}

// Encrypted Server-Only Provider Vault (for Cloud Run runtime .env upload without plaintext storage)
interface EncryptedVaultDoc {
  id: 'runtime_keys';
  ivHex: string;
  tagHex: string;
  cipherHex: string;
  updatedAt: string;
}

const serverVaultRepo = new DomainRepository<EncryptedVaultDoc>('server_vault');

function getVaultKey(): Buffer {
  return crypto.createHash('sha256').update(`vault:${SESSION_SECRET}`).digest();
}

export async function saveEncryptedRuntimeKeys(keys: ProviderRuntimeOverrides): Promise<void> {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const plaintext = Buffer.from(JSON.stringify(keys), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  await serverVaultRepo.put('runtime_keys', {
    id: 'runtime_keys',
    ivHex: iv.toString('hex'),
    tagHex: tag.toString('hex'),
    cipherHex: encrypted.toString('hex'),
    updatedAt: new Date().toISOString(),
  });
  setRuntimeVaultKeys(keys);
}

export async function loadEncryptedRuntimeKeysOnBoot(): Promise<void> {
  try {
    const doc = await serverVaultRepo.get('runtime_keys');
    if (!doc) return;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getVaultKey(),
      Buffer.from(doc.ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(doc.tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(doc.cipherHex, 'hex')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(dec.toString('utf8')) as ProviderRuntimeOverrides;
    setRuntimeVaultKeys(parsed);
  } catch {
    // Vault optional on local VM where env vars are already active
  }
}
