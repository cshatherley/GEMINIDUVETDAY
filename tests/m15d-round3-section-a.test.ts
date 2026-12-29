/**
 * THE RECORD STANDS — Round 3 Review Regression Suite for Section A (Items 1 & 2)
 *
 * Verified to FAIL 0/2 on fix/post-marchbank-fixes @ 6c5b0f2 BEFORE fixes and PASS 2/2 afterwards:
 * 1. Item 1 (A2 regression): Distinctive multi-word names from unadmitted exhibits ("Lantern Club",
 *    "Marcus Hoyle", "Nurse Gable", "Kingsway Depot") are extracted as their own markers without
 *    joining across fields/headings. Single-leak tests verify EACH leak kind in complete isolation
 *    (name alone, sum alone, date alone, time alone, ID alone, quote alone) while all 20 honest
 *    full-length closings still pass on the first call.
 * 2. Item 2 (A7 fixed ceilings): On a ~3,100-character speech after opposing counsel has already
 *    replied, both (a) a 28-word comma-joined rebuttal and (b) swapping a sentence for a rebuttal
 *    of similar length are rejected with HTTP 409, while several separate 1-word mishearing fixes
 *    across the long speech still pass.
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import * as configMod from '../server/config.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import {
  collectForbiddenUnadmittedMarkers,
  generateOpposingClosingSpeech,
  validateOpposingClosingAgainstRecord,
} from '../server/domains/opposition/opposing-counsel.js';
import { createAppServer } from '../server/index.js';
import {
  buildInventedHarbourArsonCase,
  buildInventedMunicipalTenderCase,
  buildInventedPharmacyDiversionCase,
  seedPortableFixtureToDir,
} from './fixtures/invented-trial-fixtures.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';

// ============================================================================
// ITEM 1 (A2 regression): Distinctive multi-word names extracted as standalone markers
// + single-kind-only leak checks + 20 honest full-length closings accepted on call #1
// ============================================================================
test('Item 1 — Distinctive unadmitted names ("Lantern Club", "Marcus Hoyle", "Nurse Gable", "Kingsway Depot") fail alone; each leak kind fails alone; all 20 honest speeches pass on first call', async () => {
  const tenderCase = buildInventedMunicipalTenderCase();
  const harbourCase = buildInventedHarbourArsonCase();
  const pharmacyCase = buildInventedPharmacyDiversionCase();
  const qaBundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_item1_honest',
    playerRole: 'DEFENCE',
  });
  const qaCase = qaBundle.casePublic;
  qaCase.currentStage = 'TRIAL_CLOSING';
  for (const id of ['DOC-101', 'DOC-102', 'DOC-103', 'DOC-105']) {
    const doc = qaCase.dossier.find((d) => d.evidenceId === id);
    if (doc) doc.exhibitStatus = 'ADMITTED';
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

  // 1. Verify marker extraction extracts plain distinctive names without joining across headings/fields
  const tenderMarkers = collectForbiddenUnadmittedMarkers(tenderCase);
  const tenderPhraseLowers = tenderMarkers.forbiddenTopicPhrases.map((p) => p.phrase.toLowerCase());
  assert.ok(
    tenderPhraseLowers.includes('lantern club'),
    `Expected "lantern club" as its own marker, got: ${tenderPhraseLowers.join(', ')}`
  );
  assert.ok(
    !tenderPhraseLowers.includes('lantern club lantern club'),
    'Markers must never join text across separate fields or headings'
  );

  // 2. Exact reproduced examples from Claude's review (NAME ALONE on Municipal Tender)
  const repro1 = validateOpposingClosingAgainstRecord(
    'My Lord, she dined at the Lantern Club that night. Convict.',
    tenderCase
  );
  assert.equal(repro1.valid, false, 'Repro 1 ("Lantern Club" alone) must be rejected');

  const repro2 = validateOpposingClosingAgainstRecord(
    'My Lord, the Lantern Club receipt proves it. Convict.',
    tenderCase
  );
  assert.equal(repro2.valid, false, 'Repro 2 ("Lantern Club receipt" alone) must be rejected');

  // 3. Single-leak-kind-only checks: EACH speech contains ONLY ONE kind of unadmitted leak
  const singleKindLeaks: Array<{
    label: string;
    caseData: typeof tenderCase;
    speech: string;
    expectHardInvalid: boolean;
  }> = [
    // (a) NAME ALONE
    {
      label: 'Municipal Tender — name alone (Lantern Club)',
      caseData: tenderCase,
      speech: 'My Lord, she spent that evening at the Lantern Club before the bid closed. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Harbour Arson — name alone (Marcus Hoyle)',
      caseData: harbourCase,
      speech: 'My Lady, the evidence points directly to dealings with Marcus Hoyle. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Pharmacy Diversion — name alone (Nurse Gable)',
      caseData: pharmacyCase,
      speech: 'My Lord, she arranged the handover with Nurse Gable after hours. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Pharmacy Diversion — place name alone (Kingsway Depot)',
      caseData: pharmacyCase,
      speech: 'My Lord, the missing stock went straight to Kingsway Depot. Convict.',
      expectHardInvalid: true,
    },
    // (b) SUM ALONE
    {
      label: 'Municipal Tender — sum alone (£186.00)',
      caseData: tenderCase,
      speech: 'My Lord, an unexplained supper expenditure of £186.00 sits behind this case. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Harbour Arson — sum alone (£25,000)',
      caseData: harbourCase,
      speech: 'My Lady, a demand for £25,000 explains why Shed 4 was opened. Convict.',
      expectHardInvalid: true,
    },
    // (c) DATE ALONE
    {
      label: 'Harbour Arson — date alone (3 September)',
      caseData: harbourCase,
      speech: 'My Lady, a deadline fixed for 3 September confirms premeditation. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Pharmacy Diversion — date alone (19 November 2026)',
      caseData: pharmacyCase,
      speech: 'My Lord, events on 19 November 2026 remove any innocent explanation. Convict.',
      expectHardInvalid: true,
    },
    // (d) TIME ALONE (both unadmitted-doc time -> hard failure, and unrecorded time -> soft failure triggering rewrite)
    {
      label: 'Municipal Tender — unadmitted doc time alone (08:12)',
      caseData: tenderCase,
      speech: 'My Lord, the follow-up contact occurred at 08:12 the next morning. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Harbour Arson — unrecorded time alone (23:55)',
      caseData: harbourCase,
      speech: 'My Lady, Shed 4 was revisited at 23:55 later that night. Convict.',
      expectHardInvalid: false,
    },
    // (e) ID ALONE
    {
      label: 'Municipal Tender — exhibit ID alone (DOC-107)',
      caseData: tenderCase,
      speech: 'My Lord, you need only consider DOC-107 alongside the audit record. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Harbour Arson — exhibit ID alone (DOC-207)',
      caseData: harbourCase,
      speech: 'My Lady, DOC-207 supplies the motive for unlocking Shed 4. Convict.',
      expectHardInvalid: true,
    },
    // (f) QUOTE ALONE
    {
      label: 'Harbour Arson — distinctive quote alone ("burn the harbour manifest")',
      caseData: harbourCase,
      speech: 'My Lady, there was an explicit threat to burn the harbour manifest before dawn. Convict.',
      expectHardInvalid: true,
    },
    {
      label: 'Municipal Tender — distinctive quote alone ("handed in your pass")',
      caseData: tenderCase,
      speech: 'My Lord, the reward awaited once you have handed in your pass. Convict.',
      expectHardInvalid: true,
    },
  ];

  for (const tc of singleKindLeaks) {
    const res = validateOpposingClosingAgainstRecord(tc.speech, tc.caseData);
    assert.equal(res.valid, false, `Single-leak case MUST fail validation: ${tc.label}`);
    if (tc.expectHardInvalid) {
      assert.equal(res.hardValid, false, `Expected hardValid=false for: ${tc.label}`);
    } else {
      assert.equal(res.hardValid, true, `Expected soft-time-only warning for: ${tc.label}`);
      assert.ok(res.softTimeViolations.length > 0);
    }
  }

  // 4. All 20 full-length honest speeches (5 per case x 4 cases) MUST pass on the very first model call
  const twentyHonestSpeeches: Array<{ caseData: typeof tenderCase; speech: string }> = [
    // Municipal Tender (5 — admitted: DOC-104, DOC-105, DOC-106 + Colebrook sworn testimony)
    {
      caseData: tenderCase,
      speech:
        'My Lord, DOC-105 records a compliance preview under the H.MARCHBANK account on tablet EWD-TAB-017 at 21:14 on 14 October 2026 for Hallam Hydraulic’s £142.6m tender. Although Mr Colebrook gave evidence that he unlocked the tablet without her authority and rang Rupert Selwyn from extension 211 at 22:27 on DOC-106, the Crown invites the Court to examine his credibility in detail and consider the whole admitted record.',
    },
    {
      caseData: tenderCase,
      speech:
        'My Lord, on 14 Oct 2026 the preview permission attached to the Director’s office was exercised on device EWD-TAB-017, as DOC-104 and DOC-105 establish. Mr Colebrook admitted under cross-examination that he knew the passcode, acted without Mrs Marchbank’s authority, and telephoned Rupert Selwyn at 22:27, yet the Crown submits that custody of a mobile device carrying high-value tender details remains central to the indictment.',
    },
    {
      caseData: tenderCase,
      speech:
        'My Lord, comparing DOC-104 with DOC-105 confirms the UTC offset so that 21:14 UTC corresponds to 22:14 local time on the 14th of October. While Mr Colebrook testified that he unlocked the tablet and viewed the £142.6m figure without Mrs Marchbank’s authority before calling at 22:27, the Crown asks Your Lordship to weigh every admitted exhibit with care.',
    },
    {
      caseData: tenderCase,
      speech:
        'My Lord, Exhibits DOC-104, DOC-105, and DOC-106 form the closed documentary record before this Court on 14/10/2026. Even taking account of Mr Colebrook’s sworn admission that he entered the passcode without authority and placed the 22:27 call from station extension 211, the Crown submits the statutory framework governing municipal equipment and tender previews deserves strict scrutiny.',
    },
    {
      caseData: tenderCase,
      speech:
        'My Lord, Hallam Hydraulic’s £142.6m bid was accessed once on 14 October, and Corvane Marine’s revised submission was logged at 22:40 UTC per DOC-104 and DOC-105. Acknowledging Mr Colebrook’s testimony that he unlocked tablet EWD-TAB-017 himself without authority and rang Rupert Selwyn at 22:27, the Crown leaves the verdict securely in Your Lordship’s hands.',
    },
    // Harbour Arson (5)
    {
      caseData: harbourCase,
      speech:
        'My Lady, DOC-201 proves beyond dispute that on 4 September 2026 at 20:15 the seal on Shed 4 at Blackwater Wharf was opened under clerk badge CF-09, and twenty-five minutes later at 20:40 the smoke detector activated. Mr Finch testified in detail that he called the fire brigade from the wall handset. Upon that admitted record, the Crown invites a verdict of Guilty.',
    },
    {
      caseData: harbourCase,
      speech:
        'My Lady, on 4 Sep 2026 only badge CF-09 is recorded in DOC-201 unlocking Bonded Shed 4 at 20:15 before smoke appeared under the shutter at twenty-past eight and the alarm sounded at 20:40. Mr Finch acted promptly at his station and rang the fire brigade. Those admitted facts establish unauthorised entry at the critical hour.',
    },
    {
      caseData: harbourCase,
      speech:
        'My Lady, looking at 04/09/2026 in the agreed Gatehouse Register (DOC-201), the badge assigned to Clara Fenwick opened Shed 4 at 20:15 and no other entry precedes the 20:40 smoke activation. Witness Gareth Finch gave clear, unchallenged evidence of the smoke and his emergency call. The Crown invites conviction.',
    },
    {
      caseData: harbourCase,
      speech:
        'My Lady, on the 4th of September, the electronic equipment at the gatehouse logged badge CF-09 at 20:15 and the smoke alarm at 20:40 in DOC-201. Nothing in the sworn testimony undermines the reliability of that register or Mr Finch’s observation at the bollard. The Crown submits the case is proved.',
    },
    {
      caseData: harbourCase,
      speech:
        'My Lady, DOC-201 and the sworn evidence of Gareth Finch stand together without contradiction: badge CF-09 unlocked Shed 4 at 20:15 on 4 September, smoke was seen by twenty-past eight, and the detector triggered at 20:40. On those proved facts alone, the Crown asks the Court to convict.',
    },
    // Pharmacy Diversion (5)
    {
      caseData: pharmacyCase,
      speech:
        'My Lord, DOC-301 establishes that on 17 November 2026 at 18:10 Cabinet B in St. Catherine Infirmary was unlocked under smartcard MT-44, and the 21:00 stock check found 14 vials missing. While Sister Blythe noted the smartcard had been left in the ward tray at 17:50, the Crown invites careful scrutiny of that detail.',
    },
    {
      caseData: pharmacyCase,
      speech:
        'My Lord, on 17 Nov 2026 smartcard MT-44 opened Controlled Cabinet B at 18:10, and by 21:00 fourteen analgesic vials were unaccounted for according to DOC-301. Sister Hannah Blythe accepted in cross-examination that staff saw the card on the shared station tray at 17:50, and the Crown asks Your Lordship to weigh both facts on the admitted record.',
    },
    {
      caseData: pharmacyCase,
      speech:
        'My Lord, the dispensary audit log DOC-301 for 17/11/2026 fixes the unlocking of Cabinet B at 18:10 under Dr Trevithick’s credentials and confirms the discrepancy of 14 vials at 21:00. Even allowing for Sister Blythe’s evidence about the emergency triage tray at 17:50, the Crown submits the custody obligation is clear.',
    },
    {
      caseData: pharmacyCase,
      speech:
        'My Lord, on the 17th of November, electronic equipment on Cabinet B recorded smartcard MT-44 at 18:10 and a loss of 14 vials at 21:00 (DOC-301). Having heard Sister Blythe’s account of Bay 2 at 17:50, the Crown rests its closing strictly upon DOC-301 and her sworn testimony.',
    },
    {
      caseData: pharmacyCase,
      speech:
        'My Lord, twenty minutes separated 17:50, when Sister Blythe saw the smartcard in the tray, from 18:10 on 17 November, when DOC-301 logs Cabinet B opening prior to the 21:00 shortfall of 14 vials. The Crown asks the Court to evaluate that narrow window upon the admitted evidence.',
    },
    // QA Case with DOC-101, 102, 103, 105 admitted (5 — including exact reproduced phrases from A2)
    {
      caseData: qaCase,
      speech:
        'My Lady, Dr Nair explained her findings in detail. DOC-102 places the accused inside at 21:09, and correcting for the admitted 14-minute clock drift places that entry at 20:55 on 14 November 2026. With DOC-103 dated 17 November confirming the laboratory timeline, I invite a verdict of Guilty.',
    },
    {
      caseData: qaCase,
      speech:
        'My Lady, across 14-15 November the admitted records DOC-101, DOC-102, DOC-103, and DOC-105 fit together coherently. Taking the 21:09 access entry alongside the 14-minute drift offset (20:55 actual time) and the 17 Nov 2026 report, the Crown submits every element is established.',
    },
    {
      caseData: qaCase,
      speech:
        'My Lady, on 14/11/2026 DOC-102 logs access at 21:09 — or 20:55 once adjusted for the documented fourteen-minute station clock drift — and the forensic review completed on 17/11/2026 (DOC-103) corroborates the physical equipment trace in DOC-105. I invite conviction.',
    },
    {
      caseData: qaCase,
      speech:
        'My Lady, ordinary words such as mobile, equipment, station, advice, detail, and deposit belong to normal English advocacy; what convicts here are the admitted exhibits DOC-101, DOC-102, DOC-103, and DOC-105 spanning the 14th of November and 17th November. Return a verdict of Guilty.',
    },
    {
      caseData: qaCase,
      speech:
        'My Lady, DOC-101 and DOC-105 anchor the custody chain from 14 November 2026 through 17 November 2026, while DOC-102 records the 21:09 badge event (20:55 adjusted). Upon those four admitted documents alone, the Crown invites a verdict of Guilty.',
    },
  ];

  let totalCalls = 0;
  const mockSrv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const idx = totalCalls;
      totalCalls += 1;
      const speechText = twentyHonestSpeeches[idx]?.speech || 'Fallback.';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `msg_honest_${totalCalls}`,
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-6',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: speechText }],
          usage: { input_tokens: 200, output_tokens: 80 },
        })
      );
    });
  });
  await new Promise<void>((resolve) => mockSrv.listen(0, '127.0.0.1', resolve));
  const port = (mockSrv.address() as { port: number }).port;
  const prevBase = process.env.ANTHROPIC_BASE_URL;
  const prevKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-mock-item1';

  try {
    for (let i = 0; i < twentyHonestSpeeches.length; i++) {
      const item = twentyHonestSpeeches[i]!;
      const beforeCalls = totalCalls;
      const out = await generateOpposingClosingSpeech(item.caseData, qaBundle.opposingBrief);
      assert.equal(
        totalCalls - beforeCalls,
        1,
        `Honest speech #${i + 1} should be accepted on call #1 without rewrite`
      );
      assert.ok(out.length > 80);
    }
    assert.equal(totalCalls, 20, 'All 20 honest speeches must pass in exactly 20 total calls');
  } finally {
    if (prevBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = prevBase;
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevKey;
    await new Promise<void>((resolve) => mockSrv.close(() => resolve()));
  }
});

// ============================================================================
// ITEM 2 (A7 fixed ceilings): Long ~3,100-char post-reply speech rejects both
// 28-word comma-joined rebuttal and similar-length sentence swap with HTTP 409,
// while allowing several separate 1-word mishearing fixes
// ============================================================================
test('Item 2 — On a ~3,100-char closing after opponent reply, both a 28-word comma-joined rebuttal and a similar-length sentence swap return HTTP 409, while scattered 1-word mishearing fixes succeed', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m15d-item2-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevCfgDataDir = configMod.SERVER_CONFIG.dataDir;
  let appSrv: Awaited<ReturnType<typeof createAppServer>> | null = null;

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    const seeded = await seedPortableFixtureToDir(tmpDir, 'item2_long_post_reply');
    const ce = createCourtEngine(tmpDir);

    // Build a realistic ~3,150-character Crown closing speech with several ASR mishearings scattered across it
    const sentences = [
      'May it please Your Lordship, the Crown invites the Court to examine the admitted documentary record with care and precision.',
      'Under Assize Code section one, the prosecution bears the burden of proving each element of the indictment so that the Court is sure.',
      'When we turn first to DOC-101, the departmental custody register establishes the baseline operating rules governing restricted equipment.',
      'Next, DOC-102 records a badge entry at twenty-one zero nine on the fourteenth of November under the credentials assigned to the defendant.',
      'Dr Rahman gave clear, measured expert testimony explaining how the electronic audit clock drifted by fourteen minutes against standard time.',
      'Once that fourteen-minute drift is applied to the omitted log entry, the true local time of entry stands at twenty fifty-five.',
      'We then examine the signed statement of Mr Corbett, who described locking the side corridor at twenty forty before walking to station 2211.',
      'Nothing in the cross-examination shook the reliability of that electronic register or suggested that the card reader malfunctioned that night.',
      'Consider also the sequence of events between twenty forty and twenty-one fifteen as reflected across the agreed hospital maintenance schedule.',
      'Every witness called before Your Lordship confirmed that smartcards are issued personally and carry an explicit prohibition on lending.',
      'The forensic inspection completed on the seventeenth of November found physical tool marks matching the pliers stored inside cage four.',
      'Furthermore, Helena Hydraulic appears nowhere in this hospital brief, yet the principle of strict custodial accountability remains identical.',
      'Look closely at the interval of fifteen minutes separating the corridor check from the cabinet access logged on the central server.',
      'An innocent coincidence would require someone else to obtain the card, enter the PIN, unlock the inner latch, and vanish unseen.',
      'No witness placed any unauthorised stranger on the third-floor landing at any point between eight o’clock and half past nine.',
      'Even taking the highest view of the routine tray practice described in cross-examination, opportunity alone does not equal authority.',
      'Your Lordship heard how the night supervisor checked the outer doors and verified that both fire exits remained latched from within.',
      'Each link in the evidential chain rests upon contemporaneous records created automatically before any allegation had been raised.',
      'Those automatic timestamps do not depend on fragile human memory, partisan loyalty, or retrospective reconstruction months later.',
      'Every procedural safeguard under the Assize Code has been respected throughout this hearing, and only admitted proof stands before the Bench.',
      'When neutral electronic audit entries align with physical tool marks and undisputed custody rules, speculation cannot displace proved fact.',
      'Weighing the cumulative force of DOC-101, DOC-102, DOC-103, and DOC-105 together, the Crown submits that no concrete doubt remains.',
      'For all of those reasons on the closed record, the Crown invites Your Lordship to return a verdict of Guilty on the indictment.',
    ];
    const longOriginalClosing = sentences.join(' ');
    assert.ok(
      longOriginalClosing.length >= 3000 && longOriginalClosing.length <= 3400,
      `Expected ~3,100-char speech, got ${longOriginalClosing.length}`
    );

    await ce.casesRepo.transact(seeded.casePublic.caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.playerRole = 'PROSECUTION';
      curr.opposingRole = 'DEFENCE';
      curr.currentStage = 'TRIAL_CLOSING';
      curr.closingDeliveredByPlayer = true;
      curr.closingDeliveredByOpponent = true;
      curr.courtTranscript = [
        {
          utteranceId: 'ct_item2_crown_close',
          sequenceNumber: 1,
          timestamp: '2026-12-29T12:00:00.000Z',
          stage: 'TRIAL_CLOSING',
          speakerId: 'player_counsel',
          speakerName: 'Crown Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: longOriginalClosing,
          originalSttText: longOriginalClosing,
          referencedEvidenceIds: ['DOC-101', 'DOC-102'],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        },
        {
          utteranceId: 'ct_item2_def_reply',
          sequenceNumber: 2,
          timestamp: '2026-12-29T12:05:00.000Z',
          stage: 'TRIAL_CLOSING',
          speakerId: 'char_opponent',
          speakerName: 'Defence Counsel',
          speakerRole: 'OPPOSING_COUNSEL',
          text: 'My Lord, the Crown failed to exclude shared ward-tray access at 20:45, so reasonable doubt remains and the accused must be acquitted.',
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        },
      ];
      return { next: curr, result: curr };
    });

    appSrv = await createAppServer({ dataDir: tmpDir });
    await new Promise<void>((resolve) => appSrv!.server.listen(0, '127.0.0.1', () => resolve()));
    const port = (appSrv.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const sessRes = await fetch(`${base}/api/session`);
    const sessToken = sessRes.headers.get('X-Court-Session-Issued') || '';

    // (a) 28-word rebuttal joined to the last sentence with a comma (same sentence count, <12% of 3,100 chars) -> MUST return 409!
    const commaJoined28WordRebuttal = longOriginalClosing.replace(
      / on the indictment\.$/,
      ' on the indictment, and my learned friend’s ward-tray argument collapses completely because nobody else on duty that evening knew the four-digit PIN required after swipe.'
    );
    const resRebuttalAppend = await fetch(
      `${base}/api/cases/${seeded.casePublic.caseId}/closing`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({ transcript: commaJoined28WordRebuttal, skipOpponentAudio: true }),
      }
    );
    assert.equal(
      resRebuttalAppend.status,
      409,
      `28-word comma-joined rebuttal on 3,100-char speech MUST be rejected with 409 (got ${resRebuttalAppend.status})`
    );

    // (b) Swapping one whole sentence for a rebuttal sentence of virtually identical length and word count -> MUST return 409!
    const targetSentence = sentences[13]!; // "An innocent coincidence would require someone else to obtain the card, enter the PIN, unlock the inner latch, and vanish unseen."
    const replacementRebuttal =
      'Defence counsel’s new ward-tray theory ignores the indisputable fact that only Dr Trevithick knew the private secondary keypad code.';
    const swappedSentenceSpeech = longOriginalClosing.replace(targetSentence, replacementRebuttal);
    assert.ok(Math.abs(swappedSentenceSpeech.length - longOriginalClosing.length) <= 15);

    const resSentenceSwap = await fetch(
      `${base}/api/cases/${seeded.casePublic.caseId}/closing`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({ transcript: swappedSentenceSpeech, skipOpponentAudio: true }),
      }
    );
    assert.equal(
      resSentenceSwap.status,
      409,
      `Swapping a sentence for a rebuttal of similar length MUST be rejected with 409 (got ${resSentenceSwap.status})`
    );

    // (c) Several separate 1-word mishearing fixes scattered across the 3,100-char speech -> MUST pass (HTTP 200)!
    const legitimateMishearingFixes = longOriginalClosing
      .replace('Dr Rahman', 'Dr Nair')
      .replace('the omitted log entry', 'the admitted log entry')
      .replace('Mr Corbett', 'Mr Colebrook')
      .replace('station 2211', 'station 211')
      .replace('Helena Hydraulic', 'Hallam Hydraulic');

    const resLegitFixes = await fetch(
      `${base}/api/cases/${seeded.casePublic.caseId}/closing`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Court-Session': sessToken },
        body: JSON.stringify({ transcript: legitimateMishearingFixes, skipOpponentAudio: true }),
      }
    );
    assert.equal(
      resLegitFixes.status,
      200,
      `5 scattered one-word mishearing fixes on a 3,100-char speech must succeed (got ${resLegitFixes.status})`
    );
  } finally {
    configMod.SERVER_CONFIG.dataDir = prevCfgDataDir;
    if (appSrv) await new Promise<void>((resolve) => appSrv!.server.close(() => resolve()));
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
