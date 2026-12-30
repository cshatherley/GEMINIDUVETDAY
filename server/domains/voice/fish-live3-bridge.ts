/**
 * THE RECORD STANDS — Fish Audio Live 3 (`duplex.converse`) + Claude Witness Bridge
 *
 * Implements genuine full-duplex two-way courtroom & interview conversation using:
 * - Fish Audio Live 3 (`wss://api.fish.audio/v1/duplex/converse`, `$1.00/session-hr`)
 *   with `24 kHz` `pcm_s16le` caller audio, `noise_cancellation: true`, case-specific
 *   `keyterms`, speculative `turn.eager` head-start, `turn.resumed` patience when Counsel
 *   pauses to inspect dossier exhibits, natural backchanneling, and instant barge-in.
 * - Claude (`claude-haiku-5-5`, isolated per-character projection) streaming natural spoken
 *   testimony into `call.replyText(...)` and recording ONLY `reply.done.heard_text`
 *   (what Counsel actually heard before any interruption) into the Court/Interview Record.
 * - Full compatibility with `@talkingavatar/sdk/server` (`LiveAvatar`, 832x468 @ 25fps WebRTC)
 *   via audible-energy silence gating on the 24 kHz PCM16 output stream.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FishAudioClient, type DuplexStream, type DuplexTextRules } from 'fish-audio';
import { WebSocket as WsSocket } from 'ws';
import type { CasePublic, CharacterPublicProfile } from '../../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getDedicatedGameProviderKey,
  getProviderKey,
  resolveCaseThinkingProvider,
  resolveFishLive3VoiceForCharacter,
} from '../../config.js';
import {
  CaseProviderUnavailableError,
  DailySpendLimitExceededError,
  recordProviderUsage,
} from '../../security/session-auth.js';
import { persistGeneratedMediaBlob } from '../../storage/store.js';
import type { createCourtEngine } from '../court-engine/state-machine.js';
import { evaluateBoundedOpponentObjection } from '../opposition/opposing-counsel.js';
import {
  buildChronologicalCharacterConversationHistory,
  buildSinglePersonaInstructions,
  collectAllShownExhibitsForCharacter,
} from '../projections/case-projections.js';
import { adjudicateCourtroomObjection } from '../referee/referee-service.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import {
  streamClaudeDuplexWitnessReply,
  type ConversationTurnMessage,
} from './claude-nonjudge-client.js';
import { streamGptDuplexWitnessReply } from './gpt-nonjudge-client.js';
import { buildCaseSttKeyterms } from './stt-transcriber.js';

/**
 * Section A (#5): Zero-cost durable WAV archiver for live Fish Duplex 24 kHz PCM16 speech so
 * every live witness answer has a persistent `spokenAudioUrl` for instant replay across refreshes.
 */
async function saveDuplexReplyWavClip(
  replyId: string,
  pcmChunks: Buffer[],
  sampleRate = 24000
): Promise<string | undefined> {
  const dataByteLen = pcmChunks.reduce((acc, b) => acc + b.byteLength, 0);
  if (dataByteLen < 960) return undefined; // < 20ms

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataByteLen, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataByteLen, 40);

  const wavBuf = Buffer.concat([header, ...pcmChunks], 44 + dataByteLen);
  const hash = crypto
    .createHash('sha256')
    .update(`${replyId}:${wavBuf.length}:${crypto.randomBytes(4).toString('hex')}`)
    .digest('hex')
    .slice(0, 14);
  const filename = `audio_live_${hash}.wav`;
  const outDir = path.resolve(SERVER_CONFIG.generatedAssetsDir);
  await fs.mkdir(outDir, { recursive: true });
  const tmpPath = path.join(outDir, `${filename}.tmp`);
  const targetPath = path.join(outDir, filename);
  await fs.writeFile(tmpPath, wavBuf);
  await fs.rename(tmpPath, targetPath);
  await persistGeneratedMediaBlob(filename, 'audio/wav', wavBuf).catch(() => undefined);
  return `/generated-assets/${filename}`;
}

/**
 * Pushable AsyncIterable<Buffer> that resolves immediately when `end()` is called
 * so Fish DuplexStream never leaves a suspended generator promise on session teardown.
 */
class PushablePcmQueue implements AsyncIterable<Buffer> {
  private queue: Buffer[] = [];
  private waiters: Array<(res: IteratorResult<Buffer>) => void> = [];
  private ended = false;
  public pushedAnyAudio = false;

  public push(chunk: Buffer): void {
    if (this.ended || chunk.byteLength === 0) return;
    this.pushedAnyAudio = true;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: chunk, done: false });
    } else {
      // Bound buffer queue to ~3 seconds so slow backpressure never leaks RAM
      if (this.queue.length > 150) {
        this.queue.shift();
      }
      this.queue.push(chunk);
    }
  }

  public end(): void {
    if (this.ended) return;
    this.ended = true;
    this.queue = [];
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter({ value: undefined as unknown as Buffer, done: true });
    }
  }

  public [Symbol.asyncIterator](): AsyncIterator<Buffer> {
    return {
      next: (): Promise<IteratorResult<Buffer>> => {
        if (this.queue.length > 0) {
          return Promise.resolve({ value: this.queue.shift()!, done: false });
        }
        if (this.ended) {
          return Promise.resolve({ value: undefined as unknown as Buffer, done: true });
        }
        return new Promise<IteratorResult<Buffer>>((resolve) => {
          this.waiters.push(resolve);
        });
      },
      return: (): Promise<IteratorResult<Buffer>> => {
        this.end();
        return Promise.resolve({ value: undefined as unknown as Buffer, done: true });
      },
    };
  }
}

/**
 * Detects non-zero speech/breath energy in a 16-bit signed little-endian mono PCM frame.
 * Fish Duplex emits continuous `pcm_s16le` frames including idle silence; gating idle
 * zeros prevents Web Audio queue drift and keeps TalkingAvatar `speechStarted`/`speechEnded` crisp.
 */
function hasPcm16AudibleEnergy(data: Uint8Array, threshold = 28): boolean {
  const byteLen = data.byteLength - (data.byteLength % 2);
  // Sample every 4th int16 (8 bytes) for O(N/4) zero-allocation check
  for (let i = 0; i < byteLen; i += 8) {
    const lo = data[i]!;
    const hi = data[i + 1]!;
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    if (val > threshold || val < -threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Builds up to 60 sanitized case-specific transcription hints (1–32 chars, no `<` or control chars)
 * so Fish Live 3 `transcribe-stream-2` accurately transcribes witness names and `DOC-101` exhibit IDs.
 */
export function buildCaseKeyterms(casePublic: CasePublic): string[] {
  return buildCaseSttKeyterms(casePublic, { maxTerms: 60, maxTermChars: 32 });
}

const SINGLE_WORD_AMBIENT_NOISE_TOKENS = new Set([
  'the',
  'a',
  'an',
  'uh',
  'um',
  'mm',
  'hmm',
  'hm',
  'ah',
  'oh',
  'er',
  'erm',
  'so',
  'and',
  'but',
  'it',
  'is',
  'of',
  'to',
  'in',
]);

function isLikelyEchoOrAmbientNoiseFragment(
  rawText: string,
  duringSpeakerBleedWindow: boolean
): boolean {
  const words = rawText.toLowerCase().match(/[a-z0-9']+/g) || [];
  if (words.length === 0) return true;
  if (duringSpeakerBleedWindow) {
    // While the phone loudspeaker is actively playing (or within 700ms reverb tail after playback stops),
    // ignore short 1–3 word acoustic bleed/rustles so speaker echo NEVER launches a phantom post-answer turn.
    return words.length < 4;
  }
  if (words.length === 1 && SINGLE_WORD_AMBIENT_NOISE_TOKENS.has(words[0]!)) {
    return true;
  }
  return false;
}

interface InFlightReplyHandle {
  replyId: string;
  eagerId?: string;
  approvedByCommittedTurn: boolean;
  sentFirstReplyFrame: boolean;
  userQuestion: string;
  recordUserTextOverride?: string;
  confrontedEvidenceId?: string;
  abortController: AbortController;
  generatedCandidateText: string;
  spokenChars: number;
  pcmChunks: Buffer[];
  userPcmChunks: Buffer[];
  persisted: boolean;
}

export async function runFishLive3DuplexSession(params: {
  voiceSessionId: string;
  playerId: string;
  caseId: string;
  characterId: string;
  isPrep: boolean;
  isTrialExam: boolean;
  interviewId?: string;
  casePublic: CasePublic;
  profile: CharacterPublicProfile;
  basePersonaInstructions: string;
  initialShownExhibits: CasePublic['dossier'];
  clientWs: WsSocket;
  sendClient: (payload: Record<string, unknown>) => void;
  courtEngine: ReturnType<typeof createCourtEngine>;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  updateCharacterStateFromTurn: (p: {
    truthVault: ReturnType<typeof createTruthVaultRepositories>;
    caseId: string;
    characterId: string;
    playerText: string;
    witnessText: string;
    confrontedEvidenceId?: string;
  }) => Promise<void>;
  getLiveAvatar: () => { closed?: boolean; clear: () => Promise<void>; pushAudio: (b64: string) => void } | null;
  isAvatarViewConnected: () => boolean;
  isWantAvatarVideo: () => boolean;
  setWantAvatarVideo: (v: boolean) => void;
  setAvatarViewConnected: (v: boolean) => void;
  startAvatarIfConfigured: () => Promise<void>;
  stopAvatarMidCall: () => void;
  resetIdleTimer: () => void;
  onSpeechInputTimestamp: (ts: number) => void;
  getLastSpeechInputAtMs: () => number;
  closeSessionAll: (reason: string) => Promise<void>;
}): Promise<{
  closeFishTransport: () => Promise<void>;
}> {
  const fishKey = getProviderKey('FISH_API_KEY');
  const caseProv = resolveCaseThinkingProvider(params.casePublic);
  const thinkingKey =
    caseProv === 'GPT'
      ? getDedicatedGameProviderKey('OPENAI_API_KEY')
      : getDedicatedGameProviderKey('ANTHROPIC_API_KEY');
  if (!fishKey || !thinkingKey) {
    throw new CaseProviderUnavailableError(
      caseProv,
      'Fish Live 3 Duplex requires FISH_API_KEY and the case thinking provider key.'
    );
  }

  const fishVoice = resolveFishLive3VoiceForCharacter(
    params.profile,
    params.casePublic.cast,
    params.caseId
  );
  const keyterms = buildCaseKeyterms(params.casePublic);
  const pcmQueue = new PushablePcmQueue();
  const abortSession = new AbortController();

  // Seed in-session conversation history from all prior recorded turns with this character!
  const conversationHistory: ConversationTurnMessage[] =
    buildChronologicalCharacterConversationHistory(params.casePublic, params.characterId);
  let sessionTextRules: DuplexTextRules | undefined;
  let closed = false;
  let duplexStream: DuplexStream | null = null;
  const stateBox: { activeSpeculativeEager: InFlightReplyHandle | null } = {
    activeSpeculativeEager: null,
  };
  const repliesById = new Map<string, InFlightReplyHandle>();
  const activeSpeakingReplyIds = new Set<string>();
  let postReplyDrainFrames = 0;
  let awaitingFirstReplyAudioPacket = false;
  let clientPlaybackActive = false;
  let clientPlaybackEndedAtMs = 0;
  let currentUserTurnPcmChunks: Buffer[] = [];

  // Coalesce 20ms (960B) Fish PCM packets into smooth 80ms (3840B) WebSocket frames for 20+ min mobile call stability
  let coalescedChunks: Buffer[] = [];
  let coalescedByteLen = 0;
  let coalesceFlushTimer: NodeJS.Timeout | null = null;

  function flushCoalescedAudioToClient(): void {
    if (coalesceFlushTimer) {
      clearTimeout(coalesceFlushTimer);
      coalesceFlushTimer = null;
    }
    if (coalescedByteLen === 0 || closed) {
      coalescedChunks = [];
      coalescedByteLen = 0;
      return;
    }
    const combined =
      coalescedChunks.length === 1 ? coalescedChunks[0]! : Buffer.concat(coalescedChunks, coalescedByteLen);
    coalescedChunks = [];
    coalescedByteLen = 0;

    const b64 = combined.toString('base64');
    const av = params.getLiveAvatar();
    const useAvatarAudio =
      params.isWantAvatarVideo() &&
      av !== null &&
      !av.closed &&
      params.isAvatarViewConnected();

    if (useAvatarAudio) {
      av!.pushAudio(b64);
      awaitingFirstReplyAudioPacket = false;
    } else {
      const payload: Record<string, unknown> = {
        type: 'audio_delta',
        pcm24kBase64: b64,
      };
      // Measure true end-of-user-speech -> FIRST audible reply packet turnaround ONLY!
      if (awaitingFirstReplyAudioPacket) {
        awaitingFirstReplyAudioPacket = false;
        payload.latencyFromInputMs = Math.max(0, Date.now() - params.getLastSpeechInputAtMs());
      }
      params.sendClient(payload);
    }
  }

  function discardCoalescedAudio(): void {
    if (coalesceFlushTimer) {
      clearTimeout(coalesceFlushTimer);
      coalesceFlushTimer = null;
    }
    coalescedChunks = [];
    coalescedByteLen = 0;
  }

  // 20-second server WebSocket ping to prevent Cloud Run proxy / mobile carrier NAT idle drops on 20+ min calls
  const wsPingInterval = setInterval(() => {
    if (closed || params.clientWs.readyState !== WsSocket.OPEN) return;
    try {
      params.clientWs.ping();
    } catch {
      // ignore
    }
  }, 20_000);

  const fishClient = new FishAudioClient({ apiKey: fishKey });
  duplexStream = fishClient.duplex.converse(
    {
      audio: {
        encoding: 'pcm_s16le',
        sample_rate: 24000,
        output_sample_rate: 24000,
        noise_cancellation: true,
      },
      voice: {
        reference_id: fishVoice.referenceId,
      },
      language: 'en',
      keyterms,
      turns: {
        eager: true,
        interim: true,
        backchannel: false,
      },
      playback: {
        delay_ms: 250,
      },
      // CRITICAL (`own_speech: 'quiet'`): Prevents Fish Live 3 voice presets from injecting
      // unscripted audible pre-acknowledgements outside `replyText`.
      own_speech: 'quiet',
      session_ending: true,
    },
    pcmQueue,
    {
      silenceFill: true,
      timeoutInSeconds: 18,
      abortSignal: abortSession.signal,
    }
  );

  let latestConfrontedExhibitId: string | undefined;
  let resumeListeningTimer: NodeJS.Timeout | null = null;

  function isDuringSpeakerBleedWindow(): boolean {
    return (
      clientPlaybackActive ||
      activeSpeakingReplyIds.size > 0 ||
      Date.now() - clientPlaybackEndedAtMs < 700
    );
  }

  async function buildFreshLivePersonaContext(): Promise<{
    caseProvider: 'CLAUDE' | 'GPT';
    instructions: string;
    history: ConversationTurnMessage[];
  }> {
    const [latestCase, latestKnowledge] = await Promise.all([
      params.courtEngine.getCase(params.caseId),
      params.truthVault.getSinglePersonaKnowledge(params.caseId, params.characterId),
    ]);
    if (!latestCase || !latestKnowledge) {
      return {
        caseProvider: resolveCaseThinkingProvider(latestCase),
        instructions: params.basePersonaInstructions,
        history: conversationHistory,
      };
    }

    const shownExhibits = collectAllShownExhibitsForCharacter(
      latestCase,
      params.characterId,
      latestKnowledge
    );
    const priorUtterances = [
      ...latestCase.interviews
        .filter((i) => i.characterId === params.characterId)
        .flatMap((i) => i.utterances),
      ...latestCase.courtTranscript.filter(
        (u) =>
          u.speakerId === params.characterId ||
          u.speakerRole === 'PLAYER_COUNSEL' ||
          u.speakerRole === 'OPPOSING_COUNSEL'
      ),
    ];

    const { liveFrontendInstructions } = buildSinglePersonaInstructions({
      casePublic: latestCase,
      profile: params.profile,
      knowledge: latestKnowledge,
      contextMode: params.isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
      examinationType: latestCase.activeExaminationMode,
      questioningSide: latestCase.playerRole,
      shownExhibits,
      ownPriorRecordedUtterances: priorUtterances,
      outputModality: 'LIVE_VOICE',
    });

    const latestHistory = buildChronologicalCharacterConversationHistory(
      latestCase,
      params.characterId
    );
    return {
      caseProvider: resolveCaseThinkingProvider(latestCase),
      instructions: liveFrontendInstructions,
      history: latestHistory.length >= conversationHistory.length ? latestHistory : conversationHistory,
    };
  }

  async function launchClaudeReplyToDuplex(opts: {
    replyId: string;
    userQuestion: string;
    recordUserTextOverride?: string;
    confrontedEvidenceId?: string;
    forToken?: string;
    isSpeculativeEager: boolean;
    userPcmChunks?: Buffer[];
  }): Promise<void> {
    if (closed || !duplexStream) return;
    const handle: InFlightReplyHandle = {
      replyId: opts.replyId,
      eagerId: opts.isSpeculativeEager ? opts.forToken : undefined,
      approvedByCommittedTurn: !opts.isSpeculativeEager,
      sentFirstReplyFrame: false,
      userQuestion: opts.userQuestion,
      recordUserTextOverride: opts.recordUserTextOverride,
      confrontedEvidenceId: opts.confrontedEvidenceId,
      abortController: new AbortController(),
      generatedCandidateText: '',
      spokenChars: 0,
      pcmChunks: [],
      userPcmChunks: opts.userPcmChunks ? [...opts.userPcmChunks] : [],
      persisted: false,
    };
    repliesById.set(opts.replyId, handle);
    if (opts.isSpeculativeEager) {
      stateBox.activeSpeculativeEager = handle;
    }

    try {
      const freshCtx = await buildFreshLivePersonaContext();
      if (closed || !duplexStream || handle.abortController.signal.aborted) return;

      const activeExhibitTag =
        (opts.confrontedEvidenceId || latestConfrontedExhibitId) && !opts.recordUserTextOverride
          ? `[Referring to Exhibit ${opts.confrontedEvidenceId || latestConfrontedExhibitId} currently placed before you] `
          : '';

      const onTextChunk = async (chunk: string) => {
        if (closed || !duplexStream || handle.abortController.signal.aborted) return;
        handle.generatedCandidateText += chunk;
        // Official Fish Duplex protocol: pass `for` ONLY on the first `reply.text` frame
        // (and omit `for` if a speculative eager turn was already approved by `turn.committed` before frame 1!).
        const isFirstFrame = !handle.sentFirstReplyFrame;
        handle.sentFirstReplyFrame = true;
        const shouldAttachFor =
          isFirstFrame &&
          Boolean(opts.forToken) &&
          (!opts.isSpeculativeEager || !handle.approvedByCommittedTurn);
        await duplexStream.replyText(
          opts.replyId,
          chunk,
          shouldAttachFor ? { for: opts.forToken } : undefined
        );
        if (handle.approvedByCommittedTurn) {
          params.sendClient({
            type: 'transcript_delta',
            speaker: 'CHARACTER',
            characterId: params.characterId,
            speakerName: params.profile.fullName,
            delta: chunk,
            cumulative: handle.generatedCandidateText,
          });
        }
      };

      const { fullGeneratedText } =
        freshCtx.caseProvider === 'GPT'
          ? await streamGptDuplexWitnessReply({
              caseId: params.caseId,
              characterId: params.characterId,
              basePersonaInstructions: freshCtx.instructions,
              textRules: sessionTextRules,
              history: freshCtx.history,
              currentUserQuestion: `${activeExhibitTag}${opts.userQuestion}`,
              abortSignal: handle.abortController.signal,
              onTextChunk,
            })
          : await streamClaudeDuplexWitnessReply({
              caseId: params.caseId,
              basePersonaInstructions: freshCtx.instructions,
              textRules: sessionTextRules,
              history: freshCtx.history,
              currentUserQuestion: `${activeExhibitTag}${opts.userQuestion}`,
              abortSignal: handle.abortController.signal,
              onTextChunk,
            });

      if (!closed && duplexStream && !handle.abortController.signal.aborted) {
        handle.generatedCandidateText = fullGeneratedText;
        const isFirstFrame = !handle.sentFirstReplyFrame;
        handle.sentFirstReplyFrame = true;
        const shouldAttachFor =
          isFirstFrame &&
          Boolean(opts.forToken) &&
          (!opts.isSpeculativeEager || !handle.approvedByCommittedTurn);
        await duplexStream.replyText(
          opts.replyId,
          '',
          shouldAttachFor ? { for: opts.forToken, last: true } : { last: true }
        );
      }
    } catch (err) {
      if (!handle.abortController.signal.aborted && !closed) {
        // Item 3: Stop immediately, cancel any partial Fish playback, and remove the handle from
        // `repliesById` BEFORE cancelling so neither `reply.done` nor `closeFishTransport` saves
        // broken/refused partial text as witness testimony!
        repliesById.delete(opts.replyId);
        activeSpeakingReplyIds.delete(opts.replyId);
        overruledByReplyId.delete(opts.replyId);
        if (stateBox.activeSpeculativeEager?.replyId === opts.replyId) {
          stateBox.activeSpeculativeEager = null;
        }
        discardCoalescedAudio();
        void duplexStream?.cancelReply(opts.replyId).catch(() => undefined);
        const av = params.getLiveAvatar();
        if (av && !av.closed) {
          void av.clear().catch(() => undefined);
        }
        params.sendClient({ type: 'flush_audio' });

        console.warn('[FishLive3Bridge] Witness thinking stream error:', err);
        // Section A (#8): Send the recoverable error whenever the turn was committed/approved
        // (including an early `isSpeculativeEager` reply after `turn.committed` approved it!).
        if (handle.approvedByCommittedTurn) {
          if (
            err instanceof CaseProviderUnavailableError ||
            err instanceof DailySpendLimitExceededError
          ) {
            params.sendClient({
              type: 'error',
              code: err.code,
              message: err.message,
            });
          } else {
            params.sendClient({
              type: 'error',
              code: 'CASE_THINKING_PROVIDER_UNAVAILABLE',
              message:
                'The witness response did not complete cleanly. Nothing was added to the record — please ask your question again.',
            });
          }
        }
      }
    }
  }

  /**
   * Checks open-court procedural objections when Counsel commits a question;
   * returns true if an objection was SUSTAINED (meaning the witness is barred from answering!).
   */
  async function handleOpenCourtQuestionAndCheckSustainedObjection(
    userQuestion: string
  ): Promise<{
    sustained: boolean;
    overruledNotice?: {
      raisedBy: string;
      ground: string;
      argument: string;
      ruling: 'OVERRULED';
      explanation: string;
    };
  }> {
    if (!params.isTrialExam) return { sustained: false };
    const latestCase = await params.courtEngine.getCase(params.caseId);
    const oppBrief = await params.truthVault.getOpposingBrief(params.caseId);
    if (!latestCase || !oppBrief) return { sustained: false };

    const maybeObj = evaluateBoundedOpponentObjection({
      casePublic: latestCase,
      brief: oppBrief,
      playerQuestionText: userQuestion,
    });
    if (!maybeObj) return { sustained: false };

    const ruling = await adjudicateCourtroomObjection({
      casePublic: latestCase,
      raisedBy: 'OPPOSING_COUNSEL',
      ground: maybeObj.ground,
      argument: maybeObj.argument,
      targetUtteranceText: userQuestion,
      examinationMode: latestCase.activeExaminationMode,
    });

    if (ruling.ruling === 'SUSTAINED') {
      const qRes = await params.courtEngine.appendCourtUtterance({
        caseId: params.caseId,
        speakerId: params.playerId,
        speakerName: `${latestCase.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
        speakerRole: 'PLAYER_COUNSEL',
        text: userQuestion,
        referencedEvidenceIds: latestConfrontedExhibitId ? [latestConfrontedExhibitId] : [],
        isAdvocacyOnly: false,
      });
      await params.courtEngine.ruleOnObjection({
        caseId: params.caseId,
        raisedBy: 'OPPOSING_COUNSEL',
        ground: maybeObj.ground,
        argument: maybeObj.argument,
        targetUtteranceId: qRes.utterance.utteranceId,
        ruling: 'SUSTAINED',
        rulingExplanation: ruling.explanation,
      });
      params.sendClient({
        type: 'court_objection_ruled',
        raisedBy: oppBrief.fullName,
        ground: maybeObj.ground,
        argument: maybeObj.argument,
        ruling: 'SUSTAINED',
        explanation: ruling.explanation,
      });
      params.sendClient({
        type: 'case_state_synced',
        interviewId: params.interviewId,
      });
      return { sustained: true };
    }

    return {
      sustained: false,
      overruledNotice: {
        raisedBy: oppBrief.fullName,
        ground: maybeObj.ground,
        argument: maybeObj.argument,
        ruling: 'OVERRULED',
        explanation: ruling.explanation,
      },
    };
  }

  const overruledByReplyId = new Map<
    string,
    {
      raisedBy: string;
      ground: string;
      argument: string;
      ruling: 'OVERRULED';
      explanation: string;
    }
  >();

  let persistChain: Promise<void> = Promise.resolve();

  function enqueuePersistCompletedTurn(
    userQuestion: string,
    heardWitnessText: string,
    replyId: string,
    explicitExhibitId?: string,
    pcmChunks?: Buffer[],
    userPcmChunks?: Buffer[]
  ): Promise<void> {
    persistChain = persistChain
      .then(() =>
        persistCompletedTurn(
          userQuestion,
          heardWitnessText,
          replyId,
          explicitExhibitId,
          pcmChunks,
          userPcmChunks
        )
      )
      .catch((err) => {
        console.warn('[FishLive3Bridge] Queued turn persistence error:', err);
      });
    return persistChain;
  }

  async function persistCompletedTurn(
    userQuestion: string,
    heardWitnessText: string,
    replyId: string,
    explicitExhibitId?: string,
    pcmChunks?: Buffer[],
    userPcmChunks?: Buffer[]
  ): Promise<void> {
    const cleanQ = userQuestion.trim();
    const cleanA = heardWitnessText.trim();
    if (!cleanQ && !cleanA) return;

    const turnExhibitId = explicitExhibitId || latestConfrontedExhibitId;
    const savedQuestionAudioUrl =
      cleanQ && userPcmChunks && userPcmChunks.length > 0
        ? await saveDuplexReplyWavClip(`${replyId}_q`, userPcmChunks, 24000).catch(() => undefined)
        : undefined;
    const savedWitnessAudioUrl =
      cleanA && pcmChunks && pcmChunks.length > 0
        ? await saveDuplexReplyWavClip(replyId, pcmChunks, 24000).catch(() => undefined)
        : undefined;

    // Update isolated per-call Claude conversation memory ONLY with what was actually heard!
    if (cleanQ) {
      conversationHistory.push({
        role: 'user',
        content: turnExhibitId ? `[Counsel placed Exhibit ${turnExhibitId} before you] ${cleanQ}` : cleanQ,
      });
    }
    if (cleanA) {
      conversationHistory.push({ role: 'assistant', content: cleanA });
    }

    try {
      let updatedCase = await params.courtEngine.getCase(params.caseId);
      if (!updatedCase) return;
      const refs = turnExhibitId ? [turnExhibitId] : [];

      if (params.isPrep && params.interviewId) {
        if (cleanQ) {
          const r = await params.courtEngine.appendInterviewUtterance({
            caseId: params.caseId,
            interviewId: params.interviewId,
            speakerId: params.playerId,
            speakerName: `${updatedCase.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
            speakerRole: 'PLAYER_COUNSEL',
            text: cleanQ,
            ...(savedQuestionAudioUrl ? { spokenAudioUrl: savedQuestionAudioUrl } : {}),
            referencedEvidenceIds: refs,
          });
          updatedCase = r.caseState;
        }
        if (cleanA) {
          const r = await params.courtEngine.appendInterviewUtterance({
            caseId: params.caseId,
            interviewId: params.interviewId,
            speakerId: params.characterId,
            speakerName: params.profile.fullName,
            speakerRole: params.profile.courtRole,
            text: cleanA,
            ...(savedWitnessAudioUrl ? { spokenAudioUrl: savedWitnessAudioUrl } : {}),
            referencedEvidenceIds: refs,
          });
          updatedCase = r.caseState;
        }
      } else if (params.isTrialExam) {
        let qUttId: string | undefined;
        if (cleanQ) {
          const r = await params.courtEngine.appendCourtUtterance({
            caseId: params.caseId,
            speakerId: params.playerId,
            speakerName: `${updatedCase.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
            speakerRole: 'PLAYER_COUNSEL',
            text: cleanQ,
            ...(savedQuestionAudioUrl ? { spokenAudioUrl: savedQuestionAudioUrl } : {}),
            referencedEvidenceIds: refs,
            isAdvocacyOnly: false,
          });
          updatedCase = r.caseState;
          qUttId = r.utterance.utteranceId;
        }

        const overruled = overruledByReplyId.get(replyId);
        overruledByReplyId.delete(replyId);
        if (overruled) {
          updatedCase = await params.courtEngine.ruleOnObjection({
            caseId: params.caseId,
            raisedBy: 'OPPOSING_COUNSEL',
            ground: overruled.ground as Parameters<typeof params.courtEngine.ruleOnObjection>[0]['ground'],
            argument: overruled.argument,
            targetUtteranceId: qUttId,
            ruling: 'OVERRULED',
            rulingExplanation: overruled.explanation,
          });
          params.sendClient({
            type: 'court_objection_ruled',
            ...overruled,
          });
        }

        if (cleanA) {
          const r = await params.courtEngine.appendCourtUtterance({
            caseId: params.caseId,
            speakerId: params.characterId,
            speakerName: params.profile.fullName,
            speakerRole: params.profile.courtRole,
            text: cleanA,
            ...(savedWitnessAudioUrl ? { spokenAudioUrl: savedWitnessAudioUrl } : {}),
            referencedEvidenceIds: refs,
            isAdvocacyOnly: false,
          });
          updatedCase = r.caseState;
        }
      }

      await params.updateCharacterStateFromTurn({
        truthVault: params.truthVault,
        caseId: params.caseId,
        characterId: params.characterId,
        playerText: cleanQ,
        witnessText: cleanA,
        confrontedEvidenceId: turnExhibitId,
      });
      if (latestConfrontedExhibitId === turnExhibitId && !explicitExhibitId) {
        latestConfrontedExhibitId = undefined;
      }

      params.sendClient({
        type: 'case_state_synced',
        interviewId: params.interviewId,
      });
    } catch (err) {
      console.warn('[FishLive3Bridge] Turn persistence warning:', err);
    }
  }

  let latestActiveSpeakingReplyId: string | null = null;

  // Pump Fish Live 3 Duplex events asynchronously (NEVER await LLM work inside this loop!)
  void (async () => {
    let audioHangoverFrames = 0;
    try {
      for await (const event of duplexStream!) {
        if (closed) break;

        switch (event.type) {
          case 'session.started': {
            sessionTextRules = event.text_rules;
            if (!pcmQueue.pushedAnyAudio) {
              pcmQueue.push(Buffer.alloc(1920));
            }
            params.sendClient({
              type: 'voice_ready',
              voiceSessionId: params.voiceSessionId,
              engine: 'FISH_CLAUDE',
              model: `fish-${SERVER_CONFIG.models.fishLiveModel} + ${SERVER_CONFIG.models.claudeCharacterFastModel}`,
              characterId: params.characterId,
              characterName: params.profile.fullName,
              voiceId: `${fishVoice.name} (Fish Live 3)`,
              interviewId: params.interviewId,
            });
            break;
          }

          case 'audio': {
            // HARD AUDIO GATE (Stage 1C.1): NEVER forward stray audio frames outside an active tracked reply!
            const allowAudioNow =
              activeSpeakingReplyIds.size > 0 || postReplyDrainFrames > 0;
            if (!allowAudioNow) {
              audioHangoverFrames = 0;
              break;
            }
            if (activeSpeakingReplyIds.size === 0 && postReplyDrainFrames > 0) {
              postReplyDrainFrames -= 1;
            }

            const hasEnergy = hasPcm16AudibleEnergy(event.data);
            if (hasEnergy) {
              audioHangoverFrames = 4;
            } else if (audioHangoverFrames > 0) {
              audioHangoverFrames -= 1;
            }

            if (hasEnergy || audioHangoverFrames > 0) {
              const copy = Buffer.from(
                event.data.buffer,
                event.data.byteOffset,
                event.data.byteLength
              );
              const targetReplyId =
                Array.from(activeSpeakingReplyIds).pop() || latestActiveSpeakingReplyId;
              if (targetReplyId) {
                const h = repliesById.get(targetReplyId);
                if (h && h.pcmChunks.length < 3500) {
                  h.pcmChunks.push(copy);
                }
              }
              coalescedChunks.push(copy);
              coalescedByteLen += copy.byteLength;
              // Flush every ~80ms (3840 bytes @ 24kHz PCM16) or within 25ms tail timer
              if (coalescedByteLen >= 3840) {
                flushCoalescedAudioToClient();
              } else if (!coalesceFlushTimer) {
                coalesceFlushTimer = setTimeout(() => {
                  flushCoalescedAudioToClient();
                }, 25);
              }
            }
            break;
          }

          case 'turn.interim': {
            params.resetIdleTimer();
            // Do NOT update speechInputTimestamp during phone-speaker bleed unless not playing
            if (!isDuringSpeakerBleedWindow()) {
              params.onSpeechInputTimestamp(Date.now());
            }
            if (event.text && !isLikelyEchoOrAmbientNoiseFragment(event.text, isDuringSpeakerBleedWindow())) {
              params.sendClient({
                type: 'transcript_delta',
                speaker: 'PLAYER',
                characterId: params.characterId,
                delta: event.text,
                cumulative: event.text,
              });
            }
            break;
          }

          case 'turn.eager': {
            params.resetIdleTimer();
            const eagerText = (event.text || '').trim();
            // Ignore speculative eager drafts during loudspeaker playback/bleed or 1-word noise!
            if (
              !eagerText ||
              isLikelyEchoOrAmbientNoiseFragment(eagerText, isDuringSpeakerBleedWindow())
            ) {
              break;
            }
            params.onSpeechInputTimestamp(Date.now());

            // Cancel any previous unapproved speculative draft
            if (stateBox.activeSpeculativeEager) {
              stateBox.activeSpeculativeEager.abortController.abort();
              void duplexStream!.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
              repliesById.delete(stateBox.activeSpeculativeEager.replyId);
              stateBox.activeSpeculativeEager = null;
            }

            const replyId = `re_${crypto.randomBytes(6).toString('hex')}`;
            void launchClaudeReplyToDuplex({
              replyId,
              userQuestion: eagerText,
              forToken: event.eager_id,
              isSpeculativeEager: true,
            });
            break;
          }

          case 'turn.resumed': {
            if (stateBox.activeSpeculativeEager && stateBox.activeSpeculativeEager.eagerId === event.eager_id) {
              stateBox.activeSpeculativeEager.abortController.abort();
              void duplexStream!.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
              repliesById.delete(stateBox.activeSpeculativeEager.replyId);
              stateBox.activeSpeculativeEager = null;
            }
            break;
          }

          case 'turn.committed': {
            params.resetIdleTimer();
            const finalText = (event.text || '').trim();
            const bleedNow = isDuringSpeakerBleedWindow();

            if (
              event.kind === 'aside' ||
              !finalText ||
              isLikelyEchoOrAmbientNoiseFragment(finalText, bleedNow)
            ) {
              currentUserTurnPcmChunks = [];
              if (stateBox.activeSpeculativeEager) {
                stateBox.activeSpeculativeEager.abortController.abort();
                void duplexStream!.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
                repliesById.delete(stateBox.activeSpeculativeEager.replyId);
                stateBox.activeSpeculativeEager = null;
              }
              break;
            }

            const committedUserPcm = currentUserTurnPcmChunks;
            currentUserTurnPcmChunks = [];

            // Record exact end-of-user-speech timestamp and arm ONE-SHOT turnaround measurement!
            params.onSpeechInputTimestamp(Date.now());
            awaitingFirstReplyAudioPacket = true;

            params.sendClient({
              type: 'transcript_delta',
              speaker: 'PLAYER',
              characterId: params.characterId,
              delta: finalText,
              cumulative: finalText,
            });

            const eagerMatch =
              event.approved_eager_id &&
              stateBox.activeSpeculativeEager &&
              stateBox.activeSpeculativeEager.eagerId === event.approved_eager_id
                ? stateBox.activeSpeculativeEager
                : null;
            if (stateBox.activeSpeculativeEager && !eagerMatch) {
              stateBox.activeSpeculativeEager.abortController.abort();
              void duplexStream!.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
              repliesById.delete(stateBox.activeSpeculativeEager.replyId);
            }
            stateBox.activeSpeculativeEager = null;

            if (eagerMatch) {
              // Section A (#8): Mark speculative eager turn as officially approved!
              eagerMatch.approvedByCommittedTurn = true;
              eagerMatch.userQuestion = finalText;
              eagerMatch.userPcmChunks = committedUserPcm;
              if (eagerMatch.generatedCandidateText) {
                params.sendClient({
                  type: 'transcript_delta',
                  speaker: 'CHARACTER',
                  characterId: params.characterId,
                  speakerName: params.profile.fullName,
                  delta: eagerMatch.generatedCandidateText,
                  cumulative: eagerMatch.generatedCandidateText,
                });
              }
              void handleOpenCourtQuestionAndCheckSustainedObjection(finalText).then((res) => {
                if (res.sustained) {
                  eagerMatch.abortController.abort();
                  activeSpeakingReplyIds.delete(eagerMatch.replyId);
                  repliesById.delete(eagerMatch.replyId);
                  discardCoalescedAudio();
                  void duplexStream?.cancelReply(eagerMatch.replyId).catch(() => undefined);
                  const av = params.getLiveAvatar();
                  if (av && !av.closed) void av.clear().catch(() => undefined);
                  params.sendClient({ type: 'flush_audio' });
                } else if (res.overruledNotice) {
                  overruledByReplyId.set(eagerMatch.replyId, res.overruledNotice);
                }
              });
            } else {
              const replyId = `rt_${crypto.randomBytes(6).toString('hex')}`;
              void (async () => {
                const objCheck = await handleOpenCourtQuestionAndCheckSustainedObjection(finalText);
                if (objCheck.sustained || closed) return;
                if (objCheck.overruledNotice) {
                  overruledByReplyId.set(replyId, objCheck.overruledNotice);
                }
                await launchClaudeReplyToDuplex({
                  replyId,
                  userQuestion: finalText,
                  forToken: event.turn_id,
                  isSpeculativeEager: false,
                  userPcmChunks: committedUserPcm,
                });
              })();
            }
            break;
          }

          case 'reply.started': {
            params.resetIdleTimer();
            activeSpeakingReplyIds.add(event.reply_id);
            latestActiveSpeakingReplyId = event.reply_id;
            break;
          }

          case 'reply.progress': {
            const handle = repliesById.get(event.reply_id);
            if (handle && event.spoken_chars > 0) {
              handle.spokenChars = Math.max(handle.spokenChars, event.spoken_chars);
              if (handle.generatedCandidateText) {
                const spokenSlice = handle.generatedCandidateText.slice(0, event.spoken_chars);
                if (spokenSlice) {
                  params.sendClient({
                    type: 'transcript_delta',
                    speaker: 'CHARACTER',
                    characterId: params.characterId,
                    speakerName: params.profile.fullName,
                    delta: '',
                    cumulative: spokenSlice,
                  });
                }
              }
            }
            break;
          }

          case 'reply.interrupted': {
            const handle = repliesById.get(event.reply_id);
            if (handle) {
              handle.abortController.abort();
              if (event.heard_text) {
                handle.spokenChars = Math.max(handle.spokenChars, event.heard_text.length);
              }
            }
            activeSpeakingReplyIds.delete(event.reply_id);
            postReplyDrainFrames = 0;
            audioHangoverFrames = 0;
            discardCoalescedAudio();
            const av = params.getLiveAvatar();
            if (av && !av.closed) {
              void av.clear().catch(() => undefined);
            }
            params.sendClient({ type: 'flush_audio' });
            if (event.heard_text) {
              params.sendClient({
                type: 'transcript_delta',
                speaker: 'CHARACTER',
                characterId: params.characterId,
                speakerName: params.profile.fullName,
                delta: '',
                cumulative: event.heard_text,
              });
            }
            break;
          }

          case 'reply.done': {
            flushCoalescedAudioToClient();
            activeSpeakingReplyIds.delete(event.reply_id);
            if (event.status === 'completed') {
              postReplyDrainFrames = 2;
            }
            const handle = repliesById.get(event.reply_id);
            repliesById.delete(event.reply_id);
            if (!handle) {
              overruledByReplyId.delete(event.reply_id);
              break;
            }

            const rawHeard = (event.heard_text || '').trim();
            const fullGenerated = (handle?.generatedCandidateText || '').trim();
            const progressSlice =
              handle && handle.spokenChars > 0
                ? fullGenerated.slice(0, handle.spokenChars).trim()
                : '';

            // If a reply was rejected/replaced BEFORE speaking a single audible character, drop it silently.
            // BUT if ANY audible words were actually spoken (`rawHeard` or `progressSlice`), ALWAYS persist them
            // so nothing the player hears can EVER be missing from the transcript!
            if (
              (event.status === 'rejected' ||
                event.status === 'replaced' ||
                event.status === 'failed') &&
              !rawHeard &&
              !progressSlice
            ) {
              overruledByReplyId.delete(event.reply_id);
              break;
            }

            if (handle) {
              handle.persisted = true;
            }

            const userQ = handle?.recordUserTextOverride ?? handle?.userQuestion ?? '';
            let heardA =
              event.status === 'completed' && fullGenerated.length > rawHeard.length
                ? fullGenerated
                : rawHeard || progressSlice;

            if (
              (event.status === 'interrupted' || event.status === 'replaced') &&
              heardA &&
              !/[.?!—]["'”’)]?$/.test(heardA)
            ) {
              heardA = `${heardA} —`;
            }

            if (heardA) {
              params.sendClient({
                type: 'transcript_delta',
                speaker: 'CHARACTER',
                characterId: params.characterId,
                speakerName: params.profile.fullName,
                delta: '',
                cumulative: heardA,
              });
            }
            if (userQ || heardA) {
              void enqueuePersistCompletedTurn(
                userQ,
                heardA,
                event.reply_id,
                handle?.confrontedEvidenceId,
                handle?.pcmChunks,
                handle?.userPcmChunks
              );
            }
            break;
          }

          case 'session.ending': {
            params.sendClient({
              type: 'status_notice',
              message: `Voice stream approaching 30-minute carrier window (${event.in_s}s remaining). Reopen call anytime to continue seamlessly.`,
            });
            break;
          }

          case 'error': {
            params.sendClient({
              type: 'error',
              code: `FISH_DUPLEX_${(event.code || 'ERROR').toUpperCase()}`,
              message: event.message || 'Fish Live 3 voice warning.',
            });
            break;
          }

          default:
            break;
        }
      }
    } catch (err) {
      if (!closed) {
        params.sendClient({
          type: 'error',
          code: 'FISH_LIVE3_CLOSED',
          message: err instanceof Error ? err.message : 'Fish Live 3 connection closed.',
        });
        await params.closeSessionAll('fish_transport_closed');
      }
    }
  })();

  // Wire incoming browser messages onto the Fish Live 3 + Claude duplex session
  params.clientWs.on('message', async (rawData) => {
    if (closed || !duplexStream) return;
    params.resetIdleTimer();
    try {
      const msg = JSON.parse(String(rawData)) as {
        type: string;
        pcm24kBase64?: string;
        evidenceId?: string;
        acknowledgeAloud?: boolean;
        enabled?: boolean;
        playing?: boolean;
        textPrompt?: string;
      };

      if (msg.type === 'audio_chunk' && typeof msg.pcm24kBase64 === 'string') {
        const buf = Buffer.from(msg.pcm24kBase64, 'base64');
        if (!clientPlaybackActive && hasPcm16AudibleEnergy(buf, 18) && currentUserTurnPcmChunks.length < 2500) {
          currentUserTurnPcmChunks.push(buf);
        }
        pcmQueue.push(buf);
      } else if (msg.type === 'playback_active') {
        const wasPlaying = clientPlaybackActive;
        clientPlaybackActive = Boolean(msg.playing);
        if (wasPlaying && !clientPlaybackActive) {
          clientPlaybackEndedAtMs = Date.now();
        }
      } else if (msg.type === 'client_ping') {
        params.sendClient({ type: 'server_pong', ts: Date.now() });
      } else if (msg.type === 'avatar_view_connected') {
        params.setAvatarViewConnected(true);
      } else if (msg.type === 'set_avatar_video') {
        const want = Boolean(msg.enabled);
        params.setWantAvatarVideo(want);
        if (!want) {
          params.stopAvatarMidCall();
        } else if (!params.getLiveAvatar()) {
          void params.startAvatarIfConfigured();
        }
      } else if (msg.type === 'interrupt') {
        clientPlaybackActive = false;
        clientPlaybackEndedAtMs = 0;
        activeSpeakingReplyIds.clear();
        postReplyDrainFrames = 0;
        discardCoalescedAudio();
        for (const h of repliesById.values()) {
          h.abortController.abort();
          void duplexStream.cancelReply(h.replyId).catch(() => undefined);
        }
        const av = params.getLiveAvatar();
        if (av && !av.closed) {
          await av.clear().catch(() => undefined);
        }
        params.sendClient({ type: 'flush_audio' });
      } else if (msg.type === 'show_exhibit' && typeof msg.evidenceId === 'string') {
        const latestCase = await params.courtEngine.getCase(params.caseId);
        const exhibit = latestCase?.dossier.find(
          (d) => d.evidenceId.toUpperCase() === msg.evidenceId!.trim().toUpperCase()
        );
        if (!exhibit) {
          params.sendClient({
            type: 'error',
            code: 'INVALID_EXHIBIT_ID',
            message: `Exhibit "${msg.evidenceId}" does not exist in your dossier.`,
          });
          return;
        }

        // Cancel any unapproved speculative draft so tap noise cannot override the exhibit presentation!
        if (stateBox.activeSpeculativeEager) {
          stateBox.activeSpeculativeEager.abortController.abort();
          void duplexStream.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
          repliesById.delete(stateBox.activeSpeculativeEager.replyId);
          stateBox.activeSpeculativeEager = null;
        }

        latestConfrontedExhibitId = exhibit.evidenceId;
        await params.truthVault.updatePersonaDynamicState(
          params.caseId,
          params.characterId,
          (st) => ({
            ...st,
            confrontedWithEvidenceIds: Array.from(
              new Set([...st.confrontedWithEvidenceIds, exhibit.evidenceId])
            ),
          })
        );
        if (params.isTrialExam) {
          await params.courtEngine.recordExhibitShownToWitnessInCourt({
            caseId: params.caseId,
            actorSide: params.casePublic.playerRole,
            witnessId: params.characterId,
            evidenceId: exhibit.evidenceId,
          });
        }

        params.sendClient({
          type: 'exhibit_shown_to_witness',
          characterId: params.characterId,
          evidenceId: exhibit.evidenceId,
          title: exhibit.title,
          documentDate: exhibit.documentDate,
        });

        if (msg.acknowledgeAloud !== false) {
          // Briefly pause caller ASR for 1.1s while tapping screen so ambient tap noise never cancels rx_ acknowledgement!
          if (resumeListeningTimer) clearTimeout(resumeListeningTimer);
          await duplexStream.pauseListening().catch(() => undefined);
          resumeListeningTimer = setTimeout(() => {
            resumeListeningTimer = null;
            if (!closed && duplexStream) {
              void duplexStream.resumeListening().catch(() => undefined);
            }
          }, 1100);

          const presentationNote = `[Put Exhibit ${exhibit.evidenceId} — "${exhibit.title}" (${exhibit.documentDate}) before ${params.profile.fullName}]`;
          params.onSpeechInputTimestamp(Date.now());
          awaitingFirstReplyAudioPacket = true;
          params.sendClient({
            type: 'transcript_delta',
            speaker: 'PLAYER',
            characterId: params.characterId,
            delta: presentationNote,
            cumulative: presentationNote,
          });

          const replyId = `rx_${crypto.randomBytes(6).toString('hex')}`;
          void launchClaudeReplyToDuplex({
            replyId,
            userQuestion: `Counsel has just placed Exhibit ${exhibit.evidenceId} ("${exhibit.title}", dated ${exhibit.documentDate}) on the table in front of you so you can read it. Acknowledge receiving and looking at the document naturally in 1 to 2 spoken sentences in character, and let Counsel know you are ready for their question about it.`,
            recordUserTextOverride: presentationNote,
            confrontedEvidenceId: exhibit.evidenceId,
            isSpeculativeEager: false,
          });
        }
      } else if (msg.type === 'speak_prompt' && typeof msg.textPrompt === 'string') {
        const cleanQ = msg.textPrompt.trim().slice(0, 900);
        if (!cleanQ) return;
        params.onSpeechInputTimestamp(Date.now());
        awaitingFirstReplyAudioPacket = true;
        params.sendClient({
          type: 'transcript_delta',
          speaker: 'PLAYER',
          characterId: params.characterId,
          delta: cleanQ,
          cumulative: cleanQ,
        });

        const objCheck = await handleOpenCourtQuestionAndCheckSustainedObjection(cleanQ);
        if (objCheck.sustained) return;

        const replyId = `rp_${crypto.randomBytes(6).toString('hex')}`;
        if (objCheck.overruledNotice) {
          overruledByReplyId.set(replyId, objCheck.overruledNotice);
        }
        void launchClaudeReplyToDuplex({
          replyId,
          userQuestion: cleanQ,
          isSpeculativeEager: false,
        });
      } else if (msg.type === 'end_call') {
        await params.closeSessionAll('ended_by_player');
      }
    } catch {
      // ignore malformed client frame
    }
  });

  return {
    closeFishTransport: async () => {
      if (closed) return;
      closed = true;
      clearInterval(wsPingInterval);
      if (resumeListeningTimer) {
        clearTimeout(resumeListeningTimer);
        resumeListeningTimer = null;
      }
      discardCoalescedAudio();
      pcmQueue.end();

      // CRITICAL (Stage 1C.1): Before closing, persist any in-flight reply that already played audible words
      // so ending a call mid-reply NEVER leaves heard speech missing from the transcript!
      for (const h of repliesById.values()) {
        h.abortController.abort();
        if (!h.persisted && h.spokenChars > 0) {
          h.persisted = true;
          const userQ = h.recordUserTextOverride ?? h.userQuestion ?? '';
          const rawSpoken = h.generatedCandidateText.slice(0, h.spokenChars).trim();
          if (rawSpoken) {
            const heardA = /[.?!—]["'”’)]?$/.test(rawSpoken) ? rawSpoken : `${rawSpoken} —`;
            await enqueuePersistCompletedTurn(
              userQ,
              heardA,
              h.replyId,
              h.confrontedEvidenceId,
              h.pcmChunks,
              h.userPcmChunks
            );
          }
        }
      }
      await persistChain.catch(() => undefined);

      repliesById.clear();
      activeSpeakingReplyIds.clear();
      abortSession.abort();
      if (duplexStream) {
        try {
          await duplexStream.close();
        } catch {
          // ignore
        }
        duplexStream = null;
      }
    },
  };
}
