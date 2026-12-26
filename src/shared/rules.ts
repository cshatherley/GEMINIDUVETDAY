/**
 * THE RECORD STANDS — The New Albion Assize Code
 * Fictional common-law procedural & evidentiary ruleset.
 * Broadly inspired by a contemporary British Crown Court / Assize hearing.
 */

export type AdvocateRole = 'PROSECUTION' | 'DEFENCE';

export type ProceduralStage =
  | 'BRIEFING'
  | 'PREPARATION'
  | 'TRIAL_OPENING'
  | 'TRIAL_PROSECUTION_CASE'
  | 'TRIAL_DEFENCE_CASE'
  | 'TRIAL_CLOSING'
  | 'VERDICT_DELIBERATION'
  | 'VERDICT_LOCKED'
  | 'POST_TRIAL_REVEAL';

export type ExhibitStatus =
  | 'DISCLOSED_FILE'      // In dossier, not yet tendered in court
  | 'MARKED_FOR_ID'       // Marked on court docket, awaiting foundation/ruling
  | 'CHALLENGED_PENDING'  // Subject to an active admissibility objection
  | 'ADMITTED'            // Formally admitted into CourtRecordProjection (visible to Judge)
  | 'EXCLUDED'            // Ruled inadmissible (physically omitted from JudgeSessionInput)
  | 'WITHDRAWN';          // Withdrawn by tendering counsel

export type ObjectionGround =
  | 'LEADING_ON_DIRECT'
  | 'SPECULATION'
  | 'ASSUMES_FACTS_NOT_IN_EVIDENCE'
  | 'LACKS_FOUNDATION_OR_PROVENANCE'
  | 'MISSTATES_THE_RECORD'
  | 'HARASSMENT_OR_BADGERING'
  | 'IRRELEVANT_DISTRACTION'
  | 'UNPROVEN_HEARSAY';

export interface LegalRuleSummary {
  codeSection: string;
  title: string;
  summary: string;
  practicalEffect: string;
}

export const NEW_ALBION_ASSIZE_RULES: LegalRuleSummary[] = [
  {
    codeSection: 'Assize Code § 1',
    title: 'Burden & Standard of Proof',
    summary:
      'Counsel for the Crown bears the burden of proving every essential element of the Indictment so that the Presiding Judge is Sure Upon the Admitted Record. Counsel for the Defence need not prove innocence; raising a concrete, reasoned doubt on any essential element requires Acquittal (save where an affirmative statutory defence is raised on the balance of probabilities).',
    practicalEffect:
      'Prosecution wins only when the admitted court record leaves no reasonable alternative consistent with innocence. Defence wins by exposing a fatal evidentiary gap, an unreliable link, or a credible alternative account supported by the record.',
  },
  {
    codeSection: 'Assize Code § 2',
    title: 'The Closed Record Principle (Blind Bench)',
    summary:
      'The Presiding Judge sits without access to investigation files, police notes, pre-trial interviews, excluded documents, or private counsel notebooks. Only formally Admitted Exhibits and non-struck Sworn In-Court Testimony form evidence.',
    practicalEffect:
      'Finding a decisive clue in the dossier does nothing unless you formally tender and admit the exhibit or elicit the admission under oath in open court.',
  },
  {
    codeSection: 'Assize Code § 3',
    title: 'Foundation, Provenance & Prior Statements',
    summary:
      'Every tendered exhibit must carry verified disclosure provenance or be authenticated by a witness with personal knowledge. Pre-trial interview records are not automatic trial evidence, but may be put to a witness to test consistency or admitted as a Prior Inconsistent Statement.',
    practicalEffect:
      'You cannot invent documents. Cite real Dossier IDs (e.g. DOC-101) and establish how the document came into existence or put it directly to a witness on the stand.',
  },
  {
    codeSection: 'Assize Code § 4',
    title: 'Examination Conduct & Objections',
    summary:
      'On Examination-in-Chief (your own witness), ask open questions on disputed core facts. On Cross-Examination (opposing witness), leading questions are permitted, provided counsel does not misstate admitted evidence, invite pure speculation outside personal perception, or badger.',
    practicalEffect:
      'If an objection is Sustained, the offending question or answer is marked STRUCK and excised before the record reaches the Judge.',
  },
  {
    codeSection: 'Assize Code § 5',
    title: 'Advocacy Is Not Evidence',
    summary:
      'Opening addresses and Closing speeches guide judicial reasoning and connect admitted facts, but assertions made by Counsel from the bar table carry zero independent evidentiary weight.',
    practicalEffect:
      'Do not save an unsubmitted fact for your Closing Speech—if it is not in an Admitted Exhibit or Sworn Testimony, the Judge is bound by law to disregard the unproven assertion.',
  },
  {
    codeSection: 'Assize Code § 6',
    title: 'Pre-Trial Interview Privilege & Access',
    summary:
      'Defence Counsel holds exclusive confidential pre-trial privilege with the Accused. Crown Counsel may interview disclosed Crown and neutral witnesses pre-trial, but may only question the Accused if called to the witness box at trial.',
    practicalEffect:
      'Your role determines whom you may interview privately during Case Preparation and shapes your tactical information advantage.',
  },
];

export const STAGE_LABELS: Record<ProceduralStage, string> = {
  BRIEFING: 'Chamber Assignment & Indictment',
  PREPARATION: 'Case Preparation & Pre-Trial Interviews',
  TRIAL_OPENING: 'Assize Opening Addresses',
  TRIAL_PROSECUTION_CASE: 'Crown Case — Examination & Cross',
  TRIAL_DEFENCE_CASE: 'Defence Case — Examination & Cross',
  TRIAL_CLOSING: 'Closing Speeches to the Bench',
  VERDICT_DELIBERATION: 'Judicial Deliberation',
  VERDICT_LOCKED: 'Judgment Delivered & Locked',
  POST_TRIAL_REVEAL: 'Unsealed Canonical Truth Comparison',
};

export const STAGE_ORDER: ProceduralStage[] = [
  'BRIEFING',
  'PREPARATION',
  'TRIAL_OPENING',
  'TRIAL_PROSECUTION_CASE',
  'TRIAL_DEFENCE_CASE',
  'TRIAL_CLOSING',
  'VERDICT_DELIBERATION',
  'VERDICT_LOCKED',
  'POST_TRIAL_REVEAL',
];

export function formatRulesForPrompt(): string {
  return NEW_ALBION_ASSIZE_RULES.map(
    (r) => `${r.codeSection} (${r.title}): ${r.summary}`
  ).join('\n');
}
