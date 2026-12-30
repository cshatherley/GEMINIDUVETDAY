/**
 * THE RECORD STANDS — Production HTTP & WebSocket Server
 *
 * - Serves built mobile-first frontend (`dist/client`) and generated assets
 * - Enforces per-player signed session isolation & passcode / Firebase Auth gates
 * - Exposes strictly domain-projected REST routes (ZERO truth vault exposure before verdict lock!)
 * - Mounts `/ws/voice` for live `gpt-live-1.1` + `TalkingAvatar` (`832x468` WebRTC)
 * - Binds to `0.0.0.0` on Cloud Run (`K_SERVICE`) and `127.0.0.1` locally (`PORT` default 8080)
 */

import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { FishAudioClient } from 'fish-audio';
import OpenAI, { toFile } from 'openai';
import { WebSocketServer } from 'ws';
import { z } from 'zod';

import {
  SERVER_CONFIG,
  getDedicatedGameProviderKey,
  getProviderAvailabilitySummary,
  getProviderKey,
  inspectStartupProviderKeyStatus,
  resolveCaseThinkingProvider,
  resolveFishLive3VoiceForCharacter,
  resolveVoiceReasoningEngine,
  type ProviderRuntimeOverrides,
} from './config.js';
import {
  CaseProviderUnavailableError,
  DailySpendLimitExceededError,
  SpendLedgerUnavailableError,
  assertWithinDailySpendLimit,
  authenticateRequest,
  buildPlayerAccountSummary,
  checkRateLimit,
  computeCaseReferenceCode,
  getAdminRuntimeSettingsPublic,
  getDetailedUsageTelemetry,
  getPrimaryChambersPlayerId,
  getUsageSummary,
  getVaultRotationStatus,
  isLegacyDeviceCounselPlayerId,
  issueDeveloperSessionToken,
  issueSignedSessionToken,
  linkCaseIdsToPlayerAccount,
  loadEncryptedRuntimeKeysOnBoot,
  recordProviderUsage,
  requireDeveloperSession,
  resetUsageSpendBaseline,
  saveAdminRuntimeSettings,
  saveEncryptedRuntimeKeys,
  scrubSecretsFromLogText,
  signInOrCreateCounselAccount,
  verifyDeveloperAccessCode,
} from './security/session-auth.js';
import { rehydrateGeneratedMediaBlob } from './storage/store.js';
import { defaultTruthVault, SecurityIsolationViolationError } from './domains/truth-vault/vault-repo.js';
import { defaultCourtEngine, LegalRuleError } from './domains/court-engine/state-machine.js';
import { defaultUmpireService } from './domains/umpire/compiler.js';
import { buildDeveloperCaseInspectionBundle } from './domains/dev-tools/dev-inspector.js';
import {
  adjudicateCourtroomObjection,
  answerProceduralMechanicsQuestion,
  generateRefereeInvestigativeGuidance,
  getGuidedApprenticeshipPromptForState,
} from './domains/referee/referee-service.js';
import {
  evaluateBoundedOpponentObjection,
  generateOpposingClosingSpeech,
  generateOpposingExaminationAction,
  generateOpposingOpeningAddress,
} from './domains/opposition/opposing-counsel.js';
import {
  buildChronologicalCharacterConversationHistory,
  buildJudgeSessionInput,
  buildSinglePersonaInstructions,
  collectAllShownExhibitsForCharacter,
} from './domains/projections/case-projections.js';
import {
  JudgeServiceUnavailableError,
  buildAnthropicJudgePromptMessages,
  renderBlindJudicialVerdict,
} from './domains/judge/anthropic-judge.js';
import {
  buildGptJudgePromptMessages,
  renderBlindGptJudicialVerdict,
} from './domains/judge/gpt-judge.js';
import { createPostVerdictRevealService } from './domains/reveal/post-verdict.js';
import { synthesizeSpokenClip } from './domains/umpire/media-pipeline.js';
import {
  enqueueClerkEnquiryBackgroundJob,
  precheckSomethingElseLead,
  recoverPendingClerkEnquiries,
  submitClerkEnquiryRequest,
} from './domains/referee/clerk-enquiries.js';
import {
  LlmOutputTruncatedError,
  callClaudeNonJudgeText,
  generateCompleteCharacterTextReply,
} from './domains/voice/claude-nonjudge-client.js';
import {
  callGptNonJudgeText,
  generateCompleteGptCharacterTextReply,
} from './domains/voice/gpt-nonjudge-client.js';
import {
  askCharacterViaTextFallback,
  attachLiveVoiceWebSocketServer,
  closeAllActiveVoiceSessions,
} from './domains/voice/live-voice-bridge.js';
import { transcribeCourtroomAudio } from './domains/voice/stt-transcriber.js';
import { verifyClosedCourtRecordBeforeDeliberation } from './domains/projections/case-projections.js';
import {
  getJudicialFormsOfAddress,
  prepareFinalSpokenJudgmentText,
  sanitizeBenchFormsOfAddress,
  sanitizePlayerSubmittedText,
  stripAllStageDirections,
} from '../src/shared/completion-utils.js';
import type { AdvocateRole, ObjectionGround, ProceduralStage } from '../src/shared/rules.js';
import { NEW_ALBION_ASSIZE_RULES } from '../src/shared/rules.js';
import {
  deriveEffectiveTrialState,
  getEligibleTrialWitnessesForSide,
  type CasePublic,
  type VerdictLockedPublic,
} from '../src/shared/types.js';

const revealService = createPostVerdictRevealService(defaultTruthVault);

/**
 * B7: Strips technical provider/model metadata (`thinkingProvider`, `verdict.provider`, `verdict.model`)
 * from HTTP JSON payloads returned to ordinary players while keeping disk records and developer
 * (`req.player.isDeveloperAuthorized`) responses completely intact.
 */
function stripProviderMetadataForPlayerPayload(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripProviderMetadataForPlayerPayload(item));
  }
  const obj = value as Record<string, unknown>;
  const isCaseObject =
    typeof obj.caseId === 'string' && Array.isArray(obj.dossier) && Array.isArray(obj.cast);
  const isJobObject =
    typeof obj.jobId === 'string' &&
    typeof obj.progressPercent === 'number' &&
    typeof obj.stage === 'string';
  const isVerdictObject =
    typeof obj.verdictId === 'string' &&
    typeof obj.verdict === 'string' &&
    typeof obj.fullWrittenJudgment === 'string';

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if ((isCaseObject || isJobObject) && k === 'thinkingProvider') {
      continue;
    }
    if (isVerdictObject && (k === 'provider' || k === 'model')) {
      continue;
    }
    out[k] = stripProviderMetadataForPlayerPayload(v);
  }
  return out;
}

export async function createAppServer(_overrides?: unknown) {
  await loadEncryptedRuntimeKeysOnBoot();
  const startupKeys = inspectStartupProviderKeyStatus();
  if (startupKeys.missingKeys.length > 0 && process.env.TRS_DISABLE_FIRESTORE !== '1') {
    console.warn(startupKeys.summaryMessage);
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '48mb' }));

  // Public health check & public runtime feature flags (no secrets!)
  app.get('/api/health', (_req, res) => {
    const firebaseCfgPath = path.resolve('firebase-applet-config.json');
    let firebaseClientConfig: Record<string, unknown> | null = null;
    if (fs.existsSync(firebaseCfgPath)) {
      try {
        firebaseClientConfig = JSON.parse(fs.readFileSync(firebaseCfgPath, 'utf8'));
      } catch {
        firebaseClientConfig = null;
      }
    }
    res.json({
      ok: true,
      title: 'THE RECORD STANDS',
      jurisdiction: 'High Court of Assize — Metropolitan Circuit of New Albion',
      passcodeRequired: Boolean(SERVER_CONFIG.accessPasscode),
      defaultEngine: resolveVoiceReasoningEngine(),
      providers: getProviderAvailabilitySummary(),
      firebaseClientConfig,
    });
  });

  // Serve generated assets (local disk cache first, then atomic Firestore chunk rehydration across Cloud Run container restarts!)
  const genDir = path.resolve(SERVER_CONFIG.generatedAssetsDir);
  fs.mkdirSync(genDir, { recursive: true });
  app.use(
    '/generated-assets',
    express.static(genDir, {
      maxAge: '1h',
      fallthrough: true,
      setHeaders: (res, servedPath) => {
        res.setHeader('Accept-Ranges', 'bytes');
        if (servedPath.endsWith('.mp3')) {
          res.setHeader('Content-Type', 'audio/mpeg');
        } else if (servedPath.endsWith('.png')) {
          res.setHeader('Content-Type', 'image/png');
        } else if (servedPath.endsWith('.svg')) {
          res.setHeader('Content-Type', 'image/svg+xml');
        }
      },
    })
  );
  app.get('/generated-assets/:filename', async (req, res) => {
    try {
      const rehydrated = await rehydrateGeneratedMediaBlob(req.params.filename, genDir);
      if (!rehydrated) {
        res.status(404).end();
        return;
      }
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', rehydrated.contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(rehydrated.filePath);
    } catch {
      res.status(404).end();
    }
  });
  app.use('/assets', express.static(path.resolve('public/assets'), { maxAge: '1d' }));

  // All subsequent `/api/*` endpoints require authenticated player session
  app.use('/api', authenticateRequest);
  app.use('/api', (req, res, next) => {
    if (!req.path.startsWith('/dev') && !req.player?.isDeveloperAuthorized) {
      const origJson = res.json.bind(res);
      res.json = ((body?: unknown) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          return origJson(stripProviderMetadataForPlayerPayload(body));
        }
        return origJson(body);
      }) as typeof res.json;
    }
    next();
  });

  // Session Bootstrap, Cross-Device Account Summary & Legal Ruleset
  app.get('/api/session', async (req, res) => {
    const playerId = req.player!.playerId;
    const [account, activeJob, history, usage, vaultStatus] = await Promise.all([
      buildPlayerAccountSummary(req.player!),
      defaultUmpireService.getLatestActiveOrReadyJobForPlayer(playerId),
      defaultUmpireService.listPlayerCases(playerId),
      getUsageSummary(),
      getVaultRotationStatus(),
    ]);
    res.json({
      playerId,
      authMode: req.player!.authMode,
      account,
      developerAuthorized: Boolean(req.player!.isDeveloperAuthorized),
      defaultEngine: resolveVoiceReasoningEngine(),
      providers: getProviderAvailabilitySummary(),
      vaultStatus,
      rules: NEW_ALBION_ASSIZE_RULES,
      activeJob,
      history,
      usage,
    });
  });

  // Cross-Device Named Counsel Handle Sign-In / Registration
  app.post('/api/account/signin', async (req, res, next) => {
    try {
      const rateKey = `acct_signin:${req.ip || 'local'}`;
      if (!checkRateLimit(rateKey, 15)) {
        res.status(429).json({
          error: 'ACCOUNT_RATE_LIMITED',
          message: 'Too many Counsel sign-in attempts. Wait one minute before retrying.',
        });
        return;
      }
      const Schema = z.object({
        handle: z.string().min(3).max(32),
        passphrase: z.string().min(4).max(64),
        adoptCurrentBrowserCases: z.boolean().optional(),
      });
      const body = Schema.parse(req.body || {});
      const prevPlayerId = req.player!.playerId;
      const result = await signInOrCreateCounselAccount({
        handle: body.handle,
        passphrase: body.passphrase,
      });

      // If signing in from a standalone anonymous device session (`counsel_<hex>`), optionally bring along its in-progress briefs
      if (body.adoptCurrentBrowserCases !== false && isLegacyDeviceCounselPlayerId(prevPlayerId)) {
        const prevCases = await defaultUmpireService.listPlayerCases(prevPlayerId);
        if (prevCases.length > 0) {
          await linkCaseIdsToPlayerAccount(
            result.accountId,
            prevCases.map((c) => c.caseId)
          );
        }
      }

      const passcodeVerified = Boolean(SERVER_CONFIG.accessPasscode);
      const token = issueSignedSessionToken(
        result.accountId,
        passcodeVerified,
        result.handleDisplay
      );
      res.setHeader(
        'Set-Cookie',
        `court_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.setHeader('X-Court-Session-Issued', token);

      const nextPlayer = {
        ...req.player!,
        playerId: result.accountId,
        accountHandle: result.handleDisplay,
      };
      const [account, activeJob, history] = await Promise.all([
        buildPlayerAccountSummary(nextPlayer),
        defaultUmpireService.getLatestActiveOrReadyJobForPlayer(result.accountId),
        defaultUmpireService.listPlayerCases(result.accountId),
      ]);

      res.json({
        ok: true,
        createdNew: result.createdNew,
        sessionToken: token,
        account,
        activeJob,
        history,
      });
    } catch (err) {
      if ((err as Error & { code?: string })?.code === 'INVALID_COUNSEL_CREDENTIALS') {
        res.status(403).json({
          error: 'INVALID_COUNSEL_CREDENTIALS',
          message: err instanceof Error ? err.message : 'Incorrect Counsel Passphrase.',
        });
        return;
      }
      next(err);
    }
  });

  // Return from Named Counsel Handle back to Primary Chambers Account (or fresh browser session)
  app.post('/api/account/signout', async (req, res, next) => {
    try {
      const passcodeRequired = Boolean(SERVER_CONFIG.accessPasscode);
      const targetPlayerId = passcodeRequired
        ? getPrimaryChambersPlayerId()
        : `counsel_${crypto.randomBytes(12).toString('hex')}`;
      const token = issueSignedSessionToken(targetPlayerId, passcodeRequired);
      res.setHeader(
        'Set-Cookie',
        `court_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.setHeader('X-Court-Session-Issued', token);

      const nextPlayer = {
        ...req.player!,
        playerId: targetPlayerId,
        accountHandle: undefined,
      };
      const [account, activeJob, history] = await Promise.all([
        buildPlayerAccountSummary(nextPlayer),
        defaultUmpireService.getLatestActiveOrReadyJobForPlayer(targetPlayerId),
        defaultUmpireService.listPlayerCases(targetPlayerId),
      ]);

      res.json({
        ok: true,
        sessionToken: token,
        account,
        activeJob,
        history,
      });
    } catch (err) {
      next(err);
    }
  });

  // Cross-Device Case Recovery by Human-Readable Docket Reference ID (e.g. ALB-7K4M-9P2X)
  app.post('/api/cases/recover-by-reference', async (req, res, next) => {
    try {
      const rateKey = `recover_ref:${req.player!.playerId}:${req.ip || 'local'}`;
      if (!checkRateLimit(rateKey, 12)) {
        res.status(429).json({
          error: 'RECOVER_RATE_LIMITED',
          message: 'Too many Docket Reference lookups. Wait one minute before retrying.',
        });
        return;
      }
      const referenceCode = String(req.body?.referenceCode || '');
      const recovered = await defaultUmpireService.recoverCaseByReferenceCode({
        playerId: req.player!.playerId,
        referenceCode,
      });
      res.json({
        ok: true,
        caseReferenceCode: recovered.caseReferenceCode,
        caseData: recovered.caseData,
        history: recovered.history,
        guidedPrompt: getGuidedApprenticeshipPromptForState(recovered.caseData),
      });
    } catch (err) {
      const code = (err as Error & { code?: string })?.code;
      if (code === 'INVALID_DOCKET_REFERENCE') {
        res.status(400).json({ error: code, message: (err as Error).message });
        return;
      }
      if (code === 'DOCKET_REFERENCE_NOT_FOUND') {
        res.status(404).json({ error: code, message: (err as Error).message });
        return;
      }
      next(err);
    }
  });

  // Encrypted Provider Vault & Key Rotation (individual key fields + .env support + optional spend baseline reset)
  app.post('/api/vault/configure', async (req, res, next) => {
    try {
      const Schema = z.object({
        envText: z.string().optional(),
        resetSpendBaseline: z.boolean().optional(),
        verifyKeys: z.boolean().optional(),
        keys: z
          .object({
            OPENAI_API_KEY: z.string().optional(),
            ANTHROPIC_API_KEY: z.string().optional(),
            FISH_API_KEY: z.string().optional(),
            QWEN_API_KEY: z.string().optional(),
            DEVELOPER_ACCESS_CODE: z.string().optional(),
          })
          .optional(),
      });
      const body = Schema.parse(req.body);
      const parsed: ProviderRuntimeOverrides & { DEVELOPER_ACCESS_CODE?: string } = {
        ...(body.keys || {}),
      };

      if (body.envText) {
        for (const rawLine of body.envText.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
          const val = line
            .slice(eq + 1)
            .trim()
            .replace(/^['"]|['"]$/g, '');
          if (!val) continue;
          if (
            key === 'OPENAI_API_KEY' ||
            key === 'ANTHROPIC_API_KEY' ||
            key === 'FISH_API_KEY' ||
            key === 'QWEN_API_KEY' ||
            key === 'DEVELOPER_ACCESS_CODE'
          ) {
            parsed[key] = val;
          } else if (key === 'TRS_FISH_API_KEY') {
            parsed.FISH_API_KEY = val;
          } else if (key === 'TRS_OPENAI_API_KEY') {
            parsed.OPENAI_API_KEY = val;
          } else if (key === 'TRS_ANTHROPIC_API_KEY') {
            parsed.ANTHROPIC_API_KEY = val;
          }
        }
      }

      const saved = await saveEncryptedRuntimeKeys(parsed, {
        resetSpendBaseline: body.resetSpendBaseline ?? false,
      });

      const verificationResults: Record<string, { ok: boolean; detail: string }> = {};
      if (body.verifyKeys) {
        const checks: Array<Promise<void>> = [];
        if (parsed.FISH_API_KEY?.trim()) {
          const fishKey = parsed.FISH_API_KEY.trim();
          checks.push(
            fetch('https://api.fish.audio/wallet/self/api-credit', {
              headers: { Authorization: `Bearer ${fishKey}` },
            })
              .then(async (r) => {
                if (r.ok) {
                  const data = (await r.json().catch(() => ({}))) as { credit?: string | number };
                  verificationResults.FISH_API_KEY = {
                    ok: true,
                    detail:
                      data?.credit !== undefined
                        ? `Verified HTTP 200 ($${Number(data.credit).toFixed(2)} credit)`
                        : 'Verified HTTP 200',
                  };
                  return;
                }
                if (r.status === 403) {
                  const mRes = await fetch('https://api.fish.audio/model?page_size=1', {
                    headers: { Authorization: `Bearer ${fishKey}` },
                  });
                  if (mRes.ok) {
                    verificationResults.FISH_API_KEY = {
                      ok: true,
                      detail: 'Verified HTTP 200 (scoped key · billing:read omitted)',
                    };
                    return;
                  }
                }
                verificationResults.FISH_API_KEY = {
                  ok: false,
                  detail: `HTTP ${r.status} rejected`,
                };
              })
              .catch((e) => {
                verificationResults.FISH_API_KEY = {
                  ok: false,
                  detail: e instanceof Error ? e.message : 'Network error',
                };
              })
          );
        }
        if (parsed.OPENAI_API_KEY?.trim()) {
          checks.push(
            fetch('https://api.openai.com/v1/models', {
              headers: { Authorization: `Bearer ${parsed.OPENAI_API_KEY.trim()}` },
            })
              .then((r) => {
                verificationResults.OPENAI_API_KEY = r.ok
                  ? { ok: true, detail: 'Verified HTTP 200' }
                  : { ok: false, detail: `HTTP ${r.status} rejected` };
              })
              .catch((e) => {
                verificationResults.OPENAI_API_KEY = {
                  ok: false,
                  detail: e instanceof Error ? e.message : 'Network error',
                };
              })
          );
        }
        if (parsed.ANTHROPIC_API_KEY?.trim()) {
          checks.push(
            fetch('https://api.anthropic.com/v1/models', {
              headers: {
                'x-api-key': parsed.ANTHROPIC_API_KEY.trim(),
                'anthropic-version': '2023-06-01',
              },
            })
              .then((r) => {
                verificationResults.ANTHROPIC_API_KEY = r.ok
                  ? { ok: true, detail: 'Verified HTTP 200' }
                  : { ok: false, detail: `HTTP ${r.status} rejected` };
              })
              .catch((e) => {
                verificationResults.ANTHROPIC_API_KEY = {
                  ok: false,
                  detail: e instanceof Error ? e.message : 'Network error',
                };
              })
          );
        }
        await Promise.all(checks);
      }

      const [usage, vaultStatus] = await Promise.all([
        getUsageSummary(),
        getVaultRotationStatus(),
      ]);

      res.json({
        ok: true,
        updatedProviders: saved.updatedProviders,
        verificationResults,
        vaultStatus,
        usage,
        providers: getProviderAvailabilitySummary(),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/vault/reset-usage-baseline', async (_req, res, next) => {
    try {
      const out = await resetUsageSpendBaseline();
      const [usage, vaultStatus] = await Promise.all([
        getUsageSummary(),
        getVaultRotationStatus(),
      ]);
      res.json({ ok: true, baselineStartedAt: out.baselineStartedAt, usage, vaultStatus });
    } catch (err) {
      next(err);
    }
  });

  // ==========================================================================
  // DEVELOPER DEBUG MODE ROUTES (Strictly Sealed From Ordinary Players!)
  // ==========================================================================
  app.post('/api/dev/unlock', async (req, res, next) => {
    try {
      const rateKey = `dev_unlock:${req.player!.playerId}:${req.ip || 'local'}`;
      if (!checkRateLimit(rateKey, 10)) {
        res.status(429).json({
          error: 'DEV_UNLOCK_RATE_LIMITED',
          message: 'Too many Developer unlock attempts. Wait one minute before retrying.',
        });
        return;
      }
      const code = String(req.body?.developerAccessCode || req.body?.developerCode || '');
      if (!verifyDeveloperAccessCode(code)) {
        res.status(403).json({
          error: 'INVALID_DEVELOPER_CODE',
          message: 'Invalid Developer Access Code.',
        });
        return;
      }
      const devToken = issueDeveloperSessionToken(req.player!.playerId);
      res.setHeader(
        'Set-Cookie',
        `court_dev_session=${encodeURIComponent(devToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.json({
        ok: true,
        developerAuthorized: true,
        devSessionToken: devToken,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/dev/lock', (_req, res) => {
    res.setHeader(
      'Set-Cookie',
      'court_dev_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
    );
    res.json({ ok: true, developerAuthorized: false });
  });

  app.get('/api/dev/cases/:caseId/inspect', requireDeveloperSession, async (req, res, next) => {
    try {
      const caseId = String(req.params.caseId || '');
      const c = await defaultCourtEngine.getCase(caseId);
      if (!c) {
        res.status(404).json({ error: 'CASE_NOT_FOUND', message: 'Case not found.' });
        return;
      }
      const bundle = await buildDeveloperCaseInspectionBundle({
        casePublic: c,
        truthVault: defaultTruthVault,
        verifiedDeveloperMode: true,
      });
      res.json({ inspection: bundle });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/dev/usage', requireDeveloperSession, async (req, res, next) => {
    try {
      const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
      const telemetry = await getDetailedUsageTelemetry(caseId);
      res.json({ usageTelemetry: telemetry });
    } catch (err) {
      next(err);
    }
  });

  // Admin-Only Thinking Provider (CLAUDE vs GPT) & Daily Spend Limit Settings (Invisible to ordinary players!)
  app.get('/api/dev/admin-settings', requireDeveloperSession, async (_req, res, next) => {
    try {
      const adminSettings = await getAdminRuntimeSettingsPublic();
      res.json({ adminSettings });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/dev/admin-settings', requireDeveloperSession, async (req, res, next) => {
    try {
      const Schema = z.object({
        defaultThinkingProvider: z.enum(['CLAUDE', 'GPT']).optional(),
        dailySpendLimitUsd: z.number().min(0.1).max(500).optional(),
      });
      const body = Schema.parse(req.body || {});
      const adminSettings = await saveAdminRuntimeSettings(body);
      res.json({ ok: true, adminSettings });
    } catch (err) {
      next(err);
    }
  });

  // Umpire New Game Compilation Routes (Section 3.0)
  app.post('/api/umpire/new-game', async (req, res, next) => {
    try {
      const Schema = z.object({
        requestedRole: z.enum(['PROSECUTION', 'DEFENCE']).optional(),
        difficulty: z.enum(['APPRENTICE', 'BARRISTER', 'KC']).optional(),
        crimeCategory: z
          .enum([
            'SURPRISE_ME',
            'MURDER',
            'POISONING',
            'ARSON',
            'ROBBERY',
            'ART_THEFT_AND_FORGERY',
            'BLACKMAIL',
            'KIDNAPPING',
            'SABOTAGE',
            'SMUGGLING',
            'FRAUD',
            'MARITIME_OR_COUNTRY_HOUSE_DEATH',
            'ECCENTRIC_ASSIZE_DISPUTE',
          ])
          .optional(),
        forceGuidedTutorial: z.boolean().optional(),
        engine: z.enum(['FISH_CLAUDE', 'OPENAI_LIVE']).optional(),
      });
      const body = Schema.parse(req.body || {});
      const status = await defaultUmpireService.startNewGameCompilation({
        playerId: req.player!.playerId,
        requestedRole: body.requestedRole,
        difficulty: body.difficulty,
        crimeCategory: body.crimeCategory,
        forceGuidedTutorial: body.forceGuidedTutorial,
        engine: body.engine || req.header('X-Court-Engine') || null,
      });
      res.status(201).json(status);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/umpire/jobs/:jobId', async (req, res, next) => {
    try {
      const status = await defaultUmpireService.getJobStatus(req.params.jobId);
      if (!status) {
        res.status(404).json({ error: 'JOB_NOT_FOUND', message: 'Compilation job not found.' });
        return;
      }
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/umpire/jobs/:jobId/cancel', async (req, res, next) => {
    try {
      const status = await defaultUmpireService.cancelJob(
        req.params.jobId,
        req.player!.playerId
      );
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/umpire/jobs/:jobId/retry', async (req, res, next) => {
    try {
      const status = await defaultUmpireService.retryFailedJob(
        req.params.jobId,
        req.player!.playerId
      );
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  // Explicit Archived Replay (Visibly badged as Replay, NEVER used by New Game!)
  app.post('/api/cases/:caseId/replay', async (req, res, next) => {
    try {
      const Schema = z.object({
        switchRoleTo: z.enum(['PROSECUTION', 'DEFENCE']).optional(),
      });
      const body = Schema.parse(req.body || {});
      const replayCase = await defaultUmpireService.createExplicitReplayCase({
        sourceCaseId: req.params.caseId,
        playerId: req.player!.playerId,
        switchRoleTo: body.switchRoleTo,
      });
      res.status(201).json(replayCase);
    } catch (err) {
      next(err);
    }
  });

  // Load Public Case Snapshot + Guided Tutorial Prompt
  app.get('/api/cases/:caseId', async (req, res, next) => {
    try {
      if (req.params.caseId.startsWith('qa_fixture_only_')) {
        res.status(403).json({ error: 'QA_FIXTURE_FORBIDDEN', message: 'QA fixtures are test-only.' });
        return;
      }
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) {
        res.status(404).json({ error: 'CASE_NOT_FOUND', message: 'Case not found.' });
        return;
      }
      if ((c.clerkRequests || []).some((r) => r.status === 'PENDING')) {
        void recoverPendingClerkEnquiries({
          caseId: c.caseId,
          courtEngine: defaultCourtEngine,
          truthVault: defaultTruthVault,
        }).catch(() => {});
      }
      const withRef = c.caseReferenceCode
        ? c
        : { ...c, caseReferenceCode: computeCaseReferenceCode(c.caseId) };
      res.json({
        caseData: withRef,
        guidedPrompt: getGuidedApprenticeshipPromptForState(withRef),
      });
    } catch (err) {
      next(err);
    }
  });

  // Dossier & Notebook Actions
  app.post('/api/cases/:caseId/dossier/:evidenceId/read', async (req, res, next) => {
    try {
      const hiddenVault = await defaultTruthVault.getHiddenEvidenceVault(req.params.caseId);
      const updated = await defaultCourtEngine.markEvidenceRead(
        req.params.caseId,
        req.params.evidenceId,
        hiddenVault
      );
      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/cases/:caseId/dossier/:evidenceId/bookmark', async (req, res, next) => {
    try {
      const updated = await defaultCourtEngine.toggleBookmark(
        req.params.caseId,
        req.params.evidenceId
      );
      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/cases/:caseId/notebook', async (req, res, next) => {
    try {
      const updated = await defaultCourtEngine.updateNotebook(req.params.caseId, req.body || {});
      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Opt-out / toggle Guided Tutorial assistance on Case 1
  app.post('/api/cases/:caseId/tutorial-preference', async (req, res, next) => {
    try {
      const optOut = Boolean(req.body?.optOut);
      const updated = await defaultCourtEngine.casesRepo.transact(req.params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
        curr.hints.tutorialOptedOut = optOut;
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Referee Investigative Consultations (Guided Case 1 or Exactly 3 on Case 2+)
  app.post('/api/cases/:caseId/consult', async (req, res, next) => {
    try {
      const Schema = z.object({
        mode: z.enum(['START_NEW_TOPIC', 'CLARIFY_ACTIVE_TOPIC', 'GUIDED_TUTORIAL']),
        confirmedSpend: z.boolean().default(false),
        question: z.string().min(3).max(1200),
      });
      const body = Schema.parse(req.body);
      const reqEngine = req.header('X-Court-Engine') || null;
      const out = await defaultCourtEngine.executeInvestigativeConsultation({
        caseId: req.params.caseId,
        mode: body.mode,
        confirmedSpend: body.confirmedSpend,
        playerQuestion: body.question,
        generateRefereeReply: (snapshot) =>
          generateRefereeInvestigativeGuidance({
            casePublic: snapshot,
            playerQuestion: body.question,
            engine: reqEngine,
          }),
      });
      res.json({
        replyText: out.replyText,
        remainingConsultations: out.remainingConsultations,
        caseData: out.caseState,
        guidedPrompt: getGuidedApprenticeshipPromptForState(out.caseState),
      });
    } catch (err) {
      next(err);
    }
  });

  // Unlimited Free Procedural Rules Help
  app.post('/api/cases/:caseId/procedural-help', async (req, res, next) => {
    try {
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) {
        res.status(404).json({ error: 'CASE_NOT_FOUND', message: 'Case not found.' });
        return;
      }
      const replyText = answerProceduralMechanicsQuestion(String(req.body?.question || ''), c);
      res.json({ replyText });
    } catch (err) {
      next(err);
    }
  });

  // Section B (B13): Free "Something else" typo/mishearing pre-check (NEVER spends a request or leaks unmentioned items)
  app.post('/api/cases/:caseId/clerk-request/precheck', async (req, res, next) => {
    try {
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) {
        res.status(404).json({ error: 'CASE_NOT_FOUND', message: 'Case not found.' });
        return;
      }
      const rawQuery = String(req.body?.query || '');
      const result = precheckSomethingElseLead({ casePublic: c, rawQuery });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Section B (B11-B23): 3-Step Clerk Enquiry Request (MATERIAL / INCIDENTAL / UNAVAILABLE)
  app.post('/api/cases/:caseId/clerk-request', async (req, res, next) => {
    try {
      const Schema = z.object({
        leadId: z.string().optional(),
        somethingElseQuery: z.string().max(300).optional(),
        playerReason: z.string().max(1200).default(''),
        async: z.boolean().optional(),
      });
      const body = Schema.parse(req.body);
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) {
        res.status(404).json({ error: 'CASE_NOT_FOUND', message: 'Case not found.' });
        return;
      }
      if (body.async) {
        const enqueued = await enqueueClerkEnquiryBackgroundJob({
          caseId: c.caseId,
          actorSide: c.playerRole,
          leadId: body.leadId,
          somethingElseQuery: body.somethingElseQuery,
          playerReason: body.playerReason,
          courtEngine: defaultCourtEngine,
          truthVault: defaultTruthVault,
        });
        void enqueued.completionPromise.catch(() => {});
        res.status(202).json({
          caseData: enqueued.caseData,
          requestRecord: enqueued.requestRecord,
          pending: enqueued.requestRecord.status === 'PENDING',
          refunded: false,
          guidedPrompt: getGuidedApprenticeshipPromptForState(enqueued.caseData),
        });
        return;
      }
      const out = await submitClerkEnquiryRequest({
        caseId: c.caseId,
        actorSide: c.playerRole,
        leadId: body.leadId,
        somethingElseQuery: body.somethingElseQuery,
        playerReason: body.playerReason,
        courtEngine: defaultCourtEngine,
        truthVault: defaultTruthVault,
      });
      res.json({
        ...out,
        guidedPrompt: getGuidedApprenticeshipPromptForState(out.caseData),
      });
    } catch (err) {
      next(err);
    }
  });

  // Section B (B28): Point of Order — active at ANY time in court, including during opening & closing speeches
  app.post('/api/cases/:caseId/point-of-order', async (req, res, next) => {
    try {
      const Schema = z.object({
        submission: z.string().min(4).max(1200),
      });
      const body = Schema.parse(req.body);
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) {
        res.status(404).json({ error: 'CASE_NOT_FOUND', message: 'Case not found.' });
        return;
      }
      if (
        c.currentStage === 'BRIEFING' ||
        c.currentStage === 'PREPARATION' ||
        c.currentStage === 'POST_TRIAL_REVEAL'
      ) {
        res.status(400).json({
          error: 'COURT_NOT_IN_SESSION',
          message: 'A Point of Order may be raised once the Court of Assize is in session.',
        });
        return;
      }

      const judgeMember = c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
      const judgeName = judgeMember?.fullName || 'The Presiding Judge';
      const counselLabel = c.playerRole === 'PROSECUTION' ? 'Crown Counsel' : 'Defence Counsel';
      const recentTurns = c.courtTranscript
        .filter((u) => !u.struckFromRecord)
        .slice(-6)
        .map((u) => `[#${u.sequenceNumber} ${u.speakerName}]: ${u.text.slice(0, 260)}`)
        .join('\n');

      const systemPrompt = [
        `You are ${judgeName}, Presiding Judge of the High Court of Assize of New Albion (bench trial, no jury).`,
        'Counsel has raised a Point of Order in open court. Deliver a concise, authoritative judicial ruling (2 to 4 sentences) grounded ONLY in courtroom procedure and the public record before you.',
        'Do NOT assume facts not in evidence and NEVER invent unseen truth.',
      ].join('\n');

      const userPrompt = [
        `Case: ${c.caseTitle} · Stage: ${c.currentStage}`,
        `Recent Public Courtroom Record:\n${recentTurns || '(No prior turns yet)'}`,
        `Point of Order raised by ${counselLabel}:\n"${body.submission.trim()}"`,
        'Give your short reasoned ruling now (begin with "Point of Order noted." or "Ruling on Point of Order:").',
      ].join('\n\n');

      const provider = resolveCaseThinkingProvider(c);
      let rulingText = '';
      try {
        if (provider === 'GPT') {
          rulingText = (
            await callGptNonJudgeText({
              caseId: c.caseId,
              operation: 'point_of_order_ruling',
              systemPrompt,
              userPrompt,
              maxTokens: 260,
              tier: 'FAST',
            })
          ).trim();
        } else {
          rulingText = (
            await callClaudeNonJudgeText({
              caseId: c.caseId,
              operation: 'point_of_order_ruling',
              systemPrompt,
              userPrompt,
              maxTokens: 260,
            })
          ).trim();
        }
      } catch (err) {
        res.status(503).json({
          error: 'JUDGE_RULING_UNAVAILABLE',
          message:
            'The Presiding Judge could not deliver a ruling right now. Nothing has been recorded on the court record — please try again.',
          detail: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      const cleanRuling = sanitizeBenchFormsOfAddress(
        stripAllStageDirections(rulingText),
        judgeName
      );
      if (!cleanRuling) {
        res.status(503).json({
          error: 'JUDGE_RULING_UNAVAILABLE',
          message:
            'The Presiding Judge returned an empty ruling. Nothing has been recorded on the court record — please try again.',
        });
        return;
      }

      // Record both Counsel's Point of Order and the Judge's reasoned ruling on the court record
      // using dedicated `isPointOfOrder: true` flag so speech lookups never confuse them with openings/closings.
      const raised = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: 'player_counsel',
        speakerName: counselLabel,
        speakerRole: 'PLAYER_COUNSEL',
        text: `[POINT OF ORDER] ${body.submission.trim()}`,
        referencedEvidenceIds: [],
        isAdvocacyOnly: true,
        isPointOfOrder: true,
      });
      const ruled = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: judgeMember?.characterId || 'judge',
        speakerName: judgeName,
        speakerRole: 'PRESIDING_JUDGE',
        text: `[RULING ON POINT OF ORDER] ${cleanRuling}`,
        referencedEvidenceIds: [],
        isAdvocacyOnly: true,
        isPointOfOrder: true,
      });

      const updatedCase = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
        if (!curr) throw new Error('Case missing');
        const seqBase = curr.courtEvents.length;
        const now = new Date().toISOString();
        const next: CasePublic = {
          ...curr,
          courtEvents: [
            ...curr.courtEvents,
            {
              eventId: `ev_poo_${Date.now()}_1`,
              sequenceNumber: seqBase + 1,
              timestamp: now,
              stage: curr.currentStage,
              eventType: 'POINT_OF_ORDER_RAISED',
              actorName: counselLabel,
              summary: body.submission.trim().slice(0, 220),
            },
            {
              eventId: `ev_poo_${Date.now()}_2`,
              sequenceNumber: seqBase + 2,
              timestamp: now,
              stage: curr.currentStage,
              eventType: 'POINT_OF_ORDER_RULED',
              actorName: judgeName,
              summary: cleanRuling.slice(0, 260),
            },
          ],
          updatedAt: now,
        };
        return { next, result: next };
      });

      res.json({
        rulingText: cleanRuling,
        raisedUtteranceId: raised.utterance.utteranceId,
        ruledUtteranceId: ruled.utterance.utteranceId,
        caseData: updatedCase,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updatedCase),
      });
    } catch (err) {
      next(err);
    }
  });

  function getCastFishVoiceRef(c: CasePublic, characterId?: string, roleFallback?: string): string | undefined {
    const member =
      (characterId ? c.cast.find((m) => m.characterId === characterId) : undefined) ||
      (roleFallback ? c.cast.find((m) => m.courtRole === roleFallback) : undefined);
    if (!member) return undefined;
    return resolveFishLive3VoiceForCharacter(member, c.cast, c.caseId).referenceId;
  }

  async function trySynthesizeMissingOpponentClosingAudio(
    c: CasePublic
  ): Promise<{ caseData: CasePublic; audioWarning?: string }> {
    if (!c.closingDeliveredByOpponent || c.opponentClosingAudioUrl) {
      return { caseData: c };
    }
    const oppTurn = [...c.courtTranscript]
      .reverse()
      .find(
        (u) =>
          u.stage === 'TRIAL_CLOSING' &&
          u.speakerRole === 'OPPOSING_COUNSEL' &&
          u.isAdvocacyOnly &&
          !u.isPointOfOrder &&
          !u.struckFromRecord
      );
    if (!oppTurn?.text?.trim()) {
      return { caseData: c };
    }
    const hasAudioProvider = Boolean(
      getProviderKey('FISH_API_KEY') || getProviderKey('OPENAI_API_KEY')
    );
    try {
      const oppVoice = await synthesizeSpokenClip({
        caseId: c.caseId,
        text: oppTurn.text,
        voiceRole: 'OPPOSING_COUNSEL',
        fishVoiceReferenceId: getCastFishVoiceRef(c, oppTurn.speakerId, 'OPPOSING_COUNSEL'),
        requireCompleteAudio: hasAudioProvider,
      });
      if (!oppVoice.publicUrl) {
        return {
          caseData: c,
          audioWarning:
            'Opposing counsel voice audio is temporarily unavailable; full written closing is saved and audio can be retried.',
        };
      }
      const updated = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
        if (!curr) throw new Error('Case missing');
        curr.opponentClosingAudioUrl = oppVoice.publicUrl;
        const u = curr.courtTranscript.find((item) => item.utteranceId === oppTurn.utteranceId);
        if (u) u.spokenAudioUrl = oppVoice.publicUrl;
        return { next: curr, result: curr };
      });
      return { caseData: updated };
    } catch (audioErr) {
      console.warn(
        `[AudioRetryable] Opponent closing TTS failed after written speech was saved (${c.caseId}):`,
        audioErr instanceof Error ? audioErr.message : audioErr
      );
      return {
        caseData: c,
        audioWarning:
          'Opposing counsel voice audio could not be generated right now; full written speech is saved and you can retry audio.',
      };
    }
  }

  async function trySynthesizeMissingVerdictAudio(
    c: CasePublic,
    v: VerdictLockedPublic
  ): Promise<{
    caseState: CasePublic;
    lockedVerdict: VerdictLockedPublic;
    audioWarning?: string;
  }> {
    if (v.spokenAudioUrl) {
      return { caseState: c, lockedVerdict: v };
    }
    const hasAudioProvider = Boolean(
      getProviderKey('FISH_API_KEY') || getProviderKey('OPENAI_API_KEY')
    );
    try {
      const finalSpokenJudgmentText = prepareFinalSpokenJudgmentText(
        v.fullWrittenJudgment,
        v.verdict
      );
      const spoken = await synthesizeSpokenClip({
        caseId: c.caseId,
        text: finalSpokenJudgmentText,
        voiceRole: 'PRESIDING_JUDGE',
        fishVoiceReferenceId: getCastFishVoiceRef(c, undefined, 'PRESIDING_JUDGE'),
        requireCompleteAudio: hasAudioProvider,
      });
      if (!spoken.publicUrl) {
        return {
          caseState: c,
          lockedVerdict: v,
          audioWarning:
            'Spoken judgment narration is temporarily unavailable; the written verdict is locked and audio can be retried.',
        };
      }
      const attached = await defaultCourtEngine.attachVerdictSpokenAudio(
        c.caseId,
        spoken.publicUrl
      );
      return {
        caseState: attached.caseState,
        lockedVerdict: attached.lockedVerdict,
      };
    } catch (audioErr) {
      console.warn(
        `[AudioRetryable] Verdict TTS failed AFTER written verdict was locked (${c.caseId}):`,
        audioErr instanceof Error ? audioErr.message : audioErr
      );
      return {
        caseState: c,
        lockedVerdict: v,
        audioWarning:
          'Spoken judgment audio failed while the voice service was unavailable. Your written verdict is safely locked — tap "Try the audio again" to generate narration without re-running the Judge.',
      };
    }
  }

  async function ensureOpponentCrownClosingIfEnteringAsDefence(
    c: CasePublic,
    reqEngine: string | null,
    skipTts = false
  ): Promise<CasePublic> {
    let updated = c;
    if (
      updated.currentStage === 'TRIAL_CLOSING' &&
      updated.opposingRole === 'PROSECUTION' &&
      !updated.closingDeliveredByOpponent
    ) {
      const oppBrief = await defaultTruthVault.getOpposingBrief(updated.caseId);
      if (oppBrief) {
        const oppClosing = await generateOpposingClosingSpeech(updated, oppBrief, reqEngine);
        const oTurn = await defaultCourtEngine.appendCourtUtterance({
          caseId: updated.caseId,
          speakerId: oppBrief.characterId,
          speakerName: oppBrief.fullName,
          speakerRole: 'OPPOSING_COUNSEL',
          text: oppClosing,
          isAdvocacyOnly: true,
        });
        updated = oTurn.caseState;
      }
    }
    if (
      updated.currentStage === 'TRIAL_CLOSING' &&
      updated.opposingRole === 'PROSECUTION' &&
      updated.closingDeliveredByOpponent &&
      !updated.opponentClosingAudioUrl &&
      !skipTts
    ) {
      const audioRes = await trySynthesizeMissingOpponentClosingAudio(updated);
      updated = audioRes.caseData;
    }
    return updated;
  }

  async function generateWitnessCourtAnswerToOpponent(params: {
    casePublic: CasePublic;
    witnessId: string;
    questioningSide: AdvocateRole;
    examinationMode: 'DIRECT' | 'CROSS' | 'RE_EXAMINATION';
    counselName: string;
    spokenQuestion: string;
    putExhibitId?: string;
    engine: string | null;
    alreadyAppendedOpponentQuestion?: boolean;
  }): Promise<string> {
    const { casePublic, witnessId } = params;
    const caseProvider = resolveCaseThinkingProvider(casePublic);
    const witness = casePublic.cast.find((m) => m.characterId === witnessId);
    let pk = await defaultTruthVault.getSinglePersonaKnowledge(casePublic.caseId, witnessId);
    if (!witness || !pk) {
      throw new CaseProviderUnavailableError(
        caseProvider,
        'Witness knowledge record unavailable for examination turn.'
      );
    }

    let putExhibitTitle = '';
    if (params.putExhibitId) {
      const ex = casePublic.dossier.find(
        (d) => d.evidenceId.toUpperCase() === params.putExhibitId!.toUpperCase()
      );
      if (ex) {
        putExhibitTitle = ex.title;
        pk = await defaultTruthVault.updatePersonaDynamicState(
          casePublic.caseId,
          witnessId,
          (st) => ({
            ...st,
            confrontedWithEvidenceIds: Array.from(
              new Set([...st.confrontedWithEvidenceIds, ex.evidenceId])
            ),
          })
        );
      }
    }

    // Build chronological history BEFORE any already-appended opponent question
    const trimmedCaseForHistory: CasePublic = params.alreadyAppendedOpponentQuestion
      ? {
          ...casePublic,
          courtTranscript: casePublic.courtTranscript.slice(0, -1),
        }
      : casePublic;
    const history = buildChronologicalCharacterConversationHistory(
      trimmedCaseForHistory,
      witnessId
    );
    const shownExhibits = collectAllShownExhibitsForCharacter(casePublic, witnessId, pk);
    const priorUtterances = [
      ...casePublic.interviews
        .filter((i) => i.characterId === witnessId)
        .flatMap((i) => i.utterances),
      ...trimmedCaseForHistory.courtTranscript.filter(
        (u) =>
          u.speakerId === witnessId ||
          u.speakerRole === 'PLAYER_COUNSEL' ||
          u.speakerRole === 'OPPOSING_COUNSEL'
      ),
    ];

    const { liveFrontendInstructions } = buildSinglePersonaInstructions({
      casePublic,
      profile: witness,
      knowledge: pk,
      contextMode: 'COURT_EXAMINATION',
      examinationType: params.examinationMode,
      questioningSide: params.questioningSide,
      shownExhibits,
      ownPriorRecordedUtterances: priorUtterances,
      outputModality: 'LIVE_VOICE',
    });

    const userPrompt = params.putExhibitId
      ? `[${params.counselName} in Open Court places Exhibit ${params.putExhibitId}${putExhibitTitle ? ` ("${putExhibitTitle}")` : ''} before you] ${params.spokenQuestion}`
      : `[${params.counselName} in Open Court] ${params.spokenQuestion}`;

    const reply =
      caseProvider === 'GPT'
        ? await generateCompleteGptCharacterTextReply({
            caseId: casePublic.caseId,
            characterId: witnessId,
            systemPrompt: liveFrontendInstructions,
            history,
            currentUserQuestion: userPrompt,
            maxTokens: 1250,
            operation: 'witness_court_answer_to_opponent',
          })
        : await generateCompleteCharacterTextReply({
            caseId: casePublic.caseId,
            systemPrompt: liveFrontendInstructions,
            history,
            currentUserQuestion: userPrompt,
            maxTokens: 1250,
          });
    const cleaned = stripAllStageDirections(reply || '').trim();
    if (!cleaned) {
      throw new CaseProviderUnavailableError(
        caseProvider,
        'Witness returned an empty response.'
      );
    }
    return cleaned;
  }

  async function runOpponentCourtroomStep(params: {
    caseId: string;
    reqEngine: string | null;
    skipTts?: boolean;
    advancePastOpening?: boolean;
  }): Promise<{
    caseData: CasePublic;
    stepType:
      | 'CROWN_OPENING_PRESENTED'
      | 'WITNESS_CALLED_AND_QUESTIONED'
      | 'EXAMINATION_QUESTION_AND_ANSWER'
      | 'EXAMINATION_PHASE_CONCLUDED'
      | 'OPPONENT_CASE_RESTED';
    audioClips: Array<{ speakerName: string; role: string; url: string }>;
    opponentQuestionUtteranceId?: string;
    witnessAnswerUtteranceId?: string;
    tenderedEvidenceId?: string;
  }> {
    let c = await defaultCourtEngine.getCase(params.caseId);
    if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
    const oppBrief = await defaultTruthVault.getOpposingBrief(c.caseId);
    if (!oppBrief) throw new Error('Opposing counsel brief missing.');

    const judgeProfile = c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
    const judgeName = judgeProfile?.fullName || '';
    const judgeHonorific = getJudicialFormsOfAddress(judgeName).directHonorific;

    const synthesizeOpponentLineIfEnabled = async (
      spokenLine: string,
      cacheKey?: string
    ): Promise<string | undefined> => {
      if (params.skipTts || !spokenLine.trim()) return undefined;
      const clip = await synthesizeSpokenClip({
        caseId: c!.caseId,
        text: spokenLine,
        voiceRole: 'OPPOSING_COUNSEL',
        fishVoiceReferenceId: getCastFishVoiceRef(c!, oppBrief.characterId, 'OPPOSING_COUNSEL'),
        ...(cacheKey ? { cacheKey } : {}),
      });
      return clip.publicUrl || undefined;
    };

    let effStatus = deriveEffectiveTrialState(c);
    const audioClips: Array<{ speakerName: string; role: string; url: string }> = [];

    // 1. Crown Opening presentation
    if (effStatus.subPhase === 'OPPONENT_OPENING_DUE') {
      let existingCrownOpening = c.courtTranscript.find(
        (u) => u.speakerRole === 'OPPOSING_COUNSEL' && u.isAdvocacyOnly
      );
      if (!existingCrownOpening) {
        const speech = await generateOpposingOpeningAddress(c, oppBrief, params.reqEngine);
        const r = await defaultCourtEngine.appendCourtUtterance({
          caseId: c.caseId,
          speakerId: oppBrief.characterId,
          speakerName: oppBrief.fullName,
          speakerRole: 'OPPOSING_COUNSEL',
          text: speech,
          isAdvocacyOnly: true,
        });
        c = r.caseState;
        existingCrownOpening = r.utterance;
      } else {
        // Ensure any pre-compiled opening Hook is scrubbed of jury greetings (#10)
        const scrubbed = sanitizeBenchFormsOfAddress(existingCrownOpening.text, judgeName);
        if (scrubbed !== existingCrownOpening.text) {
          c = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
            if (!curr) throw new Error('Case missing');
            const target = curr.courtTranscript.find(
              (u) => u.utteranceId === existingCrownOpening!.utteranceId
            );
            if (target) target.text = scrubbed;
            return { next: curr, result: curr };
          });
          existingCrownOpening = c.courtTranscript.find(
            (u) => u.utteranceId === existingCrownOpening!.utteranceId
          );
        }
      }

      if (!params.advancePastOpening) {
        let openingAudioUrl = c.opponentOpeningAudioUrl;
        if (!openingAudioUrl && !params.skipTts && existingCrownOpening) {
          openingAudioUrl = await synthesizeOpponentLineIfEnabled(
            existingCrownOpening.text,
            `opp-opening:${c.caseId}:${existingCrownOpening.utteranceId}`
          );
        }
        if (openingAudioUrl) {
          audioClips.push({
            speakerName: oppBrief.fullName,
            role: 'OPPOSING_COUNSEL',
            url: openingAudioUrl,
          });
        }
        if (openingAudioUrl && (!c.opponentOpeningAudioUrl || !existingCrownOpening?.spokenAudioUrl)) {
          c = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
            if (!curr) throw new Error('Case missing');
            curr.opponentOpeningAudioUrl = openingAudioUrl;
            const target = curr.courtTranscript.find(
              (u) => u.utteranceId === existingCrownOpening?.utteranceId
            );
            if (target) target.spokenAudioUrl = openingAudioUrl;
            return { next: curr, result: curr };
          });
        }
        return {
          caseData: c,
          stepType: 'CROWN_OPENING_PRESENTED',
          audioClips,
          opponentQuestionUtteranceId: existingCrownOpening?.utteranceId,
        };
      }

      // Fix #4: When `advancePastOpening === true` ("Call First Crown Witness"), NEVER re-queue
      // `openingAudioUrl` into `audioClips`! Acknowledge opening and fall straight through to Witness #1.
      c = await defaultCourtEngine.acknowledgeCrownOpeningInCourt(c.caseId, {
        audioUrl: c.opponentOpeningAudioUrl,
      });
      effStatus = deriveEffectiveTrialState(c);
    }

    if (effStatus.turnOwner !== 'OPPOSING_COUNSEL') {
      throw new LegalRuleError(
        'NOT_OPPONENT_TURN',
        `It is currently ${effStatus.turnOwner === 'PLAYER' ? 'your' : 'the Bench’s'} turn (${effStatus.examinationLabel}).`,
        409
      );
    }

    // 2. If no active witness is in the Box during AI Opponent's Case-in-Chief, call next AI witness (or rest!)
    let justCalledWitness = false;
    if (effStatus.subPhase === 'AWAITING_WITNESS_CALL') {
      const nextEligible = getEligibleTrialWitnessesForSide(c, c.opposingRole, {
        forAiOpponentAutoSelection: true,
      });
      if (nextEligible.length === 0) {
        const restLine = `${judgeHonorific}, that is the case for the ${c.opposingRole === 'PROSECUTION' ? 'Crown' : 'Defence'}.`;
        const restAudioUrl = await synthesizeOpponentLineIfEnabled(
          restLine,
          `opp-rest:${c.caseId}:${c.opposingRole}`
        );
        if (restAudioUrl) {
          audioClips.push({
            speakerName: oppBrief.fullName,
            role: 'OPPOSING_COUNSEL',
            url: restAudioUrl,
          });
        }
        c = await defaultCourtEngine.restCaseInChief({
          caseId: c.caseId,
          side: c.opposingRole,
          confirmed: true,
          spokenRestAnnouncement: restLine,
          spokenAudioUrl: restAudioUrl,
          autoAdvanceStage: false,
        });
        return {
          caseData: c,
          stepType: 'OPPONENT_CASE_RESTED',
          audioClips,
        };
      }
      c = await defaultCourtEngine.callWitnessToStand(
        c.caseId,
        nextEligible[0]!.characterId,
        c.opposingRole
      );
      justCalledWitness = true;
      effStatus = deriveEffectiveTrialState(c);
    }

    if (!c.activeWitnessId) {
      throw new LegalRuleError('NO_ACTIVE_WITNESS', 'No active witness is in the Witness Box.');
    }

    const witness = c.cast.find((w) => w.characterId === c!.activeWitnessId)!;
    const mode = c.activeExaminationMode || 'DIRECT';
    const questionIndexInPhase =
      mode === 'DIRECT'
        ? effStatus.state.directQuestionsAskedForActiveWitness
        : mode === 'CROSS'
          ? effStatus.state.crossQuestionsAskedForActiveWitness
          : effStatus.state.reExamQuestionsAskedForActiveWitness;
    const rawAttemptsInPhase =
      mode === 'DIRECT'
        ? effStatus.state.rawDirectAttemptsForActiveWitness ?? questionIndexInPhase
        : mode === 'CROSS'
          ? effStatus.state.rawCrossAttemptsForActiveWitness ?? questionIndexInPhase
          : effStatus.state.rawReExamAttemptsForActiveWitness ?? questionIndexInPhase;

    const oppAction = await generateOpposingExaminationAction({
      casePublic: c,
      brief: oppBrief,
      activeWitnessName: witness.fullName,
      activeWitnessRole: witness.titleOrOccupation,
      mode,
      questionIndexInPhase,
      rawAttemptsInPhase,
      engine: params.reqEngine,
    });

    // Fix #7 & #43: Speak AND show "No further questions, My Lord" on handover!
    if (oppAction.concludePhase) {
      const wrapAudioUrl = await synthesizeOpponentLineIfEnabled(oppAction.spokenQuestion);
      if (wrapAudioUrl) {
        audioClips.push({
          speakerName: oppBrief.fullName,
          role: 'OPPOSING_COUNSEL',
          url: wrapAudioUrl,
        });
      }
      const wrapTurn = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: oppBrief.characterId,
        speakerName: oppBrief.fullName,
        speakerRole: 'OPPOSING_COUNSEL',
        text: oppAction.spokenQuestion,
        spokenAudioUrl: wrapAudioUrl,
        isAdvocacyOnly: true,
        isProceduralWrapUp: true,
      });
      c = wrapTurn.caseState;
      c = await defaultCourtEngine.concludeActiveExaminationPhase({
        caseId: c.caseId,
        actingSide: c.opposingRole,
        confirmed: true,
        wrapUpAnnouncementText: oppAction.spokenQuestion,
        wrapUpSpeakerName: oppBrief.fullName,
        wrapUpAudioUrl: wrapAudioUrl,
      });

      const afterRelease = deriveEffectiveTrialState(c);
      if (
        afterRelease.subPhase === 'AWAITING_WITNESS_CALL' &&
        afterRelease.turnOwner === 'OPPOSING_COUNSEL'
      ) {
        const remaining = getEligibleTrialWitnessesForSide(c, c.opposingRole, {
          forAiOpponentAutoSelection: true,
        });
        if (remaining.length === 0) {
          const restLine = `${judgeHonorific}, that is the case for the ${c.opposingRole === 'PROSECUTION' ? 'Crown' : 'Defence'}.`;
          const restAudioUrl = await synthesizeOpponentLineIfEnabled(
            restLine,
            `opp-rest:${c.caseId}:${c.opposingRole}`
          );
          if (restAudioUrl) {
            audioClips.push({
              speakerName: oppBrief.fullName,
              role: 'OPPOSING_COUNSEL',
              url: restAudioUrl,
            });
          }
          c = await defaultCourtEngine.restCaseInChief({
            caseId: c.caseId,
            side: c.opposingRole,
            confirmed: true,
            spokenRestAnnouncement: restLine,
            spokenAudioUrl: restAudioUrl,
            autoAdvanceStage: false,
          });
          return {
            caseData: c,
            stepType: 'OPPONENT_CASE_RESTED',
            audioClips,
          };
        }
      }

      return {
        caseData: c,
        stepType: 'EXAMINATION_PHASE_CONCLUDED',
        audioClips,
        opponentQuestionUtteranceId: wrapTurn.utterance.utteranceId,
      };
    }

    // Put exhibit to witness if specified or tendered (#11)
    const refIds: string[] = [];
    const exhibitShownNow = oppAction.putExhibitIdToWitness || oppAction.tenderEvidenceId;
    if (exhibitShownNow) {
      refIds.push(exhibitShownNow);
      await defaultTruthVault.updatePersonaDynamicState(c.caseId, witness.characterId, (st) => ({
        ...st,
        confrontedWithEvidenceIds: Array.from(
          new Set([...st.confrontedWithEvidenceIds, exhibitShownNow])
        ),
      }));
      c = await defaultCourtEngine.recordExhibitShownToWitnessInCourt({
        caseId: c.caseId,
        actorSide: c.opposingRole,
        witnessId: witness.characterId,
        evidenceId: exhibitShownNow,
      });
    }

    const witnessAnswerText = await generateWitnessCourtAnswerToOpponent({
      casePublic: c,
      witnessId: witness.characterId,
      questioningSide: c.opposingRole,
      examinationMode: mode,
      counselName: oppBrief.fullName,
      spokenQuestion: oppAction.spokenQuestion,
      putExhibitId: refIds[0],
      engine: params.reqEngine,
      alreadyAppendedOpponentQuestion: false,
    });

    const qTurn = await defaultCourtEngine.appendCourtUtterance({
      caseId: c.caseId,
      speakerId: oppBrief.characterId,
      speakerName: oppBrief.fullName,
      speakerRole: 'OPPOSING_COUNSEL',
      text: oppAction.spokenQuestion,
      referencedEvidenceIds: refIds,
      isAdvocacyOnly: false,
    });
    c = qTurn.caseState;

    const aTurn = await defaultCourtEngine.appendCourtUtterance({
      caseId: c.caseId,
      speakerId: witness.characterId,
      speakerName: witness.fullName,
      speakerRole: witness.courtRole,
      text: witnessAnswerText,
      referencedEvidenceIds: refIds,
      isAdvocacyOnly: false,
    });
    c = aTurn.caseState;

    let tenderedEvidenceId: string | undefined;
    if (oppAction.tenderEvidenceId && oppAction.tenderFoundation) {
      const targetDoc = c.dossier.find((d) => d.evidenceId === oppAction.tenderEvidenceId);
      if (targetDoc && targetDoc.exhibitStatus !== 'ADMITTED') {
        const tRes = await defaultCourtEngine.tenderExhibitToCourt({
          caseId: c.caseId,
          evidenceId: oppAction.tenderEvidenceId,
          tenderingSide: c.opposingRole,
          foundationArgument: oppAction.tenderFoundation,
          ruling: 'ADMITTED',
          rulingReason: `Admitted into the Court Record; provenance and relevance of "${targetDoc.title}" established under Assize Code § 2 & § 3.`,
        });
        c = tRes.caseState;
        tenderedEvidenceId = oppAction.tenderEvidenceId;
      }
    }

    if (!params.skipTts) {
      const [qClip, aClip] = await Promise.all([
        synthesizeSpokenClip({
          caseId: c.caseId,
          text: oppAction.spokenQuestion,
          voiceRole: 'OPPOSING_COUNSEL',
          fishVoiceReferenceId: getCastFishVoiceRef(c, oppBrief.characterId, 'OPPOSING_COUNSEL'),
        }),
        synthesizeSpokenClip({
          caseId: c.caseId,
          text: witnessAnswerText,
          voiceRole: 'WITNESS',
          fishVoiceReferenceId: getCastFishVoiceRef(c, witness.characterId),
        }),
      ]);
      if (qClip.publicUrl) {
        audioClips.push({
          speakerName: oppBrief.fullName,
          role: 'OPPOSING_COUNSEL',
          url: qClip.publicUrl,
        });
      }
      if (aClip.publicUrl) {
        audioClips.push({
          speakerName: witness.fullName,
          role: witness.courtRole,
          url: aClip.publicUrl,
        });
      }
      if (audioClips.length > 0) {
        c = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
          if (!curr) throw new Error('Case missing');
          const qUtt = curr.courtTranscript.find(
            (u) => u.utteranceId === qTurn.utterance.utteranceId
          );
          if (qUtt && qClip.publicUrl) qUtt.spokenAudioUrl = qClip.publicUrl;
          const aUtt = curr.courtTranscript.find(
            (u) => u.utteranceId === aTurn.utterance.utteranceId
          );
          if (aUtt && aClip.publicUrl) aUtt.spokenAudioUrl = aClip.publicUrl;

          const eff = deriveEffectiveTrialState(curr).state;
          curr.trialState = {
            ...eff,
            latestStepAudioUrl: audioClips[audioClips.length - 1]!.url,
            latestStepAudioLabel: `${oppBrief.fullName} & ${witness.fullName}`,
            latestStepUtteranceIds: [qTurn.utterance.utteranceId, aTurn.utterance.utteranceId],
          };
          return { next: curr, result: curr };
        });
      }
    }

    return {
      caseData: c,
      stepType: justCalledWitness
        ? 'WITNESS_CALLED_AND_QUESTIONED'
        : 'EXAMINATION_QUESTION_AND_ANSWER',
      audioClips,
      opponentQuestionUtteranceId: qTurn.utterance.utteranceId,
      witnessAnswerUtteranceId: aTurn.utterance.utteranceId,
      tenderedEvidenceId,
    };
  }

  // Stage Advancement & Courtroom Flow
  app.post('/api/cases/:caseId/stage', async (req, res, next) => {
    try {
      const targetStage = req.body?.targetStage as ProceduralStage;
      if (typeof targetStage !== 'string' || !targetStage.trim()) {
        throw new LegalRuleError('INVALID_STAGE', 'A valid targetStage is required.');
      }
      const skipTts = Boolean(req.body?.skipTts);
      const reqEngine = req.header('X-Court-Engine') || null;
      let updated = await defaultCourtEngine.advanceStage(req.params.caseId, targetStage);

      // If entering TRIAL_OPENING and Crown opens first while player is DEFENCE, Opposing Crown delivers Opening #1 with spoken audio!
      if (
        targetStage === 'TRIAL_OPENING' &&
        updated.opposingRole === 'PROSECUTION' &&
        !updated.openingDeliveredByOpponent
      ) {
        const oppBrief = await defaultTruthVault.getOpposingBrief(updated.caseId);
        if (oppBrief) {
          const speech = await generateOpposingOpeningAddress(updated, oppBrief, reqEngine);
          const r = await defaultCourtEngine.appendCourtUtterance({
            caseId: updated.caseId,
            speakerId: oppBrief.characterId,
            speakerName: oppBrief.fullName,
            speakerRole: 'OPPOSING_COUNSEL',
            text: speech,
            isAdvocacyOnly: true,
          });
          updated = r.caseState;

          let openingAudioUrl: string | undefined;
          if (!skipTts) {
            const clip = await synthesizeSpokenClip({
              caseId: updated.caseId,
              text: speech,
              voiceRole: 'OPPOSING_COUNSEL',
              fishVoiceReferenceId: getCastFishVoiceRef(updated, oppBrief.characterId, 'OPPOSING_COUNSEL'),
              cacheKey: `opp-opening:${updated.caseId}:${r.utterance.utteranceId}`,
            });
            openingAudioUrl = clip.publicUrl;
          }
          updated = await defaultCourtEngine.acknowledgeCrownOpeningInCourt(updated.caseId, {
            audioUrl: openingAudioUrl,
          });
          if (openingAudioUrl) {
            updated = await defaultCourtEngine.casesRepo.transact(updated.caseId, (curr) => {
              if (!curr) throw new Error('Case missing');
              const u = curr.courtTranscript.find(
                (item) => item.utteranceId === r.utterance.utteranceId
              );
              if (u) u.spokenAudioUrl = openingAudioUrl;
              return { next: curr, result: curr };
            });
          }
        }
      }

      // British trial order: when entering TRIAL_CLOSING as DEFENCE, Crown delivers Closing Speech #1 first so Defence gets the last word!
      if (targetStage === 'TRIAL_CLOSING') {
        updated = await ensureOpponentCrownClosingIfEnteringAsDefence(updated, reqEngine, skipTts);
      }

      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Deliver Opening Address (Spoken transcript or text)
  app.post('/api/cases/:caseId/opening', async (req, res, next) => {
    try {
      const text = String(req.body?.transcript || '').trim();
      const originalSttText =
        typeof req.body?.originalSttText === 'string' ? req.body.originalSttText : undefined;
      const skipTts = Boolean(req.body?.skipTts);
      const reqEngine = req.header('X-Court-Engine') || null;
      if (!text) {
        throw new LegalRuleError('EMPTY_SPEECH', 'Opening address transcript cannot be empty.');
      }
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      const resTurn = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: req.player!.playerId,
        speakerName: `${c.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
        speakerRole: 'PLAYER_COUNSEL',
        text,
        originalSttText,
        isAdvocacyOnly: true,
      });
      let updated = resTurn.caseState;

      // If Opposing Counsel hasn't delivered their opening yet (e.g. Player is PROSECUTION and AI is DEFENCE), deliver it now!
      if (!updated.openingDeliveredByOpponent) {
        const oppBrief = await defaultTruthVault.getOpposingBrief(updated.caseId);
        if (oppBrief) {
          const oppSpeech = await generateOpposingOpeningAddress(updated, oppBrief, reqEngine);
          const oppTurn = await defaultCourtEngine.appendCourtUtterance({
            caseId: updated.caseId,
            speakerId: oppBrief.characterId,
            speakerName: oppBrief.fullName,
            speakerRole: 'OPPOSING_COUNSEL',
            text: oppSpeech,
            isAdvocacyOnly: true,
          });
          updated = oppTurn.caseState;
          if (!skipTts) {
            try {
              const clip = await synthesizeSpokenClip({
                caseId: updated.caseId,
                text: oppSpeech,
                voiceRole: 'OPPOSING_COUNSEL',
                fishVoiceReferenceId: getCastFishVoiceRef(updated, oppBrief.characterId, 'OPPOSING_COUNSEL'),
                cacheKey: `opp-opening:${updated.caseId}:${oppTurn.utterance.utteranceId}`,
              });
              if (clip.publicUrl) {
                updated = await defaultCourtEngine.casesRepo.transact(updated.caseId, (curr) => {
                  if (!curr) throw new Error('Case missing');
                  curr.opponentOpeningAudioUrl = clip.publicUrl;
                  const u = curr.courtTranscript.find(
                    (item) => item.utteranceId === oppTurn.utterance.utteranceId
                  );
                  if (u) u.spokenAudioUrl = clip.publicUrl;
                  return { next: curr, result: curr };
                });
              }
            } catch (audioErr) {
              console.warn(
                `[AudioRetryable] Opponent opening TTS failed (${updated.caseId}):`,
                audioErr instanceof Error ? audioErr.message : audioErr
              );
            }
          }
          if (updated.opposingRole === 'PROSECUTION') {
            updated = await defaultCourtEngine.acknowledgeCrownOpeningInCourt(updated.caseId, {
              audioUrl: updated.opponentOpeningAudioUrl,
            });
          }
        }
      }

      res.json({
        caseData: updated,
        playerUtteranceId: resTurn.utterance.utteranceId,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Call Witness to Stand (Player calls their own witness during Player's Case-in-Chief)
  app.post('/api/cases/:caseId/call-witness', async (req, res, next) => {
    try {
      const characterId = String(req.body?.characterId || '');
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      const callingParty: AdvocateRole = req.body?.callingParty || c.playerRole;

      const updated = await defaultCourtEngine.callWitnessToStand(
        c.caseId,
        characterId,
        callingParty
      );

      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Unified Step-by-Step Adversarial Opponent Turn Driver (Crown Opening, Crown Case-in-Chief, Cross-Exam & Re-Exam)
  app.post('/api/cases/:caseId/opponent-trial-step', async (req, res, next) => {
    try {
      const reqEngine = req.header('X-Court-Engine') || null;
      const skipTts = Boolean(req.body?.skipTts);
      const advancePastOpening = Boolean(req.body?.advancePastOpening);
      const out = await runOpponentCourtroomStep({
        caseId: req.params.caseId,
        reqEngine,
        skipTts,
        advancePastOpening,
      });
      res.json({
        ...out,
        guidedPrompt: getGuidedApprenticeshipPromptForState(out.caseData),
      });
    } catch (err) {
      next(err);
    }
  });

  // Backwards-compatible alias for triggering an Opposing Counsel Cross-Examination step
  app.post('/api/cases/:caseId/opponent-cross', async (req, res, next) => {
    try {
      const reqEngine = req.header('X-Court-Engine') || null;
      const skipTts = Boolean(req.body?.skipTts);
      const out = await runOpponentCourtroomStep({
        caseId: req.params.caseId,
        reqEngine,
        skipTts,
      });
      res.json({
        caseData: out.caseData,
        audioClips: out.audioClips,
        opponentQuestionUtteranceId: out.opponentQuestionUtteranceId,
        witnessAnswerUtteranceId: out.witnessAnswerUtteranceId,
        guidedPrompt: getGuidedApprenticeshipPromptForState(out.caseData),
      });
    } catch (err) {
      next(err);
    }
  });

  // Conclude Player's Active Examination Phase (Requires explicit confirmation!)
  app.post('/api/cases/:caseId/conclude-exam-phase', async (req, res, next) => {
    try {
      const confirmed = Boolean(req.body?.confirmed);
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      const updated = await defaultCourtEngine.concludeActiveExaminationPhase({
        caseId: c.caseId,
        actingSide: c.playerRole,
        confirmed,
      });
      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Rest Case-in-Chief or Confirm Handover After Opponent Rests (Requires explicit confirmation!)
  app.post('/api/cases/:caseId/rest-case', async (req, res, next) => {
    try {
      const confirmed = Boolean(req.body?.confirmed);
      const skipTts = Boolean(req.body?.skipTts);
      const reqEngine = req.header('X-Court-Engine') || null;
      if (!confirmed) {
        throw new LegalRuleError(
          'PHASE_END_CONFIRMATION_REQUIRED',
          'Please confirm before ending this trial phase.'
        );
      }
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      const eff = deriveEffectiveTrialState(c);

      if (eff.subPhase === 'AWAITING_CASE_HANDOVER' && eff.caseInChiefSide) {
        const nextStage: ProceduralStage =
          eff.caseInChiefSide === 'PROSECUTION' ? 'TRIAL_DEFENCE_CASE' : 'TRIAL_CLOSING';
        c = await defaultCourtEngine.advanceStage(c.caseId, nextStage);
      } else {
        const expectedSide: AdvocateRole =
          c.currentStage === 'TRIAL_PROSECUTION_CASE' ? 'PROSECUTION' : 'DEFENCE';
        if (expectedSide !== c.playerRole) {
          throw new LegalRuleError(
            'CANNOT_REST_OPPONENT_CASE',
            'Only the side presenting its case-in-chief may rest its case.',
            409
          );
        }
        c = await defaultCourtEngine.restCaseInChief({
          caseId: c.caseId,
          side: c.playerRole,
          confirmed: true,
          confirmZeroWitnesses: Boolean(req.body?.confirmZeroWitnesses),
          autoAdvanceStage: true,
        });
      }

      if (c.currentStage === 'TRIAL_CLOSING') {
        c = await ensureOpponentCrownClosingIfEnteringAsDefence(c, reqEngine, skipTts);
      }

      res.json({
        caseData: c,
        guidedPrompt: getGuidedApprenticeshipPromptForState(c),
      });
    } catch (err) {
      next(err);
    }
  });

  // Explicitly Place Exhibit on Witness Lectern (`Show Witness` — distinct from `Tender Exhibit`!)
  app.post('/api/cases/:caseId/show-exhibit-court', async (req, res, next) => {
    try {
      const Schema = z.object({
        characterId: z.string().min(2),
        evidenceId: z.string().min(2),
      });
      const body = Schema.parse(req.body);
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      const witness = c.cast.find((m) => m.characterId === body.characterId);
      if (!witness) throw new LegalRuleError('CHARACTER_NOT_FOUND', 'Witness not found.');

      const isPrep = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
      if (!isPrep) {
        const eff = deriveEffectiveTrialState(c);
        if (c.activeWitnessId !== body.characterId || eff.turnOwner !== 'PLAYER') {
          throw new LegalRuleError(
            'OUT_OF_TURN_EXHIBIT_SHOW',
            `You may only place an exhibit before the active witness during your examination turn.`,
            409
          );
        }
      }

      const norm = body.evidenceId.trim().toUpperCase();
      const exhibit = c.dossier.find((d) => d.evidenceId.toUpperCase() === norm);
      if (!exhibit) {
        throw new LegalRuleError('EXHIBIT_DOES_NOT_EXIST', `Exhibit ${body.evidenceId} does not exist.`);
      }

      await defaultTruthVault.updatePersonaDynamicState(c.caseId, witness.characterId, (st) => ({
        ...st,
        confrontedWithEvidenceIds: Array.from(
          new Set([...st.confrontedWithEvidenceIds, exhibit.evidenceId])
        ),
      }));

      if (!isPrep) {
        c = await defaultCourtEngine.recordExhibitShownToWitnessInCourt({
          caseId: c.caseId,
          actorSide: c.playerRole,
          witnessId: witness.characterId,
          evidenceId: exhibit.evidenceId,
        });
      }

      res.json({
        caseData: c,
        shownEvidenceId: exhibit.evidenceId,
        shownExhibitTitle: exhibit.title,
        shownToWitnessName: witness.fullName,
      });
    } catch (err) {
      next(err);
    }
  });

  // Player Raises an Objection at Any Time (to Opposing Counsel's Question OR Exhibit Tender)
  app.post('/api/cases/:caseId/object', async (req, res, next) => {
    try {
      const Schema = z.object({
        ground: z.enum([
          'LEADING_ON_DIRECT',
          'SPECULATION',
          'ASSUMES_FACTS_NOT_IN_EVIDENCE',
          'LACKS_FOUNDATION_OR_PROVENANCE',
          'MISSTATES_THE_RECORD',
          'HARASSMENT_OR_BADGERING',
          'IRRELEVANT_DISTRACTION',
          'UNPROVEN_HEARSAY',
        ]),
        argument: z.string().min(3).max(600),
        targetUtteranceId: z.string().optional(),
        targetEvidenceId: z.string().optional(),
      });
      const body = Schema.parse(req.body);
      const reqEngine = req.header('X-Court-Engine') || null;
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      // If objecting specifically to an exhibit tendered by Opposing Counsel:
      if (body.targetEvidenceId) {
        const doc = c.dossier.find(
          (d) => d.evidenceId.toUpperCase() === body.targetEvidenceId!.trim().toUpperCase()
        );
        if (!doc) {
          throw new LegalRuleError('EXHIBIT_DOES_NOT_EXIST', `Exhibit ${body.targetEvidenceId} not found.`);
        }
        const lacksAuth =
          doc.authenticityRequirement === 'REQUIRES_WITNESS_AUTH' &&
          (!c.activeWitnessId || !doc.authenticatingCharacterIds.includes(c.activeWitnessId));
        const rulingOutcome: 'SUSTAINED' | 'OVERRULED' = lacksAuth ? 'SUSTAINED' : 'OVERRULED';
        const explanation = lacksAuth
          ? `Sustained under Assize Code § 3. Exhibit ${doc.evidenceId} lacks foundation through the current witness and is excluded from the Court Record.`
          : `Overruled. Exhibit ${doc.evidenceId} satisfies foundation and relevance under Assize Code § 2 & § 3 and remains admitted.`;

        let updated = await defaultCourtEngine.ruleOnObjection({
          caseId: c.caseId,
          raisedBy: 'PLAYER',
          ground: body.ground as ObjectionGround,
          argument: body.argument,
          ruling: rulingOutcome,
          rulingExplanation: explanation,
        });
        if (rulingOutcome === 'SUSTAINED' && doc.exhibitStatus === 'ADMITTED') {
          updated = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
            if (!curr) throw new Error('Case missing');
            const ex = curr.dossier.find((d) => d.evidenceId === doc.evidenceId);
            if (ex) {
              ex.exhibitStatus = 'EXCLUDED';
              ex.exclusionReason = explanation;
            }
            return { next: curr, result: curr };
          });
        }
        res.json({
          ruling: { ruling: rulingOutcome, explanation },
          caseData: updated,
          guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
        });
        return;
      }

      // Target Opposing Counsel's latest non-advocacy question utterance by default
      const targetUtt = body.targetUtteranceId
        ? c.courtTranscript.find((u) => u.utteranceId === body.targetUtteranceId)
        : [...c.courtTranscript]
            .reverse()
            .find((u) => u.speakerRole === 'OPPOSING_COUNSEL' && !u.isAdvocacyOnly && !u.struckFromRecord) ||
          [...c.courtTranscript].reverse().find((u) => u.speakerRole === 'OPPOSING_COUNSEL');

      // Pass the actual examination mode Opposing Counsel was conducting (`DIRECT`, `CROSS`, or `RE_EXAMINATION`)!
      const opponentExamMode = c.activeExaminationMode || 'DIRECT';

      const ruling = await adjudicateCourtroomObjection({
        casePublic: c,
        raisedBy: 'PLAYER',
        ground: body.ground as ObjectionGround,
        argument: body.argument,
        targetUtteranceText: targetUtt?.text || body.argument,
        examinationMode: opponentExamMode,
        engine: reqEngine,
      });

      const updated = await defaultCourtEngine.ruleOnObjection({
        caseId: c.caseId,
        raisedBy: 'PLAYER',
        ground: body.ground as ObjectionGround,
        argument: body.argument,
        targetUtteranceId: targetUtt?.utteranceId,
        ruling: ruling.ruling,
        rulingExplanation: ruling.explanation,
      });

      res.json({
        ruling,
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Tender Exhibit into Court Record (Assize Code § 2 & § 3)
  app.post('/api/cases/:caseId/tender-exhibit', async (req, res, next) => {
    try {
      const Schema = z.object({
        evidenceId: z.string().min(2),
        foundationArgument: z.string().min(4).max(800),
        alsoShowToActiveWitness: z.boolean().optional(),
      });
      const body = Schema.parse(req.body);
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      const eff = deriveEffectiveTrialState(c);
      if (
        (c.currentStage === 'TRIAL_PROSECUTION_CASE' || c.currentStage === 'TRIAL_DEFENCE_CASE') &&
        c.activeWitnessId &&
        eff.turnOwner !== 'PLAYER'
      ) {
        throw new LegalRuleError(
          'OUT_OF_TURN_EXHIBIT_TENDER',
          `Out-of-turn exhibit tender blocked: wait until Opposing Counsel hands over the witness before tendering exhibits.`,
          409
        );
      }

      const judgeProfile = c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
      const cleanedFoundation = sanitizeBenchFormsOfAddress(
        sanitizePlayerSubmittedText(body.foundationArgument),
        judgeProfile?.fullName
      );

      let shownToActiveWitness = false;
      if (body.alsoShowToActiveWitness && c.activeWitnessId) {
        const norm = body.evidenceId.trim().toUpperCase();
        const exhibit = c.dossier.find((d) => d.evidenceId.toUpperCase() === norm);
        if (exhibit) {
          await defaultTruthVault.updatePersonaDynamicState(c.caseId, c.activeWitnessId, (st) => ({
            ...st,
            confrontedWithEvidenceIds: Array.from(
              new Set([...st.confrontedWithEvidenceIds, exhibit.evidenceId])
            ),
          }));
          c = await defaultCourtEngine.recordExhibitShownToWitnessInCourt({
            caseId: c.caseId,
            actorSide: c.playerRole,
            witnessId: c.activeWitnessId,
            evidenceId: exhibit.evidenceId,
          });
          shownToActiveWitness = true;
        }
      }

      const oppBrief = await defaultTruthVault.getOpposingBrief(c.caseId);
      const oppChallenge = oppBrief
        ? evaluateBoundedOpponentObjection({
            casePublic: c,
            brief: oppBrief,
            tenderedEvidenceId: body.evidenceId,
          })
        : null;

      const targetDoc = c.dossier.find(
        (d) => d.evidenceId.toUpperCase() === body.evidenceId.trim().toUpperCase()
      );
      const out = await defaultCourtEngine.tenderExhibitToCourt({
        caseId: c.caseId,
        evidenceId: body.evidenceId,
        tenderingSide: c.playerRole,
        foundationArgument: cleanedFoundation,
        challengedByOpponent: oppChallenge,
        ruling: oppChallenge ? 'EXCLUDED' : 'ADMITTED',
        rulingReason: oppChallenge
          ? oppChallenge.argument
          : `Admitted into the Court Record; provenance and relevance${targetDoc ? ` of "${targetDoc.title}"` : ''} established under Assize Code § 2 & § 3.`,
      });

      res.json({
        exhibit: out.exhibit,
        challengedByOpponent: oppChallenge,
        shownToActiveWitness,
        caseData: out.caseState,
        guidedPrompt: getGuidedApprenticeshipPromptForState(out.caseState),
      });
    } catch (err) {
      next(err);
    }
  });

  // Text Interrogation Fallback Route
  app.post('/api/cases/:caseId/ask-text', async (req, res, next) => {
    try {
      const Schema = z.object({
        characterId: z.string().min(2),
        questionText: z.string().min(2).max(1200),
        shownEvidenceId: z.string().optional(),
      });
      const body = Schema.parse(req.body);
      const out = await askCharacterViaTextFallback({
        courtEngine: defaultCourtEngine,
        truthVault: defaultTruthVault,
        playerId: req.player!.playerId,
        caseId: req.params.caseId,
        characterId: body.characterId,
        questionText: body.questionText,
        shownEvidenceId: body.shownEvidenceId,
        engine: req.header('X-Court-Engine') || null,
      });
      res.json({
        replyText: out.replyText,
        objectionRuling: out.objectionRuling,
        caseData: out.caseState,
        guidedPrompt: getGuidedApprenticeshipPromptForState(out.caseState),
      });
    } catch (err) {
      next(err);
    }
  });

  // Verbatim Audio Transcription for Spoken Opening / Closing Monologues
  // (`Fish transcribe-2-pro` $0.06/hr in FISH_CLAUDE mode; OpenAI `gpt-4o-transcribe` selectable alternative)
  app.post('/api/transcribe', async (req, res, next) => {
    try {
      const Schema = z.object({
        audioBase64: z.string().optional(),
        mimeType: z.string().default('audio/webm'),
        caseId: z.string().optional(),
        audioChunks: z
          .array(
            z.object({
              audioBase64: z.string().min(16),
              mimeType: z.string().default('audio/wav'),
            })
          )
          .optional(),
      });
      const body = Schema.parse(req.body);
      const reqEngine = resolveVoiceReasoningEngine(req.header('X-Court-Engine'));
      const casePublic = body.caseId
        ? await defaultCourtEngine.getCase(body.caseId)
        : null;

      try {
        const result = await transcribeCourtroomAudio({
          audioBase64: body.audioBase64,
          mimeType: body.mimeType,
          audioChunks: body.audioChunks,
          casePublic,
          caseId: body.caseId,
          engine: reqEngine,
        });
        res.json({
          text: result.text,
          rawOriginalText: result.rawOriginalText,
          suggestions: result.suggestions,
          chunkWarnings: result.chunkWarnings,
          chunkCount: result.chunkCount,
          totalDurationSec: result.totalDurationSec,
          keytermsUsedCount: result.keytermsUsedCount,
        });
      } catch (err) {
        const typedErr = err as Error & { statusCode?: number; code?: string };
        if (typedErr.statusCode === 503) {
          res.status(503).json({
            error: typedErr.code || 'TRANSCRIBE_UNAVAILABLE',
            message: typedErr.message,
          });
          return;
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  });

  // Deliver Spoken Closing Argument (strictly recorded as ADVOCACY_NOT_EVIDENCE) + Opposing Spoken Reply
  app.post('/api/cases/:caseId/closing', async (req, res, next) => {
    try {
      const text = String(req.body?.transcript || '').trim();
      const originalSttText =
        typeof req.body?.originalSttText === 'string' ? req.body.originalSttText : undefined;
      const reqEngine = req.header('X-Court-Engine') || null;
      if (!text) {
        throw new LegalRuleError('EMPTY_CLOSING', 'Closing argument cannot be empty.');
      }
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      if (c.currentStage !== 'TRIAL_CLOSING') {
        c = await defaultCourtEngine.advanceStage(c.caseId, 'TRIAL_CLOSING');
      }

      const pTurn = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: req.player!.playerId,
        speakerName: `${c.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
        speakerRole: 'PLAYER_COUNSEL',
        text,
        originalSttText,
        isAdvocacyOnly: true,
      });
      c = pTurn.caseState;

      // 1. Save written Opposing Closing FIRST so a TTS outage never drops or regenerates it
      if (!c.closingDeliveredByOpponent) {
        const oppBrief = await defaultTruthVault.getOpposingBrief(c.caseId);
        if (oppBrief) {
          const oppClosing = await generateOpposingClosingSpeech(c, oppBrief, reqEngine);
          const oTurn = await defaultCourtEngine.appendCourtUtterance({
            caseId: c.caseId,
            speakerId: oppBrief.characterId,
            speakerName: oppBrief.fullName,
            speakerRole: 'OPPOSING_COUNSEL',
            text: oppClosing,
            isAdvocacyOnly: true,
          });
          c = oTurn.caseState;
        }
      }

      // 2. Independently synthesize missing Opposing Closing audio as a non-fatal retryable step
      let audioSynthesisWarning: string | undefined;
      if (c.closingDeliveredByOpponent && !c.opponentClosingAudioUrl && !req.body?.skipTts) {
        const audioRes = await trySynthesizeMissingOpponentClosingAudio(c);
        c = audioRes.caseData;
        audioSynthesisWarning = audioRes.audioWarning;
      }

      res.json({
        playerClosingUtteranceId: pTurn.utterance.utteranceId,
        caseData: c,
        ...(audioSynthesisWarning ? { audioSynthesisWarning } : {}),
        guidedPrompt: getGuidedApprenticeshipPromptForState(c),
      });
    } catch (err) {
      next(err);
    }
  });

  // Fix Material STT Mishearing (Bounded by isPermissibleSttCorrection!)
  app.patch('/api/cases/:caseId/transcript/:utteranceId', async (req, res, next) => {
    try {
      const correctedText = String(req.body?.correctedText || '');
      const updated = await defaultCourtEngine.correctTranscriptSttError({
        caseId: req.params.caseId,
        utteranceId: req.params.utteranceId,
        correctedText,
      });
      res.json({ caseData: updated });
    } catch (err) {
      next(err);
    }
  });

  // Request Blind Judicial Verdict (STRICTLY ANTHROPIC ONLY -> Verifies Closed Record -> Saves Dev Audit -> Locks Written Verdict FIRST -> Separate Retryable Narration Audio!)
  app.post('/api/cases/:caseId/verdict', async (req, res, next) => {
    try {
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      // Idempotent if already locked: NEVER call the Judge again! If audio was missing, attempt only audio synthesis.
      if (c.verdict && c.verdict.immutableLock) {
        let outCase = c;
        let outVerdict = c.verdict;
        let audioSynthesisWarning: string | undefined;
        if (!outVerdict.spokenAudioUrl && !req.body?.skipTts) {
          const audioAttempt = await trySynthesizeMissingVerdictAudio(outCase, outVerdict);
          outCase = audioAttempt.caseState;
          outVerdict = audioAttempt.lockedVerdict;
          audioSynthesisWarning = audioAttempt.audioWarning;
        }
        res.json({
          verdict: outVerdict,
          caseData: outCase,
          ...(audioSynthesisWarning ? { audioSynthesisWarning } : {}),
          guidedPrompt: getGuidedApprenticeshipPromptForState(outCase),
        });
        return;
      }

      c = await defaultCourtEngine.advanceStage(c.caseId, 'VERDICT_DELIBERATION');
      const judgeInput = buildJudgeSessionInput(c);

      // Item #42 & Review Point 1: Verify closed record integrity against raw player submission BEFORE judicial deliberation
      const recordVerification = verifyClosedCourtRecordBeforeDeliberation({
        casePublic: c,
        judgeInput,
        truthHashCommitment: c.truthHashCommitment,
        rawSubmittedPlayerClosing: c.rawPlayerClosingSubmitted,
      });
      const caseProvider = resolveCaseThinkingProvider(c);
      const promptMsgs =
        caseProvider === 'GPT'
          ? buildGptJudgePromptMessages(judgeInput)
          : buildAnthropicJudgePromptMessages(judgeInput);
      await defaultTruthVault.saveDeveloperJudgeDeliberationInput({
        caseId: c.caseId,
        capturedAt: new Date().toISOString(),
        provider: caseProvider === 'GPT' ? 'openai' : 'anthropic',
        model:
          caseProvider === 'GPT'
            ? SERVER_CONFIG.models.judgeGptModel
            : SERVER_CONFIG.models.judgeAnthropicModel,
        inputRecordHash: judgeInput.inputRecordHash,
        verificationPassed: recordVerification.passed,
        verificationChecks: recordVerification.checks,
        exactSystemPrompt: promptMsgs.systemPrompt,
        exactUserPayloadJson: promptMsgs.userMessageContent,
      });
      if (!recordVerification.passed) {
        throw new LegalRuleError(
          'CLOSED_RECORD_VERIFICATION_FAILED',
          `Closed record verification failed before judicial deliberation: ${recordVerification.failures.join('; ')}`,
          409
        );
      }

      // Deliberate strictly via the case's locked provider (`gpt-6.2-sol` or `claude-sonnet-5-6`) — pauses with 503 if unavailable
      const decision =
        caseProvider === 'GPT'
          ? await renderBlindGptJudicialVerdict({
              caseId: c.caseId,
              judgeInput,
            })
          : await renderBlindJudicialVerdict({
              caseId: c.caseId,
              judgeInput,
            });

      // Review Point 3: LOCK THE WRITTEN VERDICT FIRST before attempting any voice/TTS call!
      const locked = await defaultCourtEngine.commitAndLockVerdict(c.caseId, decision);
      let finalCase = locked.caseState;
      let finalVerdict = locked.lockedVerdict;
      let audioSynthesisWarning: string | undefined;

      // Separate retryable step: synthesize full spoken judgment without ever endangering the locked verdict
      if (!req.body?.skipTts) {
        const audioRes = await trySynthesizeMissingVerdictAudio(finalCase, finalVerdict);
        finalCase = audioRes.caseState;
        finalVerdict = audioRes.lockedVerdict;
        audioSynthesisWarning = audioRes.audioWarning;
      }

      res.json({
        verdict: finalVerdict,
        caseData: finalCase,
        ...(audioSynthesisWarning ? { audioSynthesisWarning } : {}),
        guidedPrompt: getGuidedApprenticeshipPromptForState(finalCase),
      });
    } catch (err) {
      next(err);
    }
  });

  // Review Point 3: Dedicated Retry Endpoint for Missing Spoken Audio ("Try the audio again" button — zero LLM re-generation!)
  app.post('/api/cases/:caseId/retry-speech-audio', async (req, res, next) => {
    try {
      const target = String(req.body?.target || 'VERDICT').toUpperCase();
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      if (target === 'VERDICT') {
        if (!c.verdict || !c.verdict.immutableLock) {
          throw new LegalRuleError('VERDICT_NOT_LOCKED', 'Verdict has not been delivered yet.', 409);
        }
        const audioRes = await trySynthesizeMissingVerdictAudio(c, c.verdict);
        res.json({
          ok: Boolean(audioRes.lockedVerdict.spokenAudioUrl),
          target: 'VERDICT' as const,
          audioUrl: audioRes.lockedVerdict.spokenAudioUrl,
          audioSynthesisWarning:
            audioRes.audioWarning ||
            (!audioRes.lockedVerdict.spokenAudioUrl
              ? 'Voice synthesis is still unavailable — the written verdict remains safely locked.'
              : undefined),
          verdict: audioRes.lockedVerdict,
          caseData: audioRes.caseState,
        });
        return;
      }

      if (target === 'OPPONENT_CLOSING') {
        const audioRes = await trySynthesizeMissingOpponentClosingAudio(c);
        res.json({
          ok: Boolean(audioRes.caseData.opponentClosingAudioUrl),
          target: 'OPPONENT_CLOSING' as const,
          audioUrl: audioRes.caseData.opponentClosingAudioUrl,
          audioSynthesisWarning:
            audioRes.audioWarning ||
            (!audioRes.caseData.opponentClosingAudioUrl
              ? 'Voice synthesis is still unavailable — the written closing remains safely saved.'
              : undefined),
          caseData: audioRes.caseData,
        });
        return;
      }

      if (target === 'OPPONENT_OPENING') {
        const oppOpen = c.courtTranscript.find(
          (u) =>
            u.stage === 'TRIAL_OPENING' &&
            u.speakerRole === 'OPPOSING_COUNSEL' &&
            u.isAdvocacyOnly &&
            !u.isPointOfOrder
        );
        let audioWarning: string | undefined;
        if (oppOpen && !c.opponentOpeningAudioUrl) {
          try {
            const clip = await synthesizeSpokenClip({
              caseId: c.caseId,
              text: oppOpen.text,
              voiceRole: 'OPPOSING_COUNSEL',
              fishVoiceReferenceId: getCastFishVoiceRef(c, oppOpen.speakerId, 'OPPOSING_COUNSEL'),
              cacheKey: `opp-opening:${c.caseId}:${oppOpen.utteranceId}`,
            });
            if (clip.publicUrl) {
              c = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
                if (!curr) throw new Error('Case missing');
                curr.opponentOpeningAudioUrl = clip.publicUrl;
                const u = curr.courtTranscript.find((item) => item.utteranceId === oppOpen.utteranceId);
                if (u) u.spokenAudioUrl = clip.publicUrl;
                return { next: curr, result: curr };
              });
            } else {
              audioWarning = 'Voice service did not return an audio file; please try again shortly.';
            }
          } catch {
            audioWarning = 'Voice service is still unavailable; please try again shortly.';
          }
        }
        res.json({
          ok: Boolean(c.opponentOpeningAudioUrl),
          target: 'OPPONENT_OPENING' as const,
          audioUrl: c.opponentOpeningAudioUrl,
          audioSynthesisWarning:
            audioWarning ||
            (!c.opponentOpeningAudioUrl
              ? 'Voice service is still unavailable; please try again shortly.'
              : undefined),
          caseData: c,
        });
        return;
      }

      throw new LegalRuleError('INVALID_AUDIO_TARGET', 'Unsupported speech audio retry target.');
    } catch (err) {
      next(err);
    }
  });

  // Post-Trial Sealed Truth Revelation (Accessible STRICTLY AFTER VerdictLocked is verified!)
  app.get('/api/cases/:caseId/reveal', async (req, res, next) => {
    try {
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      const reveal = await revealService.unsealAndCompareTruth(c);
      if (c.currentStage === 'VERDICT_LOCKED') {
        c = await defaultCourtEngine.advanceStage(c.caseId, 'POST_TRIAL_REVEAL');
      }
      res.json({
        reveal,
        caseData: c,
      });
    } catch (err) {
      next(err);
    }
  });

  // Review Item 11: Record player's clarification on read-but-unused helpful exhibits
  // ("Did you hold this back on purpose, or did you miss it?") and recompute the scorecard cleanly.
  app.post('/api/cases/:caseId/scoring-clarifications', async (req, res, next) => {
    try {
      const body = z
        .object({
          clarifications: z.record(z.string(), z.enum(['HELD_BACK_ON_PURPOSE', 'MISSED'])),
        })
        .parse(req.body);
      const currCase = await defaultCourtEngine.getCase(req.params.caseId);
      if (!currCase) {
        throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.', 404);
      }
      if (currCase.currentStage !== 'VERDICT_LOCKED' && currCase.currentStage !== 'POST_TRIAL_REVEAL') {
        throw new LegalRuleError(
          'VERDICT_NOT_LOCKED',
          'Scoring clarifications can only be submitted after the verdict is locked.',
          409
        );
      }
      // Review 2 Item 10: Finished legacy cases without a hidden evidence vault (such as R v. Marchbank)
      // MUST keep their saved score and refuse clarification recomputation.
      const hiddenVault = await defaultTruthVault.getHiddenEvidenceVault(req.params.caseId);
      if (!hiddenVault || hiddenVault.items.length === 0) {
        throw new LegalRuleError(
          'CLARIFICATIONS_NOT_SUPPORTED',
          'This completed case does not use hidden-evidence scoring clarifications and its score is locked.',
          409
        );
      }
      const currentReveal = await revealService.unsealAndCompareTruth(currCase);
      const allowedIds = new Set(
        (currentReveal.hiddenEvidenceDebrief?.unusedEvidenceByGroup || [])
          .filter((e) => e.needsPlayerClarification)
          .map((e) => e.itemId)
      );
      const submittedKeys = Object.keys(body.clarifications);
      if (submittedKeys.length === 0 || submittedKeys.some((k) => !allowedIds.has(k))) {
        throw new LegalRuleError(
          'INVALID_CLARIFICATION_EVIDENCE_ID',
          'Clarifications may only be submitted for exhibits explicitly awaiting your confirmation.',
          400
        );
      }

      const updated = await defaultCourtEngine.casesRepo.transact(req.params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
        const merged = {
          ...(curr.tacticalWithholdingClarifications || {}),
          ...body.clarifications,
        };
        const nextCase: CasePublic = {
          ...curr,
          tacticalWithholdingClarifications: merged,
          updatedAt: new Date().toISOString(),
        };
        return { next: nextCase, result: nextCase };
      });
      const reveal = await revealService.unsealAndCompareTruth(updated, { forceRecompute: true });
      res.json({ reveal, caseData: updated });
    } catch (err) {
      next(err);
    }
  });

  // Stock portraits are served statically from /portraits; TalkingAvatar WebRTC route removed (Item 15).

  // Direct GPT-Live-1.1 Browser WebRTC SDP Exchange Route (Optional low-latency audio-only WebRTC path)
  app.post('/api/live/webrtc', async (req, res, next) => {
    try {
      const Schema = z.object({
        caseId: z.string().min(2),
        characterId: z.string().min(2),
        sdp: z.string().min(20),
      });
      const body = Schema.parse(req.body);
      await assertWithinDailySpendLimit();
      const openAiKey = getDedicatedGameProviderKey('OPENAI_API_KEY');
      if (!openAiKey) {
        res.status(503).json({ error: 'OPENAI_UNAVAILABLE' });
        return;
      }

      const c = await defaultCourtEngine.getCase(body.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      if (resolveCaseThinkingProvider(c) !== 'GPT') {
        throw new CaseProviderUnavailableError(
          'CLAUDE',
          'This case was started on Claude and stays permanently on Claude for all witness thinking.'
        );
      }
      const profile = c.cast.find((p) => p.characterId === body.characterId);
      if (!profile) throw new LegalRuleError('CHARACTER_NOT_FOUND', 'Character not found.');

      const isPrep = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
      if (isPrep) {
        await defaultCourtEngine.startOrGetPreTrialInterview(c.caseId, body.characterId);
      } else if (c.activeWitnessId !== body.characterId) {
        throw new LegalRuleError('NOT_ACTIVE_WITNESS', 'Witness is not currently on the stand.');
      }

      const pk = await defaultTruthVault.getSinglePersonaKnowledge(c.caseId, body.characterId);
      if (!pk) throw new Error('Persona missing.');

      const { liveFrontendInstructions } = buildSinglePersonaInstructions({
        casePublic: c,
        profile,
        knowledge: pk,
        contextMode: isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
        examinationType: c.activeExaminationMode,
        shownExhibits: c.dossier.filter((d) =>
          pk.dynamicState.confrontedWithEvidenceIds.includes(d.evidenceId)
        ),
        ownPriorRecordedUtterances: [],
      });

      const oai = new OpenAI({ apiKey: openAiKey, maxRetries: 0 });
      const created = await oai.live.create({
        session: {
          model: SERVER_CONFIG.models.liveVoiceModel,
          speech_eagerness: SERVER_CONFIG.models.liveSpeechEagerness,
          audio: { output: { voice: profile.avatarConfig.voiceId } },
          instructions: liveFrontendInstructions,
          wake_policy: { type: 'speech', vad_threshold: 0.55 },
          idle_timeout_s: 30,
        },
        transport: { type: 'webrtc', sdp: body.sdp },
      });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  // Serve built Vite SPA client (`dist/client`) — no-cache on index.html so mobile deploys take effect on a single refresh
  const clientDist = path.resolve('dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(
      express.static(clientDist, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      if (req.path.startsWith('/generated-assets') || req.path.startsWith('/assets')) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Centralized Structured Error Handler (Never leaks stack traces, secrets, or provider names to players)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const isDev = Boolean(req.player?.isDeveloperAuthorized);

      if (err instanceof SecurityIsolationViolationError) {
        res.status(403).json({ error: 'SECURITY_ISOLATION_VIOLATION', message: err.message });
        return;
      }
      if (err instanceof DailySpendLimitExceededError) {
        res.status(429).json({
          error: err.code,
          todaySpendUsd: err.todaySpendUsd,
          dailyLimitUsd: err.dailyLimitUsd,
          message: err.message,
        });
        return;
      }
      if (err instanceof SpendLedgerUnavailableError) {
        res.status(503).json({
          error: err.code,
          recoverable: true,
          message: err.message,
        });
        return;
      }
      if (err instanceof CaseProviderUnavailableError) {
        res.status(503).json({
          error: err.code,
          ...(isDev ? { provider: err.provider } : {}),
          recoverable: true,
          message: err.message,
        });
        return;
      }
      if (err instanceof JudgeServiceUnavailableError) {
        res.status(503).json({
          error: 'JUDGE_SERVICE_UNAVAILABLE',
          recoverable: true,
          message: err.message,
        });
        return;
      }
      if (err instanceof LlmOutputTruncatedError) {
        console.warn(
          '[ServerRecoverableTruncation]',
          scrubSecretsFromLogText(err.message)
        );
        res.status(503).json({
          error: 'REASONING_OUTPUT_INCOMPLETE',
          recoverable: true,
          message:
            'The courtroom response did not complete cleanly. Your progress is safely saved — please retry.',
        });
        return;
      }
      if (err instanceof LegalRuleError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      if (err instanceof z.ZodError) {
        res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: err.issues.map((i) => i.message).join('; '),
        });
        return;
      }
      const scrubbedErrMsg = scrubSecretsFromLogText(
        err instanceof Error ? err.message : 'Unknown error'
      );
      console.error('[ServerError]', scrubbedErrMsg);
      res.status(500).json({
        error: 'INTERNAL_SERVER_ERROR',
        message: isDev ? scrubbedErrMsg : 'Unexpected courtroom engine error.',
      });
    }
  );

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/voice' });
  attachLiveVoiceWebSocketServer({
    wss,
    courtEngine: defaultCourtEngine,
    truthVault: defaultTruthVault,
  });

  return { app, server, wss };
}

// Entrypoint when executed directly
const isDirectMain =
  import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, '/') || '__never__') ||
  process.argv[1]?.endsWith('server/index.ts') ||
  process.argv[1]?.endsWith('server/index.js');

if (isDirectMain) {
  createAppServer()
    .then(({ server }) => {
      server.listen(SERVER_CONFIG.port, SERVER_CONFIG.host, () => {
        console.log(`http://localhost:${SERVER_CONFIG.port}`);
      });

      const shutdown = async () => {
        await closeAllActiveVoiceSessions();
        server.close(() => process.exit(0));
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
