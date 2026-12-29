/**
 * THE RECORD STANDS — GPT Thinking Provider, Role Isolation, Prompt Caching & Spend Cap Suite (M16)
 *
 * Verifies Request #44 requirements offline at $0.00 API spend:
 * 1. Blind GPT Judge (`gpt-judge.ts`) static import isolation, explicit GPT-6 prompt caching,
 *    admitted-only citation repair, and `JudgeServiceUnavailableError` on missing dedicated key.
 * 2. Per-case provider lock (`resolveCaseThinkingProvider`) & zero silent cross-provider fallback
 *    (legacy cases without `thinkingProvider` stay on `CLAUDE`; new `GPT` cases stay on `GPT`;
 *    missing/failing provider returns 503 without falling back or polluting transcripts).
 * 3. Admin-only `CLAUDE` vs `GPT` setting & player invisibility (`/api/dev/admin-settings` gated by
 *    `requireDeveloperSession`, zero `defaultThinkingProvider` exposure in `/api/health`, `/api/session`,
 *    or player-mode UI HTML).
 * 4. GPT-6 cached cost math (`0.05x` cached read, `1.25x` 30m cache write) and server-enforced
 *    daily spending limit (`HTTP 429 DAILY_SPEND_LIMIT_REACHED`).
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  SERVER_CONFIG,
  getAdminThinkingProvider,
  getDailySpendLimitUsd,
  resolveCaseThinkingProvider,
  setAdminThinkingProvider,
  setDailySpendLimitUsd,
} from '../server/config.js';
import {
  CaseProviderUnavailableError,
  DailySpendLimitExceededError,
  assertWithinDailySpendLimit,
  issueDeveloperSessionToken,
  recordProviderUsage,
} from '../server/security/session-auth.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { buildJudgeSessionInput } from '../server/domains/projections/case-projections.js';
import { JudgeServiceUnavailableError } from '../server/domains/judge/anthropic-judge.js';
import {
  clearGptJudgeOutboundAuditLog,
  getGptJudgeOutboundAuditLog,
  renderBlindGptJudicialVerdict,
} from '../server/domains/judge/gpt-judge.js';
import { askCharacterViaTextFallback } from '../server/domains/voice/live-voice-bridge.js';
import {
  buildSafeOpenAiPromptCacheKey,
  computeGptCachedCostUsd,
  normalizeStrictOpenAiJsonSchema,
} from '../server/domains/voice/gpt-nonjudge-client.js';
import { renderVaultAndDevSettingsBlock } from '../client/postcase-and-dev-ui.js';
import { renderPersistentCaseLibrary } from '../client/case-library-ui.js';
import { createAppServer } from '../server/index.js';
import {
  buildInventedMunicipalTenderCase,
  seedPortableFixtureToDir,
} from './fixtures/invented-trial-fixtures.js';

test('M16.1 — Blind GPT Judge static import isolation, GPT-6 explicit prompt caching, and citation repair', async () => {
  const gptJudgeSource = await fs.readFile(
    path.resolve('server/domains/judge/gpt-judge.ts'),
    'utf8'
  );

  // Strip comments and check actual import lines
  const importLines = gptJudgeSource
    .split('\n')
    .filter((line) => /^\s*import\b/.test(line))
    .join('\n');

  assert.ok(!/truth-vault/i.test(importLines), 'gpt-judge.ts must NEVER import truth-vault');
  assert.ok(!/umpire/i.test(importLines), 'gpt-judge.ts must NEVER import umpire');
  assert.ok(!/referee/i.test(importLines), 'gpt-judge.ts must NEVER import referee');
  assert.ok(!/opposition/i.test(importLines), 'gpt-judge.ts must NEVER import opposition');
  assert.ok(
    !/gpt-nonjudge-client/i.test(importLines),
    'gpt-judge.ts must NEVER share client state with gpt-nonjudge-client'
  );

  // Verify missing dedicated OpenAI key throws JudgeServiceUnavailableError (never switches to Claude)
  const caseData = buildInventedMunicipalTenderCase();
  caseData.dossier[0]!.exhibitStatus = 'ADMITTED';
  const judgeInput = buildJudgeSessionInput(caseData);

  await assert.rejects(
    () =>
      renderBlindGptJudicialVerdict({
        caseId: caseData.caseId,
        judgeInput,
        overrideApiKeyForTest: '',
      }),
    (err: unknown) => err instanceof JudgeServiceUnavailableError
  );

  // Verify explicit GPT-6 prompt caching parameters & automatic unadmitted citation repair
  clearGptJudgeOutboundAuditLog();
  const capturedParams: Array<Record<string, unknown>> = [];
  let callIndex = 0;

  const mockOpenAiJudge = {
    responses: {
      async create(reqParams: Record<string, unknown>) {
        capturedParams.push(reqParams);
        callIndex += 1;
        const badOrFixedCite =
          callIndex === 1 ? 'DOC-999-UNADMITTED' : judgeInput.validAdmittedExhibitIds[0]!;
        return {
          status: 'completed',
          output_text: JSON.stringify({
            verdict: 'NOT_GUILTY',
            burdenAndStandardApplied:
              'Under Assize Code § 1 the Crown must prove every element so the Court is sure on the admitted record.',
            headlineSummary:
              'The Crown has not proved beyond reasonable doubt that the Accused operated the device.',
            acceptedFacts: ['DOC-101 was admitted into the Court Record.'],
            unresolvedOrRejectedPoints: ['Operator identity at the material time remains unproved.'],
            evidentiaryWeightAnalysis: [
              {
                itemType: 'EXHIBIT',
                itemId: badOrFixedCite,
                significance: 'Establishes account configuration without proving operator identity.',
              },
            ],
            reasonsForOutcome: [
              'Concrete doubt remains on the second statutory element.',
              'Account configuration alone does not identify who operated the device.',
            ],
            fullWrittenJudgment:
              'Upon the admitted record alone, the Crown has failed to make me sure that the Accused disclosed the figure or acted corruptly in relation to the indictment. Verdict: Not Guilty.',
          }),
          usage: {
            input_tokens: 2400,
            output_tokens: 320,
            input_tokens_details: {
              cached_tokens: callIndex === 2 ? 2100 : 0,
              cache_write_tokens: callIndex === 1 ? 2100 : 0,
            },
          },
        };
      },
    },
  };

  const verdict = await renderBlindGptJudicialVerdict({
    caseId: caseData.caseId,
    judgeInput,
    openAiClientOverride: mockOpenAiJudge,
  });

  assert.equal(callIndex, 2, 'Citation validator must trigger repair call when unadmitted ID cited');
  assert.equal(verdict.provider, 'openai');
  assert.equal(verdict.model, 'gpt-6.2-sol');
  assert.equal(verdict.verdict, 'NOT_GUILTY');
  assert.equal(verdict.immutableLock, true);

  const firstCall = capturedParams[0]!;
  assert.equal(firstCall.model, 'gpt-6.2-sol');
  assert.deepEqual(firstCall.prompt_cache_options, { mode: 'implicit', ttl: '30m' });
  assert.ok(String(firstCall.prompt_cache_key).startsWith('trs:judge:'));
  const devMsg = (firstCall.input as Array<{ role: string; content: Array<Record<string, unknown>> }>)[0]!;
  assert.equal(devMsg.role, 'developer');
  assert.deepEqual(devMsg.content[0]?.prompt_cache_breakpoint, { mode: 'explicit' });
  assert.equal(getGptJudgeOutboundAuditLog().length, 1);
});

test('M16.2 — Per-case provider lock (Marchbank/legacy stays CLAUDE; new GPT stays GPT) & zero cross-provider fallback', async () => {
  const prevDefault = getAdminThinkingProvider();
  const prevTrsOai = process.env.TRS_OPENAI_API_KEY;
  const prevOai = process.env.OPENAI_API_KEY;
  const prevTrsAnth = process.env.TRS_ANTHROPIC_API_KEY;
  const prevAnth = process.env.ANTHROPIC_API_KEY;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m16-lock-'));
  try {
    // 1. Even when Admin switches default to GPT, pre-existing cases without thinkingProvider (like R v. Marchbank) stay on CLAUDE
    setAdminThinkingProvider('GPT');
    assert.equal(resolveCaseThinkingProvider({}), 'CLAUDE');
    assert.equal(resolveCaseThinkingProvider(null), 'CLAUDE');
    assert.equal(resolveCaseThinkingProvider({ thinkingProvider: 'CLAUDE' }), 'CLAUDE');
    assert.equal(resolveCaseThinkingProvider({ thinkingProvider: 'GPT' }), 'GPT');

    // 2. And when Admin switches default back to CLAUDE, a GPT case stays locked to GPT
    setAdminThinkingProvider('CLAUDE');
    assert.equal(resolveCaseThinkingProvider({ thinkingProvider: 'GPT' }), 'GPT');

    // 3. Seed a GPT-locked case, remove OpenAI key while keeping Anthropic key present ->
    // MUST throw CaseProviderUnavailableError('GPT') and NEVER fall back to Claude or write an orphaned question!
    const seeded = await seedPortableFixtureToDir(tmpDir, 'm16_gpt_locked_case');
    const courtEngine = createCourtEngine(tmpDir);
    const truthVault = createTruthVaultRepositories(tmpDir);

    await courtEngine.casesRepo.transact(seeded.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'GPT';
      curr.currentStage = 'PREPARATION';
      curr.interviews = [];
      return { next: curr, result: curr };
    });

    delete process.env.TRS_OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    process.env.TRS_ANTHROPIC_API_KEY = 'sk-ant-present-must-not-be-used';

    const targetChar = seeded.casePublic.cast.find((c) => c.canInterviewPreTrial)!;
    await assert.rejects(
      () =>
        askCharacterViaTextFallback({
          caseId: seeded.casePublic.caseId,
          characterId: targetChar.characterId,
          playerId: 'player_test_lock',
          questionText: 'Did you unlock the tablet that evening?',
          courtEngine,
          truthVault,
        }),
      (err: unknown) =>
        err instanceof CaseProviderUnavailableError && err.provider === 'GPT' && err.statusCode === 503
    );

    const reloaded = await courtEngine.getCase(seeded.casePublic.caseId);
    const recordedInterviewUtterances =
      reloaded?.interviews.flatMap((iv) => iv.utterances).length ?? 0;
    assert.equal(
      recordedInterviewUtterances,
      0,
      'Failed provider pre-check must not leave an orphaned player question in the interview transcript'
    );
  } finally {
    setAdminThinkingProvider(prevDefault);
    if (prevTrsOai !== undefined) process.env.TRS_OPENAI_API_KEY = prevTrsOai;
    else delete process.env.TRS_OPENAI_API_KEY;
    if (prevOai !== undefined) process.env.OPENAI_API_KEY = prevOai;
    else delete process.env.OPENAI_API_KEY;
    if (prevTrsAnth !== undefined) process.env.TRS_ANTHROPIC_API_KEY = prevTrsAnth;
    else delete process.env.TRS_ANTHROPIC_API_KEY;
    if (prevAnth !== undefined) process.env.ANTHROPIC_API_KEY = prevAnth;
    else delete process.env.ANTHROPIC_API_KEY;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M16.3 — Admin-only CLAUDE/GPT setting protection & complete invisibility to ordinary players', async () => {
  const prevDefault = getAdminThinkingProvider();
  const prevLimit = getDailySpendLimitUsd();
  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Ordinary player health & session responses NEVER expose defaultThinkingProvider or adminSettings
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthRes.status, 200);
    assert.equal('defaultThinkingProvider' in healthJson, false);
    assert.equal('adminSettings' in healthJson, false);

    const sessRes = await fetch(`${baseUrl}/api/session`);
    const sessToken = sessRes.headers.get('X-Court-Session-Issued') || '';
    const sessJson = (await sessRes.json()) as Record<string, unknown>;
    assert.equal(sessRes.status, 200);
    assert.equal('defaultThinkingProvider' in sessJson, false);
    assert.equal('adminSettings' in sessJson, false);

    // 2. Ordinary player attempting to read or mutate /api/dev/admin-settings gets HTTP 403
    const forbiddenGet = await fetch(`${baseUrl}/api/dev/admin-settings`, {
      headers: { 'X-Court-Session': sessToken },
    });
    assert.equal(forbiddenGet.status, 403);

    const forbiddenPost = await fetch(`${baseUrl}/api/dev/admin-settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': sessToken,
      },
      body: JSON.stringify({ defaultThinkingProvider: 'CLAUDE' }),
    });
    assert.equal(forbiddenPost.status, 403);

    // 3. Authorized Developer/Admin can read and toggle CLAUDE <-> GPT & Daily Spend Limit
    const playerId = String(sessJson.playerId);
    const devToken = issueDeveloperSessionToken(playerId);

    const adminGet = await fetch(`${baseUrl}/api/dev/admin-settings`, {
      headers: {
        'X-Court-Session': sessToken,
        'X-Court-Dev-Token': devToken,
      },
    });
    assert.equal(adminGet.status, 200);
    const adminGetJson = (await adminGet.json()) as {
      adminSettings: {
        defaultThinkingProvider: string;
        dailySpendLimitUsd: number;
        modelsByProvider: {
          GPT: { strongModel: string; fastWitnessModel: string };
          CLAUDE: { strongModel: string; fastWitnessModel: string };
        };
      };
    };
    assert.equal(adminGetJson.adminSettings.modelsByProvider.GPT.strongModel, 'gpt-6.2-sol');
    assert.equal(adminGetJson.adminSettings.modelsByProvider.GPT.fastWitnessModel, 'gpt-6.1-terra');

    const adminPost = await fetch(`${baseUrl}/api/dev/admin-settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': sessToken,
        'X-Court-Dev-Token': devToken,
      },
      body: JSON.stringify({ defaultThinkingProvider: 'GPT', dailySpendLimitUsd: 12 }),
    });
    assert.equal(adminPost.status, 200);
    const adminPostJson = (await adminPost.json()) as {
      ok: boolean;
      adminSettings: { defaultThinkingProvider: string; dailySpendLimitUsd: number };
    };
    assert.equal(adminPostJson.ok, true);
    assert.equal(adminPostJson.adminSettings.defaultThinkingProvider, 'GPT');
    assert.equal(adminPostJson.adminSettings.dailySpendLimitUsd, 12);

    // 4. Player-facing HTML renderers hide provider/engine pickers completely when devAuthorized === false
    const playerSettingsHtml = renderVaultAndDevSettingsBlock({
      devAuthorized: false,
      devPanelVisible: false,
      vaultStatus: null,
      usage: null,
      lastKeyVerifyReport: null,
    });
    assert.ok(!playerSettingsHtml.includes('data-admin-provider-pick'));
    assert.ok(!playerSettingsHtml.includes('gpt-6.2-sol'));
    assert.ok(!playerSettingsHtml.includes('claude-sonnet-5-6'));

    const playerLibraryHtml = renderPersistentCaseLibrary({
      account: null,
      history: [],
      activeJob: null,
      activeLibraryTab: 'NEW_CASE',
      recoverDrawerOpen: false,
      recoverCodeDraft: '',
      selectedNewGameRole: 'AUTO',
      selectedEngine: 'FISH_CLAUDE',
    });
    assert.ok(!playerLibraryHtml.includes('data-engine-pick'));
    assert.ok(!playerLibraryHtml.includes('Fish Live 3 + Claude'));
    assert.ok(!playerLibraryHtml.includes('OpenAI GPT-Live-1.1'));

    // Whereas authorized Admin sees the 1-tap GPT / Claude switch & daily spend limit
    const adminSettingsHtml = renderVaultAndDevSettingsBlock({
      devAuthorized: true,
      devPanelVisible: true,
      vaultStatus: null,
      usage: null,
      lastKeyVerifyReport: null,
      adminSettings: adminGetJson.adminSettings as never,
      currentCaseProvider: 'GPT',
    });
    assert.ok(adminSettingsHtml.includes('data-admin-provider-pick="GPT"'));
    assert.ok(adminSettingsHtml.includes('data-admin-provider-pick="CLAUDE"'));
    assert.ok(adminSettingsHtml.includes('input-admin-daily-limit'));
  } finally {
    setAdminThinkingProvider(prevDefault);
    setDailySpendLimitUsd(prevLimit);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('M16.4 — GPT-6 prompt cache cost math (95% read discount), strict JSON schema normalizer, and daily spend cap (HTTP 429)', async () => {
  // 1. Verify GPT-6 cached cost math:
  // gpt-6.1-terra ($1/MTok in, $5/MTok out): 10,000 input tokens with 9,000 cached ($0.05/MTok) + 1,000 uncached ($1/MTok) + 200 output ($5/MTok)
  // = (9000 * 0.05 + 1000 * 1.0 + 200 * 5.0) / 1_000_000 = (450 + 1000 + 1000) / 1_000_000 = $0.00245
  const terraCachedCost = computeGptCachedCostUsd({
    model: SERVER_CONFIG.models.gptFastWitnessModel,
    inputTokens: 10_000,
    cachedTokens: 9_000,
    cacheWriteTokens: 0,
    outputTokens: 200,
  });
  assert.equal(terraCachedCost, 0.00245);

  // 2. Verify OpenAI strict JSON schema normalizer adds required + additionalProperties: false recursively
  const normalized = normalizeStrictOpenAiJsonSchema({
    type: 'object',
    properties: {
      headline: { type: 'string' },
      optionalNote: { type: 'string' },
    },
    required: ['headline'],
  });
  assert.equal(normalized.additionalProperties, false);
  assert.deepEqual(normalized.required, ['headline', 'optionalNote']);
  const optProp = (normalized.properties as Record<string, { type: unknown }>).optionalNote;
  assert.deepEqual(optProp?.type, ['string', 'null']);

  // 2b. Verify OpenAI 64-char prompt_cache_key clamp
  const longKey = buildSafeOpenAiPromptCacheKey(
    'trs:text:case_gpt_throwaway_trial_01:opposing_closing_speech_repair'
  );
  assert.ok(longKey.length <= 64, `Expected prompt_cache_key <= 64 chars, got ${longKey.length}`);
  assert.equal(
    longKey,
    buildSafeOpenAiPromptCacheKey(
      'trs:text:case_gpt_throwaway_trial_01:opposing_closing_speech_repair'
    )
  );

  // 3. Verify daily spending cap blocks when today's recorded usage reaches dailySpendLimitUsd, and unblocks when raised
  const prevLimit = getDailySpendLimitUsd();
  try {
    await recordProviderUsage({
      caseId: 'case_live_spend_cap_unit_check',
      provider: 'openai',
      operation: 'unit_test_synthetic_ledger_entry',
      model: 'gpt-6.1-terra',
      inputTokens: 100,
      outputTokens: 50,
      estimatedCostUsd: 0.25,
      latencyMs: 10,
    });

    setDailySpendLimitUsd(0.1);
    await assert.rejects(
      () => assertWithinDailySpendLimit(),
      (err: unknown) => err instanceof DailySpendLimitExceededError && err.statusCode === 429
    );

    setDailySpendLimitUsd(25);
    await assert.doesNotReject(() => assertWithinDailySpendLimit());
  } finally {
    setDailySpendLimitUsd(prevLimit);
  }
});
