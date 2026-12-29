/**
 * THE RECORD STANDS — Server-Hosted Stock Courtroom Portrait Library (Section C)
 *
 * Initial 10-portrait pilot set (awaiting Chris's style approval before expanding to ~100).
 * Separate sets for Judges (English judicial bench wig & crimson/black robes),
 * Barristers (English horsehair wig, black silk gown & white linen bands),
 * and Civilian witnesses/defendants/experts in matching courtroom lighting.
 */

import type { CharacterCourtRole } from '../../../src/shared/types.js';

export interface StockPortraitEntry {
  portraitId: string;
  url: string;
  set: 'JUDGE' | 'BARRISTER' | 'CIVILIAN';
  presentation: 'FEMININE' | 'MASCULINE';
  ageBand: '30s' | '40s' | '50s' | '60s+';
  description: string;
}

export const STOCK_COURTROOM_PORTRAITS: StockPortraitEntry[] = [
  {
    portraitId: 'judge_male_01',
    url: '/portraits/judge_male_01.jpg',
    set: 'JUDGE',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'High Court Judge (male, early 60s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'judge_female_01',
    url: '/portraits/judge_female_01.jpg',
    set: 'JUDGE',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'High Court Judge (female, late 50s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'barrister_female_01',
    url: '/portraits/barrister_female_01.jpg',
    set: 'BARRISTER',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'King’s Counsel (female, mid 40s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'barrister_male_01',
    url: '/portraits/barrister_male_01.jpg',
    set: 'BARRISTER',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'King’s Counsel (male, early 50s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'civilian_female_01',
    url: '/portraits/civilian_female_01.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'Professional woman, late 40s, navy wool coat, composed courtroom gaze',
  },
  {
    portraitId: 'civilian_male_01',
    url: '/portraits/civilian_male_01.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'Working-class foreman/porter, late 50s, heavy navy jacket, guarded expression',
  },
  {
    portraitId: 'civilian_female_02',
    url: '/portraits/civilian_female_02.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Forensic scientist/academic, mid 30s, tortoiseshell glasses, charcoal blazer',
  },
  {
    portraitId: 'civilian_male_02',
    url: '/portraits/civilian_male_02.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Junior clerk/civil servant, early 30s, charcoal suit and dark tie',
  },
  {
    portraitId: 'civilian_female_03',
    url: '/portraits/civilian_female_03.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Retired nurse/housekeeper, late 60s, silver hair, forest-green tweed cardigan',
  },
  {
    portraitId: 'civilian_male_03',
    url: '/portraits/civilian_male_03.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'Businessman/collector, late 40s, navy pinstripe suit and burgundy tie',
  },
  {
    portraitId: 'judge_male_02',
    url: '/portraits/judge_male_02.jpg',
    set: 'JUDGE',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'High Court Judge (Black British male, late 50s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'judge_female_02',
    url: '/portraits/judge_female_02.jpg',
    set: 'JUDGE',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'High Court Judge (South Asian British female, early 60s, glasses, judicial wig, crimson & black robes)',
  },
  {
    portraitId: 'barrister_female_02',
    url: '/portraits/barrister_female_02.jpg',
    set: 'BARRISTER',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'King’s Counsel (Black British female, late 30s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'barrister_male_02',
    url: '/portraits/barrister_male_02.jpg',
    set: 'BARRISTER',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'King’s Counsel (British male, late 50s, wire-rimmed spectacles, horsehair wig, black silk gown)',
  },
  {
    portraitId: 'civilian_female_04',
    url: '/portraits/civilian_female_04.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'East Asian British woman, early 30s, olive sweater & dark jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_04',
    url: '/portraits/civilian_male_04.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'Working-class British man, late 40s, navy zip fleece, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_05',
    url: '/portraits/civilian_female_05.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'Black British woman, early 50s, plum wool blazer & cream blouse, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_05',
    url: '/portraits/civilian_male_05.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'South Asian British man, late 30s, glasses & charcoal jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_06',
    url: '/portraits/civilian_female_06.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'British woman, mid 20s, auburn hair & dark denim overshirt, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_06',
    url: '/portraits/civilian_male_06.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'Elderly British man, early 70s, silver beard & herringbone tweed jacket, plain dark backdrop',
  },
  {
    portraitId: 'judge_male_03',
    url: '/portraits/judge_male_03.jpg',
    set: 'JUDGE',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'High Court Judge (white British male, early 70s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'judge_female_03',
    url: '/portraits/judge_female_03.jpg',
    set: 'JUDGE',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'High Court Judge (East Asian British female, late 50s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'barrister_female_03',
    url: '/portraits/barrister_female_03.jpg',
    set: 'BARRISTER',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'King’s Counsel (white British female, late 50s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'barrister_male_03',
    url: '/portraits/barrister_male_03.jpg',
    set: 'BARRISTER',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'King’s Counsel (South Asian British male, early 40s, neat beard, horsehair wig, black silk gown)',
  },
  {
    portraitId: 'civilian_female_07',
    url: '/portraits/civilian_female_07.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'Working-class British woman, late 50s, burgundy cardigan, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_07',
    url: '/portraits/civilian_male_07.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Black British man, early 30s, dark olive utility jacket & henley, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_08',
    url: '/portraits/civilian_female_08.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'South Asian British woman, early 40s, navy turtleneck & charcoal coat, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_08',
    url: '/portraits/civilian_male_08.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'East Asian British man, late 50s, tortoiseshell glasses & slate wool jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_09',
    url: '/portraits/civilian_female_09.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Scottish British woman, late 30s, dark green waxed field jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_09',
    url: '/portraits/civilian_male_09.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Young British man, early 20s, navy hoodie & matte black bomber jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_10',
    url: '/portraits/civilian_female_10.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Elderly Black British woman, early 70s, dark teal wool cardigan, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_10',
    url: '/portraits/civilian_male_10.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'Middle Eastern British man, late 40s, espresso tweed blazer & black shirt, plain dark backdrop',
  },
  {
    portraitId: 'judge_male_04',
    url: '/portraits/judge_male_04.jpg',
    set: 'JUDGE',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'High Court Judge (South Asian British male, mid 60s, moustache, judicial wig, crimson & black robes)',
  },
  {
    portraitId: 'judge_female_04',
    url: '/portraits/judge_female_04.jpg',
    set: 'JUDGE',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'High Court Judge (Black British female, late 50s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'barrister_female_04',
    url: '/portraits/barrister_female_04.jpg',
    set: 'BARRISTER',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'King’s Counsel (South Asian British female, mid 40s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'barrister_male_04',
    url: '/portraits/barrister_male_04.jpg',
    set: 'BARRISTER',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'King’s Counsel (Black British male, late 40s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'civilian_female_11',
    url: '/portraits/civilian_female_11.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'British woman, early 50s, blonde-grey bob & navy blazer, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_11',
    url: '/portraits/civilian_male_11.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'British man, mid 30s, close-cropped hair & charcoal bomber jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_12',
    url: '/portraits/civilian_female_12.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Black British woman, late 20s, braided hair & burgundy jumper, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_12',
    url: '/portraits/civilian_male_12.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'Welsh British man, early 60s, olive corduroy jacket & flannel shirt, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_13',
    url: '/portraits/civilian_female_13.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Middle Eastern British woman, mid 30s, dark forest-green jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_13',
    url: '/portraits/civilian_male_13.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Irish/British man, late 20s, dark peacoat & grey knit jumper, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_14',
    url: '/portraits/civilian_female_14.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'East Asian British woman, late 50s, glasses & charcoal wool jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_14',
    url: '/portraits/civilian_male_14.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'Black British man, late 50s, navy overcoat & maroon vest, plain dark backdrop',
  },
  {
    portraitId: 'judge_male_05',
    url: '/portraits/judge_male_05.jpg',
    set: 'JUDGE',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'High Court Judge (East Asian British male, early 60s, rimless spectacles, judicial wig, crimson robes)',
  },
  {
    portraitId: 'judge_female_05',
    url: '/portraits/judge_female_05.jpg',
    set: 'JUDGE',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'High Court Judge (white British female, mid 60s, judicial wig, crimson & black robes, linen bands)',
  },
  {
    portraitId: 'barrister_female_05',
    url: '/portraits/barrister_female_05.jpg',
    set: 'BARRISTER',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'King’s Counsel (East Asian British female, late 40s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'barrister_male_05',
    url: '/portraits/barrister_male_05.jpg',
    set: 'BARRISTER',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'King’s Counsel (white British male, late 30s, horsehair wig, black silk gown, white bands)',
  },
  {
    portraitId: 'civilian_female_15',
    url: '/portraits/civilian_female_15.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'South Asian British woman, mid 20s, plum knit & black trench coat, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_15',
    url: '/portraits/civilian_male_15.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'British mechanic/dispatcher, late 40s, slate work jacket & navy polo, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_16',
    url: '/portraits/civilian_female_16.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Elderly British woman, early 70s, gold-rimmed glasses & forest-green coat, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_16',
    url: '/portraits/civilian_male_16.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'South Asian British man, late 50s, moustache, charcoal blazer & burgundy knit, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_17',
    url: '/portraits/civilian_female_17.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'British woman, mid 30s, dark brown hair & navy tailored coat, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_17',
    url: '/portraits/civilian_male_17.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'East Asian British man, late 20s, charcoal zip-neck knit & black coat, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_18',
    url: '/portraits/civilian_female_18.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'Black British woman, mid 40s, cropped hair & charcoal blazer, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_18',
    url: '/portraits/civilian_male_18.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'Scottish British skipper, early 50s, navy knit jumper & waxed jacket, plain dark backdrop',
  },
  {
    portraitId: 'judge_male_06',
    url: '/portraits/judge_male_06.jpg',
    set: 'JUDGE',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'High Court Judge (Middle Eastern British male, late 50s, beard, judicial wig, crimson robes)',
  },
  {
    portraitId: 'judge_female_06',
    url: '/portraits/judge_female_06.jpg',
    set: 'JUDGE',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'High Court Judge (Scottish/Irish British female, late 50s, judicial wig, crimson & black robes)',
  },
  {
    portraitId: 'barrister_female_06',
    url: '/portraits/barrister_female_06.jpg',
    set: 'BARRISTER',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'King’s Counsel (Middle Eastern British female, early 40s, horsehair wig, black silk gown)',
  },
  {
    portraitId: 'barrister_male_06',
    url: '/portraits/barrister_male_06.jpg',
    set: 'BARRISTER',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'King’s Counsel (East Asian British male, mid 40s, glasses, horsehair wig, black silk gown)',
  },
  {
    portraitId: 'civilian_female_19',
    url: '/portraits/civilian_female_19.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Young British woman, early 20s, low bun & olive parka, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_19',
    url: '/portraits/civilian_male_19.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'British auctioneer/valuer, late 50s, silver hair & charcoal three-piece tweed suit, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_20',
    url: '/portraits/civilian_female_20.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'South Asian British woman, late 50s, navy shawl & emerald tunic, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_20',
    url: '/portraits/civilian_male_20.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'Black British surgeon/toxicologist, early 40s, glasses & charcoal blazer, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_21',
    url: '/portraits/civilian_female_21.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Eastern European/British woman, mid 30s, blonde hair & navy cardigan, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_21',
    url: '/portraits/civilian_male_21.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'Polish/British builder/supervisor, early 40s, canvas work jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_22',
    url: '/portraits/civilian_female_22.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'Welsh British woman, late 40s, auburn hair & dark waterproof jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_22',
    url: '/portraits/civilian_male_22.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'British retired investigator, early 60s, navy tweed jacket & dark tie, plain dark backdrop',
  },
];

export function pickStockPortraitForCharacter(params: {
  courtRole: CharacterCourtRole;
  presentation: 'FEMININE' | 'MASCULINE';
  usedPortraitIds: Set<string>;
  seedHashIndex: number;
}): StockPortraitEntry {
  const targetSet: StockPortraitEntry['set'] =
    params.courtRole === 'PRESIDING_JUDGE'
      ? 'JUDGE'
      : params.courtRole === 'OPPOSING_COUNSEL'
        ? 'BARRISTER'
        : 'CIVILIAN';

  const sameSetAndGender = STOCK_COURTROOM_PORTRAITS.filter(
    (p) =>
      p.set === targetSet &&
      p.presentation === params.presentation &&
      !params.usedPortraitIds.has(p.portraitId)
  );
  if (sameSetAndGender.length > 0) {
    const pick = sameSetAndGender[params.seedHashIndex % sameSetAndGender.length]!;
    params.usedPortraitIds.add(pick.portraitId);
    return pick;
  }

  const sameSet = STOCK_COURTROOM_PORTRAITS.filter(
    (p) => p.set === targetSet && !params.usedPortraitIds.has(p.portraitId)
  );
  if (sameSet.length > 0) {
    const pick = sameSet[params.seedHashIndex % sameSet.length]!;
    params.usedPortraitIds.add(pick.portraitId);
    return pick;
  }

  const fallbackPool = STOCK_COURTROOM_PORTRAITS.filter((p) => p.set === targetSet);
  return fallbackPool[params.seedHashIndex % fallbackPool.length] || STOCK_COURTROOM_PORTRAITS[0]!;
}
