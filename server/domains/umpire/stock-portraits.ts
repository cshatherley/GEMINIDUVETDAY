/**
 * THE RECORD STANDS — Server-Hosted Stock Courtroom Portrait Library (Section C)
 *
 * Full 100-portrait library (12 Judges, 12 Barristers, 76 Witnesses/Civilians).
 * Judges & Barristers are set in an English oak-panelled Assize courtroom;
 * new Civilian witnesses use a plain dark charcoal-umber studio backdrop so they
 * work seamlessly in both pre-trial interviews and the courtroom witness box.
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
  {
    portraitId: 'civilian_female_23',
    url: '/portraits/civilian_female_23.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Irish British woman, early 60s, curly grey hair & plum wool jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_23',
    url: '/portraits/civilian_male_23.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'South Asian British man, mid 20s, black gilet & dark grey hoodie, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_24',
    url: '/portraits/civilian_female_24.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Black British woman, late 30s, navy tailored blazer & white shirt, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_24',
    url: '/portraits/civilian_male_24.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'British rural vet/gamekeeper, mid 40s, olive shirt & brown wool gilet, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_25',
    url: '/portraits/civilian_female_25.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'East Asian British woman, early 20s, dark bob & burgundy turtleneck, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_25',
    url: '/portraits/civilian_male_25.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'Middle Eastern British man, early 60s, wire glasses & navy turtleneck, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_26',
    url: '/portraits/civilian_female_26.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'British woman, late 40s, dark teal blazer & black top, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_26',
    url: '/portraits/civilian_male_26.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Black British man, mid 20s, short locs & olive overshirt, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_27',
    url: '/portraits/civilian_female_27.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Elderly South Asian British woman, early 70s, silver braid & maroon cardigan, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_27',
    url: '/portraits/civilian_male_27.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'British pilot/engineer, late 30s, navy coat & charcoal knit polo, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_28',
    url: '/portraits/civilian_female_28.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'Middle Eastern British woman, early 50s, charcoal blazer & silk scarf, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_28',
    url: '/portraits/civilian_male_28.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'Elderly Black British man, early 70s, silver-white hair & dark brown wool jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_29',
    url: '/portraits/civilian_female_29.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'British woman, late 20s, rust knit sweater & charcoal wool coat, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_29',
    url: '/portraits/civilian_male_29.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'British night porter/stagehand, mid 50s, navy utility jacket & grey knit, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_30',
    url: '/portraits/civilian_female_30.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'South Asian British woman, mid 30s, tortoiseshell glasses & navy blazer, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_30',
    url: '/portraits/civilian_male_30.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'East Asian British man, early 40s, charcoal wool overshirt & black turtleneck, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_31',
    url: '/portraits/civilian_female_31.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Black British woman, early 60s, wire glasses & navy wool cardigan, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_31',
    url: '/portraits/civilian_male_31.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Scottish British man, late 30s, red-brown beard & dark forest-green fleece, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_32',
    url: '/portraits/civilian_female_32.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'British woman, early 40s, dark brown tweed jacket & black knit, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_32',
    url: '/portraits/civilian_male_32.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'South Asian British man, late 40s, charcoal tailored jacket & pale grey shirt, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_33',
    url: '/portraits/civilian_female_33.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'Elderly East Asian British woman, early 70s, silver bob & navy quilted gilet, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_33',
    url: '/portraits/civilian_male_33.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'Elderly British man, early 70s, wire glasses & charcoal cardigan, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_34',
    url: '/portraits/civilian_female_34.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '30s',
    description: 'Young Black British woman, early 20s, curly hair & olive corduroy jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_34',
    url: '/portraits/civilian_male_34.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'Middle Eastern British man, early 30s, neat beard & charcoal softshell jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_35',
    url: '/portraits/civilian_female_35.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '50s',
    description: 'British coastal cafe owner, late 50s, navy knit & charcoal weatherproof jacket, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_35',
    url: '/portraits/civilian_male_35.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '40s',
    description: 'Black British contractor, late 40s, shaved head, goatee & charcoal fleece, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_36',
    url: '/portraits/civilian_female_36.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'South Asian British woman, late 40s, low bun & dark burgundy blazer, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_36',
    url: '/portraits/civilian_male_36.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '50s',
    description: 'Irish British man, mid 50s, brown corduroy jacket & grey wool jumper, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_37',
    url: '/portraits/civilian_female_37.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '40s',
    description: 'East Asian British woman, early 40s, navy wool blazer & grey silk top, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_37',
    url: '/portraits/civilian_male_37.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '30s',
    description: 'British man, late 20s, light beard, wax jacket & green knit sweater, plain dark backdrop',
  },
  {
    portraitId: 'civilian_female_38',
    url: '/portraits/civilian_female_38.jpg',
    set: 'CIVILIAN',
    presentation: 'FEMININE',
    ageBand: '60s+',
    description: 'British retired nurse, mid 60s, wavy silver hair, slate coat & plum scarf, plain dark backdrop',
  },
  {
    portraitId: 'civilian_male_38',
    url: '/portraits/civilian_male_38.jpg',
    set: 'CIVILIAN',
    presentation: 'MASCULINE',
    ageBand: '60s+',
    description: 'Elderly South Asian British man, early 70s, white beard & navy overcoat, plain dark backdrop',
  },
];

export function parseAgeBandFromRange(ageRange?: string): StockPortraitEntry['ageBand'] | null {
  if (!ageRange) return null;
  const lower = ageRange.toLowerCase();
  const numMatch = lower.match(/\b(\d{2})\b/);
  if (numMatch) {
    const age = Number(numMatch[1]);
    if (age < 40) return '30s';
    if (age < 50) return '40s';
    if (age < 60) return '50s';
    return '60s+';
  }
  if (/\b(?:20s|twenties|30s|thirties|young)\b/.test(lower)) return '30s';
  if (/\b(?:40s|forties)\b/.test(lower)) return '40s';
  if (/\b(?:50s|fifties|middle)\b/.test(lower)) return '50s';
  if (/\b(?:60s|sixties|70s|seventies|elderly|retired|senior|older)\b/.test(lower)) return '60s+';
  return null;
}

export function getStockPortraitByUrl(url?: string): StockPortraitEntry | undefined {
  if (!url) return undefined;
  return STOCK_COURTROOM_PORTRAITS.find(
    (p) => p.url === url || url.endsWith(`/${p.portraitId}.jpg`)
  );
}

export function pickStockPortraitForCharacter(params: {
  courtRole: CharacterCourtRole;
  presentation: 'FEMININE' | 'MASCULINE';
  ageRange?: string;
  usedPortraitIds: Set<string>;
  previouslyUsedPortraitIds?: Set<string>;
  seedHashIndex: number;
}): StockPortraitEntry {
  const targetSet: StockPortraitEntry['set'] =
    params.courtRole === 'PRESIDING_JUDGE'
      ? 'JUDGE'
      : params.courtRole === 'OPPOSING_COUNSEL'
        ? 'BARRISTER'
        : 'CIVILIAN';
  const targetAgeBand = parseAgeBandFromRange(params.ageRange);
  const prevUsed = params.previouslyUsedPortraitIds || new Set<string>();

  const chooseFrom = (pool: StockPortraitEntry[]): StockPortraitEntry | null => {
    if (pool.length === 0) return null;
    const pick = pool[Math.abs(params.seedHashIndex) % pool.length]!;
    params.usedPortraitIds.add(pick.portraitId);
    return pick;
  };

  // Priority 1: exact set + gender + ageBand + fresh for this case + fresh across player's past cases
  if (targetAgeBand) {
    const p1 = chooseFrom(
      STOCK_COURTROOM_PORTRAITS.filter(
        (p) =>
          p.set === targetSet &&
          p.presentation === params.presentation &&
          p.ageBand === targetAgeBand &&
          !params.usedPortraitIds.has(p.portraitId) &&
          !prevUsed.has(p.portraitId)
      )
    );
    if (p1) return p1;

    // Priority 2: exact set + gender + ageBand + fresh for this case
    const p2 = chooseFrom(
      STOCK_COURTROOM_PORTRAITS.filter(
        (p) =>
          p.set === targetSet &&
          p.presentation === params.presentation &&
          p.ageBand === targetAgeBand &&
          !params.usedPortraitIds.has(p.portraitId)
      )
    );
    if (p2) return p2;
  }

  // Priority 3: exact set + gender + fresh for this case + fresh across player's past cases
  const p3 = chooseFrom(
    STOCK_COURTROOM_PORTRAITS.filter(
      (p) =>
        p.set === targetSet &&
        p.presentation === params.presentation &&
        !params.usedPortraitIds.has(p.portraitId) &&
        !prevUsed.has(p.portraitId)
    )
  );
  if (p3) return p3;

  // Priority 4: exact set + gender + fresh for this case
  const p4 = chooseFrom(
    STOCK_COURTROOM_PORTRAITS.filter(
      (p) =>
        p.set === targetSet &&
        p.presentation === params.presentation &&
        !params.usedPortraitIds.has(p.portraitId)
    )
  );
  if (p4) return p4;

  // Priority 5: same set + fresh for this case
  const p5 = chooseFrom(
    STOCK_COURTROOM_PORTRAITS.filter(
      (p) => p.set === targetSet && !params.usedPortraitIds.has(p.portraitId)
    )
  );
  if (p5) return p5;

  const fallbackPool = STOCK_COURTROOM_PORTRAITS.filter((p) => p.set === targetSet);
  return fallbackPool[Math.abs(params.seedHashIndex) % fallbackPool.length] || STOCK_COURTROOM_PORTRAITS[0]!;
}
