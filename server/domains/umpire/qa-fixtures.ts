/**
 * THE RECORD STANDS — QA-Only Synthetic Case Fixture Builder
 *
 * SECURITY & PRODUCT INVARIANT (Section 3.0 & Section 16 M1):
 * This fixture exists EXCLUSIVELY for fast automated security-isolation,
 * paired-record/different-truth canary tests, and deterministic state-machine QA.
 * Every fixture ID is prefixed `qa_fixture_only_` and is HARD-BLOCKED from ever
 * being served by `New Game` or production gameplay!
 */

import type { AdvocateRole } from '../../../src/shared/rules.js';
import type { CasePublic } from '../../../src/shared/types.js';
import type {
  CanonicalTruthPrivate,
  OpposingCounselPrivateBrief,
  PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import { computeCanonicalTruthHash } from '../truth-vault/schema.js';

export function buildQaOnlyTestCaseBundle(options?: {
  caseId?: string;
  playerRole?: AdvocateRole;
  actualGuilt?: CanonicalTruthPrivate['actualAccusedDidCommitChargedAct'];
  secretCanaryToken?: string;
  isGuidedTutorial?: boolean;
}): {
  isQaFixtureOnly: true;
  truth: CanonicalTruthPrivate;
  casePublic: CasePublic;
  personas: PersonaScopedKnowledge[];
  opposingBrief: OpposingCounselPrivateBrief;
} {
  const caseId = options?.caseId || 'qa_fixture_only_ashworth_01';
  if (!caseId.startsWith('qa_fixture_only_')) {
    throw new Error('QA fixtures MUST start with qa_fixture_only_ prefix to prevent production reuse.');
  }

  const playerRole: AdvocateRole = options?.playerRole || 'DEFENCE';
  const opposingRole: AdvocateRole = playerRole === 'DEFENCE' ? 'PROSECUTION' : 'DEFENCE';
  const canary = options?.secretCanaryToken || 'CANARY_VELVET_LANTERN_9941';
  const actualGuilt = options?.actualGuilt || 'ACTUALLY_INNOCENT';

  const truthWithoutHash: Omit<CanonicalTruthPrivate, 'truthHash' | 'sealedAt'> = {
    caseId,
    schemaVersion: 1,
    archetypeId: 'RARE_MANUSCRIPT_PROVENANCE:INNOCENT_FRAMED_BY_SUBTLE_SHIFT',
    secretCanaryToken: canary,
    actualAccusedDidCommitChargedAct: actualGuilt,
    actualCulpritCharacterId:
      actualGuilt === 'ACTUALLY_COMMITTED_ACT' ? 'char_accused' : 'char_witness_1',
    objectiveSummaryOfWhatReallyHappened:
      actualGuilt === 'ACTUALLY_COMMITTED_ACT'
        ? `At 21:42 on 14 November, Elena Ashworth used her senior conservator pass to swap the Wrenbury Psalter leaf before courier lockup (${canary}).`
        : `Elena Ashworth never touched the Wrenbury Psalter leaf; Head Porter Marcus Vance substituted the folio at 22:18 during an unlogged courier handover while Elena was hiding an embarrassed job-interview call in the courtyard (${canary}).`,
    hiddenMotiveExplanation: `Confidential private ledger motive marker ${canary}: debt settlement prior to winter audit.`,
    canonicalTimeline: [
      {
        eventId: 'te_1',
        inWorldTimestamp: '14 Nov 20:55',
        location: 'Wrenbury Vault Corridor',
        actorIds: ['char_accused'],
        objectiveDescription: 'Elena Ashworth badges into Strongroom Antechamber to return UV lamp.',
        observableTracesLeft: ['DOC-102 badge entry'],
        isDisputedAtTrial: false,
      },
      {
        eventId: 'te_2',
        inWorldTimestamp: '14 Nov 21:10',
        location: 'Courtyard Alcove',
        actorIds: ['char_accused'],
        objectiveDescription: 'Elena takes an unrecorded rival-auction-house phone call outside CCTV sweep.',
        observableTracesLeft: ['DOC-107 call duration'],
        isDisputedAtTrial: true,
      },
      {
        eventId: 'te_3',
        inWorldTimestamp: '14 Nov 21:35',
        location: 'Strongroom B',
        actorIds: ['char_witness_1'],
        objectiveDescription: 'Vault dehumidifier triggers door-ajar chime logged under the last unclosed badge session.',
        observableTracesLeft: ['DOC-102 door alarm', 'DOC-105 maintenance bulletin'],
        isDisputedAtTrial: true,
      },
      {
        eventId: 'te_4',
        inWorldTimestamp: '14 Nov 22:18',
        location: 'Loading Bay Vestibule',
        actorIds: ['char_witness_1'],
        objectiveDescription: 'Transit crate resealed with spare crimping pliers from Porter desk.',
        observableTracesLeft: ['DOC-104 seal macro photo', 'DOC-106 tool sign-out'],
        isDisputedAtTrial: true,
      },
      {
        eventId: 'te_5',
        inWorldTimestamp: '15 Nov 08:30',
        location: 'Valuation Salon',
        actorIds: ['char_witness_2'],
        objectiveDescription: 'Dr. Priya Nair discovers modern rag-paper substitute inside Folio Case 9.',
        observableTracesLeft: ['DOC-101 incident report', 'DOC-103 pigment assay'],
        isDisputedAtTrial: false,
      },
    ],
    canonicalFacts: [
      {
        factId: 'f_1',
        statement: 'Strongroom B badge reader suffered a 14-minute clock drift documented by maintenance.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
        supportingEvidenceIds: ['DOC-102', 'DOC-105'],
      },
      {
        factId: 'f_2',
        statement: 'Lead seal crimp on Crate 9 shows jaw-notch striations matching Porter Station pliers #P-3.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
        supportingEvidenceIds: ['DOC-104', 'DOC-106'],
      },
      {
        factId: 'f_3',
        statement: 'Elena deposited £4,000 cash on 16 Nov from selling her late father’s Leica camera, not stolen art.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
        supportingEvidenceIds: ['DOC-108'],
        misleadingApparentInference: 'Looks superficially like illicit payoff two days after the substitution.',
      },
      {
        factId: 'f_4',
        statement: 'Substitute leaf used titanium-white pigment unavailable before 1921.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
        supportingEvidenceIds: ['DOC-103'],
      },
      {
        factId: 'f_5',
        statement: 'Marcus Vance altered his second statement on 24 Nov regarding when Crate 9 entered the cage.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
        supportingEvidenceIds: ['DOC-101', 'DOC-106'],
      },
    ],
    evidenceTruthLinks: [
      {
        evidenceId: 'DOC-101',
        trueRole: 'CORROBORATING_CONTEXT',
        linkedFactIds: ['f_5'],
        hiddenExplanation: 'Establishes timeline of discovery and Vance’s initial 22:00 lockup claim.',
      },
      {
        evidenceId: 'DOC-102',
        trueRole: 'KEY_INCULPATORY_PROOF',
        linkedFactIds: ['f_1'],
        hiddenExplanation: 'Places Ashworth’s badge as the final digital swipe before lockup unless adjusted for clock drift.',
      },
      {
        evidenceId: 'DOC-103',
        trueRole: 'CORROBORATING_CONTEXT',
        linkedFactIds: ['f_4'],
        hiddenExplanation: 'Proves intentional modern forgery substitution occurred prior to 15 Nov opening.',
      },
      {
        evidenceId: 'DOC-104',
        trueRole: 'AMBIGUOUS_DUAL_USE',
        linkedFactIds: ['f_2'],
        hiddenExplanation: 'Visual macro plate showing distinct twin-notch crimp on transit lead seal.',
      },
      {
        evidenceId: 'DOC-105',
        trueRole: 'KEY_EXCULPATORY_ANCHOR',
        linkedFactIds: ['f_1'],
        hiddenExplanation: 'Proves Strongroom B terminal clock ran +14 minutes fast on 14 Nov, shifting the swipe before Ashworth’s courtyard call.',
      },
      {
        evidenceId: 'DOC-106',
        trueRole: 'KEY_EXCULPATORY_ANCHOR',
        linkedFactIds: ['f_2', 'f_5'],
        hiddenExplanation: 'Shows Porter Station Pliers #P-3 remained in Marcus Vance’s custody until 22:30.',
      },
      {
        evidenceId: 'DOC-107',
        trueRole: 'AMBIGUOUS_DUAL_USE',
        linkedFactIds: ['f_1'],
        hiddenExplanation: 'Phone metadata corroborating Ashworth was on a continuous call from 21:08 to 21:29.',
      },
      {
        evidenceId: 'DOC-108',
        trueRole: 'PLAUSIBLE_RED_HERRING',
        linkedFactIds: ['f_3'],
        hiddenExplanation: '£4,000 cash bank deposit two days later—looks suspicious, actually an innocent vintage camera sale.',
      },
    ],
    intendedProsecutionTheory:
      'Ashworth had specialist conservation skill, made the final recorded badge swipe into Strongroom B, gave an evasive initial account of her whereabouts, and deposited £4,000 cash 48 hours later.',
    intendedDefenceTheory:
      'Once DOC-105’s +14m clock drift is applied to DOC-102, Ashworth exited before the substitution window, and DOC-104 + DOC-106 tie the resealed crate to Porter Station pliers #P-3.',
    whyReasonableDoubtOrConvictionCanGoEitherWay:
      'If Defence fails to admit DOC-105/DOC-106 or impeach Vance, DOC-102 + DOC-103 + DOC-108 present a compelling circumstantial Crown case.',
  };

  const truthHash = computeCanonicalTruthHash(truthWithoutHash);
  const truth: CanonicalTruthPrivate = {
    ...truthWithoutHash,
    truthHash,
    sealedAt: new Date().toISOString(),
  };

  const casePublic: CasePublic = {
    caseId,
    caseNumberForPlayer: options?.isGuidedTutorial ? 1 : 2,
    isGuidedTutorial: Boolean(options?.isGuidedTutorial),
    isReplayMode: false,
    fictionalDisclaimer:
      'Fictional case before the High Court of Assize of New Albion. All persons, entities, and statutes are fictional.',
    jurisdictionName: 'Commonwealth of New Albion',
    courtDivision: 'High Court of Assize — Old St. Jude’s Sessions House',
    caseTitle: 'R v. Elena Ashworth',
    indictmentCharge:
      'Dishonest Substitution of Protected Heritage Property contrary to s.14 Heritage Chattels Act (New Albion)',
    statutoryElementsToProve: [
      '1. That the Wrenbury Psalter Folio 9 was dishonestly removed and replaced with a modern substitute prior to 08:30 on 15 November.',
      '2. That the Accused, Elena Ashworth, intentionally carried out or participated in that substitution.',
    ],
    incidentDate: '14–15 November 2026',
    locationSummary: 'Wrenbury & Sons Antiquarian Strongroom B, Threadneedle Row',
    playerRole,
    opposingRole,
    burdenOfProofSummary:
      'The Crown must make the Presiding Judge Sure Upon the Admitted Record of every statutory element.',
    roleObjectives:
      playerRole === 'DEFENCE'
        ? [
            'Interview your client Elena Ashworth under confidential privilege to uncover why she hesitated about 21:10.',
            'Audit Strongroom B timing records against facility maintenance bulletins.',
            'Cross-examine Head Porter Marcus Vance on crate sealing custody and admit exculpatory exhibits.',
          ]
        : [
            'Establish exclusive conservation access and tender Strongroom B swipe logs and pigment assay.',
            'Anticipate and test any clock-drift or custody challenge raised by the Defence.',
            'Prove every element of the indictment on the admitted record.',
          ],
    clientBriefing:
      playerRole === 'DEFENCE'
        ? 'You represent Senior Paper Conservator Elena Ashworth. She insists she never touched Folio 9, but admits she was evasive with police about a private telephone call that night.'
        : 'You prosecute on behalf of the Crown Directorate. Disclosed swipe logs place Senior Conservator Elena Ashworth as the last badge holder inside Strongroom B before the forged leaf was discovered.',
    difficultyLabel: options?.isGuidedTutorial ? 'APPRENTICESHIP' : 'ASSIZE_STANDARD',
    truthHashCommitment: truthHash,
    currentStage: 'PREPARATION',
    activeWitnessId: null,
    activeExaminationMode: null,
    activeTurnOwner: 'PLAYER',
    pendingObjection: null,
    openingDeliveredByPlayer: false,
    openingDeliveredByOpponent: false,
    closingDeliveredByPlayer: false,
    closingDeliveredByOpponent: false,
    cast: [
      {
        characterId: 'char_accused',
        fullName: 'Elena Ashworth',
        titleOrOccupation: 'Senior Paper Conservator',
        ageRange: '34–38',
        courtRole: 'CLIENT_ACCUSED',
        calledBy: 'DEFENCE',
        publicBio: 'Eight years at Wrenbury & Sons; specialist in medieval vellum.',
        demeanorSummary: 'Precise, proud, visibly anxious about her professional reputation.',
        canInterviewPreTrial: playerRole === 'DEFENCE',
        preTrialAccessReason:
          playerRole === 'DEFENCE'
            ? 'Confidential client privilege under Assize Code § 6.'
            : 'Crown Counsel cannot interview the Accused privately pre-trial (Assize Code § 6).',
        canCallAtTrial: true,
        avatarConfig: {
          avatarId: 'ava5',
          displayName: 'Elena Ashworth',
          lookDescription: 'Tailored blazer, composed posture',
          posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava5.webp',
          fallbackPortraitUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava5.webp',
          voiceId: 'marin',
          framingStyle: 'WITNESS_BOX',
        },
      },
      {
        characterId: 'char_witness_1',
        fullName: 'Marcus Vance',
        titleOrOccupation: 'Head Night Porter & Vault Custodian',
        ageRange: '46–52',
        courtRole: 'PROSECUTION_WITNESS',
        calledBy: 'PROSECUTION',
        publicBio: 'Responsible for transit crating and evening lockup at Wrenbury House.',
        demeanorSummary: 'Brisk, procedural, touchy when his lockup routine is questioned.',
        canInterviewPreTrial: true,
        preTrialAccessReason: 'Disclosed civilian witness willing to answer pre-trial inquiries.',
        canCallAtTrial: true,
        avatarConfig: {
          avatarId: 'ava8',
          displayName: 'Marcus Vance',
          lookDescription: 'Dark suit, formal bearing',
          posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava8.webp',
          fallbackPortraitUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava8.webp',
          voiceId: 'stone',
          framingStyle: 'WITNESS_BOX',
        },
      },
      {
        characterId: 'char_witness_2',
        fullName: 'Dr. Priya Nair',
        titleOrOccupation: 'Independent Forensic Pigment Analyst',
        ageRange: '39–44',
        courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
        calledBy: 'PROSECUTION',
        publicBio: 'Fellow of the New Albion Institute of Conservation.',
        demeanorSummary: 'Measured, clinical, refuses to speculate beyond laboratory data.',
        canInterviewPreTrial: true,
        preTrialAccessReason: 'Instructed expert accessible to both sides under disclosure rules.',
        canCallAtTrial: true,
        avatarConfig: {
          avatarId: 'ava18',
          displayName: 'Dr. Priya Nair',
          lookDescription: 'Maroon kurta, warm study',
          posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava18.webp',
          fallbackPortraitUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava18.webp',
          voiceId: 'coral',
          framingStyle: 'WITNESS_BOX',
        },
      },
      {
        characterId: 'char_opponent',
        fullName: ' Julian Caldwell KC',
        titleOrOccupation: `${opposingRole === 'PROSECUTION' ? 'Senior Crown Advocate' : 'Leading Defence Counsel'}`,
        ageRange: '48–54',
        courtRole: 'OPPOSING_COUNSEL',
        calledBy: 'NONE',
        publicBio: 'Experienced Assize silk known for dry, surgical objections.',
        demeanorSummary: 'Polite, incisive, unforgiving on evidentiary foundation.',
        canInterviewPreTrial: false,
        preTrialAccessReason: 'Opposing Counsel is an adversary, not an interviewable witness.',
        canCallAtTrial: false,
        avatarConfig: {
          avatarId: 'ava4',
          displayName: 'Julian Caldwell KC',
          lookDescription: 'Dark suit, chambers',
          posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava4.webp',
          fallbackPortraitUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava4.webp',
          voiceId: 'cedar',
          framingStyle: 'COUNSEL_BENCH',
        },
      },
      {
        characterId: 'char_judge',
        fullName: 'The Hon. Justice Evelyn Hargrave',
        titleOrOccupation: 'Presiding Assize Judge',
        ageRange: '56–62',
        courtRole: 'PRESIDING_JUDGE',
        calledBy: 'COURT',
        publicBio: 'Senior Judge of the High Court of Assize of New Albion.',
        demeanorSummary: 'Impartial, rigorous on statutory proof and provenance.',
        canInterviewPreTrial: false,
        preTrialAccessReason: 'Ex parte contact with the Presiding Judge is strictly prohibited.',
        canCallAtTrial: false,
        avatarConfig: {
          avatarId: 'ava24',
          displayName: 'Justice Evelyn Hargrave',
          lookDescription: 'Black blazer, judicial chambers',
          posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava24.webp',
          fallbackPortraitUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava24.webp',
          voiceId: 'vesper',
          framingStyle: 'JUDICIAL_BENCH',
        },
      },
    ],
    dossier: [
      {
        evidenceId: 'DOC-101',
        title: 'Assize Constabulary Incident Summary & First Lockup Note',
        category: 'INCIDENT_REPORTS',
        sourceAttribution: 'Inspector D. Hollis, St. Jude Art & Heritage Unit',
        documentDate: '15 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Agreed Crown Disclosure Bundle Item 1.',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: [],
        summary: 'Initial report of Folio 9 substitution and Head Porter Vance’s statement that Crate 9 was sealed by 22:00.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Incident Report NA-884/26',
            body: 'At 08:30 on 15 November 2026, Dr. Priya Nair opened Transit Crate 9 at Wrenbury & Sons and found Folio 9 replaced by a modern facsimile. Head Night Porter Marcus Vance reported at the scene that he personally sealed Crate 9 at 21:55 and locked the Porter Tool Cage at 22:00.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-102',
        title: 'Strongroom B Electronic Keycard Audit Extract',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Wrenbury House Sentinel v4 Access Server',
        documentDate: '14 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Automated access server printout disclosed by Wrenbury security.',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: [],
        summary: 'Raw terminal timestamps showing Badge #14 (E. Ashworth) swiping Strongroom B at terminal time 21:09 and door-ajar alarm at 21:49.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Terminal SR-B Raw Event Table (Local Controller Clock)',
            body: '21:09:12 — BADGE #14 (ASHWORTH, E.) ENTRY STRONGROOM-B\n21:19:44 — BADGE #14 EXIT ANTECHAMBER\n21:49:03 — DOOR-AJAR LATCH CHIME (NO NEW SWIPE; ATTRIBUTED LAST SESSION)\nNote: Timestamps reflect standalone controller RTC clock.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-103',
        title: 'Raman Spectroscopy & Pigment Assay Report',
        category: 'FORENSIC_AND_TECHNICAL',
        sourceAttribution: 'Dr. Priya Nair, New Albion Conservation Lab',
        documentDate: '17 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Expert laboratory report signed under statutory declaration.',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: ['char_witness_2'],
        summary: 'Confirms recovered leaf contains anatase titanium white, proving deliberate modern substitution; explicitly notes assay cannot identify who handled the leaf.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Spectroscopic Findings & Methodological Limits',
            body: 'Raman peaks at 144 cm-1 confirm commercial anatase titanium dioxide pigment on cotton rag stock. Substitution was prepared beforehand with moderate craft skill—consistent with either a trained conservator OR an external trade facsimile purchased intact. Laboratory examination cannot determine the identity of the person who placed the leaf in Crate 9.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-104',
        title: 'Macro Photographic Plate — Transit Crate 9 Lead Seal',
        category: 'VISUAL_EXHIBITS',
        sourceAttribution: 'Scenes of Crime Photographic Unit',
        documentDate: '15 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Agreed forensic macro photograph of intact lead wire seal cut on 15 Nov.',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: ['char_witness_1'],
        summary: 'High-magnification photograph of the lead security seal showing distinctive parallel jaw-nick striations.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Photographic Plate Note',
            body: 'Macro inspection of Seal #W-904 recovered from Crate 9 reveals twin asymmetric burrs along the lower crimp rim caused by a chipped upper jaw on manual sealing pliers.',
          },
        ],
        imageUrl: '/generated-assets/qa_seal_plate.svg',
        imageAlt: 'Forensic macro diagram of lead wire security seal showing twin parallel jaw notches',
        imageCaption: 'Exhibit DOC-104: Twin parallel jaw-nick striations on Transit Crate 9 lead wire seal.',
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-105',
        title: 'Facilities Engineering Bulletin — Controller RTC Clock Drift',
        category: 'FORENSIC_AND_TECHNICAL',
        sourceAttribution: 'H. Bell, Building Systems Contractor',
        documentDate: '16 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Routine quarterly maintenance diagnostic ticket from Wrenbury facilities.',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: [],
        summary: 'Documents that Strongroom B’s offline access controller clock ran +14 minutes 10 seconds FAST relative to network GMT on 14 November.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Diagnostic Ticket #FAC-419',
            body: 'Inspection on 16 Nov found Strongroom B offline controller SR-B isolated from NTP sync since October battery swap. Controller clock read +00:14:10 ahead of true GMT. True GMT of a logged "21:19:44" event is 21:05:34 GMT.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-106',
        title: 'Porter Station Equipment Sign-Out & Supplemental Statement of M. Vance',
        category: 'WITNESS_STATEMENTS',
        sourceAttribution: 'Wrenbury Loading Bay Ledger & Supplemental Police Note',
        documentDate: '24 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Requires authentication or confrontation of Marcus Vance on the stand.',
        authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
        authenticatingCharacterIds: ['char_witness_1'],
        summary: 'Equipment sheet noting Chipped Pliers #P-3 were checked out to M. Vance until 22:32, alongside Vance’s revised 24 Nov claim that he "may have re-checked the bay at 22:25".',
        pages: [
          {
            pageNumber: 1,
            heading: 'Tool Register & Supplemental Statement (24 Nov)',
            body: 'Tool Register Entry: Manual Crimping Pliers #P-3 (noted "chipped upper jaw — reserve bay use") signed to M. Vance 18:00–22:32 on 14 Nov.\n\nSupplemental Statement of Marcus Vance (24 Nov): "Thinking back, I did step back into the Loading Bay Vestibule around 22:20 to check the shutter bolts before locking the tool cage at 22:32, though I did not touch Crate 9."',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-107',
        title: 'Mobile Carrier Call-Detail Record — E. Ashworth',
        category: 'CORRESPONDENCE',
        sourceAttribution: 'Albion Telecom Billing Compliance',
        documentDate: '14 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Certified carrier call-timing extract (true GMT synced).',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: ['char_accused'],
        summary: 'Shows an uninterrupted 21-minute voice call on Ashworth’s handset from 21:08:04 GMT to 21:29:19 GMT routed via the external Fleet Street cell mast.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Certified CDR Extract (True Network GMT)',
            body: 'Subscriber: E. Ashworth. Inbound Voice Call from +44-20-7946-0821 ( Geneva/London Executive Search ). Connected 21:08:04 GMT — Disconnected 21:29:19 GMT (Duration 21m 15s). Serving Cell: Outdoor Sector FL-02 (Incompatible with subterranean Strongroom B Faraday vault).',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      },
      {
        evidenceId: 'DOC-108',
        title: 'St. Jude Clearing Bank Cash Deposit Advice (£4,000)',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Financial Intelligence Disclosure Return',
        documentDate: '16 Nov 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Agreed bank counter credit slip dated 16 November 2026.',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: ['char_accused'],
        summary: 'Counter deposit of £4,000 in £50 notes into Elena Ashworth’s personal account 48 hours after the incident, with an attached handwritten bill of sale for a 1958 Leica M3 camera.',
        pages: [
          {
            pageNumber: 1,
            heading: 'Counter Credit & Private Receipt',
            body: '16 Nov 2026 12:41 — Cash Deposit £4,000.00 to Account ****4419 (E. Ashworth).\nAttached Note: Handwritten receipt signed by collector R. Sterling, Camden Camera Exchange, for purchase of Leica M3 Serial #921404 (£4,000 cash). Police did not contact R. Sterling prior to charge.',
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
      readEvidenceIds: [],
      bookmarkedEvidenceIds: [],
      annotations: [],
      timelineEntries: [],
      argumentGroups: [],
    },
    hints: {
      isGuidedTutorialCase: Boolean(options?.isGuidedTutorial),
      tutorialOptedOut: false,
      maxConsultations: options?.isGuidedTutorial ? 0 : 3,
      remainingConsultations: options?.isGuidedTutorial ? 0 : 3,
      activeConsultationId: null,
      consultations: [],
      completedTutorialCheckpoints: [],
    },
    verdict: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const personas: PersonaScopedKnowledge[] = [
    {
      caseId,
      characterId: 'char_accused',
      fullName: 'Elena Ashworth',
      titleOrOccupation: 'Senior Paper Conservator',
      courtRole: 'CLIENT_ACCUSED',
      voiceId: 'marin',
      avatarId: 'ava5',
      speechStyleAndCadence: 'Articulate, measured British cadence; tightens slightly when embarrassed.',
      temperamentAndTriggers: 'Cooperative when treated respectfully; defensive if accused of betraying her craft.',
      personalStakesAndIncentives: 'Terrified of losing her conservation career and ashamed of secretly interviewing with a rival house.',
      verifiedPersonalObservations: [
        'Returned the UV inspection lamp to Strongroom B shortly after 20:55 true time and left by 21:05.',
        'Stepped into the outdoor courtyard alcove from 21:08 to 21:29 for a headhunter call.',
        'Sold her late father’s 1958 Leica M3 camera on 16 Nov for £4,000 cash to pay rent arrears.',
      ],
      hearsayOrThingsToldByOthers: [
        'Heard facilities complain last month that Strongroom B’s wall controller lost its time sync.',
      ],
      subjectiveBeliefsAndAssumptions: [
        'Suspects Marcus Vance was rushing the loading bay lockup alone after 22:00.',
      ],
      genuineMemoryGapsAndBlindSpots: [
        'Was outside in the courtyard and then home after 21:35, so never saw who entered the Loading Bay at 22:18.',
      ],
      honestMistakesInRecollection: [],
      deliberateConcealmentsOrLies: [
        {
          topic: 'Why she hesitated when police asked who called her at 21:08',
          coverStory: 'Initially called it "a personal call" to avoid Wrenbury learning she was interviewing with a Geneva rival.',
          motiveToConceal: 'Feared immediate dismissal by Mr. Wrenbury if the rival offer fell through.',
          pressureOrEvidenceThatShiftsThem: 'Discloses immediately if shown DOC-107 or reassured of client confidentiality.',
          willEverFullyConfess: false,
        },
      ],
      knownEvidenceIds: ['DOC-102', 'DOC-107', 'DOC-108'],
      dynamicState: {
        trustInPlayer: 65,
        stressLevel: 55,
        defensiveness: 35,
        confrontedWithEvidenceIds: [],
        priorStatementsSummary: [],
      },
    },
    {
      caseId,
      characterId: 'char_witness_1',
      fullName: 'Marcus Vance',
      titleOrOccupation: 'Head Night Porter & Vault Custodian',
      courtRole: 'PROSECUTION_WITNESS',
      voiceId: 'stone',
      avatarId: 'ava8',
      speechStyleAndCadence: 'Clipped, formal London security veteran; leans on procedural jargon.',
      temperamentAndTriggers: 'composed at first, irritable and over-specific when caught between his 15 Nov and 24 Nov timings.',
      personalStakesAndIncentives: 'Needs to keep focus on Ashworth’s Strongroom swipe and away from his 22:18–22:32 return to the Loading Bay with Pliers #P-3.',
      verifiedPersonalObservations: [
        'Saw Ashworth heading toward the courtyard around 21:06.',
        'Returned to the Loading Bay Vestibule between 22:15 and 22:30 with manual crimping pliers #P-3.',
      ],
      hearsayOrThingsToldByOthers: [],
      subjectiveBeliefsAndAssumptions: [],
      genuineMemoryGapsAndBlindSpots: [
        'Does not know the details of Ashworth’s external carrier cell-tower data.',
      ],
      honestMistakesInRecollection: [],
      deliberateConcealmentsOrLies: [
        {
          topic: 'His 22:18 return to Crate 9 with Pliers #P-3',
          coverStory: 'Claims Crate 9 was sealed at 21:55 and his 22:20 bay visit was only to check shutter bolts.',
          motiveToConceal: 'Avoid implicating himself in resealing Crate 9 with the chipped pliers.',
          pressureOrEvidenceThatShiftsThem: 'When confronted with BOTH DOC-104 (chipped jaw burrs) and DOC-106 (Pliers #P-3 signed out to him until 22:32 vs his DOC-101 22:00 lockup claim), concedes he used #P-3 on Crate 9 after 22:15.',
          willEverFullyConfess: false,
        },
      ],
      knownEvidenceIds: ['DOC-101', 'DOC-104', 'DOC-106'],
      dynamicState: {
        trustInPlayer: 35,
        stressLevel: 40,
        defensiveness: 60,
        confrontedWithEvidenceIds: [],
        priorStatementsSummary: [
          'Told Inspector Hollis on 15 Nov that Crate 9 was sealed at 21:55 and tool cage locked at 22:00.',
        ],
      },
    },
    {
      caseId,
      characterId: 'char_witness_2',
      fullName: 'Dr. Priya Nair',
      titleOrOccupation: 'Independent Forensic Pigment Analyst',
      courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
      voiceId: 'coral',
      avatarId: 'ava18',
      speechStyleAndCadence: 'Calm, scholarly, crystal-clear technical explanations.',
      temperamentAndTriggers: 'Firmly resists either counsel trying to push her beyond what Raman spectroscopy proves.',
      personalStakesAndIncentives: 'Professional scientific neutrality.',
      verifiedPersonalObservations: [
        'Opened Crate 9 at 08:30 on 15 Nov and identified modern anatase titanium white on the substitute folio.',
        'Confirmed no specialist in-house lab equipment was needed if an external facsimile leaf was brought in pre-made.',
      ],
      hearsayOrThingsToldByOthers: [],
      subjectiveBeliefsAndAssumptions: [],
      genuineMemoryGapsAndBlindSpots: [
        'Was not present at Wrenbury House on the evening of 14 November.',
      ],
      honestMistakesInRecollection: [],
      deliberateConcealmentsOrLies: [],
      knownEvidenceIds: ['DOC-101', 'DOC-103'],
      dynamicState: {
        trustInPlayer: 60,
        stressLevel: 15,
        defensiveness: 20,
        confrontedWithEvidenceIds: [],
        priorStatementsSummary: [],
      },
    },
  ];

  const opposingBrief: OpposingCounselPrivateBrief = {
    caseId,
    characterId: 'char_opponent',
    fullName: 'Julian Caldwell KC',
    role: opposingRole,
    voiceId: 'cedar',
    avatarId: 'ava4',
    advocacyStyle: 'Crisp, understated British King’s Counsel; attacks unauthenticated documents and highlights financial coincidence.',
    caseTheoryFromDisclosedFile:
      opposingRole === 'PROSECUTION'
        ? 'Ashworth held Strongroom access, logged the last controller entry in DOC-102, possessed conservation expertise per DOC-103, and banked £4,000 cash 48 hours later in DOC-108.'
        : 'The Crown relies on an uncalibrated controller clock (DOC-105) and ignores tool custody discrepancies in DOC-106.',
    priorityExhibitsToTender:
      opposingRole === 'PROSECUTION'
        ? ['DOC-101', 'DOC-102', 'DOC-103', 'DOC-108']
        : ['DOC-105', 'DOC-107', 'DOC-104'],
    plannedCrossExaminationAngles: [
      {
        targetCharacterId: 'char_accused',
        goal: 'Press on the £4,000 cash deposit in DOC-108 and initial evasiveness about the evening of 14 Nov.',
        keyExhibitToUse: 'DOC-108',
      },
      {
        targetCharacterId: 'char_witness_1',
        goal: 'Rehabilitate or challenge the 21:55 vs 22:25 lockup timeline.',
        keyExhibitToUse: 'DOC-106',
      },
    ],
    exhibitsToChallengeIfOpponentTenders: [
      {
        evidenceId: 'DOC-106',
        objectionGround: 'LACKS_FOUNDATION_OR_PROVENANCE',
        argument: 'My Lady, DOC-106 is a contested loading-bay register entry and supplemental note that cannot be tendered from the bar table without putting it to Mr. Vance on the stand.',
      },
    ],
  };

  return {
    isQaFixtureOnly: true,
    truth,
    casePublic,
    personas,
    opposingBrief,
  };
}
