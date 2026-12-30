/**
 * THE RECORD STANDS — On-Demand Umpire Case Compilation Engine (Section 3.0)
 *
 * Orchestrates durable, asynchronous, 6-stage fresh case construction:
 * 1. ESTABLISHING_CASE (Canonical Truth Ledger & Diversity Seed)
 * 2. COMPILING_EVIDENCE (9–11 Full-Text Documents, Distractors & Provenance)
 * 3. GENERATING_MEDIA (Case-Specific Visual Exhibits + Recorded Audio + Umpire Voice)
 * 4. CASTING_PERSONAS_AND_AVATARS (Scoped Witness Memories + Verified Talking Avatars)
 * 5. CONFIGURING_COURT_AND_TUTOR (Blind Opposing Brief + Public Case + Hint Ledger)
 * 6. VALIDATING_INTEGRITY (Pre-Publication Validator + Leak Audit + Seal Truth Vault)
 *
 * HARD INVARIANT: New Game NEVER serves an archived case or QA fixture.
 */

import crypto from 'node:crypto';
import type { AdvocateRole } from '../../../src/shared/rules.js';
import type {
  CaseHistoryEntryPublic,
  CasePublic,
  CharacterPublicProfile,
  EvidenceCategory,
  EvidenceItemPublic,
  UmpireCompilationStage,
  UmpireJobStatusPublic,
  VoiceReasoningEngine,
} from '../../../src/shared/types.js';
import {
  SERVER_CONFIG,
  getAdminThinkingProvider,
  resolveCaseThinkingProvider,
  resolveFishLive3VoiceForCharacter,
  resolveVoiceReasoningEngine,
} from '../../config.js';
import {
  computeCaseReferenceCode,
  doesOwnerMatchPlayerAccount,
  getLinkedCaseIdsForPlayer,
  isPrimaryChambersPlayerId,
  linkCaseIdsToPlayerAccount,
  normalizeCaseReferenceCode,
  refreshAdminRuntimeSettingsIfStale,
} from '../../security/session-auth.js';
import { DomainRepository } from '../../storage/store.js';
import {
  computeCanonicalTruthHash,
  type CanonicalTruthPrivate,
  type HiddenEvidenceVault,
  type HiddenEvidenceVaultItem,
  type OpposingCounselPrivateBrief,
  type PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import { callClaudeNonJudgeJson } from '../voice/claude-nonjudge-client.js';
import { callGptNonJudgeJson } from '../voice/gpt-nonjudge-client.js';
import {
  VERIFIED_TALKING_AVATARS,
  CASE_CONTENT_SAFETY_RULES,
  createDiversityManager,
  type CaseDomainSeed,
  type CaseTruthOutcomeVariety,
  type CrimeCategorySeed,
  type TruthProofTopology,
} from './archetypes.js';
import { verifyHiddenEvidenceCluesAndScorableFacts } from './hidden-evidence-verifier.js';
import { pickStockPortraitForCharacter } from './stock-portraits.js';
import { generateScopedVisualAsset, synthesizeSpokenClip } from './media-pipeline.js';
import { extractInvestigativeLeadsFromCase } from '../referee/clerk-enquiries.js';
import {
  DIFFICULTY_REQUEST_ALLOWANCES,
  type CaseDifficulty,
  type CrimeCategorySelection,
} from '../../../src/shared/types.js';
import {
  BLUEPRINT_JSON_SCHEMA,
  DOSSIER_BATCH_JSON_SCHEMA,
  OPPOSING_BRIEF_JSON_SCHEMA,
  PERSONAS_JSON_SCHEMA,
  ensureBalancedDossierRoles,
  validateAndNormalizeBlueprint,
  validateAndNormalizeDossierBatch,
  validateAndNormalizeOpposingBriefRaw,
} from './stage-schemas.js';
import { validateCompiledCasePackage } from './validator.js';

export const UMPIRE_SPOKEN_GREETING =
  "Yep, I'm compiling your case for you now, Counsel. Come back in about ten minutes and I'll have it ready for you.";

interface BlueprintDraft {
  caseTitle: string;
  indictmentCharge: string;
  statutoryElementsToProve: string[];
  incidentDate: string;
  locationSummary: string;
  actualAccusedDidCommitChargedAct: CanonicalTruthPrivate['actualAccusedDidCommitChargedAct'];
  actualCulpritRoleSlot: 'ACCUSED' | 'WITNESS_1' | 'WITNESS_2' | 'NO_CRIME_OR_ACCIDENT';
  objectiveSummaryOfWhatReallyHappened: string;
  hiddenMotiveExplanation: string;
  intendedProsecutionTheory: string;
  intendedDefenceTheory: string;
  whyReasonableDoubtOrConvictionCanGoEitherWay: string;
  clientBriefingForDefence: string;
  clientBriefingForProsecution: string;
  defenceObjectives: string[];
  prosecutionObjectives: string[];
  castDraft: Array<{
    slot: 'ACCUSED' | 'WITNESS_1' | 'WITNESS_2' | 'WITNESS_3' | 'OPPOSING_KC' | 'JUDGE';
    fullName: string;
    titleOrOccupation: string;
    ageRange: string;
    presentation: 'FEMININE' | 'MASCULINE';
    style: 'PROFESSIONAL' | 'CASUAL';
    calledBy: 'PROSECUTION' | 'DEFENCE' | 'COURT' | 'NONE';
    courtRole: CharacterPublicProfile['courtRole'];
    publicBio: string;
    demeanorSummary: string;
  }>;
  canonicalTimeline: CanonicalTruthPrivate['canonicalTimeline'];
  canonicalFacts: Array<{
    factId: string;
    statement: string;
    certaintyInWorld: 'ESTABLISHED_TRUE' | 'GENUINELY_UNKNOWABLE_DETAIL';
    misleadingApparentInference?: string;
  }>;
}

interface DossierDraft {
  items: Array<{
    evidenceId: string;
    title: string;
    category: EvidenceCategory;
    sourceAttribution: string;
    documentDate: string;
    provenanceSummary: string;
    authenticityRequirement: 'AGREED_DISCLOSURE' | 'REQUIRES_WITNESS_AUTH';
    authenticatingSlots: string[];
    summary: string;
    pages: Array<{ pageNumber: number; heading?: string; body: string }>;
    visualPromptIfPhoto?: string;
    visualCaptionIfPhoto?: string;
    spokenScriptIfAudio?: string;
    trueRole: CanonicalTruthPrivate['evidenceTruthLinks'][number]['trueRole'];
    linkedFactIds: string[];
    hiddenExplanation: string;
  }>;
}

interface InternalUmpireJobRecord extends UmpireJobStatusPublic {
  preferredEngine?: VoiceReasoningEngine;
  difficulty?: CaseDifficulty;
  crimeCategory?: CrimeCategorySelection;
  seed?: {
    domain: CaseDomainSeed;
    crimeCategorySeed?: CrimeCategorySeed;
    truthOutcomeTarget?: CaseTruthOutcomeVariety;
    topology: TruthProofTopology;
    playerRole: AdvocateRole;
    priorTitlesToAvoid: string[];
    priorNamesToAvoid: string[];
  };
  generatedCaseId: string;
  blueprintDraft?: BlueprintDraft;
  dossierPartAItems?: DossierDraft['items'];
  dossierDraft?: DossierDraft;
  generatedMediaMap: Record<string, { imageUrl?: string; audioUrl?: string }>;
  personasDraft?: PersonaScopedKnowledge[];
  opposingDraft?: OpposingCounselPrivateBrief;
  hiddenVaultDraft?: HiddenEvidenceVaultItem[];
}

function parseJsonResponse<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

export interface LlmJsonCaller {
  callJson<T>(params: {
    jobId: string;
    caseId: string;
    operation: string;
    model: string;
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    jsonSchema?: Record<string, unknown>;
    schemaName?: string;
  }): Promise<{ parsed: T; costUsd: number }>;
}

function createSelectableJsonCaller(
  jobsRepo: DomainRepository<InternalUmpireJobRecord>
): LlmJsonCaller {
  return {
    async callJson<T>(params: Parameters<LlmJsonCaller['callJson']>[0]) {
      const jobRecord = await jobsRepo.get(params.jobId).catch(() => null);
      const jobProvider = jobRecord
        ? resolveCaseThinkingProvider(jobRecord)
        : getAdminThinkingProvider();
      const isFast = params.model === SERVER_CONFIG.models.umpireFastModel;

      if (jobProvider === 'GPT') {
        // Request #44: Strong GPT model (gpt-6.2-sol) powers ALL Umpire case creation stages
        return callGptNonJudgeJson<T>({
          jobId: params.jobId,
          caseId: params.caseId,
          operation: params.operation,
          tier: 'ARCHITECT',
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          maxTokens: isFast ? 8_000 : Math.max(params.maxTokens || 16_000, 22_000),
          jsonSchema: params.jsonSchema,
          schemaName: params.schemaName || 'umpire_stage',
        });
      }

      return callClaudeNonJudgeJson<T>({
        jobId: params.jobId,
        caseId: params.caseId,
        operation: params.operation,
        tier: isFast ? 'FAST' : 'ARCHITECT',
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        maxTokens: isFast ? 6_000 : Math.max(params.maxTokens || 16_000, 22_000),
        jsonSchema: params.jsonSchema,
      });
    },
  };
}

/**
 * Gathers an uncalled witness's memories, accepting the persona-style field names the model
 * sometimes returns in place of `privateMemories` / `knownFacts`.
 */
function collectHiddenWitnessMemories(payload: object): string[] {
  const source = payload as Record<string, unknown>;
  const collected = [
    'privateMemories',
    'knownFacts',
    'memories',
    'verifiedPersonalObservations',
    'personalObservations',
    'observations',
  ].flatMap((key) => {
    const value = source[key];
    if (Array.isArray(value)) return value;
    return typeof value === 'string' ? value.split(/(?<=[.!?])\s+/) : [];
  });
  return Array.from(
    new Set(
      collected
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length >= 12)
    )
  );
}

/**
 * Gives each missing hidden-item mention to a witness as an ordinary memory and points the item's
 * clue location at that witness. Mutates `items` and `personas`; returns the personas it changed.
 */
function placeMissingMentionsWithWitnesses(params: {
  missingItemIds: string[];
  items: HiddenEvidenceVaultItem[];
  personas: PersonaScopedKnowledge[];
}): PersonaScopedKnowledge[] {
  const fallbackWitnesses = params.personas.filter((p) => p.courtRole !== 'CLIENT_ACCUSED');
  const changed = new Set<PersonaScopedKnowledge>();
  params.missingItemIds.forEach((itemId, idx) => {
    const item = params.items.find((i) => i.itemId === itemId);
    if (!item) return;
    const planned = item.clueLocations.find((loc) =>
      params.personas.some((p) => p.characterId === loc.sourceId)
    );
    const witness = planned
      ? params.personas.find((p) => p.characterId === planned.sourceId)
      : fallbackWitnesses[idx % Math.max(1, fallbackWitnesses.length)];
    if (!witness) return;
    const memory = `Remembers ${item.canonicalLabel} coming up around that time.`;
    witness.hearsayOrThingsToldByOthers = [...witness.hearsayOrThingsToldByOthers, memory];
    item.clueLocations = [
      { sourceType: 'WITNESS_KNOWLEDGE', sourceId: witness.characterId, clueExcerpt: memory },
    ];
    changed.add(witness);
  });
  return Array.from(changed);
}

export function createUmpireCompilationService(options?: {
  baseDir?: string;
  llmCallerOverride?: LlmJsonCaller;
  skipExternalMediaForTest?: boolean;
  maxStageAttemptsOverride?: number;
}) {
  const baseDir = options?.baseDir;
  const jobsRepo = new DomainRepository<InternalUmpireJobRecord>('umpire_jobs', { baseDir });
  const casesRepo = new DomainRepository<CasePublic>('cases_public', { baseDir });
  const truthVault = createTruthVaultRepositories(baseDir);
  const diversity = createDiversityManager(baseDir);
  const llm = options?.llmCallerOverride || createSelectableJsonCaller(jobsRepo);
  const maxAttemptsPerStage = Math.max(
    1,
    options?.maxStageAttemptsOverride ?? 1 + SERVER_CONFIG.limits.maxUmpireRetriesPerStage
  );
  const retryDelayMs = options?.skipExternalMediaForTest ? 10 : 1200;

  const runningJobPromises = new Map<string, Promise<void>>();

  function toPublicStatus(job: InternalUmpireJobRecord): UmpireJobStatusPublic {
    const endMs = job.completedAt ? new Date(job.completedAt).getTime() : Date.now();
    const startMs = new Date(job.startedAt).getTime();
    return {
      jobId: job.jobId,
      playerId: job.playerId,
      thinkingProvider: resolveCaseThinkingProvider(job),
      caseNumberForPlayer: job.caseNumberForPlayer,
      isGuidedTutorial: job.isGuidedTutorial,
      requestedRole: job.requestedRole,
      stage: job.stage,
      progressPercent: job.progressPercent,
      statusHeadline: job.statusHeadline,
      umpireSpokenGreeting: job.umpireSpokenGreeting,
      umpireGreetingAudioUrl: job.umpireGreetingAudioUrl,
      checkpointsCompleted: Array.isArray(job.checkpointsCompleted)
        ? [...job.checkpointsCompleted]
        : [],
      startedAt: job.startedAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt,
      elapsedMs: Math.max(0, endMs - startMs),
      estimatedWindowMinutes: 10,
      readyCaseId: job.readyCaseId,
      errorMessage: job.errorMessage,
      canRetry: job.stage === 'FAILED',
      usageSummary: job.usageSummary
        ? { ...job.usageSummary }
        : { llmCalls: 0, imagesGenerated: 0, audioClipsGenerated: 0, estimatedCostUsd: 0 },
    };
  }

  async function updateJobStage(
    jobId: string,
    patch: Partial<InternalUmpireJobRecord>
  ): Promise<InternalUmpireJobRecord> {
    return jobsRepo.transact(jobId, (curr) => {
      if (!curr) throw new Error(`Job ${jobId} missing`);
      const next: InternalUmpireJobRecord = {
        ...curr,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      return { next, result: next };
    });
  }

  /**
   * Executes a single unverified compilation stage with bounded automatic recovery.
   * Preserves all previously verified checkpoints (`seed`, `blueprintDraft`, `dossierPartAItems`, etc.)
   * and passes any schema/truncation feedback into the retry prompt without wasting upstream spend.
   */
  async function runStageWithBoundedRecovery<T>(params: {
    jobId: string;
    stageLabel: string;
    executeAttempt: (attempt: number, previousErrorHint?: string) => Promise<T>;
  }): Promise<T> {
    let lastError: unknown;
    let previousHint: string | undefined;

    for (let attempt = 1; attempt <= maxAttemptsPerStage; attempt += 1) {
      const latest = await jobsRepo.get(params.jobId);
      if (latest?.stage === 'CANCELLED') {
        throw new Error('Compilation cancelled by Counsel.');
      }
      if (
        latest &&
        latest.usageSummary.estimatedCostUsd > SERVER_CONFIG.limits.maxCompilationSpendUsd
      ) {
        throw new Error('Compilation spend cap reached; pausing safely.');
      }

      try {
        return await params.executeAttempt(attempt, previousHint);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        previousHint = `PREVIOUS ATTEMPT ${attempt} FAILED VALIDATION/PARSING: ${msg.slice(0, 260)}. Keep document bodies crisp (120-200 words each) and strictly conform to every required JSON field.`;
        console.warn(
          `[UmpireAutoRecovery] Job ${params.jobId} (${params.stageLabel}) attempt ${attempt}/${maxAttemptsPerStage} failed: ${msg}`
        );

        if (attempt < maxAttemptsPerStage) {
          await updateJobStage(params.jobId, {
            statusHeadline: `Refining ${params.stageLabel} (automatic recovery ${attempt + 1}/${maxAttemptsPerStage})…`,
          });
          await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async function runCompilationPipeline(jobId: string): Promise<void> {
    try {
      let job = await jobsRepo.get(jobId);
      if (!job || job.stage === 'CANCELLED' || job.stage === 'READY') return;

      const caseId = job.generatedCaseId;
      if (caseId.startsWith('qa_fixture_only_')) {
        throw new Error('SECURITY_BLOCK: QA fixtures can never be used by Umpire New Game.');
      }

      // Synthesize / fetch cached Umpire greeting voice clip (`v2` Fish S3-Pro)
      const V1_GREETING_HASH = 'audio_86fe47bd28cd73.mp3';
      if (
        (!job.umpireGreetingAudioUrl || job.umpireGreetingAudioUrl.endsWith(V1_GREETING_HASH)) &&
        !options?.skipExternalMediaForTest
      ) {
        const greetClip = await synthesizeSpokenClip({
          jobId,
          caseId,
          text: UMPIRE_SPOKEN_GREETING,
          voiceRole: 'UMPIRE_CLERK',
          cacheKey: 'umpire_new_game_greeting_v2',
        });
        if (greetClip.publicUrl) {
          job = await updateJobStage(jobId, {
            umpireGreetingAudioUrl: greetClip.publicUrl,
          });
        }
      }

      // Select fresh diversity seed if not already checkpointed
      if (!job.seed) {
        const seed = await diversity.selectFreshCaseSeed({
          playerId: job.playerId,
          isGuidedTutorial: job.isGuidedTutorial,
          requestedRole: job.requestedRole,
          requestedCrimeCategory: job.crimeCategory,
        });
        job = await updateJobStage(jobId, { seed });
      }
      const seed = job.seed!;

      // STAGE 1: ESTABLISHING_CASE
      if (!job.blueprintDraft) {
        job = await updateJobStage(jobId, {
          stage: 'ESTABLISHING_CASE',
          progressPercent: 14,
          statusHeadline: 'Establishing original case concept, cast & canonical truth ledger…',
        });

        const { blueprint, totalCost } = await runStageWithBoundedRecovery({
          jobId,
          stageLabel: 'case blueprint & truth ledger',
          executeAttempt: async (_attempt, prevHint) => {
            const { parsed: rawBp, costUsd } = await llm.callJson<BlueprintDraft>({
              jobId,
              caseId,
              operation: 'umpire_stage1_truth_blueprint',
              model: SERVER_CONFIG.models.umpireArchitectModel,
              maxTokens: 16_000,
              jsonSchema: BLUEPRINT_JSON_SCHEMA,
              schemaName: 'umpire_blueprint',
              systemPrompt: [
                `You are The Umpire, Master Case Architect for "The Record Stands" (fictional High Court of Assize of New Albion, contemporary British-inspired common-law legal drama).`,
                `Construct a serious, gripping, non-graphic, adult-intelligent fictional criminal trial blueprint.`,
                CASE_CONTENT_SAFETY_RULES,
                `NEVER reproduce real criminal cases or real people. NEVER default to generic office procurement or corporate data-leak plots — ground the case vividly in the assigned crime category and physical setting.`,
                `Crucial design mandate: Construct the OBJECTIVE HIDDEN TRUTH first, including nuanced human motives, subtle physical/digital traces, and genuine evidentiary ambiguity so reasonable arguments exist for BOTH Crown Prosecution and Defence.`,
                `STRICT ARRAY COUNTS: "castDraft" MUST contain 6 separate objects with exact slots: "ACCUSED" (courtRole "CLIENT_ACCUSED", calledBy "DEFENCE"), "WITNESS_1" (courtRole "PROSECUTION_WITNESS", calledBy "PROSECUTION"), "WITNESS_2" (courtRole "NEUTRAL_EXPERT_OR_WITNESS", calledBy "PROSECUTION"), "WITNESS_3" (courtRole "DEFENCE_WITNESS", calledBy "DEFENCE"), "OPPOSING_KC" (courtRole "OPPOSING_COUNSEL", calledBy "NONE"), and "JUDGE" (courtRole "PRESIDING_JUDGE", calledBy "COURT"). "canonicalTimeline" MUST contain 5 to 6 events. "canonicalFacts" MUST contain 5 to 6 facts.`,
                `REQUIRED TRUTH OUTCOME: ${seed.truthOutcomeTarget || seed.topology.truthOutcomeKind}. ${
                  (seed.truthOutcomeTarget || seed.topology.truthOutcomeKind) === 'GENUINE_ACCIDENT' ||
                  (seed.truthOutcomeTarget || seed.topology.truthOutcomeKind) === 'NO_CRIME_COMMITTED'
                    ? 'NO CRIME WAS COMMITTED BY ANYONE — the incident was a genuine accident or misunderstood lawful act misread as a crime.'
                    : `Vary the culprit profile to match: ${seed.crimeCategorySeed?.culpritArchetype || 'nuanced insider or third party'}.`
                }`,
                job!.isGuidedTutorial
                  ? `TUTORIAL CASE 1 CONSTRAINT: Keep the core dispute crisp and rewarding to investigate (vivid callable witnesses/accused, clear cross-document contradiction to uncover, accessible technical facts) while still maintaining genuine uncertainty for the blind judge.`
                  : `EXPERIENCED CASE CONSTRAINT: Make the underlying causality multi-layered and surprising—avoid cliché single-clue mysteries.`,
                ...(prevHint ? [prevHint] : []),
              ].join('\n'),
              userPrompt: JSON.stringify({
                assignedDomain: seed.domain,
                assignedTruthTopology: seed.topology,
                requiredTruthOutcome: seed.truthOutcomeTarget || seed.topology.truthOutcomeKind,
                selectedCulpritArchetype: seed.crimeCategorySeed?.culpritArchetype,
                playerAssignedRole: seed.playerRole,
                avoidPriorCaseTitles: seed.priorTitlesToAvoid,
                avoidPriorAccusedNames: seed.priorNamesToAvoid,
                requiredActualGuiltSetting: seed.topology.actualGuiltSetting,
              }),
            });
            const validated = validateAndNormalizeBlueprint<BlueprintDraft>(rawBp);
            return { blueprint: validated, totalCost: costUsd };
          },
        });

        if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;
        job = await updateJobStage(jobId, {
          blueprintDraft: blueprint,
          checkpointsCompleted: Array.from(
            new Set([...job.checkpointsCompleted, 'ESTABLISHING_CASE'])
          ),
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + totalCost).toFixed(4)),
          },
        });
      }

      // Check budget cap
      if (job.usageSummary.estimatedCostUsd > SERVER_CONFIG.limits.maxCompilationSpendUsd) {
        throw new Error('Compilation spend cap reached; pausing safely.');
      }

      // STAGE 1B (Review 2 Items 1, 2, 5, 6, 7, 9): Plan the SEALED Hidden Evidence Vault BEFORE writing
      // starting documents (Stage 2) and witness memories (Stage 4), so every planned item of all three kinds
      // (MATERIAL, INCIDENTAL, UNAVAILABLE — including witnesses and sibling pairs) is woven naturally into
      // starting documents or witness memories in the exact same ordinary style.
      const plannedDifficulty = job.difficulty || (job.isGuidedTutorial ? 'APPRENTICE' : 'BARRISTER');
      const plannedRequestAllowance = DIFFICULTY_REQUEST_ALLOWANCES[plannedDifficulty];
      const targetMinTotalLeads = plannedRequestAllowance + 4;
      const targetMinIncidentals = Math.max(6, plannedRequestAllowance - 2);

      if (!job.hiddenVaultDraft || job.hiddenVaultDraft.length === 0) {
        const bp = job.blueprintDraft!;
        const plannedCastTargets = bp.castDraft
          // Crown Counsel can never interview the Accused pre-trial, so a prosecution player's
          // clues must never be planned solely with the Accused.
          .filter(
            (m) =>
              m.slot.startsWith('WITNESS_') ||
              (m.slot === 'ACCUSED' && seed.playerRole !== 'PROSECUTION')
          )
          .map((m, idx) => ({
            slot: m.slot,
            characterId:
              m.slot === 'ACCUSED'
                ? 'char_accused'
                : m.slot.startsWith('WITNESS_')
                  ? `char_witness_${m.slot.replace('WITNESS_', '')}`
                  : `char_cast_${idx + 1}`,
            fullName: m.fullName,
            titleOrOccupation: m.titleOrOccupation,
          }));

        const { normalizedItems, costHidden } = await runStageWithBoundedRecovery({
          jobId,
          stageLabel: 'sealed background enquiries',
          executeAttempt: async (_attempt, prevHint) => {
            const rawHiddenRes = await llm.callJson<{
              items: Array<{
                itemId?: string;
                category: 'MATERIAL' | 'INCIDENTAL' | 'UNAVAILABLE';
                targetKind: 'DOCUMENT' | 'WITNESS';
                canonicalLabel: string;
                aliases?: string[];
                clueSourceType?: 'DOSSIER' | 'WITNESS_KNOWLEDGE';
                clueSourceId?: string;
                clueExcerpt?: string;
                clueLocations?: Array<{ sourceType?: 'DOSSIER' | 'WITNESS_KNOWLEDGE'; sourceId?: string; clueExcerpt?: string }>;
                siblingEvidenceId?: string;
                unavailableReason?: string;
                unavailabilityReason?: string;
                relevantFactIds?: string[];
                linkedFactIds?: string[];
                trueRole?:
                  | 'KEY_INCULPATORY_PROOF'
                  | 'KEY_EXCULPATORY_ANCHOR'
                  | 'PLAUSIBLE_RED_HERRING'
                  | 'AMBIGUOUS_DUAL_USE'
                  | 'CORROBORATING_CONTEXT';
                hiddenExplanation?: string;
                documentPayload?: {
                  title: string;
                  category?: EvidenceCategory;
                  sourceAttribution: string;
                  documentDate: string;
                  provenanceSummary: string;
                  summary: string;
                  pages: Array<{ pageNumber?: number; heading?: string; body: string }>;
                  trueRole?:
                    | 'KEY_INCULPATORY_PROOF'
                    | 'KEY_EXCULPATORY_ANCHOR'
                    | 'PLAUSIBLE_RED_HERRING'
                    | 'AMBIGUOUS_DUAL_USE'
                    | 'CORROBORATING_CONTEXT';
                  linkedFactIds?: string[];
                  hiddenExplanation?: string;
                };
                prewrittenDocument?: {
                  title: string;
                  category?: EvidenceCategory;
                  sourceAttribution: string;
                  documentDate: string;
                  provenanceSummary: string;
                  summary: string;
                  pages: Array<{ pageNumber?: number; heading?: string; body: string }>;
                  trueRole?:
                    | 'KEY_INCULPATORY_PROOF'
                    | 'KEY_EXCULPATORY_ANCHOR'
                    | 'PLAUSIBLE_RED_HERRING'
                    | 'AMBIGUOUS_DUAL_USE'
                    | 'CORROBORATING_CONTEXT';
                  linkedFactIds?: string[];
                  hiddenExplanation?: string;
                };
                witnessPayload?: {
                  fullName: string;
                  titleOrOccupation: string;
                  ageRange?: string;
                  genderPresentation?: 'FEMININE' | 'MASCULINE';
                  publicBio: string;
                  demeanorSummary: string;
                  privateMemories: string[];
                  knownFacts: string[];
                  uncertainFacts?: string[];
                  mistakenBeliefs?: string[];
                  concealedFacts?: string[];
                  authorizedLies?: Array<{ topic: string; coverStory: string; breakCondition: string }>;
                  secretAgenda?: string;
                  speakingStyle?: string;
                  cannotKnow?: string[];
                };
              }>;
            }>({
              jobId,
              caseId,
              operation: 'UMPIRE_STAGE_5B_HIDDEN_EVIDENCE',
              model: SERVER_CONFIG.models.umpireArchitectModel,
              maxTokens: 16_000,
              schemaName: 'umpire_hidden_evidence_vault',
              systemPrompt: [
                `You are The Umpire pre-planning the SEALED Hidden Evidence Vault for "${bp.caseTitle}" in the High Court of Assize of New Albion BEFORE the starting documents and witness memories are drafted.`,
                `Create records and uncalled witnesses NOT in the starting bundle that counsel can uncover via Clerk Enquiries.`,
                `REQUIRED MIX (total items MUST be at least ${targetMinTotalLeads}, clearly exceeding the player's request allowance of ${plannedRequestAllowance}):`,
                `1. Exactly 2 to 3 MATERIAL documents (category "MATERIAL", targetKind "DOCUMENT") with COMPLETE multi-paragraph documentPayload ({ title, category, sourceAttribution, documentDate, provenanceSummary, summary, pages: [{ pageNumber, heading, body }], trueRole, linkedFactIds, hiddenExplanation }). Each page body MUST be full realistic prose (>= 100 characters, NEVER just repeating summary).`,
                `2. Exactly 1 MATERIAL uncalled witness (category "MATERIAL", targetKind "WITNESS") with COMPLETE witnessPayload ({ fullName, titleOrOccupation, ageRange, genderPresentation, publicBio, demeanorSummary, privateMemories, knownFacts, concealedFacts, secretAgenda, speakingStyle }).`,
                `3. At least 1 INCIDENTAL uncalled witness (category "INCIDENTAL", targetKind "WITNESS") AND at least 1 UNAVAILABLE witness (category "UNAVAILABLE", targetKind "WITNESS", with realistic unavailableReason) so witness leads are not always material.`,
                `4. At least 1 MATCHING SIBLING PAIR: an INCIDENTAL document with "siblingEvidenceId" set to "DOC-105" (e.g. the previous month's bank statement or adjacent account ledger whose closing balance matches DOC-105's opening/brought-forward balance on the same sort code & 8-digit account number).`,
                `5. At least ${targetMinIncidentals} INCIDENTAL items total (mundane, realistic records in the same world).`,
                `6. Exactly 3 to 4 UNAVAILABLE items total with realistic, neutral unavailableReason.`,
                `MIXED CLUE PLACEMENT RULE:`,
                `- For dossier clues, set clueSourceType "DOSSIER" and clueSourceId to one of DOC-101..DOC-109.`,
                `- For at least 3 items (mixing MATERIAL, INCIDENTAL, and UNAVAILABLE), set clueSourceType "WITNESS_KNOWLEDGE" and clueSourceId to one of the callable witness characterIds in plannedCastTargets so those items are mentioned ONLY by witnesses during interviews/testimony and NOT in the starting documents.`,
                `- Set clueExcerpt to a natural in-world phrase that names canonicalLabel cleanly.`,
                `NEVER hard-code names from any prior case. Return ONLY valid JSON with { "items": [...] }.`,
                ...(prevHint ? [prevHint] : []),
              ].join('\n'),
              userPrompt: JSON.stringify({
                caseTitle: bp.caseTitle,
                incidentDate: bp.incidentDate,
                indictmentCharge: bp.indictmentCharge,
                requestAllowanceTotal: plannedRequestAllowance,
                minimumTotalItemsRequired: targetMinTotalLeads,
                canonicalFacts: bp.canonicalFacts.map((f) => ({
                  factId: f.factId,
                  statement: f.statement,
                })),
                plannedStartingDocuments: ['DOC-101', 'DOC-102', 'DOC-103', 'DOC-104', 'DOC-105', 'DOC-106', 'DOC-107', 'DOC-108', 'DOC-109'],
                plannedCastTargets,
              }),
            });

            const rawItems = Array.isArray(rawHiddenRes.parsed?.items) ? rawHiddenRes.parsed.items : [];
            if (rawItems.length === 0) {
              throw new Error('Hidden evidence planning stage returned zero items.');
            }

            const allowedDocIds = new Set([
              'DOC-101', 'DOC-102', 'DOC-103', 'DOC-104', 'DOC-105', 'DOC-106', 'DOC-107', 'DOC-108', 'DOC-109',
            ]);
            const allowedWitnessIds = new Set(plannedCastTargets.map((t) => t.characterId));
            let hiddenWitnessIdx = 0;

            const normalizedItems: HiddenEvidenceVaultItem[] = rawItems.map((raw, idx) => {
              const itemId = (raw.itemId || `hid_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
              const publicLeadId = `lead_${crypto.randomBytes(6).toString('hex')}`;
              const cat: HiddenEvidenceVaultItem['category'] =
                raw.category === 'MATERIAL' || raw.category === 'UNAVAILABLE'
                  ? raw.category
                  : 'INCIDENTAL';
              // Item 5: Allow WITNESS targetKind for ALL three categories (MATERIAL, INCIDENTAL, UNAVAILABLE)!
              const targetKind: HiddenEvidenceVaultItem['targetKind'] =
                raw.targetKind === 'WITNESS' ? 'WITNESS' : 'DOCUMENT';
              const canonicalLabel = String(raw.canonicalLabel || `Record ${idx + 1}`).trim();

              const rawLocs =
                Array.isArray(raw.clueLocations) && raw.clueLocations.length > 0
                  ? raw.clueLocations
                  : [
                      {
                        sourceType: raw.clueSourceType,
                        sourceId: raw.clueSourceId,
                        clueExcerpt: raw.clueExcerpt,
                      },
                    ];

              const clueLocations = rawLocs.map((loc) => {
                const isWitnessLoc =
                  loc.sourceType === 'WITNESS_KNOWLEDGE' ||
                  (loc.sourceId ? allowedWitnessIds.has(loc.sourceId) : false);
                const resolvedSourceType: 'DOSSIER' | 'WITNESS_KNOWLEDGE' = isWitnessLoc
                  ? 'WITNESS_KNOWLEDGE'
                  : 'DOSSIER';
                const resolvedSourceId = isWitnessLoc
                  ? allowedWitnessIds.has(loc.sourceId || '')
                    ? loc.sourceId!
                    : plannedCastTargets[idx % Math.max(1, plannedCastTargets.length)]?.characterId || 'char_w1'
                  : allowedDocIds.has(loc.sourceId || '')
                    ? loc.sourceId!
                    : `DOC-${101 + (idx % 9)}`;
                return {
                  sourceType: resolvedSourceType,
                  sourceId: resolvedSourceId,
                  clueExcerpt: String(loc.clueExcerpt || canonicalLabel).trim(),
                };
              });

              const aliases = Array.from(
                new Set([
                  canonicalLabel,
                  ...(Array.isArray(raw.aliases) ? raw.aliases.map((a: string) => String(a).trim()) : []),
                ])
              ).filter(Boolean);

              const docPayload = raw.documentPayload || raw.prewrittenDocument;
              const relevantFactIds = Array.from(
                new Set([
                  ...(Array.isArray(raw.relevantFactIds) ? raw.relevantFactIds : []),
                  ...(Array.isArray(raw.linkedFactIds) ? raw.linkedFactIds : []),
                  ...(Array.isArray(docPayload?.linkedFactIds) ? docPayload.linkedFactIds : []),
                ])
              ).filter(Boolean);

              const VALID_TRUE_ROLES = new Set([
                'KEY_INCULPATORY_PROOF',
                'KEY_EXCULPATORY_ANCHOR',
                'PLAUSIBLE_RED_HERRING',
                'AMBIGUOUS_DUAL_USE',
                'CORROBORATING_CONTEXT',
              ]);
              const rawTrueRole = docPayload?.trueRole || raw.trueRole;
              const trueRole =
                typeof rawTrueRole === 'string' && VALID_TRUE_ROLES.has(rawTrueRole)
                  ? (rawTrueRole as HiddenEvidenceVaultItem['trueRole'])
                  : cat === 'MATERIAL'
                    ? 'CORROBORATING_CONTEXT'
                    : undefined;
              const hiddenExplanation = docPayload?.hiddenExplanation || raw.hiddenExplanation;
              const siblingEvidenceId =
                raw.siblingEvidenceId && allowedDocIds.has(raw.siblingEvidenceId)
                  ? raw.siblingEvidenceId
                  : undefined;

              const baseItem: HiddenEvidenceVaultItem = {
                itemId,
                publicLeadId,
                category: cat,
                targetKind,
                canonicalLabel,
                aliases,
                clueLocations,
                ...(siblingEvidenceId ? { siblingEvidenceId } : {}),
                relevantFactIds,
                ...(trueRole ? { trueRole } : {}),
                ...(hiddenExplanation ? { hiddenExplanation } : {}),
                unlockedBySides: [],
                ...(cat === 'UNAVAILABLE'
                  ? {
                      unavailableReason:
                        (raw.unavailableReason || raw.unavailabilityReason)?.trim() ||
                        'Record was routinely purged under standard retention policy prior to proceedings.',
                    }
                  : {}),
              };

              // Item 6: STRICT validation — reject compilation if ANY MATERIAL document or witness lacks full content!
              if (cat === 'MATERIAL' && targetKind === 'DOCUMENT') {
                if (!docPayload || !Array.isArray(docPayload.pages) || docPayload.pages.length === 0) {
                  throw new Error(
                    `Hidden evidence compilation rejected: MATERIAL document "${canonicalLabel}" (${itemId}) is missing documentPayload.pages.`
                  );
                }
                const pages = docPayload.pages.map((p, pIdx) => ({
                  pageNumber: p.pageNumber || pIdx + 1,
                  heading: String(p.heading || docPayload.title || canonicalLabel).trim(),
                  body: String(p.body || '').trim(),
                }));
                const combinedBody = pages.map((p) => p.body).join('\n').trim();
                const summaryText = String(docPayload.summary || '').trim();
                if (combinedBody.length < 80) {
                  throw new Error(
                    `Hidden evidence compilation rejected: MATERIAL document "${canonicalLabel}" (${itemId}) has incomplete body text (${combinedBody.length} chars; minimum 80 required).`
                  );
                }
                if (summaryText.length > 0 && combinedBody.toLowerCase() === summaryText.toLowerCase()) {
                  throw new Error(
                    `Hidden evidence compilation rejected: MATERIAL document "${canonicalLabel}" (${itemId}) body text merely repeats its one-line summary.`
                  );
                }
                baseItem.prewrittenDocument = {
                  evidenceId: 'PENDING_ASSIGNMENT',
                  title: String(docPayload.title || canonicalLabel).trim(),
                  category: docPayload.category || 'CORRESPONDENCE',
                  sourceAttribution: String(docPayload.sourceAttribution || 'Court Clerk Enquiry Return').trim(),
                  documentDate: String(docPayload.documentDate || bp.incidentDate).trim(),
                  receivedStage: 'CLERK_ENQUIRY',
                  provenanceSummary: String(
                    docPayload.provenanceSummary ||
                      'Obtained upon formal Counsel enquiry to the Clerk of Assize.'
                  ).trim(),
                  authenticityRequirement: 'AGREED_DISCLOSURE',
                  authenticatingCharacterIds: [],
                  summary: summaryText || canonicalLabel,
                  pages,
                  exhibitStatus: 'DISCLOSED_FILE',
                };
              } else if (cat === 'MATERIAL' && targetKind === 'WITNESS') {
                const wp = raw.witnessPayload;
                if (!wp || !String(wp.fullName || '').trim() || !String(wp.publicBio || '').trim()) {
                  throw new Error(
                    `Hidden evidence compilation rejected: MATERIAL witness "${canonicalLabel}" (${itemId}) is missing complete witnessPayload.`
                  );
                }
                const verifiedObs = collectHiddenWitnessMemories(wp);
                const combinedMem = verifiedObs.join(' ');
                if (verifiedObs.length < 2 || combinedMem.length < 60) {
                  throw new Error(
                    `Hidden evidence compilation rejected: MATERIAL witness "${canonicalLabel}" (${itemId}) lacks full privateMemories/knownFacts (${verifiedObs.length} items, ${combinedMem.length} chars).`
                  );
                }
                hiddenWitnessIdx += 1;
                const charId = `char_hid_w${hiddenWitnessIdx}`;
                const rawPres = String(wp.genderPresentation || '').toUpperCase();
                const bioAndName = `${wp.fullName} ${wp.titleOrOccupation || ''} ${wp.publicBio || ''}`;
                const inferredMasculine =
                  rawPres === 'MASCULINE' ||
                  (rawPres !== 'FEMININE' &&
                    (/\b(mr\.?|sir|he|him|his|boatman|foreman|fisherman|watchman|porter|brother|father|husband|son)\b/i.test(
                      bioAndName
                    ) ||
                      /^(owen|arthur|gareth|callum|david|peter|thomas|james|john|william|henry|edward|martin|graham|alan|colin|nigel|kenneth|malcolm|stuart|alistair|derek|keith|trevor|barry|brian|roger|philip|stephen|michael|richard|robert|charles|george|simon|patrick|hugh|ian|neil|gordon|angus|hamish|duncan|fraser|rupert|julian|adrian|felix)\b/i.test(
                        wp.fullName.trim()
                      )));
                const presentation = inferredMasculine ? 'MASCULINE' : 'FEMININE';
                const profile: CharacterPublicProfile = {
                  characterId: charId,
                  fullName: wp.fullName.trim(),
                  titleOrOccupation: String(wp.titleOrOccupation || 'Material Witness').trim(),
                  ageRange: wp.ageRange || '40s',
                  courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
                  calledBy: 'NONE',
                  publicBio: wp.publicBio.trim(),
                  demeanorSummary: String(
                    wp.demeanorSummary || 'Cautious, precise, and reluctant to speculate.'
                  ).trim(),
                  canInterviewPreTrial: true,
                  preTrialAccessReason: 'Witness traced and made available following Clerk enquiry.',
                  canCallAtTrial: true,
                  unlockedViaClerkEnquiry: true,
                  avatarConfig: {
                    avatarId: 'PENDING_PORTRAIT',
                    displayName: wp.fullName.trim(),
                    lookDescription: `${wp.ageRange || '40s'} ${presentation.toLowerCase()} witness`,
                    framingStyle: 'WITNESS_BOX',
                    posterUrl: '',
                    fallbackPortraitUrl: '',
                    voiceId: presentation === 'FEMININE' ? 'shimmer' : 'ash',
                  },
                };
                const persona: PersonaScopedKnowledge = {
                  caseId,
                  characterId: charId,
                  fullName: profile.fullName,
                  titleOrOccupation: profile.titleOrOccupation,
                  courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
                  voiceId: profile.avatarConfig.voiceId,
                  avatarId: profile.avatarConfig.avatarId,
                  speechStyleAndCadence:
                    wp.speakingStyle || 'Measured British English, direct and unsensational.',
                  temperamentAndTriggers: profile.demeanorSummary,
                  personalStakesAndIncentives:
                    wp.secretAgenda ||
                    'Avoid personal embarrassment while answering honestly under oath.',
                  verifiedPersonalObservations: verifiedObs,
                  hearsayOrThingsToldByOthers: [],
                  subjectiveBeliefsAndAssumptions: Array.isArray(wp.uncertainFacts)
                    ? wp.uncertainFacts
                    : [],
                  genuineMemoryGapsAndBlindSpots:
                    Array.isArray(wp.cannotKnow) && wp.cannotKnow.length > 0
                      ? wp.cannotKnow
                      : ['Does not know events that occurred outside their direct presence.'],
                  honestMistakesInRecollection: Array.isArray(wp.mistakenBeliefs)
                    ? wp.mistakenBeliefs
                    : [],
                  deliberateConcealmentsOrLies: Array.isArray(wp.authorizedLies)
                    ? wp.authorizedLies.map((l) => ({
                        topic: l.topic,
                        coverStory: l.coverStory,
                        motiveToConceal: wp.secretAgenda || 'Protect own standing',
                        pressureOrEvidenceThatShiftsThem: l.breakCondition,
                        willEverFullyConfess: false,
                      }))
                    : [],
                  knownEvidenceIds: [],
                  dynamicState: {
                    trustInPlayer: 50,
                    stressLevel: 25,
                    defensiveness: 35,
                    confrontedWithEvidenceIds: [],
                    priorStatementsSummary: [],
                  },
                };

                baseItem.prewrittenWitnessProfile = profile as unknown as Record<string, unknown>;
                baseItem.prewrittenWitnessPersona = persona;
              }

              return baseItem;
            });

            // Item 5: Shuffle vault item order randomly so leads never appear in AI-authored (material-first) order!
            for (let i = normalizedItems.length - 1; i > 0; i -= 1) {
              const j = crypto.randomInt(0, i + 1);
              const tmp = normalizedItems[i]!;
              normalizedItems[i] = normalizedItems[j]!;
              normalizedItems[j] = tmp;
            }

            const minimumLeads = plannedRequestAllowance + 1;
            if (normalizedItems.length < minimumLeads) {
              throw new Error(
                `Hidden evidence planning returned only ${normalizedItems.length} items; at least ${minimumLeads} are required.`
              );
            }
            return { normalizedItems, costHidden: rawHiddenRes.costUsd || 0 };
          },
        });

        job = await updateJobStage(jobId, {
          hiddenVaultDraft: normalizedItems,
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number(
              (job.usageSummary.estimatedCostUsd + costHidden).toFixed(4)
            ),
          },
        });
      }

      // Build neutral, category-stripped mention directives for Stage 2A, Stage 2B, and Stage 4 (Item 1)
      const buildNeutralMentionDirectives = (targetIds: string[]) => {
        const targetSet = new Set(targetIds);
        const directives: Array<{
          targetSourceId: string;
          mentionLabel: string;
          naturalContext: string;
          siblingConsistencyRequirement?: string;
        }> = [];
        for (const item of job!.hiddenVaultDraft || []) {
          for (const loc of item.clueLocations) {
            if (targetSet.has(loc.sourceId)) {
              directives.push({
                targetSourceId: loc.sourceId,
                mentionLabel: item.canonicalLabel,
                naturalContext: loc.clueExcerpt,
                ...(item.siblingEvidenceId === loc.sourceId
                  ? {
                      siblingConsistencyRequirement:
                        'Include a realistic sort code (XX-XX-XX), 8-digit account number, and an explicit Opening / Brought-Forward Balance in £ referencing this adjacent statement by name.',
                    }
                  : {}),
              });
            }
          }
        }
        return directives;
      };

      // STAGE 2: COMPILING_EVIDENCE (Split into 2 Checkpointed Sub-Batches to Eliminate Output Truncation!)
      if (!job.dossierDraft) {
        job = await updateJobStage(jobId, {
          stage: 'COMPILING_EVIDENCE',
          progressPercent: job.dossierPartAItems?.length ? 44 : 34,
          statusHeadline: job.dossierPartAItems?.length
            ? 'Compiling exhibits DOC-106 to DOC-109 (visual plates, audio & red herrings)…'
            : 'Compiling core disclosure bundle DOC-101 to DOC-105 (reports, statements & forensics)…',
        });

        // Sub-Batch 2A: DOC-101 through DOC-105 (5 written records; saved immediately on completion)
        if (!job.dossierPartAItems || job.dossierPartAItems.length < 5) {
          const batchAMentions = buildNeutralMentionDirectives([
            'DOC-101',
            'DOC-102',
            'DOC-103',
            'DOC-104',
            'DOC-105',
          ]);
          const { itemsA, costA } = await runStageWithBoundedRecovery({
            jobId,
            stageLabel: 'disclosure bundle part 1 (DOC-101..DOC-105)',
            executeAttempt: async (_attempt, prevHint) => {
              const { parsed: rawBatchA, costUsd } = await llm.callJson<DossierDraft>({
                jobId,
                caseId,
                operation: 'umpire_stage2_dossier',
                model: SERVER_CONFIG.models.umpireArchitectModel,
                maxTokens: 16_000,
                jsonSchema: DOSSIER_BATCH_JSON_SCHEMA,
                schemaName: 'umpire_dossier_batch_a',
                systemPrompt: [
                  `You are The Umpire compiling PART 1 (EXACTLY 5 ITEMS: DOC-101 through DOC-105) of the 9-item Evidentiary Dossier for "${job!.blueprintDraft!.caseTitle}".`,
                  `Write authentic, realistic, self-contained in-world British legal/institutional documents (130–210 words per document with concrete timestamps, reference codes, headings, and realistic institutional tone).`,
                  `REQUIRED 5 ITEMS IN THIS BATCH:`,
                  `- DOC-101: Investigator Incident Summary (category "INCIDENT_REPORTS", authenticityRequirement "AGREED_DISCLOSURE").`,
                  `- DOC-102: Dated Witness Statement #1 (category "WITNESS_STATEMENTS", recorded soon after the incident).`,
                  `- DOC-103: Dated Witness Statement #2 (category "WITNESS_STATEMENTS", recorded on a different date or by a second key witness, containing a subtle, logical discrepancy or omission against DOC-102 or the logs).`,
                  `- DOC-104: Forensic or Technical Specialist Report (category "FORENSIC_AND_TECHNICAL", stating both its concrete finding AND its methodological limit).`,
                  `- DOC-105: Primary Institutional Log, Access Audit, or Transaction Record (category "LOGS_AND_RECORDS").`,
                  `NATURAL WORLD DETAILS (MANDATORY):`,
                  `- For every entry in plannedNaturalMentions matching a document's targetSourceId, weave its exact mentionLabel naturally into that document's prose as an ordinary, matter-of-fact institutional detail — NEVER use bracketed schedules, footers, or cross-reference tags.`,
                  `RULES:`,
                  `- Set visualPromptIfPhoto, visualCaptionIfPhoto, and spokenScriptIfAudio to null on these 5 written items.`,
                  `- Include at least 1 KEY_INCULPATORY_PROOF and at least 1 KEY_EXCULPATORY_ANCHOR (or AMBIGUOUS_DUAL_USE) across DOC-101..DOC-105.`,
                  `- Use "AGREED_DISCLOSURE" on ~3-4 official items and "REQUIRES_WITNESS_AUTH" (with authenticatingSlots from ["ACCUSED","WITNESS_1","WITNESS_2","WITNESS_3"]) on ~1-2 items.`,
                  `- NEVER put secret truth labels, words like "red herring", or hidden answers inside public titles, summaries, provenanceSummary, or pages!`,
                  ...(prevHint ? [prevHint] : []),
                ].join('\n'),
                userPrompt: JSON.stringify({
                  blueprint: job!.blueprintDraft,
                  requestedExhibitIds: ['DOC-101', 'DOC-102', 'DOC-103', 'DOC-104', 'DOC-105'],
                  plannedNaturalMentions: batchAMentions,
                }),
              });

              const normalizedA = validateAndNormalizeDossierBatch(
                rawBatchA,
                ['DOC-101', 'DOC-102', 'DOC-103', 'DOC-104', 'DOC-105'],
                true
              );
              return { itemsA: normalizedA, costA: costUsd };
            },
          });

          if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;

          // If a unit-test mock returned a complete >=7-item bundle in one shot, finalize Stage 2 directly!
          if (itemsA.length >= 7) {
            const balancedSingle = ensureBalancedDossierRoles(itemsA);
            job = await updateJobStage(jobId, {
              dossierPartAItems: balancedSingle,
              dossierDraft: { items: balancedSingle },
              progressPercent: 52,
              checkpointsCompleted: Array.from(
                new Set([...job.checkpointsCompleted, 'COMPILING_EVIDENCE'])
              ),
              usageSummary: {
                ...job.usageSummary,
                llmCalls: job.usageSummary.llmCalls + 1,
                estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costA).toFixed(4)),
              },
            });
          } else {
            job = await updateJobStage(jobId, {
              dossierPartAItems: itemsA,
              progressPercent: 45,
              statusHeadline:
                'Core statements verified — compiling DOC-106 to DOC-109 (correspondence, visual plates & audio)…',
              usageSummary: {
                ...job.usageSummary,
                llmCalls: job.usageSummary.llmCalls + 1,
                estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costA).toFixed(4)),
              },
            });
          }
        }

        // Sub-Batch 2B: DOC-106 through DOC-109 (4 remaining items: secondary correspondence/red herring, 2 photos, 1 audio)
        if (!job.dossierDraft) {
          const partA = job.dossierPartAItems!;
          const batchBMentions = buildNeutralMentionDirectives([
            'DOC-106',
            'DOC-107',
            'DOC-108',
            'DOC-109',
          ]);
          const { itemsB, costB } = await runStageWithBoundedRecovery({
            jobId,
            stageLabel: 'disclosure bundle part 2 (DOC-106..DOC-109)',
            executeAttempt: async (_attempt, prevHint) => {
              const { parsed: rawBatchB, costUsd } = await llm.callJson<DossierDraft>({
                jobId,
                caseId,
                operation: 'umpire_stage2_dossier_part2',
                model: SERVER_CONFIG.models.umpireArchitectModel,
                maxTokens: 16_000,
                jsonSchema: DOSSIER_BATCH_JSON_SCHEMA,
                schemaName: 'umpire_dossier_batch_b',
                systemPrompt: [
                  `You are The Umpire compiling PART 2 (EXACTLY 4 ITEMS: DOC-106 through DOC-109) of the 9-item Evidentiary Dossier for "${job!.blueprintDraft!.caseTitle}".`,
                  `Ensure full timestamp, name, and causal continuity with DOC-101..DOC-105 summarized below.`,
                  `REQUIRED 4 ITEMS IN THIS BATCH:`,
                  `- DOC-106: Private Correspondence, Secondary Schedule/Receipt, or Plausible Red Herring (category "CORRESPONDENCE" or "LOGS_AND_RECORDS", trueRole "PLAUSIBLE_RED_HERRING" or "KEY_EXCULPATORY_ANCHOR").`,
                  `- DOC-107: Visual Exhibit Plate #1 (category "VISUAL_EXHIBITS", with non-null "visualPromptIfPhoto" describing ONLY objective camera-visible scene/object facts—no spoiler labels, no people's secret guilt!—and non-null "visualCaptionIfPhoto").`,
                  `- DOC-108: Visual Exhibit Plate #2 (category "VISUAL_EXHIBITS", with non-null "visualPromptIfPhoto" and non-null "visualCaptionIfPhoto").`,
                  `- DOC-109: Recorded Audio Exhibit (category "AUDIO_EXHIBITS", e.g. 20-second voicemail, intercom, or harbour/desk clip with verbatim transcript in "pages" AND non-null "spokenScriptIfAudio" of 2–4 spoken sentences).`,
                  `NATURAL WORLD DETAILS (MANDATORY):`,
                  `- For every entry in plannedNaturalMentions matching a document's targetSourceId, weave its exact mentionLabel naturally into that document's prose as an ordinary in-world detail — NEVER use bracketed schedules, footers, or cross-reference tags.`,
                  `RULES:`,
                  `- Ensure at least 1 item across the dossier has trueRole "PLAUSIBLE_RED_HERRING", and ensure balanced inculpatory vs exculpatory/dual-use support.`,
                  `- Mark ~1-2 contested items in this batch as "REQUIRES_WITNESS_AUTH" with authenticatingSlots from ["ACCUSED","WITNESS_1","WITNESS_2","WITNESS_3"].`,
                  `- NEVER put secret truth labels, words like "red herring", or hidden answers inside public titles, summaries, provenanceSummary, captions, or pages!`,
                  ...(prevHint ? [prevHint] : []),
                ].join('\n'),
                userPrompt: JSON.stringify({
                  blueprint: job!.blueprintDraft,
                  alreadyCompiledPart1Summaries: partA.map((a) => ({
                    evidenceId: a.evidenceId,
                    title: a.title,
                    category: a.category,
                    documentDate: a.documentDate,
                    trueRole: a.trueRole,
                    summary: a.summary,
                  })),
                  requestedExhibitIds: ['DOC-106', 'DOC-107', 'DOC-108', 'DOC-109'],
                  plannedNaturalMentions: batchBMentions,
                }),
              });

              const normalizedB = validateAndNormalizeDossierBatch(
                rawBatchB,
                ['DOC-106', 'DOC-107', 'DOC-108', 'DOC-109'],
                false
              );
              return { itemsB: normalizedB, costB: costUsd };
            },
          });

          if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;
          const mergedItems = ensureBalancedDossierRoles([...partA, ...itemsB]);
          job = await updateJobStage(jobId, {
            dossierDraft: { items: mergedItems },
            progressPercent: 54,
            checkpointsCompleted: Array.from(
              new Set([...job.checkpointsCompleted, 'COMPILING_EVIDENCE'])
            ),
            usageSummary: {
              ...job.usageSummary,
              llmCalls: job.usageSummary.llmCalls + 1,
              estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costB).toFixed(4)),
            },
          });
        }
      }

      // STAGE 3: GENERATING_MEDIA (Reuses already-generated items on retry!)
      if (!job.checkpointsCompleted.includes('GENERATING_MEDIA')) {
        job = await updateJobStage(jobId, {
          stage: 'GENERATING_MEDIA',
          progressPercent: 56,
          statusHeadline: 'Developing photographic exhibits & recorded audio evidence…',
        });

        const mediaMap = { ...job.generatedMediaMap };
        let newImages = 0;
        let newAudios = 0;

        const visualItems = job.dossierDraft!.items
          .filter((i) => i.category === 'VISUAL_EXHIBITS' || Boolean(i.visualPromptIfPhoto))
          .slice(0, 2);

        for (const vItem of visualItems) {
          if (mediaMap[vItem.evidenceId]?.imageUrl) continue;
          const asset = await generateScopedVisualAsset({
            caseId,
            jobId,
            exhibitCode: vItem.evidenceId,
            title: vItem.title,
            scopedFactualVisualPrompt:
              vItem.visualPromptIfPhoto || `${vItem.title}: ${vItem.summary}`,
            documentarySource: {
              evidenceId: vItem.evidenceId,
              title: vItem.title,
              category: vItem.category,
              documentDate: vItem.documentDate,
              sourceAttribution: vItem.sourceAttribution,
              provenanceSummary: vItem.provenanceSummary,
              visualPrompt: vItem.visualPromptIfPhoto,
              visualCaption: vItem.visualCaptionIfPhoto,
              pages: vItem.pages,
            },
            aspect: '1024x1024',
            skipExternalForUnitTest: options?.skipExternalMediaForTest,
          });
          mediaMap[vItem.evidenceId] = {
            ...mediaMap[vItem.evidenceId],
            imageUrl: asset.publicUrl,
          };
          if (asset.generatedLive) newImages += 1;
        }

        const audioItems = job.dossierDraft!.items
          .filter((i) => i.category === 'AUDIO_EXHIBITS' || Boolean(i.spokenScriptIfAudio))
          .slice(0, 1);

        for (const aItem of audioItems) {
          if (mediaMap[aItem.evidenceId]?.audioUrl) continue;
          const script =
            aItem.spokenScriptIfAudio || aItem.pages[0]?.body.slice(0, 450) || aItem.summary;
          const clip = await synthesizeSpokenClip({
            caseId,
            jobId,
            text: script,
            voiceRole: 'AUDIO_EXHIBIT',
            skipExternalForUnitTest: options?.skipExternalMediaForTest,
          });
          if (clip.publicUrl) {
            mediaMap[aItem.evidenceId] = {
              ...mediaMap[aItem.evidenceId],
              audioUrl: clip.publicUrl,
            };
            newAudios += 1;
          }
        }

        if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;
        job = await updateJobStage(jobId, {
          generatedMediaMap: mediaMap,
          checkpointsCompleted: [...job.checkpointsCompleted, 'GENERATING_MEDIA'],
          usageSummary: {
            ...job.usageSummary,
            imagesGenerated: job.usageSummary.imagesGenerated + newImages,
            audioClipsGenerated: job.usageSummary.audioClipsGenerated + newAudios,
            estimatedCostUsd: Number(
              (job.usageSummary.estimatedCostUsd + newImages * 0.04 + newAudios * 0.01).toFixed(4)
            ),
          },
        });
      }

      // Deterministic slot -> characterId & Verified TalkingAvatar casting
      const slotToCharId: Record<string, string> = {
        ACCUSED: 'char_accused',
        WITNESS_1: 'char_witness_1',
        WITNESS_2: 'char_witness_2',
        WITNESS_3: 'char_witness_3',
        OPPOSING_KC: 'char_opponent',
        JUDGE: 'char_judge',
      };

      const usedAvatars = new Set<string>();
      const usedVoices = new Set<string>();

      function pickAvatarAndVoice(
        presentation: 'FEMININE' | 'MASCULINE',
        style: 'PROFESSIONAL' | 'CASUAL'
      ) {
        const candidates = VERIFIED_TALKING_AVATARS.filter(
          (a) =>
            !usedAvatars.has(a.avatarId) &&
            a.presentation === presentation &&
            a.style === style
        );
        const fallbackCandidates = VERIFIED_TALKING_AVATARS.filter(
          (a) => !usedAvatars.has(a.avatarId) && a.presentation === presentation
        );
        const anyRemaining = VERIFIED_TALKING_AVATARS.filter((a) => !usedAvatars.has(a.avatarId));
        const chosen = candidates[0] || fallbackCandidates[0] || anyRemaining[0] || VERIFIED_TALKING_AVATARS[0]!;
        usedAvatars.add(chosen.avatarId);
        const voice =
          chosen.preferredVoices.find((v) => !usedVoices.has(v)) ||
          chosen.preferredVoices[0] ||
          'marin';
        usedVoices.add(voice);
        return { avatar: chosen, voiceId: voice };
      }

      const previouslyUsedPortraitIds = new Set<string>();
      try {
        const priorCases = await casesRepo.listAll();
        for (const pc of priorCases) {
          if (pc.caseId === caseId) continue;
          for (const member of pc.cast || []) {
            const url = member.avatarConfig?.posterUrl || member.avatarConfig?.fallbackPortraitUrl;
            const m = url?.match(/\/portraits\/([a-z0-9_]+)\.jpg/i);
            if (m?.[1]) previouslyUsedPortraitIds.add(m[1]);
          }
        }
      } catch {
        // Non-fatal if history listing unavailable in isolated unit tests
      }

      const usedStockPortraits = new Set<string>();
      const castProfiles: CharacterPublicProfile[] = job.blueprintDraft!.castDraft.map((cd, idx) => {
        const characterId = slotToCharId[cd.slot] || `char_${cd.slot.toLowerCase()}`;
        const pres: 'FEMININE' | 'MASCULINE' =
          cd.presentation === 'FEMININE' ? 'FEMININE' : 'MASCULINE';
        const { avatar, voiceId } = pickAvatarAndVoice(
          pres,
          cd.style === 'CASUAL' ? 'CASUAL' : 'PROFESSIONAL'
        );
        const stockPortrait = pickStockPortraitForCharacter({
          courtRole: cd.courtRole,
          presentation: pres,
          ageRange: cd.ageRange,
          usedPortraitIds: usedStockPortraits,
          previouslyUsedPortraitIds,
          seedHashIndex:
            crypto.createHash('sha256').update(`${caseId}:${characterId}`).digest()[0]! + idx,
        });

        let canInterviewPreTrial = false;
        let preTrialAccessReason = '';
        let canCallAtTrial = false;

        if (cd.courtRole === 'CLIENT_ACCUSED') {
          canCallAtTrial = true;
          if (seed.playerRole === 'DEFENCE') {
            canInterviewPreTrial = true;
            preTrialAccessReason = 'Confidential Defence Client Privilege (Assize Code § 6).';
          } else {
            canInterviewPreTrial = false;
            preTrialAccessReason =
              'Crown Counsel may not privately interview the Accused pre-trial (Assize Code § 6).';
          }
        } else if (
          cd.courtRole === 'PROSECUTION_WITNESS' ||
          cd.courtRole === 'DEFENCE_WITNESS' ||
          cd.courtRole === 'NEUTRAL_EXPERT_OR_WITNESS'
        ) {
          canCallAtTrial = true;
          canInterviewPreTrial = true;
          preTrialAccessReason = 'Disclosed witness available for formal pre-trial questioning.';
        } else if (cd.courtRole === 'OPPOSING_COUNSEL') {
          preTrialAccessReason = 'Opposing Counsel is an advocate, not a witness.';
        } else {
          preTrialAccessReason = 'Ex parte judicial contact is strictly prohibited.';
        }

        const framingStyle: CharacterPublicProfile['avatarConfig']['framingStyle'] =
          cd.courtRole === 'PRESIDING_JUDGE'
            ? 'JUDICIAL_BENCH'
            : cd.courtRole === 'OPPOSING_COUNSEL'
              ? 'COUNSEL_BENCH'
              : 'WITNESS_BOX';

        return {
          characterId,
          fullName: cd.fullName,
          titleOrOccupation: cd.titleOrOccupation,
          ageRange: cd.ageRange,
          courtRole: cd.courtRole,
          calledBy: cd.calledBy,
          publicBio: cd.publicBio,
          demeanorSummary: cd.demeanorSummary,
          canInterviewPreTrial,
          preTrialAccessReason,
          canCallAtTrial,
          avatarConfig: {
            avatarId: avatar.avatarId,
            displayName: cd.fullName,
            lookDescription: stockPortrait.description,
            posterUrl: stockPortrait.url,
            fallbackPortraitUrl: stockPortrait.url,
            voiceId,
            framingStyle,
          },
        };
      });

      for (const cp of castProfiles) {
        const fishPreset = resolveFishLive3VoiceForCharacter(cp, castProfiles, caseId);
        cp.avatarConfig.fishVoiceReferenceId = fishPreset.referenceId;
        cp.avatarConfig.fishVoiceName = fishPreset.name;
      }

      // STAGE 4: CASTING_PERSONAS_AND_AVATARS
      if (!job.personasDraft) {
        job = await updateJobStage(jobId, {
          stage: 'CASTING_PERSONAS_AND_AVATARS',
          progressPercent: 76,
          statusHeadline: 'Projecting isolated witness memories, motives & British courtroom voices…',
        });

        const witnessCast = castProfiles.filter((c) => c.canCallAtTrial);
        const plannedWitnessMentions = buildNeutralMentionDirectives(
          witnessCast.map((w) => w.characterId)
        );
        const { personaWrap, costStage4 } = await runStageWithBoundedRecovery({
          jobId,
          stageLabel: 'scoped witness personas',
          executeAttempt: async (_attempt, prevHint) => {
            const { parsed, costUsd } = await llm.callJson<{
              personas: Array<
                Omit<PersonaScopedKnowledge, 'caseId' | 'voiceId' | 'avatarId' | 'dynamicState'>
              >;
            }>({
              jobId,
              caseId,
              operation: 'umpire_stage4_scoped_personas',
              model: SERVER_CONFIG.models.umpireArchitectModel,
              maxTokens: 16_000,
              jsonSchema: PERSONAS_JSON_SCHEMA,
              schemaName: 'umpire_personas',
              systemPrompt: [
                `You are The Umpire projecting INDIVIDUALIZED SCOPED KNOWLEDGE PROFILES for each callable witness/accused in "${job!.blueprintDraft!.caseTitle}".`,
                `CRITICAL EPISTEMIC ISOLATION & STRUCTURED PROFILE RULES:`,
                `- Each character ONLY knows what they personally saw, did, heard second-hand, or reasonably inferred.`,
                `- STATEMENT CONSISTENCY: Carefully read every WITNESS_STATEMENTS, FORENSIC_AND_TECHNICAL, and LOGS_AND_RECORDS item in dossierFull below. Every detail a character personally signed or compiled in their statement MUST be reflected in their profile — either as a certain fact in verifiedPersonalObservations, an honestMistakesInRecollection (if mistakenly recalled), or a deliberateConcealmentsOrLies coverStory (if intentionally false). Never let a witness accidentally forget paragraphs of their own signed statement!`,
                `- NATURAL WORLD MENTIONS: For every entry in plannedWitnessMentions matching a witness's characterId, weave its exact mentionLabel naturally into that witness's verifiedPersonalObservations or hearsayOrThingsToldByOthers as an ordinary personal memory they can mention when questioned.`,
                `- STRUCTURED RESISTANCE: Populate verifiedPersonalObservations (certain bedrock facts they will NOT abandon under repeated/leading questions), genuineMemoryGapsAndBlindSpots (things they are uncertain about or could not know), honestMistakesInRecollection (mistaken beliefs they defend until confronted with concrete contradictory evidence), hearsayOrThingsToldByOthers, and deliberateConcealmentsOrLies (with specific pressureOrEvidenceThatShiftsThem conditions).`,
                `- SPEECH CADENCE: Give each character a vivid, natural British/New Albion speaking cadence and varied verbal mannerisms, avoiding repetitive single-word turn openers like "Yeah" or "Yeah, no".`,
                ...(prevHint ? [prevHint] : []),
              ].join('\n'),
              userPrompt: JSON.stringify({
                blueprint: job!.blueprintDraft,
                dossierFull: job!.dossierDraft!.items.map((i) => ({
                  evidenceId: i.evidenceId,
                  title: i.title,
                  category: i.category,
                  sourceAttribution: i.sourceAttribution,
                  documentDate: i.documentDate,
                  summary: i.summary,
                  fullText: (i.pages || []).map((p) => p.body).join('\n\n'),
                })),
                targetParticipants: witnessCast.map((w) => ({
                  characterId: w.characterId,
                  fullName: w.fullName,
                  titleOrOccupation: w.titleOrOccupation,
                  courtRole: w.courtRole,
                  demeanorSummary: w.demeanorSummary,
                })),
                plannedWitnessMentions,
              }),
            });
            if (!parsed || !Array.isArray(parsed.personas)) {
              throw new Error('Stage 4 did not return a valid personas array.');
            }
            return { personaWrap: parsed, costStage4: costUsd };
          },
        });

        const personasDraft: PersonaScopedKnowledge[] = witnessCast.map((w) => {
          const found = personaWrap.personas.find((p) => p.characterId === w.characterId);
          return {
            caseId,
            characterId: w.characterId,
            fullName: w.fullName,
            titleOrOccupation: w.titleOrOccupation,
            courtRole: w.courtRole as PersonaScopedKnowledge['courtRole'],
            voiceId: w.avatarConfig.voiceId,
            avatarId: w.avatarConfig.avatarId,
            speechStyleAndCadence:
              found?.speechStyleAndCadence || `Natural, articulate ${w.titleOrOccupation} cadence.`,
            temperamentAndTriggers: found?.temperamentAndTriggers || w.demeanorSummary,
            personalStakesAndIncentives:
              found?.personalStakesAndIncentives || 'Protecting professional standing and reputation.',
            verifiedPersonalObservations:
              found?.verifiedPersonalObservations?.length && found.verifiedPersonalObservations.length >= 2
                ? found.verifiedPersonalObservations
                : [
                    `Present during routine duties connected to ${job!.blueprintDraft!.locationSummary}.`,
                    `Reviewed personal involvement following the ${job!.blueprintDraft!.incidentDate} incident.`,
                  ],
            hearsayOrThingsToldByOthers: found?.hearsayOrThingsToldByOthers || [],
            subjectiveBeliefsAndAssumptions: found?.subjectiveBeliefsAndAssumptions || [],
            genuineMemoryGapsAndBlindSpots:
              found?.genuineMemoryGapsAndBlindSpots?.length
                ? found.genuineMemoryGapsAndBlindSpots
                : ['No personal sight of events occurring in closed rooms outside their presence.'],
            honestMistakesInRecollection: found?.honestMistakesInRecollection || [],
            deliberateConcealmentsOrLies: found?.deliberateConcealmentsOrLies || [],
            knownEvidenceIds: (found?.knownEvidenceIds || []).filter((eid) =>
              job!.dossierDraft!.items.some((d) => d.evidenceId === eid)
            ),
            dynamicState: {
              trustInPlayer: w.courtRole === 'CLIENT_ACCUSED' ? 65 : 45,
              stressLevel: 38,
              defensiveness: w.courtRole === 'PROSECUTION_WITNESS' ? 52 : 35,
              confrontedWithEvidenceIds: [],
              priorStatementsSummary: [],
            },
          };
        });

        if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;
        job = await updateJobStage(jobId, {
          personasDraft,
          checkpointsCompleted: Array.from(
            new Set([...job.checkpointsCompleted, 'CASTING_PERSONAS_AND_AVATARS'])
          ),
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costStage4).toFixed(4)),
          },
        });
      }

      // STAGE 5: CONFIGURING_COURT_AND_TUTOR
      // Notice: Opposing Counsel's brief is synthesized STRICTLY from public disclosed items —
      // NEVER passing CanonicalTruthPrivate!
      const opposingRole: AdvocateRole = seed.playerRole === 'DEFENCE' ? 'PROSECUTION' : 'DEFENCE';
      const opponentProfile =
        castProfiles.find((c) => c.courtRole === 'OPPOSING_COUNSEL') || castProfiles[0]!;

      if (!job.opposingDraft) {
        job = await updateJobStage(jobId, {
          stage: 'CONFIGURING_COURT_AND_TUTOR',
          progressPercent: 89,
          statusHeadline: 'Briefing independent opposing counsel & courtroom rules boundaries…',
        });

        const publicDisclosedOnly = (job.dossierDraft!.items || []).map((item) => ({
          evidenceId: item.evidenceId,
          title: item.title,
          category: item.category,
          authenticityRequirement: item.authenticityRequirement,
          summary: item.summary,
          excerpt: (item.pages || []).map((p) => p.body).join(' ').slice(0, 650),
        }));

        const { oppRaw, costStage5 } = await runStageWithBoundedRecovery({
          jobId,
          stageLabel: 'opposing counsel brief',
          executeAttempt: async (_attempt, prevHint) => {
            const { parsed, costUsd } = await llm.callJson<unknown>({
              jobId,
              caseId,
              operation: 'umpire_stage5_blind_opponent_brief',
              model: SERVER_CONFIG.models.umpireFastModel,
              maxTokens: 6_000,
              jsonSchema: OPPOSING_BRIEF_JSON_SCHEMA,
              schemaName: 'umpire_opposing_brief',
              systemPrompt: [
                `You are ${opponentProfile.fullName}, ${opposingRole} Counsel in "${job!.blueprintDraft!.caseTitle}".`,
                `You have NO access to hidden truth—only the Disclosed Bundle below. Prepare a sharp, fair, strategic ${opposingRole} trial plan.`,
                ...(prevHint ? [prevHint] : []),
              ].join('\n'),
              userPrompt: JSON.stringify({
                caseTitle: job!.blueprintDraft!.caseTitle,
                indictmentCharge: job!.blueprintDraft!.indictmentCharge,
                statutoryElementsToProve: job!.blueprintDraft!.statutoryElementsToProve,
                yourRole: opposingRole,
                cast: castProfiles
                  .filter((c) => c.canCallAtTrial)
                  .map((c) => ({
                    characterId: c.characterId,
                    fullName: c.fullName,
                    courtRole: c.courtRole,
                    calledBy: c.calledBy,
                  })),
                disclosedBundle: publicDisclosedOnly,
              }),
            });
            const validatedOpp = validateAndNormalizeOpposingBriefRaw(parsed);
            return { oppRaw: validatedOpp, costStage5: costUsd };
          },
        });

        const opposingDraft: OpposingCounselPrivateBrief = {
          caseId,
          characterId: opponentProfile.characterId,
          fullName: opponentProfile.fullName,
          role: opposingRole,
          voiceId: opponentProfile.avatarConfig.voiceId,
          avatarId: opponentProfile.avatarConfig.avatarId,
          advocacyStyle: oppRaw.advocacyStyle || opponentProfile.demeanorSummary,
          caseTheoryFromDisclosedFile: oppRaw.caseTheoryFromDisclosedFile,
          priorityExhibitsToTender: (oppRaw.priorityExhibitsToTender || []).filter((eid) =>
            (job!.dossierDraft!.items || []).some((d) => d.evidenceId === eid)
          ),
          plannedCrossExaminationAngles: oppRaw.plannedCrossExaminationAngles || [],
          exhibitsToChallengeIfOpponentTenders: oppRaw.exhibitsToChallengeIfOpponentTenders || [],
        };

        job = await updateJobStage(jobId, {
          opposingDraft,
          checkpointsCompleted: Array.from(
            new Set([...job.checkpointsCompleted, 'CONFIGURING_COURT_AND_TUTOR'])
          ),
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costStage5).toFixed(4)),
          },
        });
      }

      // STAGE 6: VALIDATING_INTEGRITY & SEALING DOMAINS
      job = await updateJobStage(jobId, {
        stage: 'VALIDATING_INTEGRITY',
        progressPercent: 96,
        statusHeadline: 'Auditing timeline causality, witness boundaries & blind-judge isolation…',
      });

      const bp = job.blueprintDraft!;
      const dd = job.dossierDraft!;

      // Assemble public dossier items (stripping trueRole, linkedFactIds, hiddenExplanation!)
      const publicDossier: EvidenceItemPublic[] = (dd.items || []).map((item) => {
        const media = job!.generatedMediaMap[item.evidenceId] || {};
        const authCharIds = (item.authenticatingSlots || [])
          .map((s) => slotToCharId[s] || s)
          .filter((cid) => castProfiles.some((c) => c.characterId === cid));
        const rawPages =
          Array.isArray(item.pages) && item.pages.length > 0
            ? item.pages
            : [{ pageNumber: 1, heading: item.title, body: item.summary || 'Official record extract.' }];

        return {
          evidenceId: item.evidenceId,
          title: item.title,
          category: item.category,
          sourceAttribution: item.sourceAttribution,
          documentDate: item.documentDate,
          receivedStage: 'INITIAL_DISCLOSURE',
          provenanceSummary: item.provenanceSummary,
          authenticityRequirement:
            item.authenticityRequirement === 'REQUIRES_WITNESS_AUTH' && authCharIds.length > 0
              ? 'REQUIRES_WITNESS_AUTH'
              : 'AGREED_DISCLOSURE',
          authenticatingCharacterIds: authCharIds,
          summary: item.summary,
          pages: rawPages.map((p, idx) => ({
            pageNumber: p.pageNumber || idx + 1,
            heading: p.heading,
            body: p.body || item.summary || 'Record extract.',
          })),
          ...(media.imageUrl
            ? {
                imageUrl: media.imageUrl,
                imageAlt: item.visualCaptionIfPhoto || item.title,
                imageCaption: item.visualCaptionIfPhoto || `${item.evidenceId}: ${item.title}`,
              }
            : {}),
          ...(media.audioUrl ? { audioUrl: media.audioUrl } : {}),
          exhibitStatus: 'DISCLOSED_FILE',
        };
      });

      const culpritCharId =
        bp.actualCulpritRoleSlot === 'NO_CRIME_OR_ACCIDENT'
          ? 'NO_CRIME_ACCIDENT'
          : slotToCharId[bp.actualCulpritRoleSlot] || 'char_accused';

      const normalizedActualAct: CanonicalTruthPrivate['actualAccusedDidCommitChargedAct'] =
        (bp.actualAccusedDidCommitChargedAct as string) === 'PARTIAL_OR_DIFFERENT_ACT'
          ? 'PARTIAL_LESSER_OR_DIFFERENT_ACT'
          : bp.actualAccusedDidCommitChargedAct;

      const factIdsSet = new Set((bp.canonicalFacts || []).map((f) => f.factId));
      const truthWithoutHash: Omit<CanonicalTruthPrivate, 'truthHash' | 'sealedAt'> = {
        caseId,
        schemaVersion: 1,
        archetypeId: `${seed.domain.domainId}:${seed.topology.topologyId}`,
        actualAccusedDidCommitChargedAct: normalizedActualAct,
        actualCulpritCharacterId: culpritCharId,
        objectiveSummaryOfWhatReallyHappened: bp.objectiveSummaryOfWhatReallyHappened,
        hiddenMotiveExplanation: bp.hiddenMotiveExplanation,
        canonicalTimeline: (bp.canonicalTimeline || []).map((te, idx) => ({
          eventId: te.eventId || `te_${idx + 1}`,
          inWorldTimestamp: te.inWorldTimestamp,
          location: te.location,
          actorIds: (te.actorIds || []).map((a) => slotToCharId[a] || a),
          objectiveDescription: te.objectiveDescription,
          observableTracesLeft: te.observableTracesLeft || [],
          isDisputedAtTrial: Boolean(te.isDisputedAtTrial),
        })),
        canonicalFacts: (bp.canonicalFacts || []).map((cf, idx) => {
          const fid = cf.factId || `f_${idx + 1}`;
          const supporting = (dd.items || [])
            .filter((it) => (it.linkedFactIds || []).includes(fid))
            .map((it) => it.evidenceId);
          return {
            factId: fid,
            statement: cf.statement,
            certaintyInWorld: cf.certaintyInWorld || 'ESTABLISHED_TRUE',
            supportingEvidenceIds:
              supporting.length > 0 ? supporting : [publicDossier[0]!.evidenceId],
            ...(cf.misleadingApparentInference
              ? { misleadingApparentInference: cf.misleadingApparentInference }
              : {}),
          };
        }),
        evidenceTruthLinks: (dd.items || []).map((it) => ({
          evidenceId: it.evidenceId,
          trueRole: it.trueRole || 'CORROBORATING_CONTEXT',
          linkedFactIds: (it.linkedFactIds || []).filter((fid) => factIdsSet.has(fid)),
          hiddenExplanation: it.hiddenExplanation || 'Contextual case record.',
        })),
        intendedProsecutionTheory: bp.intendedProsecutionTheory,
        intendedDefenceTheory: bp.intendedDefenceTheory,
        whyReasonableDoubtOrConvictionCanGoEitherWay:
          bp.whyReasonableDoubtOrConvictionCanGoEitherWay,
      };

      const previewHash = computeCanonicalTruthHash(truthWithoutHash);
      const previewTruth: CanonicalTruthPrivate = {
        ...truthWithoutHash,
        truthHash: previewHash,
        sealedAt: new Date().toISOString(),
      };

      const nowIso = new Date().toISOString();
      const casePublic: CasePublic = {
        caseId,
        caseReferenceCode: computeCaseReferenceCode(caseId),
        thinkingProvider: resolveCaseThinkingProvider(job),
        caseNumberForPlayer: job.caseNumberForPlayer,
        isGuidedTutorial: job.isGuidedTutorial,
        isReplayMode: false,
        fictionalDisclaimer:
          'Fictional proceeding before the High Court of Assize of New Albion. All persons, statutes, and records are works of fiction.',
        jurisdictionName: 'Commonwealth of New Albion',
        courtDivision: 'High Court of Assize — Old St. Jude’s Sessions House',
        caseTitle: bp.caseTitle,
        indictmentCharge: bp.indictmentCharge,
        statutoryElementsToProve: bp.statutoryElementsToProve,
        incidentDate: bp.incidentDate,
        locationSummary: bp.locationSummary,
        playerRole: seed.playerRole,
        opposingRole,
        burdenOfProofSummary:
          'Counsel for the Crown must prove every statutory element so the Presiding Judge is Sure Upon the Admitted Record (Assize Code § 1).',
        roleObjectives:
          seed.playerRole === 'DEFENCE' ? bp.defenceObjectives : bp.prosecutionObjectives,
        clientBriefing:
          seed.playerRole === 'DEFENCE'
            ? bp.clientBriefingForDefence
            : bp.clientBriefingForProsecution,
        difficultyLabel:
          job.difficulty === 'KC'
            ? 'SILK_COMPLEX'
            : job.difficulty === 'APPRENTICE' || job.isGuidedTutorial
              ? 'APPRENTICESHIP'
              : 'ASSIZE_STANDARD',
        difficulty: job.difficulty || (job.isGuidedTutorial ? 'APPRENTICE' : 'BARRISTER'),
        crimeCategory: job.crimeCategory || seed.crimeCategorySeed?.category || 'SURPRISE_ME',
        requestAllowanceTotal:
          DIFFICULTY_REQUEST_ALLOWANCES[
            job.difficulty || (job.isGuidedTutorial ? 'APPRENTICE' : 'BARRISTER')
          ],
        requestsUsed: 0,
        investigativeLeads: [],
        clerkRequests: [],
        truthHashCommitment: previewHash,
        currentStage: 'BRIEFING',
        activeWitnessId: null,
        activeExaminationMode: null,
        activeTurnOwner: 'PLAYER',
        pendingObjection: null,
        openingDeliveredByPlayer: false,
        openingDeliveredByOpponent: false,
        closingDeliveredByPlayer: false,
        closingDeliveredByOpponent: false,
        cast: castProfiles,
        dossier: publicDossier,
        interviews: [],
        courtTranscript: [],
        courtEvents: [
          {
            eventId: `evt_${crypto.randomBytes(5).toString('hex')}`,
            sequenceNumber: 1,
            timestamp: nowIso,
            stage: 'BRIEFING',
            eventType: 'STAGE_CHANGED',
            actorName: 'Umpire & Clerk of Assize',
            summary: `Brief sealed and delivered to ${seed.playerRole} Chambers (Commitment ${previewHash.slice(0, 12)}…).`,
          },
        ],
        notebook: {
          caseTheorySummary: '',
          closingPrepNotes: '',
          readEvidenceIds: [],
          bookmarkedEvidenceIds: [],
          annotations: [],
          timelineEntries: [],
          argumentGroups: [],
        },
        hints: {
          isGuidedTutorialCase: job.isGuidedTutorial,
          tutorialOptedOut: false,
          maxConsultations: job.isGuidedTutorial ? 0 : 3,
          remainingConsultations: job.isGuidedTutorial ? 0 : 3,
          activeConsultationId: null,
          consultations: [],
          completedTutorialCheckpoints: ['BRIEF_DELIVERED'],
          latestProceduralTip: job.isGuidedTutorial
            ? 'Welcome to Chambers, Counsel. I am the Senior Clerk Referee. I will guide you step-by-step through this first brief—from inspecting the disclosure bundle and interviewing witnesses to arguing before the blind Bench.'
            : 'Three optional investigative consultations are available during Case Preparation. Procedural rules guidance remains freely available.',
        },
        verdict: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const validation = validateCompiledCasePackage({
        truth: previewTruth,
        casePublic,
        personas: job.personasDraft!,
        opposingBrief: job.opposingDraft!,
      });

      if (!validation.valid) {
        throw new Error(
          `Pre-publication validation rejected compiled case: ${validation.errors.join(' | ')}`
        );
      }

      // Persist across physically separated security domains (idempotent on Stage 6 checkpoint retry)!
      const sealedTruth = await truthVault.sealCanonicalTruth(truthWithoutHash);
      casePublic.truthHashCommitment = sealedTruth.truthHash;

      for (const persona of job.personasDraft!) {
        await truthVault.savePersonaKnowledge(persona);
      }
      await truthVault.saveOpposingBrief(job.opposingDraft!);

      // Finalize hidden witness portraits & British voices against the full cast without collisions
      const requestAllowanceTotal = casePublic.requestAllowanceTotal ?? 8;
      const usedPortraitIds = new Set<string>(
        casePublic.cast
          .map((m) => m.avatarConfig.fallbackPortraitUrl.match(/\/portraits\/([^/.]+)/)?.[1] || '')
          .filter(Boolean)
      );
      const VALID_TRUE_ROLES_STAGE6 = new Set([
        'KEY_INCULPATORY_PROOF',
        'KEY_EXCULPATORY_ANCHOR',
        'PLAUSIBLE_RED_HERRING',
        'AMBIGUOUS_DUAL_USE',
        'CORROBORATING_CONTEXT',
      ]);
      const finalizedVaultItems: HiddenEvidenceVaultItem[] = (job.hiddenVaultDraft || []).map(
        (rawItem, idx) => {
          const item: HiddenEvidenceVaultItem = {
            ...rawItem,
            trueRole:
              typeof rawItem.trueRole === 'string' && VALID_TRUE_ROLES_STAGE6.has(rawItem.trueRole)
                ? rawItem.trueRole
                : rawItem.category === 'MATERIAL'
                  ? 'CORROBORATING_CONTEXT'
                  : undefined,
          };
          if (item.targetKind === 'WITNESS' && item.prewrittenWitnessProfile) {
            const prof = structuredClone(
              item.prewrittenWitnessProfile
            ) as unknown as CharacterPublicProfile;
            if (!prof.avatarConfig?.posterUrl || prof.avatarConfig.avatarId === 'PENDING_PORTRAIT') {
              const presentation =
                prof.avatarConfig?.voiceId === 'ash' ? 'MASCULINE' : 'FEMININE';
              const portrait = pickStockPortraitForCharacter({
                courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
                presentation,
                ageRange: prof.ageRange || '40s',
                usedPortraitIds,
                seedHashIndex: idx + 17,
              });
              usedPortraitIds.add(portrait.portraitId);
              prof.avatarConfig = {
                ...prof.avatarConfig,
                avatarId: portrait.portraitId,
                lookDescription: portrait.description,
                posterUrl: portrait.url,
                fallbackPortraitUrl: portrait.url,
              };
            }
            const voicePick = resolveFishLive3VoiceForCharacter(prof, casePublic.cast);
            prof.avatarConfig.fishVoiceReferenceId = voicePick.referenceId;
            prof.avatarConfig.fishVoiceName = voicePick.name;
            if (item.prewrittenWitnessPersona) {
              item.prewrittenWitnessPersona.avatarId = prof.avatarConfig.avatarId;
              item.prewrittenWitnessPersona.voiceId = prof.avatarConfig.voiceId;
            }
            return {
              ...item,
              prewrittenWitnessProfile: prof as unknown as Record<string, unknown>,
            };
          }
          return item;
        }
      );

      const draftVault: HiddenEvidenceVault = {
        caseId,
        schemaVersion: 1,
        items: finalizedVaultItems,
        scorableFactsVerified: false,
        uncluedFactIdsExcluded: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // A clue only counts if the player can reach it: Crown Counsel cannot interview the Accused.
      const accessibleStartingPersonas = job.personasDraft!.filter(
        (p) => seed.playerRole !== 'PROSECUTION' || p.courtRole !== 'CLIENT_ACCUSED'
      );

      // B19 & B26 (Review 2 Items 1 & 2): Verify clues & discoverable lead counts across ALL kinds!
      let clueReport = verifyHiddenEvidenceCluesAndScorableFacts({
        truth: sealedTruth,
        startingDossier: casePublic.dossier,
        startingPersonas: accessibleStartingPersonas,
        hiddenVault: draftVault,
        requestAllowance: requestAllowanceTotal,
      });

      // Review 2 Item 1: If any planned dossier item (of ANY kind: MATERIAL, INCIDENTAL, or UNAVAILABLE)
      // was omitted from its target starting document, naturally rewrite that document's prose (NEVER a
      // bracketed "[Disclosure Schedule Cross-Reference: ...]" footer!) and re-verify.
      if (clueReport.uncluedAllItemIds.length > 0) {
        const missingByDocId = new Map<string, Array<{ mentionLabel: string; naturalContext: string }>>();
        for (const missingId of clueReport.uncluedAllItemIds) {
          const item = draftVault.items.find((i) => i.itemId === missingId);
          if (!item) continue;
          const docLoc = item.clueLocations.find((l) => l.sourceType === 'DOSSIER');
          if (!docLoc) continue;
          const targetDoc = casePublic.dossier.find((d) => d.evidenceId === docLoc.sourceId);
          if (!targetDoc) continue;
          const list = missingByDocId.get(targetDoc.evidenceId) || [];
          list.push({
            mentionLabel: item.canonicalLabel,
            naturalContext: docLoc.clueExcerpt,
          });
          missingByDocId.set(targetDoc.evidenceId, list);
        }

        for (const [docId, missingMentions] of missingByDocId.entries()) {
          const targetDoc = casePublic.dossier.find((d) => d.evidenceId === docId);
          if (!targetDoc || targetDoc.pages.length === 0) continue;
          try {
            const rewriteRes = await llm.callJson<{
              pages: Array<{ pageNumber?: number; heading?: string; body: string }>;
            }>({
              jobId,
              caseId,
              operation: 'UMPIRE_STAGE_2_NATURAL_CLUE_REWRITE',
              model: SERVER_CONFIG.models.umpireArchitectModel,
              maxTokens: 6_000,
              schemaName: 'umpire_natural_doc_rewrite',
              systemPrompt: [
                `You are revising one in-world institutional document (${docId}: "${targetDoc.title}") so that it naturally mentions each ordinary detail in missingMentions within its normal prose.`,
                `RULES:`,
                `- Preserve all existing facts, timestamps, names, and institutional tone.`,
                `- Weave every mentionLabel in seamlessly as an ordinary passing detail — NEVER add bracketed tags, "Disclosure Schedule", "Cross-Reference", or footers.`,
                `- Return ONLY valid JSON: { "pages": [{ "pageNumber": 1, "heading": "...", "body": "..." }] }.`,
              ].join('\n'),
              userPrompt: JSON.stringify({
                evidenceId: targetDoc.evidenceId,
                title: targetDoc.title,
                existingPages: targetDoc.pages,
                missingMentions,
              }),
            });
            if (Array.isArray(rewriteRes.parsed?.pages) && rewriteRes.parsed.pages.length > 0) {
              const validPages = rewriteRes.parsed.pages
                .map((p, idx) => ({
                  pageNumber: p.pageNumber || idx + 1,
                  heading: String(p.heading || targetDoc.pages[idx]?.heading || targetDoc.title).trim(),
                  body: String(p.body || '').trim(),
                }))
                .filter((p) => p.body.length >= 40);
              if (validPages.length > 0) {
                targetDoc.pages = validPages;
              }
            }
          } catch {
            // If natural rewrite fails, leave document untouched and let strict verification reject the case if needed.
          }
        }

        clueReport = verifyHiddenEvidenceCluesAndScorableFacts({
          truth: sealedTruth,
          startingDossier: casePublic.dossier,
          startingPersonas: accessibleStartingPersonas,
          hiddenVault: draftVault,
          requestAllowance: requestAllowanceTotal,
        });
      }

      // Any mention still missing (left out of a witness's memories, or not woven into its document)
      // is given to an interviewable witness as an ordinary memory. This needs no AI call, so a
      // forgotten mention can never leave a paid-for compilation permanently unable to finish.
      if (clueReport.uncluedAllItemIds.length > 0) {
        const repairedPersonas = placeMissingMentionsWithWitnesses({
          missingItemIds: clueReport.uncluedAllItemIds,
          items: draftVault.items,
          personas: accessibleStartingPersonas,
        });
        for (const persona of repairedPersonas) {
          await truthVault.savePersonaKnowledge(persona);
        }
        clueReport = verifyHiddenEvidenceCluesAndScorableFacts({
          truth: sealedTruth,
          startingDossier: casePublic.dossier,
          startingPersonas: accessibleStartingPersonas,
          hiddenVault: draftVault,
          requestAllowance: requestAllowanceTotal,
        });
      }

      const fatalClueIssues = clueReport.issues.filter((i) => i.kind !== 'UNCLUED_SCORABLE_FACT');
      if (fatalClueIssues.length > 0 || clueReport.verifiedFactIds.length === 0) {
        throw new Error(
          `Hidden evidence verification rejected compiled case: ${clueReport.issues.map((i) => i.detail).join(' | ')}`
        );
      }

      draftVault.scorableFactsVerified = clueReport.uncluedFactIds.length === 0;
      draftVault.uncluedFactIdsExcluded = clueReport.uncluedFactIds;
      const savedHiddenVault = await truthVault.saveHiddenEvidenceVault(draftVault);
      // Item 2: At case start (0 opened documents, 0 interviews), investigativeLeads starts empty;
      // leads surface only as the player opens documents or hears witnesses mention them!
      casePublic.investigativeLeads = extractInvestigativeLeadsFromCase({
        casePublic,
        hiddenVault: savedHiddenVault,
      });

      await casesRepo.put(caseId, casePublic);

      const accusedProfile = castProfiles.find((c) => c.courtRole === 'CLIENT_ACCUSED');
      await diversity.recordFingerprint(
        {
          caseId,
          playerId: job.playerId,
          domainId: seed.domain.domainId,
          topologyId: seed.topology.topologyId,
          playerRole: seed.playerRole,
          caseTitle: casePublic.caseTitle,
          accusedName: accusedProfile?.fullName || casePublic.caseTitle,
          truthHash: sealedTruth.truthHash,
          createdAt: nowIso,
        },
        seed.crimeCategorySeed
          ? {
              crimeCategory: seed.crimeCategorySeed.category,
              setting: seed.crimeCategorySeed.setting,
              culpritArchetype: seed.crimeCategorySeed.culpritArchetype,
              truthOutcome: seed.truthOutcomeTarget || 'ACTUALLY_INNOCENT',
              decidingEvidenceType: seed.crimeCategorySeed.decidingEvidenceType,
            }
          : undefined
      );

      await updateJobStage(jobId, {
        stage: 'READY',
        progressPercent: 100,
        statusHeadline: `Brief ready: ${casePublic.caseTitle} (${seed.playerRole})`,
        readyCaseId: caseId,
        completedAt: new Date().toISOString(),
        checkpointsCompleted: [...job.checkpointsCompleted, 'VALIDATING_INTEGRITY'],
      });
    } catch (err) {
      await updateJobStage(jobId, {
        stage: 'FAILED',
        statusHeadline: 'Compilation paused — review issue or retry from last checkpoint',
        errorMessage: err instanceof Error ? err.message : String(err),
        canRetry: true,
      }).catch(() => undefined);
    } finally {
      runningJobPromises.delete(jobId);
    }
  }

  return {
    /**
     * Initiates a genuinely fresh background Umpire case compilation job.
     * Prevents duplicate concurrent jobs per player (double-tap / refresh safe!).
     */
    async startNewGameCompilation(params: {
      playerId: string;
      requestedRole?: AdvocateRole;
      difficulty?: CaseDifficulty;
      crimeCategory?: CrimeCategorySelection;
      forceGuidedTutorial?: boolean;
      engine?: VoiceReasoningEngine | string | null;
    }): Promise<UmpireJobStatusPublic> {
      const allJobs = await jobsRepo.listAll();
      const activeForPlayer = allJobs.find(
        (j) =>
          doesOwnerMatchPlayerAccount(j.playerId, params.playerId) &&
          j.stage !== 'READY' &&
          j.stage !== 'FAILED' &&
          j.stage !== 'CANCELLED'
      );
      if (activeForPlayer) {
        if (!runningJobPromises.has(activeForPlayer.jobId)) {
          const p = runCompilationPipeline(activeForPlayer.jobId);
          runningJobPromises.set(activeForPlayer.jobId, p);
        }
        return toPublicStatus(activeForPlayer);
      }

      const playerCompletedJobs = allJobs.filter(
        (j) => doesOwnerMatchPlayerAccount(j.playerId, params.playerId) && j.stage === 'READY'
      );
      const caseNumberForPlayer = playerCompletedJobs.length + 1;
      const isGuidedTutorial =
        params.forceGuidedTutorial !== undefined
          ? params.forceGuidedTutorial
          : caseNumberForPlayer === 1;

      await refreshAdminRuntimeSettingsIfStale();
      const jobId = `job_${crypto.randomBytes(8).toString('hex')}`;
      const generatedCaseId = `case_${crypto.randomBytes(8).toString('hex')}`;
      const now = new Date().toISOString();

      const initialRecord: InternalUmpireJobRecord = {
        jobId,
        playerId: params.playerId,
        thinkingProvider: getAdminThinkingProvider(),
        preferredEngine: resolveVoiceReasoningEngine(params.engine),
        caseNumberForPlayer,
        isGuidedTutorial,
        requestedRole: params.requestedRole,
        difficulty: params.difficulty,
        crimeCategory: params.crimeCategory,
        stage: 'QUEUED',
        progressPercent: 5,
        statusHeadline: 'Umpire assigned — opening fresh chambers file…',
        umpireSpokenGreeting: UMPIRE_SPOKEN_GREETING,
        checkpointsCompleted: [],
        startedAt: now,
        updatedAt: now,
        elapsedMs: 0,
        estimatedWindowMinutes: 10,
        canRetry: false,
        usageSummary: {
          llmCalls: 0,
          imagesGenerated: 0,
          audioClipsGenerated: 0,
          estimatedCostUsd: 0,
        },
        generatedCaseId,
        generatedMediaMap: {},
      };

      await jobsRepo.put(jobId, initialRecord);
      await linkCaseIdsToPlayerAccount(params.playerId, [generatedCaseId]);
      const p = runCompilationPipeline(jobId);
      runningJobPromises.set(jobId, p);
      return toPublicStatus(initialRecord);
    },

    async getJobStatus(jobId: string): Promise<UmpireJobStatusPublic | null> {
      const job = await jobsRepo.get(jobId);
      return job ? toPublicStatus(job) : null;
    },

    async getLatestActiveOrReadyJobForPlayer(
      playerId: string
    ): Promise<UmpireJobStatusPublic | null> {
      const all = (await jobsRepo.listAll())
        .filter(
          (j) => doesOwnerMatchPlayerAccount(j.playerId, playerId) && j.stage !== 'CANCELLED'
        )
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return all[0] ? toPublicStatus(all[0]) : null;
    },

    async cancelJob(jobId: string, playerId: string): Promise<UmpireJobStatusPublic> {
      const job = await jobsRepo.get(jobId);
      if (!job || !doesOwnerMatchPlayerAccount(job.playerId, playerId)) {
        throw new Error('Compilation job not found.');
      }
      const updated = await updateJobStage(jobId, {
        stage: 'CANCELLED',
        statusHeadline: 'Compilation cancelled by Counsel.',
      });
      return toPublicStatus(updated);
    },

    /**
     * Retries a failed job from its last completed checkpoint (reusing completed
     * media & stages from the SAME pending job without substituting an archived case).
     */
    async retryFailedJob(jobId: string, playerId: string): Promise<UmpireJobStatusPublic> {
      const job = await jobsRepo.get(jobId);
      if (!job || !doesOwnerMatchPlayerAccount(job.playerId, playerId)) {
        throw new Error('Compilation job not found.');
      }
      if (job.stage !== 'FAILED') {
        return toPublicStatus(job);
      }
      const reset = await updateJobStage(jobId, {
        stage: 'QUEUED',
        errorMessage: undefined,
        statusHeadline: 'Resuming compilation from last verified checkpoint…',
      });
      const p = runCompilationPipeline(jobId);
      runningJobPromises.set(jobId, p);
      return toPublicStatus(reset);
    },

    async waitForJobCompletion(jobId: string): Promise<UmpireJobStatusPublic | null> {
      const p = runningJobPromises.get(jobId);
      if (p) await p;
      return this.getJobStatus(jobId);
    },

    /**
     * Explicitly labelled Replay / Rehearsal clone of an already-completed historical case.
     * NEVER called by New Game; visibly marked `isReplayMode: true`.
     */
    async createExplicitReplayCase(params: {
      sourceCaseId: string;
      playerId: string;
      switchRoleTo?: AdvocateRole;
    }): Promise<CasePublic> {
      if (params.sourceCaseId.startsWith('qa_fixture_only_')) {
        throw new Error('Cannot replay internal QA test fixtures.');
      }
      const source = await casesRepo.get(params.sourceCaseId);
      if (!source) throw new Error('Archived case not found.');

      const replayCaseId = `replay_${crypto.randomBytes(7).toString('hex')}`;
      const newRole: AdvocateRole = params.switchRoleTo || source.playerRole;
      const newOpp: AdvocateRole = newRole === 'DEFENCE' ? 'PROSECUTION' : 'DEFENCE';
      const now = new Date().toISOString();

      // Clone frozen truth & personas under replayCaseId
      // Note: We read raw sealed truth ONLY via internal repository copy without leaking it to public!
      const rawTruthRepo = new DomainRepository<CanonicalTruthPrivate>('truth_vault', {
        immutableOnceWritten: true,
        baseDir,
      });
      const sourceTruth = await rawTruthRepo.get(source.caseId);
      if (sourceTruth) {
        await rawTruthRepo.put(replayCaseId, { ...sourceTruth, caseId: replayCaseId });
      }

      for (const member of source.cast) {
        const pk = await truthVault.getSinglePersonaKnowledge(source.caseId, member.characterId);
        if (pk) {
          await truthVault.savePersonaKnowledge({
            ...pk,
            caseId: replayCaseId,
            dynamicState: {
              trustInPlayer: member.courtRole === 'CLIENT_ACCUSED' ? 65 : 45,
              stressLevel: 38,
              defensiveness: 45,
              confrontedWithEvidenceIds: [],
              priorStatementsSummary: [],
            },
          });
        }
      }

      const oppBrief = await truthVault.getOpposingBrief(source.caseId);
      if (oppBrief) {
        await truthVault.saveOpposingBrief({
          ...oppBrief,
          caseId: replayCaseId,
          role: newOpp,
        });
      }

      const replayCase: CasePublic = {
        ...structuredClone(source),
        caseId: replayCaseId,
        caseReferenceCode: computeCaseReferenceCode(replayCaseId),
        thinkingProvider: resolveCaseThinkingProvider(source),
        isReplayMode: true,
        isGuidedTutorial: false,
        replaySourceLabel:
          newRole !== source.playerRole
            ? `REPLAY / ROLE-SWITCH REHEARSAL (Playing as ${newRole})`
            : 'REPLAY / REHEARSAL OF ARCHIVED CASE',
        playerRole: newRole,
        opposingRole: newOpp,
        currentStage: 'BRIEFING',
        activeWitnessId: null,
        activeExaminationMode: null,
        activeTurnOwner: 'PLAYER',
        pendingObjection: null,
        openingDeliveredByPlayer: false,
        openingDeliveredByOpponent: false,
        closingDeliveredByPlayer: false,
        closingDeliveredByOpponent: false,
        playerClosingTranscript: undefined,
        opponentClosingTranscript: undefined,
        opponentClosingAudioUrl: undefined,
        cast: source.cast.map((c) => {
          if (c.courtRole === 'CLIENT_ACCUSED') {
            return {
              ...c,
              canInterviewPreTrial: newRole === 'DEFENCE',
              preTrialAccessReason:
                newRole === 'DEFENCE'
                  ? 'Confidential Defence Client Privilege (Assize Code § 6).'
                  : 'Crown Counsel cannot interview the Accused pre-trial (Assize Code § 6).',
            };
          }
          return { ...c };
        }),
        dossier: source.dossier
          .filter((d) => d.receivedStage === 'INITIAL_DISCLOSURE')
          .map((d) => ({
            ...d,
            exhibitStatus: 'DISCLOSED_FILE',
            admittedAtTurn: undefined,
            exclusionReason: undefined,
          })),
        interviews: [],
        courtTranscript: [],
        courtEvents: [
          {
            eventId: `evt_${crypto.randomBytes(5).toString('hex')}`,
            sequenceNumber: 1,
            timestamp: now,
            stage: 'BRIEFING',
            eventType: 'STAGE_CHANGED',
            actorName: 'Clerk of Assize',
            summary: `Archived Rehearsal Brief opened as ${newRole}.`,
          },
        ],
        notebook: {
          caseTheorySummary: '',
          closingPrepNotes: '',
          readEvidenceIds: [],
          bookmarkedEvidenceIds: [],
          annotations: [],
          timelineEntries: [],
          argumentGroups: [],
        },
        hints: {
          isGuidedTutorialCase: false,
          tutorialOptedOut: false,
          maxConsultations: 3,
          remainingConsultations: 3,
          activeConsultationId: null,
          consultations: [],
          completedTutorialCheckpoints: [],
        },
        verdict: null,
        createdAt: now,
        updatedAt: now,
      };

      await casesRepo.put(replayCaseId, replayCase);
      await linkCaseIdsToPlayerAccount(params.playerId, [replayCaseId]);
      return replayCase;
    },

    async listPlayerCases(playerId: string): Promise<CaseHistoryEntryPublic[]> {
      const [jobs, linkedIds, allCases] = await Promise.all([
        jobsRepo.listAll(),
        getLinkedCaseIdsForPlayer(playerId),
        casesRepo.listAll(),
      ]);

      const ownedByOtherNamedAccounts = new Set<string>();
      const ownedCaseIds = new Set<string>(linkedIds);

      for (const j of jobs) {
        if (!j.readyCaseId) continue;
        if (j.playerId?.startsWith('acct_') && j.playerId !== playerId) {
          ownedByOtherNamedAccounts.add(j.readyCaseId);
        }
        if (doesOwnerMatchPlayerAccount(j.playerId, playerId)) {
          ownedCaseIds.add(j.readyCaseId);
        }
      }

      const isPrimaryChambers = isPrimaryChambersPlayerId(playerId);

      return allCases
        .filter((c) => {
          if (c.caseId.startsWith('qa_fixture_only_') || c.caseId.startsWith('e2e_')) {
            return ownedCaseIds.has(c.caseId);
          }
          if (ownedCaseIds.has(c.caseId)) return true;
          if (isPrimaryChambers && !ownedByOtherNamedAccounts.has(c.caseId)) {
            return true;
          }
          return false;
        })
        .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt))
        .map((c) => ({
          caseId: c.caseId,
          caseReferenceCode: c.caseReferenceCode || computeCaseReferenceCode(c.caseId),
          caseNumberForPlayer: c.caseNumberForPlayer,
          caseTitle: c.caseTitle,
          indictmentCharge: c.indictmentCharge,
          playerRole: c.playerRole,
          isGuidedTutorial: c.isGuidedTutorial,
          isReplayMode: c.isReplayMode,
          currentStage: c.currentStage,
          verdictOutcome: c.verdict?.verdict,
          playerSucceeded: c.verdict?.playerSucceeded,
          consultationsUsed: c.hints.maxConsultations - c.hints.remainingConsultations,
          exhibitsAdmittedCount: c.dossier.filter((d) => d.exhibitStatus === 'ADMITTED').length,
          readDocsCount: (c.notebook?.readEvidenceIds || []).length,
          totalDocsCount: (c.dossier || []).length,
          pinnedNotesCount: (c.notebook?.annotations || []).length,
          preparedQuestionsCount: (c.notebook?.witnessQuestions || []).length,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        }));
    },

    async recoverCaseByReferenceCode(params: {
      playerId: string;
      referenceCode: string;
    }): Promise<{
      caseData: CasePublic;
      caseReferenceCode: string;
      history: CaseHistoryEntryPublic[];
    }> {
      const normalized = normalizeCaseReferenceCode(params.referenceCode);
      if (!normalized) {
        const err = new Error(
          'Enter a valid 8-character New Albion Docket Reference ID (e.g. ALB-7K4M-9P2X).'
        );
        (err as Error & { code?: string }).code = 'INVALID_DOCKET_REFERENCE';
        throw err;
      }

      const allCases = await casesRepo.listAll();
      const targetBuf = Buffer.from(normalized, 'utf8');
      let matched: CasePublic | null = null;

      for (const c of allCases) {
        if (c.caseId.startsWith('qa_fixture_only_')) continue;
        const code = c.caseReferenceCode || computeCaseReferenceCode(c.caseId);
        const codeBuf = Buffer.from(code, 'utf8');
        if (codeBuf.length === targetBuf.length && crypto.timingSafeEqual(codeBuf, targetBuf)) {
          matched = c;
          break;
        }
      }

      if (!matched) {
        const err = new Error(`No case found matching Docket Reference ${normalized}.`);
        (err as Error & { code?: string }).code = 'DOCKET_REFERENCE_NOT_FOUND';
        throw err;
      }

      await linkCaseIdsToPlayerAccount(params.playerId, [matched.caseId]);
      const history = await this.listPlayerCases(params.playerId);
      return {
        caseData: {
          ...matched,
          caseReferenceCode: normalized,
        },
        caseReferenceCode: normalized,
        history,
      };
    },
  };
}

export const defaultUmpireService = createUmpireCompilationService();
