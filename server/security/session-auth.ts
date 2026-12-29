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
import type {
  AdminRuntimeSettingsPublic,
  DetailedUsageTelemetry,
  UsageBucketBreakdown,
} from '../../src/shared/dev-types.js';
import type { PlayerAccountSummaryPublic } from '../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getAdminThinkingProvider,
  getDailySpendLimitUsd,
  setAdminThinkingProvider,
  setDailySpendLimitUsd,
  setRuntimeVaultKeys,
  type ProviderRuntimeOverrides,
} from '../config.js';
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
  accountHandle?: string;
  isDeveloperAuthorized?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      player?: AuthenticatedPlayer;
    }
  }
}

export function issueSignedSessionToken(
  playerId: string,
  passcodeVerified: boolean,
  accountHandle?: string
): string {
  const payload = JSON.stringify({
    pid: playerId,
    pcv: passcodeVerified,
    hdl: accountHandle || undefined,
    iat: Date.now(),
  });
  const b64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

export function verifySignedSessionToken(
  token: string | undefined
): { playerId: string; passcodeVerified: boolean; accountHandle?: string } | null {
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
    return {
      playerId: parsed.pid,
      passcodeVerified: Boolean(parsed.pcv),
      accountHandle: typeof parsed.hdl === 'string' ? parsed.hdl : undefined,
    };
  } catch {
    return null;
  }
}

// ============================================================================
// Cross-Device Chambers Account Identity & Docket Reference Recovery Codes
// ============================================================================
const DOCKET_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 unambiguous chars (no 0/O/1/I)

export function computeCaseReferenceCode(caseId: string): string {
  const digest = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`docket-ref-v1:${caseId}`)
    .digest();
  // Encode 40 bits (5 bytes) -> 8 Base32 chars: ALB-XXXX-XXXX
  const bits =
    (BigInt(digest[0]!) << 32n) |
    (BigInt(digest[1]!) << 24n) |
    (BigInt(digest[2]!) << 16n) |
    (BigInt(digest[3]!) << 8n) |
    BigInt(digest[4]!);
  let chars = '';
  for (let i = 7; i >= 0; i -= 1) {
    const idx = Number((bits >> BigInt(i * 5)) & 31n);
    chars += DOCKET_ALPHABET[idx]!;
  }
  return `ALB-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export function normalizeCaseReferenceCode(raw: string): string | null {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const body = cleaned.startsWith('ALB') ? cleaned.slice(3) : cleaned;
  if (body.length !== 8) return null;
  for (const ch of body) {
    if (!DOCKET_ALPHABET.includes(ch)) return null;
  }
  return `ALB-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

export function getPrimaryChambersPlayerId(): string {
  const seed = SERVER_CONFIG.accessPasscode || 'default-local-chambers';
  const hash = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`primary-chambers-owner-v1:${seed}`)
    .digest('hex')
    .slice(0, 20);
  return `chambers_${hash}`;
}

export function isPrimaryChambersPlayerId(playerId: string): boolean {
  return Boolean(SERVER_CONFIG.accessPasscode) && playerId === getPrimaryChambersPlayerId();
}

export function isLegacyDeviceCounselPlayerId(playerId: string): boolean {
  return /^counsel_[0-9a-f]{16,32}$/i.test(playerId);
}

interface PlayerAccountRecord {
  id: string; // accountId (`acct_<20hex>`)
  accountId: string;
  handleDisplay: string;
  handleNormalized: string;
  pinSaltHex: string;
  pinScryptHex: string;
  createdAt: string;
  updatedAt: string;
}

interface PlayerCaseLinksRecord {
  id: string; // playerId (`chambers_...`, `acct_...`, `fb_...`, or `counsel_...`)
  linkedCaseIds: string[];
  updatedAt: string;
}

const playerAccountsRepo = new DomainRepository<PlayerAccountRecord>('player_accounts');
const playerCaseLinksRepo = new DomainRepository<PlayerCaseLinksRecord>('player_account_links');

export function deriveCounselAccountId(handle: string): {
  accountId: string;
  handleDisplay: string;
  handleNormalized: string;
} {
  const trimmed = String(handle || '').trim().replace(/^@+/, '');
  if (!/^[a-zA-Z0-9._-]{3,28}$/.test(trimmed)) {
    throw new Error(
      'Counsel Handle must be 3–28 characters using letters, numbers, dots, hyphens, or underscores.'
    );
  }
  const handleNormalized = trimmed.toLowerCase();
  const hash = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`counsel-handle-v1:${handleNormalized}`)
    .digest('hex')
    .slice(0, 20);
  return {
    accountId: `acct_${hash}`,
    handleDisplay: trimmed,
    handleNormalized,
  };
}

export async function signInOrCreateCounselAccount(params: {
  handle: string;
  passphrase: string;
}): Promise<{
  accountId: string;
  handleDisplay: string;
  createdNew: boolean;
}> {
  const { accountId, handleDisplay, handleNormalized } = deriveCounselAccountId(params.handle);
  const passphrase = String(params.passphrase || '').trim();
  if (passphrase.length < 4 || passphrase.length > 64) {
    throw new Error('Counsel Passphrase/PIN must be between 4 and 64 characters.');
  }

  const existing = await playerAccountsRepo.get(accountId);
  if (existing) {
    const salt = Buffer.from(existing.pinSaltHex, 'hex');
    const candidate = crypto.scryptSync(passphrase, salt, 32);
    const expected = Buffer.from(existing.pinScryptHex, 'hex');
    if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) {
      const err = new Error('Incorrect passphrase for that Counsel Handle.');
      (err as Error & { code?: string }).code = 'INVALID_COUNSEL_CREDENTIALS';
      throw err;
    }
    return {
      accountId: existing.accountId,
      handleDisplay: existing.handleDisplay,
      createdNew: false,
    };
  }

  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(passphrase, salt, 32);
  const now = new Date().toISOString();
  await playerAccountsRepo.put(accountId, {
    id: accountId,
    accountId,
    handleDisplay,
    handleNormalized,
    pinSaltHex: salt.toString('hex'),
    pinScryptHex: derived.toString('hex'),
    createdAt: now,
    updatedAt: now,
  });
  return { accountId, handleDisplay, createdNew: true };
}

export async function linkCaseIdsToPlayerAccount(
  playerId: string,
  caseIds: string[]
): Promise<string[]> {
  const cleanIds = caseIds.filter((id) => id && !id.startsWith('qa_fixture_only_'));
  if (cleanIds.length === 0) {
    const curr = await playerCaseLinksRepo.get(playerId);
    return curr?.linkedCaseIds || [];
  }
  return playerCaseLinksRepo.transact(playerId, (curr) => {
    const merged = Array.from(new Set([...(curr?.linkedCaseIds || []), ...cleanIds]));
    const next: PlayerCaseLinksRecord = {
      id: playerId,
      linkedCaseIds: merged,
      updatedAt: new Date().toISOString(),
    };
    return { next, result: merged };
  });
}

export async function getLinkedCaseIdsForPlayer(playerId: string): Promise<Set<string>> {
  const rec = await playerCaseLinksRepo.get(playerId);
  return new Set(rec?.linkedCaseIds || []);
}

export function doesOwnerMatchPlayerAccount(
  ownerPlayerId: string | undefined,
  activePlayerId: string
): boolean {
  if (ownerPlayerId === activePlayerId) return true;
  // In a passcode-protected Chambers deployment, pre-M12 browser-local `counsel_<hex>` briefs
  // automatically unify under the Primary Chambers Account across phone, PC, and domain aliases!
  if (isPrimaryChambersPlayerId(activePlayerId)) {
    if (!ownerPlayerId || isLegacyDeviceCounselPlayerId(ownerPlayerId)) {
      return true;
    }
  }
  return false;
}

export async function buildPlayerAccountSummary(
  player: AuthenticatedPlayer
): Promise<PlayerAccountSummaryPublic> {
  if (player.authMode === 'FIREBASE_AUTH') {
    return {
      playerId: player.playerId,
      accountMode: 'FIREBASE_AUTH',
      displayLabel: player.email || 'Signed-In Counsel',
      syncedAcrossDevices: true,
    };
  }
  if (player.playerId.startsWith('acct_')) {
    const acc = await playerAccountsRepo.get(player.playerId);
    const handle = acc?.handleDisplay || player.accountHandle || 'Counsel';
    return {
      playerId: player.playerId,
      accountMode: 'COUNSEL_HANDLE',
      displayLabel: `@${handle}`,
      handle,
      syncedAcrossDevices: true,
    };
  }
  if (isPrimaryChambersPlayerId(player.playerId)) {
    return {
      playerId: player.playerId,
      accountMode: 'PRIMARY_CHAMBERS',
      displayLabel: 'Primary Chambers Counsel',
      syncedAcrossDevices: true,
    };
  }
  return {
    playerId: player.playerId,
    accountMode: 'DEVICE_SESSION',
    displayLabel: 'This Browser Only (Sign In to Sync)',
    syncedAcrossDevices: false,
  };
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
      const targetPlayerId = passcodeRequired
        ? getPrimaryChambersPlayerId()
        : `counsel_${crypto.randomBytes(12).toString('hex')}`;
      const token = issueSignedSessionToken(
        targetPlayerId,
        passcodeMatches || !passcodeRequired
      );
      res.setHeader(
        'Set-Cookie',
        `court_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.setHeader('X-Court-Session-Issued', token);
      verified = {
        playerId: targetPlayerId,
        passcodeVerified: passcodeMatches || !passcodeRequired,
      };
    } else if (
      passcodeRequired &&
      (verified.passcodeVerified || passcodeMatches) &&
      isLegacyDeviceCounselPlayerId(verified.playerId)
    ) {
      // Automatically upgrade pre-M12 browser-local `counsel_<hex>` sessions (both phone & PC!)
      // to the shared Primary Chambers Account so active cases appear across all devices immediately!
      const primaryId = getPrimaryChambersPlayerId();
      const upgraded = issueSignedSessionToken(primaryId, true);
      res.setHeader(
        'Set-Cookie',
        `court_session=${encodeURIComponent(upgraded)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.setHeader('X-Court-Session-Issued', upgraded);
      verified = { playerId: primaryId, passcodeVerified: true };
    } else if (passcodeMatches && !verified.passcodeVerified) {
      const upgraded = issueSignedSessionToken(
        verified.playerId,
        true,
        verified.accountHandle
      );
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
      accountHandle: verified.accountHandle,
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
    cachedInputTokens?: number;
    cacheWriteInputTokens?: number;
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
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  durationSec?: number;
  mediaCount?: number;
  estimatedCostUsd: number;
  latencyMs: number;
}): Promise<void> {
  const bucketId = entry.caseId || entry.jobId || 'global_runtime';
  const nowIso = new Date().toISOString();
  const utcDate = nowIso.slice(0, 10);
  const { agent, stage } = classifyUsageAgentAndStage(
    entry.operation,
    entry.agent,
    entry.stage
  );
  const countsTowardDailyCap =
    entry.estimatedCostUsd > 0 &&
    !isTestOrQaUsageBucket(bucketId) &&
    !isTestOrQaUsageBucket(entry.caseId);

  // Item 4: If today's atomic counter document does not exist yet (e.g. first paid call after deploy),
  // read today's pre-existing ledger total BEFORE writing the current call so earlier-day spend is
  // preserved and the current call is never counted twice.
  let preExistingTodayLedgerSpendUsd = 0;
  if (countsTowardDailyCap) {
    const existingCounter = await dailySpendCounterRepo.get(`daily_spend_${utcDate}`);
    if (!existingCounter || typeof existingCounter.totalSpendUsd !== 'number') {
      const all = await usageRepo.listAll();
      for (const rec of all) {
        if (isTestOrQaUsageBucket(rec.id)) continue;
        for (const e of rec.entries) {
          if (isTestOrQaUsageBucket(e.caseId)) continue;
          if (!e.timestamp || !e.timestamp.startsWith(utcDate)) continue;
          preExistingTodayLedgerSpendUsd += e.estimatedCostUsd || 0;
        }
      }
    }
  }

  await usageRepo.transact(bucketId, (curr) => {
    const base: UsageLedgerRecord = curr || {
      id: bucketId,
      entries: [],
      totalEstimatedCostUsd: 0,
    };
    base.entries.push({
      timestamp: nowIso,
      ...entry,
      agent,
      stage,
    });
    base.totalEstimatedCostUsd = Number(
      (base.totalEstimatedCostUsd + entry.estimatedCostUsd).toFixed(6)
    );
    return { next: base, result: undefined };
  });

  // B5(3), B5(4) & Item 4: Maintain an O(1) atomic per-UTC-day running total for the daily spend cap,
  // seeded on creation from any earlier-day usage_ledger spend without double-counting the current call.
  if (countsTowardDailyCap) {
    await updateAtomicDailySpendCounter(
      utcDate,
      entry.estimatedCostUsd,
      nowIso,
      preExistingTodayLedgerSpendUsd
    );
  }
}

export function isTestOrQaUsageBucket(id?: string): boolean {
  return Boolean(id && /^(?:qa_|test_|e2e_|m\d+_test_)/i.test(id.trim()));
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
  const queryingExplicitTestBucket = isTestOrQaUsageBucket(bucketId);
  const all = bucketId
    ? ([await usageRepo.get(bucketId)].filter(Boolean) as UsageLedgerRecord[])
    : await usageRepo.listAll();
  let totalEstimatedCostUsd = 0;
  let callCount = 0;
  let sinceBaselineCostUsd = 0;
  let sinceBaselineCallCount = 0;
  const byProvider: Record<string, { calls: number; costUsd: number }> = {};
  for (const rec of all) {
    if (!queryingExplicitTestBucket && isTestOrQaUsageBucket(rec.id)) continue;
    for (const e of rec.entries) {
      if (!queryingExplicitTestBucket && isTestOrQaUsageBucket(e.caseId)) continue;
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
  const queryingExplicitTestCase = isTestOrQaUsageBucket(caseId);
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
    if (!queryingExplicitTestCase && isTestOrQaUsageBucket(rec.id)) continue;
    for (const e of rec.entries) {
      if (!queryingExplicitTestCase && isTestOrQaUsageBucket(e.caseId)) continue;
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
// Encrypted Server-Only Provider Vault, Admin Thinking Provider & Daily Spend Cap
// ============================================================================
/**
 * B7: Scrubs API keys, Bearer tokens, and organization/project identifiers before logging
 * any upstream error string on the server.
 */
export function scrubSecretsFromLogText(raw: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\borg-[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_ORG]')
    .replace(/\bproj_[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_PROJECT]');
}

export class DailySpendLimitExceededError extends Error {
  public readonly statusCode = 429;
  public readonly code = 'DAILY_SPEND_LIMIT_REACHED';
  public readonly todaySpendUsd: number;
  public readonly dailyLimitUsd: number;
  constructor(todayUsd: number, limitUsd: number) {
    super(
      `Daily AI spending limit ($${limitUsd.toFixed(2)}/day) has been reached for today ($${todayUsd.toFixed(2)} spent). Your case progress is safely saved; an administrator can raise the daily limit in Developer / Admin Settings.`
    );
    this.name = 'DailySpendLimitExceededError';
    this.todaySpendUsd = todayUsd;
    this.dailyLimitUsd = limitUsd;
  }
}

export class SpendLedgerUnavailableError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'SPEND_LEDGER_UNAVAILABLE';
  constructor(reason?: string) {
    if (reason) {
      console.error('[SpendLedgerUnavailable]', scrubSecretsFromLogText(reason));
    }
    super(
      'The daily spending ledger is temporarily unreadable, so new paid courtroom calls are paused safely. Your progress is saved — please retry in a moment.'
    );
    this.name = 'SpendLedgerUnavailableError';
  }
}

export class CaseProviderUnavailableError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'CASE_THINKING_PROVIDER_UNAVAILABLE';
  public readonly provider: 'CLAUDE' | 'GPT';
  public readonly sanitizedLogDetail?: string;
  constructor(provider: 'CLAUDE' | 'GPT', reason?: string) {
    const scrubbed = reason ? scrubSecretsFromLogText(reason) : undefined;
    if (scrubbed) {
      console.warn(`[CaseProviderUnavailable] provider=${provider} detail=${scrubbed}`);
    }
    // B7: Player-facing message contains ZERO provider names and ZERO raw upstream error strings
    super(
      'The courtroom reasoning service for this brief is temporarily unavailable. To preserve case consistency, your brief never switches reasoning engines mid-case. Your progress is safely saved — please retry in a moment.'
    );
    this.name = 'CaseProviderUnavailableError';
    this.provider = provider;
    this.sanitizedLogDetail = scrubbed;
  }
}

interface EncryptedVaultDoc {
  id: 'runtime_keys' | 'vault_meta' | 'admin_settings';
  ivHex?: string;
  tagHex?: string;
  cipherHex?: string;
  updatedAt: string;
  rotatedProviders?: Record<string, string>;
  spendBaselineStartedAt?: string | null;
  defaultThinkingProvider?: 'CLAUDE' | 'GPT';
  dailySpendLimitUsd?: number;
}

interface DailySpendCounterDoc {
  id: string; // `daily_spend_YYYY-MM-DD`
  utcDate: string;
  totalSpendUsd: number;
  callCount: number;
  updatedAt: string;
}

const serverVaultRepo = new DomainRepository<EncryptedVaultDoc>('server_vault');
const dailySpendCounterRepo = new DomainRepository<DailySpendCounterDoc>('server_vault');

async function updateAtomicDailySpendCounter(
  utcDate: string,
  addedCostUsd: number,
  nowIso: string,
  seedIfMissingUsd = 0
): Promise<void> {
  const docId = `daily_spend_${utcDate}`;
  await dailySpendCounterRepo.transact(docId, (curr) => {
    const prevTotal =
      curr && typeof curr.totalSpendUsd === 'number' ? curr.totalSpendUsd : seedIfMissingUsd;
    const prevCalls = curr && typeof curr.callCount === 'number' ? curr.callCount : 0;
    const next: DailySpendCounterDoc = {
      id: docId,
      utcDate,
      totalSpendUsd: Number((prevTotal + addedCostUsd).toFixed(6)),
      callCount: prevCalls + 1,
      updatedAt: nowIso,
    };
    return { next, result: undefined };
  });
}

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

// B5(1): <= 30s (15s) multi-instance TTL cache so admin_settings updates propagate across Cloud Run instances
const ADMIN_SETTINGS_CACHE_TTL_MS = 15_000;
let adminSettingsLastSyncedAtMs = 0;
let adminSettingsSyncedDataDir = '';

export function expireAdminSettingsCacheForTest(): void {
  adminSettingsLastSyncedAtMs = 0;
}

export async function refreshAdminRuntimeSettingsIfStale(force = false): Promise<string | null> {
  const now = Date.now();
  if (
    !force &&
    adminSettingsSyncedDataDir === SERVER_CONFIG.dataDir &&
    adminSettingsLastSyncedAtMs > 0 &&
    now - adminSettingsLastSyncedAtMs < ADMIN_SETTINGS_CACHE_TTL_MS
  ) {
    return null;
  }
  let updatedAt: string | null = null;
  try {
    const doc = await serverVaultRepo.get('admin_settings');
    if (doc) {
      updatedAt = doc.updatedAt || null;
      if (doc.defaultThinkingProvider === 'CLAUDE' || doc.defaultThinkingProvider === 'GPT') {
        setAdminThinkingProvider(doc.defaultThinkingProvider);
      }
      if (typeof doc.dailySpendLimitUsd === 'number' && doc.dailySpendLimitUsd >= 0.1) {
        setDailySpendLimitUsd(doc.dailySpendLimitUsd);
      }
    }
    adminSettingsLastSyncedAtMs = now;
    adminSettingsSyncedDataDir = SERVER_CONFIG.dataDir;
  } catch {
    // keep current in-memory defaults if admin_settings cannot be read
  }
  return updatedAt;
}

let spendReadFaultForTest = false;

export function setSpendReadFaultForTest(fault: boolean): void {
  spendReadFaultForTest = fault;
}

/**
 * B5(2), B5(3), B5(4):
 * - Reads the O(1) atomic `daily_spend_YYYY-MM-DD` counter first (unaffected by >200 usage_ledger
 *   documents and NEVER zeroed by `spendBaselineStartedAt` resets).
 * - Falls back to summing today's non-test `usage_ledger` entries (ignoring `spendBaselineStartedAt`)
 *   only when no atomic counter document exists yet for today.
 * - When `opts.throwOnReadError` is true (used by `assertWithinDailySpendLimit`), fails CLOSED with
 *   `SpendLedgerUnavailableError` (HTTP 503) instead of silently returning `$0`.
 */
export async function getTodaySpendUsd(opts?: { throwOnReadError?: boolean }): Promise<number> {
  const todayPrefix = new Date().toISOString().slice(0, 10); // YYYY-MM-DD UTC
  try {
    if (spendReadFaultForTest) {
      throw new Error('Injected spend ledger read fault');
    }
    const atomicCounter = await dailySpendCounterRepo.get(`daily_spend_${todayPrefix}`);
    if (atomicCounter && typeof atomicCounter.totalSpendUsd === 'number') {
      return Number(atomicCounter.totalSpendUsd.toFixed(5));
    }

    const all = await usageRepo.listAll();
    let total = 0;
    for (const rec of all) {
      if (isTestOrQaUsageBucket(rec.id)) continue;
      for (const e of rec.entries) {
        if (isTestOrQaUsageBucket(e.caseId)) continue;
        if (!e.timestamp || !e.timestamp.startsWith(todayPrefix)) continue;
        total += e.estimatedCostUsd || 0;
      }
    }
    return Number(total.toFixed(5));
  } catch (err) {
    if (opts?.throwOnReadError) {
      throw new SpendLedgerUnavailableError(
        err instanceof Error ? err.message : 'Unable to read daily spend counter'
      );
    }
    return 0;
  }
}

export async function assertWithinDailySpendLimit(): Promise<void> {
  await refreshAdminRuntimeSettingsIfStale();
  const limitUsd = getDailySpendLimitUsd();
  if (!Number.isFinite(limitUsd) || limitUsd <= 0) return;
  const todayUsd = await getTodaySpendUsd({ throwOnReadError: true });
  if (todayUsd >= limitUsd) {
    throw new DailySpendLimitExceededError(todayUsd, limitUsd);
  }
}

export async function getAdminRuntimeSettingsPublic(): Promise<AdminRuntimeSettingsPublic> {
  const updatedAt = await refreshAdminRuntimeSettingsIfStale(true);
  const todaySpendUsd = await getTodaySpendUsd();
  const dailySpendLimitUsd = getDailySpendLimitUsd();
  return {
    defaultThinkingProvider: getAdminThinkingProvider(),
    dailySpendLimitUsd,
    todaySpendUsd,
    remainingDailyBudgetUsd: Number(Math.max(0, dailySpendLimitUsd - todaySpendUsd).toFixed(4)),
    updatedAt,
    modelsByProvider: {
      CLAUDE: {
        strongModel: SERVER_CONFIG.models.claudeUmpireArchitectModel,
        fastWitnessModel: SERVER_CONFIG.models.claudeCharacterFastModel,
        voiceLayer: `Fish Live 3 (${SERVER_CONFIG.models.fishLiveModel}) + ${SERVER_CONFIG.models.fishTtsModel}`,
      },
      GPT: {
        strongModel: SERVER_CONFIG.models.gptStrongModel,
        fastWitnessModel: SERVER_CONFIG.models.gptFastWitnessModel,
        voiceLayer: `Fish Live 3 (${SERVER_CONFIG.models.fishLiveModel}) + ${SERVER_CONFIG.models.fishTtsModel}`,
      },
    },
  };
}

export async function saveAdminRuntimeSettings(params: {
  defaultThinkingProvider?: 'CLAUDE' | 'GPT';
  dailySpendLimitUsd?: number;
}): Promise<AdminRuntimeSettingsPublic> {
  if (params.defaultThinkingProvider === 'CLAUDE' || params.defaultThinkingProvider === 'GPT') {
    setAdminThinkingProvider(params.defaultThinkingProvider);
  }
  if (typeof params.dailySpendLimitUsd === 'number' && params.dailySpendLimitUsd >= 0.1) {
    setDailySpendLimitUsd(params.dailySpendLimitUsd);
  }
  const nowIso = new Date().toISOString();
  await serverVaultRepo.put('admin_settings', {
    id: 'admin_settings',
    updatedAt: nowIso,
    defaultThinkingProvider: getAdminThinkingProvider(),
    dailySpendLimitUsd: getDailySpendLimitUsd(),
  });
  adminSettingsLastSyncedAtMs = Date.now();
  adminSettingsSyncedDataDir = SERVER_CONFIG.dataDir;
  return getAdminRuntimeSettingsPublic();
}

export async function loadEncryptedRuntimeKeysOnBoot(): Promise<void> {
  const parsed = await readDecryptedVaultPayload();
  if (parsed.DEVELOPER_ACCESS_CODE) {
    customVaultDeveloperCode = parsed.DEVELOPER_ACCESS_CODE;
  }
  setRuntimeVaultKeys(parsed);
  await refreshAdminRuntimeSettingsIfStale(true);
}
