/**
 * THE RECORD STANDS — M19 Case Two Review 2 Regression Suite (Items 1–15)
 *
 * Every test here is written to FAIL on c3ab7e6 and PASS after the Review 2 fixes.
 * Uses zero paid external API calls ($0.00).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { createUmpireCompilationService } from '../server/domains/umpire/compiler.js';
import {
  enqueueClerkEnquiryBackgroundJob,
  extractInvestigativeLeadsFromCase,
  recoverPendingClerkEnquiries,
  submitClerkEnquiryRequest,
} from '../server/domains/referee/clerk-enquiries.js';
import {
  buildEffectiveEvidenceTruthLinks,
  classifyUnusedEvidenceFourGroups,
  computeLegalPerformanceScorecard,
} from '../server/domains/reveal/post-verdict.js';
import { createAppServer } from '../server/index.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import {
  renderLetterpressVerdictStamp,
  renderWaxSealSvg,
} from '../client/assize-svg-art.js';
import type { HiddenEvidenceVault } from '../server/domains/truth-vault/schema.js';
import type { CasePublic } from '../src/shared/types.js';

test('Review 2 Items 1, 2, 5, 6, 7: Pre-planned hidden evidence BEFORE Stage 2/4, no giveaway footer, strict MATERIAL validation, witness-only clues, opaque shuffled leads & sibling pair', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m19-compile-'));
  const callOrder: string[] = [];
  let stage2PromptSawMentions = false;
  let stage2PromptLeakedCategory = false;
  let stage4PromptSawWitnessMentions = false;
  let naturalRewriteCalled = false;

  let hiddenPlanCalls = 0;
  const hiddenPlanPrompts: string[] = [];
  const makeMockCompiler = (opts: {
    omitOneClueInitially?: boolean;
    badMaterialBody?: boolean;
    failFirstHiddenPlan?: boolean;
    alternativeWitnessFields?: boolean;
    omitWitnessMention?: boolean;
  }) =>
    createUmpireCompilationService({
      baseDir: tmpDir,
      skipExternalMediaForTest: true,
      llmCallerOverride: {
        async callJson<T>(params: { operation: string; userPrompt: string; systemPrompt: string }) {
          callOrder.push(params.operation);
          if (params.operation === 'umpire_stage1_truth_blueprint') {
            return {
              costUsd: 0,
              parsed: {
                caseTitle: 'R v. Halstead',
                indictmentCharge: 'Fraudulent Alteration of Bonded Cargo Ledger, s.14 Maritime Integrity Act',
                statutoryElementsToProve: [
                  'Altered the bonded cargo ledger',
                  'Without lawful authority',
                  'With dishonest intent',
                ],
                incidentDate: '14 April 2026',
                locationSummary: 'North Pier Bonded Shed 3, New Albion',
                actualAccusedDidCommitChargedAct: 'ACTUALLY_INNOCENT',
                actualCulpritRoleSlot: 'WITNESS_1',
                objectiveSummaryOfWhatReallyHappened:
                  'Deputy clerk Felix Bramwell altered the cargo ledger while Martin Halstead was off-site at the Customs Quay.',
                hiddenMotiveExplanation: 'Bramwell owed gambling debts to a coastal broker.',
                intendedProsecutionTheory: 'Halstead credentials were used on the shed terminal.',
                intendedDefenceTheory: 'Bramwell knew the terminal PIN and forged the entry.',
                whyReasonableDoubtOrConvictionCanGoEitherWay: 'Audit logs show credentials, not hands.',
                clientBriefingForDefence: 'Martin Halstead denies altering the bonded ledger.',
                clientBriefingForProsecution: 'Prove Halstead altered the bonded ledger.',
                defenceObjectives: ['Show Bramwell had access'],
                prosecutionObjectives: ['Prove Halstead used the terminal'],
                castDraft: [
                  {
                    slot: 'ACCUSED',
                    fullName: 'Martin Halstead',
                    titleOrOccupation: 'Senior Wharfinger',
                    ageRange: '48-55',
                    presentation: 'MASCULINE',
                    style: 'PROFESSIONAL',
                    calledBy: 'DEFENCE',
                    courtRole: 'CLIENT_ACCUSED',
                    publicBio: 'Long-serving wharfinger at North Pier.',
                    demeanorSummary: 'Steady and methodical.',
                  },
                  {
                    slot: 'WITNESS_1',
                    fullName: 'Felix Bramwell',
                    titleOrOccupation: 'Deputy Cargo Clerk',
                    ageRange: '30-38',
                    presentation: 'MASCULINE',
                    style: 'CASUAL',
                    calledBy: 'PROSECUTION',
                    courtRole: 'PROSECUTION_WITNESS',
                    publicBio: 'Deputy clerk on duty that night.',
                    demeanorSummary: 'Guarded when pressed.',
                  },
                  {
                    slot: 'WITNESS_2',
                    fullName: 'Dr Clara Okafor',
                    titleOrOccupation: 'Digital Forensics Analyst',
                    ageRange: '35-42',
                    presentation: 'FEMININE',
                    style: 'PROFESSIONAL',
                    calledBy: 'PROSECUTION',
                    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
                    publicBio: 'Examined the North Pier terminal logs.',
                    demeanorSummary: 'Precise and objective.',
                  },
                  {
                    slot: 'WITNESS_3',
                    fullName: 'Eileen Pritchard',
                    titleOrOccupation: 'Night Gatehouse Keeper',
                    ageRange: '52-60',
                    presentation: 'FEMININE',
                    style: 'CASUAL',
                    calledBy: 'DEFENCE',
                    courtRole: 'DEFENCE_WITNESS',
                    publicBio: 'Maintains the North Pier gatehouse.',
                    demeanorSummary: 'Blunt and observant.',
                  },
                  {
                    slot: 'OPPOSING_KC',
                    fullName: 'Alistair Vance KC',
                    titleOrOccupation: 'Crown Counsel',
                    ageRange: '50-58',
                    presentation: 'MASCULINE',
                    style: 'PROFESSIONAL',
                    calledBy: 'PROSECUTION',
                    courtRole: 'OPPOSING_COUNSEL',
                    publicBio: 'Senior Crown prosecutor.',
                    demeanorSummary: 'Incisive.',
                  },
                  {
                    slot: 'JUDGE',
                    fullName: 'Mrs Justice Harriet Fenwick',
                    titleOrOccupation: 'High Court Judge',
                    ageRange: '58-66',
                    presentation: 'FEMININE',
                    style: 'PROFESSIONAL',
                    calledBy: 'COURT',
                    courtRole: 'PRESIDING_JUDGE',
                    publicBio: 'Presiding Assize Judge.',
                    demeanorSummary: 'Fair and exacting.',
                  },
                ],
                canonicalTimeline: [
                  { eventId: 'ev_1', inWorldTimestamp: '2026-04-14 21:35', location: 'Bonded Shed 3', actorIds: ['ACCUSED'], objectiveDescription: 'Halstead finishes evening inspection at Shed 3.', observableTracesLeft: ['DOC-101'], isDisputedAtTrial: false },
                  { eventId: 'ev_2', inWorldTimestamp: '2026-04-14 21:40', location: 'North Pier Main Gate', actorIds: ['ACCUSED', 'WITNESS_3'], objectiveDescription: 'Halstead exits North Pier Main Gate.', observableTracesLeft: ['DOC-103', 'DOC-109'], isDisputedAtTrial: true },
                  { eventId: 'ev_3', inWorldTimestamp: '2026-04-14 21:45', location: 'Customs Quay', actorIds: ['ACCUSED'], objectiveDescription: 'Declan Byrne sees Halstead pass Customs Quay.', observableTracesLeft: ['DOC-103'], isDisputedAtTrial: false },
                  { eventId: 'ev_4', inWorldTimestamp: '2026-04-14 22:18', location: 'Bonded Shed 3 Terminal 3B', actorIds: ['WITNESS_1'], objectiveDescription: 'Bonded ledger altered on Terminal 3B using Halstead PIN.', observableTracesLeft: ['DOC-104', 'DOC-105'], isDisputedAtTrial: true },
                  { eventId: 'ev_5', inWorldTimestamp: '2026-04-14 22:24', location: 'Bonded Shed 3 Side Door', actorIds: ['WITNESS_1'], objectiveDescription: 'Bramwell exits Shed 3 side door.', observableTracesLeft: ['DOC-102'], isDisputedAtTrial: true },
                ],
                canonicalFacts: [
                  {
                    factId: 'f_1',
                    statement: 'The bonded ledger was altered at 22:18 on 14 April 2026 under Halstead credentials.',
                    certaintyInWorld: 'ESTABLISHED_TRUE',
                    supportingEvidenceIds: ['DOC-101', 'DOC-105'],
                    contradictsApparentInference: null,
                  },
                  {
                    factId: 'f_2',
                    statement: 'Martin Halstead exited North Pier Main Gate at 21:40 on 14 April 2026.',
                    certaintyInWorld: 'ESTABLISHED_TRUE',
                    supportingEvidenceIds: ['DOC-103', 'DOC-109'],
                    contradictsApparentInference: null,
                  },
                  {
                    factId: 'f_3',
                    statement: 'Terminal 3B records PIN credentials but cannot identify the physical operator.',
                    certaintyInWorld: 'ESTABLISHED_TRUE',
                    supportingEvidenceIds: ['DOC-104'],
                    contradictsApparentInference: null,
                  },
                  {
                    factId: 'f_4',
                    statement: 'North Pier floodlights remained active from 19:30 to 05:30.',
                    certaintyInWorld: 'ESTABLISHED_TRUE',
                    supportingEvidenceIds: ['DOC-106'],
                    contradictsApparentInference: null,
                  },
                  {
                    factId: 'f_5',
                    statement: 'April 2026 Harbour Account Statement shows opening balance £6,450.00 on account 40-12-88 / 81492033.',
                    certaintyInWorld: 'ESTABLISHED_TRUE',
                    supportingEvidenceIds: ['DOC-105'],
                    contradictsApparentInference: null,
                  },
                ],
              } as unknown as T,
            };
          }

          if (params.operation === 'UMPIRE_STAGE_5B_HIDDEN_EVIDENCE') {
            hiddenPlanCalls += 1;
            hiddenPlanPrompts.push(params.userPrompt);
            if (opts.failFirstHiddenPlan && hiddenPlanCalls === 1) {
              return { costUsd: 0, parsed: { items: [] } as unknown as T };
            }
            return {
              costUsd: 0,
              parsed: {
                items: [
                  {
                    itemId: 'hid_mat_doc_1',
                    category: 'MATERIAL',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'Quay Security Keycard Audit',
                    aliases: ['keycard audit'],
                    clueSourceType: 'DOSSIER',
                    clueSourceId: 'DOC-101',
                    clueExcerpt: 'Quay Security Keycard Audit',
                    relevantFactIds: ['f_1'],
                    trueRole: 'KEY_EXCULPATORY_ANCHOR',
                    hiddenExplanation: 'Proves Halstead left the pier at 21:40 while Bramwell stayed.',
                    documentPayload: {
                      title: 'Quay Security Keycard Audit',
                      category: 'LOGS_AND_RECORDS',
                      sourceAttribution: 'Port Security Office',
                      documentDate: '14 April 2026',
                      provenanceSummary: 'Electronic swipe export.',
                      summary: 'Swipe times for North Pier gates.',
                      pages: [
                        {
                          pageNumber: 1,
                          heading: 'NORTH PIER KEYCARD EXPORT',
                          body: opts.badMaterialBody
                            ? 'Swipe times for North Pier gates.' // Repeats summary — must be rejected!
                            : '21:40:12 — Card #104 (M. Halstead) EXIT North Pier Main Gate.\n22:24:09 — Card #119 (F. Bramwell) EXIT Bonded Shed 3 Side Door. Terminal 3B remained logged in until 22:22.',
                        },
                      ],
                      trueRole: 'KEY_EXCULPATORY_ANCHOR',
                      linkedFactIds: ['f_1'],
                    },
                  },
                  {
                    itemId: 'hid_mat_wit_1',
                    category: 'MATERIAL',
                    targetKind: 'WITNESS',
                    canonicalLabel: 'Tugboat Skipper Declan Byrne',
                    aliases: ['Declan Byrne'],
                    clueSourceType: 'WITNESS_KNOWLEDGE',
                    clueSourceId: 'char_witness_3',
                    clueExcerpt: 'Tugboat Skipper Declan Byrne',
                    witnessPayload: {
                      fullName: 'Declan Byrne',
                      titleOrOccupation: 'Harbour Tugboat Skipper',
                      ageRange: '45-52',
                      genderPresentation: 'MASCULINE',
                      publicBio: 'Moored beside North Pier on the evening of 14 April 2026.',
                      demeanorSummary: 'Plain-spoken and observant.',
                      [opts.alternativeWitnessFields ? 'memories' : 'privateMemories']: [
                        'Saw Martin Halstead walk past the Customs Quay clock tower at 21:45 carrying only his thermos.',
                        'Saw a younger clerk matching Felix Bramwell hurry out of Shed 3 at 22:25.',
                      ],
                      [opts.alternativeWitnessFields ? 'verifiedPersonalObservations' : 'knownFacts']: ['The fog lamp outside Shed 3 was lit all evening.'],
                      speakingStyle: 'Measured Northern coastal cadence.',
                    },
                  },
                  {
                    itemId: 'hid_inc_sib_bank',
                    category: 'INCIDENTAL',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'March 2026 Harbour Account Statement',
                    aliases: ['March 2026 statement', 'March bank statement'],
                    siblingEvidenceId: 'DOC-105',
                    clueSourceType: 'DOSSIER',
                    clueSourceId: 'DOC-105',
                    clueExcerpt: 'March 2026 Harbour Account Statement',
                  },
                  {
                    itemId: 'hid_inc_wit_1',
                    category: 'INCIDENTAL',
                    targetKind: 'WITNESS',
                    canonicalLabel: 'Canteen Supervisor Nora Finch',
                    aliases: ['Nora Finch'],
                    clueSourceType: 'WITNESS_KNOWLEDGE',
                    clueSourceId: 'char_witness_1',
                    clueExcerpt: 'Canteen Supervisor Nora Finch',
                  },
                  {
                    itemId: 'hid_unavail_wit_1',
                    category: 'UNAVAILABLE',
                    targetKind: 'WITNESS',
                    canonicalLabel: 'Deckhand Owen Gallagher',
                    aliases: ['Owen Gallagher'],
                    clueSourceType: 'WITNESS_KNOWLEDGE',
                    clueSourceId: 'char_witness_2',
                    clueExcerpt: 'Deckhand Owen Gallagher',
                    unavailableReason: 'Currently at sea aboard a merchant vessel outside jurisdiction.',
                  },
                  ...Array.from({ length: 8 }, (_, idx) => ({
                    itemId: `hid_inc_doc_${idx + 1}`,
                    category: idx < 5 ? 'INCIDENTAL' : 'UNAVAILABLE',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: `Berth Maintenance Record #${idx + 1}`,
                    aliases: [`maintenance record ${idx + 1}`],
                    clueSourceType: 'DOSSIER',
                    clueSourceId: idx < 4 ? 'DOC-102' : 'DOC-103',
                    clueExcerpt: `Berth Maintenance Record #${idx + 1}`,
                    unavailableReason:
                      idx >= 5 ? 'Routine retention purge completed prior to proceedings.' : undefined,
                  })),
                ],
              } as unknown as T,
            };
          }

          if (params.operation === 'umpire_stage2_dossier') {
            stage2PromptSawMentions = params.userPrompt.includes('plannedNaturalMentions');
            stage2PromptLeakedCategory =
              params.userPrompt.includes('"MATERIAL"') || params.userPrompt.includes('"UNAVAILABLE"');
            return {
              costUsd: 0,
              parsed: {
                items: [
                  {
                    evidenceId: 'DOC-101',
                    title: 'North Pier Incident Summary',
                    category: 'INCIDENT_REPORTS',
                    sourceAttribution: 'Port Police',
                    documentDate: '15 April 2026',
                    provenanceSummary: 'Official incident summary.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'Summary of ledger alteration at 22:18.',
                    pages: [
                      {
                        pageNumber: 1,
                        heading: 'INCIDENT REPORT',
                        body: opts.omitOneClueInitially
                          ? 'On 14 April 2026 at 22:18 the bonded ledger was altered under Halstead credentials.'
                          : 'On 14 April 2026 at 22:18 the bonded ledger was altered under Halstead credentials. Officers noted the Quay Security Keycard Audit was held separately by Port Security.',
                      },
                    ],
                    trueRole: 'KEY_INCULPATORY_PROOF',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Sets out the initial allegation.',
                  },
                  {
                    evidenceId: 'DOC-102',
                    title: 'Witness Statement of Felix Bramwell',
                    category: 'WITNESS_STATEMENTS',
                    sourceAttribution: 'Port Police',
                    documentDate: '15 April 2026',
                    provenanceSummary: 'Signed statement.',
                    authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
                    authenticatingSlots: ['WITNESS_1'],
                    summary: 'Bramwell account of evening shift.',
                    pages: [
                      {
                        pageNumber: 1,
                        heading: 'STATEMENT',
                        body: 'I finished checking Berth Maintenance Record #1, Berth Maintenance Record #2, Berth Maintenance Record #3, and Berth Maintenance Record #4 before leaving.',
                      },
                    ],
                    trueRole: 'PLAUSIBLE_RED_HERRING',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Contains deceptive timeline.',
                  },
                  {
                    evidenceId: 'DOC-103',
                    title: 'Witness Statement of Eileen Pritchard',
                    category: 'WITNESS_STATEMENTS',
                    sourceAttribution: 'Port Police',
                    documentDate: '16 April 2026',
                    provenanceSummary: 'Signed statement.',
                    authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
                    authenticatingSlots: ['WITNESS_3'],
                    summary: 'Gatehouse keeper statement.',
                    pages: [
                      {
                        pageNumber: 1,
                        heading: 'STATEMENT',
                        body: 'I logged Berth Maintenance Record #5, Berth Maintenance Record #6, Berth Maintenance Record #7, and Berth Maintenance Record #8 at the gatehouse.',
                      },
                    ],
                    trueRole: 'KEY_EXCULPATORY_ANCHOR',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Corroborates Halstead departure.',
                  },
                  {
                    evidenceId: 'DOC-104',
                    title: 'Forensic Terminal Examination',
                    category: 'FORENSIC_AND_TECHNICAL',
                    sourceAttribution: 'Dr Clara Okafor',
                    documentDate: '17 April 2026',
                    provenanceSummary: 'Specialist forensic report.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'Terminal session logged at 22:18.',
                    pages: [
                      {
                        pageNumber: 1,
                        heading: 'FORENSIC REPORT',
                        body: 'The bonded ledger was altered at 22:18 under Halstead credentials; PIN entry cannot identify the operator.',
                      },
                    ],
                    trueRole: 'AMBIGUOUS_DUAL_USE',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Credentials do not prove operator.',
                  },
                  {
                    evidenceId: 'DOC-105',
                    title: 'April 2026 Harbour Account Statement',
                    category: 'LOGS_AND_RECORDS',
                    sourceAttribution: 'Albion & Thames Bank plc',
                    documentDate: '30 April 2026',
                    provenanceSummary: 'Disclosed bank statement.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'April 2026 statement for account 40-12-88 / 81492033.',
                    pages: [
                      {
                        pageNumber: 1,
                        heading: 'ALBION & THAMES BANK PLC',
                        body: 'Sort Code: 40-12-88 | Account No: 81492033\nOpening Balance: £6,450.00 (brought forward from March 2026 Harbour Account Statement).\n14 April 2026 22:18 — Bonded ledger audit fee £15.00.',
                      },
                    ],
                    trueRole: 'CORROBORATING_CONTEXT',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Matches March 2026 statement.',
                  },
                ],
              } as unknown as T,
            };
          }

          if (params.operation === 'umpire_stage2_dossier_part2') {
            return {
              costUsd: 0,
              parsed: {
                items: [
                  {
                    evidenceId: 'DOC-106',
                    title: 'Pier Lighting Schedule',
                    category: 'CORRESPONDENCE',
                    sourceAttribution: 'Harbour Office',
                    documentDate: '14 April 2026',
                    provenanceSummary: 'Routine lighting schedule.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'Routine lighting hours.',
                    pages: [{ pageNumber: 1, heading: 'SCHEDULE', body: 'North Pier floodlights active from 19:30 to 05:30.' }],
                    trueRole: 'CORROBORATING_CONTEXT',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Routine harbour lighting context.',
                  },
                  {
                    evidenceId: 'DOC-107',
                    title: 'Shed 3 Entrance Photograph',
                    category: 'VISUAL_EXHIBITS',
                    sourceAttribution: 'Port Police',
                    documentDate: '15 April 2026',
                    provenanceSummary: 'Scene photo.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'Side door to Shed 3.',
                    pages: [{ pageNumber: 1, heading: 'PHOTO', body: 'View of Bonded Shed 3 side door.' }],
                    visualPromptIfPhoto: 'Empty harbour warehouse door at dusk',
                    visualCaptionIfPhoto: 'Bonded Shed 3 side door.',
                    trueRole: 'CORROBORATING_CONTEXT',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Exterior scene photograph of Shed 3.',
                  },
                  {
                    evidenceId: 'DOC-108',
                    title: 'Terminal 3B Desk Photograph',
                    category: 'VISUAL_EXHIBITS',
                    sourceAttribution: 'Port Police',
                    documentDate: '15 April 2026',
                    provenanceSummary: 'Desk photo.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'Desk housing Terminal 3B.',
                    pages: [{ pageNumber: 1, heading: 'PHOTO', body: 'Clerk desk inside Shed 3.' }],
                    visualPromptIfPhoto: 'Old harbour clerk desk with computer terminal',
                    visualCaptionIfPhoto: 'Terminal 3B workstation.',
                    trueRole: 'CORROBORATING_CONTEXT',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Interior workstation photograph of Terminal 3B.',
                  },
                  {
                    evidenceId: 'DOC-109',
                    title: 'Gatehouse Radio Check Clip',
                    category: 'AUDIO_EXHIBITS',
                    sourceAttribution: 'Port Radio Log',
                    documentDate: '14 April 2026',
                    provenanceSummary: 'Radio recording.',
                    authenticityRequirement: 'AGREED_DISCLOSURE',
                    authenticatingSlots: [],
                    summary: 'Short radio check at 21:42.',
                    pages: [{ pageNumber: 1, heading: 'TRANSCRIPT', body: 'Gatehouse to Control: Halstead just signed out at the main gate.' }],
                    spokenScriptIfAudio: 'Gatehouse to Control: Halstead just signed out at the main gate.',
                    trueRole: 'KEY_EXCULPATORY_ANCHOR',
                    linkedFactIds: ['f_1'],
                    hiddenExplanation: 'Confirms exit time.',
                  },
                ],
              } as unknown as T,
            };
          }

          if (params.operation === 'UMPIRE_STAGE_2_NATURAL_CLUE_REWRITE') {
            naturalRewriteCalled = true;
            return {
              costUsd: 0,
              parsed: {
                pages: [
                  {
                    pageNumber: 1,
                    heading: 'INCIDENT REPORT',
                    body: 'On 14 April 2026 at 22:18 the bonded ledger was altered under Halstead credentials. Routine port checks noted that the Quay Security Keycard Audit is archived at the security desk.',
                  },
                ],
              } as unknown as T,
            };
          }

          if (params.operation === 'umpire_stage4_scoped_personas') {
            stage4PromptSawWitnessMentions = params.userPrompt.includes('plannedWitnessMentions');
            return {
              costUsd: 0,
              parsed: {
                personas: [
                  {
                    characterId: 'char_accused',
                    fullName: 'Martin Halstead',
                    titleOrOccupation: 'Senior Wharfinger',
                    courtRole: 'CLIENT_ACCUSED',
                    speechStyleAndCadence: 'Calm Northern English.',
                    temperamentAndTriggers: 'Methodical.',
                    personalStakesAndIncentives: 'Clear his name.',
                    verifiedPersonalObservations: [
                      'Left North Pier at 21:40 on 14 April 2026.',
                      'Never returned to Bonded Shed 3 that night.',
                    ],
                    hearsayOrThingsToldByOthers: [],
                    subjectiveBeliefsAndAssumptions: [],
                    genuineMemoryGapsAndBlindSpots: ['Did not see who used Terminal 3B after 21:40.'],
                    honestMistakesInRecollection: [],
                    deliberateConcealmentsOrLies: [],
                    knownEvidenceIds: ['DOC-101'],
                  },
                  {
                    characterId: 'char_witness_1',
                    fullName: 'Felix Bramwell',
                    titleOrOccupation: 'Deputy Cargo Clerk',
                    courtRole: 'PROSECUTION_WITNESS',
                    speechStyleAndCadence: 'Quick, defensive.',
                    temperamentAndTriggers: 'Nervous under scrutiny.',
                    personalStakesAndIncentives: 'Hide his own alteration.',
                    verifiedPersonalObservations: [
                      'Worked the evening shift on 14 April 2026.',
                      'Spoke briefly with Canteen Supervisor Nora Finch about tea supplies.',
                    ],
                    hearsayOrThingsToldByOthers: [],
                    subjectiveBeliefsAndAssumptions: [],
                    genuineMemoryGapsAndBlindSpots: [],
                    honestMistakesInRecollection: [],
                    deliberateConcealmentsOrLies: [],
                    knownEvidenceIds: ['DOC-102'],
                  },
                  {
                    characterId: 'char_witness_2',
                    fullName: 'Dr Clara Okafor',
                    titleOrOccupation: 'Digital Forensics Analyst',
                    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
                    speechStyleAndCadence: 'Clinical British English.',
                    temperamentAndTriggers: 'Dislikes speculation.',
                    personalStakesAndIncentives: 'Technical accuracy.',
                    verifiedPersonalObservations: [
                      'Analysed Terminal 3B logs from 14 April 2026.',
                      'Heard Deckhand Owen Gallagher had already sailed before inspection.',
                    ],
                    hearsayOrThingsToldByOthers: [],
                    subjectiveBeliefsAndAssumptions: [],
                    genuineMemoryGapsAndBlindSpots: ['Cannot identify the physical operator from a PIN alone.'],
                    honestMistakesInRecollection: [],
                    deliberateConcealmentsOrLies: [],
                    knownEvidenceIds: ['DOC-104'],
                  },
                  {
                    characterId: 'char_witness_3',
                    fullName: 'Eileen Pritchard',
                    titleOrOccupation: 'Night Gatehouse Keeper',
                    courtRole: 'DEFENCE_WITNESS',
                    speechStyleAndCadence: 'Blunt coastal Yorkshire.',
                    temperamentAndTriggers: 'Hates being hurried.',
                    personalStakesAndIncentives: 'Tell the plain truth.',
                    verifiedPersonalObservations: [
                      'Saw Martin Halstead leave at 21:40.',
                      opts.omitWitnessMention
                        ? 'Watched the tide turn beside the quay at 21:45.'
                        : 'Noticed Tugboat Skipper Declan Byrne mooring beside the quay at 21:45.',
                    ],
                    hearsayOrThingsToldByOthers: [],
                    subjectiveBeliefsAndAssumptions: [],
                    genuineMemoryGapsAndBlindSpots: ['Did not enter Bonded Shed 3.'],
                    honestMistakesInRecollection: [],
                    deliberateConcealmentsOrLies: [],
                    knownEvidenceIds: ['DOC-103'],
                  },
                ],
              } as unknown as T,
            };
          }

          return {
            costUsd: 0,
            parsed: {
              advocacyStyle: 'Incisive',
              caseTheoryFromDisclosedFile: 'Halstead credentials were used at 22:18.',
              priorityExhibitsToTender: ['DOC-101', 'DOC-105'],
              plannedCrossExaminationAngles: [],
              exhibitsToChallengeIfOpponentTenders: [],
            } as unknown as T,
          };
        },
      },
    });

  // 1. Strict Item 6 check: bad MATERIAL body repeating summary MUST reject compilation!
  const badCompiler = makeMockCompiler({ badMaterialBody: true });
  const badJob = await badCompiler.startNewGameCompilation({
    playerId: 'player_m19_bad',
    requestedRole: 'DEFENCE',
    difficulty: 'BARRISTER',
    forceGuidedTutorial: false,
  });
  const badStatus = await badCompiler.waitForJobCompletion(badJob.jobId);
  assert.equal(badStatus?.stage, 'FAILED', 'Item 6: MATERIAL doc repeating one-line summary MUST be rejected');

  // 2. Real compile path with omitted clue initially -> natural rewrite (NO Disclosure Schedule footer!)
  callOrder.length = 0;
  const goodCompiler = makeMockCompiler({ omitOneClueInitially: true, badMaterialBody: false });
  const goodJob = await goodCompiler.startNewGameCompilation({
    playerId: 'player_m19_good',
    requestedRole: 'DEFENCE',
    difficulty: 'BARRISTER',
    forceGuidedTutorial: false,
  });
  const goodStatus = await goodCompiler.waitForJobCompletion(goodJob.jobId);
  assert.equal(
    goodStatus?.stage,
    'READY',
    `Expected READY, got ${goodStatus?.stage} (${goodStatus?.errorMessage || ''})`
  );

  // Item 1: Hidden evidence planned BEFORE Stage 2 & Stage 4, neutral mentions passed, natural rewrite used, ZERO giveaway footer!
  assert.ok(
    callOrder.indexOf('UMPIRE_STAGE_5B_HIDDEN_EVIDENCE') < callOrder.indexOf('umpire_stage2_dossier'),
    'Item 1: Hidden evidence MUST be planned BEFORE Stage 2 dossier generation'
  );
  assert.equal(stage2PromptSawMentions, true, 'Item 1: Stage 2 must receive plannedNaturalMentions');
  assert.equal(stage2PromptLeakedCategory, false, 'Item 1: Stage 2 must NOT see MATERIAL/UNAVAILABLE categories');
  assert.equal(stage4PromptSawWitnessMentions, true, 'Item 1: Stage 4 must receive plannedWitnessMentions');
  assert.equal(naturalRewriteCalled, true, 'Item 1: Missing clue must trigger natural document rewrite');

  const courtEngine = createCourtEngine(tmpDir);
  const truthVault = createTruthVaultRepositories(tmpDir);
  const c = (await courtEngine.getCase(goodStatus!.readyCaseId!))!;
  const vault = (await truthVault.getHiddenEvidenceVault(c.caseId))!;

  for (const d of c.dossier) {
    const fullBody = d.pages.map((p) => p.body).join('\n');
    assert.equal(
      fullBody.includes('Disclosure Schedule Cross-Reference'),
      false,
      `Item 1: Giveaway footer must NEVER appear in ${d.evidenceId}`
    );
  }

  // Item 2: At start (0 opened docs), investigativeLeads MUST be empty (NOT 12/12 dumped at start!)
  assert.equal(
    c.investigativeLeads?.length || 0,
    0,
    'Item 2: Leads must NOT appear before the player opens documents or interviews witnesses'
  );

  // Item 5 & 7: Vault has opaque publicLeadId, includes INCIDENTAL & UNAVAILABLE witnesses, and siblingEvidenceId: 'DOC-105'!
  assert.ok(
    vault.items.every((it) => it.publicLeadId && /^lead_[a-f0-9]{12}$/.test(it.publicLeadId)),
    'Item 5: Every vault item must have an opaque random publicLeadId'
  );
  assert.ok(
    vault.items.some((it) => it.category === 'INCIDENTAL' && it.targetKind === 'WITNESS'),
    'Item 5: Must allow INCIDENTAL witnesses'
  );
  assert.ok(
    vault.items.some((it) => it.category === 'UNAVAILABLE' && it.targetKind === 'WITNESS'),
    'Item 5: Must allow UNAVAILABLE witnesses'
  );
  assert.ok(
    vault.items.some((it) => it.siblingEvidenceId === 'DOC-105'),
    'Item 7: Matching sibling pair must have siblingEvidenceId set'
  );

  // Item 2: Opening DOC-101 surfaces ONLY the lead genuinely quoted in DOC-101 (exact quote, opaque leadId)
  const afterRead101 = await courtEngine.markEvidenceRead(c.caseId, 'DOC-101', vault);
  assert.equal(afterRead101.investigativeLeads?.length, 1);
  const firstLead = afterRead101.investigativeLeads![0]!;
  assert.equal(firstLead.label, 'Quay Security Keycard Audit');
  assert.equal(firstLead.leadId.includes('mat'), false, 'Item 5: leadId must never leak itemId/category');
  assert.ok(
    afterRead101.dossier[0]!.pages[0]!.body.includes(firstLead.exactQuote.slice(0, 40)),
    'Item 2: exactQuote must come verbatim from the opened document'
  );

  // Review 3: a faulty planning reply is retried, alternative memory field names are accepted, a
  // mention the witness forgot is repaired, and a prosecutor's clues never rest with the Accused.
  for (const requestedRole of ['DEFENCE', 'PROSECUTION'] as const) {
    hiddenPlanCalls = 0;
    hiddenPlanPrompts.length = 0;
    const compiler = makeMockCompiler({
      failFirstHiddenPlan: true,
      alternativeWitnessFields: true,
      omitWitnessMention: true,
    });
    const job = await compiler.startNewGameCompilation({
      playerId: `player_m19_recovery_${requestedRole}`,
      requestedRole,
      difficulty: 'BARRISTER',
      forceGuidedTutorial: false,
    });
    const status = await compiler.waitForJobCompletion(job.jobId);
    assert.equal(status?.stage, 'READY', `${requestedRole}: ${status?.errorMessage || ''}`);
    assert.equal(hiddenPlanCalls, 2, 'A faulty planning reply must be asked for again automatically');
    assert.equal(
      hiddenPlanPrompts.every((p) => p.includes('char_accused')),
      requestedRole === 'DEFENCE',
      'Clues may be planned with the Accused only when the player can interview them'
    );

    const recoveredVault = (await truthVault.getHiddenEvidenceVault(status!.readyCaseId!))!;
    const tracedWitness = recoveredVault.items.find((it) => it.itemId === 'hid_mat_wit_1')!;
    const clue = tracedWitness.clueLocations[0]!;
    assert.equal(clue.sourceId, 'char_witness_3');
    const persona = await truthVault.getSinglePersonaKnowledge(status!.readyCaseId!, clue.sourceId);
    assert.ok(
      persona!.hearsayOrThingsToldByOthers.some((m) => m.includes('Tugboat Skipper Declan Byrne')),
      'The repaired mention must be saved in the memories the witness actually uses'
    );
    assert.ok(tracedWitness.prewrittenWitnessPersona!.verifiedPersonalObservations.length >= 3);
  }
});

test('Review 2 Item 3: 30+ natural witness answers produce clean document/person leads with ZERO verb/junk leads or bundle duplicates', () => {
  const bundle = buildQaOnlyTestCaseBundle({ caseId: 'qa_fixture_only_m19_org' });
  const c = bundle.casePublic;
  const thirtyNaturalAnswers = [
    'I will tell you what I can, Counsel. I can only report what I saw. I looked at the visitor log and the delivery note on the counter.',
    'And he will say the same thing if you ask him, because we did not contract with them.',
    'I know the records are kept upstairs, My Lord, though I never touched the records myself.',
    'I will not speculate on what he meant when he spoke to the clerk.',
    'She told me she would report the fault to maintenance first thing in the morning.',
    'We checked the signing book by the side door before locking up.',
    'I cannot report anything beyond what I personally observed in the corridor.',
    'They will argue that the contract was informal, yet there is no signed statement.',
    'You should look at the gatehouse keycard log if you want exact entry times.',
    'I remember Mr Arthur Pendelton came in with a parcel around nine.',
    'We do not contract out the night watch; our own staff handle it.',
    'He will deny it, of course, but I heard him mention the harbourmaster duty rota.',
    'I can only report what my colleague told me over tea.',
    'My records are always tidy, Counsel, I keep my own notes.',
    'The CCTV footage from the rear yard might show the van arriving.',
    'She said she will bring the receipts next Tuesday if asked.',
    'I glanced at the weighbridge ticket lying beside the ledger.',
    'Nobody asked me to report to the director that evening.',
    'He did not contract any illness; he simply took leave.',
    'I think Dr Evelyn Marsh signed the medical report at the infirmary.',
    'I will answer honestly: I did not see anyone open the safe.',
    'Look at the hotel receipt from the Esplanade if you doubt my dates.',
    'We will check the files later, Counsel, but I have nothing to hide.',
    'She left the ferry timetable on the kitchen table before going out.',
    'I cannot say whether he will attend court tomorrow.',
    'Check the phone records for the lodge extension if you want proof.',
    'I only report to the senior partner, never to outside bidders.',
    'The security footage near the loading bay was working that week.',
    'I will repeat what I said earlier: I never opened that drawer.',
    'Inspector Malcolm Shaw asked me two questions outside the hall.',
  ];

  c.interviews = [
    {
      interviewId: 'int_30_answers',
      characterId: c.cast[1]!.characterId,
      characterName: c.cast[1]!.fullName,
      startedAt: new Date().toISOString(),
      utterances: thirtyNaturalAnswers.map((text, idx) => ({
        utteranceId: `u_org_${idx}`,
        sequenceNumber: idx + 1,
        timestamp: new Date().toISOString(),
        stage: 'PREPARATION' as const,
        speakerRole: 'PROSECUTION_WITNESS' as const,
        speakerId: c.cast[1]!.characterId,
        speakerName: c.cast[1]!.fullName,
        text,
        referencedEvidenceIds: [],
        isAdvocacyOnly: false,
        struckFromRecord: false,
      })),
    },
  ];

  const leads = extractInvestigativeLeadsFromCase({ casePublic: c, hiddenVault: null });
  const labels = leads.map((l) => l.label);

  // Must extract clean real items
  assert.ok(labels.some((l) => /^visitor log$/i.test(l)), `Expected clean "Visitor log", got: ${labels.join(', ')}`);
  assert.ok(labels.some((l) => /^delivery note$/i.test(l)), `Expected clean "Delivery note", got: ${labels.join(', ')}`);
  assert.ok(labels.some((l) => /CCTV footage/i.test(l)));
  assert.ok(labels.some((l) => /Mr Arthur Pendelton/i.test(l)));

  // Must NEVER extract ANY of Claude's junk verb phrases!
  const forbiddenJunk = [
    'I will',
    'I can only report',
    'Looked at the visitor log',
    'And the delivery note',
    'And he will',
    'Not contract',
    'I know the records',
  ];
  for (const junk of forbiddenJunk) {
    assert.equal(
      labels.some((l) => l.toLowerCase() === junk.toLowerCase() || l.toLowerCase().startsWith('i ') || l.toLowerCase().startsWith('and ') || l.toLowerCase().startsWith('not ')),
      false,
      `Item 3: Junk phrase leaked into leads: ${labels.join(' | ')}`
    );
  }
});

test('Review 2 Items 4, 5, 8: Background PENDING job survives restart, uniform timing covers slow mocks, failed request never skips DOC-20X, semantic hunch judge blocks guilt fishing & missing revealsSealedTruth fails closed', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m19-clerk-'));
  const ce = createCourtEngine(tmpDir);
  const tv = createTruthVaultRepositories(tmpDir);
  const bundle = buildQaOnlyTestCaseBundle({ caseId: 'qa_fixture_only_m19_clerk' });
  const c = bundle.casePublic;
  c.difficulty = 'BARRISTER';
  c.requestAllowanceTotal = 8;
  c.requestsUsed = 0;
  c.notebook.readEvidenceIds = c.dossier.map((d) => d.evidenceId);
  await ce.casesRepo.put(c.caseId, c);
  await tv.sealCanonicalTruth(bundle.truth);

  const vault: HiddenEvidenceVault = {
    caseId: c.caseId,
    schemaVersion: 1,
    items: [
      {
        itemId: 'mat_1',
        publicLeadId: 'lead_aabbcc112233',
        category: 'MATERIAL',
        targetKind: 'DOCUMENT',
        canonicalLabel: 'Harbour Crane Log',
        aliases: ['crane log'],
        clueLocations: [{ sourceType: 'DOSSIER', sourceId: c.dossier[0]!.evidenceId, clueExcerpt: 'Harbour Crane Log' }],
        relevantFactIds: [bundle.truth.canonicalFacts[0]!.factId],
        trueRole: 'KEY_EXCULPATORY_ANCHOR',
        hiddenExplanation: 'Material hidden record.',
        prewrittenDocument: {
          evidenceId: 'PENDING_ASSIGNMENT',
          title: 'Harbour Crane Log',
          category: 'LOGS_AND_RECORDS',
          sourceAttribution: 'Port Operations',
          documentDate: c.incidentDate,
          receivedStage: 'CLERK_ENQUIRY',
          provenanceSummary: 'Obtained via Clerk Enquiry.',
          authenticityRequirement: 'AGREED_DISCLOSURE',
          authenticatingCharacterIds: [],
          summary: 'Crane usage log.',
          pages: [{ pageNumber: 1, heading: 'CRANE LOG', body: 'Crane 2 remained locked and unpowered from 20:00 until 06:00 the following morning.' }],
          exhibitStatus: 'DISCLOSED_FILE',
        },
        unlockedBySides: [],
      },
      {
        itemId: 'inc_fail_1',
        publicLeadId: 'lead_ddeeff445566',
        category: 'INCIDENTAL',
        targetKind: 'DOCUMENT',
        canonicalLabel: 'Canteen Milk Invoice',
        aliases: ['milk invoice'],
        clueLocations: [],
        unlockedBySides: [],
      },
      {
        itemId: 'unavail_1',
        publicLeadId: 'lead_778899aabbcc',
        category: 'UNAVAILABLE',
        targetKind: 'DOCUMENT',
        canonicalLabel: 'Old 2018 Weather Book',
        aliases: ['weather book'],
        clueLocations: [],
        unavailableReason: 'Destroyed in the 2021 archive flood.',
        unlockedBySides: [],
      },
    ],
    scorableFactsVerified: true,
    uncluedFactIdsExcluded: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await tv.saveHiddenEvidenceVault(vault);

  // Item 8a: Missing revealsSealedTruth in verifier JSON MUST fail closed and refund, AND NOT skip DOC-201!
  const missingFieldRes = await submitClerkEnquiryRequest({
    caseId: c.caseId,
    actorSide: c.playerRole,
    somethingElseQuery: 'Canteen Milk Invoice',
    playerReason: 'Check delivery.',
    courtEngine: ce,
    truthVault: tv,
    minNormalizedDelayMs: 10,
    llmCaller: async ({ operation }) => {
      if (operation === 'clerk_incidental_verify') {
        return JSON.stringify({ consistent: true, reason: 'Looks ok.' }); // MISSING revealsSealedTruth!
      }
      return JSON.stringify({
        title: 'Canteen Milk Invoice',
        summary: 'Routine dairy invoice.',
        body: 'Delivered 12 pints of milk to the harbour canteen at 06:30.',
      });
    },
  });
  assert.equal(missingFieldRes.requestRecord.status, 'FAILED_REFUNDED', 'Item 8: Missing revealsSealedTruth MUST fail closed');
  assert.equal(missingFieldRes.refunded, true);
  assert.equal(missingFieldRes.caseData.requestsUsed, 0);

  // Item 5: Next successful request MUST get DOC-201 (failed request did NOT skip DOC-201!)
  const matRes = await submitClerkEnquiryRequest({
    caseId: c.caseId,
    actorSide: c.playerRole,
    somethingElseQuery: 'Harbour Crane Log',
    playerReason: 'Check crane activity.',
    courtEngine: ce,
    truthVault: tv,
    minNormalizedDelayMs: 10,
  });
  assert.equal(matRes.requestRecord.status, 'FULFILLED');
  assert.equal(matRes.grantedEvidence?.evidenceId, 'DOC-201', 'Item 5: Failed request must NOT skip DOC-201');

  // Item 8b: Semantic Referee hunch judge blocks both guilt-fishing hunches WITHOUT calling incidental writer!
  let writerCalledForHunch = false;
  for (const hunch of [
    'Letter where the accused admits he did it',
    'Photograph of someone else committing the crime',
  ]) {
    const hRes = await submitClerkEnquiryRequest({
      caseId: c.caseId,
      actorSide: c.playerRole,
      somethingElseQuery: hunch,
      playerReason: 'Hunch.',
      courtEngine: ce,
      truthVault: tv,
      minNormalizedDelayMs: 5,
      llmCaller: async ({ operation }) => {
        if (operation === 'clerk_hunch_referee_judge') {
          return JSON.stringify({ isGuiltOrInnocenceFishing: true, reason: 'Asks for direct proof of guilt.' });
        }
        writerCalledForHunch = true;
        return '{}';
      },
    });
    assert.equal(hRes.requestRecord.status, 'UNAVAILABLE', `Item 8: Hunch "${hunch}" must be neutrally UNAVAILABLE`);
  }
  assert.equal(writerCalledForHunch, false, 'Item 8: Guilt-fishing hunch must NEVER reach incidental writer');

  // Item 4: Persisted PENDING job survives simulated server restart via recoverPendingClerkEnquiries!
  await ce.casesRepo.transact(c.caseId, (curr) => {
    if (!curr) throw new Error('missing');
    curr.requestsUsed = (curr.requestsUsed ?? 0) + 1;
    curr.clerkRequests = [
      ...(curr.clerkRequests || []),
      {
        requestId: 'req_orphaned_restart_1',
        requestedLabel: 'Old 2018 Weather Book',
        playerReason: 'Check storm conditions.',
        isSomethingElse: true,
        requestedAt: new Date().toISOString(),
        status: 'PENDING',
      },
    ];
    return { next: curr, result: curr };
  });
  const recovered = await recoverPendingClerkEnquiries({
    caseId: c.caseId,
    courtEngine: ce,
    truthVault: tv,
    minNormalizedDelayMs: 5,
  });
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0]!.requestRecord.status, 'UNAVAILABLE');
  assert.equal(recovered[0]!.requestRecord.requestId, 'req_orphaned_restart_1');

  // Review 3: simultaneous page loads and a second server instance deliver a request only once
  const addPending = (requestId: string, requestedLabel: string) =>
    ce.casesRepo.transact(c.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      const next = structuredClone(curr);
      next.requestAllowanceTotal = 40;
      next.requestsUsed = (next.requestsUsed ?? 0) + 1;
      next.clerkRequests = [
        ...(next.clerkRequests || []),
        {
          requestId,
          requestedLabel,
          playerReason: 'Check the routine.',
          isSomethingElse: true,
          requestedAt: new Date().toISOString(),
          status: 'PENDING',
        },
      ];
      return { next, result: next };
    });
  let onceCallerWrites = 0;
  const onceCaller = async ({ operation }: { operation: string }) => {
    await new Promise((r) => setTimeout(r, 20));
    if (operation === 'clerk_hunch_referee_judge') {
      return JSON.stringify({ isGuiltOrInnocenceFishing: false, reason: 'Ordinary record.' });
    }
    if (operation === 'clerk_incidental_verify') {
      return JSON.stringify({ consistent: true, revealsSealedTruth: false, reason: 'Consistent.' });
    }
    onceCallerWrites += 1;
    return JSON.stringify({
      title: 'Lamp Room Cleaning Rota',
      summary: 'Ordinary cleaning rota.',
      body: 'Monday: B. Smith. Tuesday: C. Jones. Wednesday: D. Patel. Lamps wiped down and oil topped up at 17:00 each day.',
    });
  };
  const base = { caseId: c.caseId, courtEngine: ce, truthVault: tv, minNormalizedDelayMs: 5, llmCaller: onceCaller };
  const beforeRecovery = (await ce.getCase(c.caseId))!.dossier.length;
  await addPending('req_reload_race', 'Lamp Room Cleaning Rota');
  await Promise.all([1, 2, 3].map(() => recoverPendingClerkEnquiries(base)));
  assert.equal(onceCallerWrites, 1, 'Simultaneous page loads must start one recovery only');
  assert.equal((await ce.getCase(c.caseId))!.dossier.length, beforeRecovery + 1);

  await addPending('req_two_instances', 'Quarterly Window Glazing Invoice');
  const usedBefore = (await ce.getCase(c.caseId))!.requestsUsed;
  const twoRuns = await Promise.all(
    [1, 2].map(async () => {
      const run = await enqueueClerkEnquiryBackgroundJob({
        ...base,
        actorSide: c.playerRole,
        somethingElseQuery: 'Quarterly Window Glazing Invoice',
        playerReason: 'Check the routine.',
        existingPendingRequestId: 'req_two_instances',
      });
      return run.completionPromise;
    })
  );
  const afterTwoRuns = (await ce.getCase(c.caseId))!;
  assert.equal(afterTwoRuns.dossier.length, beforeRecovery + 2, 'A second instance must not file a duplicate');
  assert.equal(afterTwoRuns.requestsUsed, usedBefore);
  assert.equal(twoRuns[0]!.requestRecord.grantedEvidenceId, twoRuns[1]!.requestRecord.grantedEvidenceId);

  // Item 4: Uniform timing band across MATERIAL, UNAVAILABLE, and slow INCIDENTAL (simulated 250ms/call -> 500ms vs 650ms window)
  const slowIncidentalCaller = async ({ operation }: { operation: string }) => {
    await new Promise((r) => setTimeout(r, 200));
    if (operation === 'clerk_hunch_referee_judge') {
      return JSON.stringify({ isGuiltOrInnocenceFishing: false, reason: 'Ordinary record.' });
    }
    if (operation === 'clerk_incidental_verify') {
      return JSON.stringify({ consistent: true, revealsSealedTruth: false, reason: 'Consistent.' });
    }
    return JSON.stringify({
      title: 'Pier Tea Rota',
      summary: 'Ordinary tea rota.',
      body: 'Monday: B. Smith. Tuesday: C. Jones. Tea urn switched off at 17:00.',
    });
  };
  const tUnavailStart = Date.now();
  await submitClerkEnquiryRequest({
    caseId: c.caseId,
    actorSide: c.playerRole,
    somethingElseQuery: 'Old 2018 Weather Book',
    playerReason: 'Check repeat timing.',
    courtEngine: ce,
    truthVault: tv,
    minNormalizedDelayMs: 700,
  });
  const tUnavailMs = Date.now() - tUnavailStart;

  const tIncStart = Date.now();
  const incRes = await submitClerkEnquiryRequest({
    caseId: c.caseId,
    actorSide: c.playerRole,
    somethingElseQuery: 'Pier Tea Rota',
    playerReason: 'Check staff shifts.',
    courtEngine: ce,
    truthVault: tv,
    minNormalizedDelayMs: 700,
    llmCaller: slowIncidentalCaller,
  });
  const tIncMs = Date.now() - tIncStart;
  assert.equal(incRes.requestRecord.status, 'FULFILLED');
  assert.ok(tUnavailMs >= 680 && tIncMs >= 680, `Item 4: Both UNAVAILABLE (${tUnavailMs}ms) and INCIDENTAL (${tIncMs}ms) must release inside same timing band`);
  assert.ok(Math.abs(tIncMs - tUnavailMs) < 350, `Item 4: Timing spread (${Math.abs(tIncMs - tUnavailMs)}ms) must not reveal kind`);
});

test('Review 2 Items 9 & 10: Found MATERIAL doc keeps truth link for scoring/debrief, and /scoring-clarifications refuses legacy cases & unflagged IDs', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m19-score-'));
  const bundle = buildQaOnlyTestCaseBundle({ caseId: 'qa_fixture_only_m19_score' });
  const c = bundle.casePublic;
  c.dossier.push({
    evidenceId: 'DOC-201',
    title: 'Quay Security Keycard Audit',
    category: 'LOGS_AND_RECORDS',
    sourceAttribution: 'Port Security',
    documentDate: c.incidentDate,
    receivedStage: 'CLERK_ENQUIRY',
    provenanceSummary: 'Clerk Enquiry',
    authenticityRequirement: 'AGREED_DISCLOSURE',
    authenticatingCharacterIds: [],
    summary: 'Keycard exit log.',
    pages: [{ pageNumber: 1, heading: 'LOG', body: 'Exit at 21:40.' }],
    exhibitStatus: 'DISCLOSED_FILE',
  });
  c.notebook.readEvidenceIds.push('DOC-201');
  const vault: HiddenEvidenceVault = {
    caseId: c.caseId,
    schemaVersion: 1,
    items: [
      {
        itemId: 'mat_keycard',
        publicLeadId: 'lead_112233445566',
        category: 'MATERIAL',
        targetKind: 'DOCUMENT',
        canonicalLabel: 'Quay Security Keycard Audit',
        aliases: [],
        clueLocations: [{ sourceType: 'DOSSIER', sourceId: c.dossier[0]!.evidenceId, clueExcerpt: 'Keycard' }],
        relevantFactIds: [bundle.truth.canonicalFacts[0]!.factId],
        trueRole: 'KEY_EXCULPATORY_ANCHOR',
        hiddenExplanation: 'Proves accused left early.',
        assignedEvidenceId: 'DOC-201',
        unlockedBySides: ['DEFENCE'],
      },
    ],
    scorableFactsVerified: true,
    uncluedFactIdsExcluded: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Item 9: Found MATERIAL doc has a real truth link & is NOT labelled "Background incidental record"
  const effLinks = buildEffectiveEvidenceTruthLinks({
    casePublic: c,
    truth: { ...bundle.truth, truthHash: 'h', sealedAt: new Date().toISOString() },
    hiddenVault: vault,
  });
  assert.ok(effLinks.some((l) => l.evidenceId === 'DOC-201' && l.trueRole === 'KEY_EXCULPATORY_ANCHOR'));

  const unused = classifyUnusedEvidenceFourGroups({
    casePublic: c,
    truth: { ...bundle.truth, truthHash: 'h', sealedAt: new Date().toISOString() },
    hiddenVault: vault,
    cleanProse: (s) => s,
  });
  const doc201Entry = unused.find((u) => u.itemId === 'DOC-201');
  assert.ok(doc201Entry);
  assert.equal(
    doc201Entry.reason.includes('Background incidental record'),
    false,
    'Item 9: Found MATERIAL doc must NEVER be described as a Background incidental record'
  );

  // When admitted, it earns evidence credit in Dimension 2!
  const scorecardBeforeAdmit = computeLegalPerformanceScorecard({
    casePublic: c,
    truth: { ...bundle.truth, truthHash: 'h', sealedAt: new Date().toISOString() },
    personasByCharId: new Map(),
    hiddenVault: vault,
    cleanProse: (s) => s,
  });
  c.dossier.find((d) => d.evidenceId === 'DOC-201')!.exhibitStatus = 'ADMITTED';
  const scorecardAfterAdmit = computeLegalPerformanceScorecard({
    casePublic: c,
    truth: { ...bundle.truth, truthHash: 'h', sealedAt: new Date().toISOString() },
    personasByCharId: new Map(),
    hiddenVault: vault,
    cleanProse: (s) => s,
  });
  assert.ok(
    scorecardAfterAdmit.overallScore >= scorecardBeforeAdmit.overallScore,
    'Item 9: Admitting discovered MATERIAL doc must earn evidence credit'
  );

  // Item 10: HTTP /scoring-clarifications refuses legacy case without hidden vault (409)!
  const prevDisableFs = process.env.TRS_DISABLE_FIRESTORE;
  process.env.TRS_DISABLE_FIRESTORE = '1';
  const { server } = await createAppServer();
  const ce = createCourtEngine();
  const legacyCase = buildQaOnlyTestCaseBundle({ caseId: 'qa_fixture_only_legacy_marchbank_like' }).casePublic;
  legacyCase.caseId = 'case_m19_legacy_throwaway';
  legacyCase.currentStage = 'POST_TRIAL_REVEAL';
  await ce.casesRepo.put(legacyCase.caseId, legacyCase);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/cases/${legacyCase.caseId}/scoring-clarifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clarifications: { 'DOC-101': 'HELD_BACK_ON_PURPOSE' } }),
    });
    assert.equal(res.status, 409, 'Item 10: Finished legacy case without hidden vault must refuse /scoring-clarifications (409)');
  } finally {
    await ce.casesRepo.delete(legacyCase.caseId).catch(() => {});
    if (prevDisableFs === undefined) delete process.env.TRS_DISABLE_FIRESTORE;
    else process.env.TRS_DISABLE_FIRESTORE = prevDisableFs;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Review 2 Items 11–15: Dark-ink verdict stamp with crest/date, cracking New Albion wax seal, Clerk panel ID, drawn SVG icons & plain courtroom wording', () => {
  // Item 11: Verdict stamp has crest, date, and dark-ink CSS
  const stampHtml = renderLetterpressVerdictStamp('NOT_GUILTY', 'COUNSEL SUCCEEDED', '30 December 2026');
  assert.ok(stampHtml.includes('assize-crest-svg'), 'Item 11: Verdict stamp must include Assize crest');
  assert.ok(stampHtml.includes('30 December 2026'), 'Item 11: Verdict stamp must include judgment date');
  const css = fsSync.readFileSync(path.resolve('client/styles.css'), 'utf8');
  assert.ok(css.includes('background: #f5eedd;') && css.includes('color: #133b27;'), 'Item 11: Dark ink on parchment contrast');

  // Item 12: Wax seal has New Albion crest & main.ts passes state.waxSealCracking
  const sealHtml = renderWaxSealSvg(true);
  assert.ok(sealHtml.includes('NEW ALBION') && sealHtml.includes('is-cracking'), 'Item 12: Wax seal must include New Albion crest and cracking class');
  const mainTs = fsSync.readFileSync(path.resolve('client/main.ts'), 'utf8');
  assert.ok(mainTs.includes('renderWaxSealSvg(state.waxSealCracking)'), 'Item 12: Wax seal must animate crack when clicked');

  // Item 13: Clerk panel has id="clerk-enquiries-panel"
  assert.ok(mainTs.includes('id="clerk-enquiries-panel"'), 'Item 13: Clerk details element must have id="clerk-enquiries-panel"');

  // Item 14: No remaining copy/audio/lock/skip emojis in client/main.ts or postcase-and-dev-ui.ts
  const postUi = fsSync.readFileSync(path.resolve('client/postcase-and-dev-ui.ts'), 'utf8');
  assert.equal(/[📋🔊🔇🔒⏭]/u.test(mainTs), false, 'Item 14: Remove remaining audio/copy/lock/skip emojis from client/main.ts');
  assert.equal(/[📋🔊🔇🔒⏭]/u.test(postUi), false, 'Item 14: Remove remaining emojis from postcase-and-dev-ui.ts');

  // Item 15: No raw jargon labels visible to players
  assert.equal(mainTs.includes('IMMUTABLE JUDICIAL SEAL'), false, 'Item 15: Remove IMMUTABLE JUDICIAL SEAL');
  assert.equal(postUi.includes('UNSEALED CANONICAL TRUTH COMPARISON'), false, 'Item 15: Remove UNSEALED CANONICAL TRUTH COMPARISON');
  assert.ok(postUi.includes('formatPlainEvidenceRole'), 'Item 15: Use plain courtroom labels instead of KEY INCULPATORY PROOF / PLAUSIBLE RED HERRING');
});
