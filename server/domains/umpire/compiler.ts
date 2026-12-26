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
import OpenAI from 'openai';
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
  getProviderKey,
  resolveFishLive3VoiceForCharacter,
  resolveVoiceReasoningEngine,
} from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
import { DomainRepository } from '../../storage/store.js';
import {
  computeCanonicalTruthHash,
  type CanonicalTruthPrivate,
  type OpposingCounselPrivateBrief,
  type PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import { callClaudeNonJudgeJson } from '../voice/claude-nonjudge-client.js';
import {
  VERIFIED_TALKING_AVATARS,
  createDiversityManager,
  type CaseDomainSeed,
  type TruthProofTopology,
} from './archetypes.js';
import { generateScopedVisualAsset, synthesizeSpokenClip } from './media-pipeline.js';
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
  seed?: {
    domain: CaseDomainSeed;
    topology: TruthProofTopology;
    playerRole: AdvocateRole;
    priorTitlesToAvoid: string[];
    priorNamesToAvoid: string[];
  };
  generatedCaseId: string;
  blueprintDraft?: BlueprintDraft;
  dossierDraft?: DossierDraft;
  generatedMediaMap: Record<string, { imageUrl?: string; audioUrl?: string }>;
  personasDraft?: PersonaScopedKnowledge[];
  opposingDraft?: OpposingCounselPrivateBrief;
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
  }): Promise<{ parsed: T; costUsd: number }>;
}

function createSelectableJsonCaller(
  jobsRepo: DomainRepository<InternalUmpireJobRecord>
): LlmJsonCaller {
  return {
    async callJson<T>(params: Parameters<LlmJsonCaller['callJson']>[0]) {
      const jobRecord = await jobsRepo.get(params.jobId).catch(() => null);
      const selectedEngine = resolveVoiceReasoningEngine(jobRecord?.preferredEngine);

      if (selectedEngine === 'FISH_CLAUDE' && getProviderKey('ANTHROPIC_API_KEY')) {
        const isFast = params.model === SERVER_CONFIG.models.umpireFastModel;
        return callClaudeNonJudgeJson<T>({
          jobId: params.jobId,
          caseId: params.caseId,
          operation: params.operation,
          tier: isFast ? 'FAST' : 'ARCHITECT',
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          maxTokens: isFast ? 3500 : Math.max(params.maxTokens || 8500, 10_500),
        });
      }

      const apiKey = getProviderKey('OPENAI_API_KEY');
      if (!apiKey) {
        throw new Error(
          'OPENAI_API_KEY is not configured on this server. Switch engine to Fish Live 3 + Claude or configure your OpenAI key.'
        );
      }
      const client = new OpenAI({ apiKey, timeout: 150_000, maxRetries: 2 });
      const startMs = Date.now();
      const completion = await client.chat.completions.create({
        model: params.model,
        response_format: { type: 'json_object' },
        temperature: 0.85,
        max_completion_tokens: params.maxTokens || 7500,
        messages: [
          {
            role: 'system',
            content: `${params.systemPrompt}\n\nIMPORTANT: Return ONLY a valid JSON object matching the requested schema.`,
          },
          { role: 'user', content: params.userPrompt },
        ],
      });

      const content = completion.choices[0]?.message?.content || '{}';
      const inTok = completion.usage?.prompt_tokens ?? 0;
      const outTok = completion.usage?.completion_tokens ?? 0;
      const costUsd = Number(((inTok * 2.5 + outTok * 10) / 1_000_000).toFixed(5));
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'openai',
        operation: params.operation,
        model: params.model,
        inputTokens: inTok,
        outputTokens: outTok,
        estimatedCostUsd: costUsd,
        latencyMs: Date.now() - startMs,
      });

      return { parsed: parseJsonResponse<T>(content), costUsd };
    },
  };
}

export function createUmpireCompilationService(options?: {
  baseDir?: string;
  llmCallerOverride?: LlmJsonCaller;
  skipExternalMediaForTest?: boolean;
}) {
  const baseDir = options?.baseDir;
  const jobsRepo = new DomainRepository<InternalUmpireJobRecord>('umpire_jobs', { baseDir });
  const casesRepo = new DomainRepository<CasePublic>('cases_public', { baseDir });
  const truthVault = createTruthVaultRepositories(baseDir);
  const diversity = createDiversityManager(baseDir);
  const llm = options?.llmCallerOverride || createSelectableJsonCaller(jobsRepo);

  const runningJobPromises = new Map<string, Promise<void>>();

  function toPublicStatus(job: InternalUmpireJobRecord): UmpireJobStatusPublic {
    const endMs = job.completedAt ? new Date(job.completedAt).getTime() : Date.now();
    const startMs = new Date(job.startedAt).getTime();
    return {
      jobId: job.jobId,
      playerId: job.playerId,
      caseNumberForPlayer: job.caseNumberForPlayer,
      isGuidedTutorial: job.isGuidedTutorial,
      requestedRole: job.requestedRole,
      stage: job.stage,
      progressPercent: job.progressPercent,
      statusHeadline: job.statusHeadline,
      umpireSpokenGreeting: job.umpireSpokenGreeting,
      umpireGreetingAudioUrl: job.umpireGreetingAudioUrl,
      checkpointsCompleted: [...job.checkpointsCompleted],
      startedAt: job.startedAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt,
      elapsedMs: Math.max(0, endMs - startMs),
      estimatedWindowMinutes: 10,
      readyCaseId: job.readyCaseId,
      errorMessage: job.errorMessage,
      canRetry: job.stage === 'FAILED',
      usageSummary: { ...job.usageSummary },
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

  async function runCompilationPipeline(jobId: string): Promise<void> {
    try {
      let job = await jobsRepo.get(jobId);
      if (!job || job.stage === 'CANCELLED' || job.stage === 'READY') return;

      const caseId = job.generatedCaseId;
      if (caseId.startsWith('qa_fixture_only_')) {
        throw new Error('SECURITY_BLOCK: QA fixtures can never be used by Umpire New Game.');
      }

      // Synthesize / fetch cached Umpire greeting voice clip asynchronously
      if (!job.umpireGreetingAudioUrl && !options?.skipExternalMediaForTest) {
        const greetClip = await synthesizeSpokenClip({
          jobId,
          caseId,
          text: UMPIRE_SPOKEN_GREETING,
          voiceRole: 'UMPIRE_CLERK',
          cacheKey: 'umpire_new_game_greeting_v1',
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

        const { parsed: blueprint, costUsd } = await llm.callJson<BlueprintDraft>({
          jobId,
          caseId,
          operation: 'umpire_stage1_truth_blueprint',
          model: SERVER_CONFIG.models.umpireArchitectModel,
          systemPrompt: [
            `You are The Umpire, Master Case Architect for "The Record Stands" (fictional High Court of Assize of New Albion, contemporary British-inspired common-law legal drama).`,
            `Construct a serious, gripping, non-graphic, adult-intelligent fictional criminal trial blueprint.`,
            `NEVER reproduce real criminal cases or real people. NEVER use gratuitous violence or graphic harm.`,
            `Crucial design mandate: Construct the OBJECTIVE HIDDEN TRUTH first, including nuanced human motives, subtle physical/digital traces, and genuine evidentiary ambiguity so reasonable arguments exist for BOTH Crown Prosecution and Defence.`,
            `STRICT ARRAY COUNTS: "castDraft" MUST contain 6 separate objects with exact slots: "ACCUSED" (courtRole "CLIENT_ACCUSED", calledBy "DEFENCE"), "WITNESS_1" (courtRole "PROSECUTION_WITNESS", calledBy "PROSECUTION"), "WITNESS_2" (courtRole "NEUTRAL_EXPERT_OR_WITNESS", calledBy "PROSECUTION"), "WITNESS_3" (courtRole "DEFENCE_WITNESS", calledBy "DEFENCE"), "OPPOSING_KC" (courtRole "OPPOSING_COUNSEL", calledBy "NONE"), and "JUDGE" (courtRole "PRESIDING_JUDGE", calledBy "COURT"). "canonicalTimeline" MUST contain 5 to 6 events. "canonicalFacts" MUST contain 5 to 6 facts.`,
            job.isGuidedTutorial
              ? `TUTORIAL CASE 1 CONSTRAINT: Keep the core dispute crisp and rewarding to investigate (vivid callable witnesses/accused, clear cross-document contradiction to uncover, accessible technical facts) while still maintaining genuine uncertainty for the blind judge.`
              : `EXPERIENCED CASE CONSTRAINT: Make the underlying causality multi-layered and surprising—avoid cliché single-clue mysteries.`,
          ].join('\n'),
          userPrompt: JSON.stringify({
            assignedDomain: seed.domain,
            assignedTruthTopology: seed.topology,
            playerAssignedRole: seed.playerRole,
            avoidPriorCaseTitles: seed.priorTitlesToAvoid,
            avoidPriorAccusedNames: seed.priorNamesToAvoid,
            requiredJsonSchema: {
              caseTitle: 'R v. <Distinct Fictional Surname>',
              indictmentCharge: 'Formal fictional statutory offence under New Albion law',
              statutoryElementsToProve: ['Element 1...', 'Element 2...'],
              incidentDate: 'e.g. 18–19 October 2026',
              locationSummary: 'Specific atmospheric New Albion venue',
              actualAccusedDidCommitChargedAct: seed.topology.actualGuiltSetting,
              actualCulpritRoleSlot: 'ACCUSED | WITNESS_1 | WITNESS_2 | NO_CRIME_OR_ACCIDENT',
              objectiveSummaryOfWhatReallyHappened: 'Detailed 4-6 sentence secret factual narrative of what objectively occurred minute by minute',
              hiddenMotiveExplanation: 'Why each key actor behaved as they did in secret',
              intendedProsecutionTheory: 'Plausible Crown theory from surface records',
              intendedDefenceTheory: 'Plausible Defence theory from cross-checking records',
              whyReasonableDoubtOrConvictionCanGoEitherWay: 'Why courtroom advocacy and exhibit admission will decide the trial',
              clientBriefingForDefence: '3-4 sentence atmospheric chamber briefing for Defence Counsel',
              clientBriefingForProsecution: '3-4 sentence atmospheric chamber briefing for Crown Counsel',
              defenceObjectives: ['3 concrete preparation goals for Defence without spoiling hidden truth'],
              prosecutionObjectives: ['3 concrete preparation goals for Prosecution without spoiling hidden truth'],
              castDraft: [
                {
                  slot: 'ACCUSED',
                  fullName: 'Full fictional name',
                  titleOrOccupation: 'Specific job/rank',
                  ageRange: 'e.g. 41-45',
                  presentation: 'FEMININE or MASCULINE',
                  style: 'PROFESSIONAL or CASUAL',
                  calledBy: 'DEFENCE',
                  courtRole: 'CLIENT_ACCUSED',
                  publicBio: '2-sentence public dossier background (no spoilers)',
                  demeanorSummary: 'Observable personality traits',
                },
              ],
              canonicalTimeline: [
                {
                  eventId: 'te_1',
                  inWorldTimestamp: 'Exact date & HH:MM',
                  location: 'Specific room/spot',
                  actorIds: ['ACCUSED', 'WITNESS_1'],
                  objectiveDescription: 'What objectively happened',
                  observableTracesLeft: ['Trace left in logs/witness sight'],
                  isDisputedAtTrial: true,
                },
              ],
              canonicalFacts: [
                {
                  factId: 'f_1',
                  statement: 'Specific objective fact',
                  certaintyInWorld: 'ESTABLISHED_TRUE',
                  misleadingApparentInference: 'Optional surface misreading',
                },
              ],
            },
          }),
        });

        if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;
        job = await updateJobStage(jobId, {
          blueprintDraft: blueprint,
          checkpointsCompleted: [...job.checkpointsCompleted, 'ESTABLISHING_CASE'],
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costUsd).toFixed(4)),
          },
        });
      }

      // Check budget cap
      if (job.usageSummary.estimatedCostUsd > SERVER_CONFIG.limits.maxCompilationSpendUsd) {
        throw new Error('Compilation spend cap reached; pausing safely.');
      }

      // STAGE 2: COMPILING_EVIDENCE
      if (!job.dossierDraft) {
        job = await updateJobStage(jobId, {
          stage: 'COMPILING_EVIDENCE',
          progressPercent: 36,
          statusHeadline: 'Compiling disclosure bundle, dated statements, logs & red herrings…',
        });

        const { parsed: dossierDraft, costUsd } = await llm.callJson<DossierDraft>({
          jobId,
          caseId,
          operation: 'umpire_stage2_dossier',
          model: SERVER_CONFIG.models.umpireArchitectModel,
          maxTokens: 9000,
          systemPrompt: [
            `You are The Umpire compiling the 9-item Evidentiary Dossier for "${job.blueprintDraft!.caseTitle}".`,
            `Write authentic, realistic, full-length in-world documents (each 120–260 words with concrete timestamps, serial numbers, headings, and realistic British institutional tone; multi-page where appropriate).`,
            `CRITICAL RULES:`,
            `1. Assign IDs sequentially DOC-101 through DOC-109 (exactly 9 items).`,
            `2. Include: (a) Investigator Incident Summary, (b) 2 Witness Statements on different dates with a subtle, logical discrepancy or omission, (c) 1 Forensic/Technical Report that states both its finding AND its methodological limit, (d) 2 Logs/Correspondence/Financial records (timestamps, badge/comms/receipts), (e) 2 VISUAL_EXHIBITS items (each with "visualPromptIfPhoto" describing ONLY objective camera-visible scene/object facts—no spoiler labels, no people's secret guilt!), and (f) 1 AUDIO_EXHIBITS item (e.g. short 20-second voicemail, intercom, or harbour/desk recording with verbatim transcript in pages AND "spokenScriptIfAudio").`,
            `3. REQUIRED TRUE-ROLE DISTRIBUTION across the 9 items: include at least 2 KEY_INCULPATORY_PROOF items, at least 2 KEY_EXCULPATORY_ANCHOR (or AMBIGUOUS_DUAL_USE) items, and at least 1 PLAUSIBLE_RED_HERRING item!`,
            `4. Set authenticityRequirement to "AGREED_DISCLOSURE" for ~6 official items, and "REQUIRES_WITNESS_AUTH" (with authenticatingSlots from ["ACCUSED","WITNESS_1","WITNESS_2","WITNESS_3"]) for ~3 contested/private items so courtroom foundation mechanics matter!`,
            `5. NEVER put secret truth labels, words like "red herring", or hidden answers inside public titles, summaries, provenanceSummary, or pages!`,
          ].join('\n'),
          userPrompt: JSON.stringify({
            blueprint: job.blueprintDraft,
            outputSchema: {
              items: [
                {
                  evidenceId: 'DOC-101',
                  title: 'Non-spoiler institutional document title',
                  category:
                    'INCIDENT_REPORTS | WITNESS_STATEMENTS | CORRESPONDENCE | VISUAL_EXHIBITS | FORENSIC_AND_TECHNICAL | LOGS_AND_RECORDS | AUDIO_EXHIBITS',
                  sourceAttribution: 'Author/agency/system',
                  documentDate: 'In-world date',
                  provenanceSummary: 'Chain of custody & how obtained',
                  authenticityRequirement: 'AGREED_DISCLOSURE | REQUIRES_WITNESS_AUTH',
                  authenticatingSlots: ['WITNESS_1'],
                  summary: '1-2 sentence neutral filing clerk summary (zero spoilers)',
                  pages: [{ pageNumber: 1, heading: 'Document Header', body: 'Rich full-text body...' }],
                  visualPromptIfPhoto: 'Only on the 2 VISUAL_EXHIBITS items: objective physical object/scene photo description',
                  visualCaptionIfPhoto: 'Neutral forensic plate caption',
                  spokenScriptIfAudio: 'Only on the 1 AUDIO_EXHIBITS item: 2-4 spoken sentences for neural TTS',
                  trueRole:
                    'KEY_INCULPATORY_PROOF | KEY_EXCULPATORY_ANCHOR | CORROBORATING_CONTEXT | PLAUSIBLE_RED_HERRING | AMBIGUOUS_DUAL_USE',
                  linkedFactIds: ['f_1'],
                  hiddenExplanation: 'Secret truth explanation stored ONLY in Truth Vault for post-trial reveal',
                },
              ],
            },
          }),
        });

        if ((await jobsRepo.get(jobId))?.stage === 'CANCELLED') return;
        const itemsList = dossierDraft.items || [];
        if (
          itemsList.length >= 6 &&
          !itemsList.some((i) => i.trueRole === 'PLAUSIBLE_RED_HERRING')
        ) {
          const candidate =
            [...itemsList]
              .reverse()
              .find(
                (i) =>
                  i.trueRole !== 'KEY_INCULPATORY_PROOF' &&
                  i.trueRole !== 'KEY_EXCULPATORY_ANCHOR'
              ) || itemsList[itemsList.length - 1];
          if (candidate) {
            candidate.trueRole = 'PLAUSIBLE_RED_HERRING';
          }
        }
        job = await updateJobStage(jobId, {
          dossierDraft,
          checkpointsCompleted: [...job.checkpointsCompleted, 'COMPILING_EVIDENCE'],
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costUsd).toFixed(4)),
          },
        });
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

      const castProfiles: CharacterPublicProfile[] = job.blueprintDraft!.castDraft.map((cd) => {
        const characterId = slotToCharId[cd.slot] || `char_${cd.slot.toLowerCase()}`;
        const { avatar, voiceId } = pickAvatarAndVoice(
          cd.presentation === 'FEMININE' ? 'FEMININE' : 'MASCULINE',
          cd.style === 'CASUAL' ? 'CASUAL' : 'PROFESSIONAL'
        );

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
            lookDescription: avatar.lookDescription,
            posterUrl: avatar.posterUrl,
            fallbackPortraitUrl: avatar.posterUrl,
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
          statusHeadline: 'Projecting isolated witness memories, motives & Talking Avatar voices…',
        });

        const witnessCast = castProfiles.filter((c) => c.canCallAtTrial);
        const { parsed: personaWrap, costUsd } = await llm.callJson<{
          personas: Array<Omit<PersonaScopedKnowledge, 'caseId' | 'voiceId' | 'avatarId' | 'dynamicState'>>;
        }>({
          jobId,
          caseId,
          operation: 'umpire_stage4_scoped_personas',
          model: SERVER_CONFIG.models.umpireArchitectModel,
          maxTokens: 7500,
          systemPrompt: [
            `You are The Umpire projecting INDIVIDUALIZED SCOPED KNOWLEDGE for each callable witness/accused in "${job.blueprintDraft!.caseTitle}".`,
            `CRITICAL EPISTEMIC ISOLATION:`,
            `- Each character ONLY knows what they personally saw, did, heard second-hand, or reasonably inferred.`,
            `- Give EVERY character at least 2 verifiedPersonalObservations AND at least 1 genuineMemoryGapsAndBlindSpots (things they could NOT know because they were absent or lacked access).`,
            `- Where consistent with the blueprint, give 1-2 characters specific deliberateConcealmentsOrLies (including embarrassing non-criminal secrets or self-protective half-truths, NOT cartoon confessions) and/or honestMistakesInRecollection.`,
            `- Give each character a vivid British/New Albion speaking cadence, temperament, and emotional triggers.`,
          ].join('\n'),
          userPrompt: JSON.stringify({
            blueprint: job.blueprintDraft,
            dossierSummary: job.dossierDraft!.items.map((i) => ({
              evidenceId: i.evidenceId,
              title: i.title,
              summary: i.summary,
            })),
            targetParticipants: witnessCast.map((w) => ({
              characterId: w.characterId,
              fullName: w.fullName,
              titleOrOccupation: w.titleOrOccupation,
              courtRole: w.courtRole,
              demeanorSummary: w.demeanorSummary,
            })),
            outputSchema: {
              personas: [
                {
                  characterId: 'char_accused',
                  fullName: 'Name',
                  titleOrOccupation: 'Role',
                  courtRole: 'CLIENT_ACCUSED | PROSECUTION_WITNESS | DEFENCE_WITNESS | NEUTRAL_EXPERT_OR_WITNESS',
                  speechStyleAndCadence: 'Distinct voice style',
                  temperamentAndTriggers: 'How they respond to compassion vs blunt confrontation',
                  personalStakesAndIncentives: 'What they stand to lose',
                  verifiedPersonalObservations: ['Fact personally witnessed...'],
                  hearsayOrThingsToldByOthers: ['Second-hand remark...'],
                  subjectiveBeliefsAndAssumptions: ['What they assume happened...'],
                  genuineMemoryGapsAndBlindSpots: ['What they genuinely do not know...'],
                  honestMistakesInRecollection: ['Any innocent timing/perception error...'],
                  deliberateConcealmentsOrLies: [
                    {
                      topic: 'Topic concealed',
                      coverStory: 'Initial claim',
                      motiveToConceal: 'Why hiding it',
                      pressureOrEvidenceThatShiftsThem: 'Specific DOC-IDs or questioning angle that cracks or shifts this claim',
                      willEverFullyConfess: false,
                    },
                  ],
                  knownEvidenceIds: ['DOC-101'],
                },
              ],
            },
          }),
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
          checkpointsCompleted: [...job.checkpointsCompleted, 'CASTING_PERSONAS_AND_AVATARS'],
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costUsd).toFixed(4)),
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

        const { parsed: oppRaw, costUsd } = await llm.callJson<{
          advocacyStyle: string;
          caseTheoryFromDisclosedFile: string;
          priorityExhibitsToTender: string[];
          plannedCrossExaminationAngles: OpposingCounselPrivateBrief['plannedCrossExaminationAngles'];
          exhibitsToChallengeIfOpponentTenders: OpposingCounselPrivateBrief['exhibitsToChallengeIfOpponentTenders'];
        }>({
          jobId,
          caseId,
          operation: 'umpire_stage5_blind_opponent_brief',
          model: SERVER_CONFIG.models.umpireFastModel,
          systemPrompt: [
            `You are ${opponentProfile.fullName}, ${opposingRole} Counsel in "${job.blueprintDraft!.caseTitle}".`,
            `You have NO access to hidden truth—only the Disclosed Bundle below. Prepare a sharp, fair, strategic ${opposingRole} trial plan.`,
          ].join('\n'),
          userPrompt: JSON.stringify({
            caseTitle: job.blueprintDraft!.caseTitle,
            indictmentCharge: job.blueprintDraft!.indictmentCharge,
            statutoryElementsToProve: job.blueprintDraft!.statutoryElementsToProve,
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
            outputSchema: {
              advocacyStyle: 'Distinct British KC courtroom manner',
              caseTheoryFromDisclosedFile: 'Cohesive theory built purely from disclosed documents',
              priorityExhibitsToTender: ['DOC-101', 'DOC-102'],
              plannedCrossExaminationAngles: [
                {
                  targetCharacterId: 'char_accused',
                  goal: 'Specific cross-examination objective',
                  keyExhibitToUse: 'DOC-102',
                },
              ],
              exhibitsToChallengeIfOpponentTenders: [
                {
                  evidenceId: 'DOC-104',
                  objectionGround: 'LACKS_FOUNDATION_OR_PROVENANCE',
                  argument: 'Concise courtroom objection',
                },
              ],
            },
          }),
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
          checkpointsCompleted: [...job.checkpointsCompleted, 'CONFIGURING_COURT_AND_TUTOR'],
          usageSummary: {
            ...job.usageSummary,
            llmCalls: job.usageSummary.llmCalls + 1,
            estimatedCostUsd: Number((job.usageSummary.estimatedCostUsd + costUsd).toFixed(4)),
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

      const factIdsSet = new Set((bp.canonicalFacts || []).map((f) => f.factId));
      const truthWithoutHash: Omit<CanonicalTruthPrivate, 'truthHash' | 'sealedAt'> = {
        caseId,
        schemaVersion: 1,
        archetypeId: `${seed.domain.domainId}:${seed.topology.topologyId}`,
        actualAccusedDidCommitChargedAct: bp.actualAccusedDidCommitChargedAct,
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
        difficultyLabel: job.isGuidedTutorial ? 'APPRENTICESHIP' : 'ASSIZE_STANDARD',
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

      // Persist across physically separated security domains!
      const sealedTruth = await truthVault.sealCanonicalTruth(truthWithoutHash);
      casePublic.truthHashCommitment = sealedTruth.truthHash;

      for (const persona of job.personasDraft!) {
        await truthVault.savePersonaKnowledge(persona);
      }
      await truthVault.saveOpposingBrief(job.opposingDraft!);
      await casesRepo.put(caseId, casePublic);

      const accusedProfile = castProfiles.find((c) => c.courtRole === 'CLIENT_ACCUSED');
      await diversity.recordFingerprint({
        caseId,
        playerId: job.playerId,
        domainId: seed.domain.domainId,
        topologyId: seed.topology.topologyId,
        playerRole: seed.playerRole,
        caseTitle: casePublic.caseTitle,
        accusedName: accusedProfile?.fullName || casePublic.caseTitle,
        truthHash: sealedTruth.truthHash,
        createdAt: nowIso,
      });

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
      forceGuidedTutorial?: boolean;
      engine?: VoiceReasoningEngine | string | null;
    }): Promise<UmpireJobStatusPublic> {
      const allJobs = await jobsRepo.listAll();
      const activeForPlayer = allJobs.find(
        (j) =>
          j.playerId === params.playerId &&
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
        (j) => j.playerId === params.playerId && j.stage === 'READY'
      );
      const caseNumberForPlayer = playerCompletedJobs.length + 1;
      const isGuidedTutorial =
        params.forceGuidedTutorial !== undefined
          ? params.forceGuidedTutorial
          : caseNumberForPlayer === 1;

      const jobId = `job_${crypto.randomBytes(8).toString('hex')}`;
      const generatedCaseId = `case_${crypto.randomBytes(8).toString('hex')}`;
      const now = new Date().toISOString();

      const initialRecord: InternalUmpireJobRecord = {
        jobId,
        playerId: params.playerId,
        preferredEngine: resolveVoiceReasoningEngine(params.engine),
        caseNumberForPlayer,
        isGuidedTutorial,
        requestedRole: params.requestedRole,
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
        .filter((j) => j.playerId === playerId && j.stage !== 'CANCELLED')
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return all[0] ? toPublicStatus(all[0]) : null;
    },

    async cancelJob(jobId: string, playerId: string): Promise<UmpireJobStatusPublic> {
      const job = await jobsRepo.get(jobId);
      if (!job || job.playerId !== playerId) {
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
      if (!job || job.playerId !== playerId) {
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
      return replayCase;
    },

    async listPlayerCases(playerId: string): Promise<CaseHistoryEntryPublic[]> {
      const jobs = await jobsRepo.listAll();
      const ownedCaseIds = new Set(
        jobs
          .filter((j) => j.playerId === playerId && j.readyCaseId)
          .map((j) => j.readyCaseId!)
      );
      const allCases = await casesRepo.listAll();
      return allCases
        .filter(
          (c) =>
            !c.caseId.startsWith('qa_fixture_only_') &&
            (ownedCaseIds.has(c.caseId) || c.isReplayMode)
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((c) => ({
          caseId: c.caseId,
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
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        }));
    },
  };
}

export const defaultUmpireService = createUmpireCompilationService();
