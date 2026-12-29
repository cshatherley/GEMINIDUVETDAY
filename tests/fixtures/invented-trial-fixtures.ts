/**
 * Portable Invented Trial Fixtures for Automated Regression & Adversarial Tests
 *
 * Self-contained in the repository (zero machine-local paths, zero player save files).
 * Covers:
 * - Paused trial fixture with 4 pre-trial interviews (INT-101..INT-104) & documentary exhibits (DOC-107, DOC-108)
 * - Three distinct invented cases for case-agnostic Closing Speech verification:
 *   1. Municipal Tender / Tablet Case (R v. Fairbrother)
 *   2. Harbour Manifest Fraud / Arson Threat Case (R v. Vance)
 *   3. Hospital Pharmacy Diversion Case (R v. Trevithick)
 */

import fs from 'node:fs/promises';
import { createCourtEngine } from '../../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../../server/domains/truth-vault/vault-repo.js';
import { buildQaOnlyTestCaseBundle } from '../../server/domains/umpire/qa-fixtures.js';
import type {
  CasePublic,
  EvidenceItemPublic,
  InterviewRecordPublic,
  TranscriptUtterance,
} from '../../src/shared/types.js';
import type {
  CanonicalTruthPrivate,
  OpposingCounselPrivateBrief,
  PersonaScopedKnowledge,
} from '../../server/domains/truth-vault/schema.js';

export interface PortableCaseBundle {
  casePublic: CasePublic;
  truth: CanonicalTruthPrivate;
  personas: PersonaScopedKnowledge[];
  opposingBrief: OpposingCounselPrivateBrief;
}

/**
 * Builds a portable, 100% invented paused-trial fixture at `TRIAL_PROSECUTION_CASE`
 * (player = DEFENCE, Defence opening delivered, Crown opening unpresented on transcript,
 * 0 sworn turns, 0 admitted exhibits, 9 initial disclosure docs DOC-101..DOC-109,
 * and 4 private pre-trial interviews INT-101..INT-104 with 90+/100+ turn histories).
 */
export function buildInventedPausedTrialFixture(testCaseId = 'm14_portable_trial_case'): PortableCaseBundle {
  const base = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_portable_seed',
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });

  const casePublic: CasePublic = structuredClone(base.casePublic);
  casePublic.caseId = testCaseId;
  casePublic.caseTitle = 'R v. Ashworth (Portable QA Fixture)';
  casePublic.currentStage = 'TRIAL_PROSECUTION_CASE';
  casePublic.openingDeliveredByPlayer = true;
  casePublic.openingDeliveredByOpponent = false;
  casePublic.activeWitnessId = null;
  casePublic.activeExaminationMode = null;
  casePublic.activeTurnOwner = 'OPPOSING_COUNSEL';

  const judge = casePublic.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
  if (judge) judge.fullName = 'Mr Justice Edmund Harrowgate';
  const opp = casePublic.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
  if (opp) opp.fullName = 'Rosalind Ashcombe KC';

  if (!casePublic.cast.some((m) => m.characterId === 'char_witness_3')) {
    casePublic.cast.splice(3, 0, {
      ...structuredClone(casePublic.cast[1]!),
      characterId: 'char_witness_3',
      fullName: 'Thomas Brindle',
      titleOrOccupation: 'Evening Courier Van Driver',
      courtRole: 'DEFENCE_WITNESS',
      calledBy: 'DEFENCE',
      canInterviewPreTrial: true,
      canCallAtTrial: true,
    });
  }

  const upsertDoc = (doc: EvidenceItemPublic) => {
    const idx = casePublic.dossier.findIndex((d) => d.evidenceId === doc.evidenceId);
    if (idx >= 0) casePublic.dossier[idx] = doc;
    else casePublic.dossier.push(doc);
  };

  // Ensure DOC-103 is char_witness_3's own signed statement
  const w3 = casePublic.cast.find((m) => m.characterId === 'char_witness_3');
  upsertDoc({
    evidenceId: 'DOC-103',
    title: `Signed Witness Statement of ${w3?.fullName || 'Courier Driver'}`,
    category: 'WITNESS_STATEMENTS',
    receivedStage: 'INITIAL_DISCLOSURE',
    sourceAttribution: 'New Albion Assize Constabulary Statement Form',
    documentDate: '16 November 2026',
    provenanceSummary: `Signed statement of ${w3?.fullName || 'Courier Driver'}.`,
    authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
    authenticatingCharacterIds: ['char_witness_3'],
    exhibitStatus: 'DISCLOSED_FILE',
    summary: 'Signed statement regarding evening van waiting times and corridor lighting.',
    pages: [
      {
        pageNumber: 1,
        heading: 'Signed Statement',
        body: `I collected Ms Ashworth outside Threadneedle Row at approximately 20:05. The upper corridor windows were still lit when we pulled away.`,
      },
    ],
  });

  // Ensure DOC-107 (itemised dining receipt with front & reverse note) and DOC-108 (lodge signing book) exist
  upsertDoc({
    evidenceId: 'DOC-107',
    title: 'Itemised Supper Receipt — Mitre Chop House (Front & Reverse)',
    category: 'LOGS_AND_RECORDS',
    receivedStage: 'INITIAL_DISCLOSURE',
    sourceAttribution: 'Produced by Mitre Chop House Accounts Clerk',
    documentDate: '14/11/2026',
    provenanceSummary: 'Original till duplicate for Table 6 on 14/11/2026.',
    authenticityRequirement: 'AGREED_DISCLOSURE',
    authenticatingCharacterIds: [],
    exhibitStatus: 'DISCLOSED_FILE',
    summary: 'Supper bill settled at 21:48 for £148.50 bearing blue-ink figure "142" on reverse.',
    pages: [
      {
        pageNumber: 1,
        heading: 'Table 6 Duplicate Bill (Front & Reverse)',
        body: 'MITRE CHOP HOUSE — Date: 14/11/2026\nBooking: H. CORBISHLEY · Table 6 · Covers: 2\nDover Sole & Claret — £132.00\nService 12.5% — £16.50\nTOTAL PAID: £148.50\nREVERSE (blue ink endorsement):\n142\nNo currency sign written beside numeral.',
      },
    ],
  });

  upsertDoc({
    evidenceId: 'DOC-108',
    title: "Photograph of Night Porter's Lodge Signing Book, Page for 14 November 2026",
    category: 'VISUAL_EXHIBITS',
    receivedStage: 'INITIAL_DISCLOSURE',
    sourceAttribution: 'Photographed by Inspector Hollis on 15 November 2026',
    documentDate: '15 November 2026',
    provenanceSummary: 'Side-door signing ledger from Wrenbury Conservation Wing.',
    authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
    authenticatingCharacterIds: ['char_witness_1'],
    exhibitStatus: 'DISCLOSED_FILE',
    summary: 'Shows initials M.V. signed out at 22:31 beside unverified lodge clock notice.',
    pages: [
      {
        pageNumber: 1,
        heading: 'Lodge Signing Book Page — 14 November 2026',
        body: 'WRENBURY LODGE SIGNING BOOK — 14 NOV 2026\nCover notice: Entries recorded by reference to the lodge clock above counter.\nRow 1: D. Patel  | IN 17:50 | OUT 20:05\nRow 2: S. Mercer | IN 18:30 | OUT 19:10\nRow 3: M.V.      | IN —     | OUT 22:31\nRow 4: Night Patrol | IN 23:00 | OUT 23:14',
      },
    ],
  });

  upsertDoc({
    evidenceId: 'DOC-109',
    title: 'Voicemail Left on Personal Mobile, 15 November 2026',
    category: 'AUDIO_EXHIBITS',
    receivedStage: 'INITIAL_DISCLOSURE',
    sourceAttribution: 'Forensic Mobile Extraction',
    documentDate: '15 November 2026',
    provenanceSummary: 'Voicemail audio transcript recorded at 08:15.',
    authenticityRequirement: 'AGREED_DISCLOSURE',
    authenticatingCharacterIds: [],
    exhibitStatus: 'DISCLOSED_FILE',
    summary: '08:15 voicemail referencing senior fellowship salary figure 142.',
    pages: [
      {
        pageNumber: 1,
        heading: 'Voicemail Transcript (08:15)',
        body: 'Recorded 15 November 2026 at 08:15: "Elena, the trustees approved 142 once your notice period ends."',
      },
    ],
  });

  // Seed 12 prepared INTERVIEW questions in notebook
  casePublic.notebook.witnessQuestions = Array.from({ length: 12 }, (_, idx) => ({
    questionId: `wq_seed_int_${idx + 1}`,
    characterId: idx % 2 === 0 ? 'char_witness_1' : 'char_witness_3',
    questionText: `Prepared pre-trial question #${idx + 1}?`,
    asked: idx < 6,
    questionScope: 'INTERVIEW',
    createdAt: '2026-12-27T17:30:00.000Z',
  }));

  // Add 4 pre-trial interviews INT-101..INT-104 (with 96 turns on char_witness_3 and 104 turns on char_witness_1)
  const interviewTargets = [
    { intId: 'INT-101', charId: 'char_accused', name: 'Elena Ashworth', turnPairs: 6 },
    { intId: 'INT-102', charId: 'char_witness_3', name: 'Thomas Brindle', turnPairs: 48 },
    { intId: 'INT-103', charId: 'char_witness_2', name: 'Dr. Priya Nair', turnPairs: 6 },
    { intId: 'INT-104', charId: 'char_witness_1', name: 'Marcus Vance', turnPairs: 52 },
  ];

  casePublic.interviews = [];
  for (const t of interviewTargets) {
    const member = casePublic.cast.find((m) => m.characterId === t.charId);
    const displayName = member?.fullName || t.name;
    const utterances: TranscriptUtterance[] = [];
    for (let p = 0; p < t.turnPairs; p++) {
      const qSeq = p * 2 + 1;
      const aSeq = p * 2 + 2;
      utterances.push(
        {
          utteranceId: `utt_${t.intId}_q${p + 1}`,
          sequenceNumber: qSeq,
          timestamp: '2026-12-27T18:01:00.000Z',
          stage: 'PREPARATION',
          speakerId: 'player_counsel',
          speakerName: 'Defence Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: `Pre-trial inquiry #${p + 1} for ${displayName} regarding 14 November?`,
          referencedEvidenceIds: p === 0 && t.charId === 'char_witness_3' ? ['DOC-103'] : [],
          struckFromRecord: false,
          isAdvocacyOnly: false,
        },
        {
          utteranceId: `utt_${t.intId}_a${p + 1}`,
          sequenceNumber: aSeq,
          timestamp: '2026-12-27T18:01:12.000Z',
          stage: 'PREPARATION',
          speakerId: t.charId,
          speakerName: displayName,
          speakerRole: member?.courtRole || 'PROSECUTION_WITNESS',
          text: `Recorded pre-trial answer #${p + 1} from ${displayName} (${t.intId}).`,
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: false,
        }
      );
    }

    const session: InterviewRecordPublic = {
      interviewId: t.intId,
      characterId: t.charId,
      characterName: displayName,
      startedAt: '2026-12-27T18:00:00.000Z',
      utterances,
    };
    casePublic.interviews.push(session);

    upsertDoc({
      evidenceId: t.intId,
      title: `Pre-Trial Interview Record: ${displayName}`,
      category: 'INTERVIEW_TRANSCRIPTS',
      receivedStage: 'PRE_TRIAL_INTERVIEW',
      sourceAttribution: 'Recorded by Defence Chambers Clerk',
      documentDate: '27 December 2026',
      provenanceSummary: `Verbatim pre-trial interview with ${displayName}.`,
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [t.charId],
      exhibitStatus: 'DISCLOSED_FILE',
      summary: `Private Defence interview transcript with ${displayName}.`,
      pages: [
        {
          pageNumber: 1,
          heading: `Interview ${t.intId}`,
          body: `Q: Pre-trial inquiry #1 for ${displayName}?\nA: Recorded pre-trial answer #1 from ${displayName} (${t.intId}).`,
        },
      ],
    });
  }

  // Only Defence opening is in courtTranscript so far (Crown opening unpresented at start of Crown Case)
  casePublic.courtTranscript = [
    {
      utteranceId: 'ct_seed_def_open',
      sequenceNumber: 1,
      timestamp: '2026-12-27T22:39:00.000Z',
      stage: 'TRIAL_OPENING',
      speakerId: 'player_counsel',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'My Lord, another officer had custody of the pass and remained until 22:31.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: true,
    },
  ];

  const truth: CanonicalTruthPrivate = { ...structuredClone(base.truth), caseId: testCaseId };
  const opposingBrief: OpposingCounselPrivateBrief = {
    ...structuredClone(base.opposingBrief),
    caseId: testCaseId,
    fullName: opp?.fullName || 'Rosalind Ashcombe KC',
  };
  const personas: PersonaScopedKnowledge[] = structuredClone(base.personas).map((p) => ({
    ...p,
    caseId: testCaseId,
  }));
  if (!personas.some((p) => p.characterId === 'char_witness_3')) {
    const baseWitnessPersona = structuredClone(personas[1]!);
    personas.push({
      ...baseWitnessPersona,
      caseId: testCaseId,
      characterId: 'char_witness_3',
      fullName: 'Thomas Brindle',
      courtRole: 'DEFENCE_WITNESS',
      dynamicState: {
        ...baseWitnessPersona.dynamicState,
        confrontedWithEvidenceIds: Array.from(
          new Set([...(baseWitnessPersona.dynamicState.confrontedWithEvidenceIds || []), 'DOC-103'])
        ),
      },
    });
  }

  return { casePublic, truth, personas, opposingBrief };
}

export async function seedPortableFixtureToDir(
  targetDir: string,
  testCaseId: string
): Promise<PortableCaseBundle> {
  await fs.rm(targetDir, { recursive: true, force: true });
  await fs.mkdir(targetDir, { recursive: true });
  const engine = createCourtEngine(targetDir);
  const vault = createTruthVaultRepositories(targetDir);

  const bundle = buildInventedPausedTrialFixture(testCaseId);
  const { truthHash: _th, sealedAt: _sa, ...truthRest } = bundle.truth;
  const sealedTruth = await vault.sealCanonicalTruth(truthRest);
  bundle.truth = sealedTruth;
  bundle.casePublic.truthHashCommitment = sealedTruth.truthHash;

  await engine.casesRepo.put(testCaseId, bundle.casePublic);
  await vault.saveOpposingBrief(bundle.opposingBrief);
  for (const pk of bundle.personas) {
    await vault.savePersonaKnowledge(pk);
  }
  return bundle;
}

/**
 * Invented Case 1: Municipal Tender / Tablet Case (for STT vocabulary & Closing checks without saved player data)
 */
export function buildInventedMunicipalTenderCase(caseId = 'qa_fixture_only_municipal_tender'): CasePublic {
  const b = buildQaOnlyTestCaseBundle({
    caseId,
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });
  const c = structuredClone(b.casePublic);
  c.caseTitle = 'R v. Marchbank (Synthetic Fixture)';
  c.indictmentCharge =
    'Corrupt Disclosure of Sealed Tender Information while holding Municipal Office, contrary to section 7(1) of the Public Works Integrity Act 2019';
  c.currentStage = 'TRIAL_CLOSING';
  const baseAccused = c.cast[0]!;
  const baseWitness = c.cast[1]!;
  const baseExpert = c.cast[2]!;
  const baseOpp = c.cast[3]!;
  const baseJudge = c.cast[4]!;
  c.cast = [
    {
      ...baseAccused,
      characterId: 'char_accused',
      fullName: 'Helena Marchbank',
      titleOrOccupation: 'Director of Procurement',
      courtRole: 'CLIENT_ACCUSED',
      calledBy: 'DEFENCE',
    },
    {
      ...baseWitness,
      characterId: 'char_witness_1',
      fullName: 'Adrian Colebrook',
      titleOrOccupation: 'Deputy Procurement Officer',
      courtRole: 'PROSECUTION_WITNESS',
      calledBy: 'PROSECUTION',
    },
    {
      ...baseExpert,
      characterId: 'char_witness_2',
      fullName: 'Dr Priya Raman',
      titleOrOccupation: 'Systems Assurance Lead',
      courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
      calledBy: 'PROSECUTION',
    },
    {
      ...baseWitness,
      characterId: 'char_witness_3',
      fullName: 'Owen Pardew',
      titleOrOccupation: 'Civic Chauffeur',
      courtRole: 'DEFENCE_WITNESS',
      calledBy: 'DEFENCE',
    },
    {
      ...baseOpp,
      characterId: 'char_opponent',
      fullName: 'Rosalind Ashcombe KC',
      titleOrOccupation: 'Senior Treasury Counsel',
      courtRole: 'OPPOSING_COUNSEL',
      calledBy: 'NONE',
    },
    {
      ...baseJudge,
      characterId: 'char_judge',
      fullName: 'Mr Justice Edmund Harrowgate',
      titleOrOccupation: 'Justice of Assize',
      courtRole: 'PRESIDING_JUDGE',
      calledBy: 'COURT',
    },
  ];

  c.dossier = [
    {
      evidenceId: 'DOC-104',
      title: 'Digital Device Examination Report: Tablet EWD-TAB-017',
      category: 'FORENSIC_AND_TECHNICAL',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Dr Priya Raman',
      documentDate: '18 October 2026',
      provenanceSummary: 'Forensic inspection of tablet EWD-TAB-017.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: ['char_witness_2'],
      exhibitStatus: 'ADMITTED',
      summary: 'Passcode-only unlock; Corvane Marine receipt header +0100 matches 22:40 UTC portal entry.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Forensic Summary',
          body: 'Tablet EWD-TAB-017 unlocked by 6-digit passcode. Hallam Hydraulic sealed tender total £142.6m previewed at 21:14 UTC (22:14 BST). Corvane Marine Ltd revised bid logged 22:40 UTC.',
        },
      ],
    },
    {
      evidenceId: 'DOC-105',
      title: 'Municipal Tender Portal Audit Export, 14 October 2026',
      category: 'LOGS_AND_RECORDS',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Municipal Tender Portal',
      documentDate: '15 October 2026',
      provenanceSummary: 'Automated portal log export.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: ['char_witness_2'],
      exhibitStatus: 'ADMITTED',
      summary: 'Shows H.MARCHBANK preview of Hallam Hydraulic £142.6 million tender at 21:14:58.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Audit Log',
          body: '21:14:58 COMPLIANCE_PREVIEW HH-3 Hallam Hydraulic £142.6m on device EWD-TAB-017. 23:00:00 scheduled 00:00 nightly snapshot.',
        },
      ],
    },
    {
      evidenceId: 'DOC-106',
      title: 'Old Guildhall Itemised Telephone Charges, 14 October 2026',
      category: 'LOGS_AND_RECORDS',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Old Guildhall Switchboard',
      documentDate: '16 October 2026',
      provenanceSummary: 'Switchboard call log.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      exhibitStatus: 'ADMITTED',
      summary: 'Outbound call from lodge extension 211 at 22:27 to Rupert Selwyn (Corvane Marine).',
      pages: [
        {
          pageNumber: 1,
          heading: 'Extension 211 Call Log',
          body: '22:27:09 Outbound call from extension 211 (Porter Lodge) to 07700 900 318 (Corvane Marine Ltd — Rupert Selwyn), duration 1m 36s.',
        },
      ],
    },
    {
      evidenceId: 'DOC-107',
      title: 'Lantern Club Private Dining Receipt, 14 October 2026',
      category: 'LOGS_AND_RECORDS',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Lantern Club',
      documentDate: '14 October 2026',
      provenanceSummary: 'Dining receipt with handwritten note.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      exhibitStatus: 'DISCLOSED_FILE', // UNADMITTED!
      summary: 'Lantern Club bill for £186.00 with handwritten margin note "142".',
      pages: [
        {
          pageNumber: 1,
          heading: 'Lantern Club Bill',
          body: 'Lantern Club booking in name R. Selwyn. Total £186.00. Handwritten note bearing "142" on reverse.',
        },
      ],
    },
    {
      evidenceId: 'DOC-109',
      title: 'Voicemail Left on Personal Mobile, 15 October 2026',
      category: 'AUDIO_EXHIBITS',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Mobile extraction',
      documentDate: '15 October 2026',
      provenanceSummary: 'Voicemail transcript at 08:12.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      exhibitStatus: 'DISCLOSED_FILE', // UNADMITTED!
      summary: '08:12 voicemail mentioning £142,000 salary and handing in pass.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Voicemail 08:12',
          body: 'Voicemail recorded 15 October at 08:12: "Helena, the board agreed 142,000 once you have handed in your pass."',
        },
      ],
    },
  ];

  c.courtTranscript = [
    {
      utteranceId: 'ct_mt_1',
      sequenceNumber: 1,
      timestamp: '2026-12-28T21:10:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'player_counsel',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'Mr Colebrook, you knew the passcode to Mrs Marchbank’s tablet, unlocked tablet EWD-TAB-017 yourself after she left, viewed Hallam Hydraulic’s £142.6m figure without her authority, and rang Rupert Selwyn from extension 211 at 22:27, did you not?',
      referencedEvidenceIds: ['DOC-105', 'DOC-106'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    {
      utteranceId: 'ct_mt_2',
      sequenceNumber: 2,
      timestamp: '2026-12-28T21:10:15.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Adrian Colebrook',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'I knew the passcode, yes. I unlocked the tablet after she had gone, opened the compliance preview, and saw £142.6m without her authority. At 22:27 I rang Rupert Selwyn from extension 211.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
  ];

  return c;
}

/**
 * Invented Case 2: R v. Vance (Harbour Manifest Fraud & Arson — unadmitted threatening letter + "I called the fire brigade")
 */
export function buildInventedHarbourArsonCase(caseId = 'qa_fixture_only_harbour_arson'): CasePublic {
  const b = buildQaOnlyTestCaseBundle({
    caseId,
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });
  const c = structuredClone(b.casePublic);
  c.caseTitle = 'R v. Clara Fenwick';
  c.indictmentCharge =
    'Falsification of Bonded Cargo Manifests at Blackwater Wharf, contrary to section 11 of the Maritime Customs Act 2021';
  c.incidentDate = '4 September 2026';
  c.currentStage = 'TRIAL_CLOSING';

  c.cast[0]!.fullName = 'Clara Fenwick';
  c.cast[1]!.fullName = 'Gareth Finch';
  c.cast[3]!.fullName = 'Julian Thorne KC';
  c.cast[4]!.fullName = 'Mrs Justice Eleanor Halstead';

  c.dossier = [
    {
      evidenceId: 'DOC-201',
      title: 'Bonded Shed 4 Gatehouse Register, 4 September 2026',
      category: 'LOGS_AND_RECORDS',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Blackwater Port Authority',
      documentDate: '4 September 2026',
      provenanceSummary: 'Gatehouse entry log.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      exhibitStatus: 'ADMITTED',
      summary: 'Shows Shed 4 unlocked at 20:15 and smoke alarm triggered at 20:40.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Gatehouse Log',
          body: '4 September 2026: 20:15 Shed 4 seal opened under clerk badge CF-09. 20:40 Smoke detector activated in Shed 4.',
        },
      ],
    },
    {
      evidenceId: 'DOC-207',
      title: 'Unsigned Letter Recovered from Coat Locker',
      category: 'CORRESPONDENCE',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Harbour Constabulary Property Bag 12',
      documentDate: '1 September 2026',
      provenanceSummary: 'Unauthenticated letter found in locker room.',
      authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
      authenticatingCharacterIds: ['char_accused'],
      exhibitStatus: 'DISCLOSED_FILE', // UNADMITTED!
      summary: 'Demands £25,000 from Marcus Hoyle and threatens to burn the harbour manifest before dawn.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Locker Letter',
          body: 'Tell Marcus Hoyle that unless £25,000 is wired by midnight on 3 September, we will burn the harbour manifest before dawn and sink his customs brokerage.',
        },
      ],
    },
  ];

  c.courtTranscript = [
    {
      utteranceId: 'ct_ha_1',
      sequenceNumber: 1,
      timestamp: '2026-12-28T21:20:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_opponent',
      speakerName: 'Julian Thorne KC',
      speakerRole: 'OPPOSING_COUNSEL',
      text: 'Mr Finch, what did you do when you saw smoke coming under the Shed 4 shutter at twenty-past eight?',
      referencedEvidenceIds: ['DOC-201'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    {
      utteranceId: 'ct_ha_2',
      sequenceNumber: 2,
      timestamp: '2026-12-28T21:20:12.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Gareth Finch',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'I called the fire brigade immediately from the wall handset and waited by the bollard until the tender arrived.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
  ];

  return c;
}

/**
 * Invented Case 3: R v. Trevithick (Hospital Pharmacy Diversion — unadmitted courier message log with date, time, nurse name & sum)
 */
export function buildInventedPharmacyDiversionCase(caseId = 'qa_fixture_only_pharmacy'): CasePublic {
  const b = buildQaOnlyTestCaseBundle({
    caseId,
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });
  const c = structuredClone(b.casePublic);
  c.caseTitle = 'R v. Dr Miles Trevithick';
  c.indictmentCharge =
    'Unlawful Removal of Controlled Analgesics from St. Catherine Infirmary, contrary to section 4 of the Hospital Medicines Custody Act 2020';
  c.incidentDate = '17 November 2026';
  c.currentStage = 'TRIAL_CLOSING';

  c.cast[0]!.fullName = 'Dr Miles Trevithick';
  c.cast[1]!.fullName = 'Sister Hannah Blythe';
  c.cast[3]!.fullName = 'Harriet Vane KC';
  c.cast[4]!.fullName = 'Mr Justice Patrick Ormond';

  c.dossier = [
    {
      evidenceId: 'DOC-301',
      title: 'Dispensary Cabinet Electronic Audit Log, 17 November 2026',
      category: 'LOGS_AND_RECORDS',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'St. Catherine Infirmary Pharmacy',
      documentDate: '17 November 2026',
      provenanceSummary: 'Automated dispensary log.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      exhibitStatus: 'ADMITTED',
      summary: 'Cabinet B opened at 18:10 on 17 November 2026; stock discrepancy of 14 vials noted.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Dispensary Log',
          body: '17 November 2026 at 18:10: Cabinet B unlocked under smartcard MT-44. Stock check at 21:00 recorded 14 vials unaccounted for.',
        },
      ],
    },
    {
      evidenceId: 'DOC-306',
      title: 'Unverified Courier Message Screenshot, 19 November 2026',
      category: 'CORRESPONDENCE',
      receivedStage: 'INITIAL_DISCLOSURE',
      sourceAttribution: 'Anonymous tip printout',
      documentDate: '19 November 2026',
      provenanceSummary: 'Unauthenticated printout.',
      authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
      authenticatingCharacterIds: [],
      exhibitStatus: 'EXCLUDED', // REFUSED / UNADMITTED!
      summary: 'Message sent 19 November at 03:42 naming Nurse Gable and £8,400 cash drop at Kingsway Depot.',
      pages: [
        {
          pageNumber: 1,
          heading: 'Screenshot 19 November',
          body: '19 November 2026 03:42 — "Nurse Gable left the crate at Kingsway Depot and collected £8,400 in cash."',
        },
      ],
    },
  ];

  c.courtTranscript = [
    {
      utteranceId: 'ct_ph_1',
      sequenceNumber: 1,
      timestamp: '2026-12-28T21:30:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'player_counsel',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'Sister Blythe, Dr Trevithick left his smartcard in the shared ward tray during emergency triage at 17:50, did he not?',
      referencedEvidenceIds: ['DOC-301'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    {
      utteranceId: 'ct_ph_2',
      sequenceNumber: 2,
      timestamp: '2026-12-28T21:30:14.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Sister Hannah Blythe',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'Yes, several staff saw the smartcard sitting in the ward tray while he attended Bay 2.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
  ];

  return c;
}
