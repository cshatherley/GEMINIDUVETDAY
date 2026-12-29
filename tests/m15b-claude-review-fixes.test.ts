/**
 * THE RECORD STANDS — Claude Part 1 Review Regression Suite (M15B)
 *
 * One dedicated automated test for each of Claude's 8 review points (1 through 8).
 * Every test is designed so that it FAILS on commit `6c3b7b2` and PASSES after the fixes,
 * using 100% simulated AI/TTS/STT responses ($0.00 API spend) and portable in-repo fixtures.
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  isStructurallyCompleteProse,
  stripAllStageDirections,
} from '../src/shared/completion-utils.js';
import {
  createCourtEngine,
  LegalRuleError,
} from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import {
  buildJudgeSessionInput,
  buildOpposingCounselProjection,
  verifyClosedCourtRecordBeforeDeliberation,
} from '../server/domains/projections/case-projections.js';
import {
  generateOpposingClosingSpeech,
  validateOpposingClosingAgainstRecord,
} from '../server/domains/opposition/opposing-counsel.js';
import { generateCompleteCharacterTextReply } from '../server/domains/voice/claude-nonjudge-client.js';
import * as sttModule from '../server/domains/voice/stt-transcriber.js';
import {
  encodeMonoPcm16ToWav,
  normalizeBritishCourtroomTranscript,
  transcribeCourtroomAudio,
} from '../server/domains/voice/stt-transcriber.js';
import { SERVER_CONFIG } from '../server/config.js';
import { createAppServer } from '../server/index.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import {
  buildInventedHarbourArsonCase,
  buildInventedMunicipalTenderCase,
  buildInventedPharmacyDiversionCase,
  seedPortableFixtureToDir,
} from './fixtures/invented-trial-fixtures.js';

/**
 * Starts a local mock Anthropic Messages HTTP server (`POST /v1/messages`) so real SDK
 * calls execute deterministically offline at $0.00 cost.
 */
async function withMockAnthropicServer<T>(
  handler: (body: {
    model: string;
    system?: string;
    messages: Array<{ role: string; content: string }>;
    max_tokens: number;
  }) => { text: string; stop_reason?: string; status?: number },
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}');
        if (Array.isArray(parsed.system)) {
          parsed.system = parsed.system
            .map((b: { text?: string }) => (typeof b?.text === 'string' ? b.text : ''))
            .join('\n');
        }
        const reply = handler(parsed);
        if (reply.status && reply.status >= 400) {
          res.writeHead(reply.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { type: 'api_error', message: reply.text } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'msg_mock_01',
            type: 'message',
            role: 'assistant',
            model: parsed.model || 'claude-mock',
            stop_reason: reply.stop_reason || 'end_turn',
            stop_sequence: null,
            content: [{ type: 'text', text: reply.text }],
            usage: { input_tokens: 120, output_tokens: 45 },
          })
        );
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const prevBase = process.env.ANTHROPIC_BASE_URL;
  const prevKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_BASE_URL = baseUrl;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-mock-offline-test';
  try {
    return await fn(baseUrl);
  } finally {
    if (prevBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = prevBase;
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevKey;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

function buildValidMockMp3Seconds(seconds: number): Buffer {
  // Valid CBR 128kbps 44.1kHz MPEG1 Layer3 frame (417 bytes, 26.122ms/frame)
  const frame = Buffer.alloc(417, 0x55);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0x00;
  const count = Math.max(15, Math.ceil((seconds * 1000) / 26.122));
  return Buffer.concat(Array.from({ length: count }, () => frame));
}

// ============================================================================
// REVIEW POINT 1: Bold & Italic Text Preserved + Spoken Verdict Line + Raw Speech Check
// ============================================================================
test('Review Point 1 — Bold/italic words are never deleted from player or AI text, spoken verdict line survives stripping, and closed-record check compares against raw player submission', async () => {
  // 1a. AI text unwraps **bold** and preserves *not* and *R v. Marchbank* while removing genuine *stage directions*
  const aiSample =
    '*pauses, glancing down at the page* The call was made at **22:27** from **extension 211**. That is *not* what was decided in *R v. Marchbank*, Counsel.';
  const cleanedAi = stripAllStageDirections(aiSample);
  assert.ok(cleanedAi.includes('22:27'), `Expected 22:27 preserved, got: "${cleanedAi}"`);
  assert.ok(
    cleanedAi.includes('extension 211'),
    `Expected "extension 211" preserved, got: "${cleanedAi}"`
  );
  assert.ok(cleanedAi.includes('not'), `Expected "*not*" word preserved, got: "${cleanedAi}"`);
  assert.ok(
    cleanedAi.includes('R v. Marchbank'),
    `Expected "*R v. Marchbank*" preserved, got: "${cleanedAi}"`
  );
  assert.ok(
    !cleanedAi.toLowerCase().includes('glancing down'),
    `Expected genuine stage direction removed, got: "${cleanedAi}"`
  );
  assert.ok(!cleanedAi.includes('*'), `Expected all asterisk characters removed, got: "${cleanedAi}"`);

  // 1b. Judgment ending "**VERDICT: NOT GUILTY**" keeps its verdict line after stage-direction stripping
  const boldVerdictJudgment =
    'On the admitted exhibits, the second and fourth elements fail.\n\n**VERDICT: NOT GUILTY**';
  const strippedJudgment = stripAllStageDirections(boldVerdictJudgment);
  assert.ok(
    /VERDICT:\s*NOT GUILTY/i.test(strippedJudgment),
    `Expected final verdict line preserved for TTS narration, got: "${strippedJudgment}"`
  );

  // 1c. Player pasted speech never loses words (even if they put *action-looking words* or **22:27** in asterisks!)
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-rev1-'));
  try {
    const engine = createCourtEngine(tmpDir);
    const bundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_rev1',
      playerRole: 'DEFENCE',
    });
    bundle.casePublic.currentStage = 'TRIAL_CLOSING';
    await engine.casesRepo.put(bundle.casePublic.caseId, bundle.casePublic);

    const playerRawPasted =
      'My Lord, the call was made at **22:27** from **extension 211**, and the witness *pauses before answering* every time DOC-106 is shown.';
    const saved = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_counsel',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: playerRawPasted,
      isAdvocacyOnly: true,
    });

    const judgeInput = buildJudgeSessionInput(saved.caseState);
    const judgeClosing = judgeInput.advocacyAddresses.find(
      (a) => a.stage === 'TRIAL_CLOSING' && a.counselSide === 'DEFENCE'
    );
    assert.ok(judgeClosing);
    assert.ok(judgeClosing.speechTranscript.includes('22:27'));
    assert.ok(judgeClosing.speechTranscript.includes('extension 211'));
    assert.ok(judgeClosing.speechTranscript.includes('pauses before answering'));

    // Closed-record check must compare against the player's raw submission (so if words were deleted from stored copy, check fails!)
    const damagedState = structuredClone(saved.caseState);
    const damagedClosing = damagedState.courtTranscript.find(
      (u) => u.stage === 'TRIAL_CLOSING' && u.speakerRole === 'PLAYER_COUNSEL'
    )!;
    damagedClosing.text = 'My Lord, the call was made at .';
    damagedState.playerClosingTranscript = damagedClosing.text;
    const damagedJudgeInput = buildJudgeSessionInput(damagedState);
    const check = verifyClosedCourtRecordBeforeDeliberation({
      casePublic: damagedState,
      judgeInput: damagedJudgeInput,
      rawSubmittedPlayerClosing: playerRawPasted,
    } as Parameters<typeof verifyClosedCourtRecordBeforeDeliberation>[0] & {
      rawSubmittedPlayerClosing?: string;
    });
    assert.equal(
      check.passed,
      false,
      'Closed-record check must fail when words from raw player submission were lost!'
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// REVIEW POINT 2: Finished Sentences Accepted Without Extra Paid Calls
// ============================================================================
test('Review Point 2 — Natural finished answers (short, trailing preposition, ellipsis) pass completion check, trigger zero extra LLM calls, and never lose the turn if recovery fails', async () => {
  const validFinishedAnswers = [
    'No.',
    'I do not know what that was about.',
    'I could not see who he was with.',
    'That is the man I spoke to.',
    'I thought he had gone...',
  ];
  for (const ans of validFinishedAnswers) {
    assert.equal(
      isStructurallyCompleteProse(ans),
      true,
      `Expected "${ans}" to be accepted as complete prose!`
    );
  }

  // Genuine mid-word / mid-clause cut-offs still fail
  assert.equal(isStructurallyCompleteProse('made without law'), false);
  assert.equal(isStructurallyCompleteProse('I handed the folder to Mr.'), false);

  // Simulated Claude witness reply: "I do not know what that was about." with stop_reason='end_turn'
  // MUST make exactly 1 call (zero continuation calls, zero invented sentences appended!)
  let callCount = 0;
  const reply = await withMockAnthropicServer(
    () => {
      callCount += 1;
      if (callCount > 1) {
        return {
          text: 'And I invented this extra hallucinated sentence on continuation.',
          stop_reason: 'end_turn',
        };
      }
      return {
        text: 'I do not know what that was about.',
        stop_reason: 'end_turn',
      };
    },
    () =>
      generateCompleteCharacterTextReply({
        caseId: 'qa_fixture_only_rev2',
        systemPrompt: 'You are a witness.',
        history: [],
        currentUserQuestion: 'What was the 22:27 call about?',
      })
  );
  assert.equal(callCount, 1, `Expected exactly 1 LLM call for finished answer, got ${callCount}`);
  assert.equal(reply, 'I do not know what that was about.');

  // If max_tokens occurs AND the continuation call fails (503), do NOT lose the witness turn!
  let failContCalls = 0;
  const preservedTurn = await withMockAnthropicServer(
    () => {
      failContCalls += 1;
      if (failContCalls === 1) {
        return {
          text: 'I saw the corridor light still burning at ten past ten',
          stop_reason: 'max_tokens',
        };
      }
      return { status: 503, text: 'Temporary upstream overload' };
    },
    () =>
      generateCompleteCharacterTextReply({
        caseId: 'qa_fixture_only_rev2_recover_fail',
        systemPrompt: 'You are a witness.',
        history: [],
        currentUserQuestion: 'What did you see in the corridor?',
      })
  );
  assert.ok(
    preservedTurn.includes('corridor light still burning'),
    'Witness turn must not be lost when continuation recovery fails!'
  );
});

// ============================================================================
// REVIEW POINT 3: Voice Failure Never Loses Verdict or Opponent Closing + Audio Retry
// ============================================================================
test('Review Point 3 — Written verdict and opponent closing lock BEFORE TTS runs; voice outage makes zero duplicate Judge calls and audio can be retried cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-rev3-'));
  const prevDataDir = SERVER_CONFIG.dataDir;
  const prevGenDir = SERVER_CONFIG.generatedAssetsDir;
  const prevPass = SERVER_CONFIG.accessPasscode;
  const prevFishKey = process.env.FISH_API_KEY;
  const prevOpenAiKey = process.env.OPENAI_API_KEY;

  SERVER_CONFIG.dataDir = tmpDir;
  SERVER_CONFIG.generatedAssetsDir = path.join(tmpDir, 'generated_media');
  SERVER_CONFIG.accessPasscode = '';
  process.env.FISH_API_KEY = 'fish-mock-key-for-rev3';
  delete process.env.OPENAI_API_KEY;

  const origFetch = globalThis.fetch;
  let fishTtsShouldFail = true;
  let fishTtsCalls = 0;
  let judgeCalls = 0;

  try {
    const caseId = 'rev3_verdict_lock_case';
    const seeded = await seedPortableFixtureToDir(tmpDir, caseId);
    seeded.casePublic.currentStage = 'TRIAL_CLOSING';
    seeded.casePublic.playerRole = 'PROSECUTION';
    seeded.casePublic.opposingRole = 'DEFENCE';
    seeded.casePublic.openingDeliveredByPlayer = true;
    seeded.casePublic.openingDeliveredByOpponent = true;
    seeded.casePublic.closingDeliveredByPlayer = false;
    seeded.casePublic.closingDeliveredByOpponent = false;
    seeded.casePublic.dossier[0]!.exhibitStatus = 'ADMITTED';
    await fs.writeFile(
      path.join(tmpDir, 'cases_public', `${caseId}.json`),
      JSON.stringify(seeded.casePublic, null, 2)
    );

    const engine = createCourtEngine(tmpDir);
    const vault = createTruthVaultRepositories(tmpDir);

    await withMockAnthropicServer(
      (body) => {
        const sys = String(body.system || '');
        if (sys.includes('Presiding Judge') || sys.includes('sitting alone without a jury')) {
          judgeCalls += 1;
          return {
            stop_reason: 'end_turn',
            text: JSON.stringify({
              verdict: 'NOT_GUILTY',
              burdenAndStandardApplied:
                'Under Assize Code § 1, the Crown must prove every statutory element so that the Court is sure upon the admitted record.',
              headlineSummary: 'Acquitted because corrupt intent was not proved on the admitted record.',
              acceptedFacts: [`Exhibit ${seeded.casePublic.dossier[0]!.evidenceId} was formally admitted into the Court Record.`],
              unresolvedOrRejectedPoints: ['Dishonest or corrupt intent on the part of the Accused remained unproved.'],
              evidentiaryWeightAnalysis: [
                {
                  itemType: 'EXHIBIT',
                  itemId: seeded.casePublic.dossier[0]!.evidenceId,
                  significance: 'Contemporaneous record establishing chronology without identifying the operator.',
                },
              ],
              reasonsForOutcome: [
                'The Crown has not proved corrupt or dishonest intent on the admitted record.',
                'Concrete reasonable doubt remains on the second statutory element.',
              ],
              fullWrittenJudgment: `In the High Court of Assize of New Albion, sitting alone without a jury. Upon considering admitted Exhibit ${seeded.casePublic.dossier[0]!.evidenceId} and the sworn testimony on the closed record, I am not sure that the Crown has proved dishonest participation or corrupt intent beyond reasonable doubt.\n\n**VERDICT: NOT GUILTY**`,
            }),
          };
        }
        return {
          stop_reason: 'end_turn',
          text: `My Lord, on Exhibit ${seeded.casePublic.dossier[0]!.evidenceId}, the Defence invites Your Lordship to return a verdict of Not Guilty.`,
        };
      },
      async () => {
        const { server } = await createAppServer({
          courtEngineOverride: engine,
          truthVaultOverride: vault,
        } as never);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const port = (server.address() as { port: number }).port;
        const apiBase = `http://127.0.0.1:${port}`;

        // Intercept ALL external TTS calls (api.fish.audio & api.openai.com) while passing local HTTP calls through!
        globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
          const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (urlStr.includes('api.fish.audio') || urlStr.includes('api.openai.com')) {
            fishTtsCalls += 1;
            if (fishTtsShouldFail) {
              return new Response('TTS 503 Service Unavailable', { status: 503 });
            }
            return new Response(new Uint8Array(buildValidMockMp3Seconds(14)), {
              status: 200,
              headers: { 'Content-Type': 'audio/mpeg' },
            });
          }
          return origFetch(input, init);
        };

        try {
          const sessRes = await origFetch(`${apiBase}/api/session`);
          const cookie = sessRes.headers.get('set-cookie')?.split(';')[0] || '';
          const headers = { 'Content-Type': 'application/json', Cookie: cookie };

          // 3a. POST /closing while Fish TTS is DOWN -> must return 200 and save both written closings!
          const closeRes = await origFetch(`${apiBase}/api/cases/${caseId}/closing`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              transcript: `My Lord, on Exhibit ${seeded.casePublic.dossier[0]!.evidenceId}, the Crown submits guilt is proved.`,
            }),
          });
          assert.equal(
            closeRes.status,
            200,
            `Expected /closing to succeed with written speech when TTS fails, got HTTP ${closeRes.status}`
          );
          const closeJson = (await closeRes.json()) as { caseData: { closingDeliveredByOpponent: boolean; opponentClosingAudioUrl?: string } };
          assert.equal(closeJson.caseData.closingDeliveredByOpponent, true);
          assert.equal(Boolean(closeJson.caseData.opponentClosingAudioUrl), false);

          // 3b. POST /verdict 3 times while Fish TTS is DOWN -> Judge called EXACTLY ONCE and verdict is LOCKED on attempt 1!
          for (let attempt = 1; attempt <= 3; attempt++) {
            const vRes = await origFetch(`${apiBase}/api/cases/${caseId}/verdict`, {
              method: 'POST',
              headers,
              body: JSON.stringify({}),
            });
            assert.equal(
              vRes.status,
              200,
              `Expected /verdict attempt ${attempt} to return locked written verdict (200) when TTS is down, got ${vRes.status}`
            );
            const vJson = (await vRes.json()) as { verdict: { immutableLock: boolean; spokenAudioUrl?: string } };
            assert.equal(vJson.verdict.immutableLock, true);
          }
          assert.equal(
            judgeCalls,
            1,
            `Judge MUST be called only ONCE when TTS fails across 3 /verdict requests; got ${judgeCalls} Judge calls!`
          );

          // 3c. Voice service recovers -> retrying opponent closing audio and verdict audio attaches both URLs with ZERO extra LLM/Judge calls!
          fishTtsShouldFail = false;
          const retryOppClosingRes = await origFetch(
            `${apiBase}/api/cases/${caseId}/retry-speech-audio`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({ target: 'OPPONENT_CLOSING' }),
            }
          );
          assert.equal(retryOppClosingRes.status, 200);
          const retryOppJson = (await retryOppClosingRes.json()) as {
            audioUrl: string;
            caseData: { opponentClosingAudioUrl?: string };
          };
          assert.ok(retryOppJson.caseData.opponentClosingAudioUrl);

          const retryVerdictAudioRes = await origFetch(`${apiBase}/api/cases/${caseId}/verdict`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ retryAudioOnly: true }),
          });
          assert.equal(retryVerdictAudioRes.status, 200);
          const retryJson = (await retryVerdictAudioRes.json()) as {
            verdict: { spokenAudioUrl?: string };
          };
          assert.equal(judgeCalls, 1, 'Retrying verdict audio must never call Judge again!');
          assert.ok(
            retryJson.verdict.spokenAudioUrl,
            'Expected spokenAudioUrl attached after TTS service recovered!'
          );
          assert.ok(fishTtsCalls >= 2);
        } finally {
          globalThis.fetch = origFetch;
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }
    );
  } finally {
    globalThis.fetch = origFetch;
    SERVER_CONFIG.dataDir = prevDataDir;
    SERVER_CONFIG.generatedAssetsDir = prevGenDir;
    SERVER_CONFIG.accessPasscode = prevPass;
    if (prevFishKey === undefined) delete process.env.FISH_API_KEY;
    else process.env.FISH_API_KEY = prevFishKey;
    if (prevOpenAiKey !== undefined) process.env.OPENAI_API_KEY = prevOpenAiKey;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// REVIEW POINT 4: STT Preserves Meaning & Names + Empty Chunk Retry & Gap Warning
// ============================================================================
test('Review Point 4 — STT never swaps omitted->admitted or rewrites surnames automatically, surfaces optional mishearing suggestions, and warns on empty/failed chunks', async () => {
  const tenderCase = buildInventedMunicipalTenderCase();
  const rawDictation =
    'Your Honor, the defense notes the Crown relies on the omitted evidence, which it never disclosed to us, and Mr Pardoe saw Dr Rahman, a different doctor, with Mr March.';

  const normalized = normalizeBritishCourtroomTranscript(rawDictation, tenderCase);
  assert.ok(
    normalized.includes('omitted evidence'),
    `Expected "omitted evidence" preserved verbatim, got: "${normalized}"`
  );
  assert.ok(normalized.includes('Mr Pardoe'), `Expected "Mr Pardoe" preserved, got: "${normalized}"`);
  assert.ok(normalized.includes('Dr Rahman'), `Expected "Dr Rahman" preserved, got: "${normalized}"`);
  assert.ok(normalized.includes('Mr March'), `Expected "Mr March" preserved, got: "${normalized}"`);
  // Pure US->UK spelling still works
  assert.ok(normalized.includes('Your Honour'));
  assert.ok(normalized.includes('defence'));

  // Likely mishearings are surfaced as non-destructive suggestions for speeches
  const detectFn = (
    sttModule as unknown as {
      detectPotentialSpeechMishearings?: (
        text: string,
        c?: typeof tenderCase
      ) => Array<{ heardText: string; suggestedText: string }>;
    }
  ).detectPotentialSpeechMishearings;
  assert.equal(typeof detectFn, 'function', 'Expected detectPotentialSpeechMishearings helper');
  const suggestions = detectFn!(normalized, tenderCase);
  assert.ok(
    suggestions.some((s) => s.heardText.includes('Rahman') && s.suggestedText.includes('Raman')),
    'Expected optional suggestion flagging Rahman -> Raman without mutating text'
  );

  // Empty chunk #2 of 3 on audible audio: must retry and emit explicit gap warning + marker instead of silently dropping!
  const origFetch = globalThis.fetch;
  const prevFishKey = process.env.FISH_API_KEY;
  process.env.FISH_API_KEY = 'fish-mock-stt-key';

  const makeAudibleChunkB64 = (sec: number) => {
    const sr = 16000;
    const pcm = new Int16Array(sr * sec);
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(Math.sin(i * 0.2) * 8000);
    return encodeMonoPcm16ToWav(pcm, sr).toString('base64');
  };

  let chunk1Calls = 0;
  let chunk2Calls = 0;
  let chunk3Calls = 0;

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (urlStr.includes('api.fish.audio')) {
      // Inspect uploaded FormData / multipart body for speech_chunk_0 / 1 / 2
      let bodyMarker = '';
      if (typeof FormData !== 'undefined' && init?.body instanceof FormData) {
        const audioField = init.body.get('audio');
        if (audioField && typeof (audioField as File).name === 'string') {
          bodyMarker = (audioField as File).name;
        }
      } else if (init?.body instanceof Uint8Array) {
        bodyMarker = Buffer.from(init.body).toString('latin1');
      } else if (typeof init?.body === 'string') {
        bodyMarker = init.body;
      } else if (typeof Request !== 'undefined' && input instanceof Request) {
        bodyMarker = await input.clone().text().catch(() => '');
      }
      let text = '';
      if (bodyMarker.includes('speech_chunk_0')) {
        chunk1Calls += 1;
        text = 'First point on the portal log.';
      } else if (bodyMarker.includes('speech_chunk_1')) {
        chunk2Calls += 1;
        text = ''; // Consistently empty despite audible speech!
      } else {
        chunk3Calls += 1;
        text = 'Third point on reasonable doubt.';
      }
      return new Response(JSON.stringify({ text, duration: 10, segments: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input, init);
  };

  try {
    const res = (await transcribeCourtroomAudio({
      audioChunks: [
        { audioBase64: makeAudibleChunkB64(10), mimeType: 'audio/wav' },
        { audioBase64: makeAudibleChunkB64(10), mimeType: 'audio/wav' },
        { audioBase64: makeAudibleChunkB64(10), mimeType: 'audio/wav' },
      ],
      casePublic: tenderCase,
      engine: 'FISH_CLAUDE',
      recordUsage: async () => undefined,
    })) as Awaited<ReturnType<typeof transcribeCourtroomAudio>> & {
      rawOriginalText?: string;
      chunkWarnings?: Array<{ chunkIndex: number }>;
    };

    assert.ok(chunk1Calls >= 1 && chunk3Calls >= 1);
    assert.ok(chunk2Calls >= 2, `Expected empty audible chunk #2 to be retried, got ${chunk2Calls} call(s)`);
    assert.ok(
      Array.isArray(res.chunkWarnings) && res.chunkWarnings.some((w) => w.chunkIndex === 1),
      'Expected explicit chunkWarnings entry identifying missing chunk #2'
    );
    assert.ok(
      /GAP|INAUDIBLE/i.test(res.text),
      `Expected visible gap warning marker in transcript instead of silent drop, got: "${res.text}"`
    );
  } finally {
    globalThis.fetch = origFetch;
    if (prevFishKey === undefined) delete process.env.FISH_API_KEY;
    else process.env.FISH_API_KEY = prevFishKey;
  }
});

// ============================================================================
// REVIEW POINT 5: Case-Agnostic Closing Verification Across 3 Distinct Cases
// ============================================================================
test('Review Point 5 — Closing validator is case-agnostic across 3 cases, catches Ashcombe’s real false claim, ignores "I called the fire brigade", re-validates rewrites, and never splices "unadmitted material"', async () => {
  // 5a. Municipal Tender case: catches Ashcombe's exact real sentence!
  const tenderCase = buildInventedMunicipalTenderCase();
  const ashcombeRealFalseClaim =
    'My Lord, on DOC-104 and DOC-105, my learned friend has not suggested that anyone other than the Accused was the holder of that office or that tablet, and the Crown invites a verdict of Guilty.';
  const checkAshcombe = validateOpposingClosingAgainstRecord(ashcombeRealFalseClaim, tenderCase);
  assert.equal(
    checkAshcombe.valid,
    false,
    'Must catch Ashcombe’s real claim ("my learned friend has not suggested that anyone other than the Accused... tablet") when Defence put tablet access to Colebrook!'
  );

  // 5b. Invented Case 2 (R v. Clara Fenwick — Harbour Manifest):
  //     - "I called the fire brigade" is NOT a witness admission of the crime!
  //     - Quoting unadmitted letter name ("Marcus Hoyle"), sum ("£25,000"), or threat ("burn the harbour manifest") is caught!
  const harbourCase = buildInventedHarbourArsonCase();
  const legitimateNoAlternativeClosing =
    'My Lady, on the admitted Shed 4 register DOC-201 and Mr Finch’s evidence of the smoke at twenty-past eight, the defence has named no other person who opened Shed 4 under badge CF-09. The Crown invites a verdict of Guilty.';
  const checkFireBrigade = validateOpposingClosingAgainstRecord(
    legitimateNoAlternativeClosing,
    harbourCase
  );
  assert.equal(
    checkFireBrigade.valid,
    true,
    `"I called the fire brigade" must NOT trigger a false witness-admission violation! Got: ${checkFireBrigade.violations.join('; ')}`
  );

  for (const leakedSnippet of [
    'My Lady, the demand sent to Marcus Hoyle proves motive, so we invite a verdict of Guilty.',
    'My Lady, the £25,000 payment demanded before midnight proves corrupt motive, so we invite a verdict of Guilty.',
    'My Lady, the threat to burn the harbour manifest before dawn proves intent, so we invite a verdict of Guilty.',
  ]) {
    const leakCheck = validateOpposingClosingAgainstRecord(leakedSnippet, harbourCase);
    assert.equal(
      leakCheck.valid,
      false,
      `Must reject unadmitted letter leak in invented harbour case: "${leakedSnippet}"`
    );
  }

  // 5c. Invented Case 3 (R v. Dr Miles Trevithick — Pharmacy Diversion):
  //     Catches unadmitted name ("Nurse Gable"), sum ("£8,400"), date ("19 November"), and time ("03:42")!
  const pharmacyCase = buildInventedPharmacyDiversionCase();
  for (const leakedSnippet of [
    'My Lord, Nurse Gable delivered the crate at Kingsway Depot, proving guilt.',
    'My Lord, the £8,400 cash handover shows commercial motive, proving guilt.',
    'My Lord, the message on 19 November at 03:42 confirms the drop, proving guilt.',
  ]) {
    const leakCheck = validateOpposingClosingAgainstRecord(leakedSnippet, pharmacyCase);
    assert.equal(
      leakCheck.valid,
      false,
      `Must reject unadmitted screenshot leak in invented pharmacy case: "${leakedSnippet}"`
    );
  }

  // 5d. Re-check after rewrite (even with FISH_API_KEY unset):
  //     - bad, bad, bad -> stock closing in exactly 3 LLM calls
  //     - bad, then good -> returns the good speech in exactly 2 LLM calls
  const prevFish = process.env.FISH_API_KEY;
  const prevTrsFish = process.env.TRS_FISH_API_KEY;
  delete process.env.FISH_API_KEY;
  delete process.env.TRS_FISH_API_KEY;
  try {
    const oppBrief = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_harbour_arson',
      playerRole: 'DEFENCE',
    }).opposingBrief;
    let badCalls = 0;
    const safeClosing = await withMockAnthropicServer(
      () => {
        badCalls += 1;
        return {
          stop_reason: 'end_turn',
          text: 'My Lady, as DOC-207 shows, Marcus Hoyle was threatened for £25,000 to burn the harbour manifest before dawn, so convict.',
        };
      },
      () => generateOpposingClosingSpeech(harbourCase, oppBrief, 'FISH_CLAUDE')
    );
    assert.equal(badCalls, 3, `Expected 3 LLM calls for bad->bad->bad, got ${badCalls}`);
    assert.ok(
      !safeClosing.toLowerCase().includes('unadmitted material'),
      `Never splice "unadmitted material" into speech! Got: "${safeClosing}"`
    );
    assert.ok(!safeClosing.includes('Marcus Hoyle'));
    assert.ok(!safeClosing.includes('£25,000'));
    assert.equal(
      validateOpposingClosingAgainstRecord(safeClosing, harbourCase).valid,
      true,
      'Final returned closing after failed rewrites must pass validateOpposingClosingAgainstRecord!'
    );

    let recoverCalls = 0;
    const validSecondDraft =
      'My Lady, on admitted Exhibit DOC-201 and Mr Finch’s sworn evidence of smoke at Shed 4 before he called the fire brigade, the Crown invites a verdict of Guilty.';
    const recoveredClosing = await withMockAnthropicServer(
      () => {
        recoverCalls += 1;
        return {
          stop_reason: 'end_turn',
          text:
            recoverCalls === 1
              ? 'My Lady, DOC-207 and Marcus Hoyle prove a £25,000 demand, so convict.'
              : validSecondDraft,
        };
      },
      () => generateOpposingClosingSpeech(harbourCase, oppBrief, 'FISH_CLAUDE')
    );
    assert.equal(recoverCalls, 2, `Expected 2 LLM calls for bad->good rewrite, got ${recoverCalls}`);
    assert.equal(recoveredClosing, validSecondDraft);
  } finally {
    if (prevFish !== undefined) process.env.FISH_API_KEY = prevFish;
    if (prevTrsFish !== undefined) process.env.TRS_FISH_API_KEY = prevTrsFish;
  }
});

// ============================================================================
// REVIEW POINT 6: All Tests Run Anywhere (Zero Machine-Local / Scratch Paths)
// ============================================================================
test('Review Point 6 — Zero test files reference machine-local /home/antigravity or scratch directories', async () => {
  const testsDir = path.resolve('tests');
  const entries = await fs.readdir(testsDir);
  const offenders: string[] = [];
  const forbiddenPathRe = new RegExp(['/home', 'antigravity'].join('/') + '|\\.gemini/jetski|/scratch/');
  for (const name of entries) {
    if (!name.endsWith('.ts') || name === 'm15b-claude-review-fixes.test.ts') continue;
    const content = await fs.readFile(path.join(testsDir, name), 'utf8');
    if (forbiddenPathRe.test(content)) {
      offenders.push(name);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Test files must be 100% portable with zero local scratch paths; offending files: ${offenders.join(', ')}`
  );
});

// ============================================================================
// REVIEW POINT 7: Prosecuting Player Locked Out of Full Replacement After Reply
// ============================================================================
test('Review Point 7 — Once opposing Defence Counsel has replied to a Prosecuting player’s closing, wholesale replacement is blocked while STT mishearing fixes remain allowed', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-rev7-'));
  try {
    const engine = createCourtEngine(tmpDir);
    const bundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_rev7_pros',
      playerRole: 'PROSECUTION',
    });
    bundle.casePublic.currentStage = 'TRIAL_CLOSING';
    await engine.casesRepo.put(bundle.casePublic.caseId, bundle.casePublic);

    // 1. Player (PROSECUTION) delivers Closing Speech #1
    const first = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_counsel',
      speakerName: 'Crown Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'My Lord, the Crown relies upon DOC-102 and the testimony of Mr Vanse to establish guilt on all counts.',
      isAdvocacyOnly: true,
    });

    // 2. Opposing Counsel (DEFENCE) delivers Reply Closing Speech #2
    await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'char_opponent',
      speakerName: 'Defence Counsel',
      speakerRole: 'OPPOSING_COUNSEL',
      text: 'My Lord, the Crown failed completely to address the 22:18 courier gap or prove intent.',
      isAdvocacyOnly: true,
    });

    // 3. Player tries to replace their whole closing argument to answer Defence's point -> MUST BE REJECTED!
    await assert.rejects(
      () =>
        engine.appendCourtUtterance({
          caseId: bundle.casePublic.caseId,
          speakerId: 'player_counsel',
          speakerName: 'Crown Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: 'My Lord, completely new closing speech answering the 22:18 courier gap with five brand-new arguments about strongroom keys and debt ledgers.',
          isAdvocacyOnly: true,
        }),
      (err: unknown) => err instanceof LegalRuleError
    );

    // 4. Genuine STT mishearing correction ("Mr Vanse" -> "Mr Vance") IS permitted!
    const sttFixed = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_counsel',
      speakerName: 'Crown Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'My Lord, the Crown relies upon DOC-102 and the testimony of Mr Vance to establish guilt on all counts.',
      isAdvocacyOnly: true,
    });
    assert.ok(sttFixed.caseState.playerClosingTranscript?.includes('Mr Vance'));
    assert.equal(sttFixed.utterance.utteranceId, first.utterance.utteranceId);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// REVIEW POINT 8: Trials Past 300 Turns Preserve Structured Earlier Evidence Summary
// ============================================================================
test('Review Point 8 — When non-struck courtroom turns exceed 300, OpposingCounselProjection preserves a structured summary of earlier sworn evidence instead of silently cutting it', () => {
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_rev8_long',
    playerRole: 'DEFENCE',
  });
  const c = bundle.casePublic;
  c.currentStage = 'TRIAL_DEFENCE_CASE';
  c.dossier[0]!.exhibitStatus = 'ADMITTED';

  c.courtTranscript = [];
  // Early critical testimony at Turn #2 (will sit outside the last 300 turns once we reach 325 turns!)
  c.courtTranscript.push(
    {
      utteranceId: 'ct_early_q1',
      sequenceNumber: 1,
      timestamp: '2026-12-28T19:00:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'player_counsel',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'Mr Arthur Pendelton, when did you seal the strongroom lock?',
      referencedEvidenceIds: [c.dossier[0]!.evidenceId],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    {
      utteranceId: 'ct_early_a1',
      sequenceNumber: 2,
      timestamp: '2026-12-28T19:00:10.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Arthur Pendelton',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'I locked the strongroom inner grille at exactly 18:45 and logged tag 77B.',
      referencedEvidenceIds: [c.dossier[0]!.evidenceId],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    }
  );

  for (let seq = 3; seq <= 325; seq++) {
    c.courtTranscript.push({
      utteranceId: `ct_fill_${seq}`,
      sequenceNumber: seq,
      timestamp: '2026-12-28T20:00:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: seq % 2 === 1 ? 'char_opponent' : 'char_witness_2',
      speakerName: seq % 2 === 1 ? 'Crown Counsel' : 'Dr Priya Nair',
      speakerRole: seq % 2 === 1 ? 'OPPOSING_COUNSEL' : 'NEUTRAL_EXPERT_OR_WITNESS',
      text: `Routine examination turn number ${seq}.`,
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    });
  }

  const proj = buildOpposingCounselProjection(c, bundle.opposingBrief) as ReturnType<
    typeof buildOpposingCounselProjection
  > & {
    earlierCourtRecordSummary?: string;
  };
  assert.equal(proj.recentCourtTranscript.length, 300);
  assert.ok(
    typeof proj.earlierCourtRecordSummary === 'string' && proj.earlierCourtRecordSummary.length > 20,
    'Expected earlierCourtRecordSummary populated when transcript exceeds 300 non-struck turns'
  );
  assert.ok(proj.earlierCourtRecordSummary!.includes('Arthur Pendelton'));
  assert.ok(proj.earlierCourtRecordSummary!.includes('18:45'));
  assert.ok(proj.earlierCourtRecordSummary!.includes(c.dossier[0]!.evidenceId));
});
