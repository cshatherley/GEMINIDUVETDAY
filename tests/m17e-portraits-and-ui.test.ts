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
