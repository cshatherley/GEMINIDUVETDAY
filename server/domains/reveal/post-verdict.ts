/**
 * THE RECORD STANDS — Post-Verdict Analyst & Sealed Truth Reveal (Security Domain 7)
 *
 * Unlocks ONLY after `verdicts_locked` confirms an immutable committed verdict.
 * Never writes back to `verdicts_locked` or `JudgeSessionInput`.
 */

import type { CasePublic, PostVerdictRevealPublic } from '../../../src/shared/types.js';
import { DomainRepository } from '../../storage/store.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';

export function createPostVerdictRevealService(
  truthVault: ReturnType<typeof createTruthVaultRepositories>,
  baseDir?: string
) {
  const revealRepo = new DomainRepository<PostVerdictRevealPublic>('post_verdict_reveals', {
    baseDir,
  });

  return {
    async unsealAndCompareTruth(casePublic: CasePublic): Promise<PostVerdictRevealPublic> {
      // HARD GATE: Throws SecurityIsolationViolationError if verdict is not committed & locked!
      const { truth, lockedVerdict } = await truthVault.readTruthAfterVerdictLock(
        casePublic.caseId
      );

      const cached = await revealRepo.get(casePublic.caseId);
      if (cached) return cached;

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
        // Did player inspect/uncover the core truth-bearing exhibits even though proof failed?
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

      // Build per-witness truth breakdown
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
          whatTheyHidOrMistook: secretNote,
          wereTheyDeceptiveOrMistaken: posture,
          howPlayerHandledThem: wasQuestionedInCourt
            ? 'Examined under oath in open court'
            : wasInterviewedPreTrial
              ? 'Interviewed pre-trial only (never called to the witness box)'
              : 'Neither interviewed nor called to testify',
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

      const crucialEvidenceAudit: PostVerdictRevealPublic['crucialEvidenceAudit'] =
        truth.evidenceTruthLinks.map((link) => {
          const doc = casePublic.dossier.find((d) => d.evidenceId === link.evidenceId);
          return {
            evidenceId: link.evidenceId,
            title: doc?.title || link.evidenceId,
            trueRoleInCase: roleMap[link.trueRole] || 'CORROBORATING_DETAIL',
            wasExaminedByPlayer: readSet.has(link.evidenceId),
            wasAdmittedInCourt: admittedSet.has(link.evidenceId),
            impactNote: link.hiddenExplanation,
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
            whatActuallyHappened: `${evt.objectiveDescription} (${evt.location})`,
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

      const slotReplacements: Array<[RegExp, string]> = [];
      const slotMap: Array<{ token: string; role?: CasePublic['cast'][number]['courtRole']; idx?: number }> = [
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
        // If text says "WITNESS_1, night foreman Colin Mercer," drop redundant "WITNESS_1, "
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

      const reveal: PostVerdictRevealPublic = {
        caseId: casePublic.caseId,
        verdictId: lockedVerdict.verdictId,
        truthHash: truth.truthHash,
        verdictVsTruthOutcome,
        objectiveNarrativeSummary: `${cleanProse(truth.objectiveSummaryOfWhatReallyHappened)}\n\nHidden Motive & Dynamics: ${cleanProse(truth.hiddenMotiveExplanation)}`,
        actualAccusedGuilt,
        canonicalTimeline: canonicalTimeline.map((ct) => ({
          ...ct,
          whatActuallyHappened: cleanProse(ct.whatActuallyHappened),
        })),
        witnessTruthBreakdown: witnessTruthBreakdown.map((wb) => ({
          ...wb,
          whatTheyHidOrMistook: cleanProse(wb.whatTheyHidOrMistook),
        })),
        crucialEvidenceAudit: crucialEvidenceAudit.map((ea) => ({
          ...ea,
          impactNote: cleanProse(ea.impactNote),
        })),
        whereCourtDifferedFromTruth,
        advocacyReviewNotes,
      };

      await revealRepo.put(casePublic.caseId, reveal);
      return reveal;
    },
  };
}
