import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  STOCK_COURTROOM_PORTRAITS,
  pickStockPortraitForCharacter,
} from '../server/domains/umpire/stock-portraits.js';

const ROOT = process.cwd();

test('Section C: all registered stock courtroom portraits exist in public/portraits and separate Judge, Barrister, and Civilian sets', () => {
  assert.ok(STOCK_COURTROOM_PORTRAITS.length >= 10, 'Expected at least 10 pilot portraits');

  const judges = STOCK_COURTROOM_PORTRAITS.filter((p) => p.set === 'JUDGE');
  const barristers = STOCK_COURTROOM_PORTRAITS.filter((p) => p.set === 'BARRISTER');
  const civilians = STOCK_COURTROOM_PORTRAITS.filter((p) => p.set === 'CIVILIAN');

  assert.ok(judges.length >= 2, 'Expected male and female judge portraits');
  assert.ok(barristers.length >= 2, 'Expected male and female barrister portraits');
  assert.ok(civilians.length >= 6, 'Expected at least 6 civilian portraits');

  for (const entry of STOCK_COURTROOM_PORTRAITS) {
    assert.ok(entry.url.startsWith('/portraits/'), `Unexpected URL: ${entry.url}`);
    const filePath = path.join(ROOT, 'public', entry.url.replace(/^\/+/, ''));
    assert.ok(fs.existsSync(filePath), `Missing portrait file on disk: ${filePath}`);
    const stats = fs.statSync(filePath);
    assert.ok(stats.size > 10_000, `Portrait file unexpectedly small: ${filePath}`);
  }
});

test('Section C: pickStockPortraitForCharacter assigns role-appropriate, collision-free portraits for a full case cast', () => {
  const used = new Set<string>();

  const judge = pickStockPortraitForCharacter({
    courtRole: 'PRESIDING_JUDGE',
    presentation: 'MASCULINE',
    usedPortraitIds: used,
    seedHashIndex: 0,
  });
  assert.equal(judge.set, 'JUDGE');
  assert.equal(judge.presentation, 'MASCULINE');

  const opposing = pickStockPortraitForCharacter({
    courtRole: 'OPPOSING_COUNSEL',
    presentation: 'FEMININE',
    usedPortraitIds: used,
    seedHashIndex: 1,
  });
  assert.equal(opposing.set, 'BARRISTER');
  assert.equal(opposing.presentation, 'FEMININE');

  const client = pickStockPortraitForCharacter({
    courtRole: 'CLIENT_ACCUSED',
    presentation: 'FEMININE',
    usedPortraitIds: used,
    seedHashIndex: 2,
  });
  assert.equal(client.set, 'CIVILIAN');

  const witness1 = pickStockPortraitForCharacter({
    courtRole: 'PROSECUTION_WITNESS',
    presentation: 'MASCULINE',
    usedPortraitIds: used,
    seedHashIndex: 3,
  });
  const witness2 = pickStockPortraitForCharacter({
    courtRole: 'DEFENCE_WITNESS',
    presentation: 'FEMININE',
    usedPortraitIds: used,
    seedHashIndex: 4,
  });
  const witness3 = pickStockPortraitForCharacter({
    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
    presentation: 'MASCULINE',
    usedPortraitIds: used,
    seedHashIndex: 5,
  });

  const ids = [
    judge.portraitId,
    opposing.portraitId,
    client.portraitId,
    witness1.portraitId,
    witness2.portraitId,
    witness3.portraitId,
  ];
  assert.equal(new Set(ids).size, ids.length, 'Expected distinct portraits for every cast member');
  assert.ok([client, witness1, witness2, witness3].every((p) => p.set === 'CIVILIAN'));
});

test('Section C: talking-face video toggle, WebRTC LiveAvatarView, and paid LiveAvatar.start are completely removed', () => {
  const clientMain = fs.readFileSync(path.join(ROOT, 'client/main.ts'), 'utf8');
  const audioEngine = fs.readFileSync(path.join(ROOT, 'client/audio-engine.ts'), 'utf8');
  const liveVoiceBridge = fs.readFileSync(
    path.join(ROOT, 'server/domains/voice/live-voice-bridge.ts'),
    'utf8'
  );

  assert.ok(!clientMain.includes('Enable Face Video'), 'Face video toggle still present in client/main.ts');
  assert.ok(!clientMain.includes('talking-avatar-mount'), 'Talking avatar mount still present in client/main.ts');
  assert.ok(!audioEngine.includes('LiveAvatarView'), 'LiveAvatarView still referenced in client/audio-engine.ts');
  assert.ok(
    !liveVoiceBridge.includes('liveAvatar.start(') && !liveVoiceBridge.includes('LiveAvatar.start'),
    'Paid LiveAvatar.start call still present in server/domains/voice/live-voice-bridge.ts'
  );
});

test('Section D1: renderCourtroomV3Layout renders all top-down courtroom zones and swaps (YOU) vs (OPPOSING) cleanly by player role', async () => {
  const { renderCourtroomV3Layout } = await import('../client/courtroom-v3-ui.js');
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const baseChar = {
    characterId: 'w_1',
    fullName: 'Dr Priya Raman',
    titleOrOccupation: 'Digital Forensics Examiner',
    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS' as const,
    avatarConfig: {
      fallbackPortraitUrl: '/portraits/civilian_female_02.jpg',
    },
  } as any;

  const defenceHtml = renderCourtroomV3Layout({
    caseData: {
      playerRole: 'DEFENCE',
      opposingRole: 'PROSECUTION',
      currentStage: 'TRIAL_PROSECUTION_CASE',
      activeWitnessId: 'w_1',
      courtTranscript: [],
    } as any,
    activeCharacter: baseChar,
    activeCharacterRoleLabel: 'Expert witness - called by the Crown',
    judgeName: 'Mr Justice Edmund Harrowgate',
    latestBenchComment: 'Objection sustained. Please rephrase without leading the witness.',
    benchStatusLabel: 'CROWN EXAMINING',
    liveMicActive: false,
    micMuted: false,
    currentQuestionHtml: '<div>Active question HTML</div>',
    actionConsoleHtml: '<div>Action console HTML</div>',
    transcriptHtml: '<div>Transcript HTML</div>',
    featuredExhibit: {
      evidenceId: 'DOC-105',
      title: 'Audit Export Log',
      summary: 'UTC timestamped export',
      exhibitStatus: 'ADMITTED',
    } as any,
    pinnedItems: [
      { id: 'n1', label: 'DOC-105 · Pinned Note', detail: '21:14:58 UTC = 22:14:58 BST', evidenceId: 'DOC-105' },
    ],
    nextPreparedQuestion: {
      questionId: 'q1',
      text: 'Could anyone with the passcode have opened the preview?',
      linkedEvidenceId: 'DOC-105',
      remainingCount: 3,
    },
    privateCounts: {
      notes: 4,
      interviewQuestions: 5,
      courtQuestions: 3,
      exhibits: 9,
      admittedExhibits: 2,
    },
    opponentCounselName: 'Rosalind Ashcombe KC',
    isOpponentTurn: true,
    esc,
  });

  assert.ok(defenceHtml.includes('data-testid="courtroom-v3-judges-bench"'));
  assert.ok(defenceHtml.includes('data-testid="courtroom-v3-witness-box"'));
  assert.ok(defenceHtml.includes('data-testid="courtroom-v3-current-question"'));
  assert.ok(defenceHtml.includes('data-testid="courtroom-v3-exhibits"'));
  assert.ok(defenceHtml.includes('data-testid="courtroom-v3-transcript"'));
  assert.ok(defenceHtml.includes('data-testid="courtroom-v3-action-console"'));
  assert.ok(defenceHtml.includes('PROSECUTION · CROWN COUNSEL (OPPOSING)'));
  assert.ok(defenceHtml.includes('DEFENCE COUNSEL (YOU)'));
  assert.ok(defenceHtml.includes('/portraits/civilian_female_02.jpg'));
  assert.ok(defenceHtml.includes('Point of Order'));
  assert.ok(defenceHtml.includes('Could anyone with the passcode have opened the preview?'));

  const prosecutionHtml = renderCourtroomV3Layout({
    caseData: {
      playerRole: 'PROSECUTION',
      opposingRole: 'DEFENCE',
      currentStage: 'TRIAL_PROSECUTION_CASE',
      activeWitnessId: 'w_1',
      courtTranscript: [],
    } as any,
    activeCharacter: baseChar,
    activeCharacterRoleLabel: 'Expert witness - called by the Crown',
    judgeName: 'Mr Justice Edmund Harrowgate',
    latestBenchComment: 'Proceed, Counsel.',
    benchStatusLabel: 'CROWN AT PODIUM',
    liveMicActive: true,
    micMuted: false,
    currentQuestionHtml: '<div>Active question HTML</div>',
    actionConsoleHtml: '<div>Action console HTML</div>',
    transcriptHtml: '<div>Transcript HTML</div>',
    featuredExhibit: null,
    pinnedItems: [],
    nextPreparedQuestion: null,
    privateCounts: { notes: 0, interviewQuestions: 0, courtQuestions: 0, exhibits: 6, admittedExhibits: 0 },
    opponentCounselName: 'Marcus Vance KC',
    isOpponentTurn: false,
    esc,
  });

  assert.ok(prosecutionHtml.includes('PROSECUTION · CROWN COUNSEL (YOU)'));
  assert.ok(prosecutionHtml.includes('DEFENCE COUNSEL (OPPOSING)'));
  assert.ok(prosecutionHtml.includes('LIVE MICROPHONE'));
});

test('Section D2: player-facing UI removes technical jargon (Fix STT, Talking Avatars, Barge-In, Text Fallback, Truth Vault)', () => {
  const clientMain = fs.readFileSync(path.join(ROOT, 'client/main.ts'), 'utf8');
  const postCaseUi = fs.readFileSync(path.join(ROOT, 'client/postcase-and-dev-ui.ts'), 'utf8');

  assert.ok(!clientMain.includes('>Fix STT<'), 'Fix STT button text should be plain English');
  assert.ok(!clientMain.includes('Talking Avatars'), 'Talking Avatars label should be removed');
  assert.ok(!clientMain.includes('Interrupt / Barge-In'), 'Barge-In jargon should be plain English');
  assert.ok(!clientMain.includes('use Text Fallback below'), 'Text Fallback jargon should be plain English');
  assert.ok(!clientMain.includes('Canonical Truth Vault'), 'Canonical Truth Vault jargon should be plain English');
  assert.ok(!postCaseUi.includes('zero access to the Truth Vault'), 'Player-facing Truth Vault jargon should be plain English');
});


