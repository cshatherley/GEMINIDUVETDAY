/**
 * THE RECORD STANDS — Public & Client-Safe Shared Types
 *
 * SECURITY INVARIANT:
 * CanonicalTruthPrivate, PersonaScopedKnowledge (secret memory fields),
 * and internal Umpire truth hashes/labels MUST NEVER be defined or exported here.
 * This module defines strictly what is safe across public/player/court boundaries.
 */

import type {
  AdvocateRole,
  ExhibitStatus,
  ObjectionGround,
  ProceduralStage,
} from './rules.js';

export type EvidenceCategory =
  | 'INCIDENT_REPORTS'
  | 'WITNESS_STATEMENTS'
  | 'INTERVIEW_TRANSCRIPTS'
  | 'CORRESPONDENCE'
  | 'VISUAL_EXHIBITS'
  | 'FORENSIC_AND_TECHNICAL'
  | 'LOGS_AND_RECORDS'
  | 'AUDIO_EXHIBITS';

export type CharacterCourtRole =
  | 'CLIENT_ACCUSED'
  | 'PROSECUTION_WITNESS'
  | 'DEFENCE_WITNESS'
  | 'NEUTRAL_EXPERT_OR_WITNESS'
  | 'OPPOSING_COUNSEL'
  | 'PRESIDING_JUDGE'
  | 'REFEREE_CLERK';

export type VoiceReasoningEngine = 'FISH_CLAUDE' | 'OPENAI_LIVE';
export type ThinkingProvider = 'CLAUDE' | 'GPT';

export type CaseDifficulty = 'APPRENTICE' | 'BARRISTER' | 'KC';

/**
 * Central config for Clerk Enquiry request allowances (documents + extra witnesses combined).
 */
export const DIFFICULTY_REQUEST_ALLOWANCES: Record<CaseDifficulty, number> = {
  APPRENTICE: 12,
  BARRISTER: 8,
  KC: 5,
};

export type CrimeCategorySelection =
  | 'SURPRISE_ME'
  | 'MURDER'
  | 'POISONING'
  | 'ARSON'
  | 'ROBBERY'
  | 'ART_THEFT_AND_FORGERY'
  | 'BLACKMAIL'
  | 'KIDNAPPING'
  | 'SABOTAGE'
  | 'SMUGGLING'
  | 'FRAUD'
  | 'MARITIME_OR_COUNTRY_HOUSE_DEATH'
  | 'ECCENTRIC_ASSIZE_DISPUTE';

export interface InvestigativeLeadPublic {
  leadId: string;
  label: string;
  kind: 'DOCUMENT' | 'WITNESS' | 'RECORD' | 'PLACE_OR_OBJECT';
  sourceType: 'DOSSIER' | 'INTERVIEW' | 'COURT';
  sourceId: string;
  sourceTitle: string;
  exactQuote: string;
  discoveredAt: string;
  status: 'OPEN' | 'PENDING' | 'FULFILLED' | 'UNAVAILABLE';
  fulfilledEvidenceId?: string;
  fulfilledCharacterId?: string;
  refusalReason?: string;
}

export interface ClerkRequestRecordPublic {
  requestId: string;
  leadId?: string;
  requestedLabel: string;
  playerReason: string;
  isSomethingElse: boolean;
  requestedAt: string;
  resolvedAt?: string;
  status: 'PENDING' | 'FULFILLED' | 'UNAVAILABLE' | 'FAILED_REFUNDED';
  outcomeMessage?: string;
  grantedEvidenceId?: string;
  grantedCharacterId?: string;
}

export interface TalkingAvatarPublicConfig {
  avatarId: string; // Verified ID from ava1..ava29
  displayName: string;
  lookDescription: string;
  posterUrl: string; // Official still or generated portrait URL
  fallbackPortraitUrl: string; // Case-specific generated 2D portrait asset
  voiceId: string; // GPT-Live-1.1 BuiltInVoice
  fishVoiceReferenceId?: string; // Verified Fish Live 3 preset reference_id
  fishVoiceName?: string; // Verified Fish Live 3 preset display name
  framingStyle: 'WITNESS_BOX' | 'COUNSEL_BENCH' | 'CHAMBERS_INTERVIEW' | 'JUDICIAL_BENCH';
}

export interface CharacterPublicProfile {
  characterId: string;
  fullName: string;
  titleOrOccupation: string;
  ageRange: string;
  courtRole: CharacterCourtRole;
  calledBy: 'PROSECUTION' | 'DEFENCE' | 'COURT' | 'NONE';
  publicBio: string;
  demeanorSummary: string;
  canInterviewPreTrial: boolean;
  preTrialAccessReason: string;
  canCallAtTrial: boolean;
  unlockedViaClerkEnquiry?: boolean;
  privateToSide?: AdvocateRole;
  avatarConfig: TalkingAvatarPublicConfig;
}

export interface DocumentPagePublic {
  pageNumber: number;
  heading?: string;
  body: string;
}

export interface EvidenceItemPublic {
  evidenceId: string; // e.g., "DOC-101", "EX-204"
  title: string;
  category: EvidenceCategory;
  sourceAttribution: string;
  documentDate: string; // Fictional in-world date/time
  receivedStage: 'INITIAL_DISCLOSURE' | 'PRE_TRIAL_INTERVIEW' | 'TRIAL_RECORD' | 'CLERK_ENQUIRY';
  provenanceSummary: string;
  authenticityRequirement: 'AGREED_DISCLOSURE' | 'REQUIRES_WITNESS_AUTH';
  authenticatingCharacterIds: string[];
  summary: string;
  pages: DocumentPagePublic[];
  imageUrl?: string; // Opaque hashed filename e.g. /assets/generated/asset_9f3a1c2e4b10.png
  imageAlt?: string;
  imageCaption?: string;
  audioUrl?: string; // Opaque hashed filename e.g. /assets/generated/audio_7b2d9a1c3f8e.mp3
  audioDurationSec?: number;
  exhibitStatus: ExhibitStatus;
  admittedAtTurn?: number;
  exclusionReason?: string;
  privateToSide?: AdvocateRole; // Strictly isolated from Opposing Counsel until used/admitted in court (B23)
}

export interface PlayerAnnotation {
  annotationId: string;
  evidenceId: string;
  quoteText?: string;
  noteText: string;
  argumentTag?: string;
  pinnedToBoard: boolean;
  createdAt: string;
}

export interface TimelineHypothesisEntry {
  entryId: string;
  inWorldTime: string;
  description: string;
  linkedEvidenceIds: string[];
  disputed: boolean;
}

export interface ArgumentGroup {
  groupId: string;
  title: string;
  thesis: string;
  linkedEvidenceIds: string[];
  counterpointNote: string;
}

export type WitnessQuestionScope = 'INTERVIEW' | 'COURT';

export interface WitnessPrepQuestion {
  questionId: string;
  characterId: string;
  questionScope?: WitnessQuestionScope; // Defaults to 'INTERVIEW' for existing pre-trial questions
  questionText: string;
  linkedEvidenceId?: string;
  asked: boolean;
  askedAt?: string;
  createdAt: string;
}

export interface LiveWitnessNoteEntry {
  noteId: string;
  characterId: string;
  characterName: string;
  stageLabel: string;
  text: string;
  linkedEvidenceId?: string;
  flaggedAsContradiction?: boolean;
  createdAt: string;
}

export interface PlayerNotebook {
  caseTheorySummary: string;
  closingPrepNotes: string;
  readEvidenceIds: string[];
  bookmarkedEvidenceIds: string[];
  annotations: PlayerAnnotation[];
  timelineEntries: TimelineHypothesisEntry[];
  argumentGroups: ArgumentGroup[];
  witnessQuestions?: WitnessPrepQuestion[];
  liveWitnessNotes?: LiveWitnessNoteEntry[];
  witnessFreeformScratchpad?: Record<string, string>;
}

export interface SpeechMishearingSuggestion {
  suggestionId: string;
  heardText: string;
  suggestedText: string;
  reason: string;
  matchIndex: number;
  contextBefore?: string;
  contextAfter?: string;
}

export interface SpeechChunkGapWarning {
  chunkIndex: number;
  totalChunks: number;
  approxStartSec: number;
  approxEndSec: number;
  reason: 'EMPTY_AFTER_RETRY' | 'PROVIDER_ERROR';
  message: string;
}

export interface TranscriptUtterance {
  utteranceId: string;
  sequenceNumber: number;
  timestamp: string;
  stage: ProceduralStage;
  speakerId: string;
  speakerName: string;
  speakerRole: CharacterCourtRole | 'PLAYER_COUNSEL';
  text: string;
  rawSubmittedText?: string; // Exact raw string submitted by player before asterisk unwrapping
  originalSttText?: string; // Preserved original raw ASR transcript
  sttCorrected?: boolean;
  spokenAudioUrl?: string; // Durable saved clip URL for zero-cost replay (#19 & #43)
  referencedEvidenceIds: string[];
  struckFromRecord: boolean;
  strikeReason?: string;
  isAdvocacyOnly: boolean; // True for openings, closings, procedural arguments
  isPointOfOrder?: boolean; // True for Point of Order submissions & rulings (never treated as Opening/Closing speeches)
}

export interface InterviewRecordPublic {
  interviewId: string;
  characterId: string;
  characterName: string;
  startedAt: string;
  endedAt?: string;
  generatedEvidenceId?: string; // Saved transcript exhibit in dossier
  utterances: TranscriptUtterance[];
}

export interface CourtEventPublic {
  eventId: string;
  sequenceNumber: number;
  timestamp: string;
  stage: ProceduralStage;
  eventType:
    | 'STAGE_CHANGED'
    | 'WITNESS_CALLED'
    | 'WITNESS_RELEASED'
    | 'QUESTION_OR_TESTIMONY'
    | 'EXHIBIT_MARKED'
    | 'EXHIBIT_TENDERED'
    | 'EXHIBIT_ADMITTED'
    | 'EXHIBIT_EXCLUDED'
    | 'OBJECTION_RAISED'
    | 'OBJECTION_RULED'
    | 'POINT_OF_ORDER_RAISED'
    | 'POINT_OF_ORDER_RULED'
    | 'OPENING_DELIVERED'
    | 'CLOSING_DELIVERED'
    | 'VERDICT_COMMITTED';
  actorName: string;
  summary: string;
  relatedEvidenceId?: string;
  relatedCharacterId?: string;
  rulingOutcome?: 'SUSTAINED' | 'OVERRULED' | 'ADMITTED' | 'EXCLUDED';
}

export interface HintConsultationMessage {
  sender: 'PLAYER' | 'REFEREE';
  text: string;
  timestamp: string;
  referencedEvidenceIds: string[];
}

export interface ConsultationTopicRecord {
  consultationId: string;
  topicSummary: string;
  startedAt: string;
  closed: boolean;
  messages: HintConsultationMessage[];
}

export interface HintLedgerPublic {
  isGuidedTutorialCase: boolean; // Case 1 = fully guided apprenticeship; Case 2+ = max 3
  tutorialOptedOut: boolean;
  maxConsultations: number; // 3 on Case 2+; 0 deducted in guided mode
  remainingConsultations: number;
  activeConsultationId: string | null;
  consultations: ConsultationTopicRecord[];
  completedTutorialCheckpoints: string[];
  latestProceduralTip?: string;
}

export interface VerdictCitation {
  itemType: 'EXHIBIT' | 'TESTIMONY';
  itemId: string; // Must exist in admitted CourtRecordProjection
  significance: string;
}

export interface VerdictLockedPublic {
  verdictId: string;
  caseId: string;
  verdict: 'GUILTY' | 'NOT_GUILTY';
  playerSucceeded: boolean;
  presidingJudgeName: string;
  burdenAndStandardApplied: string;
  headlineSummary: string;
  acceptedFacts: string[];
  unresolvedOrRejectedPoints: string[];
  evidentiaryWeightAnalysis: VerdictCitation[];
  reasonsForOutcome: string[];
  fullWrittenJudgment: string;
  spokenAudioUrl?: string;
  inputRecordHash: string;
  provider?: 'anthropic' | 'openai';
  model?: string;
  committedAt: string;
  immutableLock: true;
}

export interface LegalPerformanceDimensionScore {
  dimensionId:
    | 'DOSSIER_INVESTIGATION'
    | 'EVIDENTIARY_RECORD_CRAFT'
    | 'WITNESS_INTERROGATION'
    | 'COURTROOM_PROCEDURE'
    | 'CLOSING_ADVOCACY';
  label: string;
  earnedPoints: number;
  maxPoints: number;
  formulaExplanation: string;
  assessmentSummary: string;
}

export interface LegalPerformanceScorecard {
  overallScore: number; // 0..100, strictly independent of trial win/loss
  maxScore: 100;
  honorificGrade:
    | 'KING’S COUNSEL DISTINCTION'
    | 'SENIOR JUNIOR COMMENDATION'
    | 'COMPETENT ASSIZE ADVOCACY'
    | 'DEVELOPING BRIEFCRAFT'
    | 'FLAWED RECORD CRAFT';
  scoringMethodologySummary: string;
  verdictIndependenceExplanation: string;
  dimensions: LegalPerformanceDimensionScore[];
  whatPlayerDidWell: string[];
  wherePlayerMadeMistakes: string[];
  missedEvidence: Array<{
    evidenceId: string;
    title: string;
    trueRole: string;
    statusAtClose: 'UNREAD' | 'READ_NOT_ADMITTED' | 'EXCLUDED_ON_FOUNDATION';
    whyItMattered: string;
  }>;
  missedContradictions: Array<{
    contradictionTitle: string;
    anchorsInvolved: string[];
    explanation: string;
  }>;
  missedQuestioningOpportunities: Array<{
    characterId: string;
    characterName: string;
    courtRole: string;
    opportunityDescription: string;
  }>;
}

export interface VerdictJustificationBreakdownPublic {
  verdict: 'GUILTY' | 'NOT_GUILTY';
  playerSucceeded: boolean;
  presidingJudgeName: string;
  burdenAndStandardApplied: string;
  headlineSummary: string;
  acceptedFacts: string[];
  unresolvedOrRejectedPoints: string[];
  reasonsForOutcome: string[];
  admittedEvidenceInfluence: Array<{
    itemType: 'EXHIBIT' | 'TESTIMONY';
    itemId: string;
    displayTitle: string;
    judgeWeightExplanation: string;
    underlyingTruthContext: string;
  }>;
}

export type UnusedEvidenceAuditGroup =
  | 'HELD_BACK_ON_PURPOSE'
  | 'NOT_NEEDED'
  | 'MISSED'
  | 'NEVER_UNCOVERED';

export interface UnusedEvidenceClassificationEntry {
  itemId: string;
  title: string;
  group: UnusedEvidenceAuditGroup;
  reason: string;
  clueLocation?: string;
  penalized: boolean;
  needsPlayerClarification?: boolean;
}

export interface HiddenEvidenceDebriefPublic {
  whatReallyHappenedSummary: string;
  whatWasProvedInCourtSummary: string;
  materialItems: Array<{
    itemId: string;
    label: string;
    targetKind: 'DOCUMENT' | 'WITNESS';
    uncoveredByPlayer: boolean;
    clueLocations: string[];
  }>;
  incidentalItemsRequested: Array<{
    itemId: string;
    label: string;
    playerReason: string;
  }>;
  unavailableItemsRequested: Array<{
    itemId: string;
    label: string;
    refusalReason: string;
    playerReason: string;
  }>;
  unfollowedImportantLeads: Array<{
    itemId: string;
    label: string;
    clueLocations: string[];
  }>;
  unusedEvidenceByGroup: UnusedEvidenceClassificationEntry[];
  ambiguousReadUnusedEvidence?: Array<{
    evidenceId: string;
    title: string;
    reasonPrompt: string;
  }>;
}

export interface PostVerdictRevealPublic {
  caseId: string;
  verdictId: string;
  truthHash: string;
  verdictVsTruthOutcome:
    | 'TRUTH_AND_WIN_ALIGNED'
    | 'WON_AGAINST_OBJECTIVE_TRUTH'
    | 'FOUND_TRUTH_BUT_LOST_PROOF'
    | 'LOST_ON_TRUTH_AND_RECORD';
  objectiveNarrativeSummary: string;
  actualAccusedGuilt: 'ACTUALLY_COMMITTED_ACT' | 'ACTUALLY_INNOCENT' | 'PARTIAL_OR_DIFFERENT_ACT';
  canonicalTimeline: Array<{
    eventId: string;
    time: string;
    whatActuallyHappened: string;
    wasProvenInCourt: boolean;
  }>;
  witnessTruthBreakdown: Array<{
    characterId: string;
    characterName: string;
    titleOrOccupation?: string;
    whatTheyHidOrMistook: string;
    wereTheyDeceptiveOrMistaken: 'TRUTHFUL' | 'MISTAKEN' | 'SELECTIVELY_EVASIVE' | 'DELIBERATELY_DECEPTIVE';
    howPlayerHandledThem: string;
    genuinelyKnew?: string[];
    incorrectlyBelievedOrMisremembered?: string[];
    blindSpotsDidNotKnow?: string[];
    deliberatelyConcealedOrLiedAbout?: Array<{
      topic: string;
      coverStory: string;
      motiveToConceal: string;
      disclosureCondition: string;
      willEverFullyConfess: boolean;
      wasConfrontedByPlayer: boolean;
    }>;
  }>;
  crucialEvidenceAudit: Array<{
    evidenceId: string;
    title: string;
    trueRoleInCase: 'KEY_PROOF' | 'EXCULPATORY_ANCHOR' | 'RED_HERRING' | 'CORROBORATING_DETAIL';
    wasExaminedByPlayer: boolean;
    wasAdmittedInCourt: boolean;
    impactNote: string;
    auditGroup?: UnusedEvidenceAuditGroup;
  }>;
  whereCourtDifferedFromTruth: string[];
  advocacyReviewNotes: string[];
  performanceScorecard?: LegalPerformanceScorecard;
  verdictJustificationBreakdown?: VerdictJustificationBreakdownPublic;
  hiddenEvidenceDebrief?: HiddenEvidenceDebriefPublic;
}

export type TrialSubPhase =
  | 'NOT_IN_EXAMINATION'
  | 'OPPONENT_OPENING_DUE'
  | 'AWAITING_WITNESS_CALL'
  | 'DIRECT_EXAMINATION'
  | 'CROSS_EXAMINATION'
  | 'RE_EXAMINATION'
  | 'AWAITING_CASE_HANDOVER';

export interface TrialProceedingsState {
  crownOpeningPresented: boolean;
  defenceOpeningPresented: boolean;
  prosecutionWitnessIdsCalled: string[];
  defenceWitnessIdsCalled: string[];
  prosecutionCaseRested: boolean;
  defenceCaseRested: boolean;
  witnessCallingParty: AdvocateRole | null;
  directQuestionsAskedForActiveWitness: number;
  crossQuestionsAskedForActiveWitness: number;
  reExamQuestionsAskedForActiveWitness: number;
  rawDirectAttemptsForActiveWitness?: number;
  rawCrossAttemptsForActiveWitness?: number;
  rawReExamAttemptsForActiveWitness?: number;
  currentPhaseStartSeq?: number;
  lastHandoverAnnouncementText?: string;
  lastHandoverSpeakerName?: string;
  lastHandoverAudioUrl?: string;
  witnessSeenEvidenceIdsByChar?: Record<string, string[]>;
  shownInCourtEvidenceIds: string[];
  latestStepAudioUrl?: string;
  latestStepAudioLabel?: string;
  latestStepUtteranceIds?: string[];
  opponentCrownClosingDeliveredFirst?: boolean;
}

export interface EffectiveTrialTurnStatus {
  state: TrialProceedingsState;
  caseInChiefSide: AdvocateRole | null;
  subPhase: TrialSubPhase;
  turnOwner: 'PLAYER' | 'OPPOSING_COUNSEL' | 'JUDGE' | 'NONE';
  examinationLabel: string;
  allowedPlayerActionsSummary: string;
}

export interface CasePublic {
  caseId: string;
  caseReferenceCode?: string; // Deterministic human-readable Docket Ref e.g. ALB-7K4M-9P2X
  thinkingProvider?: ThinkingProvider; // Immutable per-case provider lock ('CLAUDE' | 'GPT'); legacy cases default to 'CLAUDE'
  caseNumberForPlayer: number;
  isGuidedTutorial: boolean;
  isReplayMode: boolean;
  replaySourceLabel?: string;
  fictionalDisclaimer: string;
  jurisdictionName: string;
  courtDivision: string;
  caseTitle: string; // e.g. "R v. Ashworth"
  indictmentCharge: string;
  statutoryElementsToProve: string[];
  incidentDate: string;
  locationSummary: string;
  playerRole: AdvocateRole;
  opposingRole: AdvocateRole;
  burdenOfProofSummary: string;
  roleObjectives: string[];
  clientBriefing: string;
  difficultyLabel: 'APPRENTICESHIP' | 'ASSIZE_STANDARD' | 'SILK_COMPLEX';
  difficulty?: CaseDifficulty;
  crimeCategory?: CrimeCategorySelection;
  requestAllowanceTotal?: number;
  requestsUsed?: number;
  investigativeLeads?: InvestigativeLeadPublic[];
  clerkRequests?: ClerkRequestRecordPublic[];
  tacticalWithholdingClarifications?: Record<string, 'HELD_BACK_ON_PURPOSE' | 'MISSED'>;
  truthHashCommitment: string; // Public cryptographic commitment proving truth was frozen pre-game!
  currentStage: ProceduralStage;
  activeWitnessId: string | null;
  activeExaminationMode: 'DIRECT' | 'CROSS' | 'RE_EXAMINATION' | null;
  activeTurnOwner: 'PLAYER' | 'OPPOSING_COUNSEL' | 'JUDGE' | 'NONE';
  pendingObjection: {
    objectionId: string;
    raisedBy: 'PLAYER' | 'OPPOSING_COUNSEL';
    ground: ObjectionGround;
    argument: string;
    targetUtteranceId?: string;
    targetEvidenceId?: string;
  } | null;
  openingDeliveredByPlayer: boolean;
  openingDeliveredByOpponent: boolean;
  opponentOpeningAudioUrl?: string;
  closingDeliveredByPlayer: boolean;
  closingDeliveredByOpponent: boolean;
  playerClosingTranscript?: string;
  rawPlayerClosingSubmitted?: string;
  opponentClosingTranscript?: string;
  opponentClosingAudioUrl?: string;
  trialState?: TrialProceedingsState;
  cast: CharacterPublicProfile[];
  dossier: EvidenceItemPublic[];
  interviews: InterviewRecordPublic[];
  courtTranscript: TranscriptUtterance[];
  courtEvents: CourtEventPublic[];
  notebook: PlayerNotebook;
  hints: HintLedgerPublic;
  verdict: VerdictLockedPublic | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Pure backward-compatible derivation of the authoritative courtroom trial state.
 * Works identically on pre-existing saved cases (like paused R v. Marchbank) without
 * requiring any upfront mutation of saved case JSON.
 */
export function deriveEffectiveTrialState(c: CasePublic): EffectiveTrialTurnStatus {
  const existing = c.trialState;
  const hasAnySwornTurns = c.courtTranscript.some((u) => !u.isAdvocacyOnly);

  // Reconcile historical witness calls from courtEvents if trialState wasn't persisted yet
  const prosSet = new Set<string>(existing?.prosecutionWitnessIdsCalled || []);
  const defSet = new Set<string>(existing?.defenceWitnessIdsCalled || []);
  for (const ev of c.courtEvents) {
    if (ev.eventType === 'WITNESS_CALLED' && ev.relatedCharacterId) {
      if (ev.stage === 'TRIAL_PROSECUTION_CASE') prosSet.add(ev.relatedCharacterId);
      else if (ev.stage === 'TRIAL_DEFENCE_CASE') defSet.add(ev.relatedCharacterId);
    }
  }

  // Reconcile exhibits referenced in open court & per-witness seen exhibits (#11)
  const shownSet = new Set<string>(existing?.shownInCourtEvidenceIds || []);
  const witnessSeenMap: Record<string, Set<string>> = {};
  for (const [cid, list] of Object.entries(existing?.witnessSeenEvidenceIdsByChar || {})) {
    witnessSeenMap[cid] = new Set(list);
  }
  // Include exhibits put to witnesses during pre-trial interviews
  for (const iv of c.interviews) {
    for (const u of iv.utterances) {
      for (const eid of u.referencedEvidenceIds || []) {
        if (!witnessSeenMap[iv.characterId]) witnessSeenMap[iv.characterId] = new Set();
        witnessSeenMap[iv.characterId]!.add(eid);
      }
    }
  }
  // Include exhibits put directly to a witness on non-advocacy courtroom turns
  for (const u of c.courtTranscript) {
    if (!u.struckFromRecord) {
      for (const eid of u.referencedEvidenceIds || []) shownSet.add(eid);
      if (!u.isAdvocacyOnly && u.speakerRole !== 'PLAYER_COUNSEL' && u.speakerRole !== 'OPPOSING_COUNSEL') {
        for (const eid of u.referencedEvidenceIds || []) {
          if (!witnessSeenMap[u.speakerId]) witnessSeenMap[u.speakerId] = new Set();
          witnessSeenMap[u.speakerId]!.add(eid);
        }
      }
    }
  }
  const normalizedWitnessSeen: Record<string, string[]> = {};
  for (const [cid, set] of Object.entries(witnessSeenMap)) {
    normalizedWitnessSeen[cid] = Array.from(set);
  }

  // On a pre-Stage-1 paused Defence case at TRIAL_PROSECUTION_CASE with 0 sworn turns (like R v. Marchbank),
  // Crown's Opening Address has not yet been presented aloud on the courtroom stage — present it first!
  const defaultCrownOpeningPresented =
    c.playerRole === 'PROSECUTION'
      ? c.openingDeliveredByPlayer
      : hasAnySwornTurns ||
        c.activeWitnessId !== null ||
        (c.currentStage !== 'TRIAL_OPENING' && c.currentStage !== 'TRIAL_PROSECUTION_CASE');

  const crownOpeningPresented =
    existing?.crownOpeningPresented !== undefined
      ? existing.crownOpeningPresented
      : defaultCrownOpeningPresented;

  const defenceOpeningPresented =
    existing?.defenceOpeningPresented !== undefined
      ? existing.defenceOpeningPresented
      : c.playerRole === 'DEFENCE'
        ? c.openingDeliveredByPlayer
        : c.openingDeliveredByOpponent;

  const defaultCallingParty: AdvocateRole | null = c.activeWitnessId
    ? existing?.witnessCallingParty ||
      (c.currentStage === 'TRIAL_PROSECUTION_CASE'
        ? 'PROSECUTION'
        : c.currentStage === 'TRIAL_DEFENCE_CASE'
          ? 'DEFENCE'
          : null)
    : null;

  const state: TrialProceedingsState = {
    crownOpeningPresented,
    defenceOpeningPresented,
    prosecutionWitnessIdsCalled: Array.from(prosSet),
    defenceWitnessIdsCalled: Array.from(defSet),
    prosecutionCaseRested:
      existing?.prosecutionCaseRested ??
      (c.currentStage !== 'BRIEFING' &&
        c.currentStage !== 'PREPARATION' &&
        c.currentStage !== 'TRIAL_OPENING' &&
        c.currentStage !== 'TRIAL_PROSECUTION_CASE'),
    defenceCaseRested:
      existing?.defenceCaseRested ??
      (c.currentStage === 'TRIAL_CLOSING' ||
        c.currentStage === 'VERDICT_DELIBERATION' ||
        c.currentStage === 'VERDICT_LOCKED' ||
        c.currentStage === 'POST_TRIAL_REVEAL'),
    witnessCallingParty: defaultCallingParty,
    directQuestionsAskedForActiveWitness: existing?.directQuestionsAskedForActiveWitness ?? 0,
    crossQuestionsAskedForActiveWitness: existing?.crossQuestionsAskedForActiveWitness ?? 0,
    reExamQuestionsAskedForActiveWitness: existing?.reExamQuestionsAskedForActiveWitness ?? 0,
    rawDirectAttemptsForActiveWitness:
      existing?.rawDirectAttemptsForActiveWitness ??
      existing?.directQuestionsAskedForActiveWitness ??
      0,
    rawCrossAttemptsForActiveWitness:
      existing?.rawCrossAttemptsForActiveWitness ??
      existing?.crossQuestionsAskedForActiveWitness ??
      0,
    rawReExamAttemptsForActiveWitness:
      existing?.rawReExamAttemptsForActiveWitness ??
      existing?.reExamQuestionsAskedForActiveWitness ??
      0,
    currentPhaseStartSeq: existing?.currentPhaseStartSeq ?? 0,
    lastHandoverAnnouncementText: existing?.lastHandoverAnnouncementText,
    lastHandoverSpeakerName: existing?.lastHandoverSpeakerName,
    lastHandoverAudioUrl: existing?.lastHandoverAudioUrl,
    witnessSeenEvidenceIdsByChar: normalizedWitnessSeen,
    shownInCourtEvidenceIds: Array.from(shownSet),
    latestStepAudioUrl: existing?.latestStepAudioUrl,
    latestStepAudioLabel: existing?.latestStepAudioLabel,
    latestStepUtteranceIds: existing?.latestStepUtteranceIds,
    opponentCrownClosingDeliveredFirst: existing?.opponentCrownClosingDeliveredFirst,
  };

  if (
    c.currentStage !== 'TRIAL_PROSECUTION_CASE' &&
    c.currentStage !== 'TRIAL_DEFENCE_CASE'
  ) {
    return {
      state,
      caseInChiefSide: null,
      subPhase: 'NOT_IN_EXAMINATION',
      turnOwner: c.activeTurnOwner,
      examinationLabel: c.currentStage.replace(/_/g, ' '),
      allowedPlayerActionsSummary:
        c.currentStage === 'PREPARATION' || c.currentStage === 'BRIEFING'
          ? 'Inspect dossier, prepare question sheets & interview eligible participants.'
          : c.currentStage === 'TRIAL_OPENING'
            ? 'Deliver Opening Address to frame your case theory.'
            : c.currentStage === 'TRIAL_CLOSING'
              ? 'Deliver Final Closing Argument based on the Admitted Record.'
              : 'Review judicial proceedings.',
    };
  }

  const caseInChiefSide: AdvocateRole =
    c.currentStage === 'TRIAL_PROSECUTION_CASE' ? 'PROSECUTION' : 'DEFENCE';

  if (
    c.currentStage === 'TRIAL_PROSECUTION_CASE' &&
    c.opposingRole === 'PROSECUTION' &&
    !state.crownOpeningPresented
  ) {
    return {
      state,
      caseInChiefSide,
      subPhase: 'OPPONENT_OPENING_DUE',
      turnOwner: 'OPPOSING_COUNSEL',
      examinationLabel: 'Crown Opening Address',
      allowedPlayerActionsSummary:
        'Read or listen to Crown Counsel’s Opening Address (or Skip Audio), then proceed to Crown’s first witness.',
    };
  }

  const sideHasRested =
    caseInChiefSide === 'PROSECUTION' ? state.prosecutionCaseRested : state.defenceCaseRested;
  if (sideHasRested && !c.activeWitnessId) {
    return {
      state,
      caseInChiefSide,
      subPhase: 'AWAITING_CASE_HANDOVER',
      turnOwner: 'PLAYER',
      examinationLabel:
        caseInChiefSide === 'PROSECUTION'
          ? 'Crown Case Rested — Handover to Defence Case'
          : 'Defence Case Rested — Handover to Closing Speeches',
      allowedPlayerActionsSummary:
        caseInChiefSide === 'PROSECUTION'
          ? 'Confirm advancing to the Defence Case.'
          : 'Confirm advancing to Final Closing Speeches.',
    };
  }

  if (!c.activeWitnessId) {
    const turnOwner = c.playerRole === caseInChiefSide ? 'PLAYER' : 'OPPOSING_COUNSEL';
    return {
      state,
      caseInChiefSide,
      subPhase: 'AWAITING_WITNESS_CALL',
      turnOwner,
      examinationLabel:
        caseInChiefSide === 'PROSECUTION'
          ? 'Crown Case — Calling Next Crown Witness'
          : 'Defence Case — Calling Next Defence Witness',
      allowedPlayerActionsSummary:
        turnOwner === 'PLAYER'
          ? `Select and call your next ${caseInChiefSide === 'PROSECUTION' ? 'Crown' : 'Defence'} witness, or confirm resting your case.`
          : `${caseInChiefSide === 'PROSECUTION' ? 'Crown' : 'Defence'} Counsel calls the next witness to the Witness Box.`,
    };
  }

  const callingParty: AdvocateRole = state.witnessCallingParty || caseInChiefSide;
  const otherParty: AdvocateRole = callingParty === 'PROSECUTION' ? 'DEFENCE' : 'PROSECUTION';
  const mode = c.activeExaminationMode || 'DIRECT';
  const activeExaminingSide: AdvocateRole =
    mode === 'CROSS' ? otherParty : callingParty;
  const turnOwner = activeExaminingSide === c.playerRole ? 'PLAYER' : 'OPPOSING_COUNSEL';
  const subPhase: TrialSubPhase =
    mode === 'DIRECT'
      ? 'DIRECT_EXAMINATION'
      : mode === 'CROSS'
        ? 'CROSS_EXAMINATION'
        : 'RE_EXAMINATION';
  const modeTitle =
    mode === 'DIRECT'
      ? 'Examination-in-Chief'
      : mode === 'CROSS'
        ? 'Cross-Examination'
        : 'Re-Examination';
  const sideTitle = activeExaminingSide === 'PROSECUTION' ? 'Crown' : 'Defence';

  return {
    state,
    caseInChiefSide,
    subPhase,
    turnOwner,
    examinationLabel: `${sideTitle} ${modeTitle}`,
    allowedPlayerActionsSummary:
      turnOwner === 'PLAYER'
        ? `Your turn (${modeTitle}): Question witness via Mic or Text, Show Exhibit to Witness, Tender Exhibit to Court, or confirm concluding ${modeTitle}.`
        : `${sideTitle} Counsel’s turn (${modeTitle}): Read at your pace, Play/Skip Audio, or Raise Objection at any time. Out-of-turn questioning is locked.`,
  };
}

/**
 * Authoritative Witness Eligibility Rules (Stage 1A):
 * - The Crown (`PROSECUTION`) can NEVER call the Accused (`CLIENT_ACCUSED`). Only the Defence can.
 * - During the Crown Case, the Crown calls uncalled `PROSECUTION` / neutral non-Defence witnesses.
 * - During the Defence Case, the Defence may call:
 *   1. The Accused (`CLIENT_ACCUSED`),
 *   2. Any `DEFENCE` witness, AND
 *   3. ANY witness the Crown did NOT call (Adrian Colebrook and Dr Priya Raman included!).
 */
export function getEligibleTrialWitnessesForSide(
  c: CasePublic,
  callingSide: AdvocateRole,
  opts?: { forAiOpponentAutoSelection?: boolean }
): CharacterPublicProfile[] {
  const eff = deriveEffectiveTrialState(c).state;
  const prosCalled = new Set(eff.prosecutionWitnessIdsCalled);
  const defCalled = new Set(eff.defenceWitnessIdsCalled);

  return c.cast.filter((m) => {
    if (!m.canCallAtTrial) return false;
    if (m.courtRole === 'OPPOSING_COUNSEL' || m.courtRole === 'PRESIDING_JUDGE' || m.courtRole === 'REFEREE_CLERK') {
      return false;
    }

    if (callingSide === 'PROSECUTION') {
      // HARD RULE: The Crown can NEVER call the accused!
      if (m.courtRole === 'CLIENT_ACCUSED') return false;
      if (prosCalled.has(m.characterId)) return false;
      // Crown calls Crown witnesses (and neutral experts assigned to Crown or Court)
      if (opts?.forAiOpponentAutoSelection) {
        return m.calledBy === 'PROSECUTION';
      }
      return m.calledBy === 'PROSECUTION' || m.calledBy === 'COURT' || m.courtRole === 'NEUTRAL_EXPERT_OR_WITNESS';
    }

    // DEFENCE side:
    if (defCalled.has(m.characterId)) return false;
    // Cannot re-call a witness already called & cross-examined in the Crown's case
    if (prosCalled.has(m.characterId)) return false;

    if (opts?.forAiOpponentAutoSelection) {
      // When AI plays Defence against a Prosecution player, AI calls its assigned Defence witnesses (including Accused if assigned to Defence)
      return m.calledBy === 'DEFENCE';
    }

    // Player Defence can call the Accused, Defence witnesses, AND any witness the Crown didn't call!
    return true;
  });
}

export type UmpireCompilationStage =
  | 'QUEUED'
  | 'ESTABLISHING_CASE'
  | 'COMPILING_EVIDENCE'
  | 'GENERATING_MEDIA'
  | 'CASTING_PERSONAS_AND_AVATARS'
  | 'CONFIGURING_COURT_AND_TUTOR'
  | 'VALIDATING_INTEGRITY'
  | 'READY'
  | 'FAILED'
  | 'CANCELLED';

export interface UmpireJobStatusPublic {
  jobId: string;
  playerId: string;
  thinkingProvider?: ThinkingProvider;
  caseNumberForPlayer: number;
  isGuidedTutorial: boolean;
  requestedRole?: AdvocateRole;
  stage: UmpireCompilationStage;
  progressPercent: number;
  statusHeadline: string; // Spoiler-free stage message
  umpireSpokenGreeting: string;
  umpireGreetingAudioUrl?: string;
  checkpointsCompleted: UmpireCompilationStage[];
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  elapsedMs: number;
  estimatedWindowMinutes: number;
  readyCaseId?: string;
  errorMessage?: string;
  canRetry: boolean;
  usageSummary: {
    llmCalls: number;
    imagesGenerated: number;
    audioClipsGenerated: number;
    estimatedCostUsd: number;
  };
}

export interface CaseHistoryEntryPublic {
  caseId: string;
  caseReferenceCode: string; // Human-readable recovery code e.g. ALB-7K4M-9P2X
  caseNumberForPlayer: number;
  caseTitle: string;
  indictmentCharge: string;
  playerRole: AdvocateRole;
  isGuidedTutorial: boolean;
  isReplayMode: boolean;
  currentStage: ProceduralStage;
  verdictOutcome?: 'GUILTY' | 'NOT_GUILTY';
  playerSucceeded?: boolean;
  verdictVsTruthOutcome?: PostVerdictRevealPublic['verdictVsTruthOutcome'];
  consultationsUsed: number;
  exhibitsAdmittedCount: number;
  readDocsCount: number;
  totalDocsCount: number;
  pinnedNotesCount: number;
  preparedQuestionsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlayerAccountSummaryPublic {
  playerId: string;
  accountMode: 'PRIMARY_CHAMBERS' | 'COUNSEL_HANDLE' | 'FIREBASE_AUTH' | 'DEVICE_SESSION';
  displayLabel: string; // e.g. "Primary Chambers Counsel" or "@ChrisKC"
  handle?: string;
  syncedAcrossDevices: boolean;
}
