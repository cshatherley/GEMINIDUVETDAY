/**
 * THE RECORD STANDS — Developer Debug Mode & Sealed-Ledger Testimony Audit Types
 *
 * SECURITY BOUNDARY:
 * Returned ONLY by `/api/dev/*` endpoints after cryptographic verification of
 * a dedicated Developer Session Token (`requireDeveloperSession`).
 * Never embedded in ordinary `CasePublic`, `PostVerdictRevealPublic`, or AI prompts.
 */

import type { AdvocateRole, ProceduralStage } from './rules.js';

export type TestimonyAuditClassification =
  | 'GROUNDED_TRUTHFUL'
  | 'INTENTIONAL_DECEPTION'
  | 'GENUINE_MISTAKEN_BELIEF'
  | 'EARNED_CONFRONTATION_SHIFT'
  | 'CHARACTER_DRIFT'
  | 'UNAUTHORIZED_INVENTION';

export interface TestimonyAuditFlagDetail {
  flagKind:
    | 'AUTHORIZED_GAMEPLAY_LIE'
    | 'AUTHORIZED_MISTAKEN_BELIEF'
    | 'CONFRONTATION_CONCESSION'
    | 'CONTRADICTS_PRIOR_STATEMENT'
    | 'UNSEEN_EXHIBIT_CITATION'
    | 'PHANTOM_EXHIBIT_INVENTION'
    | 'BLIND_SPOT_BREACH'
    | 'FORBIDDEN_TRUTH_OR_PEER_LEAK'
    | 'UNGROUNDED_SPECIFIC_FACT'
    | 'PREMATURE_UNMOTIVATED_CONFESSION'
    | 'META_OR_FORMAT_DRIFT';
  isBug: boolean; // False for gameplay lies/mistakes; True for hallucinations, leaks, or drift!
  summary: string;
  sealedDataReference: string;
}

export interface TestimonyAuditLogEntry {
  utteranceId: string;
  sequenceNumber: number;
  timestamp: string;
  sourceChannel: 'PRE_TRIAL_INTERVIEW' | 'COURT_EXAMINATION';
  stage: ProceduralStage;
  characterId: string;
  characterName: string;
  characterRole: string;
  counselQuestionText: string;
  witnessAnswerText: string;
  confrontedEvidenceIds: string[];
  classification: TestimonyAuditClassification;
  isHallucinationOrBug: boolean;
  hasSelfContradiction: boolean;
  contradictsUtteranceId?: string;
  flags: TestimonyAuditFlagDetail[];
  groundingSummary: string;
}

export interface DeveloperWitnessInspection {
  characterId: string;
  fullName: string;
  titleOrOccupation: string;
  courtRole: string;
  calledBy: string;
  voiceConfig: {
    openAiVoiceId: string;
    fishVoiceName?: string;
    fishVoiceReferenceId?: string;
    talkingAvatarId: string;
  };
  dynamicState: {
    trustInPlayer: number;
    stressLevel: number;
    defensiveness: number;
    confrontedWithEvidenceIds: string[];
    priorStatementsSummary: string[];
  };
  exactLiveSystemPrompt: string;
  exactBackendDelegationPrompt: string;
  factsWitnessKnows: {
    verifiedPersonalObservations: string[];
    hearsayOrThingsToldByOthers: string[];
    knownDossierExhibits: Array<{ evidenceId: string; title: string }>;
    confrontedExhibitsSoFar: Array<{ evidenceId: string; title: string }>;
  };
  falseBeliefsAndMistakes: {
    honestMistakesInRecollection: string[];
    subjectiveBeliefsAndAssumptions: string[];
  };
  authorizedLiesAndDisclosureConditions: Array<{
    topic: string;
    coverStory: string;
    motiveToConceal: string;
    disclosureCondition: string;
    willEverFullyConfess: boolean;
    conditionCurrentlySatisfied: boolean;
  }>;
  informationWitnessShouldNotKnow: {
    explicitBlindSpots: string[];
    unseenTimelineEventsOutsidePresence: Array<{
      eventId: string;
      timestamp: string;
      location: string;
      description: string;
    }>;
    otherCharactersPrivateSecrets: Array<{
      otherCharacterName: string;
      secretSummary: string;
    }>;
    unseenDossierExhibits: Array<{
      evidenceId: string;
      title: string;
      secretRole: string;
    }>;
  };
}

export interface UsageBucketBreakdown {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  audioDurationSec: number;
  mediaCount: number;
  costUsd: number;
}

export interface DetailedUsageTelemetry {
  baselineStartedAt: string | null;
  caseCostUsd: number;
  caseCallCount: number;
  globalSinceBaselineCostUsd: number;
  globalSinceBaselineCallCount: number;
  globalAllTimeCostUsd: number;
  byProvider: Record<string, UsageBucketBreakdown>;
  byAgent: Record<string, UsageBucketBreakdown>;
  byStage: Record<string, UsageBucketBreakdown>;
  recentEntries: Array<{
    timestamp: string;
    caseId?: string;
    jobId?: string;
    provider: string;
    agent: string;
    stage: string;
    operation: string;
    model: string;
    inputTokens?: number;
    cachedInputTokens?: number;
    cacheWriteInputTokens?: number;
    outputTokens?: number;
    durationSec?: number;
    mediaCount?: number;
    estimatedCostUsd: number;
    latencyMs: number;
  }>;
}

export interface AdminRuntimeSettingsPublic {
  defaultThinkingProvider: 'CLAUDE' | 'GPT';
  dailySpendLimitUsd: number;
  todaySpendUsd: number;
  remainingDailyBudgetUsd: number;
  updatedAt: string | null;
  modelsByProvider: {
    CLAUDE: { strongModel: string; fastWitnessModel: string; voiceLayer: string };
    GPT: { strongModel: string; fastWitnessModel: string; voiceLayer: string };
  };
}

export interface DeveloperCaseInspectionBundle {
  caseId: string;
  caseTitle: string;
  thinkingProvider?: 'CLAUDE' | 'GPT';
  playerRole: AdvocateRole;
  currentStage: ProceduralStage;
  truthIntegrityVerified: boolean;
  truthHash: string;
  sealedAt: string;
  groundTruth: {
    archetypeId: string;
    actualAccusedDidCommitChargedAct: string;
    actualCulpritCharacterId: string;
    actualCulpritDisplayName: string;
    objectiveSummaryOfWhatReallyHappened: string;
    hiddenMotiveExplanation: string;
    intendedProsecutionTheory: string;
    intendedDefenceTheory: string;
    whyReasonableDoubtOrConvictionCanGoEitherWay: string;
    canonicalTimeline: Array<{
      eventId: string;
      inWorldTimestamp: string;
      location: string;
      actorNames: string[];
      objectiveDescription: string;
      observableTracesLeft: string[];
      isDisputedAtTrial: boolean;
    }>;
    canonicalFacts: Array<{
      factId: string;
      statement: string;
      certaintyInWorld: string;
      supportingEvidenceIds: string[];
      misleadingApparentInference?: string;
    }>;
    evidenceTruthLinks: Array<{
      evidenceId: string;
      title: string;
      exhibitStatus: string;
      trueRole: string;
      linkedFactIds: string[];
      hiddenExplanation: string;
    }>;
  };
  witnesses: DeveloperWitnessInspection[];
  opposingCounselBrief: {
    fullName: string;
    role: AdvocateRole;
    advocacyStyle: string;
    caseTheoryFromDisclosedFile: string;
    priorityExhibitsToTender: string[];
    plannedCrossExaminationAngles: Array<{
      targetCharacterId: string;
      targetName: string;
      goal: string;
      keyExhibitToUse?: string;
    }>;
    exhibitsToChallengeIfOpponentTenders: Array<{
      evidenceId: string;
      objectionGround: string;
      argument: string;
    }>;
  } | null;
  blindJudgePreview: {
    inputRecordHash: string;
    admittedExhibitIdsSeenByJudge: string[];
    excludedExhibitCountHiddenFromJudge: number;
    swornTestimonyTurnsSeenByJudge: number;
    struckTurnsHiddenFromJudge: number;
    truthLeakCanaryCheckPassed: boolean;
  };
  savedJudgeDeliberationInput?: SavedJudgeDeliberationInputAudit | null;
  testimonyAudit: {
    summaryCounts: {
      totalWitnessTurns: number;
      groundedTruthful: number;
      intentionalDeception: number;
      mistakenBelief: number;
      earnedConfrontationShift: number;
      selfContradictions: number;
      characterDriftBugs: number;
      hallucinationInventionBugs: number;
    };
    entries: TestimonyAuditLogEntry[];
  };
  usageTelemetry: DetailedUsageTelemetry;
}

export interface SavedJudgeDeliberationInputAudit {
  caseId: string;
  capturedAt: string;
  provider?: 'anthropic' | 'openai';
  model: string;
  inputRecordHash: string;
  verificationPassed: boolean;
  verificationChecks: {
    finalCorrectedPlayerClosingIncluded: boolean;
    singleSpeechPerSidePerStage: boolean;
    allAdmittedExhibitsIncluded: boolean;
    allEligibleSwornTestimonyIncluded: boolean;
    zeroStruckTestimony: boolean;
    zeroPrivateNotesLeaked: boolean;
    zeroUntenderedInterviewsLeaked: boolean;
    zeroTruthVaultLeaked: boolean;
  };
  exactSystemPrompt: string;
  exactUserPayloadJson: string;
}



