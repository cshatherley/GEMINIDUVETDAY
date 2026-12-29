/**
 * THE RECORD STANDS — Round 3 Review Regression Suite for Section B (Items 3 & 4)
 *
 * Verified to FAIL 0/2 on the pre-fix merge commit on feat/gpt-thinking-provider and PASS 2/2 after:
 * - Item 3 (B3 live voice duplex, GPT + Claude):
 *   1. Refusal after spoken text -> ONE attempt spoken (never speaks a 2nd answer on retry),
 *      recoverable error sent, ZERO testimony saved, paid usage recorded.
 *   2. Persistent cut-off after spoken text + both continuations -> ONE attempt spoken,
 *      recoverable error sent, ZERO testimony saved, paid usage recorded.
 *   3. Stream throws mid-stream after spoken text -> ONE attempt spoken, recoverable error,
 *      ZERO testimony saved, paid usage recorded.
 *   4. Empty first attempt (nothing sent to onTextChunk) -> retries once and succeeds.
 * - Item 4 (B5 daily spend counter initialization):
 *   An existing $5.00 ledger entry today with no `daily_spend_YYYY-MM-DD` counter document yet,
 *   followed by a $1.00 paid call -> `getTodaySpendUsd()` === $6.00 (seeded from today's ledger
 *   without double-counting the $1.00 call).
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { FishAudioClient } from 'fish-audio';

import * as configMod from '../server/config.js';
import {
  CaseProviderUnavailableError,
  getTodaySpendUsd,
  getUsageSummary,
  recordProviderUsage,
} from '../server/security/session-auth.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { streamClaudeDuplexWitnessReply } from '../server/domains/voice/claude-nonjudge-client.js';
import { runFishLive3DuplexSession } from '../server/domains/voice/fish-live3-bridge.js';
import { streamGptDuplexWitnessReply } from '../server/domains/voice/gpt-nonjudge-client.js';
import { seedPortableFixtureToDir } from './fixtures/invented-trial-fixtures.js';

function createControllableAsyncQueue<T>() {
  const queue: T[] = [];
  let resolver: ((res: IteratorResult<T>) => void) | null = null;
  let ended = false;

  return {
    push(item: T) {
      if (ended) return;
      if (resolver) {
        const r = resolver;
        resolver = null;
        r({ value: item, done: false });
      } else {
        queue.push(item);
      }
    },
    close() {
      ended = true;
      if (resolver) {
        const r = resolver;
        resolver = null;
        r({ value: undefined as unknown as T, done: true });
      }
    },
    [Symbol.asyncIterator](): AsyncIterator<T> {
      return {
        next(): Promise<IteratorResult<T>> {
          if (queue.length > 0) {
            return Promise.resolve({ value: queue.shift()!, done: false });
          }
          if (ended) {
            return Promise.resolve({ value: undefined as unknown as T, done: true });
          }
          return new Promise((resolve) => {
            resolver = resolve;
          });
        },
      };
    },
  };
}

// ============================================================================
// ITEM 3 (B3 live voice): Witness never speaks two answers on refusal / persistent
// cut-off / mid-stream error after partial spoken text; records usage; saves 0 testimony;
// still retries once when attempt 1 spoke 0 chunks
// ============================================================================
test('Item 3 — GPT and Claude live duplex never speak two answers after partial spoken text (refusal, persistent cut-off, mid-stream error), record usage, save zero testimony, and still retry when attempt 1 spoke nothing', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m16c-item3-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevCfgDataDir = configMod.SERVER_CONFIG.dataDir;
  const prevOaiUrl = process.env.OPENAI_BASE_URL;
  const prevOaiKey = process.env.OPENAI_API_KEY;
  const prevAnthUrl = process.env.ANTHROPIC_BASE_URL;
  const prevAnthKey = process.env.ANTHROPIC_API_KEY;
  const prevFishKey = process.env.FISH_API_KEY;

  type StreamScenario =
    | 'REFUSAL_AFTER_SPOKEN'
    | 'CUTOFF_AFTER_SPOKEN'
    | 'THROW_AFTER_SPOKEN'
    | 'EMPTY_THEN_GOOD';

  let gptScenario: StreamScenario = 'REFUSAL_AFTER_SPOKEN';
  let claudeScenario: StreamScenario = 'REFUSAL_AFTER_SPOKEN';
  let gptStreamAttempt = 0;
  let claudeStreamAttempt = 0;

  const mockSseServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      const body = JSON.parse(bodyStr || '{}') as { stream?: boolean };

      // 1. OpenAI Responses API (/v1/responses)
      if (req.url?.includes('/responses')) {
        if (body.stream) {
          gptStreamAttempt += 1;
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });

          if (gptScenario === 'EMPTY_THEN_GOOD') {
            if (gptStreamAttempt === 1) {
              res.write(
                `data: ${JSON.stringify({
                  type: 'response.completed',
                  response: {
                    id: 'resp_gpt_emp_1',
                    status: 'completed',
                    output: [],
                    usage: { input_tokens: 120, output_tokens: 0 },
                  },
                })}\n\n`
              );
              res.end('data: [DONE]\n\n');
              return;
            }
            res.write(
              `data: ${JSON.stringify({
                type: 'response.output_text.delta',
                delta: 'I left the building at half past nine by the side door.',
              })}\n\n`
            );
            res.write(
              `data: ${JSON.stringify({
                type: 'response.completed',
                response: {
                  id: 'resp_gpt_good_2',
                  status: 'completed',
                  output: [],
                  usage: { input_tokens: 130, output_tokens: 16 },
                },
              })}\n\n`
            );
            res.end('data: [DONE]\n\n');
            return;
          }

          // First vs second attempt spoken text (so a buggy retry would visibly speak a 2nd answer!)
          const firstSpokenSentence1 =
            'I was in the committee room until about nine o clock.';
          const firstSpokenTail = ' Then I ';
          const secondRetryAnswer =
            'I left the building at half past nine by the side door.';

          res.write(
            `data: ${JSON.stringify({
              type: 'response.created',
              response: {
                id: `resp_gpt_${gptStreamAttempt}`,
                usage: { input_tokens: 210, output_tokens: 0 },
              },
            })}\n\n`
          );
          if (gptStreamAttempt === 1) {
            res.write(
              `data: ${JSON.stringify({
                type: 'response.output_text.delta',
                delta: firstSpokenSentence1,
              })}\n\n`
            );
            res.write(
              `data: ${JSON.stringify({
                type: 'response.output_text.delta',
                delta: firstSpokenTail,
              })}\n\n`
            );
          } else {
            res.write(
              `data: ${JSON.stringify({
                type: 'response.output_text.delta',
                delta: secondRetryAnswer,
              })}\n\n`
            );
          }

          if (gptScenario === 'REFUSAL_AFTER_SPOKEN' && gptStreamAttempt === 1) {
            res.write(
              `data: ${JSON.stringify({
                type: 'response.refusal.done',
                refusal: 'Cannot continue.',
              })}\n\n`
            );
            res.write(
              `data: ${JSON.stringify({
                type: 'response.completed',
                response: {
                  id: 'resp_gpt_ref_1',
                  status: 'completed',
                  output: [
                    {
                      type: 'message',
                      content: [{ type: 'refusal', refusal: 'Cannot continue.' }],
                    },
                  ],
                  usage: { input_tokens: 210, output_tokens: 18 },
                },
              })}\n\n`
            );
            res.end('data: [DONE]\n\n');
            return;
          }

          if (gptScenario === 'CUTOFF_AFTER_SPOKEN' && gptStreamAttempt === 1) {
            res.write(
              `data: ${JSON.stringify({
                type: 'response.incomplete',
                response: {
                  id: 'resp_gpt_cut_1',
                  status: 'incomplete',
                  incomplete_details: { reason: 'max_output_tokens' },
                  usage: { input_tokens: 210, output_tokens: 18 },
                },
              })}\n\n`
            );
            res.end('data: [DONE]\n\n');
            return;
          }

          if (gptScenario === 'THROW_AFTER_SPOKEN' && gptStreamAttempt === 1) {
            res.write(
              `event: error\ndata: ${JSON.stringify({
                type: 'error',
                error: { message: 'Upstream GPT stream dropped mid-sentence', code: 'server_error' },
              })}\n\n`
            );
            res.end();
            return;
          }

          res.write(
            `data: ${JSON.stringify({
              type: 'response.completed',
              response: {
                id: `resp_gpt_fallback_${gptStreamAttempt}`,
                status: 'completed',
                output: [],
                usage: { input_tokens: 210, output_tokens: 16 },
              },
            })}\n\n`
          );
          res.end('data: [DONE]\n\n');
          return;
        }

        // Non-streaming continuation calls (`CUTOFF_AFTER_SPOKEN` -> stay incomplete after both continuations!)
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'resp_gpt_cont_incomplete',
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            output_text: 'walked down toward the',
            usage: { input_tokens: 230, output_tokens: 8 },
          })
        );
        return;
      }

      // 2. Anthropic Messages API (/v1/messages)
      if (req.url?.includes('/messages')) {
        if (body.stream) {
          claudeStreamAttempt += 1;
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });

          const writeSse = (event: string, data: unknown) => {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
          };

          writeSse('message_start', {
            type: 'message_start',
            message: {
              id: `msg_cl_${claudeStreamAttempt}`,
              type: 'message',
              role: 'assistant',
              model: 'claude-haiku-5-5',
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 240, output_tokens: 1 },
            },
          });

          if (claudeScenario === 'EMPTY_THEN_GOOD') {
            if (claudeStreamAttempt === 1) {
              writeSse('message_delta', {
                type: 'message_delta',
                delta: { stop_reason: 'end_turn', stop_sequence: null },
                usage: { output_tokens: 0 },
              });
              writeSse('message_stop', { type: 'message_stop' });
              res.end();
              return;
            }
            writeSse('content_block_start', {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'text', text: '' },
            });
            writeSse('content_block_delta', {
              type: 'content_block_delta',
              index: 0,
              delta: {
                type: 'text_delta',
                text: 'I left the building at half past nine by the side door.',
              },
            });
            writeSse('content_block_stop', { type: 'content_block_stop', index: 0 });
            writeSse('message_delta', {
              type: 'message_delta',
              delta: { stop_reason: 'end_turn', stop_sequence: null },
              usage: { output_tokens: 16 },
            });
            writeSse('message_stop', { type: 'message_stop' });
            res.end();
            return;
          }

          const firstSpokenSentence1 =
            'I was in the committee room until about nine o clock.';
          const firstSpokenTail = ' Then I ';
          const secondRetryAnswer =
            'I left the building at half past nine by the side door.';

          writeSse('content_block_start', {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          });
          if (claudeStreamAttempt === 1) {
            writeSse('content_block_delta', {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: firstSpokenSentence1 },
            });
            writeSse('content_block_delta', {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: firstSpokenTail },
            });
          } else {
            writeSse('content_block_delta', {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: secondRetryAnswer },
            });
          }

          if (claudeScenario === 'THROW_AFTER_SPOKEN' && claudeStreamAttempt === 1) {
            writeSse('error', {
              type: 'error',
              error: {
                type: 'overloaded_error',
                message: 'Upstream Claude stream dropped mid-sentence',
              },
            });
            res.end();
            return;
          }

          writeSse('content_block_stop', { type: 'content_block_stop', index: 0 });
          const stopReason =
            claudeScenario === 'REFUSAL_AFTER_SPOKEN' && claudeStreamAttempt === 1
              ? 'refusal'
              : claudeScenario === 'CUTOFF_AFTER_SPOKEN' && claudeStreamAttempt === 1
                ? 'max_tokens'
                : 'end_turn';
          writeSse('message_delta', {
            type: 'message_delta',
            delta: { stop_reason: stopReason, stop_sequence: null },
            usage: { output_tokens: 19 },
          });
          writeSse('message_stop', { type: 'message_stop' });
          res.end();
          return;
        }

        // Non-streaming Claude continuation calls (`CUTOFF_AFTER_SPOKEN` -> remain max_tokens & unfinished!)
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'msg_cl_cont_incomplete',
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-5-5',
            stop_reason: 'max_tokens',
            content: [{ type: 'text', text: 'walked down toward the' }],
            usage: { input_tokens: 250, output_tokens: 7 },
          })
        );
        return;
      }

      res.writeHead(404).end();
    });
  });

  await new Promise<void>((resolve) => mockSseServer.listen(0, '127.0.0.1', resolve));
  const port = (mockSseServer.address() as { port: number }).port;
  const origDuplexDesc = Object.getOwnPropertyDescriptor(FishAudioClient.prototype, 'duplex');

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;
    process.env.OPENAI_API_KEY = 'sk-test-item3-gpt';
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-item3-claude';
    process.env.FISH_API_KEY = 'fish-test-item3-duplex';

    // -------------------------------------------------------------------------
    // Part A: Direct streamGptDuplexWitnessReply & streamClaudeDuplexWitnessReply
    // -------------------------------------------------------------------------
    for (const scenario of [
      'REFUSAL_AFTER_SPOKEN',
      'CUTOFF_AFTER_SPOKEN',
      'THROW_AFTER_SPOKEN',
    ] as const) {
      // 1. GPT
      gptScenario = scenario;
      gptStreamAttempt = 0;
      const gptSpokenChunks: string[] = [];
      const gptCaseBucket = `live_gpt_item3_${scenario.toLowerCase()}`;

      await assert.rejects(
        () =>
          streamGptDuplexWitnessReply({
            caseId: gptCaseBucket,
            characterId: 'char_witness_1',
            basePersonaInstructions: 'You are a courtroom witness.',
            history: [],
            currentUserQuestion: 'Where were you at nine o’clock?',
            abortSignal: new AbortController().signal,
            onTextChunk: async (chunk) => {
              gptSpokenChunks.push(chunk);
            },
          }),
        (err: unknown) => err instanceof CaseProviderUnavailableError
      );

      assert.equal(
        gptStreamAttempt,
        1,
        `GPT ${scenario}: must NOT launch a 2nd stream retry once chunks were spoken (got ${gptStreamAttempt} stream attempts)`
      );
      assert.ok(
        !gptSpokenChunks.join('').includes('left the building at half past nine'),
        `GPT ${scenario}: must never speak a second answer to onTextChunk`
      );
      const gptUsage = await getUsageSummary(gptCaseBucket);
      assert.ok(
        gptUsage.callCount >= 1 && gptUsage.totalEstimatedCostUsd > 0,
        `GPT ${scenario}: paid token usage MUST be recorded on failed partial stream (got calls=${gptUsage.callCount}, cost=${gptUsage.totalEstimatedCostUsd})`
      );

      // 2. Claude
      claudeScenario = scenario;
      claudeStreamAttempt = 0;
      const claudeSpokenChunks: string[] = [];
      const claudeCaseBucket = `live_claude_item3_${scenario.toLowerCase()}`;

      await assert.rejects(
        () =>
          streamClaudeDuplexWitnessReply({
            caseId: claudeCaseBucket,
            basePersonaInstructions: 'You are a courtroom witness.',
            history: [],
            currentUserQuestion: 'Where were you at nine o’clock?',
            abortSignal: new AbortController().signal,
            onTextChunk: async (chunk) => {
              claudeSpokenChunks.push(chunk);
            },
          }),
        (err: unknown) => err instanceof CaseProviderUnavailableError
      );

      assert.equal(
        claudeStreamAttempt,
        1,
        `Claude ${scenario}: must NOT launch a 2nd stream retry once chunks were spoken (got ${claudeStreamAttempt} stream attempts)`
      );
      assert.ok(
        !claudeSpokenChunks.join('').includes('left the building at half past nine'),
        `Claude ${scenario}: must never speak a second answer to onTextChunk`
      );
      const claudeUsage = await getUsageSummary(claudeCaseBucket);
      assert.ok(
        claudeUsage.callCount >= 1 && claudeUsage.totalEstimatedCostUsd > 0,
        `Claude ${scenario}: paid token usage MUST be recorded on failed partial stream (got calls=${claudeUsage.callCount}, cost=${claudeUsage.totalEstimatedCostUsd})`
      );
    }

    // Empty first attempt (0 chunks spoken) -> STILL retries once and succeeds on BOTH providers!
    gptScenario = 'EMPTY_THEN_GOOD';
    gptStreamAttempt = 0;
    const gptRetryChunks: string[] = [];
    const gptRecovered = await streamGptDuplexWitnessReply({
      caseId: 'live_gpt_item3_empty_retry',
      basePersonaInstructions: 'You are a courtroom witness.',
      history: [],
      currentUserQuestion: 'When did you leave?',
      abortSignal: new AbortController().signal,
      onTextChunk: async (chunk) => {
        gptRetryChunks.push(chunk);
      },
    });
    assert.equal(gptStreamAttempt, 2, 'GPT empty 1st attempt must retry once');
    assert.match(gptRecovered.fullGeneratedText, /left the building at half past nine/);
    assert.match(gptRetryChunks.join(''), /left the building at half past nine/);

    claudeScenario = 'EMPTY_THEN_GOOD';
    claudeStreamAttempt = 0;
    const claudeRetryChunks: string[] = [];
    const claudeRecovered = await streamClaudeDuplexWitnessReply({
      caseId: 'live_claude_item3_empty_retry',
      basePersonaInstructions: 'You are a courtroom witness.',
      history: [],
      currentUserQuestion: 'When did you leave?',
      abortSignal: new AbortController().signal,
      onTextChunk: async (chunk) => {
        claudeRetryChunks.push(chunk);
      },
    });
    assert.equal(claudeStreamAttempt, 2, 'Claude empty 1st attempt must retry once');
    assert.match(claudeRecovered.fullGeneratedText, /left the building at half past nine/);
    assert.match(claudeRetryChunks.join(''), /left the building at half past nine/);

    // -------------------------------------------------------------------------
    // Part B: Full runFishLive3DuplexSession bridge verification (GPT + Claude)
    // Verifies that when partial text was sent to Fish replyText before refusal/cut-off,
    // even if Fish emits reply.done with heard_text, ZERO testimony is saved to the case
    // and the client receives a recoverable CASE_PROVIDER_UNAVAILABLE error!
    // -------------------------------------------------------------------------
    for (const provider of ['GPT', 'CLAUDE'] as const) {
      const caseId = `live_bridge_item3_${provider.toLowerCase()}`;
      const seeded = await seedPortableFixtureToDir(path.join(tmpDir, provider), caseId);
      const ce = createCourtEngine(path.join(tmpDir, provider));
      const tv = createTruthVaultRepositories(path.join(tmpDir, provider));
      const wit = seeded.casePublic.cast.find((c) => c.courtRole === 'PROSECUTION_WITNESS')!;

      await ce.casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new Error('missing');
        curr.thinkingProvider = provider;
        curr.currentStage = 'TRIAL_PROSECUTION_CASE';
        curr.activeWitnessId = wit.characterId;
        curr.activeExaminationMode = 'CROSS';
        curr.courtTranscript = [];
        return { next: curr, result: curr };
      });
      const freshCase = (await ce.getCase(caseId))!;

      const fishEvents = createControllableAsyncQueue<Record<string, unknown>>();
      const replyTextsSentToFish: Array<{ replyId: string; text: string }> = [];

      Object.defineProperty(FishAudioClient.prototype, 'duplex', {
        configurable: true,
        get() {
          return {
            converse() {
              return {
                [Symbol.asyncIterator]() {
                  return fishEvents[Symbol.asyncIterator]();
                },
                async replyText(replyId: string, text: string) {
                  if (text) replyTextsSentToFish.push({ replyId, text });
                },
                async cancelReply(replyId: string) {
                  // Simulate Fish emitting reply.done with partial heard_text on cancellation
                  fishEvents.push({
                    type: 'reply.done',
                    reply_id: replyId,
                    status: 'interrupted',
                    heard_text: 'I was in the committee room until about nine o clock',
                  });
                },
                async close() {
                  fishEvents.close();
                },
              };
            },
          };
        },
      });

      if (provider === 'GPT') {
        gptScenario = 'REFUSAL_AFTER_SPOKEN';
        gptStreamAttempt = 0;
      } else {
        claudeScenario = 'CUTOFF_AFTER_SPOKEN';
        claudeStreamAttempt = 0;
      }

      const wsMessages: Array<Record<string, unknown>> = [];
      const fakeWs = Object.assign(new EventEmitter(), {
        readyState: 1,
        OPEN: 1,
        ping() {},
      });

      const session = await runFishLive3DuplexSession({
        voiceSessionId: `vs_${provider}`,
        playerId: 'player_item3',
        caseId,
        characterId: wit.characterId,
        isPrep: false,
        isTrialExam: true,
        casePublic: freshCase,
        profile: wit,
        basePersonaInstructions: 'You are a sworn witness.',
        initialShownExhibits: [],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        clientWs: fakeWs as any,
        sendClient: (payload) => {
          wsMessages.push(payload);
        },
        courtEngine: ce,
        truthVault: tv,
        updateCharacterStateFromTurn: async () => {},
        getLiveAvatar: () => null,
        isAvatarViewConnected: () => false,
        isWantAvatarVideo: () => false,
        setWantAvatarVideo: () => {},
        setAvatarViewConnected: () => {},
        startAvatarIfConfigured: async () => {},
        stopAvatarMidCall: () => {},
        resetIdleTimer: () => {},
        onSpeechInputTimestamp: () => {},
        getLastSpeechInputAtMs: () => Date.now(),
        closeSessionAll: async () => {},
      });

      fishEvents.push({ type: 'session.ready', text_rules: { numbers: 'spoken' } });
      fishEvents.push({
        type: 'turn.committed',
        turn_id: 'turn_1',
        text: 'Where were you at nine o’clock that evening?',
      });

      // Wait for stream + error handling + any queued reply.done processing
      const deadline = Date.now() + 2500;
      while (
        !wsMessages.some((m) => m.type === 'error') &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 25));
      }
      await new Promise((r) => setTimeout(r, 60));
      await session.closeFishTransport();

      assert.ok(
        wsMessages.some(
          (m) => m.type === 'error' && m.code === 'CASE_THINKING_PROVIDER_UNAVAILABLE'
        ),
        `${provider} duplex bridge must emit recoverable CASE_THINKING_PROVIDER_UNAVAILABLE error`
      );
      assert.ok(
        !replyTextsSentToFish.map((r) => r.text).join('').includes('left the building'),
        `${provider} duplex bridge must never send a second answer to Fish`
      );

      const persistedCase = (await ce.getCase(caseId))!;
      assert.equal(
        persistedCase.courtTranscript.length,
        0,
        `${provider} duplex bridge must save ZERO testimony turns when reply fails after partial spoken text (got ${persistedCase.courtTranscript.length})`
      );
    }
  } finally {
    if (origDuplexDesc) {
      Object.defineProperty(FishAudioClient.prototype, 'duplex', origDuplexDesc);
    }
    configMod.SERVER_CONFIG.dataDir = prevCfgDataDir;
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevOaiUrl === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = prevOaiUrl;
    if (prevOaiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOaiKey;
    if (prevAnthUrl === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = prevAnthUrl;
    if (prevAnthKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthKey;
    if (prevFishKey === undefined) delete process.env.FISH_API_KEY;
    else process.env.FISH_API_KEY = prevFishKey;
    await new Promise<void>((resolve) => mockSseServer.close(() => resolve()));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// ITEM 4 (B5 daily counter seed): Existing $5.00 ledger entry today + no counter doc
// yet, followed by a $1.00 paid call -> getTodaySpendUsd() === $6.00 (never drops $5,
// never double-counts the $1)
// ============================================================================
test('Item 4 — Creating daily_spend_YYYY-MM-DD seeds from today’s existing usage_ledger total without double-counting the new call ($5 existing + $1 call = $6)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m16c-item4-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevCfgDataDir = configMod.SERVER_CONFIG.dataDir;

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;

    const nowIso = new Date().toISOString();
    const todayUtc = nowIso.slice(0, 10);

    // Seed an existing $5.00 usage_ledger entry from earlier today BEFORE daily_spend_YYYY-MM-DD exists
    const ledgerDir = path.join(tmpDir, 'usage_ledger');
    await fs.mkdir(ledgerDir, { recursive: true });
    await fs.writeFile(
      path.join(ledgerDir, 'case_earlier_today_predeploy.json'),
      JSON.stringify({
        id: 'case_earlier_today_predeploy',
        totalEstimatedCostUsd: 5.0,
        entries: [
          {
            timestamp: `${todayUtc}T01:00:00.000Z`,
            caseId: 'case_earlier_today_predeploy',
            provider: 'anthropic',
            agent: 'BLIND_JUDGE',
            stage: 'VERDICT_DELIBERATION',
            operation: 'blind_judge_verdict',
            model: 'claude-sonnet-5-6',
            inputTokens: 100_000,
            outputTokens: 10_000,
            estimatedCostUsd: 5.0,
            latencyMs: 1200,
          },
        ],
      }),
      'utf8'
    );

    // Confirm before any new call that no atomic daily counter file exists yet and getTodaySpendUsd sees $5.00
    const counterPath = path.join(tmpDir, 'server_vault', `daily_spend_${todayUtc}.json`);
    await assert.rejects(() => fs.access(counterPath));
    assert.equal(await getTodaySpendUsd(), 5.0);

    // Record a new $1.00 paid call -> creates daily_spend_YYYY-MM-DD starting from $5.00 + $1.00 = $6.00!
    await recordProviderUsage({
      caseId: 'case_postdeploy_new_call',
      provider: 'openai',
      operation: 'witness_turn',
      model: 'gpt-6.1-terra',
      inputTokens: 200_000,
      outputTokens: 160_000,
      estimatedCostUsd: 1.0,
      latencyMs: 250,
    });

    assert.equal(
      await getTodaySpendUsd(),
      6.0,
      'Expected $5.00 earlier today + $1.00 new call = $6.00 total today spend'
    );

    // And a subsequent $0.50 call increments atomically to $6.50 without re-seeding
    await recordProviderUsage({
      caseId: 'case_postdeploy_new_call',
      provider: 'openai',
      operation: 'witness_turn',
      model: 'gpt-6.1-terra',
      inputTokens: 100_000,
      outputTokens: 80_000,
      estimatedCostUsd: 0.5,
      latencyMs: 180,
    });
    assert.equal(await getTodaySpendUsd(), 6.5);
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevCfgDataDir;
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
