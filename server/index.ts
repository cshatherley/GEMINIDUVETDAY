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
  getProviderAvailabilitySummary,
  getProviderKey,
  resolveVoiceReasoningEngine,
  type ProviderRuntimeOverrides,
} from './config.js';
import {
  authenticateRequest,
  buildPlayerAccountSummary,
  checkRateLimit,
  computeCaseReferenceCode,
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
  saveEncryptedRuntimeKeys,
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
  buildJudgeSessionInput,
  buildSinglePersonaInstructions,
} from './domains/projections/case-projections.js';
import {
  JudgeServiceUnavailableError,
  renderBlindJudicialVerdict,
} from './domains/judge/anthropic-judge.js';
import { createPostVerdictRevealService } from './domains/reveal/post-verdict.js';
import { synthesizeSpokenClip } from './domains/umpire/media-pipeline.js';
import {
  askCharacterViaTextFallback,
  attachLiveVoiceWebSocketServer,
  closeAllActiveVoiceSessions,
  getActiveAvatarForWebRtc,
} from './domains/voice/live-voice-bridge.js';
import type { AdvocateRole, ObjectionGround, ProceduralStage } from '../src/shared/rules.js';
import { NEW_ALBION_ASSIZE_RULES } from '../src/shared/rules.js';

const revealService = createPostVerdictRevealService(defaultTruthVault);

export async function createAppServer() {
  await loadEncryptedRuntimeKeysOnBoot();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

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
            TALKINGAVATAR_API_KEY: z.string().optional(),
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
            key === 'TALKINGAVATAR_API_KEY' ||
            key === 'DEVELOPER_ACCESS_CODE'
          ) {
            parsed[key] = val;
          } else if (key === 'TALKING_AVATAR_API_KEY' || key === 'TRS_TALKINGAVATAR_API_KEY') {
            parsed.TALKINGAVATAR_API_KEY = val;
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

  // Umpire New Game Compilation Routes (Section 3.0)
  app.post('/api/umpire/new-game', async (req, res, next) => {
    try {
      const Schema = z.object({
        requestedRole: z.enum(['PROSECUTION', 'DEFENCE']).optional(),
        forceGuidedTutorial: z.boolean().optional(),
        engine: z.enum(['FISH_CLAUDE', 'OPENAI_LIVE']).optional(),
      });
      const body = Schema.parse(req.body || {});
      const status = await defaultUmpireService.startNewGameCompilation({
        playerId: req.player!.playerId,
        requestedRole: body.requestedRole,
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
      const updated = await defaultCourtEngine.markEvidenceRead(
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

  // Stage Advancement & Courtroom Flow
  app.post('/api/cases/:caseId/stage', async (req, res, next) => {
    try {
      const targetStage = req.body?.targetStage as ProceduralStage;
      const reqEngine = req.header('X-Court-Engine') || null;
      let updated = await defaultCourtEngine.advanceStage(req.params.caseId, targetStage);

      // If entering TRIAL_OPENING and Crown opens first while player is DEFENCE, Opposing Crown delivers concise Opening automatically!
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
        }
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
        isAdvocacyOnly: true,
      });
      let updated = resTurn.caseState;

      // If Opposing Counsel hasn't delivered their opening yet, deliver it now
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

  // Call Witness to Stand
  app.post('/api/cases/:caseId/call-witness', async (req, res, next) => {
    try {
      const characterId = String(req.body?.characterId || '');
      const reqEngine = req.header('X-Court-Engine') || null;
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
      const callingParty: AdvocateRole = req.body?.callingParty || c.playerRole;

      let updated = await defaultCourtEngine.callWitnessToStand(
        c.caseId,
        characterId,
        callingParty
      );

      // If witness belongs to Opposing Counsel's side (e.g. Crown Witness when player is Defence),
      // have Opposing Counsel conduct a brisk 1-question Direct Examination + priority exhibit tender first so player immediately steps up for Cross-Examination!
      const witness = updated.cast.find((w) => w.characterId === characterId);
      if (witness && witness.calledBy === updated.opposingRole) {
        const oppBrief = await defaultTruthVault.getOpposingBrief(updated.caseId);
        if (oppBrief) {
          const oppAction = await generateOpposingExaminationAction({
            casePublic: updated,
            brief: oppBrief,
            activeWitnessName: witness.fullName,
            activeWitnessRole: witness.titleOrOccupation,
            mode: 'DIRECT',
            engine: reqEngine,
          });

          const qTurn = await defaultCourtEngine.appendCourtUtterance({
            caseId: updated.caseId,
            speakerId: oppBrief.characterId,
            speakerName: oppBrief.fullName,
            speakerRole: 'OPPOSING_COUNSEL',
            text: oppAction.spokenQuestion,
            referencedEvidenceIds: oppAction.tenderEvidenceId ? [oppAction.tenderEvidenceId] : [],
            isAdvocacyOnly: false,
          });
          updated = qTurn.caseState;

          // Witness answers Opposing Counsel's direct question within their scoped memory
          const pk = await defaultTruthVault.getSinglePersonaKnowledge(updated.caseId, characterId);
          const directAnswer =
            pk?.verifiedPersonalObservations.slice(0, 2).join(' ') ||
            `I was on duty during ${updated.incidentDate} as described in my statement.`;

          const aTurn = await defaultCourtEngine.appendCourtUtterance({
            caseId: updated.caseId,
            speakerId: characterId,
            speakerName: witness.fullName,
            speakerRole: witness.courtRole,
            text: directAnswer,
            isAdvocacyOnly: false,
          });
          updated = aTurn.caseState;

          if (oppAction.tenderEvidenceId && oppAction.tenderFoundation) {
            const tRes = await defaultCourtEngine.tenderExhibitToCourt({
              caseId: updated.caseId,
              evidenceId: oppAction.tenderEvidenceId,
              tenderingSide: updated.opposingRole,
              foundationArgument: oppAction.tenderFoundation,
              ruling: 'ADMITTED',
              rulingReason: 'Authenticated on examination-in-chief.',
            });
            updated = tRes.caseState;
          }
        }
      }

      res.json({
        caseData: updated,
        guidedPrompt: getGuidedApprenticeshipPromptForState(updated),
      });
    } catch (err) {
      next(err);
    }
  });

  // Trigger Opposing Counsel Cross-Examination of Player's Witness (and allow Player to Object!)
  app.post('/api/cases/:caseId/opponent-cross', async (req, res, next) => {
    try {
      const reqEngine = req.header('X-Court-Engine') || null;
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c || !c.activeWitnessId) {
        throw new LegalRuleError('NO_ACTIVE_WITNESS', 'No active witness is in the Witness Box.');
      }
      const witness = c.cast.find((w) => w.characterId === c!.activeWitnessId)!;
      const oppBrief = await defaultTruthVault.getOpposingBrief(c.caseId);
      if (!oppBrief) throw new Error('Opposing counsel brief missing.');

      const oppAction = await generateOpposingExaminationAction({
        casePublic: c,
        brief: oppBrief,
        activeWitnessName: witness.fullName,
        activeWitnessRole: witness.titleOrOccupation,
        mode: 'CROSS',
        engine: reqEngine,
      });

      const qTurn = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: oppBrief.characterId,
        speakerName: oppBrief.fullName,
        speakerRole: 'OPPOSING_COUNSEL',
        text: oppAction.spokenQuestion,
        referencedEvidenceIds: oppAction.tenderEvidenceId ? [oppAction.tenderEvidenceId] : [],
        isAdvocacyOnly: false,
      });
      c = qTurn.caseState;

      // Witness responds via scoped knowledge
      const pk = await defaultTruthVault.getSinglePersonaKnowledge(c.caseId, witness.characterId);
      const ans = pk
        ? pk.deliberateConcealmentsOrLies[0]?.coverStory || pk.verifiedPersonalObservations[0] || 'That is accurate to the best of my recollection.'
        : 'I stand by my testimony.';

      const aTurn = await defaultCourtEngine.appendCourtUtterance({
        caseId: c.caseId,
        speakerId: witness.characterId,
        speakerName: witness.fullName,
        speakerRole: witness.courtRole,
        text: ans,
        isAdvocacyOnly: false,
      });
      c = aTurn.caseState;

      res.json({
        caseData: c,
        opponentQuestionUtteranceId: qTurn.utterance.utteranceId,
        witnessAnswerUtteranceId: aTurn.utterance.utteranceId,
        guidedPrompt: getGuidedApprenticeshipPromptForState(c),
      });
    } catch (err) {
      next(err);
    }
  });

  // Player Raises an Objection (Spoken or 1-Tap)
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
      });
      const body = Schema.parse(req.body);
      const reqEngine = req.header('X-Court-Engine') || null;
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      const targetUtt = body.targetUtteranceId
        ? c.courtTranscript.find((u) => u.utteranceId === body.targetUtteranceId)
        : [...c.courtTranscript].reverse().find((u) => u.speakerRole === 'OPPOSING_COUNSEL');

      const ruling = await adjudicateCourtroomObjection({
        casePublic: c,
        raisedBy: 'PLAYER',
        ground: body.ground as ObjectionGround,
        argument: body.argument,
        targetUtteranceText: targetUtt?.text || body.argument,
        examinationMode: c.activeExaminationMode === 'DIRECT' ? 'CROSS' : 'DIRECT',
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
      });
      const body = Schema.parse(req.body);
      const c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      const oppBrief = await defaultTruthVault.getOpposingBrief(c.caseId);
      const oppChallenge = oppBrief
        ? evaluateBoundedOpponentObjection({
            casePublic: c,
            brief: oppBrief,
            tenderedEvidenceId: body.evidenceId,
          })
        : null;

      const out = await defaultCourtEngine.tenderExhibitToCourt({
        caseId: c.caseId,
        evidenceId: body.evidenceId,
        tenderingSide: c.playerRole,
        foundationArgument: body.foundationArgument,
        challengedByOpponent: oppChallenge,
        ruling: oppChallenge ? 'EXCLUDED' : 'ADMITTED',
        rulingReason: oppChallenge
          ? oppChallenge.argument
          : 'Provenance and relevance established under Assize Code § 2 & § 3.',
      });

      res.json({
        exhibit: out.exhibit,
        challengedByOpponent: oppChallenge,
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
        audioBase64: z.string().min(16),
        mimeType: z.string().default('audio/webm'),
        caseId: z.string().optional(),
      });
      const body = Schema.parse(req.body);
      const reqEngine = resolveVoiceReasoningEngine(req.header('X-Court-Engine'));
      const fishKey = getProviderKey('FISH_API_KEY');
      const openAiKey = getProviderKey('OPENAI_API_KEY');

      const buf = Buffer.from(body.audioBase64, 'base64');
      const ext = body.mimeType.includes('mp4')
        ? 'm4a'
        : body.mimeType.includes('wav')
          ? 'wav'
          : 'webm';

      if (fishKey && (reqEngine === 'FISH_CLAUDE' || !openAiKey)) {
        const fishClient = new FishAudioClient({ apiKey: fishKey });
        const startMs = Date.now();
        const sttRes = await fishClient.speechToText.convert({
          audio: new File([buf], `speech.${ext}`, { type: body.mimeType }),
          model: SERVER_CONFIG.models.fishTranscribeModel,
          diarize: false,
          tag_audio_events: false,
        });
        await recordProviderUsage({
          caseId: body.caseId,
          provider: 'fish',
          operation: 'closing_speech_transcribe',
          model: SERVER_CONFIG.models.fishTranscribeModel,
          durationSec: Math.round(sttRes.duration || 0),
          estimatedCostUsd: Number((((sttRes.duration || 10) / 3600) * 0.06).toFixed(6)),
          latencyMs: Date.now() - startMs,
        });
        res.json({ text: (sttRes.text || '').trim() });
        return;
      }

      if (!openAiKey) {
        res.status(503).json({
          error: 'TRANSCRIBE_UNAVAILABLE',
          message:
            'Speech transcription credentials unavailable; use browser speech preview or text fallback.',
        });
        return;
      }

      const file = await toFile(buf, `speech.${ext}`, { type: body.mimeType });
      const client = new OpenAI({ apiKey: openAiKey, timeout: 60_000 });
      const startMs = Date.now();
      const tr = await client.audio.transcriptions.create({
        model: SERVER_CONFIG.models.transcribeModel,
        file,
      });

      await recordProviderUsage({
        caseId: body.caseId,
        provider: 'openai',
        operation: 'closing_speech_transcribe',
        model: SERVER_CONFIG.models.transcribeModel,
        estimatedCostUsd: 0.006,
        latencyMs: Date.now() - startMs,
      });

      res.json({ text: tr.text.trim() });
    } catch (err) {
      next(err);
    }
  });

  // Deliver Spoken Closing Argument (strictly recorded as ADVOCACY_NOT_EVIDENCE) + Opposing Spoken Reply
  app.post('/api/cases/:caseId/closing', async (req, res, next) => {
    try {
      const text = String(req.body?.transcript || '').trim();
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
        isAdvocacyOnly: true,
      });
      c = pTurn.caseState;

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

          const oppVoice = await synthesizeSpokenClip({
            caseId: c.caseId,
            text: oppClosing,
            voiceRole: 'OPPOSING_COUNSEL',
          });
          if (oppVoice.publicUrl) {
            c = await defaultCourtEngine.casesRepo.transact(c.caseId, (curr) => {
              if (!curr) throw new Error('Case missing');
              curr.opponentClosingAudioUrl = oppVoice.publicUrl;
              return { next: curr, result: curr };
            });
          }
        }
      }

      res.json({
        playerClosingUtteranceId: pTurn.utterance.utteranceId,
        caseData: c,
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

  // Request Blind Judicial Verdict (STRICTLY ANTHROPIC ONLY -> Commits & Locks VerdictLockedPublic!)
  app.post('/api/cases/:caseId/verdict', async (req, res, next) => {
    try {
      let c = await defaultCourtEngine.getCase(req.params.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');

      // Idempotent if already locked
      if (c.verdict && c.verdict.immutableLock) {
        res.json({
          verdict: c.verdict,
          caseData: c,
          guidedPrompt: getGuidedApprenticeshipPromptForState(c),
        });
        return;
      }

      c = await defaultCourtEngine.advanceStage(c.caseId, 'VERDICT_DELIBERATION');
      const judgeInput = buildJudgeSessionInput(c);

      // Deliberate strictly via Anthropic (`claude-sonnet-5-6`) — pauses with 503 if unavailable
      const decision = await renderBlindJudicialVerdict({
        caseId: c.caseId,
        judgeInput,
      });

      // Render spoken rendition of the ALREADY-COMMITTED decision text via Fish Audio (never alters reasoning!)
      const spoken = await synthesizeSpokenClip({
        caseId: c.caseId,
        text: `${decision.headlineSummary}. ${decision.fullWrittenJudgment}`,
        voiceRole: 'PRESIDING_JUDGE',
      });
      if (spoken.publicUrl) {
        decision.spokenAudioUrl = spoken.publicUrl;
      }

      const locked = await defaultCourtEngine.commitAndLockVerdict(c.caseId, decision);
      res.json({
        verdict: locked.lockedVerdict,
        caseData: locked.caseState,
        guidedPrompt: getGuidedApprenticeshipPromptForState(locked.caseState),
      });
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

  // Talking Avatar WebRTC Signaling Route (`LiveAvatarView` -> `liveAvatar.handleView`)
  app.post('/api/avatar/:voiceSessionId', async (req, res) => {
    const avatar = getActiveAvatarForWebRtc(req.params.voiceSessionId);
    if (!avatar) {
      res.status(404).json({ error: 'AVATAR_SESSION_NOT_FOUND' });
      return;
    }
    try {
      const answer = await avatar.handleView(req.body);
      res.json(answer);
    } catch (err) {
      res.status(503).json({
        error: 'AVATAR_WEBRTC_FAILED',
        message: err instanceof Error ? err.message : 'Avatar view negotiation failed',
      });
    }
  });

  // Direct GPT-Live-1.1 Browser WebRTC SDP Exchange Route (Optional low-latency audio-only WebRTC path)
  app.post('/api/live/webrtc', async (req, res, next) => {
    try {
      const Schema = z.object({
        caseId: z.string().min(2),
        characterId: z.string().min(2),
        sdp: z.string().min(20),
      });
      const body = Schema.parse(req.body);
      const openAiKey = getProviderKey('OPENAI_API_KEY');
      if (!openAiKey) {
        res.status(503).json({ error: 'OPENAI_UNAVAILABLE' });
        return;
      }

      const c = await defaultCourtEngine.getCase(body.caseId);
      if (!c) throw new LegalRuleError('CASE_NOT_FOUND', 'Case not found.');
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

  // Centralized Structured Error Handler (Never leaks stack traces or secrets)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (err instanceof SecurityIsolationViolationError) {
        res.status(403).json({ error: 'SECURITY_ISOLATION_VIOLATION', message: err.message });
        return;
      }
      if (err instanceof JudgeServiceUnavailableError) {
        res.status(503).json({
          error: 'JUDGE_ANTHROPIC_UNAVAILABLE',
          recoverable: true,
          message: err.message,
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
      console.error('[ServerError]', err instanceof Error ? err.message : 'Unknown error');
      res.status(500).json({
        error: 'INTERNAL_SERVER_ERROR',
        message: err instanceof Error ? err.message : 'Unexpected courtroom engine error.',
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
