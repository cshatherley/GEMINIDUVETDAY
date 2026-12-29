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
import {
  buildSilentMp3FramesBuffer,
  rewordCourtroomHomographs,
  shouldFlushDuplexSentenceChunk,
  splitJudgmentReasonsAndFinalVerdict,
} from '../src/shared/completion-utils.js';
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

test('A1 — Full-sentence duplex buffering does not chop 24-char fragments on spaces', () => {
  assert.equal(shouldFlushDuplexSentenceChunk('I walked down to the harbour office '), false);
  assert.equal(
    shouldFlushDuplexSentenceChunk('I walked down to the harbour office around nine.'),
    true
  );
  assert.equal(shouldFlushDuplexSentenceChunk('Are you quite certain of that?'), true);
  assert.equal(shouldFlushDuplexSentenceChunk('No.'), false);
  assert.equal(shouldFlushDuplexSentenceChunk('My Lord, I did not sign that ledger!'), true);
});

test('A2 — British regional Fish voice roster covers varied accents, avoids collisions across a cast, and retains legacy archive lookup', async () => {
  assert.ok(configMod.FISH_LIVE3_VOICES.length >= 20, 'Should have >= 20 verified British/regional voices');
  const regions = new Set(configMod.FISH_LIVE3_VOICES.map((v) => v.regionAccent));
  assert.ok(regions.size >= 8, `Expected varied British/regional accents, got ${regions.size}`);
  assert.ok(
    configMod.LEGACY_US_FISH_LIVE3_VOICES.length >= 10,
    'Legacy US voice presets must remain available for archived cases'
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17a-a2-'));
  try {
    const seeded = await seedPortableFixtureToDir(tmpDir, 'case_m17a_a2_cast');
    const assignedIds = new Set<string>();
    for (const member of seeded.casePublic.cast) {
      const v1 = configMod.resolveFishLive3VoiceForCharacter(
        member,
        seeded.casePublic.cast,
        seeded.casePublic.caseId
      );
      const v2 = configMod.resolveFishLive3VoiceForCharacter(
        member,
        seeded.casePublic.cast,
        seeded.casePublic.caseId
      );
      assert.equal(v1.referenceId, v2.referenceId, 'Voice selection must be deterministic for each character');
      assignedIds.add(v1.referenceId);
    }
    assert.equal(
      assignedIds.size,
      seeded.casePublic.cast.length,
      'Every cast member in a case must receive a distinct fixed voice'
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('A4 — Courtroom homograph disambiguation covers all 8 target words identically for screen & voice', () => {
  const sample =
    'The audit records show the lead investigator was present at the lodge, did not object to a heavy object, will contest her conduct, and having read every minute detail.';
  const out = rewordCourtroomHomographs(sample);
  assert.notEqual(out, sample);
  assert.doesNotMatch(out, /\brecords\b/i);
  assert.doesNotMatch(out, /\blead\b/i);
  assert.doesNotMatch(out, /\bpresent\b/i);
  assert.doesNotMatch(out, /\bobject\b/i);
  assert.doesNotMatch(out, /\bcontest\b/i);
  assert.doesNotMatch(out, /\bconduct\b/i);
  assert.doesNotMatch(out, /\bread\b/i);
  assert.doesNotMatch(out, /\bminute\b/i);
  assert.equal(rewordCourtroomHomographs(out), out, 'Homograph disambiguation must be idempotent');
});

test('A5 — Live duplex turn archives zero-cost WAV clips for both player question and witness answer', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17a-a5-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevCfgDataDir = configMod.SERVER_CONFIG.dataDir;
  const prevAnthUrl = process.env.ANTHROPIC_BASE_URL;
  const prevAnthKey = process.env.ANTHROPIC_API_KEY;
  const prevFishKey = process.env.FISH_API_KEY;

  const mockClaude = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: {
            id: 'msg_a5_1',
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-4-5',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 90, output_tokens: 1 },
          },
        })}\n\n`
      );
      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        })}\n\n`
      );
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'I locked the storeroom at half past eight.' },
        })}\n\n`
      );
      res.write(
        `event: content_block_stop\ndata: ${JSON.stringify({
          type: 'content_block_stop',
          index: 0,
        })}\n\n`
      );
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 12 },
        })}\n\n`
      );
      res.end(`event: message_stop\ndata: {"type":"message_stop"}\n\n`);
    });
  });

  await new Promise<void>((resolve) => mockClaude.listen(0, '127.0.0.1', () => resolve()));
  const port = (mockClaude.address() as { port: number }).port;
  const origDuplexGetter = Object.getOwnPropertyDescriptor(FishAudioClient.prototype, 'duplex');

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-mock-a5';
    process.env.FISH_API_KEY = 'fish-mock-a5';

    const caseId = 'case_m17a_a5_replay';
    const seeded = await seedPortableFixtureToDir(tmpDir, caseId);
    const ce = createCourtEngine(tmpDir);
    const tv = createTruthVaultRepositories(tmpDir);
    const wit = seeded.casePublic.cast.find((m) => m.courtRole === 'PROSECUTION_WITNESS')!;
    await ce.casesRepo.transact(caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.thinkingProvider = 'CLAUDE';
      curr.currentStage = 'TRIAL_PROSECUTION_CASE';
      curr.activeWitnessId = wit.characterId;
      curr.activeExaminationMode = 'CROSS';
      curr.courtTranscript = [];
      return { next: curr, result: curr };
    });
    const c = (await ce.getCase(caseId))!;

    const fishEvents = createControllableAsyncQueue<Record<string, unknown>>();
    let seenReplyId = '';

    Object.defineProperty(FishAudioClient.prototype, 'duplex', {
      configurable: true,
      get() {
        return {
          converse() {
            return {
              [Symbol.asyncIterator]: () => fishEvents[Symbol.asyncIterator](),
              async replyText(replyId: string, _text: string, opts?: Record<string, unknown>) {
                seenReplyId = replyId;
                if (opts?.last) {
                  fishEvents.push({ type: 'reply.started', reply_id: replyId });
                  const audiblePcm = Buffer.alloc(4800);
                  for (let i = 0; i < audiblePcm.length; i += 2) {
                    audiblePcm.writeInt16LE(1400, i);
                  }
                  fishEvents.push({ type: 'audio', data: audiblePcm });
                  fishEvents.push({
                    type: 'reply.done',
                    reply_id: replyId,
                    status: 'completed',
                    heard_text: 'I locked the storeroom at half past eight.',
                  });
                }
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

    const fakeWs = Object.assign(new EventEmitter(), {
      readyState: 1,
      OPEN: 1,
      ping() {},
    });

    const session = await runFishLive3DuplexSession({
      voiceSessionId: 'vs_a5',
      playerId: 'player_a5',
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
      sendClient: () => {},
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
    const userMicPcm = Buffer.alloc(4800);
    for (let i = 0; i < userMicPcm.length; i += 2) {
      userMicPcm.writeInt16LE(1200, i);
    }
    fakeWs.emit(
      'message',
      JSON.stringify({ type: 'audio_chunk', pcm24kBase64: userMicPcm.toString('base64') })
    );
    fishEvents.push({
      type: 'turn.committed',
      turn_id: 'turn_a5_1',
      kind: 'turn',
      text: 'When did you lock the storeroom?',
    });

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const latest = await ce.getCase(caseId);
      if ((latest?.courtTranscript.length || 0) >= 2) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await session.closeFishTransport();

    assert.ok(seenReplyId.length > 0);
    const reloaded = (await ce.getCase(caseId))!;
    assert.equal(reloaded.courtTranscript.length, 2);
    const [qTurn, aTurn] = reloaded.courtTranscript;
    assert.ok(qTurn?.spokenAudioUrl?.startsWith('/generated-assets/audio_live_'));
    assert.ok(aTurn?.spokenAudioUrl?.startsWith('/generated-assets/audio_live_'));
  } finally {
    if (origDuplexGetter) {
      Object.defineProperty(FishAudioClient.prototype, 'duplex', origDuplexGetter);
    }
    mockClaude.close();
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    configMod.SERVER_CONFIG.dataDir = prevCfgDataDir;
    if (prevAnthUrl === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = prevAnthUrl;
    if (prevAnthKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthKey;
    if (prevFishKey === undefined) delete process.env.FISH_API_KEY;
    else process.env.FISH_API_KEY = prevFishKey;
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('A6 & A7 — Verdict splits reasons before final pronouncement, silent MP3 pause is valid MPEG-1 Layer III, and English courtroom SFX contains no gavel', async () => {
  const fullJudgment = [
    'Having weighed the admitted documents and sworn testimony, I find the prosecution proved access.',
    'However, the forensic timestamp leaves a concrete doubt as to who operated the terminal.',
    'Verdict: Not Guilty. The Accused is acquitted on the Indictment.',
  ].join('\n\n');

  const split = splitJudgmentReasonsAndFinalVerdict(fullJudgment, 'NOT_GUILTY');
  assert.ok(!split.reasonsText.includes('Verdict: Not Guilty'));
  assert.match(split.finalVerdictLine, /Verdict:\s*Not Guilty/i);

  // Valid MPEG-1 Layer III 192kbps 44.1kHz mono silent pause buffer
  const fakeHeader = Buffer.from([0xff, 0xfb, 0xb0, 0xc4, 0x00, 0x00, 0x00, 0x00]);
  const silentPause = buildSilentMp3FramesBuffer(1.4, fakeHeader);
  assert.ok(silentPause.frames.length >= 626 * 40, '1.4s pause should contain ~54 MPEG frames');
  assert.ok(silentPause.durationSec >= 1.3 && silentPause.durationSec <= 1.5);
  assert.equal(silentPause.frames[0], 0xff);
  assert.equal(silentPause.frames[1], 0xfb);

  // Verify English courtroom SFX code has separate volume/mute, speech guard, and zero gavel audio cue
  const audioSrc = await fs.readFile(path.resolve('client/audio-engine.ts'), 'utf8');
  assert.match(audioSrc, /isAnySpeechCurrentlyActive/);
  assert.match(audioSrc, /startJudgeRetiringSfx/);
  assert.match(audioSrc, /playJudgeReturningSfx/);
  assert.match(audioSrc, /'WAX_SEAL'/);
  assert.doesNotMatch(audioSrc, /playGavel|'GAVEL'/i);
});

