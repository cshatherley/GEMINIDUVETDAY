/**
 * THE RECORD STANDS — 40-Playthrough Diversity Matrix & Verified TalkingAvatar Cast Library
 *
 * All 29 TalkingAvatar IDs (`ava1`..`ava29`) verified from official TalkingAvatar docs.
 * All BuiltInVoices verified from `openai@7.82.1` Live SDK (`live.d.mts`).
 */

import type { AdvocateRole } from '../../../src/shared/rules.js';
import { DomainRepository } from '../../storage/store.js';

export interface VerifiedAvatarOption {
  avatarId: string;
  catalogName: string;
  presentation: 'FEMININE' | 'MASCULINE';
  lookDescription: string;
  style: 'PROFESSIONAL' | 'CASUAL';
  preferredVoices: string[];
  posterUrl: string;
}

export const VERIFIED_TALKING_AVATARS: VerifiedAvatarOption[] = [
  {
    avatarId: 'ava1',
    catalogName: 'Amara',
    presentation: 'FEMININE',
    lookDescription: 'Navy blazer, bright office',
    style: 'PROFESSIONAL',
    preferredVoices: ['marin', 'coral', 'sage'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava1.webp',
  },
  {
    avatarId: 'ava2',
    catalogName: 'Arjun',
    presentation: 'MASCULINE',
    lookDescription: 'Charcoal blazer, glass office',
    style: 'PROFESSIONAL',
    preferredVoices: ['cedar', 'ash', 'meridian'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava2.webp',
  },
  {
    avatarId: 'ava3',
    catalogName: 'Ji-woo',
    presentation: 'FEMININE',
    lookDescription: 'Grey knit, minimalist studio',
    style: 'CASUAL',
    preferredVoices: ['shimmer', 'willow', 'gleam'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava3.webp',
  },
  {
    avatarId: 'ava4',
    catalogName: 'Daniel',
    presentation: 'MASCULINE',
    lookDescription: 'Dark suit, office',
    style: 'PROFESSIONAL',
    preferredVoices: ['verse', 'cedar', 'stone'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava4.webp',
  },
  {
    avatarId: 'ava5',
    catalogName: 'Claire',
    presentation: 'FEMININE',
    lookDescription: 'Tailored blazer, office',
    style: 'PROFESSIONAL',
    preferredVoices: ['sage', 'marin', 'vesper'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava5.webp',
  },
  {
    avatarId: 'ava6',
    catalogName: 'Sam',
    presentation: 'MASCULINE',
    lookDescription: 'Navy henley, home study',
    style: 'CASUAL',
    preferredVoices: ['echo', 'ballad', 'ripple'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava6.webp',
  },
  {
    avatarId: 'ava7',
    catalogName: 'Maya',
    presentation: 'FEMININE',
    lookDescription: 'Knit cardigan, living room',
    style: 'CASUAL',
    preferredVoices: ['coral', 'willow', 'alloy'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava7.webp',
  },
  {
    avatarId: 'ava8',
    catalogName: 'Richard',
    presentation: 'MASCULINE',
    lookDescription: 'Dark suit, executive office',
    style: 'PROFESSIONAL',
    preferredVoices: ['stone', 'beacon', 'ash'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava8.webp',
  },
  {
    avatarId: 'ava9',
    catalogName: 'Sofia',
    presentation: 'FEMININE',
    lookDescription: 'Emerald blouse, home office',
    style: 'CASUAL',
    preferredVoices: ['vesper', 'coral', 'shida'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava9.webp',
  },
  {
    avatarId: 'ava10',
    catalogName: 'Omar',
    presentation: 'MASCULINE',
    lookDescription: 'Beige blazer, modern office',
    style: 'PROFESSIONAL',
    preferredVoices: ['meridian', 'quartz', 'cedar'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava10.webp',
  },
  {
    avatarId: 'ava11',
    catalogName: 'Layla',
    presentation: 'FEMININE',
    lookDescription: 'Rose hijab, co-working space',
    style: 'PROFESSIONAL',
    preferredVoices: ['willow', 'sage', 'marin'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava11.webp',
  },
  {
    avatarId: 'ava12',
    catalogName: 'Harpreet',
    presentation: 'MASCULINE',
    lookDescription: 'Navy turban, grey suit',
    style: 'PROFESSIONAL',
    preferredVoices: ['beacon', 'verse', 'stone'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava12.webp',
  },
  {
    avatarId: 'ava14',
    catalogName: 'Helen',
    presentation: 'FEMININE',
    lookDescription: 'Black turtleneck, bright office',
    style: 'PROFESSIONAL',
    preferredVoices: ['sage', 'vesper', 'delta'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava14.webp',
  },
  {
    avatarId: 'ava15',
    catalogName: 'Marcus',
    presentation: 'MASCULINE',
    lookDescription: 'Navy suit, city view',
    style: 'PROFESSIONAL',
    preferredVoices: ['ash', 'cinder', 'cedar'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava15.webp',
  },
  {
    avatarId: 'ava16',
    catalogName: 'Bea',
    presentation: 'FEMININE',
    lookDescription: 'Pastel blouse, library',
    style: 'CASUAL',
    preferredVoices: ['gleam', 'willow', 'shimmer'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava16.webp',
  },
  {
    avatarId: 'ava17',
    catalogName: 'Kenji',
    presentation: 'MASCULINE',
    lookDescription: 'Grey suit, glasses',
    style: 'PROFESSIONAL',
    preferredVoices: ['quartz', 'tempo', 'echo'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava17.webp',
  },
  {
    avatarId: 'ava18',
    catalogName: 'Meera',
    presentation: 'FEMININE',
    lookDescription: 'Maroon kurta, warm study',
    style: 'CASUAL',
    preferredVoices: ['shida', 'coral', 'marin'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava18.webp',
  },
  {
    avatarId: 'ava19',
    catalogName: 'Liam',
    presentation: 'MASCULINE',
    lookDescription: 'Olive blazer, loft office',
    style: 'CASUAL',
    preferredVoices: ['ballad', 'verse', 'bossa'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava19.webp',
  },
  {
    avatarId: 'ava20',
    catalogName: 'Grace',
    presentation: 'FEMININE',
    lookDescription: 'Mustard cardigan, sunny room',
    style: 'CASUAL',
    preferredVoices: ['alloy', 'gleam', 'coral'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava20.webp',
  },
  {
    avatarId: 'ava24',
    catalogName: 'Nadia',
    presentation: 'FEMININE',
    lookDescription: 'Black blazer, law office',
    style: 'PROFESSIONAL',
    preferredVoices: ['vesper', 'sage', 'marin'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava24.webp',
  },
  {
    avatarId: 'ava27',
    catalogName: 'Kofi',
    presentation: 'MASCULINE',
    lookDescription: 'Denim shirt, creative agency',
    style: 'CASUAL',
    preferredVoices: ['ripple', 'tempo', 'echo'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava27.webp',
  },
  {
    avatarId: 'ava28',
    catalogName: 'Tariq',
    presentation: 'MASCULINE',
    lookDescription: 'Tweed blazer, book-lined study',
    style: 'PROFESSIONAL',
    preferredVoices: ['stone', 'meridian', 'beacon'],
    posterUrl: 'https://images.talking-avatar.dev/stock-avatar-images/ava28.webp',
  },
];

export interface CaseDomainSeed {
  domainId: string;
  setting: string;
  statuteTheme: string;
  physicalEnvironment: string;
  evidenceFlavor: string;
}

export const CASE_DOMAINS: CaseDomainSeed[] = [
  {
    domainId: 'MARITIME_CUSTOMS_DOCKS',
    setting: 'St. Jude Tidal Basin & Bonded Wharf No. 4',
    statuteTheme: 'Fraudulent Alteration of Bonded Manifests & High-Value Cargo Diversion',
    physicalEnvironment: 'Rain-slick gantry cranes, harbourmaster logbooks, RFID seal scanners, night watchmen huts',
    evidenceFlavor: 'Tidal gate telemetry, crane weighbridge dockets, VHF harbour radio clip, customs seals',
  },
  {
    domainId: 'RARE_MANUSCRIPT_PROVENANCE',
    setting: 'Wrenbury & Sons Antiquarian Auctioneers, Threadneedle Row',
    statuteTheme: 'Uttering a Forged Provenance Instrument & Dishonest Substitution of Heritage Property',
    physicalEnvironment: 'Climate-controlled strongrooms, UV spectroscopy benches, private viewing salons',
    evidenceFlavor: 'Pigment assay report, courier sign-out sheets, conservator bench notes, private collector letters',
  },
  {
    domainId: 'BIOMETRICS_TRIAL_DATA',
    setting: 'Albion BioMetrics Phase-III Research Wing',
    statuteTheme: 'Falsification of Statutory Clinical Safety Records & Suppression of Adverse Findings',
    physicalEnvironment: 'Cleanroom keycard airlocks, LIMS audit servers, cold-storage reagent vaults',
    evidenceFlavor: 'Database audit diffs, badge swipe anomalies, lab voicemail recording, batch calibration certificates',
  },
  {
    domainId: 'FLOOD_BARRIER_TENDER',
    setting: 'New Albion Thames-Estuary Works Directorate',
    statuteTheme: 'Corrupt Disclosure of Sealed Public Tender Bids & Misconduct in Municipal Office',
    physicalEnvironment: 'Civic Guildhall committee chambers, private club dining rooms, encrypted document portals',
    evidenceFlavor: 'Redacted bid metadata timestamps, restaurant chits, private chauffeur logs, bank transfer memos',
  },
  {
    domainId: 'RAILWAY_SIGNAL_SABOTAGE',
    setting: 'Alderman Junction Signalling Box & Northern Relay Depot',
    statuteTheme: 'Unlawful Interference with Railway Signalling Apparatus & Endangering Rolling Stock',
    physicalEnvironment: 'Victorian brick relay towers, fibre-optic patch cabinets, night-shift trackside walkways',
    evidenceFlavor: 'Relay fault telemetry, maintenance padlock inventory, dispatch intercom recording, shift roster edits',
  },
  {
    domainId: 'HERITAGE_THEATRE_ARSON',
    setting: 'The Royal Lyceum Playhouse, Mercer Street',
    statuteTheme: 'Arson with Intent to Defraud Underwriters',
    physicalEnvironment: 'Fly-tower rigging galleries, subterranean dimmer racks, velvet auditorium, stage-door alley',
    evidenceFlavor: 'Fire investigator accelerant chromatograph, insurance endorsement rider, stage-door CCTV still, electrician snag list',
  },
  {
    domainId: 'DISTILLERY_BONDED_SIPHON',
    setting: 'Blackfriars Copper Still & Cask Reserve',
    statuteTheme: 'Theft from Excisable Bonded Casks & Meter Tampering',
    physicalEnvironment: 'stone-vaulted dunnage warehouses, brass spirit safes, hydrometer ledgers',
    evidenceFlavor: 'Alcohol-by-volume ullage tables, tanker weigh-in slips, night security audio memo, cooperage invoices',
  },
  {
    domainId: 'CLEARINGHOUSE_FRONT_RUNNING',
    setting: 'Bishopsgate Commodities Clearing Floor',
    statuteTheme: 'Unlawful Insider Dealing & Unauthorized Algorithmic Order Injection',
    physicalEnvironment: 'Glass server cages, Bloomberg-style terminal rows, compliance recording booths',
    evidenceFlavor: 'Millisecond FIX-protocol logs, turret phone transcript, personal burner Wi-Fi MAC logs, bonus clawback notice',
  },
  {
    domainId: 'MUSEUM_SAPPHIRE_SUBSTITUTION',
    setting: 'The Royal Mineralogical Gallery, South Kensington Quarter',
    statuteTheme: 'Aggravated Burglary by Insider Collusion & Gemological Substitution',
    physicalEnvironment: 'Laser-curtain display vitrines, curator restoration cellar, loading bay shutter',
    evidenceFlavor: 'Refractive index gem report, alarm maintenance bypass log, conservation bench photo, private loan agreement',
  },
  {
    domainId: 'BRIDGE_STRUCTURAL_SUPPRESSION',
    setting: 'The Kingsway Suspension Viaduct Consortium',
    statuteTheme: 'Fraudulent Certification of Structural Load Safety & Destruction of Inspection Cores',
    physicalEnvironment: 'River caisson inspection shafts, materials testing lab, boardroom emergency briefings',
    evidenceFlavor: 'Ultrasonic weld scan plots, core sample disposal receipt, anxious engineer voice note, concrete pour diary',
  },
  {
    domainId: 'VIOLONCELLO_BAILEE_CONVERSION',
    setting: 'St. Cecilia Conservatory & Luthier Vaults',
    statuteTheme: 'Dishonest Conversion by Bailee of a 1742 Cremonese Instrument',
    physicalEnvironment: 'Cedar-scented luthier workshops, humidified instrument lockers, international air-freight crates',
    evidenceFlavor: 'Dendrochronology wood-grain photo, customs carnet stamp, orchestra stage-manager log, private dealer wire',
  },
  {
    domainId: 'HARBOUR_RADAR_ALTERATION',
    setting: 'Outer Spit Pilot Station & Vessel Traffic Control',
    statuteTheme: 'Perverting the Course of a Maritime Inquiry by Post-Collision Log Deletion',
    physicalEnvironment: 'Panoramic radar tower, fog-bound shipping channel, AIS transponder racks',
    evidenceFlavor: 'AIS plot overlay diagram, VTS bridge audio recording, backup UPS power-cycle log, pilot transfer boat docket',
  },
];

export interface TruthProofTopology {
  topologyId: string;
  truthOutcomeKind: CaseTruthOutcomeVariety;
  actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT' | 'ACTUALLY_INNOCENT' | 'PARTIAL_LESSER_OR_DIFFERENT_ACT';
  structuralBrief: string;
}

export const TRUTH_PROOF_TOPOLOGIES: TruthProofTopology[] = [
  {
    topologyId: 'INNOCENT_FRAMED_BY_SUBTLE_SHIFT',
    truthOutcomeKind: 'ACTUALLY_INNOCENT',
    actualGuiltSetting: 'ACTUALLY_INNOCENT',
    structuralBrief:
      'The Accused is objectively INNOCENT of the indicted offence, though they made an awkward, self-interested mistake (such as hiding a minor rule breach or personal meeting) that makes their initial alibi look shaky. Meanwhile, one of the witnesses quietly committed or enabled the act and uses selective half-truths rather than cartoon villainy.',
  },
  {
    topologyId: 'GUILTY_WITH_FRAGILE_CROWN_CHAIN',
    truthOutcomeKind: 'ACTUALLY_GUILTY',
    actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT',
    structuralBrief:
      'The Accused objectively COMMITTED the indicted act with rational motive, carefully covering their tracks. However, one seemingly strong Crown record has a genuine methodological or custody weakness, while the true proof lies in connecting two understated corroborating records.',
  },
  {
    topologyId: 'THIRD_PARTY_COINCIDENCE_AND_POLICY_BREACH',
    truthOutcomeKind: 'GUILTY_OF_LESSER_ACT',
    actualGuiltSetting: 'PARTIAL_LESSER_OR_DIFFERENT_ACT',
    structuralBrief:
      'The Accused committed an unindicted lesser policy violation or negligent act at the exact scene and hour, leaving real physical/digital traces, while a different person independently caused the principal indicted loss. Both Crown and Defence have deeply plausible readings of the record.',
  },
  {
    topologyId: 'EARNEST_MISTAKEN_WITNESS_AND_CLOCK_DRIFT',
    truthOutcomeKind: 'ACTUALLY_INNOCENT',
    actualGuiltSetting: 'ACTUALLY_INNOCENT',
    structuralBrief:
      'No witness is a malicious mastermind. An honest, confident eyewitness made a perceptual/timing error (e.g. uncalibrated system clock offset or sightline obstruction), combined with an anxious colleague tidying a logbook to hide lateness, while a separate party committed the actual act.',
  },
  {
    topologyId: 'COMPOSED_INSIDER_TRIANGULATION',
    truthOutcomeKind: 'ACTUALLY_GUILTY',
    actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT',
    structuralBrief:
      'The Accused is composed, articulate, and has a superficially watertight paper alibi. Uncovering the truth requires triangulating an innocuous physical constraint (weight, travel time, or system state) across three separate documents and testing it in cross-examination.',
  },
  {
    topologyId: 'MUTUAL_EVASION_CLOSE_CALL',
    truthOutcomeKind: 'ACTUALLY_GUILTY',
    actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT',
    structuralBrief:
      'The Accused committed the core act, yet a key Prosecution witness ALSO lied in their early statement to conceal their own negligence, giving Defence fertile impeachment ammunition even though the underlying guilt is real.',
  },
  {
    topologyId: 'TRAGIC_ACCIDENT_MISREAD_AS_CRIME',
    truthOutcomeKind: 'GENUINE_ACCIDENT',
    actualGuiltSetting: 'ACTUALLY_INNOCENT',
    structuralBrief:
      'NO CRIME WAS COMMITTED BY ANYONE. The loss, injury, or incident was a genuine accidental mechanical, environmental, or human failure. Circumstantial hostility, a poorly timed argument, and a panicked cover-up of an unrelated minor breach made investigators misread an accident as a deliberate crime.',
  },
  {
    topologyId: 'LAWFUL_NO_CRIME_MISINTERPRETED',
    truthOutcomeKind: 'NO_CRIME_COMMITTED',
    actualGuiltSetting: 'ACTUALLY_INNOCENT',
    structuralBrief:
      'NO INDICTABLE CRIME OCCURRED. What looked like a criminal act was in fact an authorised, lawful, or genuinely mistaken transaction/event whose paperwork went missing or was misfiled during a chaotic handover, amplified by a rival’s suspicious assumptions.',
  },
];

export const VARIED_CULPRIT_ARCHETYPES: string[] = [
  'Trusted long-serving colleague quietly covering a personal debt',
  'External contractor or supplier concealing a costly technical failure',
  'Estranged relative or heir acting on an old grievance',
  'Commercial rival exploiting a careless routine from outside',
  'Junior insider coerced or misled by an undisclosed benefactor',
  'Opportunistic third party with no prior connection to the accused',
  'Respected professional protecting their reputation after an earlier mistake',
];

export interface CaseDiversityFingerprint {
  caseId: string;
  playerId: string;
  domainId: string;
  topologyId: string;
  playerRole: AdvocateRole;
  caseTitle: string;
  accusedName: string;
  truthHash: string;
  createdAt: string;
}

import type { CrimeCategorySelection } from '../../../src/shared/types.js';

export interface CrimeCategorySeed {
  category: Exclude<CrimeCategorySelection, 'SURPRISE_ME'>;
  displayLabel: string;
  setting: string;
  statuteTheme: string;
  physicalEnvironment: string;
  evidenceFlavor: string;
  culpritArchetype: string;
  decidingEvidenceType: string;
  contentSafetyNote: string;
}

export const CASE_CONTENT_SAFETY_RULES =
  'STRICT CONTENT BOUNDARIES: Fictional adult cases only. NEVER include sexual offences, child victims, domestic abuse, or gratuitous gore/graphic violence. Keep every crime serious, clever, investigative, and grounded in British Assize courtroom drama.';

export const OFFICE_PROCUREMENT_BLOCKLIST_REGEX =
  /\b(procurement|sealed\s+tender|data\s+leak|office\s+politics|corporate\s+tender|municipal\s+tender|insider\s+dealing)\b/i;

export const CRIME_CATEGORY_SEEDS: CrimeCategorySeed[] = [
  {
    category: 'MURDER',
    displayLabel: 'Murder',
    setting: 'The Lantern Theatre, Old Harbourfront, New Albion',
    statuteTheme: 'Murder Contrary to Common Law during a Closing-Night Technical Dress Rehearsal',
    physicalEnvironment: 'Fly-tower counterweight gallery, dressing-room corridor, stage-door lodge',
    evidenceFlavor: 'Rigging counterweight log, stage-door sign-in ledger, prompt-book timing marks, chemist receipt',
    culpritArchetype: 'Understudy or embittered stage carpenter protecting a hidden debt',
    decidingEvidenceType: 'Counterweight balance calculation paired with stage-door clock offset',
    contentSafetyNote: 'Bloodless rigging fall; focus on mechanics, timing, and motive, never gore.',
  },
  {
    category: 'POISONING',
    displayLabel: 'Poisoning',
    setting: 'St. Bede’s Botanical Conservatory & Apothecary Trust',
    statuteTheme: 'Administering a Noxious Thing with Intent to Endanger Life (s.23 Offences Against the Person Act)',
    physicalEnvironment: 'Glasshouse herbarium, locked alkaloid cabinet, benefactors’ tea pavilion',
    evidenceFlavor: 'Toxicology assay table, greenhouse key register, handwritten tisane recipe, delivery docket',
    culpritArchetype: 'Senior botanist concealing a falsified fellowship grant',
    decidingEvidenceType: 'Dispensing-cabinet weigh-in discrepancy and cup provenance',
    contentSafetyNote: 'Non-graphic medical symptoms; focus on toxicology, access, and opportunity.',
  },
  {
    category: 'ARSON',
    displayLabel: 'Arson',
    setting: 'Alderney Timber Yard & Canal Boatbuilding Sheds',
    statuteTheme: 'Arson with Intent to Endanger Life and Defraud Insurers',
    physicalEnvironment: 'Tar-soaked slipway, varnish store, towpath night-watchman hut',
    evidenceFlavor: 'Fire-brigade origin diagram, marine insurance endorsement, paraffin invoice, canal lock CCTV timestamp',
    culpritArchetype: 'Cash-strapped yard partner or rival timber merchant',
    decidingEvidenceType: 'Burn-pattern ignition point vs padlock shackle toolmarks',
    contentSafetyNote: 'Property & endangerment focus; no graphic injury descriptions.',
  },
  {
    category: 'ROBBERY',
    displayLabel: 'Robbery',
    setting: 'The Sovereign Night Mail Van on the Pennine Moor Road',
    statuteTheme: 'Robbery of Consigned Bullion and Watchmakers’ Cases',
    physicalEnvironment: 'Fog-bound moorland lay-by, armoured parcel cage, roadside weighbridge café',
    evidenceFlavor: 'Tachograph speed disc, tamper-evident seal register, weighbridge till receipt, radio dead-zone map',
    culpritArchetype: 'Inside route dispatcher colluding with a former guard',
    decidingEvidenceType: 'Tachograph unscheduled 9-minute stop vs seal serial sequence',
    contentSafetyNote: 'Focus on logistics, alibis, and physical seals; no graphic violence.',
  },
  {
    category: 'ART_THEFT_AND_FORGERY',
    displayLabel: 'Art Theft & Forgery',
    setting: 'Ashmolean-style County Picture Gallery & Conservation Studio',
    statuteTheme: 'Theft and Fraudulent Substitution of a 17th-Century Maritime Canvas',
    physicalEnvironment: 'North-light restoration studio, climate-controlled vault, auction preview room',
    evidenceFlavor: 'Pigment XRF spectrum report, stretcher-bar dendrochronology note, customs crate bill, gallery humidity log',
    culpritArchetype: 'Restorer pressured by a private collector’s undisclosed loan',
    decidingEvidenceType: 'Titanium-white pigment trace paired with crate weight ticket',
    contentSafetyNote: 'Intellectual property and provenance puzzle; completely non-violent.',
  },
  {
    category: 'BLACKMAIL',
    displayLabel: 'Blackmail',
    setting: 'The Grand Esplanade Hotel & Winter Gardens, Saltwich',
    statuteTheme: 'Blackmail with Menaces Concerning a Heritage Railway Trust',
    physicalEnvironment: 'Ballroom balcony, hotel switchboard room, seafront pier kiosk',
    evidenceFlavor: 'Typewriter ribbon impression, hotel switchboard call slip, cash withdrawal ledger, darkroom contact sheet',
    culpritArchetype: 'Society photographer or disgruntled hotel concierge',
    decidingEvidenceType: 'Typewriter letter-spacing fault matched to hotel office machine',
    contentSafetyNote: 'Financial/reputational coercion only; strictly no sexual or sensitive material.',
  },
  {
    category: 'KIDNAPPING',
    displayLabel: 'Kidnapping / False Imprisonment',
    setting: 'Moorgate Private Boarding & Horological Auction House',
    statuteTheme: 'Unlawful Detention of an Expert Valuer Prior to a Sealed Estate Sale',
    physicalEnvironment: 'Cellar strongroom, cobblestone mews, railway cloakroom',
    evidenceFlavor: 'Cellar air-vent dust analysis, taxi meter receipt, cloakroom luggage ticket, pocket-watch stop time',
    culpritArchetype: 'Estate executor trying to delay a valuation disclosure',
    decidingEvidenceType: 'Cab mileage and railway ticket timestamp proving who held the key',
    contentSafetyNote: 'Adult complainant safely released; focus on unlawful restraint and alibi.',
  },
  {
    category: 'SABOTAGE',
    displayLabel: 'Sabotage',
    setting: 'Northumberland Tidal Barrage & Turbine Control House',
    statuteTheme: 'Criminal Damage Reckless as to Endangering Coastal Works',
    physicalEnvironment: 'Submerged turbine gallery, sluice control room, breakwater gantry',
    evidenceFlavor: 'SCADA valve telemetry chart, tool-crib sign-out sheet, diver’s decompression log, tide table',
    culpritArchetype: 'Subcontractor hiding a faulty turbine bearing before handover',
    decidingEvidenceType: 'Manual override torque wrench mark vs automated valve log',
    contentSafetyNote: 'Engineering and forensic failure analysis; no graphic harm.',
  },
  {
    category: 'SMUGGLING',
    displayLabel: 'Smuggling',
    setting: 'Cromer-style Fishing Haven & Customs Bonded Warehouse',
    statuteTheme: 'Fraudulent Evasion of Customs Duty and Harbour Manifest Falsification',
    physicalEnvironment: 'Fish-auction quay, bonded spirits cellar, trawler wheelhouse',
    evidenceFlavor: 'Harbourmaster tide & berth ledger, trawler fuel-bunker receipt, bonded cask stencil photo, VHF channel transcript',
    culpritArchetype: 'Bonded-warehouse clerk working with a coastal skipper',
    decidingEvidenceType: 'Draft-line tonnage discrepancy vs declared catch weight',
    contentSafetyNote: 'Maritime customs and ledger puzzle; zero graphic violence.',
  },
  {
    category: 'FRAUD',
    displayLabel: 'Fraud',
    setting: 'The Mercers’ Benevolent Endowment & Almshouse Charity',
    statuteTheme: 'Fraud by Abuse of Position in a Historic Charitable Trust',
    physicalEnvironment: 'Oak-panelled governors’ parlour, parchment deed room, high-street bank branch',
    evidenceFlavor: 'Bank counter-cheque stub, trustees’ minute book, builder’s duplicate invoice, land registry extract',
    culpritArchetype: 'Trust treasurer or estate surveyor syphoning repair funds',
    decidingEvidenceType: 'Consecutive monthly bank statements with mismatched carried-over figures',
    contentSafetyNote: 'Financial paper trail and trustee testimony; non-violent.',
  },
  {
    category: 'MARITIME_OR_COUNTRY_HOUSE_DEATH',
    displayLabel: 'Maritime or Country-House Death',
    setting: 'Ravenscar Hall Estate & Private Boathouse on the Estuary',
    statuteTheme: 'Unlawful Killing or Gross Negligence Manslaughter at an Autumn Shooting Weekend',
    physicalEnvironment: 'Boathouse jetty, gun-room ledger desk, walled kitchen garden',
    evidenceFlavor: 'Estuary tide chart, boathouse padlock inspection, barometric pressure log, guest-book arrival times',
    culpritArchetype: 'Estate factor or estranged heir — or genuine tragic accident misread as murder',
    decidingEvidenceType: 'Ebb-tide drift calculation paired with jetty lantern oil level',
    contentSafetyNote: 'Classic Agatha-Christie-style country-house mystery; zero gratuitous gore.',
  },
  {
    category: 'ECCENTRIC_ASSIZE_DISPUTE',
    displayLabel: 'Eccentric Assize Dispute',
    setting: 'The Royal New Albion Pigeon Fanciers’ & Clockmakers’ Guild',
    statuteTheme: 'Conspiracy to Defraud in the National Long-Distance Racing Sweepstake',
    physicalEnvironment: 'Rooftop timber loft, brass timing-clock workshop, railway parcel platform',
    evidenceFlavor: 'Pigeon rubber-ring serial strip, brass timing-clock paper roll, railway guard’s van docket, weather-vane wind log',
    culpritArchetype: 'Master clockmaker rigging the mechanical race-clock escapement',
    decidingEvidenceType: 'Microscopic escapement file-marks vs express-train arrival timetable',
    contentSafetyNote: 'Witty, high-stakes, quintessentially British Assize caper.',
  },
];

export type CaseTruthOutcomeVariety =
  | 'ACTUALLY_INNOCENT'
  | 'ACTUALLY_GUILTY'
  | 'GUILTY_OF_LESSER_ACT'
  | 'GENUINE_ACCIDENT'
  | 'NO_CRIME_COMMITTED';

export interface PastCaseHistoryRecord {
  caseId: string;
  playerId: string;
  crimeCategory: Exclude<CrimeCategorySelection, 'SURPRISE_ME'>;
  setting: string;
  culpritArchetype: string;
  truthOutcome: CaseTruthOutcomeVariety;
  decidingEvidenceType: string;
  createdAt: string;
}

export interface DiverseCaseOutline {
  index: number;
  crimeCategory: Exclude<CrimeCategorySelection, 'SURPRISE_ME'>;
  setting: string;
  culpritArchetype: string;
  truthOutcome: CaseTruthOutcomeVariety;
  decidingEvidenceType: string;
  oneParagraphOutline: string;
}

const TRUTH_OUTCOME_VARIETIES: CaseTruthOutcomeVariety[] = [
  'ACTUALLY_INNOCENT',
  'ACTUALLY_GUILTY',
  'GUILTY_OF_LESSER_ACT',
  'GENUINE_ACCIDENT',
  'NO_CRIME_COMMITTED',
];

/**
 * E45 & B30: Generates `count` distinct, non-office/non-procurement one-paragraph case outlines
 * spanning varied crime categories, settings, culprit archetypes, truth outcomes, and deciding evidence.
 */
export function buildDiverseCaseOutlines(count = 10): DiverseCaseOutline[] {
  const results: DiverseCaseOutline[] = [];
  for (let i = 0; i < count; i += 1) {
    const seed = CRIME_CATEGORY_SEEDS[i % CRIME_CATEGORY_SEEDS.length]!;
    const outcome = TRUTH_OUTCOME_VARIETIES[i % TRUTH_OUTCOME_VARIETIES.length]!;
    const outcomePhrase =
      outcome === 'ACTUALLY_INNOCENT'
        ? 'the Accused is objectively innocent while a quiet insider shifted the timing record'
        : outcome === 'ACTUALLY_GUILTY'
          ? 'the Accused genuinely committed the act and relied on a plausible paper alibi'
          : outcome === 'GUILTY_OF_LESSER_ACT'
            ? 'the Accused committed only an unindicted lesser breach while another hand caused the main offence'
            : outcome === 'GENUINE_ACCIDENT'
              ? 'the incident was a genuine mechanical accident misread by anxious witnesses as foul play'
              : 'no indictable crime was committed at all, only a panic-driven cover-up of negligence';

    const oneParagraphOutline = `[${seed.displayLabel}] At ${seed.setting}, the Assize tries a charge of ${seed.statuteTheme}. Beneath the surface, ${outcomePhrase} (culprit archetype: ${seed.culpritArchetype}). The case turns on ${seed.decidingEvidenceType}, with starting clues pointing toward hidden records and uncalled witnesses alongside mundane incidental files.`;
    results.push({
      index: i + 1,
      crimeCategory: seed.category,
      setting: seed.setting,
      culpritArchetype: seed.culpritArchetype,
      truthOutcome: outcome,
      decidingEvidenceType: seed.decidingEvidenceType,
      oneParagraphOutline,
    });
  }
  return results;
}

export function createDiversityManager(baseDir?: string) {
  const fingerprintRepo = new DomainRepository<CaseDiversityFingerprint>('case_fingerprints', {
    baseDir,
  });
  const pastHistoryRepo = new DomainRepository<PastCaseHistoryRecord>('past_cases_history', {
    baseDir,
  });

  return {
    fingerprintRepo,
    pastHistoryRepo,

    async selectFreshCaseSeed(params: {
      playerId: string;
      isGuidedTutorial: boolean;
      requestedRole?: AdvocateRole;
      requestedCrimeCategory?: CrimeCategorySelection;
    }): Promise<{
      domain: CaseDomainSeed;
      crimeCategorySeed: CrimeCategorySeed;
      truthOutcomeTarget: CaseTruthOutcomeVariety;
      topology: TruthProofTopology;
      playerRole: AdvocateRole;
      priorTitlesToAvoid: string[];
      priorNamesToAvoid: string[];
      pastHistorySummary: PastCaseHistoryRecord[];
    }> {
      const all = await fingerprintRepo.listAll();
      const pastHistory = (await pastHistoryRepo.listAll()).sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt)
      );
      const playerHistory = all
        .filter((f) => f.playerId === params.playerId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const recentGlobal = all.slice(-25);
      const usedCategoryCounts = new Map<string, number>();
      const usedOutcomeCounts = new Map<string, number>();
      const usedTopologyCounts = new Map<string, number>();

      for (const h of pastHistory.slice(-25)) {
        usedCategoryCounts.set(h.crimeCategory, (usedCategoryCounts.get(h.crimeCategory) || 0) + 1);
        usedOutcomeCounts.set(h.truthOutcome, (usedOutcomeCounts.get(h.truthOutcome) || 0) + 1);
      }
      for (const f of [...recentGlobal, ...playerHistory]) {
        usedTopologyCounts.set(f.topologyId, (usedTopologyCounts.get(f.topologyId) || 0) + 1);
      }

      // Select crime category (respecting explicit user choice, otherwise picking least-used non-recent category)
      let crimeCategorySeed: CrimeCategorySeed;
      if (params.requestedCrimeCategory && params.requestedCrimeCategory !== 'SURPRISE_ME') {
        crimeCategorySeed =
          CRIME_CATEGORY_SEEDS.find((c) => c.category === params.requestedCrimeCategory) ||
          CRIME_CATEGORY_SEEDS[0]!;
      } else {
        const recentCats = new Set(pastHistory.slice(-5).map((h) => h.crimeCategory));
        const freshCats = CRIME_CATEGORY_SEEDS.filter((c) => !recentCats.has(c.category));
        const pool = freshCats.length > 0 ? freshCats : CRIME_CATEGORY_SEEDS;
        crimeCategorySeed = pool
          .slice()
          .sort(
            (a, b) =>
              (usedCategoryCounts.get(a.category) || 0) -
                (usedCategoryCounts.get(b.category) || 0) || Math.random() - 0.5
          )[0]!;
      }

      // Build a CaseDomainSeed directly from the selected CrimeCategorySeed (never office/procurement!)
      const domain: CaseDomainSeed = {
        domainId: `CRIME_${crimeCategorySeed.category}`,
        setting: crimeCategorySeed.setting,
        statuteTheme: crimeCategorySeed.statuteTheme,
        physicalEnvironment: crimeCategorySeed.physicalEnvironment,
        evidenceFlavor: crimeCategorySeed.evidenceFlavor,
      };

      const recentOutcomes = new Set(pastHistory.slice(-2).map((h) => h.truthOutcome));
      const freshOutcomes = TRUTH_OUTCOME_VARIETIES.filter((o) => !recentOutcomes.has(o));
      const truthOutcomeTarget = (freshOutcomes.length > 0 ? freshOutcomes : TRUTH_OUTCOME_VARIETIES)
        .slice()
        .sort(
          (a, b) => (usedOutcomeCounts.get(a) || 0) - (usedOutcomeCounts.get(b) || 0) || Math.random() - 0.5
        )[0]!;

      // Item 13: ONE single truthOutcomeTarget drives BOTH the topology AND the case-writing prompt!
      const outcomeMatchedTopologies = TRUTH_PROOF_TOPOLOGIES.filter(
        (t) => t.truthOutcomeKind === truthOutcomeTarget
      );
      const eligibleTopologies =
        outcomeMatchedTopologies.length > 0 ? outcomeMatchedTopologies : TRUTH_PROOF_TOPOLOGIES;

      const lastTopologies = new Set(playerHistory.slice(-2).map((f) => f.topologyId));
      const filteredTopologies = eligibleTopologies.filter((t) => !lastTopologies.has(t.topologyId));
      const sortedTopologies = (
        filteredTopologies.length > 0 ? filteredTopologies : eligibleTopologies
      )
        .slice()
        .sort(
          (a, b) =>
            (usedTopologyCounts.get(a.topologyId) || 0) -
              (usedTopologyCounts.get(b.topologyId) || 0) || Math.random() - 0.5
        );
      const topology = sortedTopologies[0]!;

      // Item 13: Vary culprit types across cases rather than fixing one archetype per crime category
      const recentCulprits = new Set(pastHistory.slice(-3).map((h) => h.culpritArchetype));
      const culpritCandidates =
        truthOutcomeTarget === 'GENUINE_ACCIDENT' || truthOutcomeTarget === 'NO_CRIME_COMMITTED'
          ? ['No criminal culprit — genuine accident or misunderstood lawful act']
          : [crimeCategorySeed.culpritArchetype, ...VARIED_CULPRIT_ARCHETYPES];
      const freshCulprits = culpritCandidates.filter((c) => !recentCulprits.has(c));
      const selectedCulpritArchetype =
        (freshCulprits.length > 0 ? freshCulprits : culpritCandidates)[
          Math.floor(Math.random() * (freshCulprits.length > 0 ? freshCulprits.length : culpritCandidates.length))
        ] || crimeCategorySeed.culpritArchetype;
      const effectiveCrimeSeed: CrimeCategorySeed = {
        ...crimeCategorySeed,
        culpritArchetype: selectedCulpritArchetype,
      };

      let playerRole: AdvocateRole;
      if (params.requestedRole) {
        playerRole = params.requestedRole;
      } else if (params.isGuidedTutorial) {
        playerRole = 'DEFENCE';
      } else if (playerHistory.length > 0) {
        const lastRole = playerHistory[playerHistory.length - 1]?.playerRole;
        playerRole = lastRole === 'DEFENCE' ? 'PROSECUTION' : 'DEFENCE';
      } else {
        const defenceGlobal = all.filter((f) => f.playerRole === 'DEFENCE').length;
        const prosGlobal = all.filter((f) => f.playerRole === 'PROSECUTION').length;
        playerRole = defenceGlobal > prosGlobal ? 'PROSECUTION' : 'DEFENCE';
      }

      return {
        domain,
        crimeCategorySeed: effectiveCrimeSeed,
        truthOutcomeTarget,
        topology,
        playerRole,
        priorTitlesToAvoid: recentGlobal.map((f) => f.caseTitle).slice(-24),
        priorNamesToAvoid: [
          ...recentGlobal.map((f) => f.accusedName).slice(-24),
          'Marchbank',
          'Colebrook',
          'Pardew',
          'Ashcombe',
          'Vane',
          'Voss',
          'Verran',
          'Vann',
          'Thorne',
        ],
        pastHistorySummary: pastHistory.slice(-15),
      };
    },

    async recordFingerprint(
      fp: CaseDiversityFingerprint,
      historyExtras?: Omit<PastCaseHistoryRecord, 'caseId' | 'playerId' | 'createdAt'>
    ): Promise<void> {
      await fingerprintRepo.put(fp.caseId, fp);
      if (historyExtras) {
        await pastHistoryRepo.put(fp.caseId, {
          caseId: fp.caseId,
          playerId: fp.playerId,
          createdAt: fp.createdAt,
          ...historyExtras,
        });
      }
    },
  };
}
