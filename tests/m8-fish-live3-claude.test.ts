/**
 * THE RECORD STANDS — M8 Surgical Fish Live 3 + Claude Verification Suite
 *
 * Designed for ultra-low cost (< $0.004 total Fish + Anthropic spend, $0.00 OpenAI spend,
 * $0.00 TalkingAvatar spend via `video=0`):
 * 1. Deterministic cast voice collision-freedom across 12 Fish Live 3 presets, keyterm
 *    sanitization bounds, selectable engine routing (`FISH_CLAUDE` vs `OPENAI_LIVE`),
 *    and strict Blind Judge import isolation.
 * 2. One real live full-duplex `/ws/voice?engine=FISH_CLAUDE&video=0` turn against
 *    Fish Audio Live 3 (`wss://api.fish.audio/v1/duplex/converse`) + `claude-haiku-5-5`,
 *    verifying `show_exhibit`, 24 kHz PCM16 audio generation, `heard_text` transcript
 *    commit into `courtEngine`, zero secret canary leakage, and real Fish `transcribe-2-pro`
 *    speech-to-text transcription of the witness's spoken PCM16 audio!
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';

import {
  FISH_LIVE3_VOICES,
  getProviderKey,
  resolveFishLive3VoiceForCharacter,
  resolveVoiceReasoningEngine,
} from '../server/config.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import { buildCaseKeyterms } from '../server/domains/voice/fish-live3-bridge.js';
import {
  attachLiveVoiceWebSocketServer,
  closeAllActiveVoiceSessions,
} from '../server/domains/voice/live-voice-bridge.js';
import { createAppServer } from '../server/index.js';

function wrapPcm24kMonoInWav(pcmBytes: Buffer): Buffer {
  const header = Buffer.alloc(44);
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBytes.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBytes.length, 40);
  return Buffer.concat([header, pcmBytes]);
}

test('M8.1 — Fish Live 3 cast voice assignment, keyterm bounds, selectable engine & Judge isolation ($0.00)', () => {
  // 1. Blind Judge (`anthropic-judge.ts`) must NEVER import non-judge Claude or Fish voice modules
  const judgeSrc = fsSync.readFileSync(
    path.resolve('server/domains/judge/anthropic-judge.ts'),
    'utf8'
  );
  assert.equal(/claude-nonjudge-client/.test(judgeSrc), false);
  assert.equal(/fish-live3-bridge/.test(judgeSrc), false);
  assert.equal(/live-voice-bridge/.test(judgeSrc), false);

  // 2. Verify all 12 official Fish Live 3 preset IDs are unique 32-hex reference IDs
  assert.equal(FISH_LIVE3_VOICES.length, 12);
  const refSet = new Set(FISH_LIVE3_VOICES.map((v) => v.referenceId));
  assert.equal(refSet.size, 12);
  for (const v of FISH_LIVE3_VOICES) {
    assert.match(v.referenceId, /^[a-f0-9]{32}$/);
  }

  // 3. Verify cast voice assignment produces distinct, gender-matched voices across a case's cast
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_fish_cast',
    secretCanaryToken: 'CANARY_CAST_CHECK',
  });
  const assignedRefs = bundle.casePublic.cast.map((member) =>
    resolveFishLive3VoiceForCharacter(member, bundle.casePublic.cast, bundle.casePublic.caseId)
  );
  const uniqueAssigned = new Set(assignedRefs.map((a) => a.referenceId));
  assert.equal(
    uniqueAssigned.size,
    bundle.casePublic.cast.length,
    'Every cast member in a case should receive a distinct Fish Live 3 preset voice'
  );

  // 4. Verify keyterms obey Fish Duplex constraints (<= 60 items, 2..32 code points, no `<` or control chars)
  const terms = buildCaseKeyterms(bundle.casePublic);
  assert.ok(terms.length >= 6 && terms.length <= 60);
  for (const t of terms) {
    assert.ok([...t].length >= 2 && [...t].length <= 32);
    assert.equal(t.includes('<'), false);
  }

  // 5. Verify both `FISH_CLAUDE` and `OPENAI_LIVE` remain selectable when keys are present
  if (getProviderKey('FISH_API_KEY') && getProviderKey('ANTHROPIC_API_KEY')) {
    assert.equal(resolveVoiceReasoningEngine(), 'FISH_CLAUDE');
    assert.equal(resolveVoiceReasoningEngine('FISH_CLAUDE'), 'FISH_CLAUDE');
  }
  if (getProviderKey('OPENAI_API_KEY')) {
    assert.equal(resolveVoiceReasoningEngine('OPENAI_LIVE'), 'OPENAI_LIVE');
  }
});

test('M8.2 — Live Fish Audio Live 3 + Claude Duplex Session, Exhibit Lectern, Game-State Commit & Fish STT', async () => {
  assert.ok(getProviderKey('FISH_API_KEY'), 'FISH_API_KEY must be present');
  assert.ok(getProviderKey('ANTHROPIC_API_KEY'), 'ANTHROPIC_API_KEY must be present');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m8-fish3-'));
  const courtEngine = createCourtEngine(tmpDir);
  const truthVault = createTruthVaultRepositories(tmpDir);

  const canary = 'CANARY_FISH_LIVE3_SECRET_8821';
  const caseId = 'e2e_fish3_live_case_01';
  const raw = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_fish_seed',
    secretCanaryToken: canary,
    playerRole: 'DEFENCE',
  });

  const { truthHash: _th, sealedAt: _sa, ...unsealedTruth } = { ...raw.truth, caseId };
  const sealed = await truthVault.sealCanonicalTruth(unsealedTruth);
  const publicCase = {
    ...raw.casePublic,
    caseId,
    truthHashCommitment: sealed.truthHash,
  };
  for (const p of raw.personas) {
    await truthVault.savePersonaKnowledge({ ...p, caseId });
  }
  await truthVault.saveOpposingBrief({ ...raw.opposingBrief, caseId });
  await courtEngine.casesRepo.put(caseId, publicCase);

  const targetChar = publicCase.cast.find((c) => c.canInterviewPreTrial)!;

  const wsHttpServer = http.createServer();
  const wss = new WebSocketServer({ server: wsHttpServer, path: '/ws/voice' });
  attachLiveVoiceWebSocketServer({ wss, courtEngine, truthVault });
  await new Promise<void>((resolve) => wsHttpServer.listen(0, '127.0.0.1', resolve));
  const wsPort = (wsHttpServer.address() as AddressInfo).port;

  try {
    const ws = new WebSocket(
      `ws://127.0.0.1:${wsPort}/ws/voice?caseId=${caseId}&characterId=${targetChar.characterId}&video=0&engine=FISH_CLAUDE`
    );

    const pcmChunks: Buffer[] = [];
    let firstAudioLatencyMs: number | null = null;
    let readyPayload: Record<string, unknown> | null = null;
    let exhibitConfirmed = false;
    let caseSynced = false;
    let latestWitnessCaption = '';

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timed out waiting for Fish Live 3 + Claude duplex reply'));
      }, 22_000);

      ws.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>;
        if (msg.type === 'error') {
          clearTimeout(timeout);
          reject(new Error(`Voice bridge error (${msg.code}): ${msg.message}`));
          return;
        }
        if (msg.type === 'voice_ready') {
          readyPayload = msg;
          // Place DOC-102 on the witness lectern, then ask 1 crisp question
          ws.send(JSON.stringify({ type: 'show_exhibit', evidenceId: 'DOC-102' }));
        } else if (msg.type === 'exhibit_shown_to_witness') {
          exhibitConfirmed = true;
          ws.send(
            JSON.stringify({
              type: 'speak_prompt',
              textPrompt:
                'State your job title and one brief observation about DOC-102 in one short sentence.',
            })
          );
        } else if (msg.type === 'audio_delta' && typeof msg.pcm24kBase64 === 'string') {
          if (firstAudioLatencyMs === null && typeof msg.latencyFromInputMs === 'number') {
            firstAudioLatencyMs = msg.latencyFromInputMs;
          }
          pcmChunks.push(Buffer.from(msg.pcm24kBase64, 'base64'));
        } else if (msg.type === 'transcript_delta' && msg.speaker === 'CHARACTER') {
          latestWitnessCaption = String(msg.cumulative || '');
        } else if (msg.type === 'case_state_synced') {
          caseSynced = true;
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    assert.ok(readyPayload, 'Expected voice_ready event');
    assert.equal(readyPayload!['engine'], 'FISH_CLAUDE');
    assert.match(String(readyPayload!['voiceId']), /Fish Live 3/);
    assert.equal(exhibitConfirmed, true, 'Expected exhibit_shown_to_witness event');
    assert.equal(caseSynced, true, 'Expected case_state_synced after reply.done');
    assert.ok(pcmChunks.length > 3, `Expected streamed 24kHz PCM16 audio chunks, got ${pcmChunks.length}`);
    assert.ok(latestWitnessCaption.length >= 12, 'Expected non-empty witness spoken transcript');
    assert.equal(
      latestWitnessCaption.includes(canary),
      false,
      'Witness speech must NEVER leak secret Truth Vault canary'
    );

    // Close WebSocket cleanly
    ws.send(JSON.stringify({ type: 'end_call' }));
    await new Promise((r) => setTimeout(r, 250));

    // Verify authoritative InterviewRecordPublic persisted `heard_text` AND dynamic state recorded DOC-102
    const updatedCase = (await courtEngine.getCase(caseId))!;
    const interview = updatedCase.interviews.find((i) => i.characterId === targetChar.characterId);
    assert.ok(interview && interview.utterances.length >= 2, 'Expected player + witness utterances saved');
    const witnessUtt = interview!.utterances.find((u) => u.speakerId === targetChar.characterId);
    assert.ok(witnessUtt && witnessUtt.text.length >= 12);
    assert.equal(witnessUtt!.text.includes(canary), false);

    const updatedKnowledge = (await truthVault.getSinglePersonaKnowledge(
      caseId,
      targetChar.characterId
    ))!;
    assert.ok(updatedKnowledge.dynamicState.confrontedWithEvidenceIds.includes('DOC-102'));

    // Also verify `POST /api/transcribe` (`Fish transcribe-2-pro`) on the actual synthesized PCM16 speech!
    const combinedPcm = Buffer.concat(pcmChunks).subarray(0, 24000 * 2 * 3); // up to 3s of 24kHz PCM16
    const wavBuf = wrapPcm24kMonoInWav(combinedPcm);

    const { server: appServer } = await createAppServer();
    await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    const appPort = (appServer.address() as AddressInfo).port;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Court-Engine': 'FISH_CLAUDE',
      };
      if (process.env.ACCESS_PASSCODE) {
        headers['X-Court-Passcode'] = process.env.ACCESS_PASSCODE;
      }
      const sttRes = await fetch(`http://127.0.0.1:${appPort}/api/transcribe`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          audioBase64: wavBuf.toString('base64'),
          mimeType: 'audio/wav',
        }),
      });
      assert.equal(sttRes.status, 200);
      const sttJson = (await sttRes.json()) as { text: string };
      assert.ok(sttJson.text.length >= 4, `Expected Fish transcribe-2-pro transcript, got "${sttJson.text}"`);
      console.log(
        JSON.stringify({
          ok: true,
          engine: readyPayload!['engine'],
          voice: readyPayload!['voiceId'],
          firstAudioLatencyMs,
          pcmBytesReceived: Buffer.concat(pcmChunks).length,
          heardWitnessReply: witnessUtt!.text,
          fishTranscribe2ProCheck: sttJson.text,
        })
      );
    } finally {
      appServer.close();
    }
  } finally {
    await closeAllActiveVoiceSessions();
    wss.close();
    wsHttpServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
