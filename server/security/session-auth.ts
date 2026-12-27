/**
 * THE RECORD STANDS — Session Authentication, Developer Capability Gate, Rate Limiting & Cost Usage Ledger
 *
 * Ensures every player gets a cryptographically signed, isolated session ID,
 * enforces optional personal passcode or Firebase Auth ID token verification,
 * isolates Developer Debug Mode behind a separate HMAC capability (`DEVELOPER_INSPECTOR`),
 * prevents public paid-API abuse, and tracks provider spend by Provider, Agent, and Stage.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import type { DetailedUsageTelemetry, UsageBucketBreakdown } from '../../src/shared/dev-types.js';
import { SERVER_CONFIG, setRuntimeVaultKeys, type ProviderRuntimeOverrides } from '../config.js';
import { DomainRepository } from '../storage/store.js';

const SESSION_SECRET =
  process.env.SESSION_SIGNING_SECRET ||
  process.env.SESSION_HMAC_SECRET ||
  crypto.createHash('sha256').update(`the-record-stands-${process.cwd()}`).digest('hex');

const DEV_CAPABILITY_SECRET = crypto
  .createHash('sha256')
  .update(`developer-inspector-domain:${SESSION_SECRET}`)
  .digest('hex');

export interface AuthenticatedPlayer {
  playerId: string;
  authMode: 'SIGNED_SESSION' | 'PASSCODE_VERIFIED' | 'FIREBASE_AUTH';
  email?: string;
  isDeveloperAuthorized?: boolean;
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

// ============================================================================
// Developer Debug Mode Cryptographic Capability (Separate from Ordinary Sessions!)
// ============================================================================
let customVaultDeveloperCode: string | null = null;

export function getEffectiveDeveloperAccessCode(): string {
  if (customVaultDeveloperCode && customVaultDeveloperCode.trim().length >= 6) {
    return customVaultDeveloperCode.trim();
  }
  if (process.env.DEVELOPER_ACCESS_CODE && process.env.DEVELOPER_ACCESS_CODE.trim().length >= 6) {
    return process.env.DEVELOPER_ACCESS_CODE.trim();
  }
  if (SERVER_CONFIG.accessPasscode && SERVER_CONFIG.accessPasscode.trim().length > 0) {
    return `${SERVER_CONFIG.accessPasscode.trim()}-dev`;
  }
  return 'df9-assize-dev-2026';
}

export function verifyDeveloperAccessCode(candidate: string | undefined): boolean {
  if (!candidate) return false;
  const expected = Buffer.from(getEffectiveDeveloperAccessCode(), 'utf8');
  const provided = Buffer.from(candidate.trim(), 'utf8');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

export function issueDeveloperSessionToken(playerId: string): string {
  const payload = JSON.stringify({
    pid: playerId,
    scope: 'DEVELOPER_INSPECTOR_V1',
    iat: Date.now(),
  });
  const b64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', DEV_CAPABILITY_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

export function verifyDeveloperSessionToken(
  token: string | undefined
): { playerId: string; devAuthorized: true } | null {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  const expected = crypto
    .createHmac('sha256', DEV_CAPABILITY_SECRET)
    .update(b64)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (
      parsed?.scope !== 'DEVELOPER_INSPECTOR_V1' ||
      typeof parsed?.pid !== 'string' ||
      !/^[a-zA-Z0-9_-]{8,64}$/.test(parsed.pid)
    ) {
      return null;
    }
    return { playerId: parsed.pid, devAuthorized: true };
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

export function isDeveloperRequest(req: Request): boolean {
  const cookies = parseCookies(req.headers.cookie);
  const rawDevToken =
    (req.headers['x-court-dev-token'] as string | undefined) || cookies['court_dev_session'];
  return Boolean(verifyDeveloperSessionToken(rawDevToken));
}

export function requireDeveloperSession(req: Request, res: Response, next: NextFunction): void {
  if (!isDeveloperRequest(req)) {
    res.status(403).json({
      error: 'DEVELOPER_AUTH_REQUIRED',
      message:
        'Developer Debug Mode is sealed to ordinary players. Unlock Developer Bench Inspector with your Developer Access Code.',
    });
    return;
  }
  next();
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
          isDeveloperAuthorized: isDeveloperRequest(req),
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
      isDeveloperAuthorized: isDeveloperRequest(req),
    };
    next();
  } catch (err) {
    res.status(401).json({
      error: 'AUTH_INVALID',
      message: err instanceof Error ? err.message : 'Session authentication failed',
    });
  }
}

// ============================================================================
// Usage & Spend Ledger (Zero keys/secrets stored — Grouped by Provider, Agent & Stage)
// ============================================================================
export interface UsageLedgerRecord {
  id: string;
  entries: Array<{
    timestamp: string;
    caseId?: string;
    jobId?: string;
    provider: 'openai' | 'anthropic' | 'talkingavatar' | 'fish' | 'qwen';
    agent?: string;
    stage?: string;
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

export function classifyUsageAgentAndStage(
  operation: string,
  explicitAgent?: string,
  explicitStage?: string
): { agent: string; stage: string } {
  const op = operation.toLowerCase();
  let agent = explicitAgent || 'LIVE_WITNESS';
  if (!explicitAgent) {
    if (op.includes('umpire_') || op.includes('critic')) {
      agent = 'UMPIRE_COMPILER';
    } else if (op.includes('judge')) {
      agent = 'BLIND_JUDGE';
    } else if (op.includes('opposing') || op.includes('opponent')) {
      agent = 'OPPOSING_COUNSEL';
    } else if (
      op.includes('referee') ||
      op.includes('objection') ||
      op.includes('consultation') ||
      op.includes('tutorial')
    ) {
      agent = 'REFEREE_CLERK';
    } else if (op.includes('avatar')) {
      agent = 'AVATAR_VIDEO';
    } else if (op.includes('transcribe') || op.includes('stt')) {
      agent = 'SPEECH_TRANSCRIBE';
    } else if (op.includes('visual') || op.includes('tts_')) {
      agent = 'MEDIA_SYNTHESIS';
    } else {
      agent = 'LIVE_WITNESS';
    }
  }

  let stage = explicitStage || '';
  if (!stage) {
    if (
      op.includes('umpire_') ||
      op.includes('critic') ||
      op.includes('generate_visual') ||
      op.includes('tts_umpire') ||
      op.includes('tts_audio_exhibit')
    ) {
      stage = 'COMPILATION';
    } else if (op.includes('judge') || op.includes('tts_presiding_judge')) {
      stage = 'VERDICT_DELIBERATION';
    } else if (op.includes('closing') || op.includes('tts_opposing_counsel')) {
      stage = 'TRIAL_CLOSING';
    } else if (op.includes('opening')) {
      stage = 'TRIAL_OPENING';
    } else if (op.includes('consultation') || op.includes('referee')) {
      stage = 'PREPARATION';
    } else if (op.includes('objection') || op.includes('opposing') || op.includes('opponent')) {
      stage = 'TRIAL_EXAMINATION';
    } else {
      stage = 'INTERVIEW_OR_EXAMINATION';
    }
  }

  return { agent, stage };
}

export async function recordProviderUsage(entry: {
  caseId?: string;
  jobId?: string;
  provider: 'openai' | 'anthropic' | 'talkingavatar' | 'fish' | 'qwen';
  agent?: string;
  stage?: string;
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
  const { agent, stage } = classifyUsageAgentAndStage(
    entry.operation,
    entry.agent,
    entry.stage
  );
  await usageRepo.transact(bucketId, (curr) => {
    const base: UsageLedgerRecord = curr || {
      id: bucketId,
      entries: [],
      totalEstimatedCostUsd: 0,
    };
    base.entries.push({
      timestamp: new Date().toISOString(),
      ...entry,
      agent,
      stage,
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
  baselineStartedAt: string | null;
  sinceBaselineCostUsd: number;
  sinceBaselineCallCount: number;
  byProvider: Record<string, { calls: number; costUsd: number }>;
}> {
  const baselineIso = await getUsageSpendBaseline();
  const baselineMs = baselineIso ? new Date(baselineIso).getTime() : 0;
  const all = bucketId
    ? ([await usageRepo.get(bucketId)].filter(Boolean) as UsageLedgerRecord[])
    : await usageRepo.listAll();
  let totalEstimatedCostUsd = 0;
  let callCount = 0;
  let sinceBaselineCostUsd = 0;
  let sinceBaselineCallCount = 0;
  const byProvider: Record<string, { calls: number; costUsd: number }> = {};
  for (const rec of all) {
    for (const e of rec.entries) {
      totalEstimatedCostUsd += e.estimatedCostUsd;
      callCount += 1;
      const entryMs = new Date(e.timestamp).getTime();
      const inActiveWindow = !baselineMs || entryMs >= baselineMs;
      if (inActiveWindow) {
        sinceBaselineCostUsd += e.estimatedCostUsd;
        sinceBaselineCallCount += 1;
        const p = byProvider[e.provider] || { calls: 0, costUsd: 0 };
        p.calls += 1;
        p.costUsd = Number((p.costUsd + e.estimatedCostUsd).toFixed(6));
        byProvider[e.provider] = p;
      }
    }
  }
  return {
    totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(5)),
    callCount,
    baselineStartedAt: baselineIso,
    sinceBaselineCostUsd: Number(sinceBaselineCostUsd.toFixed(5)),
    sinceBaselineCallCount,
    byProvider,
  };
}

function addEntryToBucket(
  map: Record<string, UsageBucketBreakdown>,
  key: string,
  e: UsageLedgerRecord['entries'][number]
): void {
  const b = map[key] || {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    audioDurationSec: 0,
    mediaCount: 0,
    costUsd: 0,
  };
  b.calls += 1;
  b.inputTokens += e.inputTokens || 0;
  b.outputTokens += e.outputTokens || 0;
  b.audioDurationSec += e.durationSec || 0;
  b.mediaCount += e.mediaCount || 0;
  b.costUsd = Number((b.costUsd + e.estimatedCostUsd).toFixed(6));
  map[key] = b;
}

export async function getDetailedUsageTelemetry(
  caseId?: string
): Promise<DetailedUsageTelemetry> {
  const baselineStartedAt = await getUsageSpendBaseline();
  const baselineMs = baselineStartedAt ? new Date(baselineStartedAt).getTime() : 0;
  const allRecords = await usageRepo.listAll();

  let caseCostUsd = 0;
  let caseCallCount = 0;
  let globalSinceBaselineCostUsd = 0;
  let globalSinceBaselineCallCount = 0;
  let globalAllTimeCostUsd = 0;

  const byProvider: Record<string, UsageBucketBreakdown> = {};
  const byAgent: Record<string, UsageBucketBreakdown> = {};
  const byStage: Record<string, UsageBucketBreakdown> = {};
  const matchingEntries: DetailedUsageTelemetry['recentEntries'] = [];

  for (const rec of allRecords) {
    for (const e of rec.entries) {
      globalAllTimeCostUsd += e.estimatedCostUsd;
      const entryMs = new Date(e.timestamp).getTime();
      const afterBaseline = !baselineMs || entryMs >= baselineMs;
      if (afterBaseline) {
        globalSinceBaselineCostUsd += e.estimatedCostUsd;
        globalSinceBaselineCallCount += 1;
      }

      const belongsToTarget = caseId ? e.caseId === caseId || rec.id === caseId : afterBaseline;
      if (belongsToTarget) {
        if (caseId) {
          caseCostUsd += e.estimatedCostUsd;
          caseCallCount += 1;
        }
        const { agent, stage } = classifyUsageAgentAndStage(e.operation, e.agent, e.stage);
        addEntryToBucket(byProvider, e.provider, e);
        addEntryToBucket(byAgent, agent, e);
        addEntryToBucket(byStage, stage, e);
        matchingEntries.push({
          timestamp: e.timestamp,
          caseId: e.caseId,
          jobId: e.jobId,
          provider: e.provider,
          agent,
          stage,
          operation: e.operation,
          model: e.model,
          inputTokens: e.inputTokens,
          outputTokens: e.outputTokens,
          durationSec: e.durationSec,
          mediaCount: e.mediaCount,
          estimatedCostUsd: e.estimatedCostUsd,
          latencyMs: e.latencyMs,
        });
      }
    }
  }

  matchingEntries.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    baselineStartedAt,
    caseCostUsd: Number((caseId ? caseCostUsd : globalSinceBaselineCostUsd).toFixed(5)),
    caseCallCount: caseId ? caseCallCount : globalSinceBaselineCallCount,
    globalSinceBaselineCostUsd: Number(globalSinceBaselineCostUsd.toFixed(5)),
    globalSinceBaselineCallCount,
    globalAllTimeCostUsd: Number(globalAllTimeCostUsd.toFixed(5)),
    byProvider,
    byAgent,
    byStage,
    recentEntries: matchingEntries.slice(0, 60),
  };
}

// ============================================================================
// Encrypted Server-Only Provider Vault & Spend Baseline Metadata
// ============================================================================
interface EncryptedVaultDoc {
  id: 'runtime_keys' | 'vault_meta';
  ivHex?: string;
  tagHex?: string;
  cipherHex?: string;
  updatedAt: string;
  rotatedProviders?: Record<string, string>;
  spendBaselineStartedAt?: string | null;
}

const serverVaultRepo = new DomainRepository<EncryptedVaultDoc>('server_vault');

function getVaultKey(): Buffer {
  return crypto.createHash('sha256').update(`vault:${SESSION_SECRET}`).digest();
}

interface StoredVaultPayload extends ProviderRuntimeOverrides {
  DEVELOPER_ACCESS_CODE?: string;
}

async function readDecryptedVaultPayload(): Promise<StoredVaultPayload> {
  try {
    const doc = await serverVaultRepo.get('runtime_keys');
    if (!doc || !doc.ivHex || !doc.tagHex || !doc.cipherHex) return {};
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
    return JSON.parse(dec.toString('utf8')) as StoredVaultPayload;
  } catch {
    return {};
  }
}

export async function saveEncryptedRuntimeKeys(
  keys: StoredVaultPayload,
  opts?: { resetSpendBaseline?: boolean }
): Promise<{
  updatedProviders: string[];
  rotatedProviders: Record<string, string>;
  spendBaselineStartedAt: string | null;
}> {
  const existing = await readDecryptedVaultPayload();
  const merged: StoredVaultPayload = { ...existing };
  const nowIso = new Date().toISOString();
  const updatedProviders: string[] = [];

  for (const [k, rawVal] of Object.entries(keys)) {
    if (typeof rawVal === 'string' && rawVal.trim().length > 0) {
      merged[k as keyof StoredVaultPayload] = rawVal.trim();
      updatedProviders.push(k);
    }
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const plaintext = Buffer.from(JSON.stringify(merged), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const existingMeta = await serverVaultRepo.get('vault_meta');
  const rotatedProviders: Record<string, string> = {
    ...(existingMeta?.rotatedProviders || {}),
  };
  for (const k of updatedProviders) {
    rotatedProviders[k] = nowIso;
  }
  const spendBaselineStartedAt = opts?.resetSpendBaseline
    ? nowIso
    : existingMeta?.spendBaselineStartedAt || null;

  await serverVaultRepo.put('runtime_keys', {
    id: 'runtime_keys',
    ivHex: iv.toString('hex'),
    tagHex: tag.toString('hex'),
    cipherHex: encrypted.toString('hex'),
    updatedAt: nowIso,
  });
  await serverVaultRepo.put('vault_meta', {
    id: 'vault_meta',
    updatedAt: nowIso,
    rotatedProviders,
    spendBaselineStartedAt,
  });

  if (merged.DEVELOPER_ACCESS_CODE) {
    customVaultDeveloperCode = merged.DEVELOPER_ACCESS_CODE;
  }
  setRuntimeVaultKeys(merged);

  return { updatedProviders, rotatedProviders, spendBaselineStartedAt };
}

export async function resetUsageSpendBaseline(): Promise<{ baselineStartedAt: string }> {
  const nowIso = new Date().toISOString();
  const existingMeta = await serverVaultRepo.get('vault_meta');
  await serverVaultRepo.put('vault_meta', {
    id: 'vault_meta',
    updatedAt: nowIso,
    rotatedProviders: existingMeta?.rotatedProviders || {},
    spendBaselineStartedAt: nowIso,
  });
  return { baselineStartedAt: nowIso };
}

export async function getUsageSpendBaseline(): Promise<string | null> {
  try {
    const meta = await serverVaultRepo.get('vault_meta');
    return meta?.spendBaselineStartedAt || null;
  } catch {
    return null;
  }
}

export async function getVaultRotationStatus(): Promise<{
  lastUpdatedAt: string | null;
  rotatedProviders: Record<string, string>;
  spendBaselineStartedAt: string | null;
}> {
  try {
    const meta = await serverVaultRepo.get('vault_meta');
    return {
      lastUpdatedAt: meta?.updatedAt || null,
      rotatedProviders: meta?.rotatedProviders || {},
      spendBaselineStartedAt: meta?.spendBaselineStartedAt || null,
    };
  } catch {
    return {
      lastUpdatedAt: null,
      rotatedProviders: {},
      spendBaselineStartedAt: null,
    };
  }
}

export async function loadEncryptedRuntimeKeysOnBoot(): Promise<void> {
  const parsed = await readDecryptedVaultPayload();
  if (parsed.DEVELOPER_ACCESS_CODE) {
    customVaultDeveloperCode = parsed.DEVELOPER_ACCESS_CODE;
  }
  setRuntimeVaultKeys(parsed);
}
