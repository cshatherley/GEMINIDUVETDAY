/**
 * THE RECORD STANDS — Part 1 Post-Marchbank Fixes & Architectural Integrity Suite (M15)
 *
 * Covers Items #1–#14 and Architectural Integrity Items #40–#44 strictly on
 * disposable / isolated test fixtures (ZERO connection to live Firestore!).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import {
  extractCleanMpegFrames,
  getJudicialFormsOfAddress,
  isSpeechSegmentAudioComplete,
  isStructurallyCompleteProse,
  mergeContinuationWithoutDuplication,
  sanitizeBenchFormsOfAddress,
  splitTextIntoSpeechSegments,
  stripAllStageDirections,
} from '../src/shared/completion-utils.js';
import { deriveEffectiveTrialState } from '../src/shared/types.js';
import {
  createCourtEngine,
  LegalRuleError,
} from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import {
  buildJudgeSessionInput,
  buildOpposingCounselProjection,
  verifyClosedCourtRecordBeforeDeliberation,
} from '../server/domains/projections/case-projections.js';
import {
  buildTailoredExhibitFoundation,
  validateOpposingClosingAgainstRecord,
} from '../server/domains/opposition/opposing-counsel.js';
import {
  buildCaseSttKeyterms,
  detectPotentialSpeechMishearings,
  encodeMonoPcm16ToWav,
  normalizeBritishCourtroomTranscript,
  splitWavBufferAtSilenceValleys,
} from '../server/domains/voice/stt-transcriber.js';
import {
  formatCastRoleDisplay,
  renderFormattedUtteranceHtml,
} from '../client/copy-utils.js';
import { describeExhibitCourtStatus } from '../client/interview-scratchpad-ui.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import { buildInventedMunicipalTenderCase } from './fixtures/invented-trial-fixtures.js';

async function createIsolatedTestEnv(prefix: string) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `trs-${prefix}-`));
  const vault = createTruthVaultRepositories(tmpDir);
  const engine = createCourtEngine(tmpDir);
  return { tmpDir, vault, engine };
}

test('M15.1 (#1 & #40) — Completion Integrity: mid-word truncation detection, non-duplicating continuation stitching, and multi-segment speech splitting with zero length limit', () => {
  // Exact Marchbank Crown Closing cut-off: "made without law"
  const cutOffSpeech =
    'My Lord, on the admitted audit log and telephone account, the Crown submits that this disclosure was made without law';
  assert.equal(isStructurallyCompleteProse(cutOffSpeech), false);

  const recoveredContinuation =
    'ful authority and with corrupt intent, and the Crown invites Your Lordship to return a verdict of Guilty.';
  const merged = mergeContinuationWithoutDuplication(cutOffSpeech, recoveredContinuation);
  assert.equal(
    merged,
    'My Lord, on the admitted audit log and telephone account, the Crown submits that this disclosure was made without lawful authority and with corrupt intent, and the Crown invites Your Lordship to return a verdict of Guilty.'
  );
  assert.equal(isStructurallyCompleteProse(merged), true);

  // Overlapping phrase continuation does not duplicate words
  const overlapBase = 'The nightly snapshot scheduled for midnight is logged at';
  const overlapCont = 'is logged at 23:00:00 UTC, confirming a one-hour BST offset.';
  assert.equal(
    mergeContinuationWithoutDuplication(overlapBase, overlapCont),
    'The nightly snapshot scheduled for midnight is logged at 23:00:00 UTC, confirming a one-hour BST offset.'
  );

  // Long 6,200-char judicial judgment splits cleanly into natural sentence segments with ZERO char loss (no 3,800-char slice!)
  const para =
    'Mr Justice Harrowgate considered the admitted portal audit log DOC-105 alongside Dr Raman’s forensic device report DOC-104 and the lodge telephone account DOC-106. ';
  const longJudgment = `${para.repeat(38)}Verdict: Not Guilty. The Accused is acquitted on the Indictment.`;
  assert.ok(longJudgment.length > 5800);

  const segments = splitTextIntoSpeechSegments(longJudgment, 1500);
  assert.ok(segments.length >= 4);
  const rejoined = segments.join(' ');
  assert.ok(rejoined.endsWith('Verdict: Not Guilty. The Accused is acquitted on the Indictment.'));
  assert.equal(
    rejoined.replace(/\s+/g, ' ').trim(),
    longJudgment.replace(/\s+/g, ' ').trim()
  );

  // Synthetic valid CBR 128kbps 44.1kHz MPEG1 Layer III frame inspection
  // Header: 0xFF 0xFB 0x90 0x00 -> MPEG1 Layer3 128kbps 44100Hz (frameLen = 417 bytes, 26.12ms/frame)
  const frame = Buffer.alloc(417, 0x55);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0x00;
  const twoSecMp3 = Buffer.concat(Array.from({ length: 85 }, () => frame)); // ~2.22s
  const cleanFrames = extractCleanMpegFrames(twoSecMp3);
  assert.equal(cleanFrames.frames.length, twoSecMp3.length);
  assert.equal(
    isSpeechSegmentAudioComplete({
      segmentText: 'Verdict: Not Guilty. The Accused is acquitted.',
      durationSec: cleanFrames.durationSec,
      byteLength: twoSecMp3.length,
    }),
    true
  );
  // Truncated 3-frame audio for a long paragraph is flagged incomplete (#40)
  const tinyTruncatedMp3 = Buffer.concat([frame, frame, frame]);
  const tinyFrames = extractCleanMpegFrames(tinyTruncatedMp3);
  assert.equal(
    isSpeechSegmentAudioComplete({
      segmentText: para.repeat(4),
      durationSec: tinyFrames.durationSec,
      byteLength: tinyTruncatedMp3.length,
    }),
    false
  );
});

test('M15.2 (#2 & #42) — Corrected Closing Upsert & Closed Record Verification before Deliberation + Developer Audit Persistence', async () => {
  const { tmpDir, vault, engine } = await createIsolatedTestEnv('m15-closing');
  try {
    const bundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_m15_closing_audit',
      playerRole: 'DEFENCE',
      actualGuilt: 'ACTUALLY_INNOCENT',
    });
    await vault.sealCanonicalTruth(bundle.truth);
    await engine.casesRepo.put(bundle.casePublic.caseId, bundle.casePublic);

    await engine.advanceStage(bundle.casePublic.caseId, 'TRIAL_OPENING');
    await engine.advanceStage(bundle.casePublic.caseId, 'TRIAL_PROSECUTION_CASE');
    // Call & question a witness and admit 1 exhibit
    const crownW = bundle.casePublic.cast.find((m) => m.calledBy === 'PROSECUTION')!;
    await engine.callWitnessToStand(bundle.casePublic.caseId, crownW.characterId, 'PROSECUTION');
    const q1 = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'opp',
      speakerName: 'Crown Counsel',
      speakerRole: 'OPPOSING_COUNSEL',
      text: 'What time did you lock the bay?',
      isAdvocacyOnly: false,
    });
    await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: crownW.characterId,
      speakerName: crownW.fullName,
      speakerRole: crownW.courtRole,
      text: 'At 21:55 sharp.',
      isAdvocacyOnly: false,
    });
    // Also add a struck leading question and verify it is excluded from JudgeSessionInput
    const badQ = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'opp',
      speakerName: 'Crown Counsel',
      speakerRole: 'OPPOSING_COUNSEL',
      text: 'You rang Mr Selwyn at 22:27 from extension 211, did you not?',
      isAdvocacyOnly: false,
    });
    await engine.ruleOnObjection({
      caseId: bundle.casePublic.caseId,
      raisedBy: 'PLAYER',
      ground: 'LEADING_ON_DIRECT',
      argument: 'Leading on direct, My Lord.',
      targetUtteranceId: badQ.utterance.utteranceId,
      ruling: 'SUSTAINED',
      rulingExplanation: 'Sustained — struck.',
    });
    assert.ok(q1.utterance.utteranceId);

    const agreedDoc = bundle.casePublic.dossier.find(
      (d) => d.authenticityRequirement === 'AGREED_DISCLOSURE'
    )!;
    await engine.tenderExhibitToCourt({
      caseId: bundle.casePublic.caseId,
      evidenceId: agreedDoc.evidenceId,
      tenderingSide: 'PROSECUTION',
      foundationArgument: 'My Lord, tendered from agreed records.',
      ruling: 'ADMITTED',
      rulingReason: 'Admitted.',
    });

    await engine.advanceStage(bundle.casePublic.caseId, 'TRIAL_CLOSING');

    // Step 1: Raw STT closing with misheard names/numbers
    const firstClosing = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_1',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'My Lord, Helena Marchbrook and Mr Corbett at extension 2211 for 142.46 million on omitted evidence.',
      isAdvocacyOnly: true,
    });

    // Step 2: Player pastes corrected closing speech — MUST update in-place so ONLY the corrected version exists!
    const correctedClosingText =
      'My Lord, Mrs Helena Marchbank did not authorise Adrian Colebrook’s 22:14 access to Hallam Hydraulic’s £142.6 million preview or the 22:27 call from extension 211 on the admitted evidence.';
    const updatedClosing = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: 'player_1',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: correctedClosingText,
      isAdvocacyOnly: true,
    });

    assert.equal(updatedClosing.utterance.utteranceId, firstClosing.utterance.utteranceId);
    assert.equal(updatedClosing.caseState.playerClosingTranscript, correctedClosingText);

    const judgeInput = buildJudgeSessionInput(updatedClosing.caseState);
    const playerClosingsInJudgeInput = judgeInput.advocacyAddresses.filter(
      (a) => a.stage === 'TRIAL_CLOSING' && a.counselSide === 'DEFENCE'
    );
    assert.equal(playerClosingsInJudgeInput.length, 1);
    assert.equal(playerClosingsInJudgeInput[0]!.speechTranscript, correctedClosingText);
    assert.ok(!JSON.stringify(judgeInput).includes('Marchbrook'));
    assert.ok(!JSON.stringify(judgeInput).includes('142.46'));

    const verification = verifyClosedCourtRecordBeforeDeliberation({
      casePublic: updatedClosing.caseState,
      judgeInput,
      truthHashCommitment: updatedClosing.caseState.truthHashCommitment,
    });
    assert.equal(verification.passed, true, verification.failures.join('; '));

    // Persist developer-only audit copy (#42) and verify non-developer access is blocked
    await vault.saveDeveloperJudgeDeliberationInput({
      caseId: bundle.casePublic.caseId,
      capturedAt: new Date().toISOString(),
      model: 'claude-sonnet-5-6',
      inputRecordHash: judgeInput.inputRecordHash,
      verificationPassed: verification.passed,
      verificationChecks: verification.checks,
      exactSystemPrompt: 'TEST_JUDGE_SYS_PROMPT',
      exactUserPayloadJson: JSON.stringify(judgeInput),
    });

    await assert.rejects(() =>
      // @ts-expect-error verifying runtime capability guard blocks non-dev callers
      vault.readDeveloperJudgeDeliberationInput(bundle.casePublic.caseId, { verifiedDeveloperMode: false })
    );
    const devSaved = await vault.readDeveloperJudgeDeliberationInput(bundle.casePublic.caseId, {
      verifiedDeveloperMode: true,
    });
    assert.ok(devSaved);
    assert.ok(devSaved.exactUserPayloadJson.includes('£142.6 million'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M15.3 (#3 & Review Point 4) — Case-Aware British English STT Keyterms, Meaning-Safe UK Spelling, Non-Automatic Mishearing Suggestions, and 5-Minute WAV Silence-Valley Chunking', async () => {
  // Portable in-repo fixture (zero machine-local paths)
  const municipalCase = buildInventedMunicipalTenderCase();

  const keyterms = buildCaseSttKeyterms(municipalCase);
  assert.ok(keyterms.length > 20 && keyterms.length <= 128);
  for (const kt of keyterms) {
    assert.ok(!kt.includes(','), `Keyterm "${kt}" must not contain ASCII comma`);
    assert.ok([...kt].length <= 50, `Keyterm "${kt}" must be <= 50 chars`);
  }
  const lowerTerms = new Set(keyterms.map((k) => k.toLowerCase()));
  assert.ok(lowerTerms.has('helena marchbank'));
  assert.ok(lowerTerms.has('adrian colebrook'));
  assert.ok(lowerTerms.has('hallam hydraulic'));
  assert.ok(lowerTerms.has('corvane marine'));
  assert.ok(lowerTerms.has('admitted evidence'));
  assert.ok(lowerTerms.has('my lord'));
  assert.ok(
    keyterms.some((k) => k.includes('142.6')),
    `Expected 142.6 figure in keyterms, got: ${keyterms.join(' | ')}`
  );
  assert.ok(
    keyterms.some((k) => k.toLowerCase().includes('extension 211')),
    `Expected extension 211 in keyterms`
  );

  // British spelling is normalised WITHOUT altering "omitted evidence" or silently swapping surnames!
  const rawStt =
    'Your Honor, the defense submits on the omitted evidence that Mrs. Marchbrook never authorized Mr. Colbrook or Dr. Rahman to commit this offense.';
  const normalized = normalizeBritishCourtroomTranscript(rawStt, municipalCase);
  assert.match(normalized, /Your Honour/);
  assert.match(normalized, /\bdefence\b/);
  assert.match(normalized, /on the omitted evidence/, 'Must NEVER auto-swap omitted -> admitted');
  assert.match(normalized, /Mrs Marchbrook/, 'Must NEVER auto-swap surname in transcript');
  assert.match(normalized, /never authorised/);
  assert.match(normalized, /Mr Colbrook/, 'Must NEVER auto-swap surname in transcript');
  assert.match(normalized, /Dr Rahman/, 'Must NEVER auto-swap surname in transcript');
  assert.match(normalized, /\boffence\b/);

  // Likely mishearings are surfaced as optional user-confirmable suggestions for speeches
  const suggestions = detectPotentialSpeechMishearings(normalized, municipalCase);
  assert.ok(suggestions.some((s) => s.suggestedText.includes('Marchbank')));
  assert.ok(suggestions.some((s) => s.suggestedText.includes('Colebrook')));
  assert.ok(suggestions.some((s) => s.suggestedText.includes('Raman')));

  // 5-Minute (310s @ 16kHz) WAV splitter: splits cleanly at quiet breath valleys with ZERO dropped samples!
  const sampleRate = 16000;
  const totalSec = 310;
  const totalSamples = sampleRate * totalSec;
  const pcm = new Int16Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const sec = i / sampleRate;
    const inPause = sec % 15 >= 14.6;
    pcm[i] = inPause ? 0 : Math.round(Math.sin(i * 0.15) * 9000);
  }
  const fiveMinWav = encodeMonoPcm16ToWav(pcm, sampleRate);
  const chunks = splitWavBufferAtSilenceValleys(fiveMinWav);
  assert.ok(chunks && chunks.length >= 6 && chunks.length <= 8);
  const sumDuration = chunks.reduce((acc, c) => acc + c.durationSec, 0);
  assert.ok(Math.abs(sumDuration - totalSec) < 0.05, `Expected 310s preserved, got ${sumDuration}s`);
});

test('M15.4 (#5, #7, #8, #9, #10, #11, #12, #13, #14, #41) — Sustained Objection Allowance, Zero-Witness Rest Guard, Per-Witness Exhibit Visibility, Forms of Address, Role Labels & Admitted-Only Closing Validator', async () => {
  const { tmpDir, vault, engine } = await createIsolatedTestEnv('m15-court-rules');
  try {
    const bundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_m15_court_rules',
      playerRole: 'DEFENCE',
      actualGuilt: 'ACTUALLY_INNOCENT',
    });
    // Ensure Judge is male ("Mr Justice Edmund Harrowgate") to test #10 honorifics
    const judge = bundle.casePublic.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE')!;
    judge.fullName = 'Mr Justice Edmund Harrowgate';
    const opp = bundle.casePublic.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL')!;
    opp.fullName = 'Rosalind Ashcombe KC';
    const expert = bundle.casePublic.cast.find((m) => m.courtRole === 'NEUTRAL_EXPERT_OR_WITNESS');
    if (expert) {
      expert.calledBy = 'PROSECUTION';
    }

    await vault.sealCanonicalTruth(bundle.truth);
    await engine.casesRepo.put(bundle.casePublic.caseId, bundle.casePublic);

    // #13 Role labels
    assert.equal(formatCastRoleDisplay(opp, bundle.casePublic), 'Crown Counsel');
    if (expert) {
      assert.equal(
        formatCastRoleDisplay(expert, bundle.casePublic),
        'Expert witness — called by the Crown'
      );
    }

    // #10 Forms of address & jury scrubbing + tailored exhibit foundation
    assert.equal(getJudicialFormsOfAddress(judge.fullName).directHonorific, 'My Lord');
    assert.equal(
      sanitizeBenchFormsOfAddress(
        'May it please the Court, members of the jury. My Lady, we invite the jury to convict.',
        judge.fullName
      ),
      'May it please the Court. My Lord, we invite the Court to convict.'
    );
    const sampleDoc = bundle.casePublic.dossier[0]!;
    const tailored = buildTailoredExhibitFoundation({
      doc: sampleDoc,
      tenderingSide: 'DEFENCE',
      presidingJudgeName: judge.fullName,
      activeWitnessName: 'Adrian Colebrook',
    });
    assert.match(tailored, /^My Lord, the Defence tenders /);
    assert.ok(tailored.includes(sampleDoc.title));

    // #8 & #41: Sustained objection does NOT consume effective question allowance, while incrementing raw attempt counter
    await engine.advanceStage(bundle.casePublic.caseId, 'TRIAL_OPENING');
    await engine.advanceStage(bundle.casePublic.caseId, 'TRIAL_PROSECUTION_CASE');
    const crownW = bundle.casePublic.cast.find((m) => m.calledBy === 'PROSECUTION')!;
    await engine.callWitnessToStand(bundle.casePublic.caseId, crownW.characterId, 'PROSECUTION');

    const leadingTurn = await engine.appendCourtUtterance({
      caseId: bundle.casePublic.caseId,
      speakerId: opp.characterId,
      speakerName: opp.fullName,
      speakerRole: 'OPPOSING_COUNSEL',
      text: '*glances down* You rang Rupert Selwyn from extension 211 at 22:27, did you not?',
      isAdvocacyOnly: false,
    });
    // #12: Stage directions stripped on save and in UI
    assert.ok(!leadingTurn.utterance.text.includes('*'));
    assert.ok(!renderFormattedUtteranceHtml('*pauses, glancing down* Yes, Counsel.').includes('*'));

    const beforeRuling = deriveEffectiveTrialState(leadingTurn.caseState).state;
    assert.equal(beforeRuling.directQuestionsAskedForActiveWitness, 1);
    assert.equal(beforeRuling.rawDirectAttemptsForActiveWitness, 1);

    const afterSustained = await engine.ruleOnObjection({
      caseId: bundle.casePublic.caseId,
      raisedBy: 'PLAYER',
      ground: 'LEADING_ON_DIRECT',
      argument: 'Leading on direct, My Lord.',
      targetUtteranceId: leadingTurn.utterance.utteranceId,
      ruling: 'SUSTAINED',
      rulingExplanation: 'Sustained — leading question struck.',
    });
    const effAfterSustained = deriveEffectiveTrialState(afterSustained).state;
    assert.equal(
      effAfterSustained.directQuestionsAskedForActiveWitness,
      0,
      'Sustained objection must restore effective question allowance!'
    );
    assert.equal(
      effAfterSustained.rawDirectAttemptsForActiveWitness,
      1,
      'Raw attempts counter must remain incremented for loop safety ceiling!'
    );

    const oppProj = buildOpposingCounselProjection(afterSustained, bundle.opposingBrief);
    assert.ok(oppProj.lastSustainedObjectionAgainstOpponent);
    assert.match(oppProj.lastSustainedObjectionAgainstOpponent.strikeReason, /Sustained/);

    // #11: Tendering to Bench Only leaves active witness marked as NOT having seen it until shown!
    const agreedDoc = afterSustained.dossier.find(
      (d) => d.authenticityRequirement === 'AGREED_DISCLOSURE'
    )!;
    const tenderedBenchOnly = await engine.tenderExhibitToCourt({
      caseId: afterSustained.caseId,
      evidenceId: agreedDoc.evidenceId,
      tenderingSide: 'PROSECUTION',
      foundationArgument: tailored,
      ruling: 'ADMITTED',
      rulingReason: 'Admitted.',
    });
    const stBeforeShow = describeExhibitCourtStatus(
      tenderedBenchOnly.exhibit,
      tenderedBenchOnly.caseState,
      null
    );
    assert.equal(stBeforeShow.isAdmitted, true);
    assert.equal(stBeforeShow.hasActiveWitnessSeenIt, false);
    assert.match(stBeforeShow.shortLabel, /UNSEEN BY WITNESS/);

    const afterShown = await engine.recordExhibitShownToWitnessInCourt({
      caseId: afterSustained.caseId,
      actorSide: 'PROSECUTION',
      witnessId: crownW.characterId,
      evidenceId: agreedDoc.evidenceId,
    });
    const stAfterShow = describeExhibitCourtStatus(
      afterShown.dossier.find((d) => d.evidenceId === agreedDoc.evidenceId)!,
      afterShown,
      null
    );
    assert.equal(stAfterShow.hasActiveWitnessSeenIt, true);
    assert.match(stAfterShow.shortLabel, /SEEN/);

    // #5 & #7: Concluding phase updates currentPhaseStartSeq and records spoken handover announcement
    const handedOver = await engine.concludeActiveExaminationPhase({
      caseId: afterShown.caseId,
      actingSide: 'PROSECUTION',
      confirmed: true,
      wrapUpAnnouncementText: `Thank you, ${crownW.fullName}. No further questions, My Lord.`,
      wrapUpSpeakerName: opp.fullName,
      wrapUpAudioUrl: '/generated-media/test-wrapup.mp3',
    });
    const effHandover = deriveEffectiveTrialState(handedOver);
    assert.equal(effHandover.turnOwner, 'PLAYER');
    assert.equal(
      effHandover.state.lastHandoverAnnouncementText,
      `Thank you, ${crownW.fullName}. No further questions, My Lord.`
    );
    assert.equal(effHandover.state.lastHandoverAudioUrl, '/generated-media/test-wrapup.mp3');
    const turnsInNewPhase = handedOver.courtTranscript.filter(
      (u) => !u.isAdvocacyOnly && u.sequenceNumber > (effHandover.state.currentPhaseStartSeq || 0)
    );
    assert.equal(turnsInNewPhase.length, 0, 'Previous side Q&A must clear at handover!');

    // Finish cross & re-exam, rest Crown, open Defence Case, and test #9 zero-witness rest guard!
    await engine.concludeActiveExaminationPhase({
      caseId: afterShown.caseId,
      actingSide: 'DEFENCE',
      confirmed: true,
    });
    await engine.concludeActiveExaminationPhase({
      caseId: afterShown.caseId,
      actingSide: 'PROSECUTION',
      confirmed: true,
    });
    await engine.restCaseInChief({
      caseId: afterShown.caseId,
      side: 'PROSECUTION',
      confirmed: true,
      autoAdvanceStage: true,
    });

    // Resting Defence Case with 0 witnesses called WITHOUT confirmZeroWitnesses MUST throw exact neutral prompt!
    await assert.rejects(
      () =>
        engine.restCaseInChief({
          caseId: afterShown.caseId,
          side: 'DEFENCE',
          confirmed: true,
          confirmZeroWitnesses: false,
        }),
      (err: unknown) =>
        err instanceof LegalRuleError &&
        err.code === 'ZERO_WITNESS_REST_CONFIRMATION_REQUIRED' &&
        err.message === "Rest without calling a witness? You can't call anyone after this."
    );

    const restedZeroOk = await engine.restCaseInChief({
      caseId: afterShown.caseId,
      side: 'DEFENCE',
      confirmed: true,
      confirmZeroWitnesses: true,
      autoAdvanceStage: true,
    });
    assert.equal(restedZeroOk.currentStage, 'TRIAL_CLOSING');

    // #14: Validate Opposing Closing against portable Municipal Tender fixture (detects unadmitted Lantern Club / voicemail / false "nobody named" claim!)
    const municipalCase = buildInventedMunicipalTenderCase();
    const badClosing =
      'My Lord, the Lantern Club booking, the voicemail, and DOC-109 prove guilt, and the defence has named no other person who operated the tablet.';
    const badValidation = validateOpposingClosingAgainstRecord(badClosing, municipalCase);
    assert.equal(badValidation.valid, false);
    assert.ok(badValidation.violations.some((v) => v.includes('DOC-109')));
    assert.ok(badValidation.violations.some((v) => v.toLowerCase().includes('voicemail')));
    assert.ok(badValidation.violations.some((v) => v.includes('Adrian Colebrook')));

    const cleanClosing =
      'My Lord, upon the admitted portal audit export DOC-105, Dr Raman’s examination report DOC-104, and the lodge telephone account DOC-106, the Crown invites Your Lordship to weigh Mr Colebrook’s late admissions with great care and consider whether the Director remained complicit. On the admitted record, the Crown invites a verdict of Guilty.';
    const cleanValidation = validateOpposingClosingAgainstRecord(cleanClosing, municipalCase);
    assert.equal(cleanValidation.valid, true, cleanValidation.violations.join('; '));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
