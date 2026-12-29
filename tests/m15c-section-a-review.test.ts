/**
 * THE RECORD STANDS — Claude Round-2 Review Regression Suite: Section A (M15C)
 *
 * Covers A1 through A7 on `fix/post-marchbank-fixes`.
 * Every test is verified to FAIL on `6dc29d9` and PASS after Section A fixes,
 * using 100% offline mock servers ($0.00 API spend) and portable in-repo fixtures.
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import * as completionUtils from '../src/shared/completion-utils.js';
import {
  sanitizePlayerSubmittedText,
  stripAllStageDirections,
} from '../src/shared/completion-utils.js';
import {
  createCourtEngine,
  LegalRuleError,
} from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { buildJudgeSessionInput } from '../server/domains/projections/case-projections.js';
import { renderBlindJudicialVerdict } from '../server/domains/judge/anthropic-judge.js';
import {
  collectForbiddenUnadmittedMarkers,
  generateOpposingClosingSpeech,
  generateOpposingExaminationAction,
  generateOpposingOpeningAddress,
  validateOpposingClosingAgainstRecord,
} from '../server/domains/opposition/opposing-counsel.js';
import { detectPotentialSpeechMishearings } from '../server/domains/voice/stt-transcriber.js';
import { SERVER_CONFIG } from '../server/config.js';
import { createAppServer } from '../server/index.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import {
  buildInventedHarbourArsonCase,
  buildInventedMunicipalTenderCase,
  buildInventedPharmacyDiversionCase,
  seedPortableFixtureToDir,
} from './fixtures/invented-trial-fixtures.js';

interface CapturedAnthropicRequest {
  model: string;
  system: string;
  userText: string;
  rawBody: string;
}

async function withCapturingMockAnthropicServer<T>(
  handler: (
    reqData: CapturedAnthropicRequest,
    callIndex: number
  ) => { text: string; stop_reason?: string; status?: number },
  fn: (captured: CapturedAnthropicRequest[]) => Promise<T>
): Promise<T> {
  const captured: CapturedAnthropicRequest[] = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}');
        const systemStr = Array.isArray(parsed.system)
          ? parsed.system
              .map((b: { text?: string }) => (typeof b?.text === 'string' ? b.text : ''))
              .join('\n')
          : String(parsed.system || '');
        const userStr = Array.isArray(parsed.messages)
          ? parsed.messages
              .map((m: { content?: unknown }) =>
                typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content || '')
              )
              .join('\n')
          : '';
        const entry: CapturedAnthropicRequest = {
          model: String(parsed.model || ''),
          system: systemStr,
          userText: userStr,
          rawBody: raw,
        };
        captured.push(entry);
        const reply = handler(entry, captured.length);
        if (reply.status && reply.status >= 400) {
          res.writeHead(reply.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { type: 'api_error', message: reply.text } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `msg_mock_${captured.length}`,
            type: 'message',
            role: 'assistant',
            model: parsed.model || 'claude-mock',
            stop_reason: reply.stop_reason || 'end_turn',
            stop_sequence: null,
            content: [{ type: 'text', text: reply.text }],
            usage: { input_tokens: 180, output_tokens: 65 },
          })
        );
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const prevBase = process.env.ANTHROPIC_BASE_URL;
  const prevKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_BASE_URL = baseUrl;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-mock-m15c';
  try {
    return await fn(captured);
  } finally {
    if (prevBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = prevBase;
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevKey;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

// ============================================================================
// A1. MUST: PRIVATE DEFENCE INTERVIEWS NEVER REACH ANY CROWN PROMPT
// ============================================================================
test('A1 — Private Defence pre-trial interviews (INT-*) never leak names, phrases, or IDs into any Crown prompt (opening, examination, closing, or closing rewrites)', async () => {
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_a1_priv_int',
    playerRole: 'DEFENCE',
  });
  const c = bundle.casePublic;
  c.currentStage = 'TRIAL_CLOSING';
  c.activeWitnessId = 'char_witness_1';
  c.activeExaminationMode = 'DIRECT';
  c.dossier[0]!.exhibitStatus = 'ADMITTED';
  c.dossier[1]!.exhibitStatus = 'ADMITTED';

  // Add private Defence client interview INT-101 (stored in dossier with DISCLOSED_FILE status, never used in open court)
  c.dossier.push({
    evidenceId: 'INT-101',
    title: 'Pre-Trial Interview Record: Elena Ashworth',
    category: 'INTERVIEW_TRANSCRIPTS',
    receivedStage: 'PRE_TRIAL_INTERVIEW',
    sourceAttribution: 'Private Defence Chambers Note',
    documentDate: '27 December 2026',
    provenanceSummary: 'Confidential client interview under Assize Code § 6.',
    authenticityRequirement: 'AGREED_DISCLOSURE',
    authenticatingCharacterIds: ['char_accused'],
    exhibitStatus: 'DISCLOSED_FILE',
    summary: 'Client states: I was with Dominic Farrow at Saltmarsh Cottage discussing Briarwood Trust.',
    pages: [
      {
        pageNumber: 1,
        heading: 'Confidential Client Interview INT-101',
        body: 'Q: Where were you at 21:15?\nA: I was with Dominic Farrow at Saltmarsh Cottage reviewing the Briarwood Trust papers and paid £19,750.',
      },
    ],
  });

  // 1. Direct marker extraction check
  const markers = collectForbiddenUnadmittedMarkers(c);
  assert.ok(
    !markers.unadmittedIds.includes('INT-101'),
    `Private INT-101 must be excluded from Crown unadmittedIds, got: ${markers.unadmittedIds.join(', ')}`
  );
  const serializedMarkers = JSON.stringify(markers);
  for (const secret of ['Dominic Farrow', 'Saltmarsh Cottage', 'Briarwood', 'INT-101']) {
    assert.ok(
      !serializedMarkers.toLowerCase().includes(secret.toLowerCase()),
      `Private interview content "${secret}" leaked into collectForbiddenUnadmittedMarkers!`
    );
  }

  // 2. Capture EVERY outbound LLM request across Opening, Examination, Closing, AND Closing Rewrite
  const prevFish = process.env.FISH_API_KEY;
  process.env.FISH_API_KEY = 'fish-mock-enable-claude-on-6dc29d9';
  try {
    await withCapturingMockAnthropicServer(
      (_req, callIdx) => {
        if (callIdx === 2) {
          return {
            text: JSON.stringify({
              spokenQuestion: 'Mr Vance, when did you lock the tool cage on 14 November?',
              putExhibitIdToWitness: null,
              tenderEvidenceId: null,
              tenderFoundation: null,
              concludePhase: false,
            }),
          };
        }
        if (callIdx === 3) {
          // Force a rewrite on Closing Call #1 (citing visible unadmitted DOC-108 + guessing INT-101)
          // so we also inspect the rewrite prompt on Call #2!
          return {
            text: 'My Lady, DOC-108 and INT-101 show a £4,000 cash deposit, so convict.',
          };
        }
        return {
          text: 'My Lady, upon admitted Exhibits DOC-101 and DOC-102, the Crown invites a verdict of Guilty.',
        };
      },
      async (captured) => {
        await generateOpposingOpeningAddress(c, bundle.opposingBrief, 'FISH_CLAUDE');
        await generateOpposingExaminationAction({
          casePublic: c,
          brief: bundle.opposingBrief,
          activeWitnessName: 'Marcus Vance',
          activeWitnessRole: 'Head Night Porter',
          mode: 'DIRECT',
          questionIndexInPhase: 0,
          engine: 'FISH_CLAUDE',
        });
        await generateOpposingClosingSpeech(c, bundle.opposingBrief, 'FISH_CLAUDE');

        assert.ok(
          captured.length >= 4,
          `Expected at least 4 captured Crown requests (opening + exam + closing + rewrite), got ${captured.length}`
        );

        for (let i = 0; i < captured.length; i++) {
          const combined = `${captured[i]!.system}\n${captured[i]!.userText}`;
          for (const secret of [
            'Dominic Farrow',
            'Saltmarsh Cottage',
            'Briarwood',
            '19,750',
            'Pre-Trial Interview Record: Elena Ashworth',
            'Confidential Client Interview',
          ]) {
            assert.ok(
              !combined.toLowerCase().includes(secret.toLowerCase()),
              `Crown request #${i + 1} leaked private interview text "${secret}"!`
            );
          }
          // On initial closing prompt (#3), INT-101 must not even be mentioned as an ID
          if (i < 3) {
            assert.ok(
              !combined.includes('INT-101'),
              `Crown request #${i + 1} leaked private interview ID "INT-101"!`
            );
          }
        }
      }
    );
  } finally {
    if (prevFish === undefined) delete process.env.FISH_API_KEY;
    else process.env.FISH_API_KEY = prevFish;
  }
});

// ============================================================================
// A2. MUST: HONEST CLOSING SPEECHES ACCEPTED ON FIRST CALL (20 SPEECHES ACROSS 4 CASES)
// ============================================================================
test('A2 — Closing validator accepts 20 honest speeches across 4 cases on the 1st call (ordinary words, date formats, drift-adjusted times), allows 1 soft-time rewrite without stock fallback, and rejects real leaks', async () => {
  // Setup QA Case with DOC-101, DOC-102, DOC-103, DOC-105 ADMITTED (DOC-104, 106, 107, 108 UNADMITTED)
  const qaBundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_a2_honest',
    playerRole: 'DEFENCE',
  });
  const qaCase = qaBundle.casePublic;
  qaCase.currentStage = 'TRIAL_CLOSING';
  for (const doc of qaCase.dossier) {
    if (['DOC-101', 'DOC-102', 'DOC-103', 'DOC-105'].includes(doc.evidenceId)) {
      doc.exhibitStatus = 'ADMITTED';
    }
  }
  qaCase.courtTranscript = [
    {
      utteranceId: 'ct_qa_1',
      sequenceNumber: 1,
      timestamp: '2026-12-28T20:00:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_2',
      speakerName: 'Dr. Priya Nair',
      speakerRole: 'NEUTRAL_EXPERT_OR_WITNESS',
      text: 'My Raman assay on 17 November confirmed anatase titanium white on Folio 9, though laboratory testing cannot identify who placed the substitute leaf.',
      referencedEvidenceIds: ['DOC-103'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
  ];

  // 5 full-length honest speeches for Case 1: QA Ashworth (uses ordinary words "detail", "mobile", "equipment", "station", "advice", "deposit", dates "17 November"/"17/11/2026"/"14-15 November", and drift-corrected time "20:55")
  const qaHonestSpeeches = [
    'My Lady, Dr Nair explained her findings in detail. DOC-102 places the accused inside at 21:09. I invite a verdict of Guilty.',
    'My Lady, on 17 November Dr Nair signed DOC-103 confirming deliberate modern substitution of Folio 9, while DOC-101 and DOC-102 establish events across 14-15 November. Even allowing for the 14-minute clock drift in DOC-105 shifting 21:09 back to 20:55, Elena Ashworth remained the senior conservator with badge access to Strongroom B. The Crown invites Your Ladyship to return a verdict of Guilty.',
    'My Lady, the Court needs no extra advice to read the plain electronic log in DOC-102 alongside the incident report in DOC-101 dated 15/11/2026. Specialist conservation skill and physical access at the station terminal are proved on the admitted record, and no mobile excuse or missing equipment displaces that proof. We ask for a verdict of Guilty.',
    'My Lady, looking at 17/11/2026 in DOC-103 and the diagnostic ticket DOC-105 from 16th November, the adjusted exit time of 21:05 still places the Accused inside the antechamber on the night of 14th November before discovery at 08:30 on 15th November. Whether someone left a deposit of modern rag stock earlier or brought it in that evening, every statutory element is established and the Crown invites a verdict of Guilty.',
    'My Lady, under Assize Code section 1 and section 2, the admitted documents DOC-101, DOC-102, DOC-103, and DOC-105 form a coherent circumstantial chain. Dr Nair’s report proves Folio 9 was dishonestly replaced prior to 08:30, and Badge 14 is the sole recorded entry in Strongroom B that night. Upon the admitted record alone, the Crown respectfully asks for a verdict of Guilty.',
  ];

  // 5 full-length honest speeches for Case 2: Municipal Tender (DOC-104, 105, 106 ADMITTED; DOC-107 Lantern Club & DOC-109 Voicemail UNADMITTED)
  const tenderCase = buildInventedMunicipalTenderCase();
  const tenderHonestSpeeches = [
    'My Lord, upon DOC-104, DOC-105, and DOC-106, the compliance preview of Hallam Hydraulic’s £142.6m bid was opened on Mrs Marchbank’s tablet EWD-TAB-017 under her personal account on 14 October 2026. Even taking full account of Mr Colebrook’s late admissions in cross-examination regarding extension 211 at 22:27, the Crown submits the Director’s custody of her credentials supports guilt and invites a verdict of Guilty.',
    'My Lord, on 14/10/2026 at 21:14 UTC — which corresponds to 22:14 local time as reflected by the 23:00 nightly snapshot entry in DOC-105 — Hallam Hydraulic’s sealed figure of £142.6 million was accessed on the Directorate tablet. Corvane Marine sealed its revised bid by 22:40 UTC, thirteen minutes after the 22:27 call on DOC-106. Having weighed Mr Colebrook’s testimony carefully, the Crown invites Your Lordship to convict.',
    'My Lord, Dr Raman’s forensic report DOC-104 dated 18th October 2026 confirms in detail that tablet EWD-TAB-017 required a six-digit passcode rather than leaving an open screen, and no private mobile message or dining note is needed to see the gravity of that breach. Whilst the defence elicited admissions from Mr Colebrook about unlocking the device, the Crown asks the Court to scrutinise his credibility against DOC-105 and return Guilty.',
    'My Lord, the switchboard record DOC-106 dated 16 Oct 2026 proves a one-minute thirty-six-second call from lodge extension 211 to Rupert Selwyn’s mobile handset at Corvane Marine Ltd at 22:27. Read together with the portal export DOC-105 from 15/10/2026, the timing links the preview of £142.6m directly to the bidder before midnight. We respectfully invite a verdict of Guilty.',
    'My Lord, addressing each element of section 7(1) of the Public Works Integrity Act 2019 upon the closed record, Mrs Marchbank held municipal office with privileged preview permissions, and her account accessed HH-3 on 14th October. Even though Defence Counsel put third-party operation squarely to Mr Colebrook and obtained his concession, the Crown submits the Court may still examine whether her custody of the passcode facilitated disclosure and invites a Guilty verdict.',
  ];

  // 5 full-length honest speeches for Case 3: Harbour Arson / Manifest (DOC-201 ADMITTED; DOC-207 Locker Letter UNADMITTED)
  const harbourCase = buildInventedHarbourArsonCase();
  const harbourHonestSpeeches = [
    'My Lady, the Bonded Shed 4 Gatehouse Register DOC-201 dated 4 September 2026 proves that the Shed 4 seal was opened at 20:15 under clerk badge CF-09, and twenty-five minutes later at 20:40 the smoke detector activated. Mr Finch’s sworn evidence confirms smoke billowed under the shutter at 20:20 before he called the fire brigade. No other badge holder appears on the admitted register, and the Crown invites a verdict of Guilty.',
    'My Lady, on 04/09/2026 Clara Fenwick’s assigned credentials CF-09 unlocked Shed 4 at Blackwater Wharf right before the fire alarm sounded at 20:40. Counsel needs no unsigned letter or private coat note to see the direct chronological nexus in DOC-201 examined in detail alongside Mr Finch’s immediate emergency call from the wall handset. We respectfully ask Your Ladyship to return Guilty.',
    'My Lady, looking strictly at DOC-201 from 4th September and Mr Finch’s unchallenged observation by the bollard at twenty-past eight, the falsification window inside Bonded Shed 4 is tightly bounded between 20:15 and 20:40. The defence has identified no other clerk who held badge CF-09 that evening. Upon the admitted record under the Maritime Customs Act 2021, the Crown invites a verdict of Guilty.',
    'My Lady, Mr Finch acted responsibly as a watchman when he rang the fire brigade upon seeing smoke at Shed 4 on 4 Sept 2026. His testimony corroborates the automated 20:40 detector entry in DOC-201, following the 20:15 badge entry recorded against CF-09. Every link proved in open court points toward intentional tampering inside Shed 4, and we invite a Guilty verdict.',
    'My Lady, under Assize Code section 2, the Crown rests its submission squarely on Exhibit DOC-201 and the sworn testimony of Gareth Finch. Badge CF-09 opened the bonded store at 20:15 on 4 September, smoke was seen at 20:20, and the alarm logged at 20:40. On those proved facts alone, the Crown asks the Court to find the charge proved and return Guilty.',
  ];

  // 5 full-length honest speeches for Case 4: Pharmacy Diversion (DOC-301 ADMITTED; DOC-306 Excluded Screenshot UNADMITTED)
  const pharmacyCase = buildInventedPharmacyDiversionCase();
  const pharmacyHonestSpeeches = [
    'My Lord, Exhibit DOC-301, the Dispensary Cabinet Electronic Audit Log for 17 November 2026, proves that Cabinet B was unlocked at 18:10 under Dr Trevithick’s smartcard MT-44 and that 14 vials of controlled analgesics were missing by the 21:00 stock check. Even taking account of Sister Blythe’s evidence that the smartcard sat in the ward tray at 17:50, Dr Trevithick remained responsible for MT-44, and the Crown invites a verdict of Guilty.',
    'My Lord, on 17/11/2026 at 18:10, smartcard MT-44 opened Cabinet B at St. Catherine Infirmary, and by 21:00 fourteen vials were unaccounted for as recorded in detail in DOC-301. We rely on no unverified courier message or mobile screenshot—only the hospital’s own audit log and Sister Blythe’s testimony regarding Bay 2 triage at 17:50. The Crown respectfully asks Your Lordship for a verdict of Guilty.',
    'My Lord, comparing the 17:50 triage timing described by Sister Blythe with the 18:10 unlock recorded on 17th November in DOC-301, twenty minutes elapsed during which Dr Trevithick worked yards from the dispensary station. Leaving a smartcard in a shared tray does not explain away the targeted removal of 14 vials before 21:00 on 17 Nov 2026. The Crown invites a Guilty verdict.',
    'My Lord, under section 4 of the Hospital Medicines Custody Act 2020, the admitted log DOC-301 establishes both the unauthorised removal of 14 vials on 17 November and the use of credential MT-44 at 18:10. Whilst Defence Counsel suggested through Sister Blythe that another staff member could have lifted the card from the tray, no witness saw anyone else use MT-44. We ask for a verdict of Guilty.',
    'My Lord, the Crown’s case on the closed record is concise and complete: DOC-301 proves Cabinet B was opened at 18:10 on 17th November 2026 with smartcard MT-44 and 14 vials vanished before 21:00. Weighing Sister Blythe’s cross-examination candidly, the Crown submits that custody of MT-44 suffices on the whole of the admitted evidence and invites a verdict of Guilty.',
  ];

  const allCasesAndSpeeches: Array<{ label: string; c: typeof qaCase; speeches: string[] }> = [
    { label: 'QA Ashworth', c: qaCase, speeches: qaHonestSpeeches },
    { label: 'Municipal Tender', c: tenderCase, speeches: tenderHonestSpeeches },
    { label: 'Harbour Arson', c: harbourCase, speeches: harbourHonestSpeeches },
    { label: 'Pharmacy Diversion', c: pharmacyCase, speeches: pharmacyHonestSpeeches },
  ];

  for (const group of allCasesAndSpeeches) {
    assert.equal(group.speeches.length, 5);
    for (let idx = 0; idx < group.speeches.length; idx++) {
      const speech = group.speeches[idx]!;
      const directCheck = validateOpposingClosingAgainstRecord(speech, group.c);
      assert.equal(
        directCheck.valid,
        true,
        `[${group.label} Honest Speech #${idx + 1}] rejected by validator: ${directCheck.violations.join(' | ')}`
      );

      // Must also be accepted on the VERY FIRST LLM call in generateOpposingClosingSpeech (1 call, 0 rewrites!)
      const finalOut = await withCapturingMockAnthropicServer(
        () => ({ text: speech }),
        async (captured) => {
          const out = await generateOpposingClosingSpeech(
            group.c,
            qaBundle.opposingBrief,
            'FISH_CLAUDE'
          );
          assert.equal(
            captured.length,
            1,
            `[${group.label} Honest Speech #${idx + 1}] expected acceptance on 1st call, got ${captured.length} calls`
          );
          return out;
        }
      );
      assert.equal(finalOut, speech);
    }
  }

  // Soft unrecorded time (e.g. "21:44", absent from record AND absent from unadmitted docs):
  // may trigger 1 rewrite (2 calls total), and MUST NOT alone force the stock closing!
  const unrecordedTimeSpeech =
    'My Lady, DOC-101 and DOC-102 show Strongroom B activity continuing around 21:44 on 14 November, and Dr Nair’s report DOC-103 proves modern substitution. I invite a verdict of Guilty.';
  const softTimeOut = await withCapturingMockAnthropicServer(
    () => ({ text: unrecordedTimeSpeech }),
    async (captured) => {
      const out = await generateOpposingClosingSpeech(
        qaCase,
        qaBundle.opposingBrief,
        'FISH_CLAUDE'
      );
      assert.equal(
        captured.length,
        2,
        `Expected unrecorded non-leaked time to trigger at most 1 rewrite (2 calls), got ${captured.length}`
      );
      return out;
    }
  );
  assert.equal(
    softTimeOut,
    unrecordedTimeSpeech,
    'Unrecorded non-leaked time alone must NOT force the stock closing!'
  );

  // Existing leak examples MUST still be hard-rejected!
  for (const [leakCase, leakText] of [
    [qaCase, 'My Lady, DOC-108 proves Elena deposited £4,000 at Camden Camera Exchange, so convict.'],
    [tenderCase, 'My Lord, the Lantern Club booking for £186.00 and DOC-109 prove guilt.'],
    [
      tenderCase,
      'My Lord, on DOC-104 and DOC-105, my learned friend has not suggested that anyone other than the Accused was the holder of that office or that tablet, so convict.',
    ],
    [harbourCase, 'My Lady, Marcus Hoyle was threatened for £25,000 to burn the harbour manifest before dawn.'],
    [pharmacyCase, 'My Lord, Nurse Gable delivered the crate on 19 November at 03:42 for £8,400.'],
  ] as const) {
    const res = validateOpposingClosingAgainstRecord(leakText, leakCase);
    assert.equal(res.valid, false, `Expected leak to be rejected: "${leakText}"`);
  }
});

// ============================================================================
// A3. MUST: REWRITE CALL COUNTS & FAILURE RULE LOGGING WITHOUT FISH_API_KEY
// ============================================================================
test('A3 — generateOpposingClosingSpeech executes real rewrites even when FISH_API_KEY is unset: bad,bad,bad -> stock closing (3 calls + rule logged); bad,good -> good speech (2 calls)', async () => {
  const prevFish = process.env.FISH_API_KEY;
  const prevTrsFish = process.env.TRS_FISH_API_KEY;
  const prevOai = process.env.OPENAI_API_KEY;
  const prevTrsOai = process.env.TRS_OPENAI_API_KEY;
  delete process.env.FISH_API_KEY;
  delete process.env.TRS_FISH_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.TRS_OPENAI_API_KEY;

  const harbourCase = buildInventedHarbourArsonCase();
  const oppBrief = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_a3_rewrite',
    playerRole: 'DEFENCE',
  }).opposingBrief;

  const badSpeech =
    'My Lady, DOC-207 proves Marcus Hoyle was threatened for £25,000 to burn the harbour manifest before dawn, so convict.';
  const goodSpeech =
    'My Lady, upon the admitted Gatehouse Register DOC-201 for 4 September 2026 and Mr Finch’s sworn evidence of smoke at Shed 4 before he called the fire brigade, the Crown invites a verdict of Guilty.';

  const warningsLogged: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warningsLogged.push(args.map((a) => String(a)).join(' '));
  };

  try {
    // 1. bad -> bad -> bad === 3 calls -> stock closing + failed rule logged
    const out1 = await withCapturingMockAnthropicServer(
      () => ({ text: badSpeech }),
      async (captured) => {
        const speech = await generateOpposingClosingSpeech(harbourCase, oppBrief, 'FISH_CLAUDE');
        assert.equal(
          captured.length,
          3,
          `Expected exactly 3 LLM calls for bad->bad->bad before stock closing, got ${captured.length}`
        );
        return speech;
      }
    );
    assert.ok(!out1.includes('Marcus Hoyle'));
    assert.ok(out1.includes('DOC-201'));
    assert.ok(
      warningsLogged.some((w) => /fallback|stock|closing/i.test(w) && /rule|violation|DOC-207/i.test(w)),
      `Expected stock closing fallback to log which rule failed; got logs: ${JSON.stringify(warningsLogged)}`
    );

    // 2. bad -> good === 2 calls -> returns the good speech!
    const out2 = await withCapturingMockAnthropicServer(
      (_req, callIdx) => ({ text: callIdx === 1 ? badSpeech : goodSpeech }),
      async (captured) => {
        const speech = await generateOpposingClosingSpeech(harbourCase, oppBrief, 'FISH_CLAUDE');
        assert.equal(
          captured.length,
          2,
          `Expected exactly 2 LLM calls for bad->good rewrite, got ${captured.length}`
        );
        return speech;
      }
    );
    assert.equal(out2, goodSpeech);
  } finally {
    console.warn = origWarn;
    if (prevFish !== undefined) process.env.FISH_API_KEY = prevFish;
    if (prevTrsFish !== undefined) process.env.TRS_FISH_API_KEY = prevTrsFish;
    if (prevOai !== undefined) process.env.OPENAI_API_KEY = prevOai;
    if (prevTrsOai !== undefined) process.env.TRS_OPENAI_API_KEY = prevTrsOai;
  }
});

// ============================================================================
// A4. MUST: "ACCEPT" REPLACES ONLY THE FLAGGED POSITION (NOT FIRST MATCH)
// ============================================================================
test('A4 — Accepting a mishearing suggestion with two identical phrases changes ONLY the flagged occurrence, re-anchors after earlier edits, and drops stale deleted suggestions', async () => {
  const applyFn = (
    completionUtils as unknown as {
      applyMishearingSuggestionAtPosition?: (
        currentText: string,
        suggestion: ReturnType<typeof detectPotentialSpeechMishearings>[number],
        remainingSuggestions?: ReturnType<typeof detectPotentialSpeechMishearings>
      ) => {
        text: string;
        applied: boolean;
        updatedSuggestions: ReturnType<typeof detectPotentialSpeechMishearings>;
      };
    }
  ).applyMishearingSuggestionAtPosition;

  assert.equal(
    typeof applyFn,
    'function',
    'Expected position-aware applyMishearingSuggestionAtPosition helper in completion-utils.ts'
  );

  // Verify client/main.ts wires [data-accept-stt-sugg] through applyMishearingSuggestionAtPosition
  const clientMainSrc = await fs.readFile(path.resolve('client/main.ts'), 'utf8');
  assert.ok(
    clientMainSrc.includes('applyMishearingSuggestionAtPosition'),
    'client/main.ts must use applyMishearingSuggestionAtPosition for [data-accept-stt-sugg]'
  );

  const speech =
    'The omitted evidence was never disclosed to us. The Crown asks you to rely on the omitted evidence alone.';
  const suggestions = detectPotentialSpeechMishearings(speech, null);
  assert.equal(suggestions.length, 1, 'Only the second "omitted evidence" ("on the omitted evidence") should be flagged');
  const flagged = suggestions[0]!;
  assert.ok(flagged.matchIndex > 40, `Expected second occurrence flagged, got matchIndex=${flagged.matchIndex}`);

  // 1. Direct click on Accept -> ONLY the second "omitted evidence" changes!
  const res1 = applyFn!(speech, flagged, []);
  assert.equal(res1.applied, true);
  assert.equal(
    res1.text,
    'The omitted evidence was never disclosed to us. The Crown asks you to rely on the admitted evidence alone.'
  );

  // 2. User edits earlier words in the textarea first (shifting index by +10 chars) -> STILL changes only the second!
  const editedPrefixSpeech =
    'My Lord, the omitted evidence was never disclosed to us. The Crown asks you to rely on the omitted evidence alone.';
  const res2 = applyFn!(editedPrefixSpeech, flagged, []);
  assert.equal(res2.applied, true);
  assert.equal(
    res2.text,
    'My Lord, the omitted evidence was never disclosed to us. The Crown asks you to rely on the admitted evidence alone.'
  );

  // 3. User already deleted/rewrote the second occurrence while keeping the first -> drops suggestion without touching first!
  const secondRewrittenSpeech =
    'The omitted evidence was never disclosed to us. The Crown asks you to rely on guesswork alone.';
  const res3 = applyFn!(secondRewrittenSpeech, flagged, []);
  assert.equal(res3.applied, false);
  assert.equal(res3.text, secondRewrittenSpeech);
});

// ============================================================================
// A5. SMALLER: AUDIO RETRY BUTTON SHOWS WARNING WHEN ok: false & TYPES MATCH
// ============================================================================
test('A5 — /retry-speech-audio returns matching target + ok:false when TTS fails, and UI helper shows warning instead of "Spoken audio ready"', async () => {
  const resolveFeedback = (
    completionUtils as unknown as {
      resolveSpeechAudioRetryFeedback?: (resp: {
        ok: boolean;
        audioUrl?: string;
        audioSynthesisWarning?: string;
      }) => { level: 'SUCCESS' | 'WARN'; message: string };
    }
  ).resolveSpeechAudioRetryFeedback;

  assert.equal(
    typeof resolveFeedback,
    'function',
    'Expected resolveSpeechAudioRetryFeedback helper used by client/main.ts'
  );

  const clientMainSrc = await fs.readFile(path.resolve('client/main.ts'), 'utf8');
  assert.ok(
    clientMainSrc.includes('resolveSpeechAudioRetryFeedback'),
    'client/main.ts must check ok===true via resolveSpeechAudioRetryFeedback before toasting success'
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-a5-'));
  const prevDataDir = SERVER_CONFIG.dataDir;
  const prevGenDir = SERVER_CONFIG.generatedAssetsDir;
  const prevFish = process.env.FISH_API_KEY;
  const prevTrsFish = process.env.TRS_FISH_API_KEY;
  const prevOai = process.env.OPENAI_API_KEY;
  const prevTrsOai = process.env.TRS_OPENAI_API_KEY;
  SERVER_CONFIG.dataDir = tmpDir;
  SERVER_CONFIG.generatedAssetsDir = path.join(tmpDir, 'generated_media');
  delete process.env.FISH_API_KEY;
  delete process.env.TRS_FISH_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.TRS_OPENAI_API_KEY;

  try {
    const caseId = 'a5_retry_audio_case';
    const seeded = await seedPortableFixtureToDir(tmpDir, caseId);
    seeded.casePublic.currentStage = 'VERDICT_LOCKED';
    seeded.casePublic.verdict = {
      verdictId: 'verdict_a5',
      caseId,
      verdict: 'NOT_GUILTY',
      playerSucceeded: true,
      presidingJudgeName: 'Mr Justice Edmund Harrowgate',
      burdenAndStandardApplied: 'Sure upon the admitted record.',
      headlineSummary: 'Acquitted on the admitted record.',
      acceptedFacts: ['DOC-101 admitted.'],
      unresolvedOrRejectedPoints: ['Operator unproved.'],
      evidentiaryWeightAnalysis: [],
      reasonsForOutcome: ['Reason 1.', 'Reason 2.'],
      fullWrittenJudgment: 'Full written judgment text concluding clearly. Verdict: Not Guilty.',
      inputRecordHash: 'hash_a5',
      provider: 'anthropic',
      model: 'claude-sonnet-5-6',
      committedAt: new Date().toISOString(),
      immutableLock: true,
    };
    const engine = createCourtEngine(tmpDir);
    const vault = createTruthVaultRepositories(tmpDir);
    await engine.casesRepo.put(caseId, seeded.casePublic);

    const { server } = await createAppServer({
      courtEngineOverride: engine,
      truthVaultOverride: vault,
    } as never);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const apiBase = `http://127.0.0.1:${port}`;

    try {
      const sessRes = await fetch(`${apiBase}/api/session`);
      const cookie = sessRes.headers.get('set-cookie')?.split(';')[0] || '';
      const retryRes = await fetch(`${apiBase}/api/cases/${caseId}/retry-speech-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ target: 'VERDICT' }),
      });
      assert.equal(retryRes.status, 200);
      const retryJson = (await retryRes.json()) as {
        ok: boolean;
        target?: string;
        audioUrl?: string;
        audioSynthesisWarning?: string;
      };
      assert.equal(retryJson.ok, false);
      assert.equal(retryJson.target, 'VERDICT');

      const fbFail = resolveFeedback!(retryJson);
      assert.equal(fbFail.level, 'WARN');
      assert.ok(!fbFail.message.includes('Spoken audio ready'));

      const fbOk = resolveFeedback!({
        ok: true,
        audioUrl: '/generated-assets/audio_mock.mp3',
      });
      assert.equal(fbOk.level, 'SUCCESS');
      assert.equal(fbOk.message, 'Spoken audio ready.');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    SERVER_CONFIG.dataDir = prevDataDir;
    SERVER_CONFIG.generatedAssetsDir = prevGenDir;
    if (prevFish !== undefined) process.env.FISH_API_KEY = prevFish;
    if (prevTrsFish !== undefined) process.env.TRS_FISH_API_KEY = prevTrsFish;
    if (prevOai !== undefined) process.env.OPENAI_API_KEY = prevOai;
    if (prevTrsOai !== undefined) process.env.TRS_OPENAI_API_KEY = prevTrsOai;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// A6. SMALLER: TEXT CLEAN-UP (JUDGMENT NEVER LOSES WORDS, TIGHT STAGE CUES, "mine*and*")
// ============================================================================
test('A6 — "*points to*", "*looks like*", "*quietly confident*" are never deleted; written judgment never loses words; player "mine*and*" becomes "mine and" without 409 verdict failure', async () => {
  // 1. AI text preserves "*points to*", "*looks like*", and "*quietly confident*" while still stripping genuine "*pauses, glancing down at the page*"
  const aiProse =
    '*pauses, glancing down at the page* That entry *points to* a second user, *looks like* an unlogged session, and Mr Vance sounded *quietly confident* about the time.';
  const stripped = stripAllStageDirections(aiProse);
  assert.ok(stripped.includes('points to'), `Expected "points to" preserved, got: "${stripped}"`);
  assert.ok(stripped.includes('looks like'), `Expected "looks like" preserved, got: "${stripped}"`);
  assert.ok(
    stripped.includes('quietly confident'),
    `Expected "quietly confident" preserved, got: "${stripped}"`
  );
  assert.ok(
    !stripped.toLowerCase().includes('glancing down'),
    `Expected genuine stage direction removed, got: "${stripped}"`
  );

  // 2. Written judgment NEVER deletes any words even if the Judge wrote "*pauses, glancing down*" or "*points to*"
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_a6_judge',
    playerRole: 'DEFENCE',
  });
  bundle.casePublic.dossier[0]!.exhibitStatus = 'ADMITTED';
  const judgeInput = buildJudgeSessionInput(bundle.casePublic);
  const verdict = await renderBlindJudicialVerdict({
    caseId: bundle.casePublic.caseId,
    judgeInput,
    anthropicClientOverride: {
      messages: {
        async create() {
          return {
            stop_reason: 'end_turn',
            usage: { input_tokens: 100, output_tokens: 80 },
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  verdict: 'NOT_GUILTY',
                  burdenAndStandardApplied: 'Sure upon the admitted record under Assize Code § 1.',
                  headlineSummary: 'The evidence *points to* doubt and *looks like* divided custody.',
                  acceptedFacts: ['DOC-101 was admitted.'],
                  unresolvedOrRejectedPoints: ['Identity of operator remains unproved.'],
                  evidentiaryWeightAnalysis: [
                    {
                      itemType: 'EXHIBIT',
                      itemId: 'DOC-101',
                      significance: 'Establishes discovery timeline.',
                    },
                  ],
                  reasonsForOutcome: [
                    'The record *points to* another custodian.',
                    'Reasonable doubt remains on intent.',
                  ],
                  fullWrittenJudgment:
                    'Sitting alone without a jury, I note that where a witness *pauses, glancing down* in counsel’s submission, what matters is that DOC-101 *points to* divided access and *looks like* an unproved chain while the defence remained *quietly confident* on the law.\n\n**VERDICT: NOT GUILTY**',
                }),
              },
            ],
          };
        },
      },
    },
  });
  for (const mustKeep of [
    'pauses, glancing down',
    'points to',
    'looks like',
    'quietly confident',
    'VERDICT: NOT GUILTY',
  ]) {
    assert.ok(
      verdict.fullWrittenJudgment.includes(mustKeep),
      `Written judgment must NEVER delete words ("${mustKeep}"), got: "${verdict.fullWrittenJudgment}"`
    );
  }

  // 3. Player text "mine*and*" becomes "mine and", and /verdict succeeds (200) instead of failing closed-record check with 409!
  assert.equal(sanitizePlayerSubmittedText('The fault was mine*and*not hers.'), "The fault was mine and not hers.");

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-a6-'));
  const prevDataDir = SERVER_CONFIG.dataDir;
  const prevGenDir = SERVER_CONFIG.generatedAssetsDir;
  SERVER_CONFIG.dataDir = tmpDir;
  SERVER_CONFIG.generatedAssetsDir = path.join(tmpDir, 'generated_media');

  try {
    const caseId = 'a6_mine_and_verdict_case';
    const seeded = await seedPortableFixtureToDir(tmpDir, caseId);
    seeded.casePublic.currentStage = 'TRIAL_CLOSING';
    seeded.casePublic.openingDeliveredByPlayer = true;
    seeded.casePublic.openingDeliveredByOpponent = true;
    seeded.casePublic.closingDeliveredByOpponent = true;
    seeded.casePublic.opponentClosingTranscript = 'My Lord, the Crown invites a Guilty verdict.';
    seeded.casePublic.dossier[0]!.exhibitStatus = 'ADMITTED';

    const engine = createCourtEngine(tmpDir);
    const vault = createTruthVaultRepositories(tmpDir);
    await engine.casesRepo.put(caseId, seeded.casePublic);

    await withCapturingMockAnthropicServer(
      () => ({
        text: JSON.stringify({
          verdict: 'NOT_GUILTY',
          burdenAndStandardApplied: 'Sure upon the admitted record under Assize Code § 1.',
          headlineSummary: 'Acquitted on the closed record.',
          acceptedFacts: ['DOC-101 was admitted.'],
          unresolvedOrRejectedPoints: ['Intent unproved.'],
          evidentiaryWeightAnalysis: [
            {
              itemType: 'EXHIBIT',
              itemId: seeded.casePublic.dossier[0]!.evidenceId,
              significance: 'Chronology only.',
            },
          ],
          reasonsForOutcome: ['Doubt on operator.', 'Doubt on intent.'],
          fullWrittenJudgment:
            'Upon the admitted record alone, the Crown has failed to make me sure of guilt on any count of the indictment. Verdict: Not Guilty.',
        }),
      }),
      async () => {
        const { server } = await createAppServer({
          courtEngineOverride: engine,
          truthVaultOverride: vault,
        } as never);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const port = (server.address() as { port: number }).port;
        const apiBase = `http://127.0.0.1:${port}`;
        try {
          const sessRes = await fetch(`${apiBase}/api/session`);
          const cookie = sessRes.headers.get('set-cookie')?.split(';')[0] || '';
          const headers = { 'Content-Type': 'application/json', Cookie: cookie };

          const closeRes = await fetch(`${apiBase}/api/cases/${caseId}/closing`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              transcript: 'My Lord, the burden is not mine*and*the Crown proved**22:27**only.',
              skipTts: true,
            }),
          });
          assert.equal(closeRes.status, 200);
          const closeJson = (await closeRes.json()) as {
            caseData: { playerClosingTranscript?: string };
          };
          assert.equal(
            closeJson.caseData.playerClosingTranscript,
            'My Lord, the burden is not mine and the Crown proved 22:27 only.'
          );

          const vRes = await fetch(`${apiBase}/api/cases/${caseId}/verdict`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ skipTts: true }),
          });
          assert.equal(
            vRes.status,
            200,
            `Expected /verdict to pass closed-record check (200) on "mine*and*", got ${vRes.status}`
          );
        } finally {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }
    );
  } finally {
    SERVER_CONFIG.dataDir = prevDataDir;
    SERVER_CONFIG.generatedAssetsDir = prevGenDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// A7. SMALLER: TIGHT POST-REPLY MISHEARING-ONLY LIMIT BLOCKS EXTRA REBUTTAL SENTENCE
// ============================================================================
test('A7 — After opposing counsel has replied, adding even one short rebuttal sentence (+25% length) is rejected with 409 while genuine mishearing fixes still pass', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-a7-'));
  try {
    const engine = createCourtEngine(tmpDir);
    const bundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_a7_tight',
      playerRole: 'PROSECUTION',
    });
    bundle.casePublic.currentStage = 'TRIAL_CLOSING';
    await engine.casesRepo.put(bundle.casePublic.caseId, bundle.casePublic);

    const originalSpeech =
      'My Lord, the Crown relies upon admitted Exhibit DOC-102 and the sworn testimony of Mr Vanse from 14 November to establish that Badge 14 entered Strongroom B at 21:09 and that guilt is proved on all counts.';
    const first = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_counsel',
      speakerName: 'Crown Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: originalSpeech,
      isAdvocacyOnly: true,
    });

    await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'char_opponent',
      speakerName: 'Defence Counsel',
      speakerRole: 'OPPOSING_COUNSEL',
      text: 'My Lord, the Crown ignored the 14-minute clock drift in DOC-105.',
      isAdvocacyOnly: true,
    });

    // Sneaky 1-sentence rebuttal (+27% chars, ~80% word overlap — passed old 45%/48% check, MUST fail tight post-reply check!)
    const sneakyExtraRebuttal = `${originalSpeech} Even with the 14-minute drift, she was still inside.`;

    await assert.rejects(
      () =>
        engine.appendCourtUtterance({
          caseId: bundle.casePublic.caseId,
          speakerId: 'player_counsel',
          speakerName: 'Crown Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: sneakyExtraRebuttal,
          isAdvocacyOnly: true,
        }),
      (err: unknown) =>
        err instanceof LegalRuleError &&
        err.code === 'CLOSING_LOCKED_AFTER_OPPONENT_REPLY' &&
        err.statusCode === 409
    );

    await assert.rejects(
      () =>
        engine.correctTranscriptSttError({
          caseId: bundle.casePublic.caseId,
          utteranceId: first.utterance.utteranceId,
          correctedText: sneakyExtraRebuttal,
        }),
      (err: unknown) =>
        err instanceof LegalRuleError &&
        err.code === 'CLOSING_LOCKED_AFTER_OPPONENT_REPLY' &&
        err.statusCode === 409
    );

    // Genuine STT mishearing correction ("Mr Vanse" -> "Mr Vance") still succeeds!
    const fixed = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_counsel',
      speakerName: 'Crown Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: originalSpeech.replace('Mr Vanse', 'Mr Vance'),
      isAdvocacyOnly: true,
    });
    assert.ok(fixed.caseState.playerClosingTranscript?.includes('Mr Vance'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
