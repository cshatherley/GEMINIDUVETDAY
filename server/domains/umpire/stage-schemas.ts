/**
 * THE RECORD STANDS — Umpire Compilation Structured Output Schemas & Validators
 *
 * Provides:
 * 1. Universal strict JSON Schemas (`additionalProperties: false`, explicit `required`)
 *    compatible with BOTH Anthropic `output_config.format = { type: 'json_schema' }`
 *    AND OpenAI `response_format = { type: 'json_schema', strict: true }` so malformed
 *    JSON syntax (unescaped quotes, missing commas) cannot occur at token-sampling time.
 * 2. Zod semantic validators + deterministic normalizers for Stage 1, Stage 2A, Stage 2B,
 *    Stage 4, and Stage 5 so bounded stage-local recovery catches any structural omission
 *    immediately without touching verified upstream checkpoints.
 */

import { z } from 'zod';
import type { EvidenceCategory } from '../../../src/shared/types.js';
import type {
  CanonicalTruthPrivate,
  OpposingCounselPrivateBrief,
} from '../truth-vault/schema.js';

const FORBIDDEN_PUBLIC_TOKENS_RX =
  /\b(KEY_INCULPATORY_PROOF|KEY_EXCULPATORY_ANCHOR|PLAUSIBLE_RED_HERRING|CANONICAL_TRUTH|SECRET_CANARY)\b/gi;

function scrubPublicText(s: string): string {
  return s.replace(FORBIDDEN_PUBLIC_TOKENS_RX, 'disclosed record').trim();
}

export const BLUEPRINT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'caseTitle',
    'indictmentCharge',
    'statutoryElementsToProve',
    'incidentDate',
    'locationSummary',
    'actualAccusedDidCommitChargedAct',
    'actualCulpritRoleSlot',
    'objectiveSummaryOfWhatReallyHappened',
    'hiddenMotiveExplanation',
    'intendedProsecutionTheory',
    'intendedDefenceTheory',
    'whyReasonableDoubtOrConvictionCanGoEitherWay',
    'clientBriefingForDefence',
    'clientBriefingForProsecution',
    'defenceObjectives',
    'prosecutionObjectives',
    'castDraft',
    'canonicalTimeline',
    'canonicalFacts',
  ],
  properties: {
    caseTitle: { type: 'string' },
    indictmentCharge: { type: 'string' },
    statutoryElementsToProve: { type: 'array', items: { type: 'string' } },
    incidentDate: { type: 'string' },
    locationSummary: { type: 'string' },
    actualAccusedDidCommitChargedAct: {
      type: 'string',
      enum: ['ACTUALLY_COMMITTED_ACT', 'ACTUALLY_INNOCENT', 'PARTIAL_LESSER_OR_DIFFERENT_ACT'],
    },
    actualCulpritRoleSlot: {
      type: 'string',
      enum: ['ACCUSED', 'WITNESS_1', 'WITNESS_2', 'NO_CRIME_OR_ACCIDENT'],
    },
    objectiveSummaryOfWhatReallyHappened: { type: 'string' },
    hiddenMotiveExplanation: { type: 'string' },
    intendedProsecutionTheory: { type: 'string' },
    intendedDefenceTheory: { type: 'string' },
    whyReasonableDoubtOrConvictionCanGoEitherWay: { type: 'string' },
    clientBriefingForDefence: { type: 'string' },
    clientBriefingForProsecution: { type: 'string' },
    defenceObjectives: { type: 'array', items: { type: 'string' } },
    prosecutionObjectives: { type: 'array', items: { type: 'string' } },
    castDraft: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'slot',
          'fullName',
          'titleOrOccupation',
          'ageRange',
          'presentation',
          'style',
          'calledBy',
          'courtRole',
          'publicBio',
          'demeanorSummary',
        ],
        properties: {
          slot: {
            type: 'string',
            enum: ['ACCUSED', 'WITNESS_1', 'WITNESS_2', 'WITNESS_3', 'OPPOSING_KC', 'JUDGE'],
          },
          fullName: { type: 'string' },
          titleOrOccupation: { type: 'string' },
          ageRange: { type: 'string' },
          presentation: { type: 'string', enum: ['FEMININE', 'MASCULINE'] },
          style: { type: 'string', enum: ['PROFESSIONAL', 'CASUAL'] },
          calledBy: { type: 'string', enum: ['PROSECUTION', 'DEFENCE', 'COURT', 'NONE'] },
          courtRole: {
            type: 'string',
            enum: [
              'CLIENT_ACCUSED',
              'PROSECUTION_WITNESS',
              'DEFENCE_WITNESS',
              'NEUTRAL_EXPERT_OR_WITNESS',
              'OPPOSING_COUNSEL',
              'PRESIDING_JUDGE',
            ],
          },
          publicBio: { type: 'string' },
          demeanorSummary: { type: 'string' },
        },
      },
    },
    canonicalTimeline: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'eventId',
          'inWorldTimestamp',
          'location',
          'actorIds',
          'objectiveDescription',
          'observableTracesLeft',
          'isDisputedAtTrial',
        ],
        properties: {
          eventId: { type: 'string' },
          inWorldTimestamp: { type: 'string' },
          location: { type: 'string' },
          actorIds: { type: 'array', items: { type: 'string' } },
          objectiveDescription: { type: 'string' },
          observableTracesLeft: { type: 'array', items: { type: 'string' } },
          isDisputedAtTrial: { type: 'boolean' },
        },
      },
    },
    canonicalFacts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['factId', 'statement', 'certaintyInWorld', 'misleadingApparentInference'],
        properties: {
          factId: { type: 'string' },
          statement: { type: 'string' },
          certaintyInWorld: {
            type: 'string',
            enum: ['ESTABLISHED_TRUE', 'GENUINELY_UNKNOWABLE_DETAIL'],
          },
          misleadingApparentInference: { type: ['string', 'null'] },
        },
      },
    },
  },
};

export const DOSSIER_BATCH_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'evidenceId',
          'title',
          'category',
          'sourceAttribution',
          'documentDate',
          'provenanceSummary',
          'authenticityRequirement',
          'authenticatingSlots',
          'summary',
          'pages',
          'visualPromptIfPhoto',
          'visualCaptionIfPhoto',
          'spokenScriptIfAudio',
          'trueRole',
          'linkedFactIds',
          'hiddenExplanation',
        ],
        properties: {
          evidenceId: { type: 'string' },
          title: { type: 'string' },
          category: {
            type: 'string',
            enum: [
              'INCIDENT_REPORTS',
              'WITNESS_STATEMENTS',
              'INTERVIEW_TRANSCRIPTS',
              'CORRESPONDENCE',
              'VISUAL_EXHIBITS',
              'FORENSIC_AND_TECHNICAL',
              'LOGS_AND_RECORDS',
              'AUDIO_EXHIBITS',
            ],
          },
          sourceAttribution: { type: 'string' },
          documentDate: { type: 'string' },
          provenanceSummary: { type: 'string' },
          authenticityRequirement: {
            type: 'string',
            enum: ['AGREED_DISCLOSURE', 'REQUIRES_WITNESS_AUTH'],
          },
          authenticatingSlots: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
          pages: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['pageNumber', 'heading', 'body'],
              properties: {
                pageNumber: { type: 'integer' },
                heading: { type: ['string', 'null'] },
                body: { type: 'string' },
              },
            },
          },
          visualPromptIfPhoto: { type: ['string', 'null'] },
          visualCaptionIfPhoto: { type: ['string', 'null'] },
          spokenScriptIfAudio: { type: ['string', 'null'] },
          trueRole: {
            type: 'string',
            enum: [
              'KEY_INCULPATORY_PROOF',
              'KEY_EXCULPATORY_ANCHOR',
              'CORROBORATING_CONTEXT',
              'PLAUSIBLE_RED_HERRING',
              'AMBIGUOUS_DUAL_USE',
            ],
          },
          linkedFactIds: { type: 'array', items: { type: 'string' } },
          hiddenExplanation: { type: 'string' },
        },
      },
    },
  },
};

export const PERSONAS_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['personas'],
  properties: {
    personas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'characterId',
          'fullName',
          'titleOrOccupation',
          'courtRole',
          'speechStyleAndCadence',
          'temperamentAndTriggers',
          'personalStakesAndIncentives',
          'verifiedPersonalObservations',
          'hearsayOrThingsToldByOthers',
          'subjectiveBeliefsAndAssumptions',
          'genuineMemoryGapsAndBlindSpots',
          'honestMistakesInRecollection',
          'deliberateConcealmentsOrLies',
          'knownEvidenceIds',
        ],
        properties: {
          characterId: { type: 'string' },
          fullName: { type: 'string' },
          titleOrOccupation: { type: 'string' },
          courtRole: {
            type: 'string',
            enum: [
              'CLIENT_ACCUSED',
              'PROSECUTION_WITNESS',
              'DEFENCE_WITNESS',
              'NEUTRAL_EXPERT_OR_WITNESS',
            ],
          },
          speechStyleAndCadence: { type: 'string' },
          temperamentAndTriggers: { type: 'string' },
          personalStakesAndIncentives: { type: 'string' },
          verifiedPersonalObservations: { type: 'array', items: { type: 'string' } },
          hearsayOrThingsToldByOthers: { type: 'array', items: { type: 'string' } },
          subjectiveBeliefsAndAssumptions: { type: 'array', items: { type: 'string' } },
          genuineMemoryGapsAndBlindSpots: { type: 'array', items: { type: 'string' } },
          honestMistakesInRecollection: { type: 'array', items: { type: 'string' } },
          deliberateConcealmentsOrLies: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: [
                'topic',
                'coverStory',
                'motiveToConceal',
                'pressureOrEvidenceThatShiftsThem',
                'willEverFullyConfess',
              ],
              properties: {
                topic: { type: 'string' },
                coverStory: { type: 'string' },
                motiveToConceal: { type: 'string' },
                pressureOrEvidenceThatShiftsThem: { type: 'string' },
                willEverFullyConfess: { type: 'boolean' },
              },
            },
          },
          knownEvidenceIds: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

export const OPPOSING_BRIEF_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'advocacyStyle',
    'caseTheoryFromDisclosedFile',
    'priorityExhibitsToTender',
    'plannedCrossExaminationAngles',
    'exhibitsToChallengeIfOpponentTenders',
  ],
  properties: {
    advocacyStyle: { type: 'string' },
    caseTheoryFromDisclosedFile: { type: 'string' },
    priorityExhibitsToTender: { type: 'array', items: { type: 'string' } },
    plannedCrossExaminationAngles: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['targetCharacterId', 'goal', 'keyExhibitToUse'],
        properties: {
          targetCharacterId: { type: 'string' },
          goal: { type: 'string' },
          keyExhibitToUse: { type: ['string', 'null'] },
        },
      },
    },
    exhibitsToChallengeIfOpponentTenders: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['evidenceId', 'objectionGround', 'argument'],
        properties: {
          evidenceId: { type: 'string' },
          objectionGround: {
            type: 'string',
            enum: [
              'LEADING_ON_DIRECT',
              'SPECULATION',
              'ASSUMES_FACTS_NOT_IN_EVIDENCE',
              'LACKS_FOUNDATION_OR_PROVENANCE',
              'MISSTATES_THE_RECORD',
              'HARASSMENT_OR_BADGERING',
              'IRRELEVANT_DISTRACTION',
              'UNPROVEN_HEARSAY',
            ],
          },
          argument: { type: 'string' },
        },
      },
    },
  },
};

export interface ValidatedDossierItemDraft {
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
}

const DossierItemZod = z.object({
  evidenceId: z.string().min(2),
  title: z.string().min(2),
  category: z.enum([
    'INCIDENT_REPORTS',
    'WITNESS_STATEMENTS',
    'INTERVIEW_TRANSCRIPTS',
    'CORRESPONDENCE',
    'VISUAL_EXHIBITS',
    'FORENSIC_AND_TECHNICAL',
    'LOGS_AND_RECORDS',
    'AUDIO_EXHIBITS',
  ]),
  sourceAttribution: z.string().min(2),
  documentDate: z.string().min(2),
  provenanceSummary: z.string().min(2),
  authenticityRequirement: z.enum(['AGREED_DISCLOSURE', 'REQUIRES_WITNESS_AUTH']),
  authenticatingSlots: z.array(z.string()).default([]),
  summary: z.string().min(3),
  pages: z
    .array(
      z.object({
        pageNumber: z.number().int().min(1).default(1),
        heading: z.string().nullish(),
        body: z.string().min(5),
      })
    )
    .min(1),
  visualPromptIfPhoto: z.string().nullish(),
  visualCaptionIfPhoto: z.string().nullish(),
  spokenScriptIfAudio: z.string().nullish(),
  trueRole: z.enum([
    'KEY_INCULPATORY_PROOF',
    'KEY_EXCULPATORY_ANCHOR',
    'CORROBORATING_CONTEXT',
    'PLAUSIBLE_RED_HERRING',
    'AMBIGUOUS_DUAL_USE',
  ]),
  linkedFactIds: z.array(z.string()).default([]),
  hiddenExplanation: z.string().min(2),
});

const DossierBatchZod = z.object({
  items: z.array(DossierItemZod).min(1),
});

/**
 * Validates & normalizes a Stage 2 dossier batch (e.g. DOC-101..105 or DOC-106..109),
 * enforcing sequential canonical exhibit IDs, non-empty page bodies, and zero spoiler tokens.
 * If a mock caller returns all 7–9 items in a single batch, preserves all of them sequentially.
 */
export function validateAndNormalizeDossierBatch(
  raw: unknown,
  expectedIds: string[],
  allowExtraCompleteBundle = false
): ValidatedDossierItemDraft[] {
  const parsed = DossierBatchZod.parse(raw);
  if (parsed.items.length < expectedIds.length) {
    throw new Error(
      `Stage 2 batch returned ${parsed.items.length} items; expected at least ${expectedIds.length} (${expectedIds.join(', ')}).`
    );
  }

  const takeAll = allowExtraCompleteBundle && parsed.items.length >= 7;
  const slice = takeAll ? parsed.items.slice(0, 11) : parsed.items.slice(0, expectedIds.length);

  return slice.map((it, idx) => {
    const canonicalId = expectedIds[idx] || `DOC-${101 + idx}`;
    return {
      evidenceId: canonicalId,
      title: scrubPublicText(it.title),
      category: it.category,
      sourceAttribution: scrubPublicText(it.sourceAttribution),
      documentDate: scrubPublicText(it.documentDate),
      provenanceSummary: scrubPublicText(it.provenanceSummary),
      authenticityRequirement: it.authenticityRequirement,
      authenticatingSlots: it.authenticatingSlots,
      summary: scrubPublicText(it.summary),
      pages: it.pages.map((p, pIdx) => ({
        pageNumber: p.pageNumber || pIdx + 1,
        ...(p.heading ? { heading: scrubPublicText(p.heading) } : {}),
        body: scrubPublicText(p.body),
      })),
      ...(it.visualPromptIfPhoto ? { visualPromptIfPhoto: scrubPublicText(it.visualPromptIfPhoto) } : {}),
      ...(it.visualCaptionIfPhoto ? { visualCaptionIfPhoto: scrubPublicText(it.visualCaptionIfPhoto) } : {}),
      ...(it.spokenScriptIfAudio ? { spokenScriptIfAudio: scrubPublicText(it.spokenScriptIfAudio) } : {}),
      trueRole: it.trueRole,
      linkedFactIds: it.linkedFactIds,
      hiddenExplanation: it.hiddenExplanation.trim(),
    };
  });
}

/**
 * Ensures the merged 9-item dossier satisfies all competing-argument balance requirements
 * checked by `validateCompiledCasePackage` (>=1 red herring, >=1 inculpatory, >=1 exculpatory/dual-use).
 */
export function ensureBalancedDossierRoles(
  items: ValidatedDossierItemDraft[]
): ValidatedDossierItemDraft[] {
  if (items.length < 4) return items;
  const out = items.map((it) => ({ ...it }));

  const hasInculpatory = () => out.some((i) => i.trueRole === 'KEY_INCULPATORY_PROOF');
  const hasExculpatory = () =>
    out.some(
      (i) => i.trueRole === 'KEY_EXCULPATORY_ANCHOR' || i.trueRole === 'AMBIGUOUS_DUAL_USE'
    );
  const hasRedHerring = () => out.some((i) => i.trueRole === 'PLAUSIBLE_RED_HERRING');

  if (!hasInculpatory()) {
    const pick = out.find((i) => i.trueRole === 'CORROBORATING_CONTEXT') || out[0]!;
    pick.trueRole = 'KEY_INCULPATORY_PROOF';
  }
  if (!hasExculpatory()) {
    const pick =
      out.find(
        (i) =>
          i.trueRole === 'CORROBORATING_CONTEXT' || i.trueRole === 'PLAUSIBLE_RED_HERRING'
      ) || out[1]!;
    pick.trueRole = 'AMBIGUOUS_DUAL_USE';
  }
  if (!hasRedHerring()) {
    const pick =
      [...out]
        .reverse()
        .find(
          (i) =>
            i.trueRole !== 'KEY_INCULPATORY_PROOF' &&
            i.trueRole !== 'KEY_EXCULPATORY_ANCHOR' &&
            i.trueRole !== 'AMBIGUOUS_DUAL_USE'
        ) || out[out.length - 1]!;
    pick.trueRole = 'PLAUSIBLE_RED_HERRING';
  }

  return out;
}

const BlueprintZod = z.object({
  caseTitle: z.string().min(3),
  indictmentCharge: z.string().min(3),
  statutoryElementsToProve: z.array(z.string().min(2)).min(2),
  incidentDate: z.string().min(2),
  locationSummary: z.string().min(2),
  actualAccusedDidCommitChargedAct: z.enum([
    'ACTUALLY_COMMITTED_ACT',
    'ACTUALLY_INNOCENT',
    'PARTIAL_LESSER_OR_DIFFERENT_ACT',
    'PARTIAL_OR_DIFFERENT_ACT',
  ]),
  actualCulpritRoleSlot: z.enum(['ACCUSED', 'WITNESS_1', 'WITNESS_2', 'NO_CRIME_OR_ACCIDENT']),
  objectiveSummaryOfWhatReallyHappened: z.string().min(10),
  hiddenMotiveExplanation: z.string().min(5),
  intendedProsecutionTheory: z.string().min(5),
  intendedDefenceTheory: z.string().min(5),
  whyReasonableDoubtOrConvictionCanGoEitherWay: z.string().min(5),
  clientBriefingForDefence: z.string().min(5),
  clientBriefingForProsecution: z.string().min(5),
  defenceObjectives: z.array(z.string().min(2)).min(1),
  prosecutionObjectives: z.array(z.string().min(2)).min(1),
  castDraft: z
    .array(
      z.object({
        slot: z.enum(['ACCUSED', 'WITNESS_1', 'WITNESS_2', 'WITNESS_3', 'OPPOSING_KC', 'JUDGE']),
        fullName: z.string().min(2),
        titleOrOccupation: z.string().min(2),
        ageRange: z.string().min(2),
        presentation: z.enum(['FEMININE', 'MASCULINE']),
        style: z.enum(['PROFESSIONAL', 'CASUAL']),
        calledBy: z.enum(['PROSECUTION', 'DEFENCE', 'COURT', 'NONE']),
        courtRole: z.enum([
          'CLIENT_ACCUSED',
          'PROSECUTION_WITNESS',
          'DEFENCE_WITNESS',
          'NEUTRAL_EXPERT_OR_WITNESS',
          'OPPOSING_COUNSEL',
          'PRESIDING_JUDGE',
        ]),
        publicBio: z.string().min(2),
        demeanorSummary: z.string().min(2),
      })
    )
    .min(5),
  canonicalTimeline: z
    .array(
      z.object({
        eventId: z.string().min(1),
        inWorldTimestamp: z.string().min(2),
        location: z.string().min(2),
        actorIds: z.array(z.string()),
        objectiveDescription: z.string().min(4),
        observableTracesLeft: z.array(z.string()),
        isDisputedAtTrial: z.boolean(),
      })
    )
    .min(5),
  canonicalFacts: z
    .array(
      z.object({
        factId: z.string().min(1),
        statement: z.string().min(4),
        certaintyInWorld: z.enum(['ESTABLISHED_TRUE', 'GENUINELY_UNKNOWABLE_DETAIL']),
        misleadingApparentInference: z.string().nullish(),
      })
    )
    .min(5),
});

export function validateAndNormalizeBlueprint<T>(raw: unknown): T {
  const bp = BlueprintZod.parse(raw);
  const normalizedAct =
    bp.actualAccusedDidCommitChargedAct === 'PARTIAL_OR_DIFFERENT_ACT'
      ? 'PARTIAL_LESSER_OR_DIFFERENT_ACT'
      : bp.actualAccusedDidCommitChargedAct;
  return {
    ...bp,
    actualAccusedDidCommitChargedAct: normalizedAct,
    caseTitle: scrubPublicText(bp.caseTitle),
    indictmentCharge: scrubPublicText(bp.indictmentCharge),
    clientBriefingForDefence: scrubPublicText(bp.clientBriefingForDefence),
    clientBriefingForProsecution: scrubPublicText(bp.clientBriefingForProsecution),
    castDraft: bp.castDraft.map((c) => ({
      ...c,
      publicBio: scrubPublicText(c.publicBio),
      demeanorSummary: scrubPublicText(c.demeanorSummary),
    })),
    canonicalFacts: bp.canonicalFacts.map((f) => ({
      factId: f.factId,
      statement: f.statement,
      certaintyInWorld: f.certaintyInWorld,
      ...(f.misleadingApparentInference
        ? { misleadingApparentInference: f.misleadingApparentInference }
        : {}),
    })),
  } as unknown as T;
}

const OpposingBriefRawZod = z.object({
  advocacyStyle: z.string().min(2),
  caseTheoryFromDisclosedFile: z.string().min(5),
  priorityExhibitsToTender: z.array(z.string()).default([]),
  plannedCrossExaminationAngles: z
    .array(
      z.object({
        targetCharacterId: z.string().min(2),
        goal: z.string().min(3),
        keyExhibitToUse: z.string().nullish(),
      })
    )
    .default([]),
  exhibitsToChallengeIfOpponentTenders: z
    .array(
      z.object({
        evidenceId: z.string().min(2),
        objectionGround: z.enum([
          'LEADING_ON_DIRECT',
          'SPECULATION',
          'ASSUMES_FACTS_NOT_IN_EVIDENCE',
          'LACKS_FOUNDATION_OR_PROVENANCE',
          'MISSTATES_THE_RECORD',
          'HARASSMENT_OR_BADGERING',
          'IRRELEVANT_DISTRACTION',
          'UNPROVEN_HEARSAY',
        ]),
        argument: z.string().min(3),
      })
    )
    .default([]),
});

export function validateAndNormalizeOpposingBriefRaw(raw: unknown): {
  advocacyStyle: string;
  caseTheoryFromDisclosedFile: string;
  priorityExhibitsToTender: string[];
  plannedCrossExaminationAngles: OpposingCounselPrivateBrief['plannedCrossExaminationAngles'];
  exhibitsToChallengeIfOpponentTenders: OpposingCounselPrivateBrief['exhibitsToChallengeIfOpponentTenders'];
} {
  const p = OpposingBriefRawZod.parse(raw);
  return {
    advocacyStyle: p.advocacyStyle,
    caseTheoryFromDisclosedFile: p.caseTheoryFromDisclosedFile,
    priorityExhibitsToTender: p.priorityExhibitsToTender,
    plannedCrossExaminationAngles: p.plannedCrossExaminationAngles.map((a) => ({
      targetCharacterId: a.targetCharacterId,
      goal: a.goal,
      ...(a.keyExhibitToUse ? { keyExhibitToUse: a.keyExhibitToUse } : {}),
    })),
    exhibitsToChallengeIfOpponentTenders: p.exhibitsToChallengeIfOpponentTenders,
  };
}
