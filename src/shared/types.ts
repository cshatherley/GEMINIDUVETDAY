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
  receivedStage: 'INITIAL_DISCLOSURE' | 'PRE_TRIAL_INTERVIEW' | 'TRIAL_RECORD';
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

export interface WitnessPrepQuestion {
  questionId: string;
  characterId: string;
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

export interface TranscriptUtterance {
  utteranceId: string;
  sequenceNumber: number;
  timestamp: string;
  stage: ProceduralStage;
  speakerId: string;
  speakerName: string;
  speakerRole: CharacterCourtRole | 'PLAYER_COUNSEL';
  text: string;
  originalSttText?: string; // Preserved if player fixed a material STT typo
  sttCorrected?: boolean;
  referencedEvidenceIds: string[];
  struckFromRecord: boolean;
  strikeReason?: string;
  isAdvocacyOnly: boolean; // True for openings, closings, procedural arguments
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
  provider: 'anthropic';
  model: string;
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
  }>;
  whereCourtDifferedFromTruth: string[];
  advocacyReviewNotes: string[];
  performanceScorecard?: LegalPerformanceScorecard;
  verdictJustificationBreakdown?: VerdictJustificationBreakdownPublic;
}

export interface CasePublic {
  caseId: string;
  caseReferenceCode?: string; // Deterministic human-readable Docket Ref e.g. ALB-7K4M-9P2X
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
  closingDeliveredByPlayer: boolean;
  closingDeliveredByOpponent: boolean;
  playerClosingTranscript?: string;
  opponentClosingTranscript?: string;
  opponentClosingAudioUrl?: string;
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
