/**
 * THE RECORD STANDS — Live Two-Way Voice (`gpt-live-1.1`) & Talking Avatar Bridge
 *
 * Implements:
 * 1. Pinned `gpt-live-1.1` with `speech_eagerness: "low"` and 100ms PCM16 timeline pacer
 *    so thoughtful pauses while consulting dossier exhibits never stall or cut off Counsel.
 * 2. Real-time `@talkingavatar/sdk/server` (`LiveAvatar`, 832x468 @ 25fps WebRTC)
 *    lip-syncing `gpt-live-1.1`'s 24 kHz mono PCM16 stream directly, with zero-drop
 *    runtime fallback to WebSocket PCM audio + portrait if video is disabled or credits end.
 * 3. Strict role-scoped character isolation, live exhibit confrontation (`show_exhibit`),
 *    barge-in interruption (`avatar.clear()`), authoritative transcript persistence,
 *    latency telemetry, idle cleanup, and accessible text interrogation fallback.
 */

import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import OpenAI from 'openai';
import { LiveWS } from 'openai/resources/live/ws';
import { LiveAvatar } from '@talkingavatar/sdk/server';
import { WebSocketServer, WebSocket as WsSocket } from 'ws';
import {
  SERVER_CONFIG,
  getDedicatedGameProviderKey,
  getProviderKey,
  resolveCaseThinkingProvider,
  resolveVoiceReasoningEngine,
} from '../../config.js';
import { sanitizePlayerSubmittedText } from '../../../src/shared/completion-utils.js';
import type { VoiceReasoningEngine } from '../../../src/shared/types.js';
import {
  CaseProviderUnavailableError,
  DailySpendLimitExceededError,
  SpendLedgerUnavailableError,
  assertWithinDailySpendLimit,
  recordProviderUsage,
  verifySignedSessionToken,
} from '../../security/session-auth.js';
import {
  buildChronologicalCharacterConversationHistory,
  buildSinglePersonaInstructions,
  collectAllShownExhibitsForCharacter,
} from '../projections/case-projections.js';
import type { createCourtEngine } from '../court-engine/state-machine.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import { evaluateBoundedOpponentObjection } from '../opposition/opposing-counsel.js';
import { adjudicateCourtroomObjection } from '../referee/referee-service.js';
import {
  generateCompleteCharacterTextReply,
  stripStageDirectionsForSpeech,
} from './claude-nonjudge-client.js';
import { generateCompleteGptCharacterTextReply } from './gpt-nonjudge-client.js';
import { runFishLive3DuplexSession } from './fish-live3-bridge.js';

// 100ms of 24kHz 16-bit mono PCM silence = 2400 samples * 2 bytes = 4800 zero bytes
const SILENCE_24K_100MS_B64 = Buffer.alloc(4800).toString('base64');

export interface ActiveVoiceAvatarSession {
  voiceSessionId: string;
  playerId: string;
  caseId: string;
  characterId: string;
  characterName: string;
  contextMode: 'PRE_TRIAL_INTERVIEW' | 'COURT_EXAMINATION';
  interviewId?: string;
  liveAvatar: LiveAvatar | null;
  avatarViewConnected: boolean;
  startedAtMs: number;
  avatarStartedAtMs: number | null;
  closeAll: (reason?: string) => Promise<void>;
}

const activeSessions = new Map<string, ActiveVoiceAvatarSession>();

export function getActiveAvatarForWebRtc(voiceSessionId: string): LiveAvatar | null {
  const s = activeSessions.get(voiceSessionId);
  return s?.liveAvatar && !s.liveAvatar.closed ? s.liveAvatar : null;
}

export async function closeAllActiveVoiceSessions(): Promise<void> {
  const list = Array.from(activeSessions.values());
  await Promise.allSettled(list.map((s) => s.closeAll('server_shutdown')));
}

function parseCookieToken(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === 'court_session') {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

/**
 * Updates dynamic emotional/trust posture grounded strictly in actual conversation turns.
 */
async function updateCharacterStateFromTurn(params: {
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  caseId: string;
  characterId: string;
  playerText: string;
  witnessText: string;
  confrontedEvidenceId?: string;
}): Promise<void> {
  const lower = params.playerText.toLowerCase();
  const aggressive = /(lying|liar|perjury|admit it|fabricat|nonsense|cover-up|fraud)/i.test(lower);
  const empathetic = /(understand|difficult position|take your time|confidential|help you|appreciate)/i.test(lower);

  await params.truthVault.updatePersonaDynamicState(
    params.caseId,
    params.characterId,
    (st) => {
      const confronted = params.confrontedEvidenceId
        ? Array.from(new Set([...st.confrontedWithEvidenceIds, params.confrontedEvidenceId]))
        : st.confrontedWithEvidenceIds;
      return {
        trustInPlayer: Math.max(
          5,
          Math.min(95, st.trustInPlayer + (empathetic ? 6 : aggressive ? -8 : 1))
        ),
        stressLevel: Math.max(
          10,
          Math.min(
            95,
            st.stressLevel + (aggressive ? 10 : params.confrontedEvidenceId ? 7 : -2)
          )
        ),
        defensiveness: Math.max(
          10,
          Math.min(95, st.defensiveness + (aggressive ? 11 : empathetic ? -6 : 0))
        ),
        confrontedWithEvidenceIds: confronted,
        priorStatementsSummary: [
          ...st.priorStatementsSummary.slice(-7),
          `Said: "${params.witnessText.slice(0, 140)}"`,
        ],
      };
    }
  );
}

export function attachLiveVoiceWebSocketServer(params: {
  wss: WebSocketServer;
  courtEngine: ReturnType<typeof createCourtEngine>;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
}): void {
  const { wss, courtEngine, truthVault } = params;

  wss.on('connection', async (clientWs: WsSocket, req: IncomingMessage) => {
    const reqUrl = new URL(req.url || '/ws/voice', 'http://localhost');
    const token =
      reqUrl.searchParams.get('session') || parseCookieToken(req.headers.cookie);
    const passcode = reqUrl.searchParams.get('passcode') || '';

    const verified = verifySignedSessionToken(token);
    const passcodeOk =
      !SERVER_CONFIG.accessPasscode ||
      Boolean(verified?.passcodeVerified) ||
      passcode === SERVER_CONFIG.accessPasscode;

    if (!passcodeOk) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          code: 'PASSCODE_REQUIRED',
          message: 'Passcode verification required before starting live voice.',
        })
      );
      clientWs.close(1008, 'Passcode required');
      return;
    }

    const playerId = verified?.playerId || `counsel_ws_${crypto.randomBytes(6).toString('hex')}`;
    const caseId = reqUrl.searchParams.get('caseId') || '';
    const characterId = reqUrl.searchParams.get('characterId') || '';
    let wantAvatarVideo = reqUrl.searchParams.get('video') !== '0';

    const sendClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WsSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    // Close any prior active voice session owned by this same player to prevent cross-talk or double spend!
    for (const existing of activeSessions.values()) {
      if (existing.playerId === playerId) {
        await existing.closeAll('switched_character');
      }
    }

    const casePublic = await courtEngine.getCase(caseId);
    if (!casePublic) {
      sendClient({ type: 'error', code: 'CASE_NOT_FOUND', message: 'Case not found.' });
      clientWs.close(1008, 'Case not found');
      return;
    }

    const profile = casePublic.cast.find((c) => c.characterId === characterId);
    if (!profile) {
      sendClient({ type: 'error', code: 'CHARACTER_NOT_FOUND', message: 'Character not found.' });
      clientWs.close(1008, 'Character not found');
      return;
    }

    const isPrep =
      casePublic.currentStage === 'BRIEFING' || casePublic.currentStage === 'PREPARATION';
    const isTrialExam =
      casePublic.currentStage === 'TRIAL_PROSECUTION_CASE' ||
      casePublic.currentStage === 'TRIAL_DEFENCE_CASE';

    if (!isPrep && !isTrialExam) {
      sendClient({
        type: 'error',
        code: 'STAGE_VOICE_NOT_ALLOWED',
        message: `Two-way witness interrogation is available during Case Preparation or Witness Examination (current stage: ${casePublic.currentStage}).`,
      });
      clientWs.close(1008, 'Invalid stage');
      return;
    }

    let interviewId: string | undefined;
    if (isPrep) {
      try {
        const started = await courtEngine.startOrGetPreTrialInterview(caseId, characterId);
        interviewId = started.interviewId;
      } catch (err) {
        sendClient({
          type: 'error',
          code: 'INTERVIEW_DENIED',
          message: err instanceof Error ? err.message : 'Pre-trial interview not permitted.',
        });
        clientWs.close(1008, 'Interview denied');
        return;
      }
    } else {
      try {
        const { assertPlayerTurnForWitnessExamination } = await import('../court-engine/state-machine.js');
        assertPlayerTurnForWitnessExamination(casePublic, characterId);
      } catch (err) {
        sendClient({
          type: 'error',
          code: 'OUT_OF_TURN_QUESTION',
          message:
            err instanceof Error
              ? err.message
              : `Wait for your examination turn before questioning ${profile.fullName}.`,
        });
        clientWs.close(1008, 'Out of turn');
        return;
      }
    }

    const personaKnowledge = await truthVault.getSinglePersonaKnowledge(caseId, characterId);
    if (!personaKnowledge) {
      sendClient({
        type: 'error',
        code: 'PERSONA_MISSING',
        message: 'Scoped persona knowledge record unavailable.',
      });
      clientWs.close(1011, 'Persona missing');
      return;
    }

    try {
      await assertWithinDailySpendLimit();
    } catch (err) {
      if (
        err instanceof DailySpendLimitExceededError ||
        err instanceof SpendLedgerUnavailableError
      ) {
        sendClient({
          type: 'error',
          code: err.code,
          message: err.message,
        });
        clientWs.close(1008, 'Spend check blocked');
        return;
      }
      throw err;
    }

    const caseProvider = resolveCaseThinkingProvider(casePublic);
    const requestedEngine = reqUrl.searchParams.get('engine');
    const selectedEngine: VoiceReasoningEngine = resolveVoiceReasoningEngine(requestedEngine);
    const openAiKey = getDedicatedGameProviderKey('OPENAI_API_KEY');
    const fishKey = getProviderKey('FISH_API_KEY');
    const anthropicKey = getDedicatedGameProviderKey('ANTHROPIC_API_KEY');

    if (selectedEngine === 'FISH_CLAUDE') {
      if (!fishKey) {
        sendClient({
          type: 'error',
          code: 'VOICE_SERVICE_UNAVAILABLE',
          message: 'Live voice synthesis is temporarily unavailable; please use text mode or retry shortly.',
        });
        clientWs.close(1011, 'Voice key missing');
        return;
      }
      const requiredThinkingKey = caseProvider === 'GPT' ? openAiKey : anthropicKey;
      if (!requiredThinkingKey) {
        sendClient({
          type: 'error',
          code: 'CASE_THINKING_PROVIDER_UNAVAILABLE',
          message:
            'The courtroom reasoning service for this brief is temporarily unavailable. Your progress is safely saved — please retry shortly.',
        });
        clientWs.close(1011, 'Case thinking provider key missing');
        return;
      }
    } else {
      if (caseProvider !== 'GPT') {
        sendClient({
          type: 'error',
          code: 'CASE_THINKING_PROVIDER_MISMATCH',
          message:
            'Direct alternate voice transport is not enabled for this brief; please use the primary duplex voice channel or text mode.',
        });
        clientWs.close(1008, 'Case transport mismatch');
        return;
      }
      if (!openAiKey) {
        sendClient({
          type: 'error',
          code: 'CASE_THINKING_PROVIDER_UNAVAILABLE',
          message:
            'The courtroom reasoning service for this brief is temporarily unavailable. Your progress is safely saved — please retry shortly.',
        });
        clientWs.close(1011, 'Case thinking provider key missing');
        return;
      }
    }

    const voiceSessionId = `vs_${crypto.randomBytes(8).toString('hex')}`;
    const shownExhibits = collectAllShownExhibitsForCharacter(
      casePublic,
      characterId,
      personaKnowledge
    );
    const priorOwnUtterances = [
      ...casePublic.interviews
        .filter((i) => i.characterId === characterId)
        .flatMap((i) => i.utterances),
      ...casePublic.courtTranscript.filter(
        (u) => u.speakerId === characterId || u.speakerRole === 'PLAYER_COUNSEL'
      ),
    ];

    const { liveFrontendInstructions } = buildSinglePersonaInstructions({
      casePublic,
      profile,
      knowledge: personaKnowledge,
      contextMode: isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
      examinationType: casePublic.activeExaminationMode,
      shownExhibits,
      ownPriorRecordedUtterances: priorOwnUtterances,
      outputModality: 'LIVE_VOICE',
    });

    let liveWs: LiveWS | null = null;
    let closeFishTransport: (() => Promise<void>) | null = null;
    let liveAvatar: LiveAvatar | null = null;
    let pacerTimer: NodeJS.Timeout | null = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let maxSessionTimer: NodeJS.Timeout | null = null;
    let maxAvatarTimer: NodeJS.Timeout | null = null;
    let turnCommitTimer: NodeJS.Timeout | null = null;
    let closed = false;

    let lastClientAudioAtMs = 0;
    let lastSpeechInputAtMs = Date.now();
    let pendingUserTranscript = '';
    let pendingModelTranscript = '';
    let modelCurrentlySpeaking = false;

    const sessionRecord: ActiveVoiceAvatarSession = {
      voiceSessionId,
      playerId,
      caseId,
      characterId,
      characterName: profile.fullName,
      contextMode: isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
      interviewId,
      liveAvatar: null,
      avatarViewConnected: false,
      startedAtMs: Date.now(),
      avatarStartedAtMs: null,
      closeAll: async (reason = 'closed') => {
        if (closed) return;
        closed = true;
        activeSessions.delete(voiceSessionId);

        if (pacerTimer) clearInterval(pacerTimer);
        if (idleTimer) clearTimeout(idleTimer);
        if (maxSessionTimer) clearTimeout(maxSessionTimer);
        if (maxAvatarTimer) clearTimeout(maxAvatarTimer);
        if (turnCommitTimer) clearTimeout(turnCommitTimer);

        await flushTranscriptTurn();

        const nowMs = Date.now();
        const voiceSec = Math.max(1, Math.round((nowMs - sessionRecord.startedAtMs) / 1000));
        if (selectedEngine === 'FISH_CLAUDE') {
          await recordProviderUsage({
            caseId,
            provider: 'fish',
            operation: 'fish_live_3_duplex_session',
            model: SERVER_CONFIG.models.fishLiveModel,
            durationSec: voiceSec,
            // Official Fish Live 3 pricing: $1.00 / session hour ($0.01667 / min)
            estimatedCostUsd: Number(((voiceSec / 3600) * 1.0).toFixed(5)),
            latencyMs: 0,
          }).catch(() => undefined);
        } else {
          await recordProviderUsage({
            caseId,
            provider: 'openai',
            operation: 'gpt_live_1_1_voice_session',
            model: SERVER_CONFIG.models.liveVoiceModel,
            durationSec: voiceSec,
            estimatedCostUsd: Number(((voiceSec / 60) * 0.05).toFixed(5)),
            latencyMs: 0,
          }).catch(() => undefined);
        }

        if (sessionRecord.liveAvatar) {
          const avSec = sessionRecord.avatarStartedAtMs
            ? Math.max(1, Math.round((nowMs - sessionRecord.avatarStartedAtMs) / 1000))
            : 0;
          try {
            sessionRecord.liveAvatar.close();
          } catch {
            // ignore
          }
          sessionRecord.liveAvatar = null;
          if (avSec > 0) {
            await recordProviderUsage({
              caseId,
              provider: 'talkingavatar',
              operation: 'live_avatar_webrtc_stream',
              model: profile.avatarConfig.avatarId,
              durationSec: avSec,
              estimatedCostUsd: Number(((avSec / 60) * 0.02).toFixed(5)),
              latencyMs: 0,
            }).catch(() => undefined);
          }
        }

        if (closeFishTransport) {
          const closer = closeFishTransport;
          closeFishTransport = null;
          await closer().catch(() => undefined);
        }

        if (liveWs) {
          try {
            liveWs.send({ type: 'session.close' });
          } catch {
            // ignore
          }
          try {
            liveWs.close();
          } catch {
            // ignore
          }
          liveWs = null;
        }

        sendClient({ type: 'session_closed', reason });
        if (clientWs.readyState === WsSocket.OPEN) {
          clientWs.close(1000, reason.slice(0, 60));
        }
      },
    };

    activeSessions.set(voiceSessionId, sessionRecord);

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        void sessionRecord.closeAll('idle_timeout');
      }, SERVER_CONFIG.limits.voiceIdleTimeoutMs);
    };
    resetIdleTimer();

    maxSessionTimer = setTimeout(() => {
      void sessionRecord.closeAll('max_session_duration_reached');
    }, SERVER_CONFIG.limits.maxVoiceMinutesPerSession * 60_000);

    async function flushTranscriptTurn(): Promise<void> {
      const userTxt = pendingUserTranscript.trim();
      const modelTxt = pendingModelTranscript.trim();
      if (!userTxt && !modelTxt) return;
      pendingUserTranscript = '';
      pendingModelTranscript = '';

      try {
        let updatedCase = await courtEngine.getCase(caseId);
        if (!updatedCase) return;

        if (isPrep && interviewId) {
          if (userTxt) {
            const res = await courtEngine.appendInterviewUtterance({
              caseId,
              interviewId,
              speakerId: playerId,
              speakerName: `${updatedCase.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
              speakerRole: 'PLAYER_COUNSEL',
              text: userTxt,
            });
            updatedCase = res.caseState;
          }
          if (modelTxt) {
            const res = await courtEngine.appendInterviewUtterance({
              caseId,
              interviewId,
              speakerId: characterId,
              speakerName: profile!.fullName,
              speakerRole: profile!.courtRole,
              text: modelTxt,
            });
            updatedCase = res.caseState;
          }
        } else if (isTrialExam) {
          let playerUttId: string | undefined;
          if (userTxt) {
            const res = await courtEngine.appendCourtUtterance({
              caseId,
              speakerId: playerId,
              speakerName: `${updatedCase.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
              speakerRole: 'PLAYER_COUNSEL',
              text: userTxt,
              isAdvocacyOnly: false,
            });
            updatedCase = res.caseState;
            playerUttId = res.utterance.utteranceId;
          }
          let witnessUttId: string | undefined;
          if (modelTxt) {
            const res = await courtEngine.appendCourtUtterance({
              caseId,
              speakerId: characterId,
              speakerName: profile!.fullName,
              speakerRole: profile!.courtRole,
              text: modelTxt,
              isAdvocacyOnly: false,
            });
            updatedCase = res.caseState;
            witnessUttId = res.utterance.utteranceId;
          }

          // Bounded Opposing Counsel procedural objection check in open court!
          if (userTxt) {
            const oppBrief = await truthVault.getOpposingBrief(caseId);
            if (oppBrief) {
              const maybeObj = evaluateBoundedOpponentObjection({
                casePublic: updatedCase,
                brief: oppBrief,
                playerQuestionText: userTxt,
              });
              if (maybeObj) {
                const ruling = await adjudicateCourtroomObjection({
                  casePublic: updatedCase,
                  raisedBy: 'OPPOSING_COUNSEL',
                  ground: maybeObj.ground,
                  argument: maybeObj.argument,
                  targetUtteranceText: userTxt,
                  examinationMode: updatedCase.activeExaminationMode,
                });
                updatedCase = await courtEngine.ruleOnObjection({
                  caseId,
                  raisedBy: 'OPPOSING_COUNSEL',
                  ground: maybeObj.ground,
                  argument: maybeObj.argument,
                  targetUtteranceId: ruling.ruling === 'SUSTAINED' ? witnessUttId || playerUttId : undefined,
                  ruling: ruling.ruling,
                  rulingExplanation: ruling.explanation,
                });
                sendClient({
                  type: 'court_objection_ruled',
                  raisedBy: oppBrief.fullName,
                  ground: maybeObj.ground,
                  argument: maybeObj.argument,
                  ruling: ruling.ruling,
                  explanation: ruling.explanation,
                });
              }
            }
          }
        }

        if (userTxt || modelTxt) {
          await updateCharacterStateFromTurn({
            truthVault,
            caseId,
            characterId,
            playerText: userTxt,
            witnessText: modelTxt,
          });
          sendClient({
            type: 'case_state_synced',
            interviewId,
          });
        }
      } catch (err) {
        console.warn('[LiveVoiceBridge] Transcript flush warning:', err);
      }
    }

    const scheduleTurnCommit = () => {
      if (turnCommitTimer) clearTimeout(turnCommitTimer);
      turnCommitTimer = setTimeout(() => {
        modelCurrentlySpeaking = false;
        void flushTranscriptTurn();
      }, 1700);
    };

    // Start TalkingAvatar asynchronously if requested & configured
    async function startAvatarIfConfigured(): Promise<void> {
      const avatarKey = getProviderKey('TALKINGAVATAR_API_KEY');
      if (!wantAvatarVideo || !avatarKey) {
        sendClient({
          type: 'avatar_fallback',
          reason: !wantAvatarVideo ? 'video_disabled_by_user' : 'avatar_key_unconfigured',
          fallbackPortraitUrl: profile!.avatarConfig.fallbackPortraitUrl,
        });
        return;
      }

      const avStart = Date.now();
      try {
        const av = await LiveAvatar.start({
          apiKey: avatarKey,
          avatar: profile!.avatarConfig.avatarId,
          sampleRate: 24000,
          timeoutMs: 18_000,
        });

        if (closed) {
          av.close();
          return;
        }

        liveAvatar = av;
        sessionRecord.liveAvatar = av;
        sessionRecord.avatarStartedAtMs = Date.now();

        av.on('speechStarted', () => {
          sendClient({
            type: 'avatar_speech_started',
            latencyFromInputMs: Math.max(0, Date.now() - lastSpeechInputAtMs),
          });
        });

        av.on('speechEnded', () => {
          modelCurrentlySpeaking = false;
          sendClient({ type: 'avatar_speech_ended' });
        });

        av.on('close', (code, reason) => {
          liveAvatar = null;
          sessionRecord.liveAvatar = null;
          sessionRecord.avatarViewConnected = false;
          if (!closed) {
            sendClient({
              type: 'avatar_fallback',
              reason: `avatar_closed_${code}:${reason || 'fallback_to_portrait'}`,
              fallbackPortraitUrl: profile!.avatarConfig.fallbackPortraitUrl,
            });
          }
        });

        maxAvatarTimer = setTimeout(() => {
          if (liveAvatar && !liveAvatar.closed) {
            liveAvatar.close();
            liveAvatar = null;
            sessionRecord.liveAvatar = null;
            sessionRecord.avatarViewConnected = false;
            sendClient({
              type: 'avatar_fallback',
              reason: 'avatar_session_budget_cap_reached',
              fallbackPortraitUrl: profile!.avatarConfig.fallbackPortraitUrl,
            });
          }
        }, SERVER_CONFIG.limits.maxAvatarMinutesPerSession * 60_000);

        sendClient({
          type: 'avatar_ready',
          voiceSessionId,
          avatarId: profile!.avatarConfig.avatarId,
          width: av.width,
          height: av.height,
          startupLatencyMs: Date.now() - avStart,
          endpoint: `/api/avatar/${voiceSessionId}`,
        });
      } catch (err) {
        sendClient({
          type: 'avatar_fallback',
          reason: err instanceof Error ? err.message : 'avatar_start_failed',
          fallbackPortraitUrl: profile!.avatarConfig.fallbackPortraitUrl,
        });
      }
    }

    // Route to Fish Live 3 + Claude Full-Duplex Bridge when selectedEngine === 'FISH_CLAUDE'
    if (selectedEngine === 'FISH_CLAUDE') {
      try {
        const fishSession = await runFishLive3DuplexSession({
          voiceSessionId,
          playerId,
          caseId,
          characterId,
          isPrep,
          isTrialExam,
          interviewId,
          casePublic,
          profile,
          basePersonaInstructions: liveFrontendInstructions,
          initialShownExhibits: shownExhibits,
          clientWs,
          sendClient,
          courtEngine,
          truthVault,
          updateCharacterStateFromTurn,
          getLiveAvatar: () => liveAvatar,
          isAvatarViewConnected: () => sessionRecord.avatarViewConnected,
          isWantAvatarVideo: () => wantAvatarVideo,
          setWantAvatarVideo: (v) => {
            wantAvatarVideo = v;
          },
          setAvatarViewConnected: (v) => {
            sessionRecord.avatarViewConnected = v;
          },
          startAvatarIfConfigured,
          stopAvatarMidCall: () => {
            if (liveAvatar && !liveAvatar.closed) {
              liveAvatar.close();
              liveAvatar = null;
              sessionRecord.liveAvatar = null;
              sessionRecord.avatarViewConnected = false;
              sendClient({
                type: 'avatar_fallback',
                reason: 'video_disabled_by_user',
                fallbackPortraitUrl: profile.avatarConfig.fallbackPortraitUrl,
              });
            }
          },
          resetIdleTimer,
          onSpeechInputTimestamp: (ts) => {
            lastSpeechInputAtMs = ts;
          },
          getLastSpeechInputAtMs: () => lastSpeechInputAtMs,
          closeSessionAll: (reason) => sessionRecord.closeAll(reason),
        });
        closeFishTransport = fishSession.closeFishTransport;
        void startAvatarIfConfigured();
        clientWs.on('close', () => {
          void sessionRecord.closeAll('client_disconnected');
        });
      } catch (err) {
        sendClient({
          type: 'error',
          code: 'FISH_VOICE_INIT_FAILED',
          message:
            err instanceof Error
              ? err.message
              : 'Failed to initialize Fish Live 3 + Claude duplex session',
        });
        await sessionRecord.closeAll('init_failed');
      }
      return;
    }

    // Selectable Alternative: OpenAI GPT-Live-1.1 Primary WebSocket
    try {
      const oaiClient = new OpenAI({ apiKey: openAiKey! });
      liveWs = new LiveWS(oaiClient);

      liveWs.on('event', (ev) => {
        if (closed) return;
        if (ev.type === 'session.started') {
          // Continuous 100ms pacer whenever browser mic is muted/paused so full-duplex clock stays alive
          pacerTimer = setInterval(() => {
            if (!liveWs || closed) return;
            if (Date.now() - lastClientAudioAtMs >= 110) {
              try {
                liveWs.send({
                  type: 'session.input_audio.append',
                  audio: SILENCE_24K_100MS_B64,
                });
              } catch {
                // ignore
              }
            }
          }, 100);

          sendClient({
            type: 'voice_ready',
            voiceSessionId,
            engine: 'OPENAI_LIVE',
            model: SERVER_CONFIG.models.liveVoiceModel,
            speechEagerness: SERVER_CONFIG.models.liveSpeechEagerness,
            characterId,
            characterName: profile.fullName,
            voiceId: profile.avatarConfig.voiceId,
            interviewId,
          });
        } else if (ev.type === 'session.input_transcript.delta') {
          resetIdleTimer();
          lastSpeechInputAtMs = Date.now();
          if (modelCurrentlySpeaking && liveAvatar && !liveAvatar.closed) {
            void liveAvatar.clear().catch(() => undefined);
          }
          if (modelCurrentlySpeaking) {
            sendClient({ type: 'flush_audio' });
            modelCurrentlySpeaking = false;
          }
          pendingUserTranscript += ev.delta;
          sendClient({
            type: 'transcript_delta',
            speaker: 'PLAYER',
            delta: ev.delta,
            cumulative: pendingUserTranscript,
          });
          scheduleTurnCommit();
        } else if (ev.type === 'session.output_audio.delta') {
          const isFirstReplyPacket = !modelCurrentlySpeaking;
          modelCurrentlySpeaking = true;
          const useAvatarAudio =
            wantAvatarVideo &&
            liveAvatar !== null &&
            !liveAvatar.closed &&
            sessionRecord.avatarViewConnected;

          if (useAvatarAudio) {
            liveAvatar!.pushAudio(ev.delta);
          } else {
            const payload: Record<string, unknown> = {
              type: 'audio_delta',
              pcm24kBase64: ev.delta,
            };
            if (isFirstReplyPacket) {
              payload.latencyFromInputMs = Math.max(0, Date.now() - lastSpeechInputAtMs);
            }
            sendClient(payload);
          }
          scheduleTurnCommit();
        } else if (ev.type === 'session.output_transcript.delta') {
          resetIdleTimer();
          pendingModelTranscript += ev.delta;
          sendClient({
            type: 'transcript_delta',
            speaker: 'CHARACTER',
            characterId,
            speakerName: profile.fullName,
            delta: ev.delta,
            cumulative: pendingModelTranscript,
          });
          scheduleTurnCommit();
        } else if (ev.type === 'error') {
          sendClient({
            type: 'error',
            code: 'GPT_LIVE_ERROR',
            message: ev.error?.message || 'Live voice model error.',
          });
        }
      });

      liveWs.on('error', (err) => {
        if (!closed) {
          sendClient({
            type: 'error',
            code: 'LIVE_WS_ERROR',
            message: err instanceof Error ? err.message : 'Voice transport error',
          });
        }
      });

      liveWs.send({
        type: 'session.start',
        session: {
          model: SERVER_CONFIG.models.liveVoiceModel,
          speech_eagerness: SERVER_CONFIG.models.liveSpeechEagerness,
          audio: {
            format: { type: 'audio/pcm', rate: 24000 },
            output: { voice: profile.avatarConfig.voiceId },
          },
          instructions: liveFrontendInstructions,
        },
      });

      void startAvatarIfConfigured();
    } catch (err) {
      sendClient({
        type: 'error',
        code: 'VOICE_INIT_FAILED',
        message: err instanceof Error ? err.message : 'Failed to initialize GPT-Live-1.1',
      });
      await sessionRecord.closeAll('init_failed');
      return;
    }

    clientWs.on('message', async (rawData) => {
      if (closed || !liveWs) return;
      resetIdleTimer();
      try {
        const msg = JSON.parse(String(rawData)) as {
          type: string;
          pcm24kBase64?: string;
          evidenceId?: string;
          enabled?: boolean;
          textPrompt?: string;
        };

        if (msg.type === 'audio_chunk' && typeof msg.pcm24kBase64 === 'string') {
          lastClientAudioAtMs = Date.now();
          liveWs.send({
            type: 'session.input_audio.append',
            audio: msg.pcm24kBase64,
          });
        } else if (msg.type === 'avatar_view_connected') {
          sessionRecord.avatarViewConnected = true;
        } else if (msg.type === 'set_avatar_video') {
          wantAvatarVideo = Boolean(msg.enabled);
          if (!wantAvatarVideo && liveAvatar && !liveAvatar.closed) {
            liveAvatar.close();
            liveAvatar = null;
            sessionRecord.liveAvatar = null;
            sessionRecord.avatarViewConnected = false;
            sendClient({
              type: 'avatar_fallback',
              reason: 'video_disabled_by_user',
              fallbackPortraitUrl: profile.avatarConfig.fallbackPortraitUrl,
            });
          } else if (wantAvatarVideo && !liveAvatar) {
            void startAvatarIfConfigured();
          }
        } else if (msg.type === 'interrupt') {
          if (liveAvatar && !liveAvatar.closed) {
            await liveAvatar.clear().catch(() => undefined);
          }
          sendClient({ type: 'flush_audio' });
        } else if (msg.type === 'show_exhibit' && typeof msg.evidenceId === 'string') {
          const latestCase = await courtEngine.getCase(caseId);
          const exhibit = latestCase?.dossier.find(
            (d) => d.evidenceId.toUpperCase() === msg.evidenceId!.trim().toUpperCase()
          );
          if (!exhibit) {
            sendClient({
              type: 'error',
              code: 'INVALID_EXHIBIT_ID',
              message: `Exhibit "${msg.evidenceId}" does not exist in your dossier.`,
            });
            return;
          }

          // Persist onto witness's dynamic knowledge WITHOUT changing `exhibit.exhibitStatus`
          // (showing an exhibit privately never automatically admits it into the Court Record!).
          await truthVault.updatePersonaDynamicState(caseId, characterId, (st) => ({
            ...st,
            confrontedWithEvidenceIds: Array.from(
              new Set([...st.confrontedWithEvidenceIds, exhibit.evidenceId])
            ),
          }));

          const fullExhibitText = exhibit.pages
            .map((p) => (p.heading ? `[Page ${p.pageNumber}: ${p.heading}]\n${p.body}` : `[Page ${p.pageNumber}]\n${p.body}`))
            .join('\n\n');
          const exhibitDigest = `[EXHIBIT PLACED BEFORE YOU ON THE LECTERN BY COUNSEL — DISTINGUISH WHAT YOU KNEW BEFOREHAND FROM WHAT YOU READ HERE]: ${exhibit.evidenceId} — "${exhibit.title}" (Date: ${exhibit.documentDate}, Source: ${exhibit.sourceAttribution}). Provenance: ${exhibit.provenanceSummary}.\n${fullExhibitText}`;

          liveWs.send({
            type: 'session.instructions.append',
            delegation_id: null,
            content: exhibitDigest,
          });

          // Record presentation on the interview/court turn & prompt spoken acknowledgement
          const presentationNote = `[Put Exhibit ${exhibit.evidenceId} — "${exhibit.title}" (${exhibit.documentDate}) before ${profile.fullName}]`;
          if (isPrep && interviewId) {
            await courtEngine.appendInterviewUtterance({
              caseId,
              interviewId,
              speakerId: playerId,
              speakerName: `${latestCase!.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
              speakerRole: 'PLAYER_COUNSEL',
              text: presentationNote,
              referencedEvidenceIds: [exhibit.evidenceId],
            });
          } else if (isTrialExam) {
            await courtEngine.appendCourtUtterance({
              caseId,
              speakerId: playerId,
              speakerName: `${latestCase!.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
              speakerRole: 'PLAYER_COUNSEL',
              text: presentationNote,
              referencedEvidenceIds: [exhibit.evidenceId],
              isAdvocacyOnly: false,
            });
          }

          sendClient({
            type: 'exhibit_shown_to_witness',
            characterId,
            evidenceId: exhibit.evidenceId,
            title: exhibit.title,
            documentDate: exhibit.documentDate,
          });
          sendClient({
            type: 'case_state_synced',
            interviewId,
          });

          lastSpeechInputAtMs = Date.now();
          liveWs.send({
            type: 'session.commentary.append',
            delegation_id: null,
            content: `Counsel has just placed Exhibit ${exhibit.evidenceId} ("${exhibit.title}", dated ${exhibit.documentDate}) in front of you. Acknowledge receiving and looking over it naturally in 1 to 2 spoken sentences in character (no asterisks or stage directions) so Counsel knows you are ready for their question.`,
          });
        } else if (msg.type === 'speak_prompt' && typeof msg.textPrompt === 'string') {
          // Allows accessible hybrid prompt injection when Counsel taps a quick question or uses keyboard while keeping live voice/avatar reply!
          const cleanQ = msg.textPrompt.trim().slice(0, 900);
          if (!cleanQ) return;
          lastSpeechInputAtMs = Date.now();
          pendingUserTranscript += (pendingUserTranscript ? ' ' : '') + cleanQ;
          sendClient({
            type: 'transcript_delta',
            speaker: 'PLAYER',
            characterId,
            delta: cleanQ,
            cumulative: pendingUserTranscript,
          });
          liveWs.send({
            type: 'session.commentary.append',
            delegation_id: null,
            content: `Counsel asks you directly: "${cleanQ}". Answer naturally in character right now.`,
          });
        } else if (msg.type === 'end_call') {
          await sessionRecord.closeAll('ended_by_player');
        }
      } catch {
        // ignore malformed frame
      }
    });

    clientWs.on('close', () => {
      void sessionRecord.closeAll('client_disconnected');
    });
  });
}

/**
 * Accessible Text Interrogation Fallback (Section 8):
 * Uses the exact same role-isolated `buildSinglePersonaInstructions` projection,
 * preserves full multi-turn conversation history & persistent exhibit memory,
 * guarantees complete answers on multi-part questions, records authoritative transcripts,
 * updates dynamic persona state, and evaluates bounded courtroom objections!
 */
export async function askCharacterViaTextFallback(params: {
  courtEngine: ReturnType<typeof createCourtEngine>;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  playerId: string;
  caseId: string;
  characterId: string;
  questionText: string;
  shownEvidenceId?: string;
  engine?: VoiceReasoningEngine | string | null;
}): Promise<{
  replyText: string;
  caseState: NonNullable<Awaited<ReturnType<ReturnType<typeof createCourtEngine>['getCase']>>>;
  objectionRuling?: {
    raisedBy: string;
    ground: string;
    argument: string;
    ruling: 'SUSTAINED' | 'OVERRULED';
    explanation: string;
  };
}> {
  const { courtEngine, truthVault, playerId, caseId, characterId, questionText, shownEvidenceId } =
    params;

  let casePublic = await courtEngine.getCase(caseId);
  if (!casePublic) throw new Error('Case not found.');

  const profile = casePublic.cast.find((c) => c.characterId === characterId);
  if (!profile) throw new Error('Participant not found.');

  const isPrep =
    casePublic.currentStage === 'BRIEFING' || casePublic.currentStage === 'PREPARATION';
  const isTrialExam =
    casePublic.currentStage === 'TRIAL_PROSECUTION_CASE' ||
    casePublic.currentStage === 'TRIAL_DEFENCE_CASE';

  if (!isPrep && !isTrialExam) {
    throw new Error(`Questioning is not open during stage ${casePublic.currentStage}.`);
  }

  let interviewId: string | undefined;
  if (isPrep) {
    const started = await courtEngine.startOrGetPreTrialInterview(caseId, characterId);
    interviewId = started.interviewId;
    casePublic = started.caseState;
  } else {
    const { assertPlayerTurnForWitnessExamination } = await import('../court-engine/state-machine.js');
    assertPlayerTurnForWitnessExamination(casePublic, characterId);
  }

  let knowledge = await truthVault.getSinglePersonaKnowledge(caseId, characterId);
  if (!knowledge) throw new Error('Character scoped knowledge missing.');

  const referencedIds: string[] = [];
  let newlyPresentedExhibitTitle = '';
  if (shownEvidenceId) {
    const ex = casePublic.dossier.find(
      (d) => d.evidenceId.toUpperCase() === shownEvidenceId.trim().toUpperCase()
    );
    if (!ex) {
      throw new Error(`Exhibit "${shownEvidenceId}" does not exist in your dossier.`);
    }
    referencedIds.push(ex.evidenceId);
    newlyPresentedExhibitTitle = ex.title;
    knowledge = await truthVault.updatePersonaDynamicState(caseId, characterId, (st) => ({
      ...st,
      confrontedWithEvidenceIds: Array.from(
        new Set([...st.confrontedWithEvidenceIds, ex.evidenceId])
      ),
    }));
    if (isTrialExam) {
      casePublic = await courtEngine.recordExhibitShownToWitnessInCourt({
        caseId,
        actorSide: casePublic.playerRole,
        witnessId: characterId,
        evidenceId: ex.evidenceId,
      });
    }
  }

  const normalizedQuestion = sanitizePlayerSubmittedText(questionText);
  const activeInterview = interviewId
    ? casePublic.interviews.find((i) => i.interviewId === interviewId)
    : undefined;
  const lastInterviewUtt =
    activeInterview && activeInterview.utterances.length > 0
      ? activeInterview.utterances[activeInterview.utterances.length - 1]
      : undefined;
  const reusableInterviewQuestionUtt =
    lastInterviewUtt &&
    lastInterviewUtt.speakerRole === 'PLAYER_COUNSEL' &&
    sanitizePlayerSubmittedText(lastInterviewUtt.text) === normalizedQuestion
      ? lastInterviewUtt
      : undefined;

  const lastCourtUtt =
    isTrialExam && casePublic.courtTranscript.length > 0
      ? casePublic.courtTranscript[casePublic.courtTranscript.length - 1]
      : undefined;
  const reusableCourtQuestionUtt =
    lastCourtUtt &&
    !lastCourtUtt.struckFromRecord &&
    !lastCourtUtt.isAdvocacyOnly &&
    lastCourtUtt.speakerRole === 'PLAYER_COUNSEL' &&
    sanitizePlayerSubmittedText(lastCourtUtt.text) === normalizedQuestion
      ? lastCourtUtt
      : undefined;

  // Exclude any trailing unanswered copy of this question so historyBeforeTurn never feeds the question twice
  const caseForHistory =
    reusableCourtQuestionUtt || reusableInterviewQuestionUtt
      ? {
          ...casePublic,
          courtTranscript: reusableCourtQuestionUtt
            ? casePublic.courtTranscript.slice(0, -1)
            : casePublic.courtTranscript,
          interviews: reusableInterviewQuestionUtt
            ? casePublic.interviews.map((iv) =>
                iv.interviewId === interviewId
                  ? { ...iv, utterances: iv.utterances.slice(0, -1) }
                  : iv
              )
            : casePublic.interviews,
        }
      : casePublic;

  const historyBeforeTurn = buildChronologicalCharacterConversationHistory(
    caseForHistory,
    characterId
  );

  const shownExhibits = collectAllShownExhibitsForCharacter(
    casePublic,
    characterId,
    knowledge
  );
  const priorOwnUtterances = [
    ...caseForHistory.interviews
      .filter((i) => i.characterId === characterId)
      .flatMap((i) => i.utterances),
    ...caseForHistory.courtTranscript.filter(
      (u) =>
        u.speakerId === characterId ||
        u.speakerRole === 'PLAYER_COUNSEL' ||
        u.speakerRole === 'OPPOSING_COUNSEL'
    ),
  ];

  const { liveFrontendInstructions } = buildSinglePersonaInstructions({
    casePublic,
    profile,
    knowledge,
    contextMode: isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
    examinationType: casePublic.activeExaminationMode,
    questioningSide: casePublic.playerRole,
    shownExhibits,
    ownPriorRecordedUtterances: priorOwnUtterances,
    outputModality: 'TEXT_INTERVIEW',
  });

  // Verify daily spend limit & locked case provider availability BEFORE appending player question to transcript
  await assertWithinDailySpendLimit();
  const caseProvider = resolveCaseThinkingProvider(casePublic);
  const requiredKey =
    caseProvider === 'GPT'
      ? getDedicatedGameProviderKey('OPENAI_API_KEY')
      : getDedicatedGameProviderKey('ANTHROPIC_API_KEY');
  if (!requiredKey) {
    throw new CaseProviderUnavailableError(
      caseProvider,
      `This case is permanently locked to ${caseProvider} thinking, whose API credentials are currently unavailable. Automatic cross-provider switching is disabled.`
    );
  }

  // Check if Opposing Counsel objects BEFORE witness answers in open court!
  let objectionRuling:
    | {
        raisedBy: string;
        ground: string;
        argument: string;
        ruling: 'SUSTAINED' | 'OVERRULED';
        explanation: string;
      }
    | undefined;

  let persistedCourtQuestionAlready = Boolean(reusableCourtQuestionUtt);

  if (isTrialExam && !persistedCourtQuestionAlready) {
    const oppBrief = await truthVault.getOpposingBrief(caseId);
    const maybeObj = oppBrief
      ? evaluateBoundedOpponentObjection({
          casePublic,
          brief: oppBrief,
          playerQuestionText: questionText,
        })
      : null;

    if (maybeObj && oppBrief) {
      const qRes = await courtEngine.appendCourtUtterance({
        caseId,
        speakerId: playerId,
        speakerName: `${casePublic.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
        speakerRole: 'PLAYER_COUNSEL',
        text: questionText,
        referencedEvidenceIds: referencedIds,
        isAdvocacyOnly: false,
      });
      casePublic = qRes.caseState;
      persistedCourtQuestionAlready = true;

      const ruling = await adjudicateCourtroomObjection({
        casePublic,
        raisedBy: 'OPPOSING_COUNSEL',
        ground: maybeObj.ground,
        argument: maybeObj.argument,
        targetUtteranceText: questionText,
        examinationMode: casePublic.activeExaminationMode,
      });
      casePublic = await courtEngine.ruleOnObjection({
        caseId,
        raisedBy: 'OPPOSING_COUNSEL',
        ground: maybeObj.ground,
        argument: maybeObj.argument,
        targetUtteranceId: ruling.ruling === 'SUSTAINED' ? qRes.utterance.utteranceId : undefined,
        ruling: ruling.ruling,
        rulingExplanation: ruling.explanation,
      });
      objectionRuling = {
        raisedBy: oppBrief.fullName,
        ground: maybeObj.ground,
        argument: maybeObj.argument,
        ruling: ruling.ruling,
        explanation: ruling.explanation,
      };
      if (ruling.ruling === 'SUSTAINED') {
        return {
          replyText: '[Witness directed by the Bench not to answer the struck question.]',
          caseState: casePublic,
          objectionRuling,
        };
      }
    }
  }

  const formattedUserPrompt =
    referencedIds.length > 0
      ? `[Counsel places Exhibit ${referencedIds[0]} ("${newlyPresentedExhibitTitle}") before you] ${questionText}`
      : questionText;

  // B3: NEVER initialize or fall back to a canned observation from verifiedPersonalObservations!
  const rawWitnessReply =
    caseProvider === 'GPT'
      ? await generateCompleteGptCharacterTextReply({
          caseId,
          characterId,
          systemPrompt: liveFrontendInstructions,
          history: historyBeforeTurn,
          currentUserQuestion: formattedUserPrompt,
          maxTokens: 1250,
        })
      : await generateCompleteCharacterTextReply({
          caseId,
          systemPrompt: liveFrontendInstructions,
          history: historyBeforeTurn,
          currentUserQuestion: formattedUserPrompt,
          maxTokens: 1250,
        });

  const replyText = stripStageDirectionsForSpeech(rawWitnessReply || '').trim();
  if (!replyText) {
    throw new CaseProviderUnavailableError(
      caseProvider,
      'Witness reply was empty after stage-direction cleanup.'
    );
  }

  // B6: Persist player question + witness answer together AFTER witness generation succeeds (reusing any prior unanswered question)
  if (isTrialExam) {
    if (!persistedCourtQuestionAlready) {
      const qRes = await courtEngine.appendCourtUtterance({
        caseId,
        speakerId: playerId,
        speakerName: `${casePublic.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
        speakerRole: 'PLAYER_COUNSEL',
        text: questionText,
        referencedEvidenceIds: referencedIds,
        isAdvocacyOnly: false,
      });
      casePublic = qRes.caseState;
    }
    const aRes = await courtEngine.appendCourtUtterance({
      caseId,
      speakerId: characterId,
      speakerName: profile.fullName,
      speakerRole: profile.courtRole,
      text: replyText,
      referencedEvidenceIds: referencedIds,
      isAdvocacyOnly: false,
    });
    casePublic = aRes.caseState;
  } else if (interviewId) {
    if (!reusableInterviewQuestionUtt) {
      const qRes = await courtEngine.appendInterviewUtterance({
        caseId,
        interviewId,
        speakerId: playerId,
        speakerName: `${casePublic.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`,
        speakerRole: 'PLAYER_COUNSEL',
        text: questionText,
        referencedEvidenceIds: referencedIds,
      });
      casePublic = qRes.caseState;
    }
    const aRes = await courtEngine.appendInterviewUtterance({
      caseId,
      interviewId,
      speakerId: characterId,
      speakerName: profile.fullName,
      speakerRole: profile.courtRole,
      text: replyText,
      referencedEvidenceIds: referencedIds,
    });
    casePublic = aRes.caseState;
  }

  await updateCharacterStateFromTurn({
    truthVault,
    caseId,
    characterId,
    playerText: questionText,
    witnessText: replyText,
    confrontedEvidenceId: referencedIds[0],
  });

  // Unused import guard for stripStageDirectionsForSpeech if needed by future callers
  void stripStageDirectionsForSpeech;

  return { replyText, caseState: casePublic, objectionRuling };
}

