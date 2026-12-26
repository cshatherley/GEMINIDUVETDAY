/**
 * THE RECORD STANDS — Secret Truth Vault & Scoped Persona Schemas
 *
 * SECURITY DOMAIN 1 (TRUTH VAULT) & DOMAIN 2 (PERSONA SCOPED KNOWLEDGE)
 * Never import this module into client code or into server/domains/judge/.
 */

import crypto from 'node:crypto';
import { z } from 'zod';

export const CanonicalTimelineEventSchema = z.object({
  eventId: z.string().min(3),
  inWorldTimestamp: z.string().min(3),
  location: z.string().min(2),
  actorIds: z.array(z.string()),
  objectiveDescription: z.string().min(10),
  observableTracesLeft: z.array(z.string()),
  isDisputedAtTrial: z.boolean(),
});

export const CanonicalFactNodeSchema = z.object({
  factId: z.string().min(3),
  statement: z.string().min(8),
  certaintyInWorld: z.enum(['ESTABLISHED_TRUE', 'GENUINELY_UNKNOWABLE_DETAIL']),
  supportingEvidenceIds: z.array(z.string()),
  misleadingApparentInference: z.string().optional(),
});

export const SecretEvidenceTruthLinkSchema = z.object({
  evidenceId: z.string().min(3),
  trueRole: z.enum([
    'KEY_INCULPATORY_PROOF',
    'KEY_EXCULPATORY_ANCHOR',
    'CORROBORATING_CONTEXT',
    'PLAUSIBLE_RED_HERRING',
    'AMBIGUOUS_DUAL_USE',
  ]),
  linkedFactIds: z.array(z.string()),
  hiddenExplanation: z.string().min(10),
});

export const CanonicalTruthPrivateSchema = z.object({
  caseId: z.string().min(4),
  schemaVersion: z.literal(1),
  archetypeId: z.string(),
  secretCanaryToken: z.string().optional(), // Synthetic canary for automated isolation verification
  actualAccusedDidCommitChargedAct: z.enum([
    'ACTUALLY_COMMITTED_ACT',
    'ACTUALLY_INNOCENT',
    'PARTIAL_LESSER_OR_DIFFERENT_ACT',
  ]),
  actualCulpritCharacterId: z.string(), // May be accused, another witness, or "NO_CRIME_ACCIDENT"
  objectiveSummaryOfWhatReallyHappened: z.string().min(40),
  hiddenMotiveExplanation: z.string().min(20),
  canonicalTimeline: z.array(CanonicalTimelineEventSchema).min(5),
  canonicalFacts: z.array(CanonicalFactNodeSchema).min(5),
  evidenceTruthLinks: z.array(SecretEvidenceTruthLinkSchema).min(6),
  intendedProsecutionTheory: z.string().min(20),
  intendedDefenceTheory: z.string().min(20),
  whyReasonableDoubtOrConvictionCanGoEitherWay: z.string().min(20),
  truthHash: z.string().min(32),
  sealedAt: z.string(),
});

export type CanonicalTruthPrivate = z.infer<typeof CanonicalTruthPrivateSchema>;

/**
 * DOMAIN 2: Strictly Individualized Persona Scoped Knowledge
 * Constructed ONLY from what this specific character experienced, heard, believes, or hides.
 * Never holds the canonical truth ledger or another witness's secret thoughts.
 */
export const PersonaScopedKnowledgeSchema = z.object({
  caseId: z.string(),
  characterId: z.string(),
  fullName: z.string(),
  titleOrOccupation: z.string(),
  courtRole: z.enum([
    'CLIENT_ACCUSED',
    'PROSECUTION_WITNESS',
    'DEFENCE_WITNESS',
    'NEUTRAL_EXPERT_OR_WITNESS',
  ]),
  voiceId: z.string(),
  avatarId: z.string(),
  speechStyleAndCadence: z.string(),
  temperamentAndTriggers: z.string(),
  personalStakesAndIncentives: z.string(),
  // Strictly bounded epistemic partitions:
  verifiedPersonalObservations: z.array(z.string()).min(2),
  hearsayOrThingsToldByOthers: z.array(z.string()),
  subjectiveBeliefsAndAssumptions: z.array(z.string()),
  genuineMemoryGapsAndBlindSpots: z.array(z.string()).min(1),
  honestMistakesInRecollection: z.array(z.string()),
  deliberateConcealmentsOrLies: z.array(
    z.object({
      topic: z.string(),
      coverStory: z.string(),
      motiveToConceal: z.string(),
      pressureOrEvidenceThatShiftsThem: z.string(),
      willEverFullyConfess: z.boolean(),
    })
  ),
  knownEvidenceIds: z.array(z.string()),
  // Dynamic conversational state (mutated only by actual dialogue events, never random)
  dynamicState: z.object({
    trustInPlayer: z.number().min(0).max(100),
    stressLevel: z.number().min(0).max(100),
    defensiveness: z.number().min(0).max(100),
    confrontedWithEvidenceIds: z.array(z.string()),
    priorStatementsSummary: z.array(z.string()),
  }),
});

export type PersonaScopedKnowledge = z.infer<typeof PersonaScopedKnowledgeSchema>;

/**
 * Opposing Counsel Private Strategy Brief
 * Built strictly from disclosed evidence + opposing role, NEVER from CanonicalTruthPrivate!
 */
export const OpposingCounselPrivateBriefSchema = z.object({
  caseId: z.string(),
  characterId: z.string(),
  fullName: z.string(),
  role: z.enum(['PROSECUTION', 'DEFENCE']),
  voiceId: z.string(),
  avatarId: z.string(),
  advocacyStyle: z.string(),
  caseTheoryFromDisclosedFile: z.string(),
  priorityExhibitsToTender: z.array(z.string()),
  plannedCrossExaminationAngles: z.array(
    z.object({
      targetCharacterId: z.string(),
      goal: z.string(),
      keyExhibitToUse: z.string().optional(),
    })
  ),
  exhibitsToChallengeIfOpponentTenders: z.array(
    z.object({
      evidenceId: z.string(),
      objectionGround: z.string(),
      argument: z.string(),
    })
  ),
});

export type OpposingCounselPrivateBrief = z.infer<typeof OpposingCounselPrivateBriefSchema>;

/**
 * Deterministic canonical JSON stringification for immutable SHA-256 truth commitment.
 */
function canonicalizeObject(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map(canonicalizeObject).join(',')}]`;
  }
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalizeObject(obj[k])}`)
    .join(',')}}`;
}

export function computeCanonicalTruthHash(
  truthWithoutHash: Omit<CanonicalTruthPrivate, 'truthHash' | 'sealedAt'>
): string {
  const canonical = canonicalizeObject(truthWithoutHash);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}
