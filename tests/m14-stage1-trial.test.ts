/**
 * M14 (Stage 1 Courtroom Brief) — Adversarial Trial Order, Strict Visibility Bounds (1B),
 * Turn Ownership & Phase Confirmations (1A), Separate Court Question Sheets & Plates (1D),
 * and Full Pre-Trial Interview Continuity Retention (1E).
 *
 * Strictly isolated: runs exclusively against cloned copies in `/tmp` with Firestore disabled
 * (`GOOGLE_CLOUD_PROJECT=""`, `FIRESTORE_DATABASE_ID=""`). Zero spoilers logged.
 */

process.env.TRS_DISABLE_FIRESTORE = '1';
process.env.GOOGLE_CLOUD_PROJECT = '';
process.env.GCLOUD_PROJECT = '';
process.env.FIRESTORE_DATABASE_ID = '';
process.env.ACCESS_PASSCODE = '';

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import WebSocket from 'ws';

import { SERVER_CONFIG } from '../server/config.js';
import {
  createCourtEngine,
  LegalRuleError,
} from '../server/domains/court-engine/state-machine.js';
import {
  buildChronologicalCharacterConversationHistory,
  buildJudgeSessionInput,
  buildOpposingCounselProjection,
  buildSinglePersonaInstructions,
  collectAllShownExhibitsForCharacter,
} from '../server/domains/projections/case-projections.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import { renderProgrammaticDocumentarySvg } from '../server/domains/umpire/documentary-renderer.js';
import { createAppServer } from '../server/index.js';
import {
  deriveEffectiveTrialState,
  getEligibleTrialWitnessesForSide,
  type CasePublic,
} from '../src/shared/types.js';
import { seedPortableFixtureToDir } from './fixtures/invented-trial-fixtures.js';

test('M14.1 — Stage 1B & 1E Visibility Isolation Proof: Crown, Blind Judge, and Witness Continuity Boundaries', async () => {
  const tmpDir = `/tmp/m14_vis_${Date.now()}`;
  const caseId = 'm14_test_visibility_1b';
  const { casePublic: publicCase, opposingBrief: oppBrief } = await seedPortableFixtureToDir(
    tmpDir,
    caseId
  );

  const engine = createCourtEngine(tmpDir);
  const vault = createTruthVaultRepositories(tmpDir);

  // Confirm baseline: INT-101..INT-104 are marked exhibitStatus='DISCLOSED_FILE' with receivedStage='PRE_TRIAL_INTERVIEW'
  const intDocs = publicCase.dossier.filter((d) => d.evidenceId.startsWith('INT-'));
  assert.equal(intDocs.length, 4);
  for (const doc of intDocs) {
    assert.equal(doc.exhibitStatus, 'DISCLOSED_FILE');
    assert.equal(doc.receivedStage, 'PRE_TRIAL_INTERVIEW');
  }

  // Inject synthetic canaries into private notebook, question sheets, and INT-101 / INT-103
  const TRUTH_CANARY = 'CANARY_SEALED_TRUTH_9911';
  const NOTEBOOK_CANARY = 'CANARY_PRIVATE_NOTEBOOK_8822';
  const CLIENT_INT_CANARY = 'CANARY_CLIENT_INT101_7733';
  const EXPERT_INT_CANARY = 'CANARY_EXPERT_INT103_6644';

  let c = await engine.casesRepo.transact(caseId, (curr) => {
    if (!curr) throw new Error('missing');
    curr.notebook.caseTheorySummary = `${curr.notebook.caseTheorySummary}\n${NOTEBOOK_CANARY}`;
    curr.notebook.witnessQuestions = [
      ...(curr.notebook.witnessQuestions || []),
      {
        questionId: 'wq_canary_court',
        characterId: 'char_witness_2',
        questionText: `Ask about ${NOTEBOOK_CANARY}`,
        asked: false,
        questionScope: 'COURT',
        createdAt: new Date().toISOString(),
      },
    ];
    const int101 = curr.dossier.find((d) => d.evidenceId === 'INT-101')!;
    int101.pages[0] = {
      ...int101.pages[0]!,
      body: `${int101.pages[0]!.body}\n${CLIENT_INT_CANARY}`,
    };
    const int103 = curr.dossier.find((d) => d.evidenceId === 'INT-103')!;
    int103.pages[0] = {
      ...int103.pages[0]!,
      body: `${int103.pages[0]!.body}\n${EXPERT_INT_CANARY}`,
    };
    return { next: curr, result: curr };
  });

  // 1. CROWN PROJECTION BEFORE ANY INTERVIEW IS USED IN COURT:
  const crownProjBefore = buildOpposingCounselProjection(c, oppBrief);
  const crownJsonBefore = JSON.stringify(crownProjBefore);
  assert.deepEqual(
    crownProjBefore.disclosedDossier.map((d) => d.evidenceId).sort(),
    ['DOC-101', 'DOC-102', 'DOC-103', 'DOC-104', 'DOC-105', 'DOC-106', 'DOC-107', 'DOC-108', 'DOC-109']
  );
  assert.equal(crownJsonBefore.includes('INT-101'), false, 'Crown must NOT see INT-101');
  assert.equal(crownJsonBefore.includes('INT-102'), false, 'Crown must NOT see INT-102');
  assert.equal(crownJsonBefore.includes('INT-103'), false, 'Crown must NOT see INT-103 before open-court use');
  assert.equal(crownJsonBefore.includes('INT-104'), false, 'Crown must NOT see INT-104');
  assert.equal(crownJsonBefore.includes(CLIENT_INT_CANARY), false);
  assert.equal(crownJsonBefore.includes(EXPERT_INT_CANARY), false);
  assert.equal(crownJsonBefore.includes(NOTEBOOK_CANARY), false);
  assert.equal(crownJsonBefore.includes(TRUTH_CANARY), false);

  // 2. SHOW INT-103 IN OPEN COURT -> ONLY INT-103 becomes visible to Crown; INT-101/102/104 remain sealed!
  c = await engine.recordExhibitShownToWitnessInCourt({
    caseId,
    actorSide: 'DEFENCE',
    witnessId: 'char_witness_2',
    evidenceId: 'INT-103',
  });
  const crownProjAfter = buildOpposingCounselProjection(c, oppBrief);
  const crownJsonAfter = JSON.stringify(crownProjAfter);
  assert.equal(crownProjAfter.disclosedDossier.some((d) => d.evidenceId === 'INT-103'), true);
  assert.equal(crownJsonAfter.includes(EXPERT_INT_CANARY), true);
  assert.equal(crownJsonAfter.includes('INT-101'), false, 'Client interview INT-101 must remain 100% private');
  assert.equal(crownJsonAfter.includes(CLIENT_INT_CANARY), false);
  assert.equal(crownJsonAfter.includes('INT-102'), false);
  assert.equal(crownJsonAfter.includes('INT-104'), false);
  assert.equal(crownJsonAfter.includes(NOTEBOOK_CANARY), false);

  // 3. BLIND JUDGE PROJECTION: sees ONLY ADMITTED exhibits (written text) and non-struck testimony
  const adm101 = await engine.tenderExhibitToCourt({
    caseId,
    evidenceId: 'DOC-101',
    tenderingSide: 'PROSECUTION',
    foundationArgument: 'Agreed public record.',
    ruling: 'ADMITTED',
    rulingReason: 'Admitted into the record.',
  });
  c = adm101.caseState;
  const exc108 = await engine.tenderExhibitToCourt({
    caseId,
    evidenceId: 'DOC-108',
    tenderingSide: 'DEFENCE',
    foundationArgument: 'Tendering unauthenticated register without witness.',
    ruling: 'EXCLUDED',
    rulingReason: 'Refused for lack of proper foundation.',
  });
  c = exc108.caseState;
  assert.equal(exc108.exhibit.exhibitStatus, 'EXCLUDED');

  const struckTurn = await engine.appendCourtUtterance({
    caseId,
    speakerId: 'char_opposing',
    speakerName: 'Rosalind Ashcombe KC',
    speakerRole: 'OPPOSING_COUNSEL',
    text: 'STRUCK_LEADING_QUESTION_CANARY_4455',
    isAdvocacyOnly: true,
  });
  c = await engine.ruleOnObjection({
    caseId: struckTurn.caseState.caseId,
    raisedBy: 'PLAYER',
    ground: 'LEADING_ON_DIRECT',
    argument: 'Leading.',
    targetUtteranceId: struckTurn.utterance.utteranceId,
    ruling: 'SUSTAINED',
    rulingExplanation: 'Struck from the record.',
  });
  const swornTurn = await engine.appendCourtUtterance({
    caseId,
    speakerId: 'char_witness_2',
    speakerName: 'Dr. Priya Nair',
    speakerRole: 'NEUTRAL_EXPERT_OR_WITNESS',
    text: 'I stand by my signed audit figures.',
    isAdvocacyOnly: false,
  });
  c = swornTurn.caseState;

  const judgeInput = buildJudgeSessionInput(c);
  const judgeJson = JSON.stringify(judgeInput);
  assert.deepEqual(judgeInput.validAdmittedExhibitIds, ['DOC-101']);
  assert.equal(judgeJson.includes('DOC-108'), false, 'Excluded exhibit DOC-108 must not enter Judge payload');
  assert.equal(judgeJson.includes('INT-103'), false, 'Shown-but-unadmitted INT-103 must not enter Judge payload');
  assert.equal(judgeJson.includes('INT-101'), false);
  assert.equal(judgeJson.includes('STRUCK_LEADING_QUESTION_CANARY_4455'), false, 'Struck turn must not enter Judge payload');
  assert.equal(judgeJson.includes(NOTEBOOK_CANARY), false);
  assert.equal(judgeInput.validSwornTestimonyIds.includes(swornTurn.utterance.utteranceId), true);

  // 4. WITNESS PROJECTION & 1E CONTINUITY RETENTION (90+/100+ turn pre-trial histories retained!)
  const w3Knowledge = (await vault.getSinglePersonaKnowledge(caseId, 'char_witness_3'))!;
  const w3Profile = c.cast.find((p) => p.characterId === 'char_witness_3')!;
  const w3History = buildChronologicalCharacterConversationHistory(c, 'char_witness_3');
  assert.ok(w3History.length >= 90, `Expected full witness_3 history (>=90 turns), got ${w3History.length}`);

  const w3Shown = collectAllShownExhibitsForCharacter(c, 'char_witness_3', w3Knowledge);
  assert.ok(
    w3Shown.some((d) => d.evidenceId === 'DOC-103'),
    'Witness must always retain their own signed statement DOC-103'
  );
  const w3Prompt = buildSinglePersonaInstructions({
    casePublic: c,
    profile: w3Profile,
    knowledge: w3Knowledge,
    contextMode: 'COURT_EXAMINATION',
    examinationType: 'DIRECT',
    shownExhibits: w3Shown,
    ownPriorRecordedUtterances: [],
  }).liveFrontendInstructions;
  assert.ok(w3Prompt.includes('DOC-103'));
  assert.equal(w3Prompt.includes(CLIENT_INT_CANARY), false, 'Witness must never see client INT-101');
  assert.equal(w3Prompt.includes(EXPERT_INT_CANARY), false, 'Witness must never see expert INT-103');
  assert.equal(w3Prompt.includes(NOTEBOOK_CANARY), false);

  const w1History = buildChronologicalCharacterConversationHistory(c, 'char_witness_1');
  assert.ok(w1History.length >= 100, `Expected full witness_1 history (>=100 turns), got ${w1History.length}`);

  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('M14.2 — Stage 1A & 1D Courtroom Engine Rules: Crown Opening Recovery, Accused Immunity, Out-of-Turn Lock, Uncalled Crown Witnesses & Scoped Sheets', async () => {
  const tmpDir = `/tmp/m14_rules_${Date.now()}`;
  const caseId = 'm14_test_rules_1a';
  await seedPortableFixtureToDir(tmpDir, caseId);

  const savedDataDir = SERVER_CONFIG.dataDir;
  SERVER_CONFIG.dataDir = tmpDir;
  SERVER_CONFIG.accessPasscode = '';

  const engine = createCourtEngine(tmpDir);
  let c = (await engine.getCase(caseId))!;

  // 1. Paused state recovery: Crown opening is unpresented on UI (`crownOpeningPresented === false`)
  const ts0 = deriveEffectiveTrialState(c);
  assert.equal(ts0.state.crownOpeningPresented, false);
  assert.equal(ts0.state.defenceOpeningPresented, true);
  assert.equal(ts0.subPhase, 'OPPONENT_OPENING_DUE');

  // 2. Crown can NEVER call the Accused (`char_accused`)
  const crownEligible = getEligibleTrialWitnessesForSide(c, 'PROSECUTION');
  assert.equal(crownEligible.some((w) => w.courtRole === 'CLIENT_ACCUSED'), false);
  await assert.rejects(
    () => engine.callWitnessToStand(caseId, 'char_accused', 'PROSECUTION'),
    (err: unknown) => err instanceof LegalRuleError && err.code === 'CROWN_CANNOT_CALL_ACCUSED'
  );

  // 3. Have Crown call ONLY `char_witness_2`, leaving `char_witness_1` uncalled!
  c = await engine.callWitnessToStand(caseId, 'char_witness_2', 'PROSECUTION');
  assert.equal(c.activeTurnOwner, 'OPPOSING_COUNSEL');
  assert.equal(c.activeExaminationMode, 'DIRECT');

  // 4. Hand over Crown Direct -> Defence Cross, then test player phase confirmation gate!
  c = await engine.concludeActiveExaminationPhase({
    caseId,
    actingSide: 'PROSECUTION',
    confirmed: true,
  });
  assert.equal(c.activeExaminationMode, 'CROSS');
  assert.equal(c.activeTurnOwner, 'PLAYER');

  // Player attempting to end Cross-Examination without confirmation MUST fail
  await assert.rejects(
    () =>
      engine.concludeActiveExaminationPhase({
        caseId,
        actingSide: 'DEFENCE',
        confirmed: false,
      }),
    (err: unknown) => err instanceof LegalRuleError && err.code === 'PHASE_END_CONFIRMATION_REQUIRED'
  );

  c = await engine.concludeActiveExaminationPhase({
    caseId,
    actingSide: 'DEFENCE',
    confirmed: true,
  });
  assert.equal(c.activeExaminationMode, 'RE_EXAMINATION');
  assert.equal(c.activeTurnOwner, 'OPPOSING_COUNSEL');

  c = await engine.concludeActiveExaminationPhase({
    caseId,
    actingSide: 'PROSECUTION',
    confirmed: true,
  });
  assert.equal(c.activeWitnessId, null);

  // Crown (AI Opponent) rests -> opens Defence Case
  c = await engine.restCaseInChief({ caseId, side: 'PROSECUTION', confirmed: true });
  assert.equal(c.currentStage, 'TRIAL_DEFENCE_CASE');

  // Player (DEFENCE) attempting to rest the Defence Case without confirmation MUST reject!
  await assert.rejects(
    () => engine.restCaseInChief({ caseId, side: 'DEFENCE', confirmed: false }),
    (err: unknown) => err instanceof LegalRuleError && err.code === 'PHASE_END_CONFIRMATION_REQUIRED'
  );

  // 5. Defence may call ANY witness the Crown didn't call — `char_witness_1` included!
  const defenceEligible = getEligibleTrialWitnessesForSide(c, 'DEFENCE');
  const defenceIds = defenceEligible.map((w) => w.characterId);
  assert.ok(defenceIds.includes('char_accused'), 'Defence can call Accused');
  assert.ok(defenceIds.includes('char_witness_3'), 'Defence can call Defence witness');
  assert.ok(
    defenceIds.includes('char_witness_1'),
    'Defence MUST be permitted to call char_witness_1 since Crown rested without calling him'
  );
  assert.equal(
    defenceIds.includes('char_witness_2'),
    false,
    'Already-examined char_witness_2 is not recalled as a fresh direct witness'
  );

  c = await engine.callWitnessToStand(caseId, 'char_witness_1', 'DEFENCE');
  assert.equal(c.activeWitnessId, 'char_witness_1');
  assert.equal(c.activeExaminationMode, 'DIRECT');
  assert.equal(c.activeTurnOwner, 'PLAYER');

  // 6. Separate Court Question Sheets preserve all existing Interview Questions untouched
  const origQuestions = c.notebook.witnessQuestions || [];
  const origInterviewQCount = origQuestions.filter(
    (q) => (q.questionScope ?? 'INTERVIEW') === 'INTERVIEW'
  ).length;
  assert.equal(origInterviewQCount, 12);

  c = await engine.updateNotebook(caseId, {
    witnessQuestions: [
      ...origQuestions,
      {
        questionId: 'wq_court_vance_1',
        characterId: 'char_witness_1',
        questionText: 'Mr Vance, at 22:18 were you at your desk or in the loading bay?',
        asked: true,
        questionScope: 'COURT',
        createdAt: new Date().toISOString(),
      },
    ],
  });
  const afterQuestions = c.notebook.witnessQuestions || [];
  const afterInterviewQs = afterQuestions.filter(
    (q) => (q.questionScope ?? 'INTERVIEW') === 'INTERVIEW'
  );
  const afterCourtQs = afterQuestions.filter((q) => q.questionScope === 'COURT');
  assert.equal(afterInterviewQs.length, 12);
  assert.equal(afterCourtQs.length, 1);
  assert.equal(afterCourtQs[0]!.asked, true);

  SERVER_CONFIG.dataDir = savedDataDir;
  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('M14.3 — Stage 1D Deterministic DOC-107 & DOC-108 Plates Match Written Text Verbatim & Out-of-Turn HTTP/WS Lock', async () => {
  const tmpDir = `/tmp/m14_plates_${Date.now()}`;
  const caseId = 'm14_test_plates_1d';
  const { casePublic: publicCase } = await seedPortableFixtureToDir(tmpDir, caseId);

  const doc107 = publicCase.dossier.find((d) => d.evidenceId === 'DOC-107')!;
  const doc108 = publicCase.dossier.find((d) => d.evidenceId === 'DOC-108')!;

  const res107 = renderProgrammaticDocumentarySvg({
    evidenceId: doc107.evidenceId,
    title: doc107.title,
    category: doc107.category,
    provenanceSummary: doc107.provenanceSummary,
    sourceAttribution: doc107.sourceAttribution,
    documentDate: doc107.documentDate,
    pages: doc107.pages,
  });
  const res108 = renderProgrammaticDocumentarySvg({
    evidenceId: doc108.evidenceId,
    title: doc108.title,
    category: doc108.category,
    provenanceSummary: doc108.provenanceSummary,
    sourceAttribution: doc108.sourceAttribution,
    documentDate: doc108.documentDate,
    pages: doc108.pages,
  });
  assert.equal(res107.layoutKind, 'RECEIPT_SLIP');
  assert.equal(res108.layoutKind, 'LEDGER_REGISTER');
  const svg107 = res107.svg;
  const svg108 = res108.svg;

  // Zero truncation ellipsis in either authoritative plate
  assert.equal(svg107.includes('…'), false, 'DOC-107 SVG must not truncate any text with ellipsis');
  assert.equal(svg108.includes('…'), false, 'DOC-108 SVG must not truncate any text with ellipsis');

  // DOC-107 exact evidentiary details from portable fixture (front Mitre Chop House receipt + reverse blue-ink 142)
  for (const token of [
    'MITRE CHOP HOUSE',
    '14/11/2026',
    'H. CORBISHLEY',
    '£132.00',
    '£148.50',
    'REVERSE',
    '142',
    'No currency sign',
  ]) {
    assert.ok(svg107.includes(token), `DOC-107 SVG missing exact written token: ${token}`);
  }

  // DOC-108 exact Night Porter's Lodge Signing Book entries & cover notice
  for (const token of [
    'D. Patel',
    '17:50',
    '20:05',
    'S. Mercer',
    '18:30',
    '19:10',
    'M.V.',
    '22:31',
    '23:00',
    '23:14',
    'lodge clock',
  ]) {
    assert.ok(svg108.includes(token), `DOC-108 SVG missing exact written token: ${token}`);
  }

  // Also test Out-of-Turn HTTP 409 & WS 1008 lock when Crown owns the floor
  const savedDataDir = SERVER_CONFIG.dataDir;
  SERVER_CONFIG.dataDir = tmpDir;
  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Seed directly into defaultCourtEngine's active repo for this server test
    const { defaultCourtEngine } = await import('../server/domains/court-engine/state-machine.js');
    const clonedForHttp: CasePublic = { ...publicCase, caseId: `m14_test_oot_${Date.now()}` };
    clonedForHttp.activeWitnessId = 'char_witness_2';
    clonedForHttp.activeExaminationMode = 'DIRECT';
    clonedForHttp.activeTurnOwner = 'OPPOSING_COUNSEL';
    clonedForHttp.trialState = {
      crownOpeningPresented: true,
      defenceOpeningPresented: true,
      prosecutionWitnessIdsCalled: ['char_witness_2'],
      defenceWitnessIdsCalled: [],
      prosecutionCaseRested: false,
      defenceCaseRested: false,
      witnessCallingParty: 'PROSECUTION',
      directQuestionsAskedForActiveWitness: 1,
      crossQuestionsAskedForActiveWitness: 0,
      reExamQuestionsAskedForActiveWitness: 0,
      shownInCourtEvidenceIds: [],
    };
    await defaultCourtEngine.casesRepo.put(clonedForHttp.caseId, clonedForHttp);

    const sessRes = await fetch(`${baseUrl}/api/session`);
    const token = sessRes.headers.get('X-Court-Session-Issued') || '';
    const ootHttp = await fetch(`${baseUrl}/api/cases/${clonedForHttp.caseId}/ask-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Court-Session': token },
      body: JSON.stringify({
        characterId: 'char_witness_2',
        questionText: 'Attempting to interrupt Crown Direct with an out-of-turn question!',
      }),
    });
    assert.equal(ootHttp.status, 409);
    const ootJson = (await ootHttp.json()) as { error: string };
    assert.equal(ootJson.error, 'OUT_OF_TURN_QUESTION');

    // Also verify live WebSocket `/ws/voice` rejects out-of-turn interrogation with OUT_OF_TURN_QUESTION
    const wsResult = await new Promise<{ errCode: string; closeCode: number }>((resolve) => {
      let errCode = '';
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/ws/voice?caseId=${clonedForHttp.caseId}&characterId=char_witness_2&video=0&session=${encodeURIComponent(token)}`
      );
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as { type?: string; code?: string };
          if (msg.type === 'error' && msg.code) errCode = msg.code;
        } catch {
          // ignore
        }
      });
      ws.on('close', (code) => resolve({ errCode, closeCode: code }));
    });
    assert.equal(wsResult.errCode, 'OUT_OF_TURN_QUESTION');
    assert.equal(wsResult.closeCode, 1008);

    await defaultCourtEngine.casesRepo.delete(clonedForHttp.caseId).catch(() => undefined);
  } finally {
    server.close();
    SERVER_CONFIG.dataDir = savedDataDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
