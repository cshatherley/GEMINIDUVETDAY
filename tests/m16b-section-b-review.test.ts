/**
 * THE RECORD STANDS — Claude Section B Review Regression Suite (B1–B7 + A1-GPT)
 *
 * Every test in this suite is verified to FAIL on merge commit 9c390ee (feat/gpt-thinking-provider
 * @ 698d037 + Section A) BEFORE Section B fixes are applied, and PASS afterwards at $0.00 API spend.
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import * as configMod from '../server/config.js';
import * as sessionAuthMod from '../server/security/session-auth.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { buildJudgeSessionInput } from '../server/domains/projections/case-projections.js';
import { renderBlindGptJudicialVerdict } from '../server/domains/judge/gpt-judge.js';
import {
  generateOpposingClosingSpeech,
  generateOpposingExaminationAction,
  generateOpposingOpeningAddress,
} from '../server/domains/opposition/opposing-counsel.js';
import {
  generateScopedVisualAsset,
  synthesizeSpokenClip,
} from '../server/domains/umpire/media-pipeline.js';
import { callGptNonJudgeJson } from '../server/domains/voice/gpt-nonjudge-client.js';
import {
  encodeMonoPcm16ToWav,
  transcribeCourtroomAudio,
} from '../server/domains/voice/stt-transcriber.js';
import { renderVaultAndDevSettingsBlock } from '../client/postcase-and-dev-ui.js';
import { formatJudgmentAndVerdictForCopy } from '../client/copy-utils.js';
import { createAppServer } from '../server/index.js';
import type { CasePublic } from '../src/shared/types.js';
import {
  buildInventedHarbourArsonCase,
  buildInventedPausedTrialFixture,
  seedPortableFixtureToDir,
} from './fixtures/invented-trial-fixtures.js';

const execFileAsync = promisify(execFile);

async function addCaseToExistingDir(targetDir: string, testCaseId: string) {
  const engine = createCourtEngine(targetDir);
  const vault = createTruthVaultRepositories(targetDir);
  const bundle = buildInventedPausedTrialFixture(testCaseId);
  const { truthHash: _th, sealedAt: _sa, ...truthRest } = bundle.truth;
  const sealedTruth = await vault.sealCanonicalTruth(truthRest);
  bundle.truth = sealedTruth;
  bundle.casePublic.truthHashCommitment = sealedTruth.truthHash;
  await engine.casesRepo.put(testCaseId, bundle.casePublic);
  await vault.saveOpposingBrief(bundle.opposingBrief);
  for (const pk of bundle.personas) {
    await vault.savePersonaKnowledge(pk);
  }
  return bundle;
}

async function startLocalJsonServer(
  handler: (
    req: http.IncomingMessage,
    bodyText: string,
    res: http.ServerResponse
  ) => void | Promise<void>
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyText = Buffer.concat(chunks).toString('utf8');
      void Promise.resolve(handler(req, bodyText, res)).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(err) }));
      });
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

// ============================================================================
// B1 (+ A1-GPT): Default Thinking Provider MUST be CLAUDE (server + admin UI fallback),
// and GPT Crown prompts never receive private Defence INT-* interviews
// ============================================================================
test('B1 — Default thinking provider is CLAUDE with no env/saved setting (server + admin UI fallback), and GPT Crown prompts never leak private INT-* interviews', async () => {
  const freshDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-b1-default-'));
  try {
    // 1. Fresh child process with DEFAULT_THINKING_PROVIDER unset and empty DATA_DIR
    const cleanEnv: NodeJS.ProcessEnv = {
      ...process.env,
      TRS_DISABLE_FIRESTORE: '1',
      DATA_DIR: freshDir,
    };
    delete cleanEnv.DEFAULT_THINKING_PROVIDER;

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `
        import { getAdminThinkingProvider } from './server/config.ts';
        import { getAdminRuntimeSettingsPublic, loadEncryptedRuntimeKeysOnBoot } from './server/security/session-auth.ts';
        const initial = getAdminThinkingProvider();
        await loadEncryptedRuntimeKeysOnBoot();
        const afterBoot = getAdminThinkingProvider();
        const pub = await getAdminRuntimeSettingsPublic();
        process.stdout.write(JSON.stringify({ initial, afterBoot, pubDefault: pub.defaultThinkingProvider }));
        `,
      ],
      { cwd: process.cwd(), env: cleanEnv }
    );
    const parsed = JSON.parse(stdout.trim()) as {
      initial: string;
      afterBoot: string;
      pubDefault: string;
    };
    assert.equal(parsed.initial, 'CLAUDE', 'Server default without env must be CLAUDE');
    assert.equal(parsed.afterBoot, 'CLAUDE', 'Server default after boot with no saved setting must be CLAUDE');
    assert.equal(parsed.pubDefault, 'CLAUDE', 'Admin runtime settings default must be CLAUDE');

    // 2. Admin UI panel fallback when adminSettings is null/undefined MUST also be CLAUDE
    const fallbackHtml = renderVaultAndDevSettingsBlock({
      devAuthorized: true,
      devPanelVisible: true,
      vaultStatus: null,
      usage: null,
      lastKeyVerifyReport: null,
      adminSettings: null,
    });
    assert.ok(
      fallbackHtml.includes('ADMIN · CLAUDE'),
      'Admin panel fallback badge must default to CLAUDE when adminSettings is null'
    );
    assert.ok(!fallbackHtml.includes('ADMIN · GPT'));

    // 3. A1-GPT: Verify GPT-pinned case never leaks private INT-101 names/phrases/IDs into any Crown prompt
    const capturedGptBodies: string[] = [];
    let closingCallIdx = 0;
    const mockOai = await startLocalJsonServer((req, bodyText, res) => {
      capturedGptBodies.push(bodyText);
      if (req.url?.includes('/responses')) {
        const isJsonMode = bodyText.includes('"json_schema"') || bodyText.includes('"json_object"');
        let outText =
          'May it please My Lady. On 3 November 2026, DOC-201 places the keycard entry at 23:18. The Crown invites a verdict of Guilty.';
        if (isJsonMode) {
          outText = JSON.stringify({
            spokenQuestion: 'What time did the crane yard gate close on 3 November?',
            putExhibitIdToWitness: null,
            tenderEvidenceId: null,
            tenderFoundation: null,
            concludePhase: false,
          });
        } else if (bodyText.includes('admittedExhibitsOnly')) {
          closingCallIdx += 1;
          outText =
            closingCallIdx === 1
              ? 'My Lady, as DOC-207 proves, the £25,000 locker demand establishes motive. Return Guilty.'
              : 'My Lady, DOC-201 establishes that Shed 4 was opened at 20:15 on 4 September 2026. Return Guilty.';
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `resp_b1_${capturedGptBodies.length}`,
            status: 'completed',
            output_text: outText,
            usage: { input_tokens: 400, output_tokens: 60 },
          })
        );
        return;
      }
      res.writeHead(404).end();
    });

    const prevOaiUrl = process.env.OPENAI_BASE_URL;
    const prevOaiKey = process.env.OPENAI_API_KEY;
    try {
      process.env.OPENAI_BASE_URL = `${mockOai.baseUrl}/v1`;
      process.env.OPENAI_API_KEY = 'sk-test-local-gpt-a1';

      const gptCase = buildInventedHarbourArsonCase();
      gptCase.thinkingProvider = 'GPT';
      gptCase.dossier[0]!.exhibitStatus = 'ADMITTED';
      gptCase.dossier.push({
        evidenceId: 'INT-101',
        title: 'Pre-Trial Interview Record: Elena Ashworth',
        category: 'INTERVIEW_TRANSCRIPTS',
        receivedStage: 'PRE_TRIAL_INTERVIEW',
        sourceAttribution: 'Private Defence Chambers Note',
        provenanceSummary: 'Confidential Client Interview',
        documentDate: '19 November 2026',
        summary: 'I was with Dominic Farrow at Saltmarsh Cottage until midnight.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Confidential Client Interview INT-101',
            body: 'Defence Counsel: Where were you?\nElena Ashworth: I was with Dominic Farrow at Saltmarsh Cottage on Briarwood Lane and transferred £19,750.',
          },
        ],
        authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
        authenticatingCharacterIds: ['char_accused'],
        exhibitStatus: 'DISCLOSED_FILE',
      });

      const brief = buildInventedPausedTrialFixture('b1_brief_template').opposingBrief;

      await generateOpposingOpeningAddress(gptCase, brief);
      await generateOpposingExaminationAction({
        casePublic: gptCase,
        brief,
        activeWitnessName: 'Callum Reid',
        activeWitnessRole: 'Watchman',
        mode: 'DIRECT',
        questionIndexInPhase: 0,
      });
      await generateOpposingClosingSpeech(gptCase, brief);

      assert.equal(closingCallIdx, 2, 'Expected 1 closing rewrite on GPT case');
      for (const rawReq of capturedGptBodies) {
        for (const secret of ['INT-101', 'Dominic Farrow', 'Saltmarsh Cottage', '19,750']) {
          assert.ok(!rawReq.includes(secret), `GPT Crown prompt leaked "${secret}"`);
        }
      }
    } finally {
      if (prevOaiUrl === undefined) delete process.env.OPENAI_BASE_URL;
      else process.env.OPENAI_BASE_URL = prevOaiUrl;
      if (prevOaiKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOaiKey;
      await mockOai.close();
    }
  } finally {
    await fs.rm(freshDir, { recursive: true, force: true });
  }
});

// ============================================================================
// B2: Dedicated provider key lookup accepts plain ANTHROPIC_API_KEY / OPENAI_API_KEY
// on Cloud Run (K_SERVICE set), and startup key diagnostics report names without values
// ============================================================================
test('B2 — getDedicatedGameProviderKey accepts plain ANTHROPIC_API_KEY and OPENAI_API_KEY on Cloud Run (K_SERVICE set) and startup diagnostics name missing keys without values', () => {
  const savedEnv = {
    K_SERVICE: process.env.K_SERVICE,
    TRS_DISABLE_FIRESTORE: process.env.TRS_DISABLE_FIRESTORE,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    TRS_ANTHROPIC_API_KEY: process.env.TRS_ANTHROPIC_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    TRS_OPENAI_API_KEY: process.env.TRS_OPENAI_API_KEY,
    FISH_API_KEY: process.env.FISH_API_KEY,
    TRS_FISH_API_KEY: process.env.TRS_FISH_API_KEY,
    ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
  };

  try {
    configMod.setRuntimeVaultKeys({
      ANTHROPIC_API_KEY: '',
      OPENAI_API_KEY: '',
      FISH_API_KEY: '',
    });
    process.env.K_SERVICE = 'the-record-stands';
    delete process.env.TRS_DISABLE_FIRESTORE;
    delete process.env.TRS_ANTHROPIC_API_KEY;
    delete process.env.TRS_OPENAI_API_KEY;
    delete process.env.TRS_FISH_API_KEY;
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.OPENAI_BASE_URL;

    process.env.ANTHROPIC_API_KEY = 'sk-ant-plain-cloudrun-env-key';
    process.env.OPENAI_API_KEY = 'sk-proj-plain-cloudrun-env-key';
    delete process.env.FISH_API_KEY;

    assert.equal(
      configMod.getDedicatedGameProviderKey('ANTHROPIC_API_KEY'),
      'sk-ant-plain-cloudrun-env-key',
      'Must accept plain ANTHROPIC_API_KEY on Cloud Run when vault/TRS_* are absent'
    );
    assert.equal(
      configMod.getDedicatedGameProviderKey('OPENAI_API_KEY'),
      'sk-proj-plain-cloudrun-env-key',
      'Must accept plain OPENAI_API_KEY on Cloud Run when vault/TRS_* are absent'
    );

    const inspectFn = (
      configMod as unknown as {
        inspectStartupProviderKeyStatus?: () => {
          configuredKeys: string[];
          missingKeys: string[];
          summaryMessage: string;
        };
      }
    ).inspectStartupProviderKeyStatus;
    assert.equal(
      typeof inspectFn,
      'function',
      'Expected inspectStartupProviderKeyStatus() helper to be exported from server/config.ts'
    );
    const report = inspectFn!();
    assert.ok(report.configuredKeys.includes('ANTHROPIC_API_KEY'));
    assert.ok(report.configuredKeys.includes('OPENAI_API_KEY'));
    assert.ok(report.missingKeys.includes('FISH_API_KEY'));
    assert.ok(!report.summaryMessage.includes('sk-ant-plain'));
    assert.ok(!report.summaryMessage.includes('sk-proj-plain'));
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

// ============================================================================
// B3: Empty reply, model refusal, and incomplete reply retry once on same provider,
// return recoverable 503, and NEVER save a canned observation as witness testimony
// ============================================================================
test('B3 — Empty reply, refusal, and cut-off empty reply retry once on same provider, return recoverable 503, and add ZERO canned witness testimony (GPT + Claude)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-b3-witness-'));
  let gptMode: 'EMPTY' | 'REFUSAL' | 'INCOMPLETE' | 'EMPTY_THEN_GOOD' = 'EMPTY';
  let claudeMode: 'EMPTY' | 'REFUSAL' | 'INCOMPLETE' = 'EMPTY';
  let gptCalls = 0;
  let claudeCalls = 0;

  const mockServers = await startLocalJsonServer((req, bodyText, res) => {
    if (req.url?.includes('/responses')) {
      gptCalls += 1;
      if (bodyText.includes('"opposing_exam_turn"')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `resp_opp_q_${gptCalls}`,
            status: 'completed',
            output_text: JSON.stringify({
              spokenQuestion: 'Where were you standing at twenty-two hundred hours?',
              putExhibitIdToWitness: null,
              tenderEvidenceId: null,
              tenderFoundation: null,
              concludePhase: false,
            }),
            usage: { input_tokens: 200, output_tokens: 30 },
          })
        );
        return;
      }
      if (gptMode === 'EMPTY_THEN_GOOD' && gptCalls >= 2) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `resp_ok_${gptCalls}`,
            status: 'completed',
            output_text: 'I remained at the lodge counter until half past ten.',
            usage: { input_tokens: 180, output_tokens: 18 },
          })
        );
        return;
      }
      const payload =
        gptMode === 'REFUSAL'
          ? {
              id: `resp_ref_${gptCalls}`,
              status: 'completed',
              output_text: '',
              output: [
                {
                  type: 'message',
                  content: [{ type: 'refusal', refusal: 'I cannot comply with that request.' }],
                },
              ],
              usage: { input_tokens: 150, output_tokens: 10 },
            }
          : gptMode === 'INCOMPLETE'
            ? {
                id: `resp_inc_${gptCalls}`,
                status: 'incomplete',
                incomplete_details: { reason: 'max_output_tokens' },
                output_text: 'I went down to the cor',
                usage: { input_tokens: 150, output_tokens: 12 },
              }
            : {
                id: `resp_emp_${gptCalls}`,
                status: 'completed',
                output_text: '',
                usage: { input_tokens: 150, output_tokens: 0 },
              };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }

    if (req.url?.includes('/messages')) {
      claudeCalls += 1;
      const payload =
        claudeMode === 'REFUSAL'
          ? {
              id: `msg_ref_${claudeCalls}`,
              type: 'message',
              role: 'assistant',
              model: 'claude-haiku-5-5',
              stop_reason: 'refusal',
              content: [],
              usage: { input_tokens: 140, output_tokens: 5 },
            }
          : claudeMode === 'INCOMPLETE'
            ? {
                id: `msg_inc_${claudeCalls}`,
                type: 'message',
                role: 'assistant',
                model: 'claude-haiku-5-5',
                stop_reason: 'max_tokens',
                content: [{ type: 'text', text: 'I only looked at the ledg' }],
                usage: { input_tokens: 140, output_tokens: 10 },
              }
            : {
                id: `msg_emp_${claudeCalls}`,
                type: 'message',
                role: 'assistant',
                model: 'claude-haiku-5-5',
                stop_reason: 'end_turn',
                content: [],
                usage: { input_tokens: 140, output_tokens: 0 },
              };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    res.writeHead(404).end();
  });

  const prevEnv = {
    DATA_DIR: process.env.DATA_DIR,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  };

  const prevConfigDataDir = configMod.SERVER_CONFIG.dataDir;
  let appSrv: Awaited<ReturnType<typeof createAppServer>> | null = null;
  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.OPENAI_BASE_URL = `${mockServers.baseUrl}/v1`;
    process.env.OPENAI_API_KEY = 'sk-test-b3-oai';
    process.env.ANTHROPIC_BASE_URL = mockServers.baseUrl;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-b3';

    const gptSeed = await seedPortableFixtureToDir(tmpDir, 'b3_gpt_case');
    const claudeSeed = await addCaseToExistingDir(tmpDir, 'b3_claude_case');
    const ce = createCourtEngine(tmpDir);

    const gptWit = gptSeed.casePublic.cast.find((c) => c.courtRole === 'PROSECUTION_WITNESS')!;
    const claudeWit = claudeSeed.casePublic.cast.find((c) => c.courtRole === 'PROSECUTION_WITNESS')!;

    await ce.casesRepo.transact(gptSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'GPT';
      curr.currentStage = 'TRIAL_PROSECUTION_CASE';
      curr.openingDeliveredByPlayer = true;
      curr.openingDeliveredByOpponent = true;
      curr.activeWitnessId = gptWit.characterId;
      curr.activeExaminationMode = 'CROSS';
      curr.courtTranscript = [];
      curr.trialState = {
        crownOpeningPresented: true,
        defenceOpeningPresented: true,
        prosecutionWitnessIdsCalled: [gptWit.characterId],
        defenceWitnessIdsCalled: [],
        prosecutionCaseRested: false,
        defenceCaseRested: false,
        witnessCallingParty: 'PROSECUTION',
        directQuestionsAskedForActiveWitness: 1,
        crossQuestionsAskedForActiveWitness: 0,
        reExamQuestionsAskedForActiveWitness: 0,
        shownInCourtEvidenceIds: [],
      };
      return { next: curr, result: curr };
    });

    await ce.casesRepo.transact(claudeSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'CLAUDE';
      curr.currentStage = 'TRIAL_PROSECUTION_CASE';
      curr.openingDeliveredByPlayer = true;
      curr.openingDeliveredByOpponent = true;
      curr.activeWitnessId = claudeWit.characterId;
      curr.activeExaminationMode = 'CROSS';
      curr.courtTranscript = [];
      curr.trialState = {
        crownOpeningPresented: true,
        defenceOpeningPresented: true,
        prosecutionWitnessIdsCalled: [claudeWit.characterId],
        defenceWitnessIdsCalled: [],
        prosecutionCaseRested: false,
        defenceCaseRested: false,
        witnessCallingParty: 'PROSECUTION',
        directQuestionsAskedForActiveWitness: 1,
        crossQuestionsAskedForActiveWitness: 0,
        reExamQuestionsAskedForActiveWitness: 0,
        shownInCourtEvidenceIds: [],
      };
      return { next: curr, result: curr };
    });

    appSrv = await createAppServer({ dataDir: tmpDir });
    await new Promise<void>((resolve) => appSrv!.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (appSrv.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const sessRes = await fetch(`${base}/api/session`);
    const sessToken = sessRes.headers.get('X-Court-Session-Issued') || '';

    for (const mode of ['EMPTY', 'REFUSAL', 'INCOMPLETE'] as const) {
      gptMode = mode;
      gptCalls = 0;
      claudeCalls = 0;
      const r = await fetch(`${base}/api/cases/${gptSeed.casePublic.caseId}/ask-text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({
          characterId: gptWit.characterId,
          questionText: `Question under GPT ${mode}?`,
        }),
      });
      assert.equal(r.status, 503, `GPT witness ${mode} must return recoverable 503, got ${r.status}`);
      assert.ok(gptCalls >= 2, `GPT witness ${mode} must retry once before failing (got ${gptCalls})`);
      assert.equal(claudeCalls, 0, 'GPT case must never touch Claude');

      const afterCase = await ce.getCase(gptSeed.casePublic.caseId);
      const witTurns = (afterCase?.courtTranscript || []).filter(
        (u) => u.speakerId === gptWit.characterId
      );
      assert.equal(witTurns.length, 0, `GPT ${mode} must save ZERO witness testimony turns`);
    }

    // Also test opponent examination step on GPT witness returning EMPTY -> 503 and ZERO canned testimony
    await ce.casesRepo.transact(gptSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.activeExaminationMode = 'DIRECT';
      return { next: curr, result: curr };
    });
    gptMode = 'EMPTY';
    gptCalls = 0;
    const oppStepRes = await fetch(
      `${base}/api/cases/${gptSeed.casePublic.caseId}/opponent-trial-step`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({ skipTts: true }),
      }
    );
    assert.equal(oppStepRes.status, 503, 'Opponent exam with empty witness reply must return 503');
    const afterOppFail = await ce.getCase(gptSeed.casePublic.caseId);
    const cannedOppWitTurns = (afterOppFail?.courtTranscript || []).filter(
      (u) => u.speakerId === gptWit.characterId
    );
    assert.equal(cannedOppWitTurns.length, 0, 'Opponent exam must NEVER save canned witness observation');

    // Test transient EMPTY_THEN_GOOD succeeds on retry
    await ce.casesRepo.transact(gptSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.activeExaminationMode = 'CROSS';
      return { next: curr, result: curr };
    });
    gptMode = 'EMPTY_THEN_GOOD';
    gptCalls = 0;
    const okRes = await fetch(`${base}/api/cases/${gptSeed.casePublic.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        characterId: gptWit.characterId,
        questionText: 'Where did you remain until half past ten?',
      }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(gptCalls, 2);

    // Test Claude EMPTY, REFUSAL, and INCOMPLETE
    for (const mode of ['EMPTY', 'REFUSAL', 'INCOMPLETE'] as const) {
      claudeMode = mode;
      claudeCalls = 0;
      gptCalls = 0;
      const r = await fetch(`${base}/api/cases/${claudeSeed.casePublic.caseId}/ask-text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({
          characterId: claudeWit.characterId,
          questionText: `Question under Claude ${mode}?`,
        }),
      });
      assert.equal(r.status, 503, `Claude witness ${mode} must return recoverable 503, got ${r.status}`);
      assert.ok(claudeCalls >= 2, `Claude witness ${mode} must retry once (got ${claudeCalls})`);
      assert.equal(gptCalls, 0, 'Claude case must never touch GPT');

      const afterClaude = await ce.getCase(claudeSeed.casePublic.caseId);
      const witTurns = (afterClaude?.courtTranscript || []).filter(
        (u) => u.speakerId === claudeWit.characterId
      );
      assert.equal(witTurns.length, 0, `Claude ${mode} must save ZERO witness testimony turns`);
    }
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevConfigDataDir;
    if (appSrv) await new Promise<void>((resolve) => appSrv!.server.close(() => resolve()));
    await mockServers.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// B4: Mentor, Objection Rulings, and Crown Questions retry once on SAME provider
// (with raised GPT max_output_tokens) and fall back to built-in deterministic answers
// ============================================================================
test('B4 — Mentor, Objection Rulings, and Opposing Questions retry once on same provider (with raised GPT token limits) and use built-in fallbacks instead of HTTP 500', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-b4-fallbacks-'));
  const prevConfigDataDir = configMod.SERVER_CONFIG.dataDir;
  let gptScenario: 'BAD_THEN_GOOD' | 'BAD_BAD' = 'BAD_THEN_GOOD';
  let claudeScenario: 'BAD_THEN_GOOD' | 'BAD_BAD' = 'BAD_THEN_GOOD';
  let gptCalls = 0;
  let claudeCalls = 0;
  const gptMaxTokensSeen: number[] = [];

  const mockServers = await startLocalJsonServer((req, bodyText, res) => {
    if (req.url?.includes('/responses')) {
      gptCalls += 1;
      const parsedReq = JSON.parse(bodyText) as { max_output_tokens?: number };
      if (typeof parsedReq.max_output_tokens === 'number') {
        gptMaxTokensSeen.push(parsedReq.max_output_tokens);
      }

      // Let witness answers succeed cleanly when testing opposing examination action
      if (bodyText.includes('witness_court_answer_to_opponent') || !bodyText.includes('"format"')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `resp_wit_${gptCalls}`,
            status: 'completed',
            output_text: 'I checked the signing book myself at nine-thirty.',
            usage: { input_tokens: 180, output_tokens: 15 },
          })
        );
        return;
      }

      const failThisCall =
        gptScenario === 'BAD_BAD' || (gptScenario === 'BAD_THEN_GOOD' && gptCalls === 1);
      if (failThisCall) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `resp_trunc_${gptCalls}`,
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            output_text: '{"partial":',
            usage: { input_tokens: 220, output_tokens: 260 },
          })
        );
        return;
      }

      let goodObj: Record<string, unknown> = {
        replyText: 'Compare DOC-104 with DOC-105 on the UTC timestamp offset.',
        referencedEvidenceIds: ['DOC-104'],
      };
      if (bodyText.includes('objection_ruling')) {
        goodObj = {
          ruling: 'SUSTAINED',
          explanation: 'The question misstates the admitted audit log timestamp.',
        };
      } else if (bodyText.includes('opposing_exam_turn')) {
        goodObj = {
          spokenQuestion: 'What entry appears beside your initials in the lodge register?',
          putExhibitIdToWitness: null,
          tenderEvidenceId: null,
          tenderFoundation: null,
          concludePhase: false,
        };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `resp_good_${gptCalls}`,
          status: 'completed',
          output_text: JSON.stringify(goodObj),
          usage: { input_tokens: 220, output_tokens: 55 },
        })
      );
      return;
    }

    if (req.url?.includes('/messages')) {
      claudeCalls += 1;
      const failThisCall =
        claudeScenario === 'BAD_BAD' || (claudeScenario === 'BAD_THEN_GOOD' && claudeCalls === 1);
      if (failThisCall) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `msg_bad_${claudeCalls}`,
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-5-5',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'NOT_VALID_JSON_{{' }],
            usage: { input_tokens: 200, output_tokens: 15 },
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `msg_good_${claudeCalls}`,
          type: 'message',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          stop_reason: 'end_turn',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                replyText: 'Claude mentor recovered on second call.',
                referencedEvidenceIds: [],
              }),
            },
          ],
          usage: { input_tokens: 200, output_tokens: 25 },
        })
      );
      return;
    }
    res.writeHead(404).end();
  });

  const prevEnv = {
    DATA_DIR: process.env.DATA_DIR,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  };

  let appSrv: Awaited<ReturnType<typeof createAppServer>> | null = null;
  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.OPENAI_BASE_URL = `${mockServers.baseUrl}/v1`;
    process.env.OPENAI_API_KEY = 'sk-test-b4-oai';
    process.env.ANTHROPIC_BASE_URL = mockServers.baseUrl;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-b4';

    const gptSeed = await seedPortableFixtureToDir(tmpDir, 'b4_gpt_case');
    const claudeSeed = await addCaseToExistingDir(tmpDir, 'b4_claude_case');
    const ce = createCourtEngine(tmpDir);

    await ce.casesRepo.transact(gptSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'GPT';
      curr.currentStage = 'PREPARATION';
      return { next: curr, result: curr };
    });
    await ce.casesRepo.transact(claudeSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'CLAUDE';
      curr.currentStage = 'PREPARATION';
      return { next: curr, result: curr };
    });

    appSrv = await createAppServer({ dataDir: tmpDir });
    await new Promise<void>((resolve) => appSrv!.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (appSrv.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const sessRes = await fetch(`${base}/api/session`);
    const sessToken = sessRes.headers.get('X-Court-Session-Issued') || '';

    // 1. GPT Mentor: bad -> good (2 calls, 0 Claude calls, raised max_output_tokens >= 1800)
    gptScenario = 'BAD_THEN_GOOD';
    gptCalls = 0;
    claudeCalls = 0;
    gptMaxTokensSeen.length = 0;
    const m1 = await fetch(`${base}/api/cases/${gptSeed.casePublic.caseId}/consult`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        mode: 'GUIDED_TUTORIAL',
        confirmedSpend: false,
        question: 'Which timestamps should I compare first?',
      }),
    });
    assert.equal(m1.status, 200);
    const m1Json = (await m1.json()) as { replyText: string };
    assert.match(m1Json.replyText, /Compare DOC-104 with DOC-105/);
    assert.equal(gptCalls, 2);
    assert.equal(claudeCalls, 0);
    assert.ok(
      gptMaxTokensSeen[0]! >= 1800,
      `Expected raised GPT mentor max_output_tokens >= 1800, got ${gptMaxTokensSeen[0]}`
    );

    // 2. GPT Mentor: bad -> bad -> built-in mentor fallback (2 calls, 0 Claude calls, HTTP 200)
    gptScenario = 'BAD_BAD';
    gptCalls = 0;
    const m2 = await fetch(`${base}/api/cases/${gptSeed.casePublic.caseId}/consult`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        mode: 'GUIDED_TUTORIAL',
        confirmedSpend: false,
        question: 'What else should I verify in my bundle?',
      }),
    });
    assert.equal(m2.status, 200);
    assert.equal(gptCalls, 2);
    assert.equal(claudeCalls, 0);

    // 3. Claude Mentor: bad -> good (2 calls, 0 GPT calls) & bad -> bad (built-in fallback, 2 calls, 0 GPT calls)
    claudeScenario = 'BAD_THEN_GOOD';
    claudeCalls = 0;
    gptCalls = 0;
    const cm1 = await fetch(`${base}/api/cases/${claudeSeed.casePublic.caseId}/consult`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        mode: 'GUIDED_TUTORIAL',
        confirmedSpend: false,
        question: 'Check my preparation plan.',
      }),
    });
    assert.equal(cm1.status, 200);
    assert.equal(claudeCalls, 2);
    assert.equal(gptCalls, 0);

    claudeScenario = 'BAD_BAD';
    claudeCalls = 0;
    const cm2 = await fetch(`${base}/api/cases/${claudeSeed.casePublic.caseId}/consult`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        mode: 'GUIDED_TUTORIAL',
        confirmedSpend: false,
        question: 'Check my preparation plan again.',
      }),
    });
    assert.equal(cm2.status, 200);
    assert.equal(claudeCalls, 2);
    assert.equal(gptCalls, 0);

    // 4. GPT Opposing Examination Question & Objection Ruling: bad -> bad uses built-in question / ruling (HTTP 200, never 500)
    const gptWit = gptSeed.casePublic.cast.find((c) => c.courtRole === 'PROSECUTION_WITNESS')!;
    await ce.casesRepo.transact(gptSeed.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.currentStage = 'TRIAL_PROSECUTION_CASE';
      curr.openingDeliveredByPlayer = true;
      curr.openingDeliveredByOpponent = true;
      curr.activeWitnessId = gptWit.characterId;
      curr.activeExaminationMode = 'DIRECT';
      curr.trialState = {
        crownOpeningPresented: true,
        defenceOpeningPresented: true,
        prosecutionWitnessIdsCalled: [gptWit.characterId],
        defenceWitnessIdsCalled: [],
        prosecutionCaseRested: false,
        defenceCaseRested: false,
        witnessCallingParty: 'PROSECUTION',
        directQuestionsAskedForActiveWitness: 0,
        crossQuestionsAskedForActiveWitness: 0,
        reExamQuestionsAskedForActiveWitness: 0,
        shownInCourtEvidenceIds: [],
      };
      return { next: curr, result: curr };
    });

    gptScenario = 'BAD_BAD';
    gptCalls = 0;
    gptMaxTokensSeen.length = 0;
    const stepRes = await fetch(
      `${base}/api/cases/${gptSeed.casePublic.caseId}/opponent-trial-step`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({ skipTts: true, advancePastOpening: true }),
      }
    );
    const stepBodyText = await stepRes.text();
    assert.equal(
      stepRes.status,
      200,
      `Opponent exam bad->bad must fall back to built-in planned question: ${stepBodyText}`
    );
    const stepJson = JSON.parse(stepBodyText) as {
      stepType: string;
      opponentQuestionUtteranceId?: string;
    };
    assert.equal(stepJson.stepType, 'EXAMINATION_QUESTION_AND_ANSWER');
    assert.ok(
      gptMaxTokensSeen[0]! >= 1200,
      `Expected raised GPT exam max_output_tokens >= 1200, got ${gptMaxTokensSeen[0]}`
    );

    gptScenario = 'BAD_BAD';
    gptCalls = 0;
    gptMaxTokensSeen.length = 0;
    const objRes = await fetch(`${base}/api/cases/${gptSeed.casePublic.caseId}/object`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        ground: 'MISSTATES_THE_RECORD',
        argument: 'Counsel misstates the time recorded in the ledger.',
        ...(stepJson.opponentQuestionUtteranceId
          ? { targetUtteranceId: stepJson.opponentQuestionUtteranceId }
          : {}),
      }),
    });
    const objBodyText = await objRes.text();
    assert.equal(
      objRes.status,
      200,
      `Objection ruling bad->bad must fall back cleanly without 500: ${objBodyText}`
    );
    assert.equal(gptCalls, 2);
    assert.ok(
      gptMaxTokensSeen[0]! >= 1000,
      `Expected raised GPT objection max_output_tokens >= 1000, got ${gptMaxTokensSeen[0]}`
    );
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevConfigDataDir;
    if (appSrv) await new Promise<void>((resolve) => appSrv!.server.close(() => resolve()));
    await mockServers.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// B5: All 6 Daily Spend Cap & Accounting Guarantees
// ============================================================================
test('B5 — Multi-instance settings refresh, fail-closed ledger read, >200 ledger docs, baseline reset independence, media/TTS/STT cap checks, and paid truncated call accounting', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-b5-spend-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevConfigDataDir = configMod.SERVER_CONFIG.dataDir;
  const prevLimit = configMod.getDailySpendLimitUsd();
  const prevProv = configMod.getAdminThinkingProvider();

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;

    // 5a. Multi-instance settings refresh from storage (without calling saveAdminRuntimeSettings on this instance)
    configMod.setAdminThinkingProvider('CLAUDE');
    configMod.setDailySpendLimitUsd(25);
    const vaultDir = path.join(tmpDir, 'server_vault');
    await fs.mkdir(vaultDir, { recursive: true });
    await fs.writeFile(
      path.join(vaultDir, 'admin_settings.json'),
      JSON.stringify({
        id: 'admin_settings',
        updatedAt: new Date().toISOString(),
        defaultThinkingProvider: 'GPT',
        dailySpendLimitUsd: 5.5,
      }),
      'utf8'
    );

    const expireFn = (
      sessionAuthMod as unknown as {
        expireAdminSettingsCacheForTest?: () => void;
        refreshAdminRuntimeSettingsIfStale?: (force?: boolean) => Promise<void>;
      }
    ).expireAdminSettingsCacheForTest;
    assert.equal(
      typeof expireFn,
      'function',
      'Expected expireAdminSettingsCacheForTest() helper for <=30s TTL multi-instance refresh'
    );
    expireFn!();
    await sessionAuthMod.assertWithinDailySpendLimit();
    assert.equal(
      configMod.getDailySpendLimitUsd(),
      5.5,
      'assertWithinDailySpendLimit must refresh dailySpendLimitUsd from storage when TTL expires'
    );
    assert.equal(
      configMod.getAdminThinkingProvider(),
      'GPT',
      'Multi-instance TTL refresh must also update defaultThinkingProvider'
    );

    // 5c. >200 usage_ledger documents must NEVER hide today's spend
    const ledgerDir = path.join(tmpDir, 'usage_ledger');
    await fs.mkdir(ledgerDir, { recursive: true });
    for (let i = 0; i < 215; i += 1) {
      const id = `aaa_hist_case_${String(i).padStart(4, '0')}`;
      await fs.writeFile(
        path.join(ledgerDir, `${id}.json`),
        JSON.stringify({ id, entries: [], totalEstimatedCostUsd: 0 }),
        'utf8'
      );
    }

    await sessionAuthMod.recordProviderUsage({
      caseId: 'zzz_live_case_after_215_docs',
      provider: 'openai',
      operation: 'witness_turn',
      model: 'gpt-6.1-terra',
      inputTokens: 1000,
      outputTokens: 500,
      estimatedCostUsd: 3.2,
      latencyMs: 120,
    });

    // 5f. Paid truncated / unparseable GPT calls MUST record their usage cost before throwing!
    const truncServer = await startLocalJsonServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'resp_paid_trunc',
          status: 'incomplete',
          output_text: '{"broken":',
          usage: { input_tokens: 500_000, output_tokens: 100_000 }, // $1.00 + $1.00 = $2.00 on gpt-6.2-sol
        })
      );
    });
    const prevOaiUrl = process.env.OPENAI_BASE_URL;
    const prevOaiKey = process.env.OPENAI_API_KEY;
    try {
      process.env.OPENAI_BASE_URL = `${truncServer.baseUrl}/v1`;
      process.env.OPENAI_API_KEY = 'sk-test-b5-paid-trunc';

      await assert.rejects(() =>
        callGptNonJudgeJson({
          caseId: 'zzz_live_case_paid_trunc',
          operation: 'umpire_stage1',
          tier: 'ARCHITECT',
          systemPrompt: 'Return JSON.',
          userPrompt: '{}',
          maxTokens: 1000,
        })
      );

      // Also verify malformed GPT Judge JSON records its cost before throwing!
      const badCase = buildInventedHarbourArsonCase();
      badCase.dossier[0]!.exhibitStatus = 'ADMITTED';
      const ji = buildJudgeSessionInput(badCase);
      await assert.rejects(() =>
        renderBlindGptJudicialVerdict({
          caseId: 'zzz_live_case_paid_judge_bad',
          judgeInput: ji,
          openAiClientOverride: {
            responses: {
              async create() {
                return {
                  status: 'completed',
                  output_text: '{"not_a_valid_verdict": true}',
                  usage: { input_tokens: 100_000, output_tokens: 20_000 }, // $0.20 + $0.20 = $0.40 per attempt
                };
              },
            },
          },
        })
      );
    } finally {
      if (prevOaiUrl === undefined) delete process.env.OPENAI_BASE_URL;
      else process.env.OPENAI_BASE_URL = prevOaiUrl;
      if (prevOaiKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOaiKey;
      await truncServer.close();
    }

    const todayAfterPaidFailures = await sessionAuthMod.getTodaySpendUsd();
    assert.ok(
      todayAfterPaidFailures >= 5.5,
      `Expected today's spend (>215 docs + paid failures) >= $5.50, got $${todayAfterPaidFailures}`
    );

    // 5d. "Zero Spend Counter" and key rotation baseline reset MUST NOT reset today's daily cap!
    await sessionAuthMod.resetUsageSpendBaseline();
    await sessionAuthMod.saveEncryptedRuntimeKeys(
      { OPENAI_API_KEY: 'sk-test-b5-rotated' },
      { resetSpendBaseline: true }
    );
    const summaryAfterZero = await sessionAuthMod.getUsageSummary();
    assert.equal(summaryAfterZero.sinceBaselineCostUsd, 0);
    assert.ok(
      (await sessionAuthMod.getTodaySpendUsd()) >= 5.5,
      'Daily spend cap counter must NEVER be zeroed by resetUsageSpendBaseline or key rotation'
    );
    await assert.rejects(
      () => sessionAuthMod.assertWithinDailySpendLimit(),
      (err: unknown) => err instanceof sessionAuthMod.DailySpendLimitExceededError
    );

    // 5e. Media (Image), TTS, and STT must all enforce assertWithinDailySpendLimit() before calling providers
    const prevFish = process.env.FISH_API_KEY;
    const prevTrsFish = process.env.TRS_FISH_API_KEY;
    try {
      process.env.FISH_API_KEY = 'fish-test-cap-block';
      process.env.OPENAI_API_KEY = 'sk-test-cap-block';
      await assert.rejects(
        () =>
          generateScopedVisualAsset({
            caseId: 'zzz_cap_img',
            exhibitCode: 'DOC-901',
            title: 'Forensic Photograph of Yard Gate',
            scopedFactualVisualPrompt: 'Iron harbour gate at night.',
            skipExternalForUnitTest: false,
          }),
        (err: unknown) => err instanceof sessionAuthMod.DailySpendLimitExceededError
      );
      await assert.rejects(
        () =>
          synthesizeSpokenClip({
            caseId: 'zzz_cap_tts',
            text: 'May it please the Court.',
            voiceRole: 'OPPOSING_COUNSEL',
          }),
        (err: unknown) => err instanceof sessionAuthMod.DailySpendLimitExceededError
      );
      const tinyWav = encodeMonoPcm16ToWav(new Int16Array(1600), 16000);
      await assert.rejects(
        () =>
          transcribeCourtroomAudio({
            caseId: 'zzz_cap_stt',
            audioBase64: tinyWav.toString('base64'),
            mimeType: 'audio/wav',
            engine: 'FISH_CLAUDE',
          }),
        (err: unknown) => err instanceof sessionAuthMod.DailySpendLimitExceededError
      );
    } finally {
      if (prevFish === undefined) delete process.env.FISH_API_KEY;
      else process.env.FISH_API_KEY = prevFish;
      if (prevTrsFish === undefined) delete process.env.TRS_FISH_API_KEY;
      else process.env.TRS_FISH_API_KEY = prevTrsFish;
    }

    // 5b. Fail-closed ledger read: if daily spend record cannot be parsed/read, assertWithinDailySpendLimit throws 503 (never returns $0!)
    configMod.setDailySpendLimitUsd(100);
    const setFaultFn = (
      sessionAuthMod as unknown as {
        setSpendReadFaultForTest?: (fault: boolean) => void;
      }
    ).setSpendReadFaultForTest;
    assert.equal(
      typeof setFaultFn,
      'function',
      'Expected setSpendReadFaultForTest() or fail-closed spend ledger check'
    );
    setFaultFn!(true);
    try {
      await assert.rejects(
        () => sessionAuthMod.assertWithinDailySpendLimit(),
        (err: unknown) =>
          err instanceof Error &&
          (err as Error & { statusCode?: number }).statusCode === 503
      );
    } finally {
      setFaultFn!(false);
    }
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevConfigDataDir;
    configMod.setDailySpendLimitUsd(prevLimit);
    configMod.setAdminThinkingProvider(prevProv);
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// B6: Mid-call witness failure + retry never duplicates the player's question
// ============================================================================
test('B6 — Mid-call witness failure after pre-checks followed by retry reuses the unanswered player question without duplicating it', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-b6-dedup-'));
  const prevConfigDataDir = configMod.SERVER_CONFIG.dataDir;
  let failUpstream = true;
  const mockOai = await startLocalJsonServer((_req, _body, res) => {
    if (failUpstream) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Upstream gateway timeout' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'resp_b6_ok',
        status: 'completed',
        output_text: 'I locked the cabinet at eight o’clock sharp.',
        usage: { input_tokens: 150, output_tokens: 14 },
      })
    );
  });

  const prevEnv = {
    DATA_DIR: process.env.DATA_DIR,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  };

  let appSrv: Awaited<ReturnType<typeof createAppServer>> | null = null;
  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.OPENAI_BASE_URL = `${mockOai.baseUrl}/v1`;
    process.env.OPENAI_API_KEY = 'sk-test-b6-oai';

    const seeded = await seedPortableFixtureToDir(tmpDir, 'b6_dedup_case');
    const ce = createCourtEngine(tmpDir);
    const prepTarget = seeded.casePublic.cast.find((c) => c.canInterviewPreTrial)!;

    await ce.casesRepo.transact(seeded.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'GPT';
      curr.currentStage = 'PREPARATION';
      curr.interviews = [];
      return { next: curr, result: curr };
    });

    appSrv = await createAppServer({ dataDir: tmpDir });
    await new Promise<void>((resolve) => appSrv!.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (appSrv.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const sessRes = await fetch(`${base}/api/session`);
    const sessToken = sessRes.headers.get('X-Court-Session-Issued') || '';

    // 1. Pre-trial interview: attempt 1 fails mid-call (503), attempt 2 succeeds (200) -> 1 question + 1 answer
    failUpstream = true;
    const r1 = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        characterId: prepTarget.characterId,
        questionText: 'When did you lock the cabinet?',
      }),
    });
    assert.equal(r1.status, 503);

    failUpstream = false;
    const r2 = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        characterId: prepTarget.characterId,
        questionText: 'When did you lock the cabinet?',
      }),
    });
    assert.equal(r2.status, 200);
    const afterPrep = await ce.getCase(seeded.casePublic.caseId);
    const prepUtts = afterPrep?.interviews.flatMap((iv) => iv.utterances) || [];
    assert.equal(
      prepUtts.length,
      2,
      `Expected exactly 2 interview utterances (1 question + 1 answer), got ${prepUtts.length}`
    );

    // 2. Courtroom examination: attempt 1 fails mid-call (503), attempt 2 succeeds (200) -> 1 question + 1 answer
    const examWit = seeded.casePublic.cast.find((c) => c.courtRole === 'PROSECUTION_WITNESS')!;
    await ce.casesRepo.transact(seeded.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.currentStage = 'TRIAL_PROSECUTION_CASE';
      curr.openingDeliveredByPlayer = true;
      curr.openingDeliveredByOpponent = true;
      curr.activeWitnessId = examWit.characterId;
      curr.activeExaminationMode = 'CROSS';
      curr.courtTranscript = [];
      curr.trialState = {
        crownOpeningPresented: true,
        defenceOpeningPresented: true,
        prosecutionWitnessIdsCalled: [examWit.characterId],
        defenceWitnessIdsCalled: [],
        prosecutionCaseRested: false,
        defenceCaseRested: false,
        witnessCallingParty: 'PROSECUTION',
        directQuestionsAskedForActiveWitness: 1,
        crossQuestionsAskedForActiveWitness: 0,
        reExamQuestionsAskedForActiveWitness: 0,
        shownInCourtEvidenceIds: [],
      };
      return { next: curr, result: curr };
    });

    failUpstream = true;
    const c1 = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        characterId: examWit.characterId,
        questionText: 'Did you check the cabinet lock?',
      }),
    });
    assert.equal(c1.status, 503);

    failUpstream = false;
    const c2 = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        characterId: examWit.characterId,
        questionText: 'Did you check the cabinet lock?',
      }),
    });
    assert.equal(c2.status, 200);
    const afterCourt = await ce.getCase(seeded.casePublic.caseId);
    assert.equal(
      afterCourt?.courtTranscript.length,
      2,
      `Expected exactly 2 courtroom turns (1 question + 1 answer), got ${afterCourt?.courtTranscript.length}`
    );
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevConfigDataDir;
    if (appSrv) await new Promise<void>((resolve) => appSrv!.server.close(() => resolve()));
    await mockOai.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// B7: Player responses strip raw upstream errors, provider names, thinkingProvider,
// and verdict.provider/model, while developer requests keep full visibility
// ============================================================================
test('B7 — Ordinary player responses omit raw provider errors, provider names, thinkingProvider, and verdict.provider/model while developer mode preserves them', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-b7-redact-'));
  const prevConfigDataDir = configMod.SERVER_CONFIG.dataDir;
  const mockOai401 = await startLocalJsonServer((_req, _body, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: {
          message:
            'Incorrect API key provided: sk-proj-SUPERSECRET987654321 for organization org-secret-chambers.',
        },
      })
    );
  });

  const prevEnv = {
    DATA_DIR: process.env.DATA_DIR,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  };

  let appSrv: Awaited<ReturnType<typeof createAppServer>> | null = null;
  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.OPENAI_BASE_URL = `${mockOai401.baseUrl}/v1`;
    process.env.OPENAI_API_KEY = 'sk-proj-SUPERSECRET987654321';

    const seeded = await seedPortableFixtureToDir(tmpDir, 'b7_redact_case');
    const ce = createCourtEngine(tmpDir);
    const prepChar = seeded.casePublic.cast.find((c) => c.canInterviewPreTrial)!;

    await ce.casesRepo.transact(seeded.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'GPT';
      curr.currentStage = 'PREPARATION';
      return { next: curr, result: curr };
    });

    appSrv = await createAppServer({ dataDir: tmpDir });
    await new Promise<void>((resolve) => appSrv!.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (appSrv.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const sessRes = await fetch(`${base}/api/session`);
    const sessToken = sessRes.headers.get('X-Court-Session-Issued') || '';
    const sessJson = (await sessRes.json()) as { playerId: string };
    const devToken = sessionAuthMod.issueDeveloperSessionToken(sessJson.playerId);

    // 1. 503 error response to ordinary player MUST NOT contain raw upstream text, secret keys, orgs, or provider names
    const errRes = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
      body: JSON.stringify({
        characterId: prepChar.characterId,
        questionText: 'Did you sign the ledger?',
      }),
    });
    assert.equal(errRes.status, 503);
    const errRaw = await errRes.text();
    for (const forbidden of [
      'sk-proj-',
      'SUPERSECRET',
      'org-secret-chambers',
      'OpenAI',
      'Anthropic',
      'Claude',
      'GPT',
      '"provider"',
    ]) {
      assert.ok(
        !errRaw.includes(forbidden),
        `Player 503 response leaked "${forbidden}": ${errRaw}`
      );
    }

    // 2. Non-developer GET /api/cases/:caseId strips thinkingProvider & verdict.provider/model
    await ce.casesRepo.transact(seeded.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.currentStage = 'POST_TRIAL_REVEAL';
      curr.verdict = {
        verdictId: 'verdict_b7_test',
        caseId: curr.caseId,
        verdict: 'NOT_GUILTY',
        playerSucceeded: true,
        presidingJudgeName: 'Mr Justice Edmund Harrowgate',
        burdenAndStandardApplied: 'Beyond reasonable doubt.',
        headlineSummary: 'Acquitted on the admitted record.',
        acceptedFacts: ['DOC-101 admitted.'],
        unresolvedOrRejectedPoints: ['Identity unproved.'],
        evidentiaryWeightAnalysis: [],
        reasonsForOutcome: ['Doubt remains.', 'No direct proof.'],
        fullWrittenJudgment: 'Upon the admitted record, the Accused is acquitted. Verdict: Not Guilty.',
        inputRecordHash: 'hash_b7',
        provider: 'openai',
        model: 'gpt-6.2-sol',
        committedAt: new Date().toISOString(),
        immutableLock: true,
      };
      return { next: curr, result: curr };
    });

    const playerCaseRes = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}`, {
      headers: { 'X-Court-Session': sessToken },
    });
    assert.equal(playerCaseRes.status, 200);
    const playerCaseJson = (await playerCaseRes.json()) as {
      caseData: Record<string, unknown> & { verdict?: Record<string, unknown> };
    };
    assert.equal(
      'thinkingProvider' in playerCaseJson.caseData,
      false,
      'Non-developer caseData must strip thinkingProvider'
    );
    assert.equal(
      'provider' in (playerCaseJson.caseData.verdict || {}),
      false,
      'Non-developer verdict must strip provider'
    );
    assert.equal(
      'model' in (playerCaseJson.caseData.verdict || {}),
      false,
      'Non-developer verdict must strip model'
    );
    const copiedPlayerJudgment = formatJudgmentAndVerdictForCopy(
      playerCaseJson.caseData as unknown as CasePublic
    );
    assert.ok(copiedPlayerJudgment.includes('Presiding Judge: Mr Justice Edmund Harrowgate'));
    assert.ok(!/openai|gpt-6\.2-sol|anthropic|claude/i.test(copiedPlayerJudgment));

    // 3. Developer-authorized GET /api/cases/:caseId preserves thinkingProvider and verdict.provider/model!
    const devCaseRes = await fetch(`${base}/api/cases/${seeded.casePublic.caseId}`, {
      headers: {
        'X-Court-Session': sessToken,
        'X-Court-Dev-Token': devToken,
      },
    });
    assert.equal(devCaseRes.status, 200);
    const devCaseJson = (await devCaseRes.json()) as {
      caseData: { thinkingProvider?: string; verdict?: { provider?: string; model?: string } };
    };
    assert.equal(devCaseJson.caseData.thinkingProvider, 'GPT');
    assert.equal(devCaseJson.caseData.verdict?.provider, 'openai');
    assert.equal(devCaseJson.caseData.verdict?.model, 'gpt-6.2-sol');
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevConfigDataDir;
    if (appSrv) await new Promise<void>((resolve) => appSrv!.server.close(() => resolve()));
    await mockOai401.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
