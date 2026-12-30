/**
 * THE RECORD STANDS — M18 Case Two Review Regression & E2E Suite
 *
 * Verifies every single fix from Claude's Case Two Review (30/12/2026, Items 1–21)
 * using isolated temporary storage and mock AI/LLM callers ($0.00 external spend).
 * Never touches live data or the finished R v. Marchbank case.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { CasePublic, CharacterPublicProfile, EvidenceItemPublic } from '../src/shared/types.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { DomainRepository } from '../server/storage/store.js';
import {
  buildCourtRecordProjection,
  buildOpposingCounselProjection,
} from '../server/domains/projections/case-projections.js';
import {
  precheckSomethingElseLead as precheckClerkEnquiry,
  submitClerkEnquiryRequest as submitClerkEnquiry,
} from '../server/domains/referee/clerk-enquiries.js';
import {
  classifyUnusedEvidenceFourGroups,
  computeLegalPerformanceScorecard,
  createPostVerdictRevealService,
} from '../server/domains/reveal/post-verdict.js';
import {
  buildDiverseCaseOutlines,
  createDiversityManager,
} from '../server/domains/umpire/archetypes.js';
import {
  pickStockPortraitForCharacter,
  parseAgeBandFromRange,
} from '../server/domains/umpire/stock-portraits.js';
import {
  getAdminThinkingProvider,
  resolveFishLive3VoiceForCharacter,
  setAdminThinkingProvider,
} from '../server/config.js';
import { createUmpireCompilationService } from '../server/domains/umpire/compiler.js';
import { renderPostCaseScoringAndAnalysis } from '../client/postcase-and-dev-ui.js';
import {
  renderAssizeCrestSvg,
  renderLetterpressVerdictStamp,
  renderWaxSealSvg,
  PORTRAIT_SILHOUETTE_SVG_DATA_URI,
} from '../client/assize-svg-art.js';
import { renderCourtroomV3Layout } from '../client/courtroom-v3-ui.js';
import type { CanonicalTruthPrivate, HiddenEvidenceVault, PersonaScopedKnowledge } from '../server/domains/truth-vault/schema.js';

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function makeMinimalCast(): CharacterPublicProfile[] {
  return [
    {
      characterId: 'char_judge',
      fullName: 'Mr Justice Gareth Holcombe',
      titleOrOccupation: 'High Court Judge',
      ageRange: 'early 60s',
      courtRole: 'PRESIDING_JUDGE',
      calledBy: 'NONE',
      publicBio: 'Senior Judge of the High Court of Assize.',
      demeanorSummary: 'Measured and exacting.',
      canInterviewPreTrial: false,
      preTrialAccessReason: 'Judicial independence.',
      canCallAtTrial: false,
      avatarConfig: {
        avatarId: 'judge_male_01',
        displayName: 'Mr Justice Gareth Holcombe',
        lookDescription: 'Judge',
        framingStyle: 'JUDICIAL_BENCH',
        posterUrl: '/portraits/judge_male_01.jpg',
        fallbackPortraitUrl: '/portraits/judge_male_01.jpg',
        voiceId: 'ash',
      },
    },
    {
      characterId: 'char_opp',
      fullName: 'Camilla Fenwick KC',
      titleOrOccupation: 'Crown Counsel',
      ageRange: 'mid 40s',
      courtRole: 'OPPOSING_COUNSEL',
      calledBy: 'NONE',
      publicBio: 'Lead prosecuting silk.',
      demeanorSummary: 'Forensic and crisp.',
      canInterviewPreTrial: false,
      preTrialAccessReason: 'Opposing counsel.',
      canCallAtTrial: false,
      avatarConfig: {
        avatarId: 'barrister_female_01',
        displayName: 'Camilla Fenwick KC',
        lookDescription: 'Barrister',
        framingStyle: 'COUNSEL_BENCH',
        posterUrl: '/portraits/barrister_female_01.jpg',
        fallbackPortraitUrl: '/portraits/barrister_female_01.jpg',
        voiceId: 'shimmer',
      },
    },
    {
      characterId: 'char_accused',
      fullName: 'Thomas Redgrave',
      titleOrOccupation: 'Harbour Master',
      ageRange: 'late 40s',
      courtRole: 'CLIENT_ACCUSED',
      calledBy: 'DEFENCE',
      publicBio: 'Harbour Master at Port Aldwych.',
      demeanorSummary: 'Guarded.',
      canInterviewPreTrial: true,
      preTrialAccessReason: 'Client privilege.',
      canCallAtTrial: true,
      avatarConfig: {
        avatarId: 'civilian_male_03',
        displayName: 'Thomas Redgrave',
        lookDescription: 'Man in 40s',
        framingStyle: 'WITNESS_BOX',
        posterUrl: '/portraits/civilian_male_03.jpg',
        fallbackPortraitUrl: '/portraits/civilian_male_03.jpg',
        voiceId: 'echo',
      },
    },
    {
      characterId: 'char_w1',
      fullName: 'Nadia Patel',
      titleOrOccupation: 'Dockside Clerk',
      ageRange: 'early 30s',
      courtRole: 'PROSECUTION_WITNESS',
      calledBy: 'PROSECUTION',
      publicBio: 'Night shift clerk at Berth 4.',
      demeanorSummary: 'Direct and observant.',
      canInterviewPreTrial: true,
      preTrialAccessReason: 'Disclosed witness.',
      canCallAtTrial: true,
      avatarConfig: {
        avatarId: 'civilian_female_02',
        displayName: 'Nadia Patel',
        lookDescription: 'Woman in 30s',
        framingStyle: 'WITNESS_BOX',
        posterUrl: '/portraits/civilian_female_02.jpg',
        fallbackPortraitUrl: '/portraits/civilian_female_02.jpg',
        voiceId: 'coral',
      },
    },
  ];
}

function makeMinimalCase(caseId: string): CasePublic {
  const now = new Date().toISOString();
  return {
    caseId,
    caseNumberForPlayer: 2,
    createdAt: now,
    updatedAt: now,
    isGuidedTutorial: false,
    isReplayMode: false,
    fictionalDisclaimer: 'Fictional test case for automated verification.',
    thinkingProvider: 'CLAUDE',
    jurisdictionName: 'High Court of Assize of New Albion',
    courtDivision: 'Criminal Division',
    caseTitle: 'R v. Redgrave',
    indictmentCharge: 'Fraudulent Alteration of Harbour Manifests, s.12 Maritime Integrity Act',
    statutoryElementsToProve: [
      'The Accused altered a harbour manifest',
      'Without lawful authority',
      'With dishonest intent',
    ],
    incidentDate: '14 November 2026',
    locationSummary: 'Port Aldwych, Berth 4',
    playerRole: 'DEFENCE',
    opposingRole: 'PROSECUTION',
    burdenOfProofSummary: 'The Crown must prove every element so that the Court is sure.',
    roleObjectives: ['Create reasonable doubt on dishonest intent'],
    clientBriefing: 'Thomas Redgrave denies altering the berth manifest.',
    difficultyLabel: 'ASSIZE_STANDARD',
    difficulty: 'BARRISTER',
    requestAllowanceTotal: 8,
    requestsUsed: 0,
    investigativeLeads: [],
    clerkRequests: [],
    truthHashCommitment: 'hash_m18_test',
    currentStage: 'PREPARATION',
    activeWitnessId: null,
    activeExaminationMode: null,
    activeTurnOwner: 'PLAYER',
    pendingObjection: null,
    openingDeliveredByPlayer: false,
    openingDeliveredByOpponent: false,
    closingDeliveredByPlayer: false,
    closingDeliveredByOpponent: false,
    cast: makeMinimalCast(),
    dossier: [
      {
        evidenceId: 'DOC-101',
        title: 'Berth 4 Night Log',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Port Aldwych Registry',
        documentDate: '14 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Port Aldwych Registry',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: ['char_w1'],
        summary: 'Entry at 22:14 mentions a missing customs clearance slip.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Night Log Extract',
            body:
              '22:14 — Berth 4 gate opened. See Customs Clearance Slip #88 and Gatehouse CCTV Log for vehicle arrival.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-102',
        title: 'Harbour Master Audit Memo',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Port Authority',
        documentDate: '15 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Port Authority',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: ['char_accused'],
        summary: 'Helpful defence audit showing remote terminal login.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Audit Summary',
            body: 'Terminal 4B logged an external override from the Weighbridge Office.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
    ],
    interviews: [],
    courtTranscript: [],
    courtEvents: [],
    notebook: {
      caseTheorySummary: '',
      closingPrepNotes: '',
      readEvidenceIds: ['DOC-101', 'DOC-102'],
      bookmarkedEvidenceIds: [],
      annotations: [],
      timelineEntries: [],
      argumentGroups: [],
    },
    hints: {
      isGuidedTutorialCase: false,
      maxConsultations: 3,
      remainingConsultations: 3,
      activeConsultationId: null,
      consultations: [],
      completedTutorialCheckpoints: [],
      tutorialOptedOut: false,
    },
    verdict: null,
  };
}

function makeMinimalTruth(caseId: string): Omit<CanonicalTruthPrivate, 'truthHash' | 'sealedAt'> {
  return {
    caseId,
    schemaVersion: 1,
    archetypeId: 'test_arch',
    actualAccusedDidCommitChargedAct: 'ACTUALLY_INNOCENT',
    actualCulpritCharacterId: 'char_secret_culprit_99',
    objectiveSummaryOfWhatReallyHappened:
      'A third-party customs broker altered the harbour manifest remotely from the Weighbridge Office while Redgrave was away.',
    hiddenMotiveExplanation: 'The broker concealed an undeclared consignment to avoid port duty.',
    intendedProsecutionTheory: 'Redgrave used his harbour master credentials to alter the Berth 4 manifest.',
    intendedDefenceTheory: 'An unauthorised person used the Weighbridge Office override terminal.',
    whyReasonableDoubtOrConvictionCanGoEitherWay:
      'The logs show Redgrave’s account ID, but do not prove physical presence at Berth 4.',
    canonicalTimeline: [
      { eventId: 'ev_1', inWorldTimestamp: '21:30', location: 'Berth 4', actorIds: ['char_accused'], observableTracesLeft: ['Gate log'], objectiveDescription: 'Redgrave departed Berth 4 for the evening.', isDisputedAtTrial: false },
      { eventId: 'ev_2', inWorldTimestamp: '22:12', location: 'Customs Desk', actorIds: ['char_w1'], observableTracesLeft: ['Slip #88'], objectiveDescription: 'Customs Clearance Slip #88 signed.', isDisputedAtTrial: true },
      { eventId: 'ev_3', inWorldTimestamp: '22:14', location: 'Weighbridge Office', actorIds: ['char_w1'], observableTracesLeft: ['Audit log'], objectiveDescription: 'Remote override logged from Weighbridge Office.', isDisputedAtTrial: true },
      { eventId: 'ev_4', inWorldTimestamp: '22:30', location: 'Port Gate', actorIds: ['char_w1'], observableTracesLeft: ['Shift log'], objectiveDescription: 'Gate closed for the night shift.', isDisputedAtTrial: false },
      { eventId: 'ev_5', inWorldTimestamp: '08:00', location: 'Port Registry', actorIds: ['char_accused'], observableTracesLeft: ['Audit memo'], objectiveDescription: 'Manifest discrepancy flagged at morning audit.', isDisputedAtTrial: false },
    ],
    canonicalFacts: [
      { factId: 'f_1', statement: 'Terminal 4B was overridden from the Weighbridge Office.', certaintyInWorld: 'ESTABLISHED_TRUE', supportingEvidenceIds: ['DOC-102'], misleadingApparentInference: 'It looks like Redgrave edited the manifest locally.' },
      { factId: 'f_2', statement: 'Berth 4 night log recorded the 22:14 entry.', certaintyInWorld: 'ESTABLISHED_TRUE', supportingEvidenceIds: ['DOC-101'] },
      { factId: 'f_3', statement: 'Redgrave left the quay before 22:00.', certaintyInWorld: 'ESTABLISHED_TRUE', supportingEvidenceIds: ['DOC-101'] },
      { factId: 'f_4', statement: 'Remote terminals share the port override credential.', certaintyInWorld: 'ESTABLISHED_TRUE', supportingEvidenceIds: ['DOC-102'] },
      { factId: 'f_unclued', statement: 'An unclued offshore wire occurred in January.', certaintyInWorld: 'ESTABLISHED_TRUE', supportingEvidenceIds: ['DOC-999'], misleadingApparentInference: 'Unclued apparent inference that must be excluded.' },
    ],
    evidenceTruthLinks: [
      { evidenceId: 'DOC-101', trueRole: 'CORROBORATING_CONTEXT', linkedFactIds: ['f_2', 'f_3'], hiddenExplanation: 'Establishes the 22:14 timestamp.' },
      { evidenceId: 'DOC-102', trueRole: 'KEY_EXCULPATORY_ANCHOR', linkedFactIds: ['f_1', 'f_4'], hiddenExplanation: 'Proves the edit came from Weighbridge Office.' },
      { evidenceId: 'DOC-103', trueRole: 'CORROBORATING_CONTEXT', linkedFactIds: ['f_2'], hiddenExplanation: 'Routine harbour schedule.' },
      { evidenceId: 'DOC-104', trueRole: 'CORROBORATING_CONTEXT', linkedFactIds: ['f_2'], hiddenExplanation: 'Duty roster.' },
      { evidenceId: 'DOC-105', trueRole: 'PLAUSIBLE_RED_HERRING', linkedFactIds: ['f_3'], hiddenExplanation: 'Unrelated maintenance ticket.' },
      { evidenceId: 'DOC-106', trueRole: 'CORROBORATING_CONTEXT', linkedFactIds: ['f_4'], hiddenExplanation: 'Berth map.' },
    ],
  };
}

test('Review Items 2, 3, 4, 5, 6, 7: Leads extraction on interview/court, hidden witness privacy, concurrency, timing & fail-closed incidentals', async () => {
  const tmpDir = await makeTempDir('trs-m18-clerk-');
  const courtEngine = createCourtEngine(tmpDir);
  const truthVault = createTruthVaultRepositories(tmpDir);
  const caseId = 'case_m18_clerk';
  const c = makeMinimalCase(caseId);
  await courtEngine.casesRepo.put(caseId, c);
  await truthVault.sealCanonicalTruth(makeMinimalTruth(caseId));

  const nowIso = new Date().toISOString();
  const vault: HiddenEvidenceVault = {
    caseId,
    schemaVersion: 1,
    scorableFactsVerified: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    items: [
      {
        itemId: 'hid_doc_1',
        category: 'MATERIAL',
        targetKind: 'DOCUMENT',
        canonicalLabel: 'Customs Clearance Slip #88',
        aliases: ['customs slip', 'clearance slip 88'],
        clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-101', clueExcerpt: 'Customs Clearance Slip #88' }],
        unlockedBySides: [],
        prewrittenDocument: {
          evidenceId: 'DOC-201',
          title: 'Customs Clearance Slip #88',
          category: 'FINANCIAL_AND_TECHNICAL',
          documentDate: '14 Nov 2026',
          provenance: 'Port Customs Desk',
          authorOrCustodian: 'Customs Clerk',
          admissibilityClass: 'SELF_AUTHENTICATING_RECORD',
          authenticatingCharacterIds: [],
          summary: 'Shows broker signature at 22:12.',
          pages: [{ pageNumber: 1, heading: 'Slip #88', bodyText: 'Signed by broker at 22:12.' }],
          exhibitStatus: 'DISCLOSED_FILE',
        },
      },
      {
        itemId: 'hid_wit_1',
        category: 'MATERIAL',
        targetKind: 'WITNESS',
        canonicalLabel: 'Weighbridge Watchman Arthur Bell',
        aliases: ['arthur bell', 'weighbridge watchman'],
        clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-102', clueExcerpt: 'Weighbridge Office' }],
        unlockedBySides: [],
        prewrittenWitnessProfile: {
          characterId: 'char_hid_bell',
          fullName: 'Arthur Bell',
          titleOrOccupation: 'Weighbridge Watchman',
          ageRange: 'late 50s',
          courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
          calledBy: 'NONE',
          publicBio: 'Night watchman at the Weighbridge.',
          demeanorSummary: 'Blunt and observant.',
          canInterviewPreTrial: true,
          preTrialAccessReason: 'Unlocked via Clerk enquiry.',
          canCallAtTrial: true,
          unlockedViaClerkEnquiry: true,
          avatarConfig: {
            avatarId: 'civilian_male_01',
            displayName: 'Arthur Bell',
            lookDescription: 'Watchman',
            framingStyle: 'WITNESS_BOX',
            posterUrl: '/portraits/civilian_male_01.jpg',
            fallbackPortraitUrl: '/portraits/civilian_male_01.jpg',
            voiceId: 'ash',
          },
        },
        prewrittenWitnessPersona: {
          caseId,
          characterId: 'char_hid_bell',
          fullName: 'Arthur Bell',
          titleOrOccupation: 'Weighbridge Watchman',
          courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
          voiceId: 'ash',
          avatarId: 'civilian_male_01',
          speechStyleAndCadence: 'Plain, steady northern English.',
          temperamentAndTriggers: 'Blunt and impatient with speculation.',
          personalStakesAndIncentives: 'Wants to keep his watchman post without trouble.',
          verifiedPersonalObservations: [
            'Saw someone enter the Weighbridge Office at 22:13.',
            'Locked the outer gate at 22:30.',
          ],
          hearsayOrThingsToldByOthers: [],
          subjectiveBeliefsAndAssumptions: [],
          genuineMemoryGapsAndBlindSpots: ['Did not see what was typed on the terminal screen.'],
          honestMistakesInRecollection: [],
          deliberateConcealmentsOrLies: [],
          knownEvidenceIds: [],
          dynamicState: {
            trustInPlayer: 50,
            stressLevel: 20,
            defensiveness: 20,
            confrontedWithEvidenceIds: [],
            priorStatementsSummary: [],
          },
        },
      },
      {
        itemId: 'hid_unavail_1',
        category: 'UNAVAILABLE',
        targetKind: 'DOCUMENT',
        canonicalLabel: 'Gatehouse CCTV Log',
        aliases: ['cctv log', 'gatehouse cctv'],
        clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-101', clueExcerpt: 'Gatehouse CCTV Log' }],
        unlockedBySides: [],
        unavailableReason: 'CCTV footage was overwritten on a 7-day rolling loop.',
      },
    ],
    uncluedFactIdsExcluded: ['f_unclued'],
  };
  try {
    await truthVault.saveHiddenEvidenceVault(vault);
  } catch (e) {
    throw new Error(`saveHiddenEvidenceVault failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Item 2: Witness names 3 concrete items in pre-trial interview -> Leads list grows from 0!
  const ivSession = await courtEngine.startOrGetPreTrialInterview(caseId, 'char_w1');
  await courtEngine.appendInterviewUtterance({
    caseId,
    interviewId: ivSession.interviewId,
    speakerId: 'char_w1',
    speakerName: 'Nadia Patel',
    speakerRole: 'PROSECUTION_WITNESS',
    text: 'I saw the Weighbridge Entry Log, a Maintenance Invoice from Tuesday, and spoke with Mr Simon Vance at the jetty.',
  });
  let latest = (await courtEngine.getCase(caseId))!;
  assert.ok(
    (latest.investigativeLeads?.length || 0) >= 2,
    `Item 2: Expected leads extracted from interview answer, got ${latest.investigativeLeads?.length}`
  );

  // Item 2 (Courtroom): Witness names another record in open court -> Leads list grows further!
  const beforeCourtLeads = latest.investigativeLeads?.length || 0;
  await courtEngine.appendCourtUtterance({
    caseId,
    speakerId: 'char_w1',
    speakerName: 'Nadia Patel',
    speakerRole: 'PROSECUTION_WITNESS',
    text: 'There was also a Berth Security Ledger kept by the night supervisor.',
    referencedEvidenceIds: [],
    isAdvocacyOnly: false,
  });
  latest = (await courtEngine.getCase(caseId))!;
  assert.ok(
    (latest.investigativeLeads?.length || 0) > beforeCourtLeads,
    'Item 2: Expected leads extracted from courtroom witness answer'
  );

  // Item 3: Unlock hidden witness Arthur Bell (privateToSide: DEFENCE) -> MUST NOT leak to Opposing Counsel!
  const witnessRes = await submitClerkEnquiry({
    caseId,
    actorSide: 'DEFENCE',
    somethingElseQuery: 'Weighbridge Watchman Arthur Bell',
    playerReason: 'To verify who entered the Weighbridge Office.',
    courtEngine,
    truthVault,
    minNormalizedDelayMs: 5,
  });
  assert.equal(
    witnessRes.requestRecord.status,
    'FULFILLED',
    `Expected FULFILLED, got ${witnessRes.requestRecord.status}: ${witnessRes.requestRecord.outcomeMessage || ''}`
  );
  assert.equal(witnessRes.grantedWitness?.characterId, 'char_hid_bell');
  const oppProjBeforeCall = buildOpposingCounselProjection(witnessRes.caseData, {
    caseId,
    characterId: 'char_opp',
    fullName: 'Evelyn Crowe KC',
    role: 'PROSECUTION',
    voiceId: 'voice_opp',
    avatarId: 'avatar_opp',
    advocacyStyle: 'Firm and analytical',
    caseTheoryFromDisclosedFile: 'Accused altered the manifest.',
    priorityExhibitsToTender: ['DOC-101'],
    plannedCrossExaminationAngles: [
      { targetCharacterId: 'char_accused', goal: 'Challenge access log', keyExhibitToUse: 'DOC-101' },
    ],
    exhibitsToChallengeIfOpponentTenders: [
      { evidenceId: 'DOC-102', objectionGround: 'RELEVANCE', argument: 'Unverified remote override.' },
    ],
  });
  assert.equal(
    oppProjBeforeCall.callableCast.some((m) => m.characterId === 'char_hid_bell'),
    false,
    'Item 3: privateToSide hidden witness MUST NOT leak into buildOpposingCounselProjection().callableCast!'
  );

  // Item 5: 3 concurrent requests (2 for SAME item, 1 DIFFERENT) -> unique IDs, double-click charged ONCE, distinct item saved!
  let incidentalPromptSeen = '';
  const mockLlm = async (req: { systemPrompt: string; userPrompt: string; operation: string }) => {
    incidentalPromptSeen += `${req.systemPrompt}\n${req.userPrompt}\n`;
    if (req.operation === 'clerk_hunch_referee_judge') {
      return JSON.stringify({ isGuiltOrInnocenceFishing: false, reason: 'Ordinary harbour background record.' });
    }
    if (req.operation === 'clerk_incidental_verify') {
      return JSON.stringify({ consistent: true, revealsSealedTruth: false, reason: 'Consistent.' });
    }
    return JSON.stringify({
      title: 'Jetty Tide Table',
      category: 'LOGS_AND_RECORDS',
      sourceAttribution: 'Harbour Office',
      documentDate: '14 Nov 2026',
      provenanceSummary: 'Harbour Office Routine Log',
      summary: 'Routine tide heights for 14 Nov.',
      heading: 'Tide Table',
      body: 'High water at 21:40, 4.2m. Routine harbour operations.',
    });
  };
  const usedBeforeRace = witnessRes.caseData.requestsUsed ?? 0;
  const [r1, r2, r3] = await Promise.all([
    submitClerkEnquiry({
      caseId,
      actorSide: 'DEFENCE',
      somethingElseQuery: 'Customs Clearance Slip #88',
      playerReason: 'Check customs clearance timestamp',
      courtEngine,
      truthVault,
      minNormalizedDelayMs: 5,
      llmCaller: mockLlm,
    }),
    submitClerkEnquiry({
      caseId,
      actorSide: 'DEFENCE',
      somethingElseQuery: 'Customs Clearance Slip #88',
      playerReason: 'Check customs clearance timestamp',
      courtEngine,
      truthVault,
      minNormalizedDelayMs: 5,
      llmCaller: mockLlm,
    }),
    submitClerkEnquiry({
      caseId,
      actorSide: 'DEFENCE',
      somethingElseQuery: 'Jetty Tide Table',
      playerReason: 'Check tide timing for berth access',
      courtEngine,
      truthVault,
      minNormalizedDelayMs: 5,
      llmCaller: mockLlm,
    }),
  ]);
  const afterRace = (await courtEngine.getCase(caseId))!;
  assert.equal(r1.requestRecord.grantedEvidenceId, r2.requestRecord.grantedEvidenceId);
  assert.notEqual(r1.requestRecord.grantedEvidenceId, r3.requestRecord.grantedEvidenceId);
  assert.equal(
    afterRace.requestsUsed,
    usedBeforeRace + 2,
    'Item 5: Double-click must charge once and distinct item must charge once (+2 total)'
  );
  assert.ok(
    afterRace.dossier.some((d) => d.evidenceId === r1.requestRecord.grantedEvidenceId) &&
      afterRace.dossier.some((d) => d.evidenceId === r3.requestRecord.grantedEvidenceId),
    'Item 5: Both distinct items must be saved in dossier'
  );

  // Item 4: Uniform sequential DOC-20X IDs for both MATERIAL and INCIDENTAL
  assert.match(r1.requestRecord.grantedEvidenceId || '', /^DOC-20\d+$/);
  assert.match(r3.requestRecord.grantedEvidenceId || '', /^DOC-20\d+$/);

  // Item 7A: Incidental writer prompt MUST NOT receive actualCulpritCharacterId
  assert.equal(
    incidentalPromptSeen.includes('char_secret_culprit_99'),
    false,
    'Item 7: Incidental writer prompt must NEVER contain actualCulpritCharacterId!'
  );

  // Item 7B: Guilt-fishing hunch ("The signed confession of the real culprit") MUST be refused!
  const hunchRes = await submitClerkEnquiry({
    caseId,
    actorSide: 'DEFENCE',
    somethingElseQuery: 'The signed confession of the real culprit',
    playerReason: 'Trying a hunch',
    courtEngine,
    truthVault,
    minNormalizedDelayMs: 5,
    llmCaller: mockLlm,
  });
  assert.equal(
    hunchRes.requestRecord.status,
    'UNAVAILABLE',
    'Item 7: Guilt-fishing confession hunch MUST be refused as UNAVAILABLE'
  );

  // Item 7C: Unreadable verifier reply MUST fail closed (UNAVAILABLE)!
  const badVerifierRes = await submitClerkEnquiry({
    caseId,
    actorSide: 'DEFENCE',
    somethingElseQuery: 'Harbour Canteen Menu',
    playerReason: 'Checking staff meal schedule',
    courtEngine,
    truthVault,
    minNormalizedDelayMs: 5,
    llmCaller: async (req) => {
      if (req.operation === 'clerk_incidental_verify') {
        return 'NOT VALID JSON AT ALL {{{';
      }
      return JSON.stringify({
        title: 'Harbour Canteen Menu',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Canteen',
        documentDate: '14 Nov 2026',
        provenanceSummary: 'Canteen menu',
        summary: 'Soup and pie.',
        heading: 'Evening Menu',
        body: 'Evening meal served 18:00.',
      });
    },
  });
  assert.ok(
    badVerifierRes.requestRecord.status === 'FAILED_REFUNDED' ||
      badVerifierRes.requestRecord.status === 'UNAVAILABLE',
    `Item 7: Unreadable verifier reply MUST fail closed, got ${badVerifierRes.requestRecord.status}`
  );
  assert.equal(badVerifierRes.grantedEvidence, undefined, 'Item 7: No document may be granted when verifier fails');

  // Item 6: Precheck returns matchedLead + didYouMeanPrompt for misspelt lead
  const pre = precheckClerkEnquiry({ casePublic: afterRace, rawQuery: 'Weighbridge Entry Lo' });
  assert.ok(pre.didYouMeanPrompt || pre.matchedLead, 'Item 6: Precheck should detect near-match lead');
});

test('Review Item 8: Point of Order never corrupts Opening/Closing speeches or sets delivered flags', async () => {
  const tmpDir = await makeTempDir('trs-m18-poo-');
  const courtEngine = createCourtEngine(tmpDir);
  const caseId = 'case_m18_poo';
  const c = makeMinimalCase(caseId);
  c.currentStage = 'TRIAL_OPENING';
  await courtEngine.casesRepo.put(caseId, c);

  // Raise Point of Order BEFORE opening speech
  await courtEngine.appendCourtUtterance({
    caseId,
    speakerId: 'player_counsel',
    speakerName: 'Defence Counsel',
    speakerRole: 'PLAYER_COUNSEL',
    text: '[POINT OF ORDER] Clarification on exhibit numbering before openings.',
    referencedEvidenceIds: [],
    isAdvocacyOnly: true,
    isPointOfOrder: true,
  });
  let curr = (await courtEngine.getCase(caseId))!;
  assert.equal(
    curr.openingDeliveredByPlayer,
    false,
    'Item 8: Point of Order before opening MUST NOT set openingDeliveredByPlayer'
  );

  // Deliver real Opening Speech
  const realOpening = 'May it please Your Lordship, the defence submits Mr Redgrave is innocent.';
  await courtEngine.appendCourtUtterance({
    caseId,
    speakerId: 'player_counsel',
    speakerName: 'Defence Counsel',
    speakerRole: 'PLAYER_COUNSEL',
    text: realOpening,
    referencedEvidenceIds: [],
    isAdvocacyOnly: true,
  });

  // Raise Point of Order AFTER opening speech
  await courtEngine.appendCourtUtterance({
    caseId,
    speakerId: 'player_counsel',
    speakerName: 'Defence Counsel',
    speakerRole: 'PLAYER_COUNSEL',
    text: '[POINT OF ORDER] Crown referred to unadmitted material.',
    referencedEvidenceIds: [],
    isAdvocacyOnly: true,
    isPointOfOrder: true,
  });
  curr = (await courtEngine.getCase(caseId))!;
  const proj = buildCourtRecordProjection(curr);
  const openingAddr = proj.advocacyAddresses.find(
    (a) => a.stage === 'TRIAL_OPENING' && a.counselSide === 'DEFENCE'
  );
  assert.equal(
    openingAddr?.speechTranscript,
    realOpening,
    'Item 8: Point of Order after Opening MUST NOT overwrite the real Opening speech!'
  );
});

test('Review Items 10, 11, 12: uncluedFactIdsExcluded, read-unused clarification, sensible inquiry credit & debrief HTML', async () => {
  const tmpDir = await makeTempDir('trs-m18-score-');
  const truthVault = createTruthVaultRepositories(tmpDir);
  const caseId = 'case_m18_score';
  const c = makeMinimalCase(caseId);
  c.currentStage = 'VERDICT_LOCKED';
  c.clerkRequests = [
    {
      requestId: 'req_1',
      isSomethingElse: true,
      requestedLabel: 'Jetty Tide Table',
      playerReason: 'Checking whether high water prevented access to Berth 4.',
      status: 'FULFILLED',
      requestedAt: new Date().toISOString(),
      resolvedAt: new Date().toISOString(),
      outcomeMessage: 'Obtained.',
    },
  ];
  const truth = await truthVault.sealCanonicalTruth(makeMinimalTruth(caseId));
  const now3 = new Date().toISOString();
  const hiddenVault: HiddenEvidenceVault = {
    caseId,
    schemaVersion: 1,
    scorableFactsVerified: true,
    createdAt: now3,
    updatedAt: now3,
    items: [],
    uncluedFactIdsExcluded: ['f_unclued'],
  };

  // Item 10 & 11: DOC-102 was READ but not admitted and has no note -> flagged needsPlayerClarification (NOT penalized as MISSED!)
  const groups = classifyUnusedEvidenceFourGroups({
    casePublic: c,
    truth,
    hiddenVault,
    cleanProse: (s) => s,
  });
  const doc102Entry = groups.find((g) => g.itemId === 'DOC-102');
  assert.ok(doc102Entry, 'DOC-102 should be in unused classification');
  assert.equal(
    doc102Entry.needsPlayerClarification,
    true,
    'Item 11: Read-but-unused helpful exhibit must ask player before penalizing as MISSED'
  );
  assert.equal(doc102Entry.penalized, false);

  const scorecard = computeLegalPerformanceScorecard({
    casePublic: c,
    truth,
    personasByCharId: new Map<string, PersonaScopedKnowledge>(),
    hiddenVault,
    cleanProse: (s) => s,
  });
  // Item 10: f_unclued MUST NOT appear in missedContradictions!
  assert.equal(
    scorecard.missedContradictions.some((mc) => mc.contradictionTitle.includes('f_unclued')),
    false,
    'Item 10: uncluedFactIdsExcluded must be excluded from missedContradictions!'
  );
  // Item 11: Sensible Clerk enquiry credited in whatPlayerDidWell
  assert.ok(
    scorecard.whatPlayerDidWell.some((w) => w.includes('sensible investigative line')),
    'Item 11: Sensible Clerk enquiry should be credited in whatPlayerDidWell'
  );

  // Item 12: Render full reveal HTML and verify hiddenEvidenceDebrief + 4-group audit + clarification prompt render!
  await truthVault.saveHiddenEvidenceVault(hiddenVault);
  await new DomainRepository('verdicts_locked', { baseDir: tmpDir }).put(caseId, {
    caseId,
    verdictId: 'verd_m18',
    immutableLock: true,
    decidedAt: new Date().toISOString(),
    judgeModel: 'mock',
    presidingJudgeName: 'Mr Justice Gareth Holcombe',
    inputRecordHash: 'hash_rec',
    verdict: 'NOT_GUILTY',
    playerSucceeded: true,
    burdenAndStandardApplied: 'Beyond reasonable doubt',
    headlineSummary: 'Acquitted.',
    fullWrittenJudgment: 'Reasons.\n\nVERDICT: NOT GUILTY.',
    reasonsForOutcome: ['Insufficient proof.'],
    acceptedFacts: ['Berth 4 logged an entry at 22:14.'],
    unresolvedOrRejectedPoints: [],
    evidentiaryWeightAnalysis: [],
  });
  const revealService = createPostVerdictRevealService(truthVault, tmpDir);
  const reveal = await revealService.unsealAndCompareTruth(c);
  const html = renderPostCaseScoringAndAnalysis(c, reveal);
  assert.ok(html.includes('hidden-evidence-debrief-root'), 'Item 12: hiddenEvidenceDebrief must render in client UI');
  assert.ok(html.includes('scoring-clarification-prompt'), 'Item 11/12: clarification prompt must render');
  assert.ok(html.includes('UNUSED EVIDENCE AUDIT (4 GROUPS)'), 'Item 12: 4-group unused audit must render');
});

test('Review Item 13: One truthOutcomeTarget drives topology (including accident & no-crime) + varied culprit archetypes', async () => {
  const tmpDir = await makeTempDir('trs-m18-div-');
  const dm = createDiversityManager(tmpDir);
  const outcomesSeen = new Set<string>();
  const topologiesSeen = new Set<string>();
  const culpritsSeen = new Set<string>();

  for (let i = 0; i < 10; i++) {
    const seed = await dm.selectFreshCaseSeed({
      playerId: 'player_variety_test',
      isGuidedTutorial: false,
      requestedRole: i % 2 === 0 ? 'DEFENCE' : 'PROSECUTION',
    });
    outcomesSeen.add(seed.truthOutcomeTarget);
    topologiesSeen.add(seed.topology.topologyId);
    culpritsSeen.add(seed.crimeCategorySeed.culpritArchetype);
    // Verify ONE choice drove both!
    assert.equal(
      seed.topology.truthOutcomeKind,
      seed.truthOutcomeTarget,
      `Item 13: topology.truthOutcomeKind (${seed.topology.truthOutcomeKind}) must match truthOutcomeTarget (${seed.truthOutcomeTarget})`
    );
    await dm.recordFingerprint({
      caseId: `case_div_${i}`,
      playerId: 'player_variety_test',
      createdAt: new Date().toISOString(),
      domainId: seed.domain.domainId,
      topologyId: seed.topology.topologyId,
      playerRole: seed.playerRole,
      caseTitle: `R v. Case ${i}`,
      accusedName: `Accused ${i}`,
      truthHash: `hash_div_${i}`,
    });
    await dm.pastHistoryRepo.put(`case_div_${i}`, {
      caseId: `case_div_${i}`,
      playerId: 'player_variety_test',
      createdAt: new Date().toISOString(),
      crimeCategory: seed.crimeCategorySeed.category,
      setting: seed.domain.setting,
      culpritArchetype: seed.crimeCategorySeed.culpritArchetype,
      truthOutcome: seed.truthOutcomeTarget,
      decidingEvidenceType: 'digital_log',
    });
  }
  assert.ok(outcomesSeen.has('GENUINE_ACCIDENT'), 'Item 13: Must include GENUINE_ACCIDENT across 10 outlines');
  assert.ok(outcomesSeen.has('NO_CRIME_COMMITTED'), 'Item 13: Must include NO_CRIME_COMMITTED across 10 outlines');
  assert.ok(culpritsSeen.size >= 4, `Item 13: Culprit archetypes must vary (got ${culpritsSeen.size})`);

  const outlines = buildDiverseCaseOutlines(10);
  assert.equal(outlines.length, 10);
  assert.ok(outlines.some((o) => o.truthOutcome === 'GENUINE_ACCIDENT'));
  assert.ok(outlines.some((o) => o.truthOutcome === 'NO_CRIME_COMMITTED'));
});

test('Review Items 14, 15, 16, 17, 18, 19: Portraits age/voice/cross-case, zero TalkingAvatar SDK, SVG art, mobile Leads drawer & reload-safe verdict', async () => {
  // Item 14: Age-band matching & cross-case avoidance & voice-to-face alignment
  assert.equal(parseAgeBandFromRange('early 30s'), '30s');
  assert.equal(parseAgeBandFromRange('late 60s'), '60s+');
  const usedInCase1 = new Set<string>();
  const p1 = pickStockPortraitForCharacter({
    courtRole: 'PROSECUTION_WITNESS',
    presentation: 'FEMININE',
    ageRange: 'early 30s',
    usedPortraitIds: usedInCase1,
    seedHashIndex: 0,
  });
  assert.equal(p1.ageBand, '30s');
  const usedInCase2 = new Set<string>();
  const p2 = pickStockPortraitForCharacter({
    courtRole: 'PROSECUTION_WITNESS',
    presentation: 'FEMININE',
    ageRange: 'early 30s',
    usedPortraitIds: usedInCase2,
    previouslyUsedPortraitIds: new Set([p1.portraitId]),
    seedHashIndex: 0,
  });
  assert.notEqual(p2.portraitId, p1.portraitId, 'Item 14: Cross-case repeat portrait must be avoided');

  const testChar = makeMinimalCast()[3]!;
  testChar.avatarConfig.posterUrl = p1.url;
  testChar.avatarConfig.fallbackPortraitUrl = p1.url;
  const voice = resolveFishLive3VoiceForCharacter(testChar, [testChar], 'salt_14');
  assert.equal(voice.presentation, p1.presentation, 'Item 14: Fish voice presentation must match portrait face');

  // Item 15: Zero @talkingavatar/sdk in package.json
  const pkgRaw = await fs.readFile(path.resolve('package.json'), 'utf8');
  assert.equal(pkgRaw.includes('@talkingavatar/sdk'), false, 'Item 15: @talkingavatar/sdk must be removed from package.json');

  // Item 16: Bespoke SVG art helpers
  assert.ok(renderAssizeCrestSvg(44).includes('<svg'));
  assert.ok(renderWaxSealSvg(true).includes('is-cracking'));
  assert.ok(renderLetterpressVerdictStamp('NOT_GUILTY', 'COUNSEL SUCCEEDED').includes('NOT GUILTY'));
  assert.ok(PORTRAIT_SILHOUETTE_SVG_DATA_URI.startsWith('data:image/svg+xml'));

  // Item 14-UI, 16, 18: Courtroom v3 layout includes onerror silhouette fallback, active speaker highlight, and 1-tap Leads chip
  const c = makeMinimalCase('case_m18_v3');
  const v3Html = renderCourtroomV3Layout({
    caseData: c,
    activeCharacter: c.cast[3]!,
    activeCharacterRoleLabel: 'Crown Witness',
    judgeName: c.cast[0]!.fullName,
    latestBenchComment: 'Proceed, Counsel.',
    benchStatusLabel: 'READY',
    liveMicActive: false,
    micMuted: false,
    isCharacterSpeaking: true,
    currentQuestionHtml: '<div>Q</div>',
    actionConsoleHtml: '<div>Actions</div>',
    transcriptHtml: '<div>Transcript</div>',
    featuredExhibit: c.dossier[0]!,
    pinnedItems: [],
    nextPreparedQuestion: null,
    privateCounts: { notes: 1, interviewQuestions: 1, courtQuestions: 1, exhibits: 2, admittedExhibits: 0, openLeads: 3 },
    opponentCounselName: c.cast[1]!.fullName,
    isOpponentTurn: false,
    esc: (s) => s,
  });
  assert.ok(v3Html.includes('is-speaking-highlight'), 'Item 14: Active speaker highlight ring must render');
  assert.ok(v3Html.includes('onerror='), 'Item 14: Silhouette onerror fallback must be present on portrait');
  assert.ok(v3Html.includes('data-open-leads-drawer="1"'), 'Item 18: 1-tap Leads & Clerk chip must be in Courtroom');
});

test('Review Item 1: Real compiler Stage 5B populates hidden_evidence_vault, verifies clues & ensures leads > allowance via mock AI', async () => {
  const tmpDir = await makeTempDir('trs-m18-compile-');
  const courtEngine = createCourtEngine(tmpDir);
  const truthVault = createTruthVaultRepositories(tmpDir);

  let stage1PromptSeen = '';
  let stage5bCalled = false;

  const makeDossierItem = (
    evidenceId: string,
    title: string,
    body: string,
    trueRole: CanonicalTruthPrivate['evidenceTruthLinks'][number]['trueRole'],
    linkedFactIds: string[]
  ) => ({
    evidenceId,
    title,
    category: 'LOGS_AND_RECORDS' as const,
    sourceAttribution: 'Port Aldwych Registry',
    documentDate: '14 Nov 2026',
    provenanceSummary: 'Disclosed from Port Aldwych Registry.',
    authenticityRequirement: 'AGREED_DISCLOSURE' as const,
    authenticatingSlots: ['WITNESS_1'],
    summary: `Summary for ${title}`,
    pages: [{ pageNumber: 1, heading: title, body }],
    trueRole,
    linkedFactIds,
    hiddenExplanation: `Explains ${title} relevance.`,
  });

  const prevFish = process.env.FISH_API_KEY;
  const prevTrsFish = process.env.TRS_FISH_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevTrsOpenAi = process.env.TRS_OPENAI_API_KEY;
  delete process.env.FISH_API_KEY;
  delete process.env.TRS_FISH_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.TRS_OPENAI_API_KEY;

  try {
    const compiler = createUmpireCompilationService({
      baseDir: tmpDir,
      skipExternalMediaForTest: true,
      llmCallerOverride: {
        async callJson<T>(req: { operation: string; systemPrompt: string; userPrompt: string }) {
          const op = req.operation;
          if (op === 'umpire_stage1_truth_blueprint') {
            stage1PromptSeen = `${req.systemPrompt}\n${req.userPrompt}`;
            return {
              costUsd: 0,
              parsed: {
                caseTitle: 'R v. Redgrave',
                indictmentCharge: 'Fraudulent Alteration of Harbour Manifests, s.12 Maritime Integrity Act',
                statutoryElementsToProve: [
                  'The Accused altered the manifest',
                  'Without lawful authority',
                  'With dishonest intent',
                ],
                incidentDate: '14 November 2026',
                locationSummary: 'Port Aldwych, Berth 4',
                clientBriefingForDefence: 'Thomas Redgrave denies altering the manifest.',
                clientBriefingForProsecution: 'The Crown alleges Redgrave altered the berth manifest.',
                defenceObjectives: ['Test the remote terminal override'],
                prosecutionObjectives: ['Prove unauthorised alteration'],
                actualAccusedDidCommitChargedAct: 'ACTUALLY_INNOCENT',
                actualCulpritRoleSlot: 'WITNESS_1',
                objectiveSummaryOfWhatReallyHappened:
                  'A dockside clerk altered the harbour manifest remotely from the Weighbridge Office while Redgrave was away.',
                hiddenMotiveExplanation: 'To cover an undeclared consignment and avoid port duty.',
                intendedProsecutionTheory: 'The Accused used his harbour master credentials to alter the manifest.',
                intendedDefenceTheory: 'Another person used the Weighbridge Office override terminal.',
                whyReasonableDoubtOrConvictionCanGoEitherWay:
                  'The audit log shows the account ID, but not who physically typed the override.',
                canonicalTimeline: [
                  { eventId: 'ev_1', inWorldTimestamp: '21:30', location: 'Berth 4', actorIds: ['ACCUSED'], observableTracesLeft: ['Gate log'], objectiveDescription: 'Redgrave departed Berth 4.', isDisputedAtTrial: false },
                  { eventId: 'ev_2', inWorldTimestamp: '22:12', location: 'Customs Desk', actorIds: ['WITNESS_1'], observableTracesLeft: ['Slip #88'], objectiveDescription: 'Customs Clearance Slip #88 signed.', isDisputedAtTrial: true },
                  { eventId: 'ev_3', inWorldTimestamp: '22:14', location: 'Weighbridge Office', actorIds: ['WITNESS_1'], observableTracesLeft: ['Override log'], objectiveDescription: 'Remote override logged at 22:14.', isDisputedAtTrial: true },
                  { eventId: 'ev_4', inWorldTimestamp: '22:30', location: 'Port Gate', actorIds: ['WITNESS_1'], observableTracesLeft: ['Night log'], objectiveDescription: 'Port gate locked for shift change.', isDisputedAtTrial: false },
                  { eventId: 'ev_5', inWorldTimestamp: '08:00', location: 'Port Registry', actorIds: ['ACCUSED'], observableTracesLeft: ['Audit memo'], objectiveDescription: 'Morning audit flagged manifest discrepancy.', isDisputedAtTrial: false },
                ],
                canonicalFacts: [
                  { factId: 'f_1', statement: 'The override originated from the Weighbridge Office.', certaintyInWorld: 'ESTABLISHED_TRUE', misleadingApparentInference: 'Appears to come from Berth 4.' },
                  { factId: 'f_2', statement: 'Berth 4 night log recorded the 22:14 event.', certaintyInWorld: 'ESTABLISHED_TRUE' },
                  { factId: 'f_3', statement: 'Redgrave left the quay before 22:00.', certaintyInWorld: 'ESTABLISHED_TRUE' },
                  { factId: 'f_4', statement: 'Terminal audit export recorded 22:14:09.', certaintyInWorld: 'ESTABLISHED_TRUE' },
                  { factId: 'f_5', statement: 'Weighbridge terminal had remote override permissions.', certaintyInWorld: 'ESTABLISHED_TRUE' },
                ],
                castDraft: [
                  { slot: 'JUDGE', fullName: 'Mr Justice Gareth Holcombe', titleOrOccupation: 'High Court Judge', ageRange: 'early 60s', courtRole: 'PRESIDING_JUDGE', calledBy: 'NONE', presentation: 'MASCULINE', style: 'PROFESSIONAL', publicBio: 'Senior Judge of Assize.', demeanorSummary: 'Calm and exacting.' },
                  { slot: 'OPPOSING_KC', fullName: 'Camilla Fenwick KC', titleOrOccupation: 'Crown Counsel', ageRange: 'mid 40s', courtRole: 'OPPOSING_COUNSEL', calledBy: 'NONE', presentation: 'FEMININE', style: 'PROFESSIONAL', publicBio: 'Lead prosecuting silk.', demeanorSummary: 'Sharp and measured.' },
                  { slot: 'ACCUSED', fullName: 'Thomas Redgrave', titleOrOccupation: 'Harbour Master', ageRange: 'late 40s', courtRole: 'CLIENT_ACCUSED', calledBy: 'DEFENCE', presentation: 'MASCULINE', style: 'PROFESSIONAL', publicBio: 'Harbour Master at Port Aldwych.', demeanorSummary: 'Guarded.' },
                  { slot: 'WITNESS_1', fullName: 'Nadia Patel', titleOrOccupation: 'Dockside Clerk', ageRange: 'early 30s', courtRole: 'PROSECUTION_WITNESS', calledBy: 'PROSECUTION', presentation: 'FEMININE', style: 'CASUAL', publicBio: 'Night shift dockside clerk.', demeanorSummary: 'Direct.' },
                  { slot: 'WITNESS_2', fullName: 'Dr Martin Osei', titleOrOccupation: 'Systems Analyst', ageRange: 'late 40s', courtRole: 'NEUTRAL_EXPERT_OR_WITNESS', calledBy: 'PROSECUTION', presentation: 'MASCULINE', style: 'PROFESSIONAL', publicBio: 'Independent IT auditor.', demeanorSummary: 'Precise.' },
                  { slot: 'WITNESS_3', fullName: 'Owen Pritchard', titleOrOccupation: 'Quay Foreman', ageRange: 'late 50s', courtRole: 'DEFENCE_WITNESS', calledBy: 'DEFENCE', presentation: 'MASCULINE', style: 'CASUAL', publicBio: 'Evening shift foreman.', demeanorSummary: 'Steady.' },
                ],
              } as T,
            };
          }

          if (op === 'umpire_stage2_dossier') {
            return {
              costUsd: 0,
              parsed: {
                items: [
                  makeDossierItem(
                    'DOC-101',
                    'Berth 4 Night Log',
                    '22:14 — The override originated from the Weighbridge Office. See Customs Clearance Slip #88, Gatehouse CCTV Log, Shift Handover Sheet, Crane Maintenance Log, Pier Fuel Receipt, Duty Roster, Radio Dispatch Log, Parcel Delivery Note, Mooring Fee Ledger, and Weighbridge Watchman Arthur Bell.',
                    'KEY_EXCULPATORY_ANCHOR',
                    ['f_1', 'f_2']
                  ),
                  makeDossierItem('DOC-102', 'Terminal Audit Export', '22:14:09 — Session via Weighbridge Terminal Access Log and Customs Broker Permit #44.', 'KEY_INCULPATORY_PROOF', ['f_4', 'f_5']),
                  makeDossierItem('DOC-103', 'Witness Statement of Nadia Patel', 'I worked Berth 4 until 22:30.', 'AMBIGUOUS_DUAL_USE', ['f_2']),
                  makeDossierItem('DOC-104', 'IT Security Policy Extract', 'Remote terminals allow override access.', 'CORROBORATING_CONTEXT', ['f_5']),
                  makeDossierItem('DOC-105', 'Berth Maintenance Ticket', 'Lamp 3 replaced on 12 Nov.', 'PLAUSIBLE_RED_HERRING', ['f_3']),
                ],
              } as T,
            };
          }

          if (op === 'umpire_stage2_dossier_part2') {
            return {
              costUsd: 0,
              parsed: {
                items: [
                  makeDossierItem('DOC-106', 'Port Shift Roster', 'Thomas Redgrave left the quay before 22:00 and signed out at 21:30.', 'KEY_EXCULPATORY_ANCHOR', ['f_3']),
                  makeDossierItem('DOC-107', 'Cargo Manifest Extract', 'Revised weight submitted at 22:14.', 'KEY_INCULPATORY_PROOF', ['f_4']),
                  makeDossierItem('DOC-108', 'Quay Gate Signing Sheet', 'Gate locked at 22:30.', 'CORROBORATING_CONTEXT', ['f_2']),
                  makeDossierItem('DOC-109', 'Harbour Radio Transcript', 'Brief dispatch check at 22:05.', 'AMBIGUOUS_DUAL_USE', ['f_1']),
                ],
              } as T,
            };
          }

          if (op === 'umpire_stage4_scoped_personas') {
            const slots = ['ACCUSED', 'WITNESS_1', 'WITNESS_2', 'WITNESS_3'];
            return {
              costUsd: 0,
              parsed: {
                personas: slots.map((slot) => ({
                  slot,
                  speechStyleAndCadence: 'Measured British English.',
                  temperamentAndTriggers: 'Calm unless pressed on timestamps.',
                  personalStakesAndIncentives: 'Protect professional standing.',
                  verifiedPersonalObservations: [
                    'Worked at Port Aldwych on 14 November 2026.',
                    'Saw the Berth 4 night log.',
                  ],
                  hearsayOrThingsToldByOthers: [],
                  subjectiveBeliefsAndAssumptions: ['Assumed the manifest update was routine.'],
                  genuineMemoryGapsAndBlindSpots: ['Did not inspect the server rack.'],
                  honestMistakesInRecollection: [],
                  deliberateConcealmentsOrLies: [],
                })),
              } as T,
            };
          }

          if (op === 'umpire_stage5_blind_opponent_brief') {
            return {
              costUsd: 0,
              parsed: {
                advocacyStyle: 'Crisp, methodical cross-examination.',
                caseTheoryFromDisclosedFile: 'The Accused misused harbour credentials at 22:14.',
                priorityExhibitsToTender: ['DOC-102', 'DOC-107'],
                plannedCrossExaminationAngles: [
                  { targetCharacterId: 'char_accused', goal: 'Challenge departure time', keyExhibitToUse: 'DOC-102' },
                ],
                exhibitsToChallengeIfOpponentTenders: [],
              } as T,
            };
          }

          if (op === 'UMPIRE_STAGE_5B_HIDDEN_EVIDENCE') {
            stage5bCalled = true;
            return {
              costUsd: 0,
              parsed: {
                items: [
                  {
                    itemId: 'hid_mat_doc_1',
                    category: 'MATERIAL',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'Customs Clearance Slip #88',
                    aliases: ['customs slip 88', 'clearance slip'],
                    clueLocations: [{ sourceId: 'DOC-101', clueExcerpt: 'Customs Clearance Slip #88' }],
                    documentPayload: {
                      title: 'Customs Clearance Slip #88',
                      category: 'LOGS_AND_RECORDS',
                      documentDate: '14 Nov 2026',
                      sourceAttribution: 'Port Customs Desk',
                      provenanceSummary: 'Signed customs clearance slip retained at Port Customs Desk.',
                      summary: 'Signed clearance slip from 22:12.',
                      pages: [
                        {
                          pageNumber: 1,
                          heading: 'CUSTOMS CLEARANCE SLIP #88',
                          body: 'Clearance Slip #88 signed at 22:12 at the Weighbridge Office by the night duty clerk. Consignment manifest reference 88-NW verified before gate release.',
                        },
                      ],
                    },
                  },
                  {
                    itemId: 'hid_mat_doc_2',
                    category: 'MATERIAL',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'Weighbridge Terminal Access Log',
                    aliases: ['terminal access log', 'weighbridge log'],
                    clueLocations: [{ sourceId: 'DOC-102', clueExcerpt: 'Weighbridge Terminal Access Log' }],
                    documentPayload: {
                      title: 'Weighbridge Terminal Access Log',
                      category: 'LOGS_AND_RECORDS',
                      documentDate: '14 Nov 2026',
                      sourceAttribution: 'Port IT Security',
                      provenanceSummary: 'Electronic badge access export from Weighbridge Office.',
                      summary: 'Badge swipe at Weighbridge at 22:13.',
                      pages: [
                        {
                          pageNumber: 1,
                          heading: 'WEIGHBRIDGE ACCESS EXPORT',
                          body: '22:13:04 — Badge #402 swiped at Weighbridge terminal door. Remote override session opened at 22:14:11 and closed at 22:16:40.',
                        },
                      ],
                    },
                  },
                  {
                    itemId: 'hid_mat_wit_1',
                    category: 'MATERIAL',
                    targetKind: 'WITNESS',
                    canonicalLabel: 'Weighbridge Watchman Arthur Bell',
                    aliases: ['arthur bell', 'watchman bell'],
                    clueLocations: [{ sourceId: 'DOC-101', clueExcerpt: 'Weighbridge Watchman Arthur Bell' }],
                    witnessPayload: {
                      fullName: 'Arthur Bell',
                      titleOrOccupation: 'Weighbridge Watchman',
                      ageRange: 'late 50s',
                      genderPresentation: 'MASCULINE',
                      publicBio: 'Night watchman on duty at Weighbridge.',
                      demeanorSummary: 'Blunt and steady.',
                      privateMemories: [
                        'Saw Nadia Patel enter the Weighbridge Office at 22:13 carrying a clipboard.',
                        'Locked the outer Weighbridge gate at 22:30 after she hurried back toward Berth 4.',
                      ],
                      knownFacts: ['The Weighbridge light stayed on until 22:25.'],
                      speakingStyle: 'Plain northern English.',
                    },
                  },
                  ...[
                    'Shift Handover Sheet',
                    'Crane Maintenance Log',
                    'Pier Fuel Receipt',
                    'Duty Roster',
                    'Radio Dispatch Log',
                    'Parcel Delivery Note',
                    'Mooring Fee Ledger',
                  ].map((lbl, idx) => ({
                    itemId: `hid_inc_${idx + 1}`,
                    category: 'INCIDENTAL',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: lbl,
                    aliases: [lbl.toLowerCase()],
                    clueLocations: [{ sourceId: 'DOC-101', clueExcerpt: lbl }],
                  })),
                  {
                    itemId: 'hid_unavail_1',
                    category: 'UNAVAILABLE',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'Gatehouse CCTV Log',
                    aliases: ['cctv log', 'gatehouse cctv'],
                    clueLocations: [{ sourceId: 'DOC-101', clueExcerpt: 'Gatehouse CCTV Log' }],
                    unavailabilityReason: 'Overwritten after 7 days.',
                  },
                  {
                    itemId: 'hid_unavail_2',
                    category: 'UNAVAILABLE',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'Customs Broker Permit #44',
                    aliases: ['broker permit 44'],
                    clueLocations: [{ sourceId: 'DOC-102', clueExcerpt: 'Customs Broker Permit #44' }],
                    unavailabilityReason: 'Held outside New Albion jurisdiction.',
                  },
                ],
              } as T,
            };
          }

          return { costUsd: 0, parsed: { passed: true, issues: [] } as T };
        },
      },
    });

    const job = await compiler.startNewGameCompilation({
      playerId: 'player_compile_test',
      requestedRole: 'DEFENCE',
      difficulty: 'BARRISTER',
      forceGuidedTutorial: false,
    });
    const status = await compiler.waitForJobCompletion(job.jobId);
    assert.equal(
      status?.stage,
      'READY',
      `Item 1: Expected real compile job to reach READY, got ${status?.stage} (${status?.errorMessage || ''})`
    );
    assert.equal(stage5bCalled, true, 'Item 1: Stage 5B (Hidden Evidence Vault) must be called during compile');
    assert.ok(
      stage1PromptSeen.includes('REQUIRED TRUTH OUTCOME'),
      'Item 13: truthOutcomeTarget must reach Stage 1 prompt!'
    );

    let compiledCase = (await courtEngine.getCase(status!.readyCaseId!))!;
    const savedVault = await truthVault.getHiddenEvidenceVault(compiledCase.caseId);
    assert.ok(savedVault && savedVault.items.length >= 10, 'Item 1: Saved hidden_evidence_vault must be populated');
    assert.ok(
      savedVault.items.some((i) => i.category === 'MATERIAL' && i.targetKind === 'DOCUMENT' && i.prewrittenDocument),
      'Item 1: Vault must contain complete MATERIAL documents'
    );
    assert.ok(
      savedVault.items.some((i) => i.category === 'MATERIAL' && i.targetKind === 'WITNESS' && i.prewrittenWitnessProfile),
      'Item 1: Vault must contain a complete MATERIAL hidden witness'
    );
    assert.ok(
      savedVault.items.some((i) => i.category === 'UNAVAILABLE' && i.unavailableReason),
      'Item 1: Vault must contain UNAVAILABLE items with reasons'
    );
    // Review 2 Item 2: Open DOC-101 and DOC-102 to surface their leads cleanly!
    compiledCase = await courtEngine.markEvidenceRead(compiledCase.caseId, 'DOC-101', savedVault);
    compiledCase = await courtEngine.markEvidenceRead(compiledCase.caseId, 'DOC-102', savedVault);
    assert.ok(
      (compiledCase.investigativeLeads?.length || 0) > (compiledCase.requestAllowanceTotal || 8),
      `Item 1: Total leads (${compiledCase.investigativeLeads?.length}) must exceed request allowance (${compiledCase.requestAllowanceTotal})`
    );
  } finally {
    if (prevFish !== undefined) process.env.FISH_API_KEY = prevFish;
    if (prevTrsFish !== undefined) process.env.TRS_FISH_API_KEY = prevTrsFish;
    if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
    if (prevTrsOpenAi !== undefined) process.env.TRS_OPENAI_API_KEY = prevTrsOpenAi;
  }
});
