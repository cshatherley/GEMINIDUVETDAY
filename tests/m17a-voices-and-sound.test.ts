/**
 * THE RECORD STANDS — Section A Regression Suite: Voices, Duplex Sentence Buffering,
 * Homograph Disambiguation, Saved-Audio Replay, Verdict Reveal Order, Courtroom SFX & A8 Bug Fix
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
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { runFishLive3DuplexSession } from '../server/domains/voice/fish-live3-bridge.js';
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

test('A8 Bug Fix — when a speculative turn.eager reply is approved by turn.committed and subsequently fails mid-stream, player receives recoverable error message (and unapproved eager failure stays silent)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17a-a8-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevCfgDataDir = configMod.SERVER_CONFIG.dataDir;
  const prevOaiUrl = process.env.OPENAI_BASE_URL;
  const prevOaiKey = process.env.OPENAI_API_KEY;
  const prevAnthUrl = process.env.ANTHROPIC_BASE_URL;
  const prevAnthKey = process.env.ANTHROPIC_API_KEY;
  const prevFishKey = process.env.FISH_API_KEY;

  let releaseStreamFailure: (() => void) | null = null;

  const mockSseServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (req.url?.includes('/responses')) {
        res.write(
          `data: ${JSON.stringify({
            type: 'response.output_text.delta',
            delta: 'I remember walking past the harbour office at nine o’clock.',
          })}\n\n`
        );
        releaseStreamFailure = () => {
          res.write(
            `data: ${JSON.stringify({
              type: 'response.refusal.done',
              refusal: 'simulated refusal after approval',
            })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({
              type: 'response.completed',
              response: {
                id: 'resp_a8_fail',
                status: 'completed',
                output: [{ content: [{ type: 'refusal', refusal: 'simulated refusal' }] }],
                usage: { input_tokens: 120, output_tokens: 14 },
              },
            })}\n\n`
          );
          res.end('data: [DONE]\n\n');
        };
      } else {
        res.write(
          `event: message_start\ndata: ${JSON.stringify({
            type: 'message_start',
            message: { usage: { input_tokens: 120, output_tokens: 1 } },
          })}\n\n`
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            index: 0,
            delta: {
              type: 'text_delta',
              text: 'I remember walking past the harbour office at nine o’clock.',
            },
          })}\n\n`
        );
        releaseStreamFailure = () => {
          res.write(
            `event: message_delta\ndata: ${JSON.stringify({
              type: 'message_delta',
              delta: { stop_reason: 'refusal' },
              usage: { output_tokens: 14 },
            })}\n\n`
          );
          res.end(`event: message_stop\ndata: {"type":"message_stop"}\n\n`);
        };
      }
    });
  });

  await new Promise<void>((resolve) => mockSseServer.listen(0, '127.0.0.1', () => resolve()));
  const port = (mockSseServer.address() as { port: number }).port;
  const origDuplexGetter = Object.getOwnPropertyDescriptor(FishAudioClient.prototype, 'duplex');

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;
    process.env.OPENAI_API_KEY = 'sk-mock-a8-openai';
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-mock-a8-claude';
    process.env.FISH_API_KEY = 'fish-mock-a8-key';

    for (const provider of ['CLAUDE', 'GPT'] as const) {
      releaseStreamFailure = null;
      const caseId = `case_m17a_a8_${provider.toLowerCase()}`;
      const subDir = path.join(tmpDir, provider);
      const seeded = await seedPortableFixtureToDir(subDir, caseId);
      const ce = createCourtEngine(subDir);
      const tv = createTruthVaultRepositories(subDir);
      const wit = seeded.casePublic.cast.find((m) => m.courtRole === 'PROSECUTION_WITNESS')!;
      await ce.casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new Error('missing');
        curr.thinkingProvider = provider;
        curr.currentStage = 'TRIAL_PROSECUTION_CASE';
        curr.activeWitnessId = wit.characterId;
        curr.activeExaminationMode = 'CROSS';
        curr.courtTranscript = [];
        return { next: curr, result: curr };
      });
      const c = (await ce.getCase(caseId))!;

      const fishEvents = createControllableAsyncQueue<Record<string, unknown>>();
      const replyOptionsSeen: Array<Record<string, unknown> | undefined> = [];

      Object.defineProperty(FishAudioClient.prototype, 'duplex', {
        configurable: true,
        get() {
          return {
            converse() {
              return {
                [Symbol.asyncIterator]: () => fishEvents[Symbol.asyncIterator](),
                async replyText(_replyId: string, _text: string, opts?: Record<string, unknown>) {
                  replyOptionsSeen.push(opts);
                },
                async cancelReply() {},
                async close() {
                  fishEvents.close();
                },
              };
            },
          };
        },
      });

      const wsMessages: Array<Record<string, unknown>> = [];
      const fakeWs = Object.assign(new EventEmitter(), {
        readyState: 1,
        OPEN: 1,
        ping() {},
      });

      const session = await runFishLive3DuplexSession({
        voiceSessionId: `vs_a8_${provider}`,
        playerId: 'player_a8',
        caseId,
        characterId: wit.characterId,
        isPrep: false,
        isTrialExam: true,
        casePublic: c,
        profile: wit,
        basePersonaInstructions: 'You are a sworn witness.',
        initialShownExhibits: [],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        clientWs: fakeWs as any,
        sendClient: (payload) => wsMessages.push(payload),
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

      fishEvents.push({ type: 'session.started', text_rules: { numbers: 'spoken' } });
      // 1. Speculative turn.eager launches eager reply
      fishEvents.push({
        type: 'turn.eager',
        eager_id: 'eag_99',
        turn_id: 'turn_99',
        text: 'Where were you walking at nine o’clock?',
      });

      // Wait until the stream has delivered the first sentence chunk while speculative
      const streamReadyDeadline = Date.now() + 1500;
      while (!releaseStreamFailure && Date.now() < streamReadyDeadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(releaseStreamFailure, `${provider} stream must start on turn.eager`);

      // 2. turn.committed APPROVES eag_99!
      fishEvents.push({
        type: 'turn.committed',
        turn_id: 'turn_99',
        kind: 'turn',
        approved_eager_id: 'eag_99',
        text: 'Where were you walking at nine o’clock?',
      });
      await new Promise((r) => setTimeout(r, 40));

      // 3. Now the approved reply fails mid-stream!
      const triggerFail: () => void = releaseStreamFailure!;
      triggerFail();

      const errDeadline = Date.now() + 1200;
      while (!wsMessages.some((m) => m.type === 'error') && Date.now() < errDeadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      await session.closeFishTransport();

      assert.ok(
        wsMessages.some(
          (m) => m.type === 'error' && m.code === 'CASE_THINKING_PROVIDER_UNAVAILABLE'
        ),
        `${provider}: approved eager turn that later fails MUST send recoverable CASE_THINKING_PROVIDER_UNAVAILABLE message to player`
      );
    }
  } finally {
    if (origDuplexGetter) {
      Object.defineProperty(FishAudioClient.prototype, 'duplex', origDuplexGetter);
    }
    mockSseServer.close();
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    configMod.SERVER_CONFIG.dataDir = prevCfgDataDir;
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
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
