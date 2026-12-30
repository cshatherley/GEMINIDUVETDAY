/**
 * THE RECORD STANDS — Post-Verdict Analyst, Legal Performance Scorer & Sealed Truth Reveal (Security Domain 7)
 *
 * Unlocks ONLY after `verdicts_locked` confirms an immutable committed verdict.
 * Scores the player's legal craft (0–100 across 5 transparent dimensions) strictly
 * independently of whether they won or lost the Judge's verdict.
 * Never writes back to `verdicts_locked` or `JudgeSessionInput`, and NEVER exposes
 * raw developer system prompts.
 */

import type {
  CasePublic,
  HiddenEvidenceDebriefPublic,
  LegalPerformanceDimensionScore,
  LegalPerformanceScorecard,
  PostVerdictRevealPublic,
  UnusedEvidenceClassificationEntry,
  VerdictJustificationBreakdownPublic,
} from '../../../src/shared/types.js';
import { DomainRepository } from '../../storage/store.js';
import type {
  CanonicalTruthPrivate,
  HiddenEvidenceVault,
  PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';

function clampPoints(val: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(val)));
}

function scoreToHonorificGrade(
  score: number
): LegalPerformanceScorecard['honorificGrade'] {
  if (score >= 85) return 'KING’S COUNSEL DISTINCTION';
  if (score >= 70) return 'SENIOR JUNIOR COMMENDATION';
  if (score >= 55) return 'COMPETENT ASSIZE ADVOCACY';
  if (score >= 40) return 'DEVELOPING BRIEFCRAFT';
  return 'FLAWED RECORD CRAFT';
}

const TACTICAL_WITHHOLDING_CUE_REGEX =
  /\b(?:hold(?:ing)?\s+back|withhold(?:ing)?|do\s+not\s+(?:tender|admit|call|use)|don't\s+(?:tender|admit|call|use)|skip(?:ping)?|avoid(?:ing)?|risky|backfire|trap|dangerous|ammunition|cross-?exam|tactical|leave\s+(?:it\s+)?out|keep\s+(?:it\s+)?off|not\s+needed)\b/i;

function detectTacticalWithholdingFromNotesAndInterviews(
  casePublic: CasePublic,
  evidenceId: string,
  title: string
): string | null {
  const idLower = evidenceId.toLowerCase();
  const titleWords = title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !['witness', 'statement', 'report', 'record', 'document'].includes(w));

  const mentionsExhibit = (text: string): boolean => {
    const lower = text.toLowerCase();
    if (lower.includes(idLower)) return true;
    return titleWords.length >= 2 && titleWords.slice(0, 2).every((w) => lower.includes(w));
  };

  for (const ann of casePublic.notebook.annotations || []) {
    if (
      (ann.evidenceId === evidenceId || mentionsExhibit(ann.noteText)) &&
      TACTICAL_WITHHOLDING_CUE_REGEX.test(ann.noteText)
    ) {
      return `Your pinned note on ${evidenceId} recorded a tactical reason to hold it back ("${ann.noteText.slice(0, 90)}").`;
    }
  }

  for (const noteBlock of [
    casePublic.notebook.caseTheorySummary || '',
    casePublic.notebook.closingPrepNotes || '',
    ...(casePublic.notebook.liveWitnessNotes || []).map((n) => n.text),
    ...Object.values(casePublic.notebook.witnessFreeformScratchpad || {}),
    ...(casePublic.notebook.witnessQuestions || []).map((q) => q.questionText),
  ]) {
    if (noteBlock && mentionsExhibit(noteBlock) && TACTICAL_WITHHOLDING_CUE_REGEX.test(noteBlock)) {
      return `Your preparation notes expressly noted a tactical reason not to put ${evidenceId} before the Court.`;
    }
  }

  for (const iv of casePublic.interviews || []) {
    const discussedInInterview = (iv.utterances || []).some(
      (u) =>
        u.speakerRole === 'PLAYER_COUNSEL' &&
        ((u.referencedEvidenceIds || []).includes(evidenceId) || mentionsExhibit(u.text))
    );
    if (discussedInInterview) {
      const hasTacticalCue = (iv.utterances || []).some(
        (u) => u.speakerRole === 'PLAYER_COUNSEL' && TACTICAL_WITHHOLDING_CUE_REGEX.test(u.text)
      );
      if (hasTacticalCue) {
        return `You tested ${evidenceId} during pre-trial interview with ${iv.characterName} and elected not to place it on the Court Record.`;
      }
    }
  }

  return null;
}

/**
 * B25: Fair 4-Group Classification for unused / unadmitted evidence:
 * 1. HELD_BACK_ON_PURPOSE — double-edged, opposing-side, red-herring, or player/notes-confirmed tactical holds (ZERO penalty)
 * 2. NOT_NEEDED — incidental Clerk Enquiry items or redundant corroborating context (ZERO penalty)
 * 3. MISSED — unambiguously helpful role-favorable available evidence overlooked or confirmed missed
 * 4. NEVER_UNCOVERED — clued MATERIAL hidden items never requested via Clerk Enquiries (unclued items excluded!)
 */
/**
 * Review 2 Item 9: Merges sealed starting `truth.evidenceTruthLinks` with any discovered
 * MATERIAL hidden vault documents (mapped to the actual DOC-20X ID assigned to the player),
 * preserving `relevantFactIds`, `trueRole`, and `hiddenExplanation` from Stage 5B so found
 * MATERIAL exhibits earn full evidence credit and are never mislabelled as background incidentals.
 */
export function buildEffectiveEvidenceTruthLinks(params: {
  casePublic: CasePublic;
  truth: CanonicalTruthPrivate;
  hiddenVault?: HiddenEvidenceVault | null;
}): CanonicalTruthPrivate['evidenceTruthLinks'] {
  const { casePublic, truth, hiddenVault } = params;
  const merged = [...truth.evidenceTruthLinks];
  const existingIds = new Set(merged.map((l) => l.evidenceId));

  const primaryRole =
    casePublic.playerRole === 'PROSECUTION' ? 'KEY_INCULPATORY_PROOF' : 'KEY_EXCULPATORY_ANCHOR';

  for (const item of hiddenVault?.items || []) {
    if (item.category !== 'MATERIAL' || item.targetKind !== 'DOCUMENT') continue;
    let assignedId = item.assignedEvidenceId;
    if (!assignedId) {
      const fulfilledReq = (casePublic.clerkRequests || []).find(
        (r) =>
          r.status === 'FULFILLED' &&
          r.grantedEvidenceId &&
          ((item.publicLeadId && r.leadId === item.publicLeadId) ||
            r.leadId === `lead_${item.itemId}` ||
            r.requestedLabel.trim().toLowerCase() === item.canonicalLabel.trim().toLowerCase())
      );
      assignedId = fulfilledReq?.grantedEvidenceId;
    }
    if (!assignedId || existingIds.has(assignedId)) continue;

    merged.push({
      evidenceId: assignedId,
      trueRole: item.trueRole || primaryRole,
      linkedFactIds: item.relevantFactIds || [],
      hiddenExplanation:
        item.hiddenExplanation ||
        `Material hidden record ("${item.canonicalLabel}") uncovered via Clerk Enquiry.`,
    });
    existingIds.add(assignedId);
  }

  return merged;
}

export function classifyUnusedEvidenceFourGroups(params: {
  casePublic: CasePublic;
  truth: CanonicalTruthPrivate;
  hiddenVault?: HiddenEvidenceVault | null;
  cleanProse: (txt: string) => string;
}): UnusedEvidenceClassificationEntry[] {
  const { casePublic, truth, hiddenVault, cleanProse } = params;
  const readSet = new Set(casePublic.notebook.readEvidenceIds);
  const admittedSet = new Set(
    casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED').map((d) => d.evidenceId)
  );
  const excludedFactIds = new Set(hiddenVault?.uncluedFactIdsExcluded || []);
  const clarifications = casePublic.tacticalWithholdingClarifications || {};
  const effectiveLinks = buildEffectiveEvidenceTruthLinks({ casePublic, truth, hiddenVault });
  const linkById = new Map(effectiveLinks.map((l) => [l.evidenceId, l]));
  const entries: UnusedEvidenceClassificationEntry[] = [];

  const primaryFavorableRole =
    casePublic.playerRole === 'PROSECUTION' ? 'KEY_INCULPATORY_PROOF' : 'KEY_EXCULPATORY_ANCHOR';
  const opposingRoleProof =
    casePublic.playerRole === 'PROSECUTION' ? 'KEY_EXCULPATORY_ANCHOR' : 'KEY_INCULPATORY_PROOF';

  for (const doc of casePublic.dossier) {
    if (admittedSet.has(doc.evidenceId)) continue;
    if (doc.category === 'INTERVIEW_TRANSCRIPTS' || /^INT-\d+$/i.test(doc.evidenceId)) continue;

    const link = linkById.get(doc.evidenceId);
    const wasRead = readSet.has(doc.evidenceId);

    if (!link) {
      entries.push({
        itemId: doc.evidenceId,
        title: doc.title,
        group: 'NOT_NEEDED',
        reason:
          doc.receivedStage === 'CLERK_ENQUIRY'
            ? 'Background incidental record obtained via Clerk Enquiry — keeping it off the Court Record carried zero penalty.'
            : 'Background file not required for proof — zero penalty.',
        penalized: false,
      });
      continue;
    }

    if (
      link.trueRole === opposingRoleProof ||
      link.trueRole === 'PLAUSIBLE_RED_HERRING' ||
      (link.trueRole === 'AMBIGUOUS_DUAL_USE' && wasRead)
    ) {
      entries.push({
        itemId: doc.evidenceId,
        title: doc.title,
        group: 'HELD_BACK_ON_PURPOSE',
        reason:
          link.trueRole === 'AMBIGUOUS_DUAL_USE'
            ? `Double-edged exhibit read and tactically withheld to avoid handing ${casePublic.opposingRole.toLowerCase()} counsel cross-examination ammunition (${cleanProse(link.hiddenExplanation)}). Zero penalty.`
            : `Harmful or distracting item (${link.trueRole === 'PLAUSIBLE_RED_HERRING' ? 'misleading lead' : 'adverse evidence'}) wisely kept off the Court Record. Zero penalty.`,
        penalized: false,
      });
    } else if (link.trueRole === 'CORROBORATING_CONTEXT') {
      entries.push({
        itemId: doc.evidenceId,
        title: doc.title,
        group: 'NOT_NEEDED',
        reason: `Supporting context not strictly required to establish your case (${cleanProse(link.hiddenExplanation)}). Zero penalty.`,
        penalized: false,
      });
    } else if (link.trueRole === primaryFavorableRole || link.trueRole === 'AMBIGUOUS_DUAL_USE') {
      if (wasRead) {
        const playerChoice = clarifications[doc.evidenceId];
        if (playerChoice === 'HELD_BACK_ON_PURPOSE') {
          entries.push({
            itemId: doc.evidenceId,
            title: doc.title,
            group: 'HELD_BACK_ON_PURPOSE',
            reason: `You confirmed you deliberately held ${doc.evidenceId} back on tactical grounds. Zero penalty.`,
            penalized: false,
          });
          continue;
        }
        if (playerChoice === 'MISSED') {
          entries.push({
            itemId: doc.evidenceId,
            title: doc.title,
            group: 'MISSED',
            reason: `Helpful ${casePublic.playerRole.toLowerCase()} exhibit read in Chambers and confirmed missed during trial: ${cleanProse(link.hiddenExplanation)}`,
            penalized: true,
          });
          continue;
        }
        const notesOrInterviewReason = detectTacticalWithholdingFromNotesAndInterviews(
          casePublic,
          doc.evidenceId,
          doc.title
        );
        if (notesOrInterviewReason) {
          entries.push({
            itemId: doc.evidenceId,
            title: doc.title,
            group: 'HELD_BACK_ON_PURPOSE',
            reason: `${notesOrInterviewReason} Zero penalty.`,
            penalized: false,
          });
          continue;
        }
        // Review Item 11: Read but unused helpful exhibit with no clear cue in notes/interviews —
        // ask the player before penalizing as MISSED!
        entries.push({
          itemId: doc.evidenceId,
          title: doc.title,
          group: 'HELD_BACK_ON_PURPOSE',
          reason: `Read in Chambers but not tendered in court. Confirm below whether you held ${doc.evidenceId} back on purpose or missed it.`,
          penalized: false,
          needsPlayerClarification: true,
        });
      } else {
        entries.push({
          itemId: doc.evidenceId,
          title: doc.title,
          group: 'MISSED',
          reason: `Helpful ${casePublic.playerRole.toLowerCase()} exhibit left unread in your file: ${cleanProse(link.hiddenExplanation)}`,
          penalized: true,
        });
      }
    }
  }

  // Group 4: Clued MATERIAL hidden items never requested via Clerk Enquiries
  // Review Item 10: Exclude any unclued material items/facts listed in uncluedFactIdsExcluded!
  for (const item of hiddenVault?.items || []) {
    if (item.category !== 'MATERIAL') continue;
    if (excludedFactIds.has(item.itemId)) continue;
    if (item.clueLocations.length === 0) continue;
    const uncovered = item.unlockedBySides.includes(casePublic.playerRole);
    if (!uncovered) {
      const clueLoc =
        item.clueLocations.map((c) => `${c.sourceId}: "${c.clueExcerpt}"`).join('; ') ||
        'Starting file';
      entries.push({
        itemId: item.itemId,
        title: item.canonicalLabel,
        group: 'NEVER_UNCOVERED',
        reason: `Material hidden ${item.targetKind.toLowerCase()} never requested from the Clerk.`,
        clueLocation: clueLoc,
        penalized: true,
      });
    }
  }

  return entries;
}

export function computeLegalPerformanceScorecard(params: {
  casePublic: CasePublic;
  truth: CanonicalTruthPrivate;
  personasByCharId: Map<string, PersonaScopedKnowledge>;
  hiddenVault?: HiddenEvidenceVault | null;
  cleanProse: (txt: string) => string;
}): LegalPerformanceScorecard {
  const { casePublic, truth, personasByCharId, hiddenVault, cleanProse } = params;
  const readSet = new Set(casePublic.notebook.readEvidenceIds);
  const admittedSet = new Set(
    casePublic.dossier.filter((d) => d.exhibitStatus === 'ADMITTED').map((d) => d.evidenceId)
  );
  const excludedSet = new Set(
    casePublic.dossier.filter((d) => d.exhibitStatus === 'EXCLUDED').map((d) => d.evidenceId)
  );
  const excludedFactIds = new Set(hiddenVault?.uncluedFactIdsExcluded || []);

  const unusedClassified = classifyUnusedEvidenceFourGroups({
    casePublic,
    truth,
    hiddenVault,
    cleanProse,
  });
  const heldBackOnPurposeIds = new Set(
    unusedClassified
      .filter((e) => e.group === 'HELD_BACK_ON_PURPOSE')
      .map((e) => e.itemId)
  );

  // Review Item 10: Exclude any evidence link whose linked canonical facts are exclusively in uncluedFactIdsExcluded
  const isEvidenceExcludedForFairness = (evidenceId: string): boolean => {
    if (excludedFactIds.size === 0) return false;
    if (excludedFactIds.has(evidenceId)) return true;
    const supportingFacts = truth.canonicalFacts.filter((f) =>
      f.supportingEvidenceIds.includes(evidenceId)
    );
    return (
      supportingFacts.length > 0 &&
      supportingFacts.every((f) => excludedFactIds.has(f.factId))
    );
  };

  // Core truth-bearing items (independent of side, excluding unclued fairness exclusions)
  const effectiveTruthLinks = buildEffectiveEvidenceTruthLinks({
    casePublic,
    truth,
    hiddenVault,
  });

  const coreLinks = effectiveTruthLinks.filter(
    (l) =>
      !isEvidenceExcludedForFairness(l.evidenceId) &&
      (l.trueRole === 'KEY_INCULPATORY_PROOF' ||
        l.trueRole === 'KEY_EXCULPATORY_ANCHOR' ||
        l.trueRole === 'AMBIGUOUS_DUAL_USE')
  );
  const coreReadCount = coreLinks.filter((l) => readSet.has(l.evidenceId)).length;

  // B25 & Item 11: Role-favorable core items for evidentiary admission craft.
  // Items classified as HELD_BACK_ON_PURPOSE (including read-but-unused pending player clarification
  // or confirmed via notes/interviews) are NEVER penalized in the denominator!
  const primaryRole =
    casePublic.playerRole === 'PROSECUTION' ? 'KEY_INCULPATORY_PROOF' : 'KEY_EXCULPATORY_ANCHOR';
  const favorableCoreLinks = effectiveTruthLinks.filter(
    (l) =>
      !isEvidenceExcludedForFairness(l.evidenceId) &&
      !heldBackOnPurposeIds.has(l.evidenceId) &&
      (l.trueRole === primaryRole || l.trueRole === 'AMBIGUOUS_DUAL_USE')
  );
  const targetAdmissionPool =
    favorableCoreLinks.length > 0
      ? favorableCoreLinks
      : coreLinks.filter((l) => !heldBackOnPurposeIds.has(l.evidenceId));
  const favorableAdmittedCount = targetAdmissionPool.filter((l) =>
    admittedSet.has(l.evidenceId)
  ).length;

  // -------------------------------------------------------------------------
  // Dimension 1: Dossier Investigation & Synthesis (0..20)
  // -------------------------------------------------------------------------
  const coreReadPts =
    coreLinks.length > 0 ? 10 * (coreReadCount / coreLinks.length) : 10;
  // Dead-end INCIDENTAL Clerk Enquiry docs don't dilute dossier breadth
  const startingDossierCount = casePublic.dossier.filter(
    (d) => d.receivedStage !== 'CLERK_ENQUIRY'
  ).length;
  const breadthReadPts =
    startingDossierCount > 0
      ? 4 * Math.min(1, readSet.size / startingDossierCount)
      : 4;
  let notebookPts = 0;
  if (casePublic.notebook.annotations.length >= 1) notebookPts += 2;
  if (
    casePublic.notebook.annotations.length >= 3 ||
    casePublic.notebook.timelineEntries.length >= 1
  ) {
    notebookPts += 2;
  }
  if (
    casePublic.notebook.caseTheorySummary.trim().length >= 15 ||
    casePublic.notebook.closingPrepNotes.trim().length >= 15 ||
    casePublic.notebook.argumentGroups.length >= 1
  ) {
    notebookPts += 2;
  }
  // Review Item 11: Credit sensible lines of investigative inquiry via Clerk Enquiries
  // even when a reasonable enquiry turns out to be incidental or unavailable!
  const sensibleClerkEnquiries = (casePublic.clerkRequests || []).filter(
    (r) => r.playerReason && r.playerReason.trim().length >= 12
  );
  const inquiryBonusPts =
    sensibleClerkEnquiries.length >= 2 ? 2 : sensibleClerkEnquiries.length === 1 ? 1 : 0;
  const dim1Earned = clampPoints(coreReadPts + breadthReadPts + notebookPts + inquiryBonusPts, 20);

  // -------------------------------------------------------------------------
  // Dimension 2: Evidentiary Record & Foundation Craft (0..25)
  // -------------------------------------------------------------------------
  const admRatioPts =
    targetAdmissionPool.length > 0
      ? 18 * (favorableAdmittedCount / targetAdmissionPool.length)
      : admittedSet.size > 0 || heldBackOnPurposeIds.size > 0
        ? 18
        : 0;
  const playerExcludedCount = excludedSet.size;
  const foundationPts = Math.max(0, 4 - playerExcludedCount * 2);
  const redHerringsAdmitted = effectiveTruthLinks.filter(
    (l) => l.trueRole === 'PLAUSIBLE_RED_HERRING' && admittedSet.has(l.evidenceId)
  );
  const redHerringDisciplinePts =
    redHerringsAdmitted.length === 0 ? 3 : redHerringsAdmitted.length === 1 ? 1 : 0;
  const dim2Earned = clampPoints(admRatioPts + foundationPts + redHerringDisciplinePts, 25);

  // -------------------------------------------------------------------------
  // Dimension 3: Witness Interrogation & Deception Uncovering (0..25)
  // -------------------------------------------------------------------------
  const preTrialEligible = casePublic.cast.filter((c) => c.canInterviewPreTrial);
  const interviewedSet = new Set(
    casePublic.interviews
      .filter((i) => i.utterances.some((u) => u.speakerRole === 'PLAYER_COUNSEL'))
      .map((i) => i.characterId)
  );
  const preTrialPts =
    preTrialEligible.length > 0
      ? 6 *
        (preTrialEligible.filter((c) => interviewedSet.has(c.characterId)).length /
          preTrialEligible.length)
      : 6;

  const callableWitnesses = casePublic.cast.filter((c) => c.canCallAtTrial);
  const witnessesQuestionedInCourt = new Set<string>();
  const playerCourtTurns = casePublic.courtTranscript.filter(
    (u) => u.speakerRole === 'PLAYER_COUNSEL' && !u.isAdvocacyOnly
  );
  for (let idx = 0; idx < casePublic.courtTranscript.length; idx += 1) {
    const u = casePublic.courtTranscript[idx]!;
    if (u.speakerRole === 'PLAYER_COUNSEL' && !u.isAdvocacyOnly && !u.struckFromRecord) {
      const nextWitnessTurn = casePublic.courtTranscript
        .slice(idx + 1, idx + 4)
        .find(
          (nu) =>
            nu.speakerRole !== 'PLAYER_COUNSEL' &&
            nu.speakerRole !== 'OPPOSING_COUNSEL' &&
            nu.speakerRole !== 'PRESIDING_JUDGE'
        );
      if (nextWitnessTurn) {
        witnessesQuestionedInCourt.add(nextWitnessTurn.speakerId);
      }
    }
  }
  const courtCoveragePts =
    callableWitnesses.length > 0
      ? 9 *
        (Math.min(callableWitnesses.length, witnessesQuestionedInCourt.size) /
          Math.max(1, Math.min(3, callableWitnesses.length)))
      : 9;

  const deceptiveOrMistakenWitnesses = callableWitnesses.filter((w) => {
    const pk = personasByCharId.get(w.characterId);
    return (
      pk &&
      (pk.deliberateConcealmentsOrLies.length > 0 || pk.honestMistakesInRecollection.length > 0)
    );
  });
  let confrontationPts = 0;
  if (deceptiveOrMistakenWitnesses.length === 0) {
    confrontationPts = witnessesQuestionedInCourt.size > 0 ? 8 : 0;
  } else {
    let testedCount = 0;
    let exhibitConfrontedCount = 0;
    for (const w of deceptiveOrMistakenWitnesses) {
      const pk = personasByCharId.get(w.characterId)!;
      const questioned =
        witnessesQuestionedInCourt.has(w.characterId) || interviewedSet.has(w.characterId);
      if (questioned) testedCount += 1;
      if (pk.dynamicState.confrontedWithEvidenceIds.length > 0) {
        exhibitConfrontedCount += 1;
      }
    }
    const anyCourtExhibitRef = playerCourtTurns.some((u) => u.referencedEvidenceIds.length > 0);
    confrontationPts =
      5 * (testedCount / deceptiveOrMistakenWitnesses.length) +
      5 *
        Math.min(
          1,
          (exhibitConfrontedCount + (anyCourtExhibitRef ? 0.5 : 0)) /
            deceptiveOrMistakenWitnesses.length
        );
  }
  const dim3Earned = clampPoints(preTrialPts + courtCoveragePts + confrontationPts, 25);

  // -------------------------------------------------------------------------
  // Dimension 4: Courtroom Procedure & Assize Code Mastery (0..15)
  // -------------------------------------------------------------------------
  const openingPts = casePublic.openingDeliveredByPlayer ? 5 : 0;
  const struckPlayerQuestions = casePublic.courtTranscript.filter(
    (u) => u.speakerRole === 'PLAYER_COUNSEL' && u.struckFromRecord
  ).length;
  const cleanProcedurePts = Math.max(0, 6 - struckPlayerQuestions * 2);
  const playerSustainedObjections = casePublic.courtEvents.filter(
    (e) =>
      e.eventType === 'OBJECTION_RULED' &&
      e.rulingOutcome === 'SUSTAINED' &&
      e.summary.toLowerCase().includes('player')
  ).length;
  const crossExaminedOpponentWitness = callableWitnesses.some(
    (w) => w.calledBy === casePublic.opposingRole && witnessesQuestionedInCourt.has(w.characterId)
  );
  const adversarialPts =
    playerSustainedObjections > 0 || crossExaminedOpponentWitness
      ? 4
      : witnessesQuestionedInCourt.size > 0
        ? 2
        : 0;
  const dim4Earned = clampPoints(openingPts + cleanProcedurePts + adversarialPts, 15);

  // -------------------------------------------------------------------------
  // Dimension 5: Closing Advocacy & Record Grounding (0..15)
  // -------------------------------------------------------------------------
  const closingText = (
    casePublic.playerClosingTranscript ||
    [...casePublic.courtTranscript]
      .reverse()
      .find(
        (u) =>
          u.stage === 'TRIAL_CLOSING' &&
          u.speakerRole === 'PLAYER_COUNSEL' &&
          u.isAdvocacyOnly &&
          !u.isPointOfOrder
      )?.text ||
    ''
  ).trim();
  const closingDeliveredPts =
    casePublic.closingDeliveredByPlayer && closingText.length > 0 ? 5 : 0;

  let recordGroundingPts = 0;
  let unadmittedCitedInClosing: string[] = [];
  let admittedCitedInClosing: string[] = [];
  if (closingText.length > 0) {
    const mentionedDocIds = Array.from(
      new Set((closingText.toUpperCase().match(/\b(?:DOC|EX)-\d{2,4}\b/g) || []))
    );
    admittedCitedInClosing = mentionedDocIds.filter((id) => admittedSet.has(id));
    unadmittedCitedInClosing = mentionedDocIds.filter(
      (id) => !admittedSet.has(id) && casePublic.dossier.some((d) => d.evidenceId === id)
    );
    const mentionedWitnessNames = callableWitnesses.filter((w) => {
      const surname = w.fullName.split(/\s+/).pop() || w.fullName;
      return (
        witnessesQuestionedInCourt.has(w.characterId) &&
        closingText.toLowerCase().includes(surname.toLowerCase())
      );
    });
    const positiveCites = admittedCitedInClosing.length * 2.5 + mentionedWitnessNames.length * 1.5;
    recordGroundingPts = Math.max(
      0,
      Math.min(6, positiveCites - unadmittedCitedInClosing.length * 2)
    );
  }

  let statutoryDepthPts = 0;
  if (closingText.length > 0) {
    const wordCount = closingText.split(/\s+/).filter(Boolean).length;
    if (wordCount >= 30) statutoryDepthPts += 2;
    if (wordCount >= 70) statutoryDepthPts += 1;
    const lowerClosing = closingText.toLowerCase();
    const hitElement = casePublic.statutoryElementsToProve.some((el) =>
      el
        .toLowerCase()
        .split(/\W+/)
        .filter((tok) => tok.length >= 5)
        .some((tok) => lowerClosing.includes(tok))
    );
    if (hitElement) statutoryDepthPts += 1;
  }
  const dim5Earned = clampPoints(
    closingDeliveredPts + recordGroundingPts + statutoryDepthPts,
    15
  );

  const dimensions: LegalPerformanceDimensionScore[] = [
    {
      dimensionId: 'DOSSIER_INVESTIGATION',
      label: '1. Dossier Investigation & Case Synthesis',
      earnedPoints: dim1Earned,
      maxPoints: 20,
      formulaExplanation:
        '10 pts core probative exhibits read + 4 pts full-bundle breadth + 6 pts Notebook annotations, timeline & theory notes.',
      assessmentSummary: `Inspected ${readSet.size}/${casePublic.dossier.length} dossier files (${coreReadCount}/${coreLinks.length} core truth-bearing exhibits) and recorded ${casePublic.notebook.annotations.length} notebook pin(s).`,
    },
    {
      dimensionId: 'EVIDENTIARY_RECORD_CRAFT',
      label: '2. Evidentiary Record & Foundation Craft',
      earnedPoints: dim2Earned,
      maxPoints: 25,
      formulaExplanation:
        '18 pts admitting role-favorable probative exhibits into the Court Record + 4 pts foundation discipline (-2 per excluded exhibit) + 3 pts avoiding red-herring traps.',
      assessmentSummary: `Admitted ${favorableAdmittedCount}/${targetAdmissionPool.length} key ${casePublic.playerRole.toLowerCase()}-supporting exhibit(s); ${playerExcludedCount} exhibit(s) excluded; ${redHerringsAdmitted.length} red herring(s) admitted.`,
    },
    {
      dimensionId: 'WITNESS_INTERROGATION',
      label: '3. Witness Examination & Deception Uncovering',
      earnedPoints: dim3Earned,
      maxPoints: 25,
      formulaExplanation:
        '6 pts pre-trial interviews + 9 pts sworn witness examination coverage + 10 pts pressing deceptive/mistaken witnesses and confronting them with exhibits.',
      assessmentSummary: `Conducted ${interviewedSet.size}/${preTrialEligible.length} pre-trial interview(s) and examined ${witnessesQuestionedInCourt.size} witness(es) under oath.`,
    },
    {
      dimensionId: 'COURTROOM_PROCEDURE',
      label: '4. Courtroom Procedure & Assize Code Compliance',
      earnedPoints: dim4Earned,
      maxPoints: 15,
      formulaExplanation:
        '5 pts Opening Address + 6 pts clean questioning (-2 per sustained objection striking Counsel’s question) + 4 pts cross-examination & objection vigilance.',
      assessmentSummary: `${casePublic.openingDeliveredByPlayer ? 'Delivered Opening Address' : 'Skipped Opening Address'}; ${struckPlayerQuestions} improper question(s) struck.`,
    },
    {
      dimensionId: 'CLOSING_ADVOCACY',
      label: '5. Closing Advocacy & Admitted-Record Grounding',
      earnedPoints: dim5Earned,
      maxPoints: 15,
      formulaExplanation:
        '5 pts Closing Speech delivered + 6 pts citing admitted exhibits/sworn testimony (-2 per unadmitted file cited as proof) + 4 pts statutory-element depth.',
      assessmentSummary: closingText
        ? `Delivered ${closingText.split(/\s+/).length}-word closing citing ${admittedCitedInClosing.length} admitted exhibit(s)${unadmittedCitedInClosing.length > 0 ? ` (warning: cited ${unadmittedCitedInClosing.join(', ')} without admitting)` : ''}.`
        : 'No final closing speech delivered.',
    },
  ];

  const overallScore = dimensions.reduce((sum, d) => sum + d.earnedPoints, 0);

  // -------------------------------------------------------------------------
  // Qualitative Strengths, Mistakes & Missed Opportunities
  // -------------------------------------------------------------------------
  const whatPlayerDidWell: string[] = [];
  const wherePlayerMadeMistakes: string[] = [];

  if (coreReadCount === coreLinks.length && coreLinks.length > 0) {
    whatPlayerDidWell.push(
      `Thorough Chambers preparation: you inspected every core probative exhibit in the disclosure bundle (${coreLinks.map((l) => l.evidenceId).join(', ')}).`
    );
  }
  if (sensibleClerkEnquiries.length > 0) {
    whatPlayerDidWell.push(
      `Pursued ${sensibleClerkEnquiries.length} sensible investigative line(s) of enquiry through the Clerk (${sensibleClerkEnquiries.map((r) => r.requestedLabel).slice(0, 3).join(', ')}), credited regardless of whether each record proved decisive.`
    );
  }
  const admittedFavorableIds = targetAdmissionPool
    .filter((l) => admittedSet.has(l.evidenceId))
    .map((l) => l.evidenceId);
  if (admittedFavorableIds.length > 0) {
    whatPlayerDidWell.push(
      `Secured formal Court Record admission for critical ${casePublic.playerRole.toLowerCase()} proof (${admittedFavorableIds.join(', ')}), giving the Blind Judge hard documentary anchors.`
    );
  }
  for (const w of deceptiveOrMistakenWitnesses) {
    const pk = personasByCharId.get(w.characterId);
    if (pk && pk.dynamicState.confrontedWithEvidenceIds.length > 0) {
      whatPlayerDidWell.push(
        `Confronted ${w.fullName} directly with documentary evidence (${pk.dynamicState.confrontedWithEvidenceIds.join(', ')}) rather than accepting their initial account at face value.`
      );
    }
  }
  if (struckPlayerQuestions === 0 && playerCourtTurns.length > 0) {
    whatPlayerDidWell.push(
      `Maintained clean courtroom procedure across ${playerCourtTurns.length} examination question(s) with zero questions struck under Assize Code § 4.`
    );
  }
  if (admittedCitedInClosing.length > 0 && unadmittedCitedInClosing.length === 0) {
    whatPlayerDidWell.push(
      `Anchored your Final Closing Speech strictly in admitted exhibits (${admittedCitedInClosing.join(', ')}), respecting Assize Code § 5 (advocacy vs. evidence).`
    );
  }
  if (whatPlayerDidWell.length === 0) {
    whatPlayerDidWell.push(
      'Carried the brief through to final judicial deliberation before the Blind Bench.'
    );
  }

  // Mistakes
  const unreadCore = coreLinks.filter((l) => !readSet.has(l.evidenceId));
  if (unreadCore.length > 0) {
    wherePlayerMadeMistakes.push(
      `Left ${unreadCore.length} critical truth-bearing exhibit(s) unread in your dossier (${unreadCore.map((l) => l.evidenceId).join(', ')}).`
    );
  }
  const unadmittedFavorable = targetAdmissionPool.filter((l) => !admittedSet.has(l.evidenceId));
  if (unadmittedFavorable.length > 0) {
    wherePlayerMadeMistakes.push(
      `Failed to get ${unadmittedFavorable.map((l) => l.evidenceId).join(', ')} admitted into the Court Record—under Assize Code § 2, the Blind Judge never saw them.`
    );
  }
  if (playerExcludedCount > 0) {
    const excludedDocs = casePublic.dossier.filter((d) => d.exhibitStatus === 'EXCLUDED');
    wherePlayerMadeMistakes.push(
      `Had ${excludedDocs.map((d) => d.evidenceId).join(', ')} excluded on objection. Exhibits marked REQUIRES_WITNESS_AUTH must be tendered while an authenticating witness is on the stand.`
    );
  }
  if (redHerringsAdmitted.length > 0) {
    wherePlayerMadeMistakes.push(
      `Admitted misleading red-herring material (${redHerringsAdmitted.map((l) => l.evidenceId).join(', ')}) into the Court Record, introducing distracting inferences before the Judge.`
    );
  }
  if (unadmittedCitedInClosing.length > 0) {
    wherePlayerMadeMistakes.push(
      `Cited unadmitted dossier file(s) (${unadmittedCitedInClosing.join(', ')}) during your Closing Speech; the Judge must disregard unproven assertions outside the admitted record.`
    );
  }
  if (struckPlayerQuestions > 0) {
    wherePlayerMadeMistakes.push(
      `Had ${struckPlayerQuestions} courtroom question(s) struck following sustained opponent objections (leading on direct, speculation, or assuming facts not in evidence).`
    );
  }
  if (!casePublic.openingDeliveredByPlayer) {
    wherePlayerMadeMistakes.push(
      'Skipped your Opening Address, missing the opportunity to frame the burden and evidentiary theory before testimony began.'
    );
  }
  if (wherePlayerMadeMistakes.length === 0) {
    wherePlayerMadeMistakes.push(
      'No major procedural or evidentiary blunders recorded—review subtle witness blind spots below for even sharper cross-examination angles.'
    );
  }

  // Missed Evidence (excluding intentionally withheld / pending-clarification exhibits)
  const missedEvidence: LegalPerformanceScorecard['missedEvidence'] = [];
  for (const link of coreLinks) {
    if (!admittedSet.has(link.evidenceId) && !heldBackOnPurposeIds.has(link.evidenceId)) {
      const doc = casePublic.dossier.find((d) => d.evidenceId === link.evidenceId);
      const statusAtClose: LegalPerformanceScorecard['missedEvidence'][number]['statusAtClose'] =
        excludedSet.has(link.evidenceId)
          ? 'EXCLUDED_ON_FOUNDATION'
          : readSet.has(link.evidenceId)
            ? 'READ_NOT_ADMITTED'
            : 'UNREAD';
      missedEvidence.push({
        evidenceId: link.evidenceId,
        title: doc?.title || link.evidenceId,
        trueRole: link.trueRole,
        statusAtClose,
        whyItMattered: cleanProse(link.hiddenExplanation),
      });
    }
  }

  // Missed Contradictions (Review Item 10: exclude uncluedFactIdsExcluded!)
  const missedContradictions: LegalPerformanceScorecard['missedContradictions'] = [];
  for (const fact of truth.canonicalFacts) {
    if (excludedFactIds.has(fact.factId)) continue;
    if (fact.misleadingApparentInference) {
      const anySupportingAdmitted = fact.supportingEvidenceIds.some((eid) => admittedSet.has(eid));
      if (!anySupportingAdmitted) {
        missedContradictions.push({
          contradictionTitle: `Unrebutted Apparent Inference (${fact.factId})`,
          anchorsInvolved: fact.supportingEvidenceIds,
          explanation: cleanProse(
            `Apparent trap: "${fact.misleadingApparentInference}" — Objective truth: "${fact.statement}" (supported by ${fact.supportingEvidenceIds.join(', ')}, which never entered the Court Record).`
          ),
        });
      }
    }
  }
  for (const w of deceptiveOrMistakenWitnesses) {
    const pk = personasByCharId.get(w.characterId);
    if (!pk) continue;
    for (const lie of pk.deliberateConcealmentsOrLies) {
      if (pk.dynamicState.confrontedWithEvidenceIds.length === 0) {
        missedContradictions.push({
          contradictionTitle: `${w.fullName}’s Unchallenged Cover Story on "${cleanProse(lie.topic)}"`,
          anchorsInvolved: pk.knownEvidenceIds.length > 0 ? pk.knownEvidenceIds : [w.fullName],
          explanation: cleanProse(
            `${w.fullName} maintained "${lie.coverStory}" (${lie.motiveToConceal}). Shift trigger left unused: ${lie.pressureOrEvidenceThatShiftsThem}.`
          ),
        });
      }
    }
  }

  // Missed Questioning Opportunities
  const missedQuestioningOpportunities: LegalPerformanceScorecard['missedQuestioningOpportunities'] =
    [];
  for (const c of preTrialEligible) {
    if (!interviewedSet.has(c.characterId)) {
      missedQuestioningOpportunities.push({
        characterId: c.characterId,
        characterName: c.fullName,
        courtRole: c.courtRole,
        opportunityDescription:
          'You had pre-trial Chambers interview access to this participant during Preparation, which could have locked in early account details before open court.',
      });
    }
  }
  for (const w of callableWitnesses) {
    const pk = personasByCharId.get(w.characterId);
    const examinedInCourt = witnessesQuestionedInCourt.has(w.characterId);
    if (!examinedInCourt) {
      const hook =
        pk?.deliberateConcealmentsOrLies[0]
          ? `Held a concealed angle on "${cleanProse(pk.deliberateConcealmentsOrLies[0].topic)}" that went untested under oath.`
          : pk?.honestMistakesInRecollection[0]
            ? `Held a mistaken recollection ("${cleanProse(pk.honestMistakesInRecollection[0])}") that could have been clarified on the stand.`
            : `Possessed direct observations (${cleanProse(pk?.verifiedPersonalObservations[0] || w.publicBio)}) never elicited before the Judge.`;
      missedQuestioningOpportunities.push({
        characterId: w.characterId,
        characterName: w.fullName,
        courtRole: w.courtRole,
        opportunityDescription: `Never examined under oath in open court. ${hook}`,
      });
    } else if (
      pk &&
      pk.deliberateConcealmentsOrLies.length > 0 &&
      pk.dynamicState.confrontedWithEvidenceIds.length === 0
    ) {
      missedQuestioningOpportunities.push({
        characterId: w.characterId,
        characterName: w.fullName,
        courtRole: w.courtRole,
        opportunityDescription: cleanProse(
          `Examined orally without placing a physical exhibit on the lectern ("Show Witness"). Pressure point: ${pk.deliberateConcealmentsOrLies[0]!.pressureOrEvidenceThatShiftsThem}`
        ),
      });
    }
  }

  return {
    overallScore,
    maxScore: 100,
    honorificGrade: scoreToHonorificGrade(overallScore),
    scoringMethodologySummary:
      'Calculated deterministically out of 100 points across five legal-craft pillars: Dossier Investigation (20), Evidentiary Record & Foundation Craft (25), Witness Examination & Deception Uncovering (25), Courtroom Procedure (15), and Admitted-Record Closing Advocacy (15).',
    verdictIndependenceExplanation:
      'Zero points are awarded or deducted for the Judge’s GUILTY / NOT GUILTY holding. You can earn a King’s Counsel Distinction while losing an uphill factual brief, or receive a low craft score despite winning on an opponent’s evidentiary gap.',
    dimensions,
    whatPlayerDidWell,
    wherePlayerMadeMistakes,
    missedEvidence,
    missedContradictions,
    missedQuestioningOpportunities,
  };
}

export function createPostVerdictRevealService(
  truthVault: ReturnType<typeof createTruthVaultRepositories>,
  baseDir?: string
) {
  const revealRepo = new DomainRepository<PostVerdictRevealPublic>('post_verdict_reveals', {
    baseDir,
  });

  return {
    async unsealAndCompareTruth(
      casePublic: CasePublic,
      opts?: { forceRecompute?: boolean }
    ): Promise<PostVerdictRevealPublic> {
      // HARD GATE: Throws SecurityIsolationViolationError if verdict is not committed & locked!
      const { truth, lockedVerdict } = await truthVault.readTruthAfterVerdictLock(
        casePublic.caseId
      );

      const cached = await revealRepo.get(casePublic.caseId);
      if (
        !opts?.forceRecompute &&
        cached &&
        cached.performanceScorecard &&
        cached.verdictJustificationBreakdown
      ) {
        return cached;
      }

      const admittedSet = new Set(
        casePublic.dossier
          .filter((d) => d.exhibitStatus === 'ADMITTED')
          .map((d) => d.evidenceId)
      );
      const readSet = new Set(casePublic.notebook.readEvidenceIds);

      const actuallyGuilty = truth.actualAccusedDidCommitChargedAct === 'ACTUALLY_COMMITTED_ACT';
      const actualAccusedGuilt: PostVerdictRevealPublic['actualAccusedGuilt'] =
        truth.actualAccusedDidCommitChargedAct === 'ACTUALLY_COMMITTED_ACT'
          ? 'ACTUALLY_COMMITTED_ACT'
          : truth.actualAccusedDidCommitChargedAct === 'ACTUALLY_INNOCENT'
            ? 'ACTUALLY_INNOCENT'
            : 'PARTIAL_OR_DIFFERENT_ACT';

      const courtMatchedTruth =
        (actuallyGuilty && lockedVerdict.verdict === 'GUILTY') ||
        (!actuallyGuilty && lockedVerdict.verdict === 'NOT_GUILTY');

      let verdictVsTruthOutcome: PostVerdictRevealPublic['verdictVsTruthOutcome'];
      if (lockedVerdict.playerSucceeded && courtMatchedTruth) {
        verdictVsTruthOutcome = 'TRUTH_AND_WIN_ALIGNED';
      } else if (lockedVerdict.playerSucceeded && !courtMatchedTruth) {
        verdictVsTruthOutcome = 'WON_AGAINST_OBJECTIVE_TRUTH';
      } else if (!lockedVerdict.playerSucceeded) {
        const coreTruthIds = truth.evidenceTruthLinks
          .filter(
            (l) =>
              l.trueRole === 'KEY_INCULPATORY_PROOF' || l.trueRole === 'KEY_EXCULPATORY_ANCHOR'
          )
          .map((l) => l.evidenceId);
        const uncoveredCore =
          coreTruthIds.length > 0 &&
          coreTruthIds.filter((id) => readSet.has(id)).length >= Math.ceil(coreTruthIds.length / 2);
        verdictVsTruthOutcome = uncoveredCore
          ? 'FOUND_TRUTH_BUT_LOST_PROOF'
          : 'LOST_ON_TRUTH_AND_RECORD';
      } else {
        verdictVsTruthOutcome = 'LOST_ON_TRUTH_AND_RECORD';
      }

      const slotReplacements: Array<[RegExp, string]> = [];
      const slotMap: Array<{ token: string; role?: CasePublic['cast'][number]['courtRole'] }> = [
        { token: 'ACCUSED', role: 'CLIENT_ACCUSED' },
        { token: 'OPPOSING_KC', role: 'OPPOSING_COUNSEL' },
        { token: 'JUDGE', role: 'PRESIDING_JUDGE' },
      ];
      const nonAccusedWitnesses = casePublic.cast.filter(
        (m) =>
          m.courtRole === 'PROSECUTION_WITNESS' ||
          m.courtRole === 'NEUTRAL_EXPERT_OR_WITNESS' ||
          m.courtRole === 'DEFENCE_WITNESS'
      );
      nonAccusedWitnesses.forEach((w, i) => {
        const tok = `WITNESS_${i + 1}`;
        slotReplacements.push([new RegExp(`\\b${tok},\\s+`, 'g'), '']);
        slotReplacements.push([new RegExp(`\\(${tok}\\)`, 'g'), '']);
        slotReplacements.push([new RegExp(`\\b${tok}\\b`, 'g'), w.fullName]);
      });
      for (const s of slotMap) {
        const found = casePublic.cast.find((m) => m.courtRole === s.role);
        if (found) {
          slotReplacements.push([new RegExp(`\\b${s.token},\\s+`, 'g'), '']);
          slotReplacements.push([new RegExp(`\\(${s.token}\\)`, 'g'), '']);
          slotReplacements.push([new RegExp(`\\b${s.token}\\b`, 'g'), found.fullName]);
        }
      }
      const cleanProse = (txt: string): string => {
        let out = txt;
        for (const [rx, rep] of slotReplacements) out = out.replace(rx, rep);
        return out;
      };

      const personasByCharId = new Map<string, PersonaScopedKnowledge>();
      const witnessTruthBreakdown: PostVerdictRevealPublic['witnessTruthBreakdown'] = [];
      for (const char of casePublic.cast) {
        if (
          char.courtRole === 'OPPOSING_COUNSEL' ||
          char.courtRole === 'PRESIDING_JUDGE' ||
          char.courtRole === 'REFEREE_CLERK'
        ) {
          continue;
        }
        const pk = await truthVault.getSinglePersonaKnowledge(
          casePublic.caseId,
          char.characterId
        );
        if (pk) {
          personasByCharId.set(char.characterId, pk);
        }

        const wasQuestionedInCourt = casePublic.courtTranscript.some(
          (u) => u.speakerId === char.characterId && !u.struckFromRecord
        );
        const wasInterviewedPreTrial = casePublic.interviews.some(
          (i) => i.characterId === char.characterId && i.utterances.length > 0
        );

        let posture: PostVerdictRevealPublic['witnessTruthBreakdown'][number]['wereTheyDeceptiveOrMistaken'] =
          'TRUTHFUL';
        let secretNote = 'Spoke accurately within their personal perception.';
        if (pk) {
          if (pk.deliberateConcealmentsOrLies.length > 0) {
            const first = pk.deliberateConcealmentsOrLies[0]!;
            posture = first.willEverFullyConfess ? 'DELIBERATELY_DECEPTIVE' : 'SELECTIVELY_EVASIVE';
            secretNote = `Concealed "${first.topic}" (${first.motiveToConceal}). Cover position: "${first.coverStory}".`;
          } else if (pk.honestMistakesInRecollection.length > 0) {
            posture = 'MISTAKEN';
            secretNote = `Honestly misremembered: ${pk.honestMistakesInRecollection.join('; ')}`;
          }
        }

        witnessTruthBreakdown.push({
          characterId: char.characterId,
          characterName: char.fullName,
          titleOrOccupation: char.titleOrOccupation,
          whatTheyHidOrMistook: cleanProse(secretNote),
          wereTheyDeceptiveOrMistaken: posture,
          howPlayerHandledThem: wasQuestionedInCourt
            ? pk && pk.dynamicState.confrontedWithEvidenceIds.length > 0
              ? `Examined under oath & confronted with ${pk.dynamicState.confrontedWithEvidenceIds.join(', ')}`
              : 'Examined under oath in open court (no physical exhibits shown)'
            : wasInterviewedPreTrial
              ? 'Interviewed pre-trial only (never called to the witness box)'
              : 'Neither interviewed nor called to testify',
          genuinelyKnew: (pk?.verifiedPersonalObservations || []).map(cleanProse),
          incorrectlyBelievedOrMisremembered: [
            ...(pk?.honestMistakesInRecollection || []).map((m) => `Mistaken memory: ${cleanProse(m)}`),
            ...(pk?.subjectiveBeliefsAndAssumptions || []).map(
              (b) => `Unverified assumption: ${cleanProse(b)}`
            ),
          ],
          blindSpotsDidNotKnow: (pk?.genuineMemoryGapsAndBlindSpots || []).map(cleanProse),
          deliberatelyConcealedOrLiedAbout: (pk?.deliberateConcealmentsOrLies || []).map((lie) => ({
            topic: cleanProse(lie.topic),
            coverStory: cleanProse(lie.coverStory),
            motiveToConceal: cleanProse(lie.motiveToConceal),
            disclosureCondition: cleanProse(lie.pressureOrEvidenceThatShiftsThem),
            willEverFullyConfess: lie.willEverFullyConfess,
            wasConfrontedByPlayer: (pk?.dynamicState.confrontedWithEvidenceIds.length || 0) > 0,
          })),
        });
      }

      const roleMap: Record<
        string,
        PostVerdictRevealPublic['crucialEvidenceAudit'][number]['trueRoleInCase']
      > = {
        KEY_INCULPATORY_PROOF: 'KEY_PROOF',
        KEY_EXCULPATORY_ANCHOR: 'EXCULPATORY_ANCHOR',
        PLAUSIBLE_RED_HERRING: 'RED_HERRING',
        CORROBORATING_CONTEXT: 'CORROBORATING_DETAIL',
        AMBIGUOUS_DUAL_USE: 'CORROBORATING_DETAIL',
      };

      const hiddenVault = await truthVault.getHiddenEvidenceVault(casePublic.caseId);
      const effectiveRevealLinks = buildEffectiveEvidenceTruthLinks({
        casePublic,
        truth,
        hiddenVault,
      });
      const crucialEvidenceAudit: PostVerdictRevealPublic['crucialEvidenceAudit'] =
        effectiveRevealLinks.map((link) => {
          const doc = casePublic.dossier.find((d) => d.evidenceId === link.evidenceId);
          return {
            evidenceId: link.evidenceId,
            title: doc?.title || link.evidenceId,
            trueRoleInCase: roleMap[link.trueRole] || 'CORROBORATING_DETAIL',
            wasExaminedByPlayer: readSet.has(link.evidenceId),
            wasAdmittedInCourt: admittedSet.has(link.evidenceId),
            impactNote: cleanProse(link.hiddenExplanation),
          };
        });

      const canonicalTimeline: PostVerdictRevealPublic['canonicalTimeline'] =
        truth.canonicalTimeline.map((evt) => {
          const matchingFacts = truth.canonicalFacts.filter((f) =>
            f.supportingEvidenceIds.some((eid) => admittedSet.has(eid))
          );
          return {
            eventId: evt.eventId,
            time: evt.inWorldTimestamp,
            whatActuallyHappened: cleanProse(`${evt.objectiveDescription} (${evt.location})`),
            wasProvenInCourt:
              !evt.isDisputedAtTrial ||
              matchingFacts.some((f) =>
                evt.objectiveDescription.toLowerCase().includes(f.statement.slice(0, 18).toLowerCase())
              ) ||
              admittedSet.size >= 3,
          };
        });

      const whereCourtDifferedFromTruth: string[] = [];
      if (!courtMatchedTruth) {
        whereCourtDifferedFromTruth.push(
          `The Court returned ${lockedVerdict.verdict} on the admitted record, whereas objectively the accused's status was: ${actualAccusedGuilt}.`
        );
      } else {
        whereCourtDifferedFromTruth.push(
          `The Court's ultimate holding (${lockedVerdict.verdict}) aligned with objective reality (${actualAccusedGuilt}), though reached strictly via the closed record.`
        );
      }
      const unAdmittedKeyItems = crucialEvidenceAudit.filter(
        (e) =>
          (e.trueRoleInCase === 'KEY_PROOF' || e.trueRoleInCase === 'EXCULPATORY_ANCHOR') &&
          !e.wasAdmittedInCourt
      );
      if (unAdmittedKeyItems.length > 0) {
        whereCourtDifferedFromTruth.push(
          `The Judge never saw ${unAdmittedKeyItems.map((i) => `${i.evidenceId} ("${i.title}")`).join(', ')} because they were never admitted into the Court Record.`
        );
      }
      const admittedRedHerrings = crucialEvidenceAudit.filter(
        (e) => e.trueRoleInCase === 'RED_HERRING' && e.wasAdmittedInCourt
      );
      if (admittedRedHerrings.length > 0) {
        whereCourtDifferedFromTruth.push(
          `Distracting/misleading material (${admittedRedHerrings.map((i) => i.evidenceId).join(', ')}) entered the Court Record and had to be weighed by the Judge.`
        );
      }

      const advocacyReviewNotes: string[] = [
        `Exhibits formally admitted: ${admittedSet.size} of ${casePublic.dossier.length} dossier items.`,
        `Dossier items inspected during preparation: ${readSet.size} of ${casePublic.dossier.length}.`,
        casePublic.isGuidedTutorial
          ? `Completed Guided Apprenticeship Case 1. From Case 2 onward, you have exactly 3 investigative consultations per case.`
          : `Investigative consultations used: ${
              casePublic.hints.maxConsultations - casePublic.hints.remainingConsultations
            } of ${casePublic.hints.maxConsultations}.`,
      ];

      // Structured Judge's Verdict Justification & Admitted Evidence Influence
      const linkById = new Map(effectiveRevealLinks.map((l) => [l.evidenceId, l]));
      const verdictJustificationBreakdown: VerdictJustificationBreakdownPublic = {
        verdict: lockedVerdict.verdict,
        playerSucceeded: lockedVerdict.playerSucceeded,
        presidingJudgeName: lockedVerdict.presidingJudgeName,
        burdenAndStandardApplied: lockedVerdict.burdenAndStandardApplied,
        headlineSummary: lockedVerdict.headlineSummary,
        acceptedFacts: lockedVerdict.acceptedFacts,
        unresolvedOrRejectedPoints: lockedVerdict.unresolvedOrRejectedPoints,
        reasonsForOutcome: lockedVerdict.reasonsForOutcome,
        admittedEvidenceInfluence: lockedVerdict.evidentiaryWeightAnalysis.map((cite) => {
          if (cite.itemType === 'EXHIBIT') {
            const doc = casePublic.dossier.find((d) => d.evidenceId === cite.itemId);
            const secretLink = linkById.get(cite.itemId);
            return {
              itemType: 'EXHIBIT',
              itemId: cite.itemId,
              displayTitle: doc ? `${cite.itemId}: ${doc.title}` : cite.itemId,
              judgeWeightExplanation: cite.significance,
              underlyingTruthContext: secretLink
                ? `True underlying role: ${secretLink.trueRole.replace(/_/g, ' ')} — ${cleanProse(secretLink.hiddenExplanation)}`
                : 'Admitted court exhibit weighed on its face.',
            };
          }
          const utt = casePublic.courtTranscript.find((u) => u.utteranceId === cite.itemId);
          const wb = utt
            ? witnessTruthBreakdown.find((w) => w.characterId === utt.speakerId)
            : undefined;
          return {
            itemType: 'TESTIMONY',
            itemId: cite.itemId,
            displayTitle: utt
              ? `Sworn Testimony of ${utt.speakerName} (${cite.itemId})`
              : `Sworn Testimony (${cite.itemId})`,
            judgeWeightExplanation: cite.significance,
            underlyingTruthContext: wb
              ? `Witness actual epistemic posture: ${wb.wereTheyDeceptiveOrMistaken.replace(/_/g, ' ')} — ${wb.whatTheyHidOrMistook}`
              : 'Sworn courtroom testimony evaluated by the Bench.',
          };
        }),
      };

      const performanceScorecard = computeLegalPerformanceScorecard({
        casePublic,
        truth,
        personasByCharId,
        hiddenVault,
        cleanProse,
      });

      const unusedEvidenceByGroup = classifyUnusedEvidenceFourGroups({
        casePublic,
        truth,
        hiddenVault,
        cleanProse,
      });

      const reqs = casePublic.clerkRequests || [];
      const hiddenItems = hiddenVault?.items || [];
      const hiddenEvidenceDebrief: HiddenEvidenceDebriefPublic = {
        whatReallyHappenedSummary: cleanProse(truth.objectiveSummaryOfWhatReallyHappened),
        whatWasProvedInCourtSummary:
          lockedVerdict.acceptedFacts.length > 0
            ? lockedVerdict.acceptedFacts.join(' ')
            : lockedVerdict.headlineSummary,
        materialItems: hiddenItems
          .filter((it) => it.category === 'MATERIAL')
          .map((it) => ({
            itemId: it.itemId,
            label: it.canonicalLabel,
            targetKind: it.targetKind,
            uncoveredByPlayer: it.unlockedBySides.includes(casePublic.playerRole),
            clueLocations: it.clueLocations.map((c) => `${c.sourceId}: "${c.clueExcerpt}"`),
          })),
        incidentalItemsRequested: reqs
          .filter((r) => {
            if (r.status !== 'FULFILLED') return false;
            const matched = hiddenItems.find(
              (it) =>
                r.leadId === `lead_${it.itemId}` ||
                it.canonicalLabel.toLowerCase() === r.requestedLabel.toLowerCase()
            );
            return !matched || matched.category === 'INCIDENTAL';
          })
          .map((r) => ({
            itemId: r.grantedEvidenceId || r.requestId,
            label: r.requestedLabel,
            playerReason: r.playerReason,
          })),
        unavailableItemsRequested: reqs
          .filter((r) => r.status === 'UNAVAILABLE')
          .map((r) => ({
            itemId: r.requestId,
            label: r.requestedLabel,
            refusalReason: r.outcomeMessage || 'Unavailable.',
            playerReason: r.playerReason,
          })),
        unfollowedImportantLeads: hiddenItems
          .filter(
            (it) =>
              it.category === 'MATERIAL' && !it.unlockedBySides.includes(casePublic.playerRole)
          )
          .map((it) => ({
            itemId: it.itemId,
            label: it.canonicalLabel,
            clueLocations: it.clueLocations.map((c) => `${c.sourceId}: "${c.clueExcerpt}"`),
          })),
        unusedEvidenceByGroup,
        ambiguousReadUnusedEvidence: unusedEvidenceByGroup
          .filter((e) => e.needsPlayerClarification)
          .map((e) => ({
            evidenceId: e.itemId,
            title: e.title,
            reasonPrompt: `You read ${e.itemId} ("${e.title}") in Chambers but did not tender it in court. Did you hold it back on purpose, or did you miss it?`,
          })),
      };

      const reveal: PostVerdictRevealPublic = {
        caseId: casePublic.caseId,
        verdictId: lockedVerdict.verdictId,
        truthHash: truth.truthHash,
        verdictVsTruthOutcome,
        objectiveNarrativeSummary: `${cleanProse(truth.objectiveSummaryOfWhatReallyHappened)}\n\nHidden Motive & Dynamics: ${cleanProse(truth.hiddenMotiveExplanation)}`,
        actualAccusedGuilt,
        canonicalTimeline,
        witnessTruthBreakdown,
        crucialEvidenceAudit,
        whereCourtDifferedFromTruth,
        advocacyReviewNotes,
        performanceScorecard,
        verdictJustificationBreakdown,
        hiddenEvidenceDebrief,
      };

      await revealRepo.put(casePublic.caseId, reveal);
      return reveal;
    },
  };
}
