/**
 * THE RECORD STANDS — Authoritative Courtroom & Preparation State Machine
 *
 * Enforces all procedural rules, stage transitions, witness access permissions,
 * exhibit marking/tendering/admission/exclusion, objection rulings, STT typo
 * correction bounds, transactional 3-consultation deductions, and immutable
 * verdict commitment on the backend.
 */

import crypto from 'node:crypto';
import type {
  AdvocateRole,
  ObjectionGround,
  ProceduralStage,
} from '../../../src/shared/rules.js';
import type {
  CasePublic,
  CourtEventPublic,
  EvidenceItemPublic,
  TranscriptUtterance,
  VerdictLockedPublic,
} from '../../../src/shared/types.js';
import { DomainRepository } from '../../storage/store.js';

export class LegalRuleError extends Error {
  public readonly statusCode = 400;
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'LegalRuleError';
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

export function createCourtEngine(baseDir?: string) {
  const casesRepo = new DomainRepository<CasePublic>('cases_public', { baseDir });
  const lockedVerdictRepo = new DomainRepository<VerdictLockedPublic>('verdicts_locked', {
    immutableOnceWritten: true,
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
    async markEvidenceRead(caseId: string, evidenceId: string): Promise<CasePublic> {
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
            .slice(0, 300)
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
      referencedEvidenceIds?: string[];
    }): Promise<{ caseState: CasePublic; utterance: TranscriptUtterance }> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        const interview = curr.interviews.find((i) => i.interviewId === params.interviewId);
        if (!interview) {
          throw new LegalRuleError('INTERVIEW_NOT_FOUND', 'Interview session not found.');
        }

        const validRefs = (params.referencedEvidenceIds || []).filter((eid) =>
          curr.dossier.some((d) => d.evidenceId === eid)
        );

        const utterance: TranscriptUtterance = {
          utteranceId: `utt_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(interview.utterances),
          timestamp: new Date().toISOString(),
          stage: 'PREPARATION',
          speakerId: params.speakerId,
          speakerName: params.speakerName,
          speakerRole: params.speakerRole,
          text: params.text.trim(),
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

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: { caseState: curr, utterance } };
      });
    },

    /**
     * Call a witness to the Witness Box in Open Court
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
        const witness = curr.cast.find((c) => c.characterId === characterId);
        if (!witness || !witness.canCallAtTrial) {
          throw new LegalRuleError(
            'WITNESS_NOT_CALLABLE',
            'Selected participant cannot be called to the witness stand.'
          );
        }
        curr.activeWitnessId = characterId;
        const witnessSide: AdvocateRole =
          witness.calledBy === 'PROSECUTION'
            ? 'PROSECUTION'
            : witness.calledBy === 'DEFENCE'
              ? 'DEFENCE'
              : callingParty;
        curr.activeExaminationMode = witnessSide === curr.playerRole ? 'DIRECT' : 'CROSS';
        curr.activeTurnOwner = 'PLAYER';
        curr.pendingObjection = null;
        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'WITNESS_CALLED',
            callingParty === curr.playerRole ? 'Player Counsel' : 'Opposing Counsel',
            `${witness.fullName} (${witness.titleOrOccupation}) sworn into the Witness Box (${curr.activeExaminationMode} examination).`,
            { relatedCharacterId: characterId }
          )
        );
        if (curr.isGuidedTutorial && !curr.hints.completedTutorialCheckpoints.includes('CALLED_WITNESS')) {
          curr.hints.completedTutorialCheckpoints.push('CALLED_WITNESS');
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Append a courtroom utterance (testimony, question, opening, or closing speech).
     */
    async appendCourtUtterance(params: {
      caseId: string;
      speakerId: string;
      speakerName: string;
      speakerRole: TranscriptUtterance['speakerRole'];
      text: string;
      referencedEvidenceIds?: string[];
      isAdvocacyOnly: boolean;
    }): Promise<{ caseState: CasePublic; utterance: TranscriptUtterance }> {
      return casesRepo.transact(params.caseId, (curr) => {
        if (!curr) throw new LegalRuleError('CASE_NOT_FOUND', `Case ${params.caseId} not found.`);
        if (curr.verdict) {
          throw new LegalRuleError('VERDICT_LOCKED', 'Court record is sealed after judgment.');
        }

        const validRefs = (params.referencedEvidenceIds || []).filter((eid) =>
          curr.dossier.some((d) => d.evidenceId === eid)
        );

        const utterance: TranscriptUtterance = {
          utteranceId: `ct_${crypto.randomBytes(6).toString('hex')}`,
          sequenceNumber: nextSeq(curr.courtTranscript),
          timestamp: new Date().toISOString(),
          stage: curr.currentStage,
          speakerId: params.speakerId,
          speakerName: params.speakerName,
          speakerRole: params.speakerRole,
          text: params.text.trim(),
          referencedEvidenceIds: validRefs,
          struckFromRecord: false,
          isAdvocacyOnly: params.isAdvocacyOnly,
        };
        curr.courtTranscript.push(utterance);

        if (curr.currentStage === 'TRIAL_OPENING' && params.isAdvocacyOnly) {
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
        } else if (curr.currentStage === 'TRIAL_CLOSING' && params.isAdvocacyOnly) {
          if (params.speakerRole === 'PLAYER_COUNSEL') {
            curr.closingDeliveredByPlayer = true;
            curr.playerClosingTranscript = utterance.text;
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
     * Correct material STT mishearings without altering substantive speech content.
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

        const baseline = utt.originalSttText || utt.text;
        const check = isPermissibleSttCorrection(baseline, params.correctedText);
        if (!check.allowed) {
          throw new LegalRuleError('STT_EDIT_EXCEEDS_BOUNDS', check.reason || 'Correction rejected.');
        }

        if (!utt.originalSttText) {
          utt.originalSttText = utt.text;
        }
        utt.text = params.correctedText.trim();
        utt.sttCorrected = true;

        if (curr.currentStage === 'TRIAL_CLOSING' && utt.isAdvocacyOnly) {
          curr.playerClosingTranscript = utt.text;
        }
        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: curr };
      });
    },

    /**
     * Tender an existing dossier item into the Court Record (Assize Code § 2 & § 3).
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
            effectiveReason = `Excluded for lack of foundation under Assize Code § 3: ${exhibit.evidenceId} requires authentication on the stand by ${neededNames || 'a witness with personal knowledge'}.`;
          }
        }

        const actorLabel =
          params.tenderingSide === curr.playerRole ? 'Player Counsel' : 'Opposing Counsel';

        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'EXHIBIT_TENDERED',
            actorLabel,
            `${actorLabel} tendered ${exhibit.evidenceId} ("${exhibit.title}"): ${params.foundationArgument}`,
            { relatedEvidenceId: exhibit.evidenceId }
          )
        );

        if (params.challengedByOpponent) {
          curr.courtEvents.push(
            createCourtEvent(
              curr.currentStage,
              nextSeq(curr.courtEvents),
              'OBJECTION_RAISED',
              params.tenderingSide === curr.playerRole ? 'Opposing Counsel' : 'Player Counsel',
              `Objection (${params.challengedByOpponent.ground}): ${params.challengedByOpponent.argument}`,
              { relatedEvidenceId: exhibit.evidenceId }
            )
          );
        }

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
        }

        curr.updatedAt = new Date().toISOString();
        return { next: curr, result: { caseState: curr, exhibit } };
      });
    },

    /**
     * Record an objection to a courtroom question/testimony and enforce the ruling.
     * If SUSTAINED, the target utterance is marked `struckFromRecord = true` and
     * physically excised from `CourtRecordProjection` / `JudgeSessionInput`.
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
        const raiserName = params.raisedBy === 'PLAYER' ? 'Player Counsel' : 'Opposing Counsel';

        curr.courtEvents.push(
          createCourtEvent(
            curr.currentStage,
            nextSeq(curr.courtEvents),
            'OBJECTION_RAISED',
            raiserName,
            `Objection (${params.ground}): ${params.argument}`
          )
        );

        if (params.ruling === 'SUSTAINED' && params.targetUtteranceId) {
          const target = curr.courtTranscript.find(
            (u) => u.utteranceId === params.targetUtteranceId
          );
          if (target) {
            target.struckFromRecord = true;
            target.strikeReason = `${params.ground}: ${params.rulingExplanation}`;
          }
        }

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
        return { caseState: currCase, lockedVerdict: existingLocked };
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
  };
}

export const defaultCourtEngine = createCourtEngine();
