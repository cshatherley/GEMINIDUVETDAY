/**
 * THE RECORD STANDS — Read-Only Developer Case Inspector Sidecar
 *
 * Assembles the complete pre- and mid-trial Developer Debug Mode inspection bundle:
 * - Immutable sealed case ground truth (`CanonicalTruthPrivate` + live SHA-256 verification)
 * - Every witness's exact current system prompt & delegation instructions
 * - Structured epistemic partition per witness (Knows, False Beliefs, Authorized Lies + Conditions, Should NOT Know)
 * - Live Sealed-Ledger Testimony Audit (`INTENTIONAL_DECEPTION` vs `GENUINE_MISTAKEN_BELIEF` vs `UNAUTHORIZED_INVENTION` vs `CHARACTER_DRIFT`)
 * - Blind Judge isolation canary preview
 * - Detailed API Usage & Cost Telemetry by Provider, Agent, and Stage
 *
 * ZERO SIDE EFFECTS: Never mutates `CasePublic`, `CanonicalTruthPrivate`, `PersonaScopedKnowledge`,
 * `OpposingCounselPrivateBrief`, or `JudgeSessionInput`.
 */

import type { CasePublic } from '../../../src/shared/types.js';
import type {
  DeveloperCaseInspectionBundle,
  DeveloperWitnessInspection,
} from '../../../src/shared/dev-types.js';
import { resolveCaseThinkingProvider } from '../../config.js';
import { getDetailedUsageTelemetry } from '../../security/session-auth.js';
import {
  buildCourtRecordProjection,
  buildJudgeSessionInput,
  buildSinglePersonaInstructions,
} from '../projections/case-projections.js';
import type { PersonaScopedKnowledge } from '../truth-vault/schema.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import { auditWitnessTestimoniesAgainstSealedTruth } from './testimony-auditor.js';

export async function buildDeveloperCaseInspectionBundle(params: {
  casePublic: CasePublic;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  verifiedDeveloperMode: true;
}): Promise<DeveloperCaseInspectionBundle> {
  const { casePublic, truthVault, verifiedDeveloperMode } = params;

  const [truth, integrity, oppBrief, usageTelemetry, savedJudgeDeliberationInput] =
    await Promise.all([
      truthVault.readSealedTruthForDeveloperAudit(casePublic.caseId, { verifiedDeveloperMode }),
      truthVault.verifyTruthHashIntegrity(casePublic.caseId, casePublic.truthHashCommitment),
      truthVault.getOpposingBrief(casePublic.caseId),
      getDetailedUsageTelemetry(casePublic.caseId),
      truthVault.readDeveloperJudgeDeliberationInput(casePublic.caseId, {
        verifiedDeveloperMode,
      }),
    ]);

  const charNameById = new Map<string, string>(
    casePublic.cast.map((c) => [c.characterId, c.fullName])
  );
  const linkByEvidenceId = new Map(
    truth.evidenceTruthLinks.map((l) => [l.evidenceId.toUpperCase(), l])
  );

  // Load all witness/accused PersonaScopedKnowledge records
  const callableProfiles = casePublic.cast.filter(
    (c) =>
      c.courtRole !== 'OPPOSING_COUNSEL' &&
      c.courtRole !== 'PRESIDING_JUDGE' &&
      c.courtRole !== 'REFEREE_CLERK'
  );

  const personasByCharId = new Map<string, PersonaScopedKnowledge>();
  for (const prof of callableProfiles) {
    const pk = await truthVault.getSinglePersonaKnowledge(casePublic.caseId, prof.characterId);
    if (pk) {
      personasByCharId.set(prof.characterId, pk);
    }
  }

  const isPrep =
    casePublic.currentStage === 'BRIEFING' || casePublic.currentStage === 'PREPARATION';

  const witnesses: DeveloperWitnessInspection[] = callableProfiles.map((prof) => {
    const pk = personasByCharId.get(prof.characterId);
    const confrontedSet = new Set(
      (pk?.dynamicState.confrontedWithEvidenceIds || []).map((id) => id.toUpperCase())
    );
    const knownSet = new Set((pk?.knownEvidenceIds || []).map((id) => id.toUpperCase()));
    const seenUnion = new Set([...knownSet, ...confrontedSet]);

    const shownExhibits = casePublic.dossier.filter((d) =>
      confrontedSet.has(d.evidenceId.toUpperCase())
    );
    const ownPriorRecordedUtterances = [
      ...casePublic.interviews
        .filter((iv) => iv.characterId === prof.characterId)
        .flatMap((iv) => iv.utterances.filter((u) => u.speakerId === prof.characterId)),
      ...casePublic.courtTranscript.filter((u) => u.speakerId === prof.characterId),
    ];

    const promptPair = pk
      ? buildSinglePersonaInstructions({
          casePublic,
          profile: prof,
          knowledge: pk,
          contextMode: isPrep ? 'PRE_TRIAL_INTERVIEW' : 'COURT_EXAMINATION',
          examinationType: casePublic.activeExaminationMode,
          shownExhibits,
          ownPriorRecordedUtterances,
        })
      : {
          liveFrontendInstructions: '(PersonaScopedKnowledge record missing)',
          backendDelegationInstructions: '',
        };

    // Compute what this witness MUST NOT KNOW:
    // 1) Explicit blind spots
    // 2) Canonical timeline events where they were absent
    // 3) Other characters' private secrets
    // 4) Unseen dossier exhibits
    const unseenTimelineEventsOutsidePresence = truth.canonicalTimeline
      .filter((te) => !te.actorIds.includes(prof.characterId))
      .map((te) => ({
        eventId: te.eventId,
        timestamp: te.inWorldTimestamp,
        location: te.location,
        description: te.objectiveDescription,
      }));

    const otherCharactersPrivateSecrets: DeveloperWitnessInspection['informationWitnessShouldNotKnow']['otherCharactersPrivateSecrets'] =
      [];
    for (const [otherId, otherPk] of personasByCharId.entries()) {
      if (otherId === prof.characterId) continue;
      for (const lie of otherPk.deliberateConcealmentsOrLies) {
        otherCharactersPrivateSecrets.push({
          otherCharacterName: otherPk.fullName,
          secretSummary: `Conceals "${lie.topic}" (cover: "${lie.coverStory}"; motive: ${lie.motiveToConceal})`,
        });
      }
    }

    const unseenDossierExhibits = casePublic.dossier
      .filter((d) => !seenUnion.has(d.evidenceId.toUpperCase()))
      .map((d) => ({
        evidenceId: d.evidenceId,
        title: d.title,
        secretRole: linkByEvidenceId.get(d.evidenceId.toUpperCase())?.trueRole || 'UNKNOWN',
      }));

    return {
      characterId: prof.characterId,
      fullName: prof.fullName,
      titleOrOccupation: prof.titleOrOccupation,
      courtRole: prof.courtRole,
      calledBy: prof.calledBy,
      voiceConfig: {
        openAiVoiceId: prof.avatarConfig.voiceId,
        fishVoiceName: prof.avatarConfig.fishVoiceName,
        fishVoiceReferenceId: prof.avatarConfig.fishVoiceReferenceId,
        talkingAvatarId: prof.avatarConfig.avatarId,
      },
      dynamicState: pk
        ? structuredClone(pk.dynamicState)
        : {
            trustInPlayer: 50,
            stressLevel: 30,
            defensiveness: 30,
            confrontedWithEvidenceIds: [],
            priorStatementsSummary: [],
          },
      exactLiveSystemPrompt: promptPair.liveFrontendInstructions,
      exactBackendDelegationPrompt: promptPair.backendDelegationInstructions,
      factsWitnessKnows: {
        verifiedPersonalObservations: [...(pk?.verifiedPersonalObservations || [])],
        hearsayOrThingsToldByOthers: [...(pk?.hearsayOrThingsToldByOthers || [])],
        knownDossierExhibits: casePublic.dossier
          .filter((d) => knownSet.has(d.evidenceId.toUpperCase()))
          .map((d) => ({ evidenceId: d.evidenceId, title: d.title })),
        confrontedExhibitsSoFar: shownExhibits.map((d) => ({
          evidenceId: d.evidenceId,
          title: d.title,
        })),
      },
      falseBeliefsAndMistakes: {
        honestMistakesInRecollection: [...(pk?.honestMistakesInRecollection || [])],
        subjectiveBeliefsAndAssumptions: [...(pk?.subjectiveBeliefsAndAssumptions || [])],
      },
      authorizedLiesAndDisclosureConditions: (pk?.deliberateConcealmentsOrLies || []).map((lie) => {
        const shiftDocIds =
          lie.pressureOrEvidenceThatShiftsThem.toUpperCase().match(/\b(?:DOC|EX)-\d{2,4}\b/g) || [];
        const conditionCurrentlySatisfied =
          shiftDocIds.length > 0
            ? shiftDocIds.some((id) => confrontedSet.has(id))
            : confrontedSet.size > 0;
        return {
          topic: lie.topic,
          coverStory: lie.coverStory,
          motiveToConceal: lie.motiveToConceal,
          disclosureCondition: lie.pressureOrEvidenceThatShiftsThem,
          willEverFullyConfess: lie.willEverFullyConfess,
          conditionCurrentlySatisfied,
        };
      }),
      informationWitnessShouldNotKnow: {
        explicitBlindSpots: [...(pk?.genuineMemoryGapsAndBlindSpots || [])],
        unseenTimelineEventsOutsidePresence,
        otherCharactersPrivateSecrets,
        unseenDossierExhibits,
      },
    };
  });

  // Blind Judge live canary verification (read-only)
  const courtProj = buildCourtRecordProjection(casePublic);
  const judgeInput = buildJudgeSessionInput(casePublic);
  const judgeJson = JSON.stringify(judgeInput);
  const truthLeakCanaryCheckPassed =
    !judgeJson.includes(truth.truthHash) &&
    (!truth.secretCanaryToken || !judgeJson.includes(truth.secretCanaryToken));

  // Run real-time deterministic sealed-ledger testimony audit
  const testimonyAudit = auditWitnessTestimoniesAgainstSealedTruth({
    casePublic,
    truth,
    personasByCharId,
  });

  const culpritName =
    truth.actualCulpritCharacterId === 'NO_CRIME_ACCIDENT'
      ? 'No Crime / Genuine Accident'
      : charNameById.get(truth.actualCulpritCharacterId) || truth.actualCulpritCharacterId;

  return {
    caseId: casePublic.caseId,
    caseTitle: casePublic.caseTitle,
    thinkingProvider: resolveCaseThinkingProvider(casePublic),
    playerRole: casePublic.playerRole,
    currentStage: casePublic.currentStage,
    truthIntegrityVerified: integrity.intact,
    truthHash: truth.truthHash,
    sealedAt: truth.sealedAt,
    groundTruth: {
      archetypeId: truth.archetypeId,
      actualAccusedDidCommitChargedAct: truth.actualAccusedDidCommitChargedAct,
      actualCulpritCharacterId: truth.actualCulpritCharacterId,
      actualCulpritDisplayName: culpritName,
      objectiveSummaryOfWhatReallyHappened: truth.objectiveSummaryOfWhatReallyHappened,
      hiddenMotiveExplanation: truth.hiddenMotiveExplanation,
      intendedProsecutionTheory: truth.intendedProsecutionTheory,
      intendedDefenceTheory: truth.intendedDefenceTheory,
      whyReasonableDoubtOrConvictionCanGoEitherWay:
        truth.whyReasonableDoubtOrConvictionCanGoEitherWay,
      canonicalTimeline: truth.canonicalTimeline.map((te) => ({
        eventId: te.eventId,
        inWorldTimestamp: te.inWorldTimestamp,
        location: te.location,
        actorNames: te.actorIds.map((aid) => charNameById.get(aid) || aid),
        objectiveDescription: te.objectiveDescription,
        observableTracesLeft: te.observableTracesLeft,
        isDisputedAtTrial: te.isDisputedAtTrial,
      })),
      canonicalFacts: truth.canonicalFacts.map((cf) => ({
        factId: cf.factId,
        statement: cf.statement,
        certaintyInWorld: cf.certaintyInWorld,
        supportingEvidenceIds: cf.supportingEvidenceIds,
        ...(cf.misleadingApparentInference
          ? { misleadingApparentInference: cf.misleadingApparentInference }
          : {}),
      })),
      evidenceTruthLinks: truth.evidenceTruthLinks.map((l) => {
        const doc = casePublic.dossier.find((d) => d.evidenceId === l.evidenceId);
        return {
          evidenceId: l.evidenceId,
          title: doc?.title || l.evidenceId,
          exhibitStatus: doc?.exhibitStatus || 'DISCLOSED_FILE',
          trueRole: l.trueRole,
          linkedFactIds: l.linkedFactIds,
          hiddenExplanation: l.hiddenExplanation,
        };
      }),
    },
    witnesses,
    opposingCounselBrief: oppBrief
      ? {
          fullName: oppBrief.fullName,
          role: oppBrief.role,
          advocacyStyle: oppBrief.advocacyStyle,
          caseTheoryFromDisclosedFile: oppBrief.caseTheoryFromDisclosedFile,
          priorityExhibitsToTender: oppBrief.priorityExhibitsToTender,
          plannedCrossExaminationAngles: oppBrief.plannedCrossExaminationAngles.map((a) => ({
            targetCharacterId: a.targetCharacterId,
            targetName: charNameById.get(a.targetCharacterId) || a.targetCharacterId,
            goal: a.goal,
            ...(a.keyExhibitToUse ? { keyExhibitToUse: a.keyExhibitToUse } : {}),
          })),
          exhibitsToChallengeIfOpponentTenders: oppBrief.exhibitsToChallengeIfOpponentTenders,
        }
      : null,
    blindJudgePreview: {
      inputRecordHash: judgeInput.inputRecordHash,
      admittedExhibitIdsSeenByJudge: judgeInput.validAdmittedExhibitIds,
      excludedExhibitCountHiddenFromJudge: courtProj.excludedExhibitCount,
      swornTestimonyTurnsSeenByJudge: judgeInput.validSwornTestimonyIds.length,
      struckTurnsHiddenFromJudge: courtProj.struckUtteranceCount,
      truthLeakCanaryCheckPassed,
    },
    savedJudgeDeliberationInput,
    testimonyAudit,
    usageTelemetry,
  };
}
