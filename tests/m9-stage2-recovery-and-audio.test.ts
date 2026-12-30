/**
 * THE RECORD STANDS — M9 Mobile Playtest Bug-Fix Verification Suite
 *
 * Verifies both reproducible mobile playtest issues with minimal API expenditure:
 * 1. M9.1 ($0.00 deterministic): Stage 2 split sub-batch checkpointing (DOC-101..105 + DOC-106..109)
 *    and bounded automatic recovery — proves transient malformed-JSON / truncation failures in Stage 2
 *    recover automatically (or resume via retryFailedJob) WITHOUT regenerating verified Stage 1 or Stage 2A!
 * 2. M9.2 (<$0.003 Fish s3-pro): Chief Clerk audio clip synthesis via Fish `s3-pro`, MP3 frame validity,
 *    HTTP 200 + HTTP 206 byte-range streaming (`Content-Type: audio/mpeg`, `Accept-Ranges: bytes`),
 *    and HTTP 404 (never SPA HTML) on missing `/generated-assets/*`.
 * 3. M9.3 (~$0.20 Anthropic + <$0.01 Fish, $0.00 OpenAI): One complete live `FISH_CLAUDE` case compilation
 *    from Stage 1 through Stage 6 (`READY`) verifying native Claude `json_schema` Structured Outputs,
 *    9-item dossier (`DOC-101..DOC-109`), Fish `s3-pro` audio exhibit & Chief Clerk greeting,
 *    and Blind Judge isolation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { createUmpireCompilationService } from '../server/domains/umpire/compiler.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { buildJudgeSessionInput } from '../server/domains/projections/case-projections.js';
import { validateCompiledCasePackage } from '../server/domains/umpire/validator.js';
import { synthesizeSpokenClip } from '../server/domains/umpire/media-pipeline.js';
import { DomainRepository } from '../server/storage/store.js';
import { createAppServer } from '../server/index.js';
import type { CasePublic } from '../src/shared/types.js';

function buildValidMockBlueprint() {
  return {
    caseTitle: 'R v. Hatherley Wharf Ledger',
    indictmentCharge: 'Falsification of Bonded Customs Manifest contrary to s.14 Harbour Act',
    statutoryElementsToProve: [
      'Intentional alteration of an official bonded manifest entry',
      'Knowledge that the altered manifest misrepresented cargo clearance',
    ],
    incidentDate: '14 November 2026',
    locationSummary: 'Berth 7 Customs Clearing Office, Port of New Albion',
    actualAccusedDidCommitChargedAct: 'ACTUALLY_INNOCENT',
    actualCulpritRoleSlot: 'WITNESS_1',
    objectiveSummaryOfWhatReallyHappened:
      'At 21:10 on 14 November 2026, night clerk Arthur Pendelton left his workstation unlocked for twelve minutes to inspect Seal 44B on the quay; supervisor Clara Vane entered and amended the manifest under his active terminal session.',
    hiddenMotiveExplanation:
      'Clara Vane concealed an unauthorized late clearance fee waiver she had promised to a shipping agent.',
    intendedProsecutionTheory:
      'The manifest edit carries Arthur Pendelton’s authenticated terminal token and passkey login.',
    intendedDefenceTheory:
      'Quay gate telemetry places Arthur Pendelton outside on Berth 7 while the unlocked terminal was used.',
    whyReasonableDoubtOrConvictionCanGoEitherWay:
      'Turns on whether Defence authenticates and admits the quay turnstile telemetry and exposes the supervisor’s corridor swipe.',
    clientBriefingForDefence:
      'Your client Arthur Pendelton insists he was checking container seals on the rain-swept quay when the manifest was altered.',
    clientBriefingForProsecution:
      'The Crown relies on the authenticated terminal audit trail bearing the accused clerk’s personal token.',
    defenceObjectives: ['Compare terminal edit timestamp against Berth 7 turnstile swipe'],
    prosecutionObjectives: ['Establish exclusive custody of the clerk passkey'],
    castDraft: [
      {
        slot: 'ACCUSED',
        fullName: 'Arthur Pendelton',
        titleOrOccupation: 'Bonded Night Clerk',
        ageRange: '31-36',
        presentation: 'MASCULINE',
        style: 'CASUAL',
        calledBy: 'DEFENCE',
        courtRole: 'CLIENT_ACCUSED',
        publicBio: 'Six years service at Port of New Albion.',
        demeanorSummary: 'Anxious and meticulous.',
      },
      {
        slot: 'WITNESS_1',
        fullName: 'Clara Vane',
        titleOrOccupation: 'Senior Shift Supervisor',
        ageRange: '42-47',
        presentation: 'FEMININE',
        style: 'PROFESSIONAL',
        calledBy: 'PROSECUTION',
        courtRole: 'PROSECUTION_WITNESS',
        publicBio: 'Supervises night customs clearance.',
        demeanorSummary: 'Composed and authoritative.',
      },
      {
        slot: 'WITNESS_2',
        fullName: 'Gareth Moss',
        titleOrOccupation: 'Port Systems Auditor',
        ageRange: '36-41',
        presentation: 'MASCULINE',
        style: 'PROFESSIONAL',
        calledBy: 'PROSECUTION',
        courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
        publicBio: 'Maintains harbour mainframe logs.',
        demeanorSummary: 'Precise and literal.',
      },
      {
        slot: 'WITNESS_3',
        fullName: 'Miriam Cole',
        titleOrOccupation: 'Quay Gate Watchkeeper',
        ageRange: '50-55',
        presentation: 'FEMININE',
        style: 'CASUAL',
        calledBy: 'DEFENCE',
        courtRole: 'DEFENCE_WITNESS',
        publicBio: 'Staffs the Berth 7 weather shelter.',
        demeanorSummary: 'Direct and observant.',
      },
      {
        slot: 'OPPOSING_KC',
        fullName: 'Harriet Thorne KC',
        titleOrOccupation: 'Senior Crown Counsel',
        ageRange: '48-53',
        presentation: 'FEMININE',
        style: 'PROFESSIONAL',
        calledBy: 'NONE',
        courtRole: 'OPPOSING_COUNSEL',
        publicBio: 'Experienced commercial fraud prosecutor.',
        demeanorSummary: 'Incisive and formal.',
      },
      {
        slot: 'JUDGE',
        fullName: 'Mr Justice Aldridge',
        titleOrOccupation: 'Presiding Assize Judge',
        ageRange: '60-65',
        presentation: 'MASCULINE',
        style: 'PROFESSIONAL',
        calledBy: 'COURT',
        courtRole: 'PRESIDING_JUDGE',
        publicBio: 'High Court of Assize bench.',
        demeanorSummary: 'Measured and exacting.',
      },
    ],
    canonicalTimeline: [
      {
        eventId: 'te_1',
        inWorldTimestamp: '20:45',
        location: 'Clearing Office',
        actorIds: ['ACCUSED'],
        objectiveDescription: 'Arthur logs onto Terminal 3 with his token.',
        observableTracesLeft: ['Mainframe login entry'],
        isDisputedAtTrial: false,
      },
      {
        eventId: 'te_2',
        inWorldTimestamp: '21:10',
        location: 'Berth 7 Turnstile',
        actorIds: ['ACCUSED', 'WITNESS_3'],
        objectiveDescription: 'Arthur swipes out onto the quay to inspect Seal 44B.',
        observableTracesLeft: ['Turnstile log', 'Watchkeeper sighting'],
        isDisputedAtTrial: true,
      },
      {
        eventId: 'te_3',
        inWorldTimestamp: '21:14',
        location: 'Clearing Office',
        actorIds: ['WITNESS_1'],
        objectiveDescription: 'Clara Vane enters office and edits manifest on unlocked Terminal 3.',
        observableTracesLeft: ['Corridor badge swipe', 'Manifest delta'],
        isDisputedAtTrial: true,
      },
      {
        eventId: 'te_4',
        inWorldTimestamp: '21:22',
        location: 'Clearing Office',
        actorIds: ['ACCUSED'],
        objectiveDescription: 'Arthur returns from quay and locks terminal.',
        observableTracesLeft: ['Session lock entry'],
        isDisputedAtTrial: false,
      },
      {
        eventId: 'te_5',
        inWorldTimestamp: '07:30',
        location: 'Customs Audit Desk',
        actorIds: ['WITNESS_2'],
        objectiveDescription: 'Morning audit flags altered manifest entry.',
        observableTracesLeft: ['Exception report'],
        isDisputedAtTrial: false,
      },
    ],
    canonicalFacts: [
      {
        factId: 'f_1',
        statement: 'Terminal 3 idle auto-lock timer was set to 20 minutes.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
      },
      {
        factId: 'f_2',
        statement: 'Berth 7 turnstile recorded Arthur exiting to the quay at 21:10.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
      },
      {
        factId: 'f_3',
        statement: 'Corridor reader logged Clara Vane entering the office wing at 21:12.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
      },
      {
        factId: 'f_4',
        statement: 'Manifest edit was committed at 21:14:09.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
      },
      {
        factId: 'f_5',
        statement: 'Arthur paid off an overdue dental bill two days earlier from savings.',
        certaintyInWorld: 'ESTABLISHED_TRUE',
      },
    ],
  };
}

test('M9.1 — Stage 2 split sub-batches & bounded automatic recovery preserve Stage 1 and Stage 2A without regeneration ($0.00)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m9-recovery-'));
  try {
    const callCounts: Record<string, number> = {};
    const seenPromptsB: string[] = [];

    // Scenario A: Stage 2B fails twice with malformed JSON / truncation, then succeeds on Attempt 3 automatically!
    const svcAutoRecover = createUmpireCompilationService({
      baseDir: tmpDir,
      skipExternalMediaForTest: true,
      llmCallerOverride: {
        async callJson<T>(params: { operation: string; systemPrompt: string }) {
          callCounts[params.operation] = (callCounts[params.operation] || 0) + 1;

          if (params.operation === 'umpire_stage1_truth_blueprint') {
            return { costUsd: 0.01, parsed: buildValidMockBlueprint() as unknown as T };
          }

          if (params.operation === 'umpire_stage2_dossier') {
            // Return 5 items (DOC-101..DOC-105) so Sub-Batch 2B is exercised!
            const partA = [
              {
                evidenceId: 'DOC-101',
                title: 'Harbour Inspectorate Incident Report',
                category: 'INCIDENT_REPORTS',
                sourceAttribution: 'Port Inspectorate',
                documentDate: '15 Nov 2026',
                provenanceSummary: 'Filed following morning customs audit.',
                authenticityRequirement: 'AGREED_DISCLOSURE',
                authenticatingSlots: [],
                summary: 'Summarizes manifest discrepancy on Terminal 3 at 21:14.',
                pages: [{ pageNumber: 1, heading: 'Summary', body: 'Official incident report recording manifest amendment at 21:14:09 under token AP-09.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: null,
                trueRole: 'KEY_INCULPATORY_PROOF',
                linkedFactIds: ['f_4'],
                hiddenExplanation: 'Links terminal session to edit timestamp.',
              },
              {
                evidenceId: 'DOC-102',
                title: 'Witness Statement of Clara Vane',
                category: 'WITNESS_STATEMENTS',
                sourceAttribution: 'Port Constabulary',
                documentDate: '15 Nov 2026',
                provenanceSummary: 'Signed witness statement.',
                authenticityRequirement: 'AGREED_DISCLOSURE',
                authenticatingSlots: ['WITNESS_1'],
                summary: 'Supervisor states she remained in the mezzanine breakroom from 21:00 to 21:30.',
                pages: [{ pageNumber: 1, heading: 'Statement', body: 'I remained in the upstairs breakroom reviewing rosters between 21:00 and 21:30 and never entered the clearing wing.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: null,
                trueRole: 'CORROBORATING_CONTEXT',
                linkedFactIds: ['f_3'],
                hiddenExplanation: 'Contradicted by corridor swipe.',
              },
              {
                evidenceId: 'DOC-103',
                title: 'Witness Statement of Miriam Cole',
                category: 'WITNESS_STATEMENTS',
                sourceAttribution: 'Defence Solicitor Note',
                documentDate: '16 Nov 2026',
                provenanceSummary: 'Recorded at Berth 7 gatehouse.',
                authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
                authenticatingSlots: ['WITNESS_3'],
                summary: 'Gate watchkeeper recalls clerk checking container seals in heavy rain around 21:12.',
                pages: [{ pageNumber: 1, heading: 'Account', body: 'Arthur came past my shelter window at ten past nine with his torch to check Seal 44B and returned past me around 21:20.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: null,
                trueRole: 'KEY_EXCULPATORY_ANCHOR',
                linkedFactIds: ['f_2'],
                hiddenExplanation: 'Places accused outside office during 21:14 edit.',
              },
              {
                evidenceId: 'DOC-104',
                title: 'Mainframe Session & Idle-Timer Technical Audit',
                category: 'FORENSIC_AND_TECHNICAL',
                sourceAttribution: 'Gareth Moss, Systems Audit',
                documentDate: '16 Nov 2026',
                provenanceSummary: 'Certified technical report.',
                authenticityRequirement: 'AGREED_DISCLOSURE',
                authenticatingSlots: ['WITNESS_2'],
                summary: 'Confirms token AP-09 was logged in, while noting 20-minute idle lock window.',
                pages: [{ pageNumber: 1, heading: 'Audit Findings', body: 'Token AP-09 authenticated at 20:45. Workstation idle lock policy was configured to 20 minutes; physical keyboard presence is not biometric.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: null,
                trueRole: 'AMBIGUOUS_DUAL_USE',
                linkedFactIds: ['f_1', 'f_4'],
                hiddenExplanation: 'Supports both login attribution and unlocked-terminal window.',
              },
              {
                evidenceId: 'DOC-105',
                title: 'Berth 7 & Office Corridor Electronic Access Log',
                category: 'LOGS_AND_RECORDS',
                sourceAttribution: 'Port Security Systems',
                documentDate: '14 Nov 2026',
                provenanceSummary: 'Automated door controller CSV extract.',
                authenticityRequirement: 'AGREED_DISCLOSURE',
                authenticatingSlots: ['WITNESS_2'],
                summary: 'Logs quay turnstile exit at 21:10 and office wing entry badge CV-02 at 21:12.',
                pages: [{ pageNumber: 1, heading: 'Access Log', body: '21:10:14 TURNSTILE-B7 EXIT BADGE AP-09 | 21:12:03 WING-C ENTRY BADGE CV-02 | 21:21:44 TURNSTILE-B7 ENTRY BADGE AP-09.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: null,
                trueRole: 'KEY_EXCULPATORY_ANCHOR',
                linkedFactIds: ['f_2', 'f_3'],
                hiddenExplanation: 'Corroborates exit and supervisor entry.',
              },
            ];
            return { costUsd: 0.01, parsed: { items: partA } as unknown as T };
          }

          if (params.operation === 'umpire_stage2_dossier_part2') {
            seenPromptsB.push(params.systemPrompt);
            if (callCounts[params.operation]! <= 2) {
              throw new SyntaxError(
                "Expected ',' or ']' after array element in JSON at position 18075 (line 1 column 18076)"
              );
            }
            const partB = [
              {
                evidenceId: 'DOC-106',
                title: 'Personal Bank Transfer & Dental Clinic Receipt',
                category: 'CORRESPONDENCE',
                sourceAttribution: 'Financial Disclosure Extract',
                documentDate: '12 Nov 2026',
                provenanceSummary: 'Disclosed bank voucher.',
                authenticityRequirement: 'AGREED_DISCLOSURE',
                authenticatingSlots: ['ACCUSED'],
                summary: 'Shows £640 withdrawal two days prior to incident.',
                pages: [{ pageNumber: 1, heading: 'Receipt', body: 'Payment of £640.00 settled at St. Jude Dental Surgery on 12 November 2026 from personal savings.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: null,
                trueRole: 'PLAUSIBLE_RED_HERRING',
                linkedFactIds: ['f_5'],
                hiddenExplanation: 'Innocent expense initially suspected as cash kickback.',
              },
              {
                evidenceId: 'DOC-107',
                title: 'Photograph of Clearing Office Workstation 3',
                category: 'VISUAL_EXHIBITS',
                sourceAttribution: 'Port Inspectorate Camera',
                documentDate: '15 Nov 2026',
                provenanceSummary: 'Scene photograph.',
                authenticityRequirement: 'AGREED_DISCLOSURE',
                authenticatingSlots: [],
                summary: 'Depicts Terminal 3 desk layout and corridor sightline.',
                pages: [{ pageNumber: 1, heading: 'Exhibit Plate', body: 'Archival photograph showing Terminal 3 monitor facing away from the corridor glass partition.' }],
                visualPromptIfPhoto: 'Interior of a quiet port customs office desk with a computer terminal and brass desk lamp.',
                visualCaptionIfPhoto: 'Workstation 3, Berth 7 Clearing Office.',
                spokenScriptIfAudio: null,
                trueRole: 'CORROBORATING_CONTEXT',
                linkedFactIds: ['f_1'],
                hiddenExplanation: 'Shows screen visibility layout.',
              },
              {
                evidenceId: 'DOC-108',
                title: 'Photograph of Berth 7 Container Seal 44B',
                category: 'VISUAL_EXHIBITS',
                sourceAttribution: 'Quay Inspection Plate',
                documentDate: '15 Nov 2026',
                provenanceSummary: 'Quayside photograph.',
                authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
                authenticatingSlots: ['ACCUSED', 'WITNESS_3'],
                summary: 'Shows weathered steel customs bolt seal on container door.',
                pages: [{ pageNumber: 1, heading: 'Quay Plate', body: 'Wet container latch on Berth 7 bearing intact bolt seal 44B under floodlights.' }],
                visualPromptIfPhoto: 'Close documentary photograph of a wet shipping container door latch with a numbered metal bolt seal in rain.',
                visualCaptionIfPhoto: 'Container latch at Berth 7 quay.',
                spokenScriptIfAudio: null,
                trueRole: 'CORROBORATING_CONTEXT',
                linkedFactIds: ['f_2'],
                hiddenExplanation: 'Confirms physical location of seal check.',
              },
              {
                evidenceId: 'DOC-109',
                title: 'Quay Intercom Dispatch Recording (21:11)',
                category: 'AUDIO_EXHIBITS',
                sourceAttribution: 'Harbour VHF Logger',
                documentDate: '14 Nov 2026',
                provenanceSummary: 'Logged audio channel clip.',
                authenticityRequirement: 'REQUIRES_WITNESS_AUTH',
                authenticatingSlots: ['ACCUSED', 'WITNESS_3'],
                summary: 'Short intercom check-in from Berth 7 shelter.',
                pages: [{ pageNumber: 1, heading: 'Audio Transcript', body: 'Gatehouse, this is Pendelton stepping onto Berth 7 apron now to verify bolt 44B; back inside shortly.' }],
                visualPromptIfPhoto: null,
                visualCaptionIfPhoto: null,
                spokenScriptIfAudio: 'Gatehouse, this is Pendelton stepping onto Berth 7 apron now to verify bolt 44B; back inside shortly.',
                trueRole: 'KEY_EXCULPATORY_ANCHOR',
                linkedFactIds: ['f_2'],
                hiddenExplanation: 'Timestamped voice check-in from quay.',
              },
            ];
            return { costUsd: 0.01, parsed: { items: partB } as unknown as T };
          }

          if (params.operation === 'umpire_stage4_scoped_personas') {
            return { costUsd: 0.01, parsed: { personas: [] } as unknown as T };
          }

          if (params.operation === 'UMPIRE_STAGE_5B_HIDDEN_EVIDENCE') {
            return {
              costUsd: 0.01,
              parsed: {
                items: [
                  {
                    itemId: 'hid_m9_mat_1',
                    category: 'MATERIAL',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: 'Berth 7 Apron Check Log',
                    aliases: ['berth 7 log'],
                    clueLocations: [{ sourceId: 'DOC-109', clueExcerpt: 'Berth 7 apron' }],
                    linkedFactIds: ['f_2'],
                    prewrittenDocument: {
                      title: 'Berth 7 Apron Check Log',
                      category: 'LOGS_AND_RECORDS',
                      sourceAttribution: 'Harbour Operations',
                      documentDate: '14 Oct 2026',
                      provenanceSummary: 'Produced on Clerk enquiry.',
                      summary: 'Logs bolt 44B inspection.',
                      pages: [{ pageNumber: 1, heading: 'Log', body: 'Pendelton checked bolt 44B on Berth 7 apron.' }],
                      trueRole: 'KEY_EXCULPATORY_ANCHOR',
                      linkedFactIds: ['f_2'],
                      hiddenExplanation: 'Corroborates intercom.',
                    },
                  },
                  ...Array.from({ length: 12 }, (_, idx) => ({
                    itemId: `hid_m9_inc_${idx + 1}`,
                    category: idx < 8 ? 'INCIDENTAL' : 'UNAVAILABLE',
                    targetKind: 'DOCUMENT',
                    canonicalLabel: `Port Routine Record #${idx + 1}`,
                    aliases: [`routine record ${idx + 1}`],
                    clueLocations: [{ sourceId: 'DOC-101', clueExcerpt: 'token' }],
                    unavailabilityReason: idx >= 8 ? 'Archived off-site beyond the 30-day retention window.' : undefined,
                  })),
                ],
              } as unknown as T,
            };
          }

          return {
            costUsd: 0.01,
            parsed: {
              advocacyStyle: 'Measured and clinical',
              caseTheoryFromDisclosedFile: 'Authenticated token AP-09 proves clerk responsibility.',
              priorityExhibitsToTender: ['DOC-101', 'DOC-104'],
              plannedCrossExaminationAngles: [
                {
                  targetCharacterId: 'char_accused',
                  goal: 'Press failure to lock workstation before leaving desk.',
                  keyExhibitToUse: 'DOC-104',
                },
              ],
              exhibitsToChallengeIfOpponentTenders: [
                {
                  evidenceId: 'DOC-103',
                  objectionGround: 'UNPROVEN_HEARSAY',
                  argument: 'Requires live authentication from watchkeeper Miriam Cole.',
                },
              ],
            } as unknown as T,
          };
        },
      },
    });

    const started = await svcAutoRecover.startNewGameCompilation({
      playerId: 'player_m9_autorecover',
      requestedRole: 'DEFENCE',
    });

    let finalStatus = await svcAutoRecover.getJobStatus(started.jobId);
    for (let i = 0; i < 60; i += 1) {
      finalStatus = await svcAutoRecover.getJobStatus(started.jobId);
      if (finalStatus?.stage === 'READY' || finalStatus?.stage === 'FAILED') break;
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(finalStatus?.stage, 'READY', `Expected automatic recovery to READY, got ${finalStatus?.errorMessage}`);
    assert.equal(callCounts['umpire_stage1_truth_blueprint'], 1, 'Stage 1 MUST NOT be regenerated during Stage 2 recovery');
    assert.equal(callCounts['umpire_stage2_dossier'], 1, 'Verified Stage 2A (DOC-101..105) MUST NOT be regenerated during Stage 2B recovery');
    assert.equal(callCounts['umpire_stage2_dossier_part2'], 3, 'Stage 2B should succeed on bounded attempt 3');
    assert.ok(
      seenPromptsB[1]?.includes('PREVIOUS ATTEMPT 1 FAILED VALIDATION/PARSING'),
      'Retry prompt must carry structured error feedback'
    );

    const casesRepo = new DomainRepository<CasePublic>('cases_public', { baseDir: tmpDir });
    const compiledCase = await casesRepo.get(finalStatus!.readyCaseId!);
    assert.equal(compiledCase?.dossier.length, 9, 'Merged dossier must contain all 9 exhibits DOC-101..DOC-109');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M9.2 — Chief Clerk Fish s3-pro audio synthesis, valid MP3 frames, HTTP 200/206 byte-range serving & 404 safety', async () => {
  const clip = await synthesizeSpokenClip({
    text: "Yep, I'm compiling your case for you now, Counsel. Come back in about ten minutes and I'll have it ready for you.",
    voiceRole: 'UMPIRE_CLERK',
    cacheKey: 'umpire_new_game_greeting_v2',
  });
  assert.ok(clip.publicUrl, 'Chief Clerk greeting must return a publicUrl');
  assert.equal(clip.providerUsed, 'fish', 'Chief Clerk greeting must synthesize via Fish s3-pro');

  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Full GET response
    const res200 = await fetch(`${baseUrl}${clip.publicUrl}`);
    assert.equal(res200.status, 200);
    assert.match(res200.headers.get('content-type') || '', /audio\/mpeg/i);
    assert.equal(res200.headers.get('accept-ranges'), 'bytes');
    const mp3Bytes = Buffer.from(await res200.arrayBuffer());
    assert.ok(mp3Bytes.length > 15_000, `Expected substantial MP3 payload, got ${mp3Bytes.length} bytes`);
    const validHeader =
      mp3Bytes.subarray(0, 3).toString('ascii') === 'ID3' ||
      (mp3Bytes[0] === 0xff && (mp3Bytes[1]! & 0xe0) === 0xe0);
    assert.ok(validHeader, 'Served Chief Clerk clip must begin with valid ID3 or MPEG frame sync');

    // 2. Mobile Chrome Range request (`Range: bytes=0-1023`)
    const res206 = await fetch(`${baseUrl}${clip.publicUrl}`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(res206.status, 206, 'Mobile audio scrubber requires HTTP 206 Partial Content support');
    assert.match(res206.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);
    const sliceBytes = Buffer.from(await res206.arrayBuffer());
    assert.equal(sliceBytes.length, 1024);

    // 3. Missing asset MUST return 404, NEVER SPA index.html
    const res404 = await fetch(`${baseUrl}/generated-assets/audio_nonexistent_0000.mp3`);
    assert.equal(res404.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('M9.3 — Full Live End-to-End FISH_CLAUDE Case Compilation (Stages 1 -> 2A -> 2B -> 3 -> 4 -> 5 -> 6 -> READY)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m9-live-compile-'));
  // Temporarily hide OPENAI_API_KEY inside this single test so Stage 3 uses $0.00 archival SVG plates
  // while exercising 100% live Claude `json_schema` Stages 1, 2A, 2B, 4, 5 + live Fish `s3-pro` audio!
  const savedOpenAiKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;

  try {
    const svc = createUmpireCompilationService({ baseDir: tmpDir });
    const started = await svc.startNewGameCompilation({
      playerId: 'player_m9_live_e2e',
      requestedRole: 'DEFENCE',
      forceGuidedTutorial: true,
      engine: 'FISH_CLAUDE',
    });

    const status = await svc.waitForJobCompletion(started.jobId);

    assert.ok(status, 'Job status must exist');
    assert.equal(
      status.stage,
      'READY',
      `Live FISH_CLAUDE compilation failed at checkpoints [${status.checkpointsCompleted.join(', ')}]: ${status.errorMessage}`
    );
    assert.ok(status.readyCaseId, 'Ready case ID must be populated');
    assert.ok(status.umpireGreetingAudioUrl, 'Chief Clerk greeting audio URL must be populated');
    assert.equal(status.checkpointsCompleted.length, 6, 'All 6 compilation stages must be verified');

    const casesRepo = new DomainRepository<CasePublic>('cases_public', { baseDir: tmpDir });
    const vault = createTruthVaultRepositories(tmpDir);
    const compiledCase = await casesRepo.get(status.readyCaseId);
    assert.ok(compiledCase, 'Compiled CasePublic must be persisted');
    assert.equal(compiledCase.dossier.length, 9, 'Live compiled dossier must contain 9 items (DOC-101..DOC-109)');

    const audioExhibit = compiledCase.dossier.find((d) => d.category === 'AUDIO_EXHIBITS');
    assert.ok(audioExhibit?.audioUrl, 'DOC-109 recorded audio exhibit must have a synthesized Fish s3-pro MP3 URL');

    const integrity = await vault.verifyTruthHashIntegrity(
      compiledCase.caseId,
      compiledCase.truthHashCommitment
    );
    assert.equal(integrity.intact, true, 'Canonical truth hash must verify intact');

    const judgeInput = buildJudgeSessionInput(compiledCase);
    const serializedJudge = JSON.stringify(judgeInput);
    assert.ok(
      !serializedJudge.includes(compiledCase.truthHashCommitment),
      'Blind Judge projection must never contain truthHashCommitment'
    );

    console.log(
      `[M9.3 Verified Live Case] "${compiledCase.caseTitle}" (${compiledCase.dossier.length} exhibits, ${status.usageSummary.llmCalls} LLM calls, $${status.usageSummary.estimatedCostUsd.toFixed(4)} est. cost, ${(status.elapsedMs / 1000).toFixed(1)}s)`
    );
  } finally {
    if (savedOpenAiKey !== undefined) {
      process.env.OPENAI_API_KEY = savedOpenAiKey;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
