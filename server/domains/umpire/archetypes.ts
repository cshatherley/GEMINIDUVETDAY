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
  actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT' | 'ACTUALLY_INNOCENT' | 'PARTIAL_LESSER_OR_DIFFERENT_ACT';
  structuralBrief: string;
}

export const TRUTH_PROOF_TOPOLOGIES: TruthProofTopology[] = [
  {
    topologyId: 'INNOCENT_FRAMED_BY_SUBTLE_SHIFT',
    actualGuiltSetting: 'ACTUALLY_INNOCENT',
    structuralBrief:
      'The Accused is objectively INNOCENT of the indicted offence, though they made an awkward, self-interested mistake (such as hiding a minor rule breach or personal meeting) that makes their initial alibi look shaky. Meanwhile, one of the witnesses quietly committed or enabled the act and uses selective half-truths rather than cartoon villainy.',
  },
  {
    topologyId: 'GUILTY_WITH_FRAGILE_CROWN_CHAIN',
    actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT',
    structuralBrief:
      'The Accused objectively COMMITTED the indicted act with rational motive, carefully covering their tracks. However, one seemingly strong Crown record has a genuine methodological or custody weakness, while the true proof lies in connecting two understated corroborating records.',
  },
  {
    topologyId: 'THIRD_PARTY_COINCIDENCE_AND_POLICY_BREACH',
    actualGuiltSetting: 'PARTIAL_LESSER_OR_DIFFERENT_ACT',
    structuralBrief:
      'The Accused committed an unindicted lesser policy violation at the exact scene and hour, leaving real physical/digital traces, while a different person independently caused the principal indicted loss. Both Crown and Defence have deeply plausible readings of the record.',
  },
  {
    topologyId: 'EARNEST_MISTAKEN_WITNESS_AND_CLOCK_DRIFT',
    actualGuiltSetting: 'ACTUALLY_INNOCENT',
    structuralBrief:
      'No witness is a malicious mastermind. An honest, confident eyewitness made a perceptual/timing error (e.g. uncalibrated system clock offset or sightline obstruction), combined with an anxious colleague tidying a logbook to hide lateness.',
  },
  {
    topologyId: 'COMPOSED_INSIDER_TRIANGULATION',
    actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT',
    structuralBrief:
      'The Accused is composed, articulate, and has a superficially watertight paper alibi. Uncovering the truth requires triangulating an innocuous physical constraint (weight, travel time, or system state) across three separate documents and testing it in cross-examination.',
  },
  {
    topologyId: 'MUTUAL_EVASION_CLOSE_CALL',
    actualGuiltSetting: 'ACTUALLY_COMMITTED_ACT',
    structuralBrief:
      'The Accused committed the core act, yet a key Prosecution witness ALSO lied in their early statement to conceal their own negligence, giving Defence fertile impeachment ammunition even though the underlying guilt is real.',
  },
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

export function createDiversityManager(baseDir?: string) {
  const fingerprintRepo = new DomainRepository<CaseDiversityFingerprint>('case_fingerprints', {
    baseDir,
  });

  return {
    fingerprintRepo,

    async selectFreshCaseSeed(params: {
      playerId: string;
      isGuidedTutorial: boolean;
      requestedRole?: AdvocateRole;
    }): Promise<{
      domain: CaseDomainSeed;
      topology: TruthProofTopology;
      playerRole: AdvocateRole;
      priorTitlesToAvoid: string[];
      priorNamesToAvoid: string[];
    }> {
      const all = await fingerprintRepo.listAll();
      const playerHistory = all
        .filter((f) => f.playerId === params.playerId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const recentGlobal = all.slice(-25);
      const usedDomainCounts = new Map<string, number>();
      const usedTopologyCounts = new Map<string, number>();

      for (const f of [...recentGlobal, ...playerHistory]) {
        usedDomainCounts.set(f.domainId, (usedDomainCounts.get(f.domainId) || 0) + 1);
        usedTopologyCounts.set(f.topologyId, (usedTopologyCounts.get(f.topologyId) || 0) + 1);
      }

      const lastDomains = new Set(playerHistory.slice(-4).map((f) => f.domainId));
      const candidateDomains = CASE_DOMAINS.filter((d) => !lastDomains.has(d.domainId));
      const sortedDomains = (candidateDomains.length > 0 ? candidateDomains : CASE_DOMAINS)
        .slice()
        .sort(
          (a, b) =>
            (usedDomainCounts.get(a.domainId) || 0) - (usedDomainCounts.get(b.domainId) || 0) ||
            Math.random() - 0.5
        );
      const domain = sortedDomains[0]!;

      // For Guided Case 1, ensure clear, rewarding contradiction discovery while preserving genuine blind-judge uncertainty
      const eligibleTopologies = params.isGuidedTutorial
        ? TRUTH_PROOF_TOPOLOGIES.filter(
            (t) =>
              t.topologyId === 'INNOCENT_FRAMED_BY_SUBTLE_SHIFT' ||
              t.topologyId === 'COMPOSED_INSIDER_TRIANGULATION' ||
              t.topologyId === 'MUTUAL_EVASION_CLOSE_CALL'
          )
        : TRUTH_PROOF_TOPOLOGIES;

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

      let playerRole: AdvocateRole;
      if (params.requestedRole) {
        playerRole = params.requestedRole;
      } else if (params.isGuidedTutorial) {
        // Defence in Case 1 unlocks Client Privilege Interview + Witness Cross-Examination!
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
        topology,
        playerRole,
        priorTitlesToAvoid: recentGlobal.map((f) => f.caseTitle).slice(-24),
        priorNamesToAvoid: [
          ...recentGlobal.map((f) => f.accusedName).slice(-24),
          'Vane',
          'Voss',
          'Verran',
          'Vann',
          'Thorne',
        ],
      };
    },

    async recordFingerprint(fp: CaseDiversityFingerprint): Promise<void> {
      await fingerprintRepo.put(fp.caseId, fp);
    },
  };
}
