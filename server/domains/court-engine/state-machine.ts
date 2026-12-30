/**
 * THE RECORD STANDS — Authoritative Courtroom & Preparation State Machine
 *
 * Enforces all procedural rules, stage transitions, witness access permissions,
 * exhibit marking/tendering/admission/exclusion, objection rulings, STT typo
 * correction bounds, transactional 3-consultation deductions, and immutable
 * verdict commitment on the backend.
 */

import crypto from 'node:crypto';
import {
  getJudicialFormsOfAddress,
  sanitizePlayerSubmittedText,
  stripAllStageDirections,
} from '../../../src/shared/completion-utils.js';
import type {
  AdvocateRole,
  ObjectionGround,
  ProceduralStage,
} from '../../../src/shared/rules.js';
import {
  deriveEffectiveTrialState,
  getEligibleTrialWitnessesForSide,
  type CasePublic,
  type CourtEventPublic,
  type EvidenceItemPublic,
  type TranscriptUtterance,
  type TrialProceedingsState,
  type VerdictLockedPublic,
} from '../../../src/shared/types.js';
import { DomainRepository } from '../../storage/store.js';
import type { HiddenEvidenceVault } from '../truth-vault/schema.js';
import { extractInvestigativeLeadsFromCase } from '../referee/clerk-enquiries.js';

export class LegalRuleError extends Error {
  public readonly statusCode: number;
  constructor(
    public readonly code: string,
    message: string,
    statusCode = 400
  ) {
    super(message);
    this.name = 'LegalRuleError';
    this.statusCode = statusCode;
  }
}

export function assertPlayerTurnForWitnessExamination(
  casePublic: CasePublic,
  characterId: string
): void {
  if (
    casePublic.currentStage !== 'TRIAL_PROSECUTION_CASE' &&
    casePublic.currentStage !== 'TRIAL_DEFENCE_CASE'
  ) {
    return;
  }
  const eff = deriveEffectiveTrialState(casePublic);
  if (eff.subPhase === 'OPPONENT_OPENING_DUE') {
    throw new LegalRuleError(
      'OUT_OF_TURN_QUESTION',
      'Crown Counsel has the floor to deliver the Crown Opening Address before witness examination begins.',
      409
    );
  }
  if (!casePublic.activeWitnessId) {
    throw new LegalRuleError(
      'NO_ACTIVE_WITNESS',
      eff.turnOwner === 'OPPOSING_COUNSEL'
        ? 'Opposing Counsel currently holds the floor to call the next witness.'
        : 'Call a witness to the Witness Box before beginning examination.',
      409
    );
  }
  if (casePublic.activeWitnessId !== characterId) {
    const activeW = casePublic.cast.find((m) => m.characterId === casePublic.activeWitnessId);
    throw new LegalRuleError(
      'NOT_ACTIVE_WITNESS',
      `${activeW?.fullName || 'Another witness'} is currently sworn in the Witness Box.`,
      409
    );
  }
  if (eff.turnOwner !== 'PLAYER') {
    throw new LegalRuleError(
      'OUT_OF_TURN_QUESTION',
      `Out-of-turn question blocked: Opposing Counsel currently holds the floor for ${eff.examinationLabel}. You may raise an objection or wait for your handover.`,
      409
    );
  }
}

function nextSeq(items: Array<{ sequenceNumber: number }>): number {
  return items.length === 0 ? 1 : Math.max(...items.map((i) => i.sequenceNumber)) + 1;
}

function createCourtEvent(
  stage: ProceduralStage,
  seq: number,
  eventType: CourtEventPublic['eventType'],
  actorName: string,
  summary: string,
  extra?: Partial<CourtEventPublic>
): CourtEventPublic {
  return {
    eventId: `evt_${crypto.randomBytes(6).toString('hex')}`,
    sequenceNumber: seq,
    timestamp: new Date().toISOString(),
    stage,
    eventType,
    actorName,
    summary,
    ...extra,
  };
}

/**
 * Word-level similarity check so players can fix material speech-recognition
 * mistakes (misheard names, numbers, exhibit IDs, homophones) without rewriting
 * the substantive argument after delivery (Section 2.D & Section 8).
 */
export function isPermissibleSttCorrection(original: string, corrected: string): {
  allowed: boolean;
  reason?: string;
} {
  const origClean = original.trim();
  const corrClean = corrected.trim();
  if (!corrClean) {
    return { allowed: false, reason: 'Corrected transcript cannot be empty.' };
  }
  if (origClean === corrClean) return { allowed: true };

  // Character length delta guard (allow reasonable expansion for exhibit IDs/names)
  const maxLen = Math.max(origClean.length, 40);
  if (Math.abs(corrClean.length - origClean.length) > Math.ceil(maxLen * 0.45)) {
    return {
      allowed: false,
      reason:
        'Transcript correction changes length too drastically. STT correction is for fixing speech-recognition errors, not rewriting your argument.',
    };
  }

  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  const origWords = tokenize(origClean);
  const corrWords = tokenize(corrClean);
  if (origWords.length <= 4) return { allowed: true };

  const origBag = new Map<string, number>();
  for (const w of origWords) origBag.set(w, (origBag.get(w) || 0) + 1);
  let overlap = 0;
  for (const w of corrWords) {
    const count = origBag.get(w) || 0;
    if (count > 0) {
      overlap += 1;
      origBag.set(w, count - 1);
    }
  }
  const ratio = overlap / Math.max(origWords.length, corrWords.length);
  if (ratio < 0.52) {
    return {
      allowed: false,
      reason:
        'Over 48% of the words changed. Please correct only speech-recognition mishearings while preserving your spoken statement.',
    };
  }
  return { allowed: true };
}

/**
 * A7 (with Round 3 fixed ceilings): Tight mishearing-only guard applied EXCLUSIVELY after
 * Opposing Counsel has already delivered their reply speech. Permits genuine ASR fixes
 * (names, figures, homophones — including several separate fixes across a long speech)
 * while enforcing fixed ceilings that NEVER grow with speech length:
 * - No added sentences (`corrSentenceCount <= origSentenceCount`)
 * - Character delta `<= min(45, max(12, ceil(len * 0.12)))`
 * - Net word-count delta `<= min(3, max(2, ceil(words * 0.08)))` (at most 3 extra/fewer words overall)
 * - Consecutive changed-word run `<= 4` words in a row (bridging lone 1-word function-word coincidences)
 * - Total word-level Levenshtein edit distance `<= min(12, max(2, floor(words * 0.15)))`
 */
const POST_REPLY_FUNCTION_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'is',
  'it',
  'of',
  'on',
  'or',
  'that',
  'the',
  'to',
  'was',
  'were',
  'with',
]);

function computeMaxConsecutiveChangedWordRun(origWords: string[], corrWords: string[]): number {
  const m = origWords.length;
  const n = corrWords.length;
  const lcs: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (origWords[i] === corrWords[j]) {
        lcs[i]![j] = lcs[i + 1]![j + 1]! + 1;
      } else {
        const down = lcs[i + 1]![j]!;
        const right = lcs[i]![j + 1]!;
        lcs[i]![j] = down >= right ? down : right;
      }
    }
  }

  // Collect matched (origIdx, corrIdx) pairs along the LCS alignment
  const anchors: Array<{ i: number; j: number; word: string }> = [];
  let ci = 0;
  let cj = 0;
  while (ci < m && cj < n) {
    if (origWords[ci] === corrWords[cj]) {
      anchors.push({ i: ci, j: cj, word: origWords[ci]! });
      ci += 1;
      cj += 1;
    } else if (lcs[ci + 1]![cj]! >= lcs[ci]![cj + 1]!) {
      ci += 1;
    } else {
      cj += 1;
    }
  }

  // Drop isolated single function-word anchors ("the", "to", "that", etc.) when flanked by
  // mismatch gaps on BOTH sides so a swapped sentence cannot split a rewrite across "the"/"that".
  const filteredAnchors: Array<{ i: number; j: number }> = [];
  for (let k = 0; k < anchors.length; k++) {
    const curr = anchors[k]!;
    if (POST_REPLY_FUNCTION_STOPWORDS.has(curr.word)) {
      const prevI = k === 0 ? -1 : anchors[k - 1]!.i;
      const prevJ = k === 0 ? -1 : anchors[k - 1]!.j;
      const nextI = k === anchors.length - 1 ? m : anchors[k + 1]!.i;
      const nextJ = k === anchors.length - 1 ? n : anchors[k + 1]!.j;
      const gapBefore = Math.max(curr.i - prevI - 1, curr.j - prevJ - 1);
      const gapAfter = Math.max(nextI - curr.i - 1, nextJ - curr.j - 1);
      if (gapBefore > 0 && gapAfter > 0) {
        continue;
      }
    }
    filteredAnchors.push({ i: curr.i, j: curr.j });
  }

  let maxRun = 0;
  let prevOrig = -1;
  let prevCorr = -1;
  for (const a of filteredAnchors) {
    const run = Math.max(a.i - prevOrig - 1, a.j - prevCorr - 1);
    if (run > maxRun) maxRun = run;
    prevOrig = a.i;
    prevCorr = a.j;
  }
  const tailRun = Math.max(m - prevOrig - 1, n - prevCorr - 1);
  if (tailRun > maxRun) maxRun = tailRun;
  return maxRun;
}

function isPermissiblePostReplyMishearingCorrection(
  original: string,
  corrected: string
): { allowed: boolean; reason?: string } {
  const origClean = original.trim();
  const corrClean = corrected.trim();
  if (!corrClean) {
    return { allowed: false, reason: 'Corrected transcript cannot be empty.' };
  }
  if (origClean === corrClean) return { allowed: true };

  // 1. Block appending new sentences after hearing opposing counsel's reply
  const splitSentences = (s: string) =>
    s
      .split(/(?<=[.!?])\s+/)
      .map((part) => part.trim())
      .filter((part) => /[a-zA-Z0-9]/.test(part));
  const origSentences = splitSentences(origClean);
  const corrSentences = splitSentences(corrClean);
  const origSentenceCount = Math.max(1, origSentences.length);
  const corrSentenceCount = corrSentences.length;
  if (corrSentenceCount > origSentenceCount) {
    return {
      allowed: false,
      reason:
        'Cannot add new sentences after opposing counsel has replied. Only speech-recognition mishearing corrections are permitted.',
    };
  }

  // 2. Fixed-ceiling character & net word-count delta guard (never grows unboundedly with speech length)
  const maxCharDelta = Math.min(45, Math.max(12, Math.ceil(origClean.length * 0.12)));
  if (Math.abs(corrClean.length - origClean.length) > maxCharDelta) {
    return {
      allowed: false,
      reason:
        'Post-reply edit changes speech length beyond mishearing bounds. Only speech-recognition mishearing corrections are permitted.',
    };
  }

  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9£.-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  const origWords = tokenize(origClean);
  const corrWords = tokenize(corrClean);
  if (origWords.length === 0) return { allowed: false };

  const maxWordCountDelta = Math.min(3, Math.max(2, Math.ceil(origWords.length * 0.08)));
  if (Math.abs(corrWords.length - origWords.length) > maxWordCountDelta) {
    return {
      allowed: false,
      reason:
        'Post-reply edit adds or removes more than 3 words. Only speech-recognition mishearing corrections are permitted.',
    };
  }

  // 3. Consecutive changed-word ceiling: at most 4 changed words in a row
  const maxConsecutiveChanged = computeMaxConsecutiveChangedWordRun(origWords, corrWords);
  if (maxConsecutiveChanged > 4) {
    return {
      allowed: false,
      reason:
        'Post-reply edit rewrites more than 4 consecutive words. Only speech-recognition mishearing corrections are permitted.',
    };
  }

  // 4. Word-level Levenshtein edit distance (in-order) with fixed ceiling of 12 total word edits
  const m = origWords.length;
  const n = corrWords.length;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = origWords[i - 1] === corrWords[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  const wordEditDistance = dp[n]!;
  const maxAllowedWordEdits = Math.min(12, Math.max(2, Math.floor(origWords.length * 0.15)));
  if (wordEditDistance > maxAllowedWordEdits) {
    return {
      allowed: false,
      reason:
        'Post-reply edit alters too many words. Only speech-recognition mishearing corrections are permitted.',
    };
  }

  return { allowed: true };
}

export function createCourtEngine(baseDir?: string) {
  const casesRepo = new DomainRepository<CasePublic>('cases_public', { baseDir });
  const lockedVerdictRepo = new DomainRepository<VerdictLockedPublic>('verdicts_locked', {
    immutableOnceWritten: true,
    baseDir,
  });
  const hiddenVaultRepo = new DomainRepository<HiddenEvidenceVault>('hidden_evidence_vault', {
    baseDir,
  });

  async function requireOwnedCase(caseId: string, _playerId?: string): Promise<CasePublic> {
    const c = await casesRepo.get(caseId);
    if (!c) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} does not exist.`);
    return c;
  }

  return {
    casesRepo,
    lockedVerdictRepo,

    async getCase(caseId: string): Promise<CasePublic | null> {
      return casesRepo.get(caseId);
    },

    async advanceStage(caseId: string, targetStage: ProceduralStage): Promise<CasePublic> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        if (curr.verdict && targetStage !== 'VERDICT_LOCKED' && targetStage !== 'POST_TRIAL_REVEAL') {
          throw new LegalRuleError(
            'VERDICT_ALREADY_LOCKED',
            'Judgment has been locked; trial proceedings cannot be reopened.'
          );
        }
        if (targetStage === 'POST_TRIAL_REVEAL' && (!curr.verdict || !curr.verdict.immutableLock)) {
          throw new LegalRuleError(
            'REVEAL_BEFORE_VERDICT_FORBIDDEN',
            'Cannot enter Post-Trial Reveal until the Judge has committed and locked the verdict.'
          );
        }

        curr.currentStage = targetStage;
        curr.activeWitnessId =
          targetStage === 'TRIAL_PROSECUTION_CASE' || targetStage === 'TRIAL_DEFENCE_CASE'
            ? curr.activeWitnessId
            : null;
        curr.activeExaminationMode = curr.activeWitnessId ? curr.activeExaminationMode : null;
        curr.pendingObjection = null;
        curr.updatedAt = new Date().toISOString();

        curr.courtEvents.push(
          createCourtEvent(
            targetStage,
            nextSeq(curr.courtEvents),
            'STAGE_CHANGED',
            'Clerk of Assize',
            `Proceedings advanced to: ${targetStage}`
          )
        );
        if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes(`STAGE_${targetStage}`)) {
          curr.hints.completedTutorialCheckpoints.push(`STAGE_${targetStage}`);
        }
        return { next: curr, result: curr };
      });
    },

    /**
     * Mark evidence as read, toggle bookmark, or update private notebook.
     */
    async markEvidenceRead(
      caseId: string,
      evidenceId: string,
      hiddenVault?: HiddenEvidenceVault | null
    ): Promise<CasePublic> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        const exists = curr.dossier.some((d) => d.evidenceId === evidenceId);
        if (!exists) {
          throw new LegalRuleError('INVALID_EXHIBIT_ID', `Exhibit ${evidenceId} is not in your dossier.`);
        }
        if (!curr.notebook.readEvidenceIds.includes(evidenceId)) {
          curr.notebook.readEvidenceIds.push(evidenceId);
        }
        if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes('READ_FIRST_DOCUMENT')) {
          curr.hints.completedTutorialCheckpoints.push('READ_FIRST_DOCUMENT');
        }
        // Review 2 Item 2: Surface leads ONLY once the player actually opens the document mentioning them!
        if (hiddenVault !== undefined) {
          curr.investigativeLeads = extractInvestigativeLeadsFromCase({
            casePublic: curr,
            hiddenVault,
          });
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    async toggleBookmark(caseId: string, evidenceId: string): Promise<CasePublic> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        if (!curr.dossier.some((d) => d.evidenceId === evidenceId)) {
          throw new LegalRuleError('INVALID_EXHIBIT_ID', `Exhibit ${evidenceId} is not in your dossier.`);
        }
        const idx = curr.notebook.bookmarkedEvidenceIds.indexOf(evidenceId);
        if (idx >= 0) {
          curr.notebook.bookmarkedEvidenceIds.splice(idx, 1);
        } else {
          curr.notebook.bookmarkedEvidenceIds.push(evidenceId);
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    async updateNotebook(
      caseId: string,
      patch: Partial<
        Pick<
          CasePublic['notebook'],
          | 'caseTheorySummary'
          | 'closingPrepNotes'
          | 'annotations'
          | 'timelineEntries'
          | 'argumentGroups'
          | 'witnessQuestions'
          | 'liveWitnessNotes'
          | 'witnessFreeformScratchpad'
        >
      >
    ): Promise<CasePublic> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        if (patch.caseTheorySummary !== undefined) {
          curr.notebook.caseTheorySummary = String(patch.caseTheorySummary).slice(0, 8000);
        }
        if (patch.closingPrepNotes !== undefined) {
          curr.notebook.closingPrepNotes = String(patch.closingPrepNotes).slice(0, 8000);
        }
        if (patch.annotations !== undefined && Array.isArray(patch.annotations)) {
          curr.notebook.annotations = patch.annotations;
        }
        if (patch.timelineEntries !== undefined && Array.isArray(patch.timelineEntries)) {
          curr.notebook.timelineEntries = patch.timelineEntries;
        }
        if (patch.argumentGroups !== undefined && Array.isArray(patch.argumentGroups)) {
          curr.notebook.argumentGroups = patch.argumentGroups;
        }
        if (patch.witnessQuestions !== undefined && Array.isArray(patch.witnessQuestions)) {
          const validCharIds = new Set(curr.cast.map((m) => m.characterId));
          const validEvIds = new Set(curr.dossier.map((d) => d.evidenceId));
          curr.notebook.witnessQuestions = patch.witnessQuestions
            .slice(0, 600)
            .filter(
              (q) =>
                q &&
                typeof q.questionId === 'string' &&
                typeof q.characterId === 'string' &&
                validCharIds.has(q.characterId) &&
                typeof q.questionText === 'string' &&
                q.questionText.trim().length > 0
            )
            .map((q) => ({
              questionId: String(q.questionId).slice(0, 80),
              characterId: q.characterId,
              questionScope: q.questionScope === 'COURT' ? ('COURT' as const) : ('INTERVIEW' as const),
              questionText: String(q.questionText).trim().slice(0, 800),
              linkedEvidenceId:
                q.linkedEvidenceId && validEvIds.has(q.linkedEvidenceId)
                  ? q.linkedEvidenceId
                  : undefined,
              asked: Boolean(q.asked),
              askedAt: q.asked && q.askedAt ? String(q.askedAt).slice(0, 48) : undefined,
              createdAt: String(q.createdAt || new Date().toISOString()).slice(0, 48),
            }));
        }
        if (patch.liveWitnessNotes !== undefined && Array.isArray(patch.liveWitnessNotes)) {
          const validEvIds = new Set(curr.dossier.map((d) => d.evidenceId));
          curr.notebook.liveWitnessNotes = patch.liveWitnessNotes
            .slice(0, 300)
            .filter((n) => n && typeof n.noteId === 'string' && typeof n.text === 'string' && n.text.trim().length > 0)
            .map((n) => ({
              noteId: String(n.noteId).slice(0, 80),
              characterId: String(n.characterId || '').slice(0, 80),
              characterName: String(n.characterName || 'Witness').slice(0, 120),
              stageLabel: String(n.stageLabel || 'Interview').slice(0, 80),
              text: String(n.text).trim().slice(0, 1200),
              linkedEvidenceId:
                n.linkedEvidenceId && validEvIds.has(n.linkedEvidenceId)
                  ? n.linkedEvidenceId
                  : undefined,
              flaggedAsContradiction: Boolean(n.flaggedAsContradiction),
              createdAt: String(n.createdAt || new Date().toISOString()).slice(0, 48),
            }));
        }
        if (
          patch.witnessFreeformScratchpad !== undefined &&
          patch.witnessFreeformScratchpad &&
          typeof patch.witnessFreeformScratchpad === 'object'
        ) {
          const existingMap = curr.notebook.witnessFreeformScratchpad || {};
          const mergedMap: Record<string, string> = { ...existingMap };
          for (const [cid, val] of Object.entries(patch.witnessFreeformScratchpad)) {
            if (typeof val === 'string') {
              mergedMap[cid.slice(0, 80)] = val.slice(0, 8000);
            }
          }
          curr.notebook.witnessFreeformScratchpad = mergedMap;
        }
        if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes('MADE_NOTEBOOK_ENTRY')) {
          curr.hints.completedTutorialCheckpoints.push('MADE_NOTEBOOK_ENTRY');
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Pre-Trial Interview Enforcement (Assize Code § 6)
     */
    async startOrGetPreTrialInterview(
      caseId: string,
      characterId: string
    ): Promise<{ caseState: CasePublic; interviewId: string }> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        if (curr.currentStage !== 'PREPARATION' && curr.currentStage !== 'BRIEFING') {
          throw new LegalRuleError(
            'PRE_TRIAL_CLOSED',
            'Pre-trial interviews are only permitted during Case Preparation before court convenes.'
          );
        }
        if (curr.currentStage === 'BRIEFING') {
          curr.currentStage = 'PREPARATION';
        }
        const char = curr.cast.find((c) => c.characterId === characterId);
        if (!char) {
          throw new LegalRuleError('CHARACTER_NOT_FOUND', `Participant ${characterId} not found.`);
        }
        if (!char.canInterviewPreTrial) {
          throw new LegalRuleError(
            'INTERVIEW_ACCESS_DENIED',
            char.preTrialAccessReason ||
              `Under Assize Code § 6, ${curr.playerRole} Counsel does not have pre-trial interview access to ${char.fullName}.`
          );
        }
        let active = curr.interviews.find((i) => i.characterId === characterId && !i.endedAt);
        if (!active) {
          active = {
            interviewId: `int_${crypto.randomBytes(6).toString('hex')}`,
            characterId,
            characterName: char.fullName,
            startedAt: new Date().toISOString(),
            utterances: [],
          };
          curr.interviews.push(active);
        }
        if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes('STARTED_INTERVIEW')) {
          curr.hints.completedTutorialCheckpoints.push('STARTED_INTERVIEW');
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: { caseState: curr, interviewId: active.interviewId } };
      });
    },

    /**
     * Appends an utterance to an active Pre-Trial Interview AND updates/creates
     * a corresponding verbatim Interview Transcript document in the player's dossier
     * so pre-trial admissions/inconsistencies can be cited or put to witnesses at trial!
     */
    async appendInterviewUtterance(params: {
      caseId: string;
      interviewId: string;
      speakerId: string;
      speakerName: string;
      speakerRole: TranscriptUtterance['speakerRole'];
      text: string;
      spokenAudioUrl?: string;
      referencedEvidenceIds?: string[];
    }): Promise<{ caseState: CasePublic; utterance: TranscriptUtterance }> {
      const hiddenVault =
        params.speakerRole !== 'PLAYER_COUNSEL'
          ? await hiddenVaultRepo.get(params.caseId).catch(() => null)
          : null;
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        const interview = curr.interviews.find((i) => i.interviewId === params.interviewId);
        if (!interview) {
          throw new LegalRuleError('INTERVIEW_NOT_FOUND', 'Interview session not found.');
        }

        const validRefs = (params.referencedEvidenceIds || []).filter((eid) =>
          curr.dossier.some((d) => d.evidenceId === eid)
        );

        const isPlayer = params.speakerRole === 'PLAYER_COUNSEL';
        const utterance: TranscriptUtterance = {
          utteranceId: `utt_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(interview.utterances),
          timestamp: new Date().toISOString(),
          stage: 'PREPARATION',
          speakerId: params.speakerId,
          speakerName: params.speakerName,
          speakerRole: params.speakerRole,
          text: isPlayer
            ? sanitizePlayerSubmittedText(params.text)
            : stripAllStageDirections(params.text),
          ...(isPlayer ? { rawSubmittedText: params.text.trim() } : {}),
          ...(params.spokenAudioUrl ? { spokenAudioUrl: params.spokenAudioUrl } : {}),
          referencedEvidenceIds: validRefs,
          struckFromRecord: false,
          isAdvocacyOnly: false,
        };
        interview.utterances.push(utterance);

        // Materialize or update the verbatim pre-trial interview record in the dossier
        const docId =
          interview.generatedEvidenceId ||
          `INT-${100 + curr.interviews.findIndex((i) => i.interviewId === interview.interviewId) + 1}`;
        interview.generatedEvidenceId = docId;

        const bodyLines = interview.utterances.map(
          (u) => `[#${u.sequenceNumber}] ${u.speakerName}: "${u.text}"`
        );
        const existingDoc = curr.dossier.find((d) => d.evidenceId === docId);
        const transcriptPage = {
          pageNumber: 1,
          heading: `Pre-Trial Recorded Interview — ${interview.characterName}`,
          body: bodyLines.join('\n\n'),
        };

        if (existingDoc) {
          existingDoc.pages = [transcriptPage];
          existingDoc.summary = `Verbatim pre-trial interview record with ${interview.characterName} (${interview.utterances.length} recorded turns).`;
        } else {
          const newDoc: EvidenceItemPublic = {
            evidenceId: docId,
            title: `Pre-Trial Interview Record: ${interview.characterName}`,
            category: 'INTERVIEW_TRANSCRIPTS',
            sourceAttribution: `${curr.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Chambers Stenographic Note`,
            documentDate: new Date().toISOString().slice(0, 10),
            receivedStage: 'PRE_TRIAL_INTERVIEW',
            provenanceSummary: `Recorded verbatim during Counsel's pre-trial interview of ${interview.characterName}. May be put to ${interview.characterName} in court as a Prior Statement under Assize Code § 3.`,
            authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
            authenticatingCharacterIds: [interview.characterId],
            summary: `Verbatim pre-trial interview record with ${interview.characterName}.`,
            pages: [transcriptPage],
            exhibitStatus: 'DISCLOSED_FILE',
          };
          curr.dossier.push(newDoc);
        }

        if (params.speakerRole !== 'PLAYER_COUNSEL') {
          curr.investigativeLeads = extractInvestigativeLeadsFromCase({
            casePublic: curr,
            hiddenVault,
          });
        }

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: { caseState: curr, utterance } };
      });
    },

    /**
     * Marks the Crown Opening Address as presented on the courtroom stage (seamless resume bridge for R v. Marchbank).
     */
    async acknowledgeCrownOpeningInCourt(
      caseId: string,
      opts?: { audioUrl?: string }
    ): Promise<CasePublic> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        const eff = deriveEffectiveTrialState(curr).state;
        const nextTrial: TrialProceedingsState = {
          ...eff,
          crownOpeningPresented: true,
          ...(opts?.audioUrl
            ? {
                latestStepAudioUrl: opts.audioUrl,
                latestStepAudioLabel: 'Crown Opening Address',
              }
            : {}),
        };
        if (opts?.audioUrl) {
          curr.opponentOpeningAudioUrl = opts.audioUrl;
        }
        curr.trialState = nextTrial;
        if (curr.currentStage === 'TRIAL_PROSECUTION_CASE' && !curr.activeWitnessId) {
          curr.activeTurnOwner =
            curr.playerRole === 'PROSECUTION' ? 'PLAYER' : 'OPPOSING_COUNSEL';
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Call a witness to the Witness Box in Open Court (Stage 1A Strict Rules):
     * - Only PROSECUTION calls witnesses during TRIAL_PROSECUTION_CASE.
     * - Only DEFENCE calls witnesses during TRIAL_DEFENCE_CASE.
     * - The Crown (`PROSECUTION`) can NEVER call the Accused (`CLIENT_ACCUSED`). Only the Defence can.
     * - The Defence may call the Accused, Defence witnesses, AND any witness the Crown didn't call.
     */
    async callWitnessToStand(
      caseId: string,
      characterId: string,
      callingParty: AdvocateRole
    ): Promise<CasePublic> {
      return casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        if (
          curr.currentStage !== 'TRIAL_PROSECUTION_CASE' &&
          curr.currentStage !== 'TRIAL_DEFENCE_CASE'
        ) {
          throw new LegalRuleError(
            'INVALID_STAGE_FOR_WITNESS',
            'Witnesses may only be called during the Crown Case or Defence Case examination stages.'
          );
        }
        const expectedSide: AdvocateRole =
          curr.currentStage === 'TRIAL_PROSECUTION_CASE' ? 'PROSECUTION' : 'DEFENCE';
        if (callingParty !== expectedSide) {
          throw new LegalRuleError(
            'OUT_OF_TURN_WITNESS_CALL',
            callingParty === 'DEFENCE'
              ? 'The Defence cannot call witnesses during the Crown Case. Wait until the Crown rests.'
              : 'The Crown cannot call witnesses during the Defence Case.',
            409
          );
        }
        if (curr.activeWitnessId) {
          const activeW = curr.cast.find((m) => m.characterId === curr.activeWitnessId);
          throw new LegalRuleError(
            'WITNESS_ALREADY_ON_STAND',
            `${activeW?.fullName || 'Current witness'} must be released from the stand before calling another witness.`,
            409
          );
        }

        const witness = curr.cast.find((c) => c.characterId === characterId);
        if (!witness || !witness.canCallAtTrial) {
          throw new LegalRuleError(
            'WITNESS_NOT_CALLABLE',
            'Selected participant cannot be called to the witness stand.'
          );
        }

        // HARD RULE: The Crown can NEVER call the accused!
        if (callingParty === 'PROSECUTION' && witness.courtRole === 'CLIENT_ACCUSED') {
          throw new LegalRuleError(
            'CROWN_CANNOT_CALL_ACCUSED',
            'Under Assize Code procedure, the Crown can never compel or call the Accused as a prosecution witness. Only the Defence may call the Accused.',
            403
          );
        }

        const eligible = getEligibleTrialWitnessesForSide(curr, callingParty);
        if (!eligible.some((m) => m.characterId === characterId)) {
          throw new LegalRuleError(
            'WITNESS_ALREADY_EXAMINED_OR_INELIGIBLE',
            `${witness.fullName} has already been called and examined or is not eligible in this phase.`,
            409
          );
        }

        const eff = deriveEffectiveTrialState(curr).state;
        const callerTitle = callingParty === 'PROSECUTION' ? 'Crown Counsel' : 'Defence Counsel';
        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'WITNESS_CALLED',
            callerTitle,
            `${callerTitle} calls ${witness.fullName} (${witness.titleOrOccupation}) to the Witness Box for Examination-in-Chief.`,
            { relatedCharacterId: characterId }
          )
        );
        const callSeq = nextSeq(curr.courtTranscript);
        curr.courtTranscript.push({
          utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: callSeq,
          timestamp: new Date().toISOString(),
          stage: curr.currentStage,
          speakerId: 'clerk_of_assize',
          speakerName: 'Clerk of Assize',
          speakerRole: 'REFEREE_CLERK',
          text: `${callerTitle} calls ${witness.fullName} (${witness.titleOrOccupation}). Witness sworn into the Witness Box for Examination-in-Chief.`,
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        });

        const nextTrial: TrialProceedingsState = {
          ...eff,
          crownOpeningPresented: true,
          prosecutionWitnessIdsCalled:
            callingParty === 'PROSECUTION'
              ? Array.from(new Set([...eff.prosecutionWitnessIdsCalled, characterId]))
              : eff.prosecutionWitnessIdsCalled,
          defenceWitnessIdsCalled:
            callingParty === 'DEFENCE'
              ? Array.from(new Set([...eff.defenceWitnessIdsCalled, characterId]))
              : eff.defenceWitnessIdsCalled,
          witnessCallingParty: callingParty,
          directQuestionsAskedForActiveWitness: 0,
          crossQuestionsAskedForActiveWitness: 0,
          reExamQuestionsAskedForActiveWitness: 0,
          rawDirectAttemptsForActiveWitness: 0,
          rawCrossAttemptsForActiveWitness: 0,
          rawReExamAttemptsForActiveWitness: 0,
          currentPhaseStartSeq: callSeq,
          lastHandoverAnnouncementText: undefined,
          lastHandoverSpeakerName: undefined,
          lastHandoverAudioUrl: undefined,
        };

        curr.trialState = nextTrial;
        curr.activeWitnessId = characterId;
        curr.activeExaminationMode = 'DIRECT';
        curr.activeTurnOwner = callingParty === curr.playerRole ? 'PLAYER' : 'OPPOSING_COUNSEL';
        curr.pendingObjection = null;

        if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes('CALLED_WITNESS')) {
          curr.hints.completedTutorialCheckpoints.push('CALLED_WITNESS');
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Transitions the active witness cleanly through:
     *   DIRECT -> CROSS -> RE_EXAMINATION -> WITNESS_RELEASED
     * Requires explicit `confirmed: true` whenever the Player is ending their own examination turn!
     */
    async concludeActiveExaminationPhase(params: {
      caseId: string;
      actingSide: AdvocateRole;
      confirmed?: boolean;
      spokenTransitionNote?: string;
      wrapUpAnnouncementText?: string;
      wrapUpSpeakerName?: string;
      wrapUpAudioUrl?: string;
    }): Promise<CasePublic> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        if (!curr.activeWitnessId) {
          throw new LegalRuleError('NO_ACTIVE_WITNESS', 'No active witness is currently on the stand.');
        }
        const effStatus = deriveEffectiveTrialState(curr);
        const eff = effStatus.state;
        const expectedSide: AdvocateRole =
          effStatus.turnOwner === 'PLAYER' ? curr.playerRole : curr.opposingRole;

        if (params.actingSide !== expectedSide) {
          throw new LegalRuleError(
            'OUT_OF_TURN_PHASE_TRANSITION',
            'Cannot conclude an examination phase currently held by opposing counsel.',
            409
          );
        }
        if (params.actingSide === curr.playerRole && params.confirmed !== true) {
          throw new LegalRuleError(
            'PHASE_END_CONFIRMATION_REQUIRED',
            'Please confirm before concluding your examination phase.'
          );
        }

        const witness = curr.cast.find((m) => m.characterId === curr.activeWitnessId);
        const witnessName = witness?.fullName || 'the witness';
        const callingParty: AdvocateRole =
          eff.witnessCallingParty ||
          (curr.currentStage === 'TRIAL_PROSECUTION_CASE' ? 'PROSECUTION' : 'DEFENCE');
        const opposingToCaller: AdvocateRole =
          callingParty === 'PROSECUTION' ? 'DEFENCE' : 'PROSECUTION';
        const mode = curr.activeExaminationMode || 'DIRECT';

        if (mode === 'DIRECT') {
          curr.activeExaminationMode = 'CROSS';
          curr.activeTurnOwner =
            opposingToCaller === curr.playerRole ? 'PLAYER' : 'OPPOSING_COUNSEL';
          const handText =
            params.spokenTransitionNote ||
            `${callingParty === 'PROSECUTION' ? 'Crown' : 'Defence'} Counsel concludes Examination-in-Chief of ${witnessName}. Floor handed to ${opposingToCaller === 'PROSECUTION' ? 'Crown' : 'Defence'} Counsel for Cross-Examination.`;
          const handSeq = nextSeq(curr.courtTranscript);
          curr.courtTranscript.push({
            utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
            sequenceNumber: handSeq,
            timestamp: new Date().toISOString(),
            stage: curr.currentStage,
            speakerId: 'clerk_of_assize',
            speakerName: 'Clerk of Assize',
            speakerRole: 'REFEREE_CLERK',
            text: handText,
            referencedEvidenceIds: [],
            struckFromRecord: false,
            isAdvocacyOnly: true,
          });
          curr.trialState = {
            ...eff,
            currentPhaseStartSeq: handSeq,
            lastHandoverAnnouncementText: params.wrapUpAnnouncementText,
            lastHandoverSpeakerName: params.wrapUpSpeakerName,
            lastHandoverAudioUrl: params.wrapUpAudioUrl,
          };
        } else if (mode === 'CROSS') {
          curr.activeExaminationMode = 'RE_EXAMINATION';
          curr.activeTurnOwner =
            callingParty === curr.playerRole ? 'PLAYER' : 'OPPOSING_COUNSEL';
          const handText =
            params.spokenTransitionNote ||
            `${opposingToCaller === 'PROSECUTION' ? 'Crown' : 'Defence'} Counsel concludes Cross-Examination of ${witnessName}. Floor returned to ${callingParty === 'PROSECUTION' ? 'Crown' : 'Defence'} Counsel for Re-Examination.`;
          const handSeq = nextSeq(curr.courtTranscript);
          curr.courtTranscript.push({
            utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
            sequenceNumber: handSeq,
            timestamp: new Date().toISOString(),
            stage: curr.currentStage,
            speakerId: 'clerk_of_assize',
            speakerName: 'Clerk of Assize',
            speakerRole: 'REFEREE_CLERK',
            text: handText,
            referencedEvidenceIds: [],
            struckFromRecord: false,
            isAdvocacyOnly: true,
          });
          curr.trialState = {
            ...eff,
            currentPhaseStartSeq: handSeq,
            lastHandoverAnnouncementText: params.wrapUpAnnouncementText,
            lastHandoverSpeakerName: params.wrapUpSpeakerName,
            lastHandoverAudioUrl: params.wrapUpAudioUrl,
          };
        } else {
          // RE_EXAMINATION complete -> Release witness from the stand
          const releasedId = curr.activeWitnessId;
          curr.activeWitnessId = null;
          curr.activeExaminationMode = null;
          const caseSide: AdvocateRole =
            curr.currentStage === 'TRIAL_PROSECUTION_CASE' ? 'PROSECUTION' : 'DEFENCE';
          curr.activeTurnOwner = caseSide === curr.playerRole ? 'PLAYER' : 'OPPOSING_COUNSEL';
          const relText =
            params.spokenTransitionNote ||
            `Re-examination concluded. ${witnessName} is released from the Witness Box.`;
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'WITNESS_RELEASED',
              'Clerk of Assize',
              relText,
              { relatedCharacterId: releasedId }
            )
          );
          const relSeq = nextSeq(curr.courtTranscript);
          curr.courtTranscript.push({
            utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
            sequenceNumber: relSeq,
            timestamp: new Date().toISOString(),
            stage: curr.currentStage,
            speakerId: 'clerk_of_assize',
            speakerName: 'Clerk of Assize',
            speakerRole: 'REFEREE_CLERK',
            text: relText,
            referencedEvidenceIds: [],
            struckFromRecord: false,
            isAdvocacyOnly: true,
          });
          curr.trialState = {
            ...eff,
            witnessCallingParty: null,
            directQuestionsAskedForActiveWitness: 0,
            crossQuestionsAskedForActiveWitness: 0,
            reExamQuestionsAskedForActiveWitness: 0,
            rawDirectAttemptsForActiveWitness: 0,
            rawCrossAttemptsForActiveWitness: 0,
            rawReExamAttemptsForActiveWitness: 0,
            currentPhaseStartSeq: relSeq,
            lastHandoverAnnouncementText: params.wrapUpAnnouncementText,
            lastHandoverSpeakerName: params.wrapUpSpeakerName,
            lastHandoverAudioUrl: params.wrapUpAudioUrl,
          };
        }

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Formally rests the Crown Case or Defence Case and hands over to the next trial stage.
     * Requires explicit `confirmed: true` when resting the Player's case or confirming handover,
     * AND requires `confirmZeroWitnesses: true` if the Player rests without calling a single witness (#9).
     */
    async restCaseInChief(params: {
      caseId: string;
      side: AdvocateRole;
      confirmed?: boolean;
      confirmZeroWitnesses?: boolean;
      spokenRestAnnouncement?: string;
      spokenAudioUrl?: string;
      autoAdvanceStage?: boolean;
    }): Promise<CasePublic> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        if (curr.activeWitnessId) {
          throw new LegalRuleError(
            'WITNESS_STILL_ON_STAND',
            'Complete examination and release the active witness before resting this case.',
            409
          );
        }
        if (params.side === curr.playerRole && params.confirmed !== true) {
          throw new LegalRuleError(
            'PHASE_END_CONFIRMATION_REQUIRED',
            'Please confirm before resting your case.'
          );
        }

        const eff = deriveEffectiveTrialState(curr).state;
        if (params.side === curr.playerRole) {
          const calledByPlayerCount =
            params.side === 'PROSECUTION'
              ? eff.prosecutionWitnessIdsCalled.length
              : eff.defenceWitnessIdsCalled.length;
          if (calledByPlayerCount === 0 && params.confirmZeroWitnesses !== true) {
            throw new LegalRuleError(
              'ZERO_WITNESS_REST_CONFIRMATION_REQUIRED',
              "Rest without calling a witness? You can't call anyone after this."
            );
          }
        }

        const judgeProfile = curr.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
        const judgeHonorific = getJudicialFormsOfAddress(judgeProfile?.fullName).directHonorific;

        if (params.side === 'PROSECUTION') {
          if (curr.currentStage !== 'TRIAL_PROSECUTION_CASE') {
            throw new LegalRuleError('INVALID_STAGE_TO_REST', 'The Crown Case is not currently open.');
          }
          let restSeq = curr.courtTranscript[curr.courtTranscript.length - 1]?.sequenceNumber || 0;
          let restText = '';
          let restSpeaker = '';
          if (!eff.prosecutionCaseRested) {
            const counselProfile = curr.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
            const speakerName =
              curr.playerRole === 'PROSECUTION'
                ? 'Crown Counsel'
                : counselProfile?.fullName || 'Crown Counsel';
            const speakerRole =
              curr.playerRole === 'PROSECUTION' ? 'PLAYER_COUNSEL' : 'OPPOSING_COUNSEL';
            restSeq = nextSeq(curr.courtTranscript);
            restText =
              params.spokenRestAnnouncement ||
              `${judgeHonorific}, that is the case for the Crown.`;
            restSpeaker = speakerName;
            curr.courtTranscript.push({
              utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
              sequenceNumber: restSeq,
              timestamp: new Date().toISOString(),
              stage: curr.currentStage,
              speakerId: curr.playerRole === 'PROSECUTION' ? 'player_crown' : counselProfile?.characterId || 'char_opponent',
              speakerName,
              speakerRole,
              text: restText,
              ...(params.spokenAudioUrl ? { spokenAudioUrl: params.spokenAudioUrl } : {}),
              referencedEvidenceIds: [],
              struckFromRecord: false,
              isAdvocacyOnly: true,
            });
          }

          const nextTrial: TrialProceedingsState = {
            ...eff,
            crownOpeningPresented: true,
            prosecutionCaseRested: true,
            currentPhaseStartSeq: restSeq,
            ...(restText
              ? {
                  lastHandoverAnnouncementText: restText,
                  lastHandoverSpeakerName: restSpeaker,
                  lastHandoverAudioUrl: params.spokenAudioUrl,
                }
              : {}),
          };
          curr.trialState = nextTrial;

          if (params.autoAdvanceStage !== false) {
            curr.currentStage = 'TRIAL_DEFENCE_CASE';
            curr.activeTurnOwner =
              curr.playerRole === 'DEFENCE' ? 'PLAYER' : 'OPPOSING_COUNSEL';
            curr.courtEvents.push(
              createCourtEvent(
                'TRIAL_DEFENCE_CASE',
                nextSeq(curr.courtEvents),
                'STAGE_CHANGED',
                'Clerk of Assize',
                'Crown Case rested. The Defence Case is now open.'
              )
            );
          } else {
            curr.activeTurnOwner = 'PLAYER';
          }
        } else {
          if (curr.currentStage !== 'TRIAL_DEFENCE_CASE') {
            throw new LegalRuleError('INVALID_STAGE_TO_REST', 'The Defence Case is not currently open.');
          }
          let restSeq = curr.courtTranscript[curr.courtTranscript.length - 1]?.sequenceNumber || 0;
          let restText = '';
          let restSpeaker = '';
          if (!eff.defenceCaseRested) {
            const counselProfile = curr.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
            const speakerName =
              curr.playerRole === 'DEFENCE'
                ? 'Defence Counsel'
                : counselProfile?.fullName || 'Defence Counsel';
            const speakerRole =
              curr.playerRole === 'DEFENCE' ? 'PLAYER_COUNSEL' : 'OPPOSING_COUNSEL';
            restSeq = nextSeq(curr.courtTranscript);
            restText =
              params.spokenRestAnnouncement ||
              `${judgeHonorific}, that is the case for the Defence.`;
            restSpeaker = speakerName;
            curr.courtTranscript.push({
              utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
              sequenceNumber: restSeq,
              timestamp: new Date().toISOString(),
              stage: curr.currentStage,
              speakerId: curr.playerRole === 'DEFENCE' ? 'player_defence' : counselProfile?.characterId || 'char_opponent',
              speakerName,
              speakerRole,
              text: restText,
              ...(params.spokenAudioUrl ? { spokenAudioUrl: params.spokenAudioUrl } : {}),
              referencedEvidenceIds: [],
              struckFromRecord: false,
              isAdvocacyOnly: true,
            });
          }

          const nextTrial: TrialProceedingsState = {
            ...eff,
            defenceCaseRested: true,
            currentPhaseStartSeq: restSeq,
            ...(restText
              ? {
                  lastHandoverAnnouncementText: restText,
                  lastHandoverSpeakerName: restSpeaker,
                  lastHandoverAudioUrl: params.spokenAudioUrl,
                }
              : {}),
          };
          curr.trialState = nextTrial;

          if (params.autoAdvanceStage !== false) {
            curr.currentStage = 'TRIAL_CLOSING';
            curr.activeTurnOwner = 'PLAYER';
            curr.courtEvents.push(
              createCourtEvent(
                'TRIAL_CLOSING',
                nextSeq(curr.courtEvents),
                'STAGE_CHANGED',
                'Clerk of Assize',
                'Defence Case rested. Proceedings advanced to Final Closing Speeches.'
              )
            );
          }
        }

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Records that an exhibit was placed on the witness lectern in open court (`Show Witness`),
     * WITHOUT automatically tendering or admitting it into the Court Record!
     * Per Stage 1B & Item #11, tracks both open-court visibility AND per-witness seen state.
     */
    async recordExhibitShownToWitnessInCourt(params: {
      caseId: string;
      actorSide: AdvocateRole;
      witnessId: string;
      evidenceId: string;
    }): Promise<CasePublic> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        const norm = params.evidenceId.trim().toUpperCase();
        const exhibit = curr.dossier.find((d) => d.evidenceId.toUpperCase() === norm);
        if (!exhibit) {
          throw new LegalRuleError('EXHIBIT_DOES_NOT_EXIST', `Exhibit ${params.evidenceId} does not exist.`);
        }
        const eff = deriveEffectiveTrialState(curr).state;
        const prevSeenByChar = eff.witnessSeenEvidenceIdsByChar || {};
        const nextSeenForWitness = Array.from(
          new Set([...(prevSeenByChar[params.witnessId] || []), exhibit.evidenceId])
        );
        curr.trialState = {
          ...eff,
          shownInCourtEvidenceIds: Array.from(
            new Set([...eff.shownInCourtEvidenceIds, exhibit.evidenceId])
          ),
          witnessSeenEvidenceIdsByChar: {
            ...prevSeenByChar,
            [params.witnessId]: nextSeenForWitness,
          },
        };
        const witness = curr.cast.find((m) => m.characterId === params.witnessId);
        const actorLabel =
          params.actorSide === 'PROSECUTION' ? 'Crown Counsel' : 'Defence Counsel';
        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'EXHIBIT_MARKED',
            actorLabel,
            `${actorLabel} placed ${exhibit.evidenceId} ("${exhibit.title}") on the witness lectern before ${witness?.fullName || 'the witness'} (shown for questioning — not yet admitted).`,
            { relatedEvidenceId: exhibit.evidenceId, relatedCharacterId: params.witnessId }
          )
        );
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Append a courtroom utterance (testimony, question, opening, or closing speech).
     * Item #2 & #42: For `PLAYER_COUNSEL` Opening/Closing speeches before Verdict, updates any
     * existing speech for that stage in-place so the corrected speech is the ONLY one on record.
     */
    async appendCourtUtterance(params: {
      caseId: string;
      speakerId: string;
      speakerName: string;
      speakerRole: TranscriptUtterance['speakerRole'];
      text: string;
      originalSttText?: string;
      spokenAudioUrl?: string;
      referencedEvidenceIds?: string[];
      isAdvocacyOnly: boolean;
      isProceduralWrapUp?: boolean;
      isPointOfOrder?: boolean;
    }): Promise<{ caseState: CasePublic; utterance: TranscriptUtterance }> {
      const isWitnessCourtAnswer =
        !params.isAdvocacyOnly &&
        !params.isPointOfOrder &&
        params.speakerRole !== 'PLAYER_COUNSEL' &&
        params.speakerRole !== 'OPPOSING_COUNSEL' &&
        params.speakerRole !== 'PRESIDING_JUDGE' &&
        params.speakerRole !== 'REFEREE_CLERK';
      const hiddenVault = isWitnessCourtAnswer
        ? await hiddenVaultRepo.get(params.caseId).catch(() => null)
        : null;

      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        if (curr.verdict) {
          throw new LegalRuleError('VERDICT_LOCKED', 'Court record is sealed after judgment.');
        }

        const validRefs = (params.referencedEvidenceIds || []).filter((eid) =>
          curr.dossier.some((d) => d.evidenceId === eid)
        );
        const isPlayer = params.speakerRole === 'PLAYER_COUNSEL';
        const rawTrimmed = params.text.trim();
        const cleanedText = isPlayer
          ? sanitizePlayerSubmittedText(params.text)
          : stripAllStageDirections(params.text);

        // Item #2, #42 & Review Point 7 (plus Item 8): Upsert in-place if Player Counsel is updating their Opening or Closing speech before Verdict.
        // Once Opposing Counsel has ALREADY delivered a subsequent reply in this stage, allow mishearing corrections ONLY!
        // Point of Order submissions (`isPointOfOrder: true`) NEVER share this path!
        if (
          params.isAdvocacyOnly &&
          !params.isProceduralWrapUp &&
          !params.isPointOfOrder &&
          isPlayer &&
          (curr.currentStage === 'TRIAL_OPENING' || curr.currentStage === 'TRIAL_CLOSING')
        ) {
          const existingSpeech = [...curr.courtTranscript]
            .reverse()
            .find(
              (u) =>
                u.stage === curr.currentStage &&
                u.speakerRole === 'PLAYER_COUNSEL' &&
                u.isAdvocacyOnly &&
                !u.isPointOfOrder &&
                !u.struckFromRecord
            );
          if (existingSpeech) {
            const opponentHasRepliedAfter = curr.courtTranscript.some(
              (u) =>
                u.stage === curr.currentStage &&
                u.speakerRole === 'OPPOSING_COUNSEL' &&
                u.isAdvocacyOnly &&
                !u.isPointOfOrder &&
                !u.struckFromRecord &&
                u.sequenceNumber > existingSpeech.sequenceNumber
            );
            if (opponentHasRepliedAfter) {
              const baseline = existingSpeech.originalSttText || existingSpeech.text;
              const check = isPermissiblePostReplyMishearingCorrection(baseline, cleanedText);
              if (!check.allowed) {
                throw new LegalRuleError(
                  'CLOSING_LOCKED_AFTER_OPPONENT_REPLY',
                  check.reason ||
                    'Opposing counsel has already delivered their reply speech. Only speech-recognition mishearing corrections are permitted now.',
                  409
                );
              }
            }

            if (!existingSpeech.originalSttText) {
              if (params.originalSttText?.trim()) {
                existingSpeech.originalSttText = params.originalSttText.trim();
              } else if (existingSpeech.text !== cleanedText) {
                existingSpeech.originalSttText = existingSpeech.text;
              }
            }
            if (existingSpeech.text !== cleanedText) {
              existingSpeech.sttCorrected = true;
            }
            existingSpeech.text = cleanedText;
            existingSpeech.rawSubmittedText = rawTrimmed;
            if (params.spokenAudioUrl) {
              existingSpeech.spokenAudioUrl = params.spokenAudioUrl;
            }
            if (curr.currentStage === 'TRIAL_CLOSING') {
              curr.closingDeliveredByPlayer = true;
              curr.playerClosingTranscript = cleanedText;
              curr.rawPlayerClosingSubmitted = rawTrimmed;
            } else {
              curr.openingDeliveredByPlayer = true;
            }
            curr.updatedAt = new Date().toISOString();
            return { next: curr, result: { caseState: curr, utterance: existingSpeech } };
          }
        }

        const utterance: TranscriptUtterance = {
          utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(curr.courtTranscript),
          timestamp: new Date().toISOString(),
          stage: curr.currentStage,
          speakerId: params.speakerId,
          speakerName: params.speakerName,
          speakerRole: params.speakerRole,
          text: cleanedText,
          ...(isPlayer ? { rawSubmittedText: rawTrimmed } : {}),
          ...(params.originalSttText?.trim()
            ? { originalSttText: params.originalSttText.trim() }
            : {}),
          ...(params.spokenAudioUrl ? { spokenAudioUrl: params.spokenAudioUrl } : {}),
          referencedEvidenceIds: validRefs,
          struckFromRecord: false,
          isAdvocacyOnly: params.isAdvocacyOnly,
          ...(params.isPointOfOrder ? { isPointOfOrder: true } : {}),
        };
        curr.courtTranscript.push(utterance);

        if (isWitnessCourtAnswer) {
          curr.investigativeLeads = extractInvestigativeLeadsFromCase({
            casePublic: curr,
            hiddenVault,
          });
        }

        if (
          (curr.currentStage === 'TRIAL_PROSECUTION_CASE' ||
            curr.currentStage === 'TRIAL_DEFENCE_CASE') &&
          !params.isAdvocacyOnly
        ) {
          const eff = deriveEffectiveTrialState(curr).state;
          const nextShown = Array.from(
            new Set([...eff.shownInCourtEvidenceIds, ...validRefs])
          );
          const prevSeenByChar = eff.witnessSeenEvidenceIdsByChar || {};
          const activeWid = curr.activeWitnessId;
          const nextSeenByChar =
            activeWid && validRefs.length > 0
              ? {
                  ...prevSeenByChar,
                  [activeWid]: Array.from(
                    new Set([...(prevSeenByChar[activeWid] || []), ...validRefs])
                  ),
                }
              : prevSeenByChar;

          const isCounselQuestion =
            params.speakerRole === 'PLAYER_COUNSEL' || params.speakerRole === 'OPPOSING_COUNSEL';
          curr.trialState = {
            ...eff,
            shownInCourtEvidenceIds: nextShown,
            witnessSeenEvidenceIdsByChar: nextSeenByChar,
            directQuestionsAskedForActiveWitness:
              isCounselQuestion && curr.activeExaminationMode === 'DIRECT'
                ? eff.directQuestionsAskedForActiveWitness + 1
                : eff.directQuestionsAskedForActiveWitness,
            crossQuestionsAskedForActiveWitness:
              isCounselQuestion && curr.activeExaminationMode === 'CROSS'
                ? eff.crossQuestionsAskedForActiveWitness + 1
                : eff.crossQuestionsAskedForActiveWitness,
            reExamQuestionsAskedForActiveWitness:
              isCounselQuestion && curr.activeExaminationMode === 'RE_EXAMINATION'
                ? eff.reExamQuestionsAskedForActiveWitness + 1
                : eff.reExamQuestionsAskedForActiveWitness,
            rawDirectAttemptsForActiveWitness:
              isCounselQuestion && curr.activeExaminationMode === 'DIRECT'
                ? (eff.rawDirectAttemptsForActiveWitness ?? eff.directQuestionsAskedForActiveWitness) + 1
                : (eff.rawDirectAttemptsForActiveWitness ?? eff.directQuestionsAskedForActiveWitness),
            rawCrossAttemptsForActiveWitness:
              isCounselQuestion && curr.activeExaminationMode === 'CROSS'
                ? (eff.rawCrossAttemptsForActiveWitness ?? eff.crossQuestionsAskedForActiveWitness) + 1
                : (eff.rawCrossAttemptsForActiveWitness ?? eff.crossQuestionsAskedForActiveWitness),
            rawReExamAttemptsForActiveWitness:
              isCounselQuestion && curr.activeExaminationMode === 'RE_EXAMINATION'
                ? (eff.rawReExamAttemptsForActiveWitness ?? eff.reExamQuestionsAskedForActiveWitness) + 1
                : (eff.rawReExamAttemptsForActiveWitness ?? eff.reExamQuestionsAskedForActiveWitness),
          };
        }

        if (curr.currentStage === 'TRIAL_OPENING' && params.isAdvocacyOnly && !params.isPointOfOrder) {
          if (params.speakerRole === 'PLAYER_COUNSEL') curr.openingDeliveredByPlayer = true;
          if (params.speakerRole === 'OPPOSING_COUNSEL') curr.openingDeliveredByOpponent = true;
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'OPENING_DELIVERED',
              params.speakerName,
              `${params.speakerName} delivered Opening Address (recorded as advocacy).`
            )
          );
        } else if (curr.currentStage === 'TRIAL_CLOSING' && params.isAdvocacyOnly && !params.isPointOfOrder) {
          if (params.speakerRole === 'PLAYER_COUNSEL') {
            curr.closingDeliveredByPlayer = true;
            curr.playerClosingTranscript = utterance.text;
            curr.rawPlayerClosingSubmitted = rawTrimmed;
          }
          if (params.speakerRole === 'OPPOSING_COUNSEL') {
            curr.closingDeliveredByOpponent = true;
            curr.opponentClosingTranscript = utterance.text;
          }
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'CLOSING_DELIVERED',
              params.speakerName,
              `${params.speakerName} delivered Closing Speech (recorded strictly as advocacy, not evidence).`
            )
          );
        }

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: { caseState: curr, utterance } };
      });
    },

    /**
     * Item #43: Associates a synthesized spoken audio clip URL with a recorded courtroom utterance
     * so audio and transcript associations persist across refreshes and reconnections.
     */
    async attachSpokenAudioToUtterance(params: {
      caseId: string;
      utteranceId: string;
      spokenAudioUrl: string;
    }): Promise<CasePublic> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        const utt = curr.courtTranscript.find((u) => u.utteranceId === params.utteranceId);
        if (utt) {
          utt.spokenAudioUrl = params.spokenAudioUrl;
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Correct material STT mishearings without altering substantive witness-examination content.
     * Review Point 7: Once Opposing Counsel has replied to an Opening or Closing speech,
     * enforce strict mishearing bounds (no wholesale replacement after hearing the reply!).
     */
    async correctTranscriptSttError(params: {
      caseId: string;
      utteranceId: string;
      correctedText: string;
    }): Promise<CasePublic> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        if (curr.verdict) {
          throw new LegalRuleError('VERDICT_LOCKED', 'Cannot edit transcript after verdict is locked.');
        }

        const utt =
          curr.courtTranscript.find((u) => u.utteranceId === params.utteranceId) ||
          curr.interviews.flatMap((i) => i.utterances).find((u) => u.utteranceId === params.utteranceId);

        if (!utt) {
          throw new LegalRuleError('UTTERANCE_NOT_FOUND', 'Transcript entry not found.');
        }
        if (utt.speakerRole !== 'PLAYER_COUNSEL') {
          throw new LegalRuleError(
            'CANNOT_EDIT_OTHER_SPEAKER',
            'Counsel may only correct speech-recognition errors on their own spoken statements.'
          );
        }

        const rawTrimmed = params.correctedText.trim();
        const nextCleaned = sanitizePlayerSubmittedText(params.correctedText);
        if (!nextCleaned) {
          throw new LegalRuleError('EMPTY_CORRECTION', 'Corrected speech text cannot be empty.');
        }

        const isAdvocacyMonologue =
          utt.isAdvocacyOnly &&
          !utt.isPointOfOrder &&
          (utt.stage === 'TRIAL_OPENING' || utt.stage === 'TRIAL_CLOSING');

        const opponentHasRepliedAfter =
          isAdvocacyMonologue &&
          curr.courtTranscript.some(
            (u) =>
              u.stage === utt.stage &&
              u.speakerRole === 'OPPOSING_COUNSEL' &&
              u.isAdvocacyOnly &&
              !u.isPointOfOrder &&
              !u.struckFromRecord &&
              u.sequenceNumber > utt.sequenceNumber
          );

        const baseline = utt.originalSttText || utt.text;
        if (opponentHasRepliedAfter) {
          const check = isPermissiblePostReplyMishearingCorrection(baseline, nextCleaned);
          if (!check.allowed) {
            throw new LegalRuleError(
              'CLOSING_LOCKED_AFTER_OPPONENT_REPLY',
              check.reason ||
                'Opposing counsel has already delivered their reply speech. Only speech-recognition mishearing corrections are permitted now.',
              409
            );
          }
        } else if (!isAdvocacyMonologue) {
          const check = isPermissibleSttCorrection(baseline, nextCleaned);
          if (!check.allowed) {
            throw new LegalRuleError(
              'STT_EDIT_EXCEEDS_BOUNDS',
              check.reason || 'Correction rejected.',
              400
            );
          }
        } else {
          // Before opponent reply, allow restoring dropped STT sentences while rejecting unrelated rewrites (M1.5).
          const strictCheck = isPermissibleSttCorrection(baseline, nextCleaned);
          if (!strictCheck.allowed) {
            const baseWords = new Set(
              (baseline.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(
                (w) => !['the', 'and', 'for', 'that', 'with', 'this', 'from'].includes(w)
              )
            );
            const nextWords = (nextCleaned.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(
              (w) => !['the', 'and', 'for', 'that', 'with', 'this', 'from'].includes(w)
            );
            let shared = 0;
            for (const w of nextWords) {
              if (baseWords.has(w)) shared += 1;
            }
            const overlapRatio = baseWords.size > 0 ? shared / baseWords.size : 1;
            if (overlapRatio < 0.2) {
              throw new LegalRuleError(
                'STT_EDIT_EXCEEDS_BOUNDS',
                'Wholesale replacement exceeds STT mishearing bounds; use Save Corrected Speech on the speech draft box before requesting Verdict.'
              );
            }
          }
        }

        if (!utt.originalSttText) {
          utt.originalSttText = utt.text;
        }
        utt.text = nextCleaned;
        utt.rawSubmittedText = rawTrimmed;
        utt.sttCorrected = true;

        if (utt.stage === 'TRIAL_CLOSING' && utt.isAdvocacyOnly && !utt.isPointOfOrder) {
          curr.playerClosingTranscript = utt.text;
          curr.rawPlayerClosingSubmitted = rawTrimmed;
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Tender an existing dossier item into the Court Record (Assize Code § 2 & § 3).
     * Appends live tender, challenge, and judicial ruling utterances (`isAdvocacyOnly: true`)
     * directly into `courtTranscript` so every tender and ruling appears live in the transcript
     * while remaining completely invisible to `JudgeSessionInput` unless ADMITTED!
     */
    async tenderExhibitToCourt(params: {
      caseId: string;
      evidenceId: string;
      tenderingSide: AdvocateRole;
      foundationArgument: string;
      challengedByOpponent?: {
        ground: ObjectionGround;
        argument: string;
      } | null;
      ruling: 'ADMITTED' | 'EXCLUDED';
      rulingReason: string;
    }): Promise<{ caseState: CasePublic; exhibit: EvidenceItemPublic }> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        if (
          curr.currentStage !== 'TRIAL_PROSECUTION_CASE' &&
          curr.currentStage !== 'TRIAL_DEFENCE_CASE'
        ) {
          throw new LegalRuleError(
            'INVALID_STAGE_FOR_EXHIBIT',
            'Exhibits may only be formally tendered during the Crown Case or Defence Case.'
          );
        }

        // Resolve exact ID or fail cleanly (no silent guessing of ambiguous files!)
        const normalized = params.evidenceId.trim().toUpperCase();
        const exhibit = curr.dossier.find((d) => d.evidenceId.toUpperCase() === normalized);
        if (!exhibit) {
          throw new LegalRuleError(
            'EXHIBIT_DOES_NOT_EXIST',
            `No dossier item bears ID "${params.evidenceId}". Forged or non-existent exhibit references are prohibited.`
          );
        }
        if (exhibit.exhibitStatus === 'ADMITTED') {
          throw new LegalRuleError(
            'EXHIBIT_ALREADY_ADMITTED',
            `Exhibit ${exhibit.evidenceId} ("${exhibit.title}") is already admitted into the Court Record.`
          );
        }

        // Deterministic foundation check under Assize Code § 3
        let effectiveRuling = params.ruling;
        let effectiveReason = params.rulingReason;

        if (exhibit.authenticityRequirement === 'REQUIRES_WITNESS_AUTH') {
          const canAuthActive =
            curr.activeWitnessId !== null &&
            (exhibit.authenticatingCharacterIds.length === 0 ||
              exhibit.authenticatingCharacterIds.includes(curr.activeWitnessId));
          if (!canAuthActive) {
            effectiveRuling = 'EXCLUDED';
            const neededNames = curr.cast
              .filter((c) => exhibit.authenticatingCharacterIds.includes(c.characterId))
              .map((c) => c.fullName)
              .join(' or ');
            effectiveReason = `Refused for lack of foundation under Assize Code § 3: ${exhibit.evidenceId} requires authentication on the stand by ${neededNames || 'a witness with personal knowledge'}.`;
          }
        }

        const isPlayerTendering = params.tenderingSide === curr.playerRole;
        const oppProfile = curr.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
        const judgeProfile = curr.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
        const tenderingSpeakerName = isPlayerTendering
          ? `${curr.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`
          : oppProfile?.fullName || `${params.tenderingSide === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`;
        const actorLabel = isPlayerTendering ? 'Player Counsel' : 'Opposing Counsel';

        // Mark as used in open court so Opposing Counsel knows it was tendered in open court
        const eff = deriveEffectiveTrialState(curr).state;
        curr.trialState = {
          ...eff,
          shownInCourtEvidenceIds: Array.from(
            new Set([...eff.shownInCourtEvidenceIds, exhibit.evidenceId])
          ),
        };

        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'EXHIBIT_TENDERED',
            actorLabel,
            `${tenderingSpeakerName} tendered ${exhibit.evidenceId} ("${exhibit.title}"): ${params.foundationArgument}`,
            { relatedEvidenceId: exhibit.evidenceId }
          )
        );
        curr.courtTranscript.push({
          utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(curr.courtTranscript),
          timestamp: new Date().toISOString(),
          stage: curr.currentStage,
          speakerId: isPlayerTendering ? 'player_counsel' : oppProfile?.characterId || 'char_opponent',
          speakerName: tenderingSpeakerName,
          speakerRole: isPlayerTendering ? 'PLAYER_COUNSEL' : 'OPPOSING_COUNSEL',
          text: `[EXHIBIT TENDER — ${exhibit.evidenceId}] Tendering "${exhibit.title}" into the Court Record: ${params.foundationArgument}`,
          referencedEvidenceIds: [exhibit.evidenceId],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        });

        if (params.challengedByOpponent) {
          const challengerName = isPlayerTendering
            ? oppProfile?.fullName || 'Opposing Counsel'
            : `${curr.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`;
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'OBJECTION_RAISED',
              isPlayerTendering ? 'Opposing Counsel' : 'Player Counsel',
              `Objection (${params.challengedByOpponent.ground}): ${params.challengedByOpponent.argument}`,
              { relatedEvidenceId: exhibit.evidenceId }
            )
          );
          curr.courtTranscript.push({
            utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
            sequenceNumber: nextSeq(curr.courtTranscript),
            timestamp: new Date().toISOString(),
            stage: curr.currentStage,
            speakerId: isPlayerTendering ? oppProfile?.characterId || 'char_opponent' : 'player_counsel',
            speakerName: challengerName,
            speakerRole: isPlayerTendering ? 'OPPOSING_COUNSEL' : 'PLAYER_COUNSEL',
            text: `[OBJECTION — ${params.challengedByOpponent.ground}] ${params.challengedByOpponent.argument}`,
            referencedEvidenceIds: [exhibit.evidenceId],
            struckFromRecord: false,
            isAdvocacyOnly: true,
          });
        }

        const judgeName = judgeProfile?.fullName || 'Presiding Judge';
        const judgeId = judgeProfile?.characterId || 'char_judge';

        if (effectiveRuling === 'ADMITTED') {
          exhibit.exhibitStatus = 'ADMITTED';
          exhibit.admittedAtTurn = curr.courtEvents.length + 1;
          exhibit.exclusionReason = undefined;
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'EXHIBIT_ADMITTED',
              'Presiding Bench (Procedural Ruling)',
              `Exhibit ${exhibit.evidenceId} ("${exhibit.title}") ADMITTED into the Court Record. ${effectiveReason}`,
              { relatedEvidenceId: exhibit.evidenceId, rulingOutcome: 'ADMITTED' }
            )
          );
          curr.courtTranscript.push({
            utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
            sequenceNumber: nextSeq(curr.courtTranscript),
            timestamp: new Date().toISOString(),
            stage: curr.currentStage,
            speakerId: judgeId,
            speakerName: judgeName,
            speakerRole: 'PRESIDING_JUDGE',
            text: `[RULING — EXHIBIT ${exhibit.evidenceId} ADMITTED] "${exhibit.title}" is admitted into the Court Record. ${effectiveReason}`,
            referencedEvidenceIds: [exhibit.evidenceId],
            struckFromRecord: false,
            isAdvocacyOnly: true,
          });
          if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes('ADMITTED_EXHIBIT')) {
            curr.hints.completedTutorialCheckpoints.push('ADMITTED_EXHIBIT');
          }
        } else {
          exhibit.exhibitStatus = 'EXCLUDED';
          exhibit.exclusionReason = effectiveReason;
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'EXHIBIT_EXCLUDED',
              'Presiding Bench (Procedural Ruling)',
              `Exhibit ${exhibit.evidenceId} EXCLUDED from the Court Record. ${effectiveReason}`,
              { relatedEvidenceId: exhibit.evidenceId, rulingOutcome: 'EXCLUDED' }
            )
          );
          curr.courtTranscript.push({
            utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
            sequenceNumber: nextSeq(curr.courtTranscript),
            timestamp: new Date().toISOString(),
            stage: curr.currentStage,
            speakerId: judgeId,
            speakerName: judgeName,
            speakerRole: 'PRESIDING_JUDGE',
            text: `[RULING — EXHIBIT ${exhibit.evidenceId} REFUSED / EXCLUDED] ${effectiveReason}`,
            referencedEvidenceIds: [exhibit.evidenceId],
            struckFromRecord: false,
            isAdvocacyOnly: true,
          });
        }

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: { caseState: curr, exhibit } };
      });
    },

    /**
     * Record an objection to a courtroom question/testimony and enforce the ruling.
     * - Appends both the Objection and the Judge's concise Ruling directly into `courtTranscript`
     *   (`isAdvocacyOnly: true`, so they appear live in the transcript while never leaking into `JudgeSessionInput`).
     * - If SUSTAINED, strikes BOTH the target utterance AND any immediate witness answer to that
     *   question (`struckFromRecord = true`), physically excising them from `CourtRecordProjection` / `JudgeSessionInput`.
     */
    async ruleOnObjection(params: {
      caseId: string;
      raisedBy: 'PLAYER' | 'OPPOSING_COUNSEL';
      ground: ObjectionGround;
      argument: string;
      targetUtteranceId?: string;
      ruling: 'SUSTAINED' | 'OVERRULED';
      rulingExplanation: string;
    }): Promise<CasePublic> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        const oppProfile = curr.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
        const judgeProfile = curr.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
        const raiserName =
          params.raisedBy === 'PLAYER'
            ? `${curr.playerRole === 'DEFENCE' ? 'Defence' : 'Crown'} Counsel`
            : oppProfile?.fullName || 'Opposing Counsel';

        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'OBJECTION_RAISED',
            params.raisedBy === 'PLAYER' ? 'Player Counsel' : 'Opposing Counsel',
            `Objection (${params.ground}): ${params.argument}`
          )
        );

        if (params.ruling === 'SUSTAINED' && params.targetUtteranceId) {
          const targetIdx = curr.courtTranscript.findIndex(
            (u) => u.utteranceId === params.targetUtteranceId
          );
          if (targetIdx >= 0) {
            const target = curr.courtTranscript[targetIdx]!;
            const wasAlreadyStruck = target.struckFromRecord;
            target.struckFromRecord = true;
            target.strikeReason = `${params.ground}: ${params.rulingExplanation}`;

            // If target was a Counsel question and the active witness already answered right after it,
            // strike that witness answer as well so neither reaches the Judge!
            if (
              target.speakerRole === 'PLAYER_COUNSEL' ||
              target.speakerRole === 'OPPOSING_COUNSEL'
            ) {
              const nextUtt = curr.courtTranscript[targetIdx + 1];
              if (
                nextUtt &&
                !nextUtt.isAdvocacyOnly &&
                nextUtt.speakerRole !== 'PLAYER_COUNSEL' &&
                nextUtt.speakerRole !== 'OPPOSING_COUNSEL'
              ) {
                nextUtt.struckFromRecord = true;
                nextUtt.strikeReason = `Answer struck following sustained ${params.ground} objection.`;
              }

              // Item #8 & #41: A sustained objection MUST NOT consume an examination question allowance
              // (while raw*AttemptsForActiveWitness remains incremented as a loop safety ceiling).
              if (!wasAlreadyStruck && !target.isAdvocacyOnly) {
                const eff = deriveEffectiveTrialState(curr).state;
                curr.trialState = {
                  ...eff,
                  directQuestionsAskedForActiveWitness:
                    curr.activeExaminationMode === 'DIRECT'
                      ? Math.max(0, eff.directQuestionsAskedForActiveWitness - 1)
                      : eff.directQuestionsAskedForActiveWitness,
                  crossQuestionsAskedForActiveWitness:
                    curr.activeExaminationMode === 'CROSS'
                      ? Math.max(0, eff.crossQuestionsAskedForActiveWitness - 1)
                      : eff.crossQuestionsAskedForActiveWitness,
                  reExamQuestionsAskedForActiveWitness:
                    curr.activeExaminationMode === 'RE_EXAMINATION'
                      ? Math.max(0, eff.reExamQuestionsAskedForActiveWitness - 1)
                      : eff.reExamQuestionsAskedForActiveWitness,
                };
              }
            }
          }
        }

        curr.courtTranscript.push({
          utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(curr.courtTranscript),
          timestamp: new Date().toISOString(),
          stage: curr.currentStage,
          speakerId: params.raisedBy === 'PLAYER' ? 'player_counsel' : oppProfile?.characterId || 'char_opponent',
          speakerName: raiserName,
          speakerRole: params.raisedBy === 'PLAYER' ? 'PLAYER_COUNSEL' : 'OPPOSING_COUNSEL',
          text: `[OBJECTION — ${params.ground}] ${params.argument}`,
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        });

        curr.pendingObjection = null;
        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'OBJECTION_RULED',
            'Presiding Bench (Procedural Ruling)',
            `Objection ${params.ruling}: ${params.rulingExplanation}`,
            { rulingOutcome: params.ruling }
          )
        );
        curr.courtTranscript.push({
          utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(curr.courtTranscript),
          timestamp: new Date().toISOString(),
          stage: curr.currentStage,
          speakerId: judgeProfile?.characterId || 'char_judge',
          speakerName: judgeProfile?.fullName || 'Presiding Judge',
          speakerRole: 'PRESIDING_JUDGE',
          text: `[RULING — OBJECTION ${params.ruling}] ${params.rulingExplanation}`,
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        });

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Transactional Investigative Consultation Ledger (Section 7):
     * - Case 1 (Guided Apprenticeship): Unlimited guided coaching without deduction.
     * - Case 2+: Exactly 3 investigative consultations per case.
     * - Explicit confirmation required before starting a new consultation topic.
     * - Clarifying follow-ups on the active open consultation do NOT deduct a second charge.
     * - Failed provider calls roll back / never deduct!
     */
    async executeInvestigativeConsultation(params: {
      caseId: string;
      mode: 'START_NEW_TOPIC' | 'CLARIFY_ACTIVE_TOPIC' | 'GUIDED_TUTORIAL';
      confirmedSpend: boolean;
      playerQuestion: string;
      generateRefereeReply: (caseSnapshot: CasePublic) => Promise<{
        replyText: string;
        referencedEvidenceIds: string[];
      }>;
    }): Promise<{ caseState: CasePublic; replyText: string; remainingConsultations: number }> {
      const preCheck = await requireOwnedCase(params.caseId);

      // Tactical hints only during Preparation (unless Guided Tutorial Case 1)
      if (
        !preCheck.isGuidedTutorial &&
        preCheck.currentStage !== 'BRIEFING' &&
        preCheck.currentStage !== 'PREPARATION'
      ) {
        throw new LegalRuleError(
          'TACTICAL_CONSULTATION_TRIAL_LOCKED',
          'Investigative consultations are available during Case Preparation only. Procedural rules help remains freely available at any stage.'
        );
      }

      const effectiveMode =
        preCheck.isGuidedTutorial && !preCheck.hints.tutorialOptedOut
          ? 'GUIDED_TUTORIAL'
          : params.mode;

      if (effectiveMode === 'START_NEW_TOPIC') {
        if (!params.confirmedSpend) {
          throw new LegalRuleError(
            'CONSULTATION_CONFIRMATION_REQUIRED',
            'Confirm spending 1 of your 3 investigative consultations before opening a new topic.'
          );
        }
        if (preCheck.hints.remainingConsultations <= 0) {
          throw new LegalRuleError(
            'NO_CONSULTATIONS_REMAINING',
            'All 3 investigative consultations for this case have been used. Procedural mechanics help remains available.'
          );
        }
      } else if (effectiveMode === 'CLARIFY_ACTIVE_TOPIC') {
        const active = preCheck.hints.consultations.find(
          (c) => c.consultationId === preCheck.hints.activeConsultationId && !c.closed
        );
        if (!active) {
          throw new LegalRuleError(
            'NO_ACTIVE_CONSULTATION',
            'No active consultation topic is open to clarify. Confirm spending a consultation to start a new topic.'
          );
        }
        if (active.messages.filter((m) => m.sender === 'PLAYER').length >= 3) {
          throw new LegalRuleError(
            'CONSULTATION_TOPIC_TURN_BOUND_REACHED',
            'This consultation topic has reached its 3-turn clarification bound. Start a new consultation for a further topic.'
          );
        }
      }

      // Generate AI reply BEFORE deducting so a failed provider call NEVER consumes a hint!
      const { replyText, referencedEvidenceIds } = await params.generateRefereeReply(preCheck);

      // Now commit deduction + transcript atomically inside the mutex transaction
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        const now = new Date().toISOString();

        if (effectiveMode === 'GUIDED_TUTORIAL') {
          let active = curr.hints.consultations[0];
          if (!active) {
            active = {
              consultationId: `tut_${crypto.randomBytes(5).toString('hex')}`,
              topicSummary: 'Guided Apprenticeship Counsel Coaching',
              startedAt: now,
              closed: false,
              messages: [],
            };
            curr.hints.consultations.push(active);
            curr.hints.activeConsultationId = active.consultationId;
          }
          active.messages.push(
            { sender: 'PLAYER', text: params.playerQuestion, timestamp: now, referencedEvidenceIds: [] },
            { sender: 'REFEREE', text: replyText, timestamp: now, referencedEvidenceIds }
          );
        } else if (effectiveMode === 'START_NEW_TOPIC') {
          if (curr.hints.remainingConsultations <= 0) {
            throw new LegalRuleError(
              'NO_CONSULTATIONS_REMAINING',
              'All 3 investigative consultations for this case have already been spent.'
            );
          }
          // Close any prior open topic
          for (const c of curr.hints.consultations) c.closed = true;

          curr.hints.remainingConsultations -= 1;
          const newTopic = {
            consultationId: `cons_${crypto.randomBytes(5).toString('hex')}`,
            topicSummary: params.playerQuestion.slice(0, 90),
            startedAt: now,
            closed: false,
            messages: [
              { sender: 'PLAYER' as const, text: params.playerQuestion, timestamp: now, referencedEvidenceIds: [] },
              { sender: 'REFEREE' as const, text: replyText, timestamp: now, referencedEvidenceIds },
            ],
          };
          curr.hints.consultations.push(newTopic);
          curr.hints.activeConsultationId = newTopic.consultationId;
        } else {
          const active = curr.hints.consultations.find(
            (c) => c.consultationId === curr.hints.activeConsultationId && !c.closed
          );
          if (!active) {
            throw new LegalRuleError('NO_ACTIVE_CONSULTATION', 'Active consultation no longer open.');
          }
          active.messages.push(
            { sender: 'PLAYER', text: params.playerQuestion, timestamp: now, referencedEvidenceIds: [] },
            { sender: 'REFEREE', text: replyText, timestamp: now, referencedEvidenceIds }
          );
        }

        curr.updatedAt = now;
        return {
          next: curr,
          result: {
            caseState: curr,
            replyText,
            remainingConsultations: curr.hints.remainingConsultations,
          },
        };
      });
    },

    /**
     * Commit and permanently lock the Anthropic Judge's decision.
     * Idempotent on retry if already locked; strictly write-once in `verdicts_locked`!
     */
    async commitAndLockVerdict(
      caseId: string,
      verdict: VerdictLockedPublic
    ): Promise<{ caseState: CasePublic; lockedVerdict: VerdictLockedPublic }> {
      const existingLocked = await lockedVerdictRepo.get(caseId);
      if (existingLocked) {
        const currCase = await requireOwnedCase(caseId);
        // Preserve any spokenAudioUrl already synthesized onto currCase.verdict
        const effectiveVerdict: VerdictLockedPublic = currCase.verdict?.spokenAudioUrl
          ? { ...existingLocked, spokenAudioUrl: currCase.verdict.spokenAudioUrl }
          : existingLocked;
        return { caseState: currCase, lockedVerdict: effectiveVerdict };
      }

      await lockedVerdictRepo.put(caseId, verdict);

      const updatedCase = await casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        curr.verdict = verdict;
        curr.currentStage = 'VERDICT_LOCKED';
        curr.activeWitnessId = null;
        curr.activeExaminationMode = null;
        curr.activeTurnOwner = 'NONE';
        curr.courtEvents.push(
          createCourtEvent(
            'VERDICT_LOCKED',
            nextSeq(curr.courtEvents),
            'VERDICT_COMMITTED',
            verdict.presidingJudgeName,
            `Judgment committed & immutably locked: ${verdict.verdict} (${verdict.headlineSummary})`
          )
        );
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });

      return { caseState: updatedCase, lockedVerdict: verdict };
    },

    /**
     * Review Point 3: Attaches synthesized narration audio URL onto an already-locked Verdict
     * WITHOUT touching `verdicts_locked` or altering a single character of the written judgment,
     * outcome, reasons, or record hash.
     */
    async attachVerdictSpokenAudio(
      caseId: string,
      spokenAudioUrl: string
    ): Promise<{ caseState: CasePublic; lockedVerdict: VerdictLockedPublic }> {
      const updatedCase = await casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${caseId} not found.`);
        if (!curr.verdict || !curr.verdict.immutableLock) {
          throw new LegalRuleError('VERDICT_NOT_LOCKED', 'Cannot attach verdict audio before verdict is locked.');
        }
        curr.verdict = {
          ...curr.verdict,
          spokenAudioUrl,
        };
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
      return {
        caseState: updatedCase,
        lockedVerdict: updatedCase.verdict!,
      };
    },
  };
}

export const defaultCourtEngine = createCourtEngine();
