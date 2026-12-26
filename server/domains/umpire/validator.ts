/**
 * THE RECORD STANDS — Pre-Publication Case Validator & Leak Auditor (Section 3.4)
 *
 * Rejects contradictory, hopeless, spoiler-leaking, or boundary-violating
 * generated cases BEFORE they can ever reach gameplay.
 */

import type { CasePublic } from '../../../src/shared/types.js';
import type {
  CanonicalTruthPrivate,
  OpposingCounselPrivateBrief,
  PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import { buildJudgeSessionInput } from '../projections/case-projections.js';
import { VERIFIED_TALKING_AVATARS } from './archetypes.js';

export interface CaseValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metrics: {
    dossierCount: number;
    witnessCount: number;
    redHerringCount: number;
    inculpatoryCount: number;
    exculpatoryOrDualCount: number;
    visualExhibitCount: number;
    judgeDryRunClean: boolean;
  };
}

const FORBIDDEN_SPOILER_PATTERNS = [
  /killer[-_ ]at[-_ ]scene/i,
  /guilty[-_ ]witness/i,
  /fake[-_ ]alibi/i,
  /KEY_INCULPATORY_PROOF/,
  /KEY_EXCULPATORY_ANCHOR/,
  /PLAUSIBLE_RED_HERRING/,
  /CANONICAL_TRUTH/i,
  /SECRET_CANARY/i,
];

const VALID_AVATAR_IDS = new Set(VERIFIED_TALKING_AVATARS.map((a) => a.avatarId));

const VALID_OPENAI_LIVE_VOICES = new Set([
  'alloy',
  'ash',
  'ballad',
  'beacon',
  'bossa',
  'cedar',
  'cinder',
  'coral',
  'delta',
  'echo',
  'gleam',
  'marin',
  'meridian',
  'quartz',
  'ripple',
  'sage',
  'shida',
  'shimmer',
  'stone',
  'tempo',
  'verse',
  'vesper',
  'willow',
]);

export function validateCompiledCasePackage(params: {
  truth: CanonicalTruthPrivate;
  casePublic: CasePublic;
  personas: PersonaScopedKnowledge[];
  opposingBrief: OpposingCounselPrivateBrief;
}): CaseValidationReport {
  const { truth, casePublic, personas, opposingBrief } = params;
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Dossier Depth & Unique IDs
  if (casePublic.dossier.length < 7) {
    errors.push(`Dossier has only ${casePublic.dossier.length} items; minimum 7 coherent items required.`);
  }
  const evidenceIds = new Set<string>();
  for (const item of casePublic.dossier) {
    if (evidenceIds.has(item.evidenceId)) {
      errors.push(`Duplicate evidenceId detected: ${item.evidenceId}`);
    }
    evidenceIds.add(item.evidenceId);

    if (!item.pages || item.pages.length === 0 || !item.pages[0]?.body.trim()) {
      errors.push(`Evidence item ${item.evidenceId} has empty document body.`);
    }
    if (item.imageUrl && FORBIDDEN_SPOILER_PATTERNS.some((rx) => rx.test(item.imageUrl!))) {
      errors.push(`Asset filename spoiler leak on ${item.evidenceId}: ${item.imageUrl}`);
    }
  }

  // 2. Cast & Avatar/Voice Validity
  const castIds = new Set(casePublic.cast.map((c) => c.characterId));
  const callableWitnesses = casePublic.cast.filter((c) => c.canCallAtTrial);
  if (callableWitnesses.length < 3) {
    errors.push(`Case must have at least 3 callable trial witnesses/accused; found ${callableWitnesses.length}.`);
  }

  for (const member of casePublic.cast) {
    if (!VALID_AVATAR_IDS.has(member.avatarConfig.avatarId)) {
      errors.push(`Invalid unverified TalkingAvatar ID "${member.avatarConfig.avatarId}" on ${member.characterId}.`);
    }
    if (!VALID_OPENAI_LIVE_VOICES.has(member.avatarConfig.voiceId)) {
      errors.push(`Invalid GPT-Live-1.1 voice "${member.avatarConfig.voiceId}" on ${member.characterId}.`);
    }
  }

  // 3. Authenticating witness references on exhibits
  for (const item of casePublic.dossier) {
    for (const cid of item.authenticatingCharacterIds) {
      if (!castIds.has(cid)) {
        errors.push(`Exhibit ${item.evidenceId} references non-existent authenticatingCharacterId "${cid}".`);
      }
    }
  }

  // 4. Truth Links Coherence & Competing Arguments Balance
  let redHerringCount = 0;
  let inculpatoryCount = 0;
  let exculpatoryOrDualCount = 0;

  for (const link of truth.evidenceTruthLinks) {
    if (!evidenceIds.has(link.evidenceId)) {
      errors.push(`Truth link references non-existent dossier evidenceId "${link.evidenceId}".`);
    }
    if (link.trueRole === 'PLAUSIBLE_RED_HERRING') {
      redHerringCount += 1;
    }
    if (link.trueRole === 'KEY_INCULPATORY_PROOF') inculpatoryCount += 1;
    if (link.trueRole === 'KEY_EXCULPATORY_ANCHOR' || link.trueRole === 'AMBIGUOUS_DUAL_USE') {
      exculpatoryOrDualCount += 1;
    }
  }

  if (redHerringCount < 1) {
    errors.push('Case lacks at least 1 PLAUSIBLE_RED_HERRING / misleading distractor item.');
  }
  if (inculpatoryCount < 1) {
    errors.push('Case lacks at least 1 KEY_INCULPATORY_PROOF item.');
  }
  if (exculpatoryOrDualCount < 1) {
    errors.push('Case lacks at least 1 KEY_EXCULPATORY_ANCHOR or AMBIGUOUS_DUAL_USE item for balanced advocacy.');
  }

  // 5. Persona Knowledge Boundary Check
  const personaIds = new Set(personas.map((p) => p.characterId));
  for (const w of callableWitnesses) {
    if (!personaIds.has(w.characterId)) {
      errors.push(`Callable participant ${w.characterId} (${w.fullName}) is missing PersonaScopedKnowledge.`);
    }
  }
  for (const p of personas) {
    if (truth.secretCanaryToken && JSON.stringify(p).includes(truth.secretCanaryToken)) {
      errors.push(`Persona ${p.characterId} leaked secretCanaryToken!`);
    }
  }

  // 6. Role Access Symmetry & Asymmetry Check (Assize Code § 6)
  const accused = casePublic.cast.find((c) => c.courtRole === 'CLIENT_ACCUSED');
  if (!accused) {
    errors.push('Cast is missing CLIENT_ACCUSED participant.');
  } else {
    if (casePublic.playerRole === 'PROSECUTION' && accused.canInterviewPreTrial) {
      errors.push('Rule violation: Prosecution must NOT have private pre-trial interview access to CLIENT_ACCUSED.');
    }
    if (casePublic.playerRole === 'DEFENCE' && !accused.canInterviewPreTrial) {
      errors.push('Rule violation: Defence Counsel MUST have confidential pre-trial interview access to CLIENT_ACCUSED.');
    }
  }

  // 7. Public Bundle Spoiler & Canary Scan
  const serializedPublic = JSON.stringify(casePublic);
  const serializedOpposing = JSON.stringify(opposingBrief);

  for (const rx of FORBIDDEN_SPOILER_PATTERNS) {
    if (rx.test(serializedPublic)) {
      errors.push(`Public case bundle matched forbidden spoiler pattern: ${rx.source}`);
    }
  }
  if (truth.secretCanaryToken) {
    if (serializedPublic.includes(truth.secretCanaryToken)) {
      errors.push('CRITICAL: Public case bundle leaked truth.secretCanaryToken!');
    }
    if (serializedOpposing.includes(truth.secretCanaryToken)) {
      errors.push('CRITICAL: Opposing counsel brief leaked truth.secretCanaryToken!');
    }
  }

  // 8. Blind Judge Projection Dry-Run
  let judgeDryRunClean = false;
  try {
    const judgeInput = buildJudgeSessionInput(casePublic);
    const judgeSerialized = JSON.stringify(judgeInput);
    if (truth.secretCanaryToken && judgeSerialized.includes(truth.secretCanaryToken)) {
      errors.push('CRITICAL: JudgeSessionInput leaked truth.secretCanaryToken!');
    } else if (judgeSerialized.includes(truth.truthHash)) {
      errors.push('CRITICAL: JudgeSessionInput leaked truthHash!');
    } else {
      judgeDryRunClean = true;
    }
  } catch (err) {
    errors.push(`JudgeSessionInput dry-run failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const visualExhibitCount = casePublic.dossier.filter((d) => Boolean(d.imageUrl)).length;

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    metrics: {
      dossierCount: casePublic.dossier.length,
      witnessCount: callableWitnesses.length,
      redHerringCount,
      inculpatoryCount,
      exculpatoryOrDualCount,
      visualExhibitCount,
      judgeDryRunClean,
    },
  };
}
