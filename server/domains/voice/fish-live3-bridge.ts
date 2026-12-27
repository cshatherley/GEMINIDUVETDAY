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
import { FishAudioClient, type DuplexStream, type DuplexTextRules } from 'fish-audio';
import type { LiveAvatar } from '@talkingavatar/sdk/server';
import { WebSocket as WsSocket } from 'ws';
import type { CasePublic, CharacterPublicProfile } from '../../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getProviderKey,
  resolveFishLive3VoiceForCharacter,
} from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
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
  const rawTerms: string[] = ['My Lady', 'New Albion', 'Assize Code'];
  for (const member of casePublic.cast) {
    rawTerms.push(member.fullName);
    for (const part of member.fullName.split(/\s+/)) {
      if (part.length >= 3) rawTerms.push(part);
    }
  }
  for (const doc of casePublic.dossier) {
    rawTerms.push(doc.evidenceId);
  }

  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of rawTerms) {
    // eslint-disable-next-line no-control-regex
    const sanitized = item.replace(/[\x00-\x1f\x7f<]/g, '').trim();
    if (sanitized.length < 2 || [...sanitized].length > 32) continue;
    const key = sanitized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(sanitized);
    if (clean.length >= 60) break;
  }
  return clean;
}

interface InFlightReplyHandle {
  replyId: string;
  eagerId?: string;
  userQuestion: string;
  recordUserTextOverride?: string;
  confrontedEvidenceId?: string;
  abortController: AbortController;
  generatedCandidateText: string;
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
  getLiveAvatar: () => LiveAvatar | null;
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
  const anthropicKey = getProviderKey('ANTHROPIC_API_KEY');
  if (!fishKey || !anthropicKey) {
    throw new Error(
      'Fish Live 3 + Claude requires both FISH_API_KEY and ANTHROPIC_API_KEY to be configured.'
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
      // CRITICAL (`own_speech: 'quiet'`): Prevents Fish Live 3 voice presets (such as Jonah)
      // from injecting unscripted audible "Yeah..." pre-acknowledgements outside `replyText`,
      // eliminating repetitive "Yeah, no" starters AND guaranteeing 100% verbatim transcript accuracy!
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

  async function buildFreshLivePersonaContext(): Promise<{
    instructions: string;
    history: ConversationTurnMessage[];
  }> {
    const [latestCase, latestKnowledge] = await Promise.all([
      params.courtEngine.getCase(params.caseId),
      params.truthVault.getSinglePersonaKnowledge(params.caseId, params.characterId),
    ]);
    if (!latestCase || !latestKnowledge) {
      return {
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
        (u) => u.speakerId === params.characterId || u.speakerRole === 'PLAYER_COUNSEL'
      ),
    ];

    const { liveFrontendInstructions } = buildSinglePersonaInstructions({
      casePublic: latestCase,
      profile: params.profile,
      knowledge: latestKnowledge,
      contextMode: params.isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
      examinationType: latestCase.activeExaminationMode,
      shownExhibits,
      ownPriorRecordedUtterances: priorUtterances,
      outputModality: 'LIVE_VOICE',
    });

    const latestHistory = buildChronologicalCharacterConversationHistory(
      latestCase,
      params.characterId
    );
    return {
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
  }): Promise<void> {
    if (closed || !duplexStream) return;
    const handle: InFlightReplyHandle = {
      replyId: opts.replyId,
      eagerId: opts.isSpeculativeEager ? opts.forToken : undefined,
      userQuestion: opts.userQuestion,
      recordUserTextOverride: opts.recordUserTextOverride,
      confrontedEvidenceId: opts.confrontedEvidenceId,
      abortController: new AbortController(),
      generatedCandidateText: '',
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

      const { fullGeneratedText } = await streamClaudeDuplexWitnessReply({
        caseId: params.caseId,
        basePersonaInstructions: freshCtx.instructions,
        textRules: sessionTextRules,
        history: freshCtx.history,
        currentUserQuestion: `${activeExhibitTag}${opts.userQuestion}`,
        abortSignal: handle.abortController.signal,
        onTextChunk: async (chunk) => {
          if (closed || !duplexStream || handle.abortController.signal.aborted) return;
          handle.generatedCandidateText += chunk;
          await duplexStream.replyText(
            opts.replyId,
            chunk,
            opts.forToken ? { for: opts.forToken } : undefined
          );
          if (!opts.isSpeculativeEager) {
            params.sendClient({
              type: 'transcript_delta',
              speaker: 'CHARACTER',
              characterId: params.characterId,
              speakerName: params.profile.fullName,
              delta: chunk,
              cumulative: handle.generatedCandidateText,
            });
          }
        },
      });

      if (!closed && duplexStream && !handle.abortController.signal.aborted) {
        handle.generatedCandidateText = fullGeneratedText;
        await duplexStream.replyText(
          opts.replyId,
          '',
          opts.forToken ? { for: opts.forToken, last: true } : { last: true }
        );
      }
    } catch (err) {
      if (!handle.abortController.signal.aborted && !closed) {
        console.warn('[FishLive3Bridge] Claude stream error:', err);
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

  async function persistCompletedTurn(
    userQuestion: string,
    heardWitnessText: string,
    replyId: string,
    explicitExhibitId?: string
  ): Promise<void> {
    const cleanQ = userQuestion.trim();
    const cleanA = heardWitnessText.trim();
    if (!cleanQ && !cleanA) return;

    const turnExhibitId = explicitExhibitId || latestConfrontedExhibitId;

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
        // Keep latestConfrontedExhibitId active ONLY for the immediate next follow-up if shown silently;
        // once a spoken turn with that exhibit completes, it remains permanently in `confrontedWithEvidenceIds`.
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

  // Pump Fish Live 3 Duplex events asynchronously (NEVER await LLM work inside this loop!)
  void (async () => {
    let audioHangoverFrames = 0;
    try {
      for await (const event of duplexStream!) {
        if (closed) break;

        switch (event.type) {
          case 'session.started': {
            sessionTextRules = event.text_rules;
            // Seed 40ms of 24kHz PCM16 silence if browser mic hasn't pushed a chunk yet so `silenceFill` clock runs immediately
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
            const hasEnergy = hasPcm16AudibleEnergy(event.data);
            if (hasEnergy) {
              audioHangoverFrames = 4;
            } else if (audioHangoverFrames > 0) {
              audioHangoverFrames -= 1;
            }

            if (hasEnergy || audioHangoverFrames > 0) {
              const b64 = Buffer.from(
                event.data.buffer,
                event.data.byteOffset,
                event.data.byteLength
              ).toString('base64');

              const av = params.getLiveAvatar();
              const useAvatarAudio =
                params.isWantAvatarVideo() &&
                av !== null &&
                !av.closed &&
                params.isAvatarViewConnected();

              if (useAvatarAudio) {
                av!.pushAudio(b64);
              } else {
                params.sendClient({
                  type: 'audio_delta',
                  pcm24kBase64: b64,
                  latencyFromInputMs: Math.max(0, Date.now() - params.getLastSpeechInputAtMs()),
                });
              }
            }
            break;
          }

          case 'turn.interim': {
            params.resetIdleTimer();
            params.onSpeechInputTimestamp(Date.now());
            if (event.text) {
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
            params.onSpeechInputTimestamp(Date.now());
            const eagerText = (event.text || '').trim();
            if (!eagerText) break;

            // Cancel any previous unapproved speculative draft
            if (stateBox.activeSpeculativeEager) {
              stateBox.activeSpeculativeEager.abortController.abort();
              void duplexStream!.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
              repliesById.delete(stateBox.activeSpeculativeEager.replyId);
              stateBox.activeSpeculativeEager = null;
            }

            // Speculatively prepare speech with `for: eager_id`; Fish holds audio until `turn.committed`!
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
            // Counsel paused to glance at an exhibit and kept speaking — discard speculative draft silently!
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
            params.onSpeechInputTimestamp(Date.now());
            const finalText = (event.text || '').trim();

            if (event.kind === 'aside' || !finalText) {
              if (stateBox.activeSpeculativeEager) {
                stateBox.activeSpeculativeEager.abortController.abort();
                void duplexStream!.cancelReply(stateBox.activeSpeculativeEager.replyId).catch(() => undefined);
                repliesById.delete(stateBox.activeSpeculativeEager.replyId);
                stateBox.activeSpeculativeEager = null;
              }
              break;
            }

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
              eagerMatch.userQuestion = finalText;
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
              // Check open-court objection asynchronously; if sustained, cancel reply!
              void handleOpenCourtQuestionAndCheckSustainedObjection(finalText).then((res) => {
                if (res.sustained) {
                  eagerMatch.abortController.abort();
                  repliesById.delete(eagerMatch.replyId);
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
                });
              })();
            }
            break;
          }

          case 'reply.started': {
            params.resetIdleTimer();
            break;
          }

          case 'reply.progress': {
            const handle = repliesById.get(event.reply_id);
            if (handle && handle.generatedCandidateText && event.spoken_chars > 0) {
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
            break;
          }

          case 'reply.interrupted': {
            const handle = repliesById.get(event.reply_id);
            if (handle) {
              handle.abortController.abort();
            }
            audioHangoverFrames = 0;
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
            const handle = repliesById.get(event.reply_id);
            repliesById.delete(event.reply_id);
            if (
              event.status === 'rejected' ||
              event.status === 'replaced' ||
              (event.status === 'failed' && !event.heard_text)
            ) {
              overruledByReplyId.delete(event.reply_id);
              break;
            }
            const userQ = handle?.recordUserTextOverride ?? handle?.userQuestion ?? '';
            const rawHeard = (event.heard_text || '').trim();
            const fullGenerated = (handle?.generatedCandidateText || '').trim();
            // When status === 'completed', preserve trailing punctuation/words if Fish trimmed them;
            // when interrupted/partial, strictly record ONLY `heard_text` that actually played!
            const heardA =
              event.status === 'completed' && fullGenerated.length > rawHeard.length
                ? fullGenerated
                : rawHeard;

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
              void persistCompletedTurn(
                userQ,
                heardA,
                event.reply_id,
                handle?.confrontedEvidenceId
              );
            }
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
        textPrompt?: string;
      };

      if (msg.type === 'audio_chunk' && typeof msg.pcm24kBase64 === 'string') {
        const buf = Buffer.from(msg.pcm24kBase64, 'base64');
        pcmQueue.push(buf);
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

        // Persist onto witness's dynamic knowledge WITHOUT changing `exhibit.exhibitStatus`
        // (showing an exhibit privately never automatically admits it as courtroom evidence!).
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

        params.sendClient({
          type: 'exhibit_shown_to_witness',
          characterId: params.characterId,
          evidenceId: exhibit.evidenceId,
          title: exhibit.title,
          documentDate: exhibit.documentDate,
        });

        // Have the witness naturally acknowledge receiving & looking over the exhibit aloud via voice,
        // and record the exhibit presentation against this interview/examination turn!
        if (msg.acknowledgeAloud !== false) {
          const presentationNote = `[Put Exhibit ${exhibit.evidenceId} — "${exhibit.title}" (${exhibit.documentDate}) before ${params.profile.fullName}]`;
          params.onSpeechInputTimestamp(Date.now());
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
        // Hybrid spoken response trigger: Counsel sends text question, Claude + Fish Live 3 + Avatar speak the answer!
        const cleanQ = msg.textPrompt.trim().slice(0, 900);
        if (!cleanQ) return;
        params.onSpeechInputTimestamp(Date.now());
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
      pcmQueue.end();
      for (const h of repliesById.values()) {
        h.abortController.abort();
      }
      repliesById.clear();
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
