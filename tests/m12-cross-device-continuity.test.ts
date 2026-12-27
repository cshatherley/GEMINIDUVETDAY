/**
 * THE RECORD STANDS — M12 Cross-Device Case Continuity, Persistent Case Library & Docket Reference ID QA Suite ($0.00 API Spend)
 *
 * Verifies:
 * 1. Exact Android Chrome -> PC Chrome & Cross-Domain Alias Continuity (R v. Marchbank Scenario):
 *    - Pre-M12 active case (9/9 reviewed documents, 9 pinned notes, 2 prepared questions) created under
 *      an older browser-local `counsel_<hex>` session token is automatically unified onto the deterministic
 *      `chambers_<hmac>` Primary Chambers Account when any device (including a PC holding a stale random
 *      `counsel_<hex>` token or a fresh browser on `.a.run.app` vs `.cloud.run`) authenticates with the
 *      Chambers Passcode.
 *    - Edits saved on PC immediately reflect on Android without regenerating or touching sealed truth.
 * 2. Multi-Player Named Counsel Handle (`@Handle` + Passphrase) Sync & Isolation:
 *    - Independent players can sign into `@Handle` + passphrase across phone and PC; active and completed
 *      cases sync across devices while remaining strictly isolated from other Counsel Handles.
 * 3. Human-Readable Docket Reference Recovery ID (`ALB-XXXX-XXXX`):
 *    - Every built case receives a deterministic unambiguous Crockford Base32 `ALB-XXXX-XXXX` reference;
 *      entering it (case-insensitive, with or without hyphens) on any device links and opens the brief
 *      with all notes intact and persists it in that player's Case Library.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { SERVER_CONFIG } from '../server/config.js';
import { createAppServer } from '../server/index.js';
import { defaultCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { defaultTruthVault } from '../server/domains/truth-vault/vault-repo.js';
import { DomainRepository } from '../server/storage/store.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import {
  computeCaseReferenceCode,
  issueSignedSessionToken,
  normalizeCaseReferenceCode,
} from '../server/security/session-auth.js';
import type {
  CaseHistoryEntryPublic,
  CasePublic,
  PlayerAccountSummaryPublic,
  UmpireJobStatusPublic,
} from '../src/shared/types.js';

async function seedSimulatedCase(params: {
  caseId: string;
  caseTitle: string;
  ownerPlayerId: string;
  completedVerdict?: boolean;
}): Promise<CasePublic> {
  const raw = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_m12_seed',
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });

  const c: CasePublic = structuredClone(raw.casePublic);
  c.caseId = params.caseId;
  c.caseTitle = params.caseTitle;

  // Ensure 9 dossier documents to mirror R v. Marchbank (9/9 reviewed docs + 9 pinned notes)
  if (c.dossier.length === 8) {
    c.dossier.push({
      ...structuredClone(c.dossier[0]!),
      evidenceId: 'DOC-109',
      title: 'Supplemental Conservation Register Extract',
    });
  }
  assert.equal(c.dossier.length, 9);

  c.notebook = {
    caseTheorySummary: 'Marchbank pre-trial preparation theory preserved across phone and PC.',
    closingPrepNotes: 'Closing submissions draft.',
    readEvidenceIds: c.dossier.map((d) => d.evidenceId),
    bookmarkedEvidenceIds: ['DOC-102', 'DOC-105'],
    annotations: c.dossier.map((d, idx) => ({
      annotationId: `ann_m12_${idx + 1}`,
      evidenceId: d.evidenceId,
      noteText: `Pinned counsel note #${idx + 1} on ${d.evidenceId}.`,
      argumentTag: 'Timeline & Chronology',
      pinnedToBoard: true,
      createdAt: '2026-12-27T15:00:00.000Z',
    })),
    timelineEntries: [],
    argumentGroups: [],
    witnessQuestions: [
      {
        questionId: 'q_m12_1',
        characterId: 'char_accused',
        questionText: 'Walk me through your exact movements between 21:00 and 21:20.',
        linkedEvidenceId: 'DOC-105',
        asked: false,
        createdAt: '2026-12-27T16:10:00.000Z',
      },
      {
        questionId: 'q_m12_2',
        characterId: 'char_accused',
        questionText: 'Who else held a brass key to the strongroom?',
        asked: true,
        askedAt: '2026-12-27T16:12:00.000Z',
        createdAt: '2026-12-27T16:11:00.000Z',
      },
    ],
  };

  if (params.completedVerdict) {
    c.currentStage = 'VERDICT_LOCKED';
    c.verdict = {
      verdictId: `verdict_${params.caseId}`,
      caseId: params.caseId,
      verdict: 'NOT_GUILTY',
      playerSucceeded: true,
      presidingJudgeName: 'Mrs Justice Halstead',
      burdenAndStandardApplied: 'Beyond reasonable doubt (Assize Code § 1)',
      headlineSummary: 'Crown failed to discharge the burden beyond reasonable doubt.',
      acceptedFacts: ['Timeline gap remained unresolved on the admitted record.'],
      unresolvedOrRejectedPoints: ['Key custody between 21:05 and 21:15.'],
      evidentiaryWeightAnalysis: [
        {
          itemType: 'EXHIBIT',
          itemId: 'DOC-101',
          significance: 'Agreed incident chronology left a 10-minute window.',
        },
      ],
      reasonsForOutcome: ['Defence demonstrated reasonable doubt on provenance.'],
      fullWrittenJudgment: 'Full reasoned judgment.',
      inputRecordHash: 'hash_m12_completed',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      committedAt: '2026-12-27T16:30:00.000Z',
      immutableLock: true,
    };
  }

  const { truthHash: _th, sealedAt: _sa, ...unsealedTruth } = {
    ...raw.truth,
    caseId: params.caseId,
  };
  const sealed = await defaultTruthVault.sealCanonicalTruth(unsealedTruth);
  c.truthHashCommitment = sealed.truthHash;
  for (const p of raw.personas) {
    await defaultTruthVault.savePersonaKnowledge({ ...p, caseId: params.caseId });
  }
  await defaultTruthVault.saveOpposingBrief({ ...raw.opposingBrief, caseId: params.caseId });
  await defaultCourtEngine.casesRepo.put(params.caseId, c);

  // Seed matching READY umpire_jobs ownership record (just as Umpire creates in production Firestore)
  const jobsRepo = new DomainRepository<Record<string, unknown>>('umpire_jobs');
  const jobId = `job_for_${params.caseId}`;
  await jobsRepo.put(jobId, {
    jobId,
    playerId: params.ownerPlayerId,
    caseNumberForPlayer: 1,
    isGuidedTutorial: true,
    requestedRole: 'DEFENCE',
    stage: 'READY',
    progressPercent: 100,
    umpireSpokenGreeting: "Yep, I'm compiling your case for you now, Counsel.",
    statusHeadline: 'Brief compiled, verified, and sealed for Chambers.',
    checkpointsCompleted: [
      'ESTABLISHING_CASE',
      'COMPILING_EVIDENCE',
      'GENERATING_MEDIA',
      'CASTING_PERSONAS_AND_AVATARS',
      'CONFIGURING_COURT_AND_TUTOR',
      'VALIDATING_INTEGRITY',
      'READY',
    ],
    startedAt: '2026-12-27T14:00:00.000Z',
    updatedAt: '2026-12-27T14:08:00.000Z',
    completedAt: '2026-12-27T14:08:00.000Z',
    elapsedMs: 480_000,
    estimatedWindowMinutes: 10,
    canRetry: false,
    usageSummary: {
      llmCalls: 7,
      imagesGenerated: 5,
      audioClipsGenerated: 3,
      estimatedCostUsd: 0.42,
    },
    readyCaseId: params.caseId,
    generatedCaseId: params.caseId,
    generatedMediaMap: {},
  });

  return c;
}

test('M12.1 — Phone (Android) -> PC Cross-Device & Cross-Domain Passcode Continuity (R v. Marchbank Scenario)', async () => {
  const prevDataDir = SERVER_CONFIG.dataDir;
  const prevPasscode = SERVER_CONFIG.accessPasscode;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m12-continuity-'));
  SERVER_CONFIG.dataDir = tmpDir;
  SERVER_CONFIG.accessPasscode = 'duvet-chambers-passcode-2026';

  const legacyAndroidPlayerId = 'counsel_aabbccddeeff001122334455';
  const stalePcPlayerId = 'counsel_99887766554433221100ffaa';
  const legacyAndroidToken = issueSignedSessionToken(legacyAndroidPlayerId, true);
  const stalePcToken = issueSignedSessionToken(stalePcPlayerId, true);

  const marchbankCaseId = `case_marchbank_${Date.now()}`;
  await seedSimulatedCase({
    caseId: marchbankCaseId,
    caseTitle: 'R v. Marchbank',
    ownerPlayerId: legacyAndroidPlayerId,
  });

  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. PC Browser opens with its OLD stale random localStorage token (`counsel_9988...`) + Chambers Passcode
    const pcSessRes = await fetch(`${baseUrl}/api/session`, {
      headers: {
        'X-Court-Passcode': 'duvet-chambers-passcode-2026',
        'X-Court-Session': stalePcToken,
      },
    });
    assert.equal(pcSessRes.status, 200);
    const upgradedPcToken = pcSessRes.headers.get('x-court-session-issued');
    assert.ok(upgradedPcToken, 'PC browser must receive upgraded unified Chambers session token');

    const pcSess = (await pcSessRes.json()) as {
      playerId: string;
      account: PlayerAccountSummaryPublic;
      history: CaseHistoryEntryPublic[];
      activeJob: UmpireJobStatusPublic | null;
    };
    assert.ok(pcSess.playerId.startsWith('chambers_'));
    assert.equal(pcSess.account.accountMode, 'PRIMARY_CHAMBERS');
    assert.equal(pcSess.account.syncedAcrossDevices, true);

    const marchbankOnPc = pcSess.history.find((h) => h.caseId === marchbankCaseId);
    assert.ok(marchbankOnPc, 'R v. Marchbank must immediately appear in PC Case Library!');
    assert.equal(marchbankOnPc.readDocsCount, 9);
    assert.equal(marchbankOnPc.totalDocsCount, 9);
    assert.equal(marchbankOnPc.pinnedNotesCount, 9);
    assert.equal(marchbankOnPc.preparedQuestionsCount, 2);
    assert.match(marchbankOnPc.caseReferenceCode, /^ALB-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);

    // 2. Second domain alias (e.g. `.a.run.app` vs `.cloud.run`) with ZERO localStorage/cookies unlocks with same Passcode
    const aliasSessRes = await fetch(`${baseUrl}/api/session`, {
      headers: {
        'X-Court-Passcode': 'duvet-chambers-passcode-2026',
      },
    });
    assert.equal(aliasSessRes.status, 200);
    const aliasSess = (await aliasSessRes.json()) as {
      playerId: string;
      history: CaseHistoryEntryPublic[];
    };
    assert.equal(aliasSess.playerId, pcSess.playerId, 'Both domains unify onto identical Chambers playerId');
    assert.equal(aliasSess.history[0]?.caseId, marchbankCaseId);

    // 3. PC opens R v. Marchbank and adds a 3rd prepared question
    const pcOpenRes = await fetch(`${baseUrl}/api/cases/${marchbankCaseId}`, {
      headers: {
        'X-Court-Passcode': 'duvet-chambers-passcode-2026',
        'X-Court-Session': upgradedPcToken!,
      },
    });
    assert.equal(pcOpenRes.status, 200);
    const pcOpened = (await pcOpenRes.json()) as { caseData: CasePublic };
    assert.equal(pcOpened.caseData.caseReferenceCode, marchbankOnPc.caseReferenceCode);
    assert.equal(pcOpened.caseData.notebook.annotations.length, 9);

    const existingQs = pcOpened.caseData.notebook.witnessQuestions || [];
    const pcSaveRes = await fetch(`${baseUrl}/api/cases/${marchbankCaseId}/notebook`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Passcode': 'duvet-chambers-passcode-2026',
        'X-Court-Session': upgradedPcToken!,
      },
      body: JSON.stringify({
        witnessQuestions: [
          ...existingQs,
          {
            questionId: 'q_m12_3_from_pc',
            characterId: 'char_accused',
            questionText: 'Added from PC browser before switching back to phone under the duvet.',
            asked: false,
            createdAt: '2026-12-27T17:45:00.000Z',
          },
        ],
      }),
    });
    assert.equal(pcSaveRes.status, 200);

    // 4. Android phone reconnects with its older `legacyAndroidToken` -> upgrades seamlessly & sees all 3 questions + 9 pins + 9 read docs!
    const androidCaseRes = await fetch(`${baseUrl}/api/cases/${marchbankCaseId}`, {
      headers: {
        'X-Court-Passcode': 'duvet-chambers-passcode-2026',
        'X-Court-Session': legacyAndroidToken,
      },
    });
    assert.equal(androidCaseRes.status, 200);
    const androidLoaded = (await androidCaseRes.json()) as { caseData: CasePublic };
    assert.equal(androidLoaded.caseData.notebook.readEvidenceIds.length, 9);
    assert.equal(androidLoaded.caseData.notebook.annotations.length, 9);
    assert.equal(androidLoaded.caseData.notebook.witnessQuestions?.length, 3);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    SERVER_CONFIG.dataDir = prevDataDir;
    SERVER_CONFIG.accessPasscode = prevPasscode;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M12.2 & M12.3 — Named Counsel Handle (@Handle + Passphrase) Isolation & Docket Reference ID (ALB-XXXX-XXXX) Recovery', async () => {
  const prevDataDir = SERVER_CONFIG.dataDir;
  const prevPasscode = SERVER_CONFIG.accessPasscode;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m12-accounts-'));
  SERVER_CONFIG.dataDir = tmpDir;
  SERVER_CONFIG.accessPasscode = '';

  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Device 1 starts as anonymous browser session and owns an active case + a completed case
    const dev1InitRes = await fetch(`${baseUrl}/api/session`);
    const dev1AnonToken = dev1InitRes.headers.get('x-court-session-issued')!;
    const dev1Init = (await dev1InitRes.json()) as { playerId: string };

    const activeCaseId = `case_active_chris_${Date.now()}`;
    const completedCaseId = `case_completed_chris_${Date.now()}`;
    await seedSimulatedCase({
      caseId: activeCaseId,
      caseTitle: 'R v. Ashworth (Active)',
      ownerPlayerId: dev1Init.playerId,
      completedVerdict: false,
    });
    await seedSimulatedCase({
      caseId: completedCaseId,
      caseTitle: 'R v. Bellweather (Completed)',
      ownerPlayerId: dev1Init.playerId,
      completedVerdict: true,
    });

    // 2. Device 1 creates named Counsel Account `@ChrisKC` and adopts current browser cases
    const signUpChris = await fetch(`${baseUrl}/api/account/signin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': dev1AnonToken,
      },
      body: JSON.stringify({
        handle: 'ChrisKC',
        passphrase: 'assize-secret-pin-99',
        adoptCurrentBrowserCases: true,
      }),
    });
    assert.equal(signUpChris.status, 200);
    const chrisData = (await signUpChris.json()) as {
      createdNew: boolean;
      sessionToken: string;
      account: PlayerAccountSummaryPublic;
      history: CaseHistoryEntryPublic[];
    };
    assert.equal(chrisData.createdNew, true);
    assert.equal(chrisData.account.accountMode, 'COUNSEL_HANDLE');
    assert.equal(chrisData.account.handle, 'ChrisKC');
    assert.equal(chrisData.history.length, 2);

    // 3. Separate player (`@GianniKC`) signs in on Device 2 -> isolated library (0 cases)
    const signUpGianni = await fetch(`${baseUrl}/api/account/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: 'GianniKC',
        passphrase: 'gianni-passphrase-88',
        adoptCurrentBrowserCases: false,
      }),
    });
    assert.equal(signUpGianni.status, 200);
    const gianniData = (await signUpGianni.json()) as {
      sessionToken: string;
      history: CaseHistoryEntryPublic[];
    };
    assert.equal(gianniData.history.length, 0, 'GianniKC must not see ChrisKC private cases');

    // 4. Device 3 (Chris's PC) tries wrong passphrase first -> 403, then right passphrase -> retrieves both Active & Completed cases!
    const badLogin = await fetch(`${baseUrl}/api/account/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: 'chriskc',
        passphrase: 'wrong-password',
      }),
    });
    assert.equal(badLogin.status, 403);

    const pcChrisLogin = await fetch(`${baseUrl}/api/account/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: '@chriskc',
        passphrase: 'assize-secret-pin-99',
      }),
    });
    assert.equal(pcChrisLogin.status, 200);
    const pcChris = (await pcChrisLogin.json()) as {
      createdNew: boolean;
      history: CaseHistoryEntryPublic[];
    };
    assert.equal(pcChris.createdNew, false);
    assert.equal(pcChris.history.length, 2);
    assert.equal(pcChris.history.filter((h) => !h.verdictOutcome).length, 1);
    assert.equal(pcChris.history.filter((h) => Boolean(h.verdictOutcome)).length, 1);

    // 5. Docket Reference Recovery ID (`ALB-XXXX-XXXX`) test on a brand-new unlinked browser (Device 4)
    const expectedRef = computeCaseReferenceCode(activeCaseId);
    // Test unhyphenated lowercase entry (e.g. typed quickly on mobile/PC keyboard)
    const messyTypedRef = expectedRef.replace(/-/g, '').toLowerCase();
    assert.equal(normalizeCaseReferenceCode(messyTypedRef), expectedRef);

    const dev4Init = await fetch(`${baseUrl}/api/session`);
    const dev4Token = dev4Init.headers.get('x-court-session-issued')!;

    // Unknown valid-format reference returns 404
    const notFoundRes = await fetch(`${baseUrl}/api/cases/recover-by-reference`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': dev4Token,
      },
      body: JSON.stringify({ referenceCode: 'ALB-2222-3333' }),
    });
    assert.equal(notFoundRes.status, 404);

    // Exact Docket Reference links and opens the brief with all 9 pinned notes intact!
    const recoverRes = await fetch(`${baseUrl}/api/cases/recover-by-reference`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': dev4Token,
      },
      body: JSON.stringify({ referenceCode: messyTypedRef }),
    });
    assert.equal(recoverRes.status, 200);
    const recovered = (await recoverRes.json()) as {
      caseReferenceCode: string;
      caseData: CasePublic;
      history: CaseHistoryEntryPublic[];
    };
    assert.equal(recovered.caseReferenceCode, expectedRef);
    assert.equal(recovered.caseData.caseId, activeCaseId);
    assert.equal(recovered.caseData.notebook.annotations.length, 9);
    assert.ok(recovered.history.some((h) => h.caseId === activeCaseId));

    // Confirm persistence across subsequent `GET /api/session` reloads on Device 4
    const dev4Reload = await fetch(`${baseUrl}/api/session`, {
      headers: { 'X-Court-Session': dev4Token },
    });
    const dev4Sess = (await dev4Reload.json()) as { history: CaseHistoryEntryPublic[] };
    assert.ok(
      dev4Sess.history.some((h) => h.caseId === activeCaseId),
      'Recovered brief must remain permanently linked in Device 4 Case Library'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    SERVER_CONFIG.dataDir = prevDataDir;
    SERVER_CONFIG.accessPasscode = prevPasscode;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
