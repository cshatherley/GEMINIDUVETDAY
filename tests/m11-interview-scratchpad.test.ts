/**
 * THE RECORD STANDS — M11 Mobile Interview Preparation Scratchpad QA Suite ($0.00 API Spend)
 *
 * Verifies:
 * 1. Backward-compatible preservation of an in-progress pre-existing case (9 reviewed documents,
 *    9 pinned notes, existing case theory, undefined new scratchpad fields) across partial
 *    `PUT /api/cases/:caseId/notebook` saves, question tick-offs, live contradiction notes,
 *    freeform witness rough pads, and reload recovery.
 * 2. Strict architectural privacy isolation: prepared questions, pinned evidence notes,
 *    timestamped live notes, and rough scratchpads NEVER leak to witnesses, Opposing Counsel,
 *    or the Blind Judge.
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
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import {
  buildCourtRecordProjection,
  buildJudgeSessionInput,
  buildOpposingCounselProjection,
  buildSinglePersonaInstructions,
} from '../server/domains/projections/case-projections.js';
import type { CasePublic } from '../src/shared/types.js';

test('M11.1 — Backward-Compatible Legacy Case Preservation (9 Read Docs + 9 Pinned Notes) & Per-Witness Question Persistence', async () => {
  const prevDataDir = SERVER_CONFIG.dataDir;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m11-scratchpad-'));
  SERVER_CONFIG.dataDir = tmpDir;

  // Note: defaultCourtEngine uses isolated temp cases when keyed with unique test ID; clean up after test!
  const caseId = `e2e_m11_legacy_${Date.now()}`;
  const raw = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_m11_seed',
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });

  // Add a 9th exhibit so we mirror an exact 9-document, 9-pinned-note in-progress brief
  const legacyCase: CasePublic = structuredClone(raw.casePublic);
  legacyCase.caseId = caseId;
  legacyCase.dossier.push({
    ...structuredClone(legacyCase.dossier[0]!),
    evidenceId: 'DOC-109',
    title: 'Supplemental Conservation Register Extract',
  });
  assert.equal(legacyCase.dossier.length, 9);

  // Simulate an active in-progress case saved BEFORE M11 (undefined scratchpad fields, 9 read docs, 9 pinned notes)
  legacyCase.notebook = {
    caseTheorySummary: 'Original working theory drafted before M11 deployment.',
    closingPrepNotes: 'Original closing outline.',
    readEvidenceIds: legacyCase.dossier.map((d) => d.evidenceId),
    bookmarkedEvidenceIds: ['DOC-105', 'DOC-106'],
    annotations: legacyCase.dossier.map((d, idx) => ({
      annotationId: `ann_legacy_${idx + 1}`,
      evidenceId: d.evidenceId,
      noteText: `Pinned counsel note #${idx + 1} on ${d.evidenceId} — MUST BE PRESERVED INTACT.`,
      argumentTag: 'Timeline & Chronology',
      pinnedToBoard: true,
      createdAt: '2026-12-27T14:00:00.000Z',
    })),
    timelineEntries: [
      {
        entryId: 'tl_legacy_1',
        inWorldTime: '21:08',
        description: 'Courtyard call anchor',
        linkedEvidenceIds: ['DOC-107'],
        disputed: false,
      },
    ],
    argumentGroups: [],
  };

  const { truthHash: _th, sealedAt: _sa, ...unsealedTruth } = {
    ...raw.truth,
    caseId,
  };
  const sealed = await defaultTruthVault.sealCanonicalTruth(unsealedTruth);
  legacyCase.truthHashCommitment = sealed.truthHash;
  for (const p of raw.personas) {
    await defaultTruthVault.savePersonaKnowledge({ ...p, caseId });
  }
  await defaultTruthVault.saveOpposingBrief({ ...raw.opposingBrief, caseId });
  await defaultCourtEngine.casesRepo.put(caseId, legacyCase);

  const prevPasscode = SERVER_CONFIG.accessPasscode;
  SERVER_CONFIG.accessPasscode = '';
  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Load legacy case via GET /api/cases/:caseId
    const get1 = await fetch(`${baseUrl}/api/cases/${caseId}`);
    assert.equal(get1.status, 200);
    const loaded1 = (await get1.json()) as { caseData: CasePublic };
    assert.equal(loaded1.caseData.notebook.readEvidenceIds.length, 9);
    assert.equal(loaded1.caseData.notebook.annotations.length, 9);

    // 2. Save separate prepared questions for char_accused and char_witness_1
    const putQuestions = await fetch(`${baseUrl}/api/cases/${caseId}/notebook`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        witnessQuestions: [
          {
            questionId: 'wq_accused_1',
            characterId: 'char_accused',
            questionText: 'Walk me through every minute between 20:55 and 21:30.',
            linkedEvidenceId: 'DOC-107',
            asked: false,
            createdAt: '2026-12-27T16:50:00.000Z',
          },
          {
            questionId: 'wq_accused_2',
            characterId: 'char_accused',
            questionText: 'Where is the bill of sale for your father’s Leica camera?',
            linkedEvidenceId: 'DOC-108',
            asked: false,
            createdAt: '2026-12-27T16:50:05.000Z',
          },
          {
            questionId: 'wq_vance_1',
            characterId: 'char_witness_1',
            questionText: 'Why were Pliers #P-3 still signed out to you at 22:30?',
            linkedEvidenceId: 'DOC-106',
            asked: false,
            createdAt: '2026-12-27T16:50:10.000Z',
          },
        ],
      }),
    });
    assert.equal(putQuestions.status, 200);

    // 3. Tick off wq_accused_1 as asked + jot a live contradiction note + save freeform rough pad
    const putTick = await fetch(`${baseUrl}/api/cases/${caseId}/notebook`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        witnessQuestions: [
          {
            questionId: 'wq_accused_1',
            characterId: 'char_accused',
            questionText: 'Walk me through every minute between 20:55 and 21:30.',
            linkedEvidenceId: 'DOC-107',
            asked: true,
            askedAt: '2026-12-27T16:52:00.000Z',
            createdAt: '2026-12-27T16:50:00.000Z',
          },
          {
            questionId: 'wq_accused_2',
            characterId: 'char_accused',
            questionText: 'Where is the bill of sale for your father’s Leica camera?',
            linkedEvidenceId: 'DOC-108',
            asked: false,
            createdAt: '2026-12-27T16:50:05.000Z',
          },
          {
            questionId: 'wq_vance_1',
            characterId: 'char_witness_1',
            questionText: 'Why were Pliers #P-3 still signed out to you at 22:30?',
            linkedEvidenceId: 'DOC-106',
            asked: false,
            createdAt: '2026-12-27T16:50:10.000Z',
          },
        ],
        liveWitnessNotes: [
          {
            noteId: 'ln_1',
            characterId: 'char_accused',
            characterName: 'Elena Ashworth',
            stageLabel: 'Pre-Trial Interview',
            text: 'Admitted the 21:08 call was a rival Geneva auction house headhunter!',
            linkedEvidenceId: 'DOC-107',
            flaggedAsContradiction: true,
            createdAt: '2026-12-27T16:52:15.000Z',
          },
        ],
        witnessFreeformScratchpad: {
          char_accused: 'Hesitated on Geneva call; solid on Leica receipt.',
        },
      }),
    });
    assert.equal(putTick.status, 200);

    // 4. Save caseTheorySummary from the Notebook tab and confirm scratchpad data + 9 docs + 9 pins ALL remain intact!
    const putTheoryOnly = await fetch(`${baseUrl}/api/cases/${caseId}/notebook`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseTheorySummary: 'Updated theory after pre-trial interview.',
      }),
    });
    assert.equal(putTheoryOnly.status, 200);

    // 5. Reload fresh from GET /api/cases/:caseId and assert 100% persistence & zero data loss!
    const get2 = await fetch(`${baseUrl}/api/cases/${caseId}`);
    assert.equal(get2.status, 200);
    const { caseData: reloaded } = (await get2.json()) as { caseData: CasePublic };

    assert.equal(reloaded.notebook.readEvidenceIds.length, 9, 'All 9 reviewed documents MUST remain read');
    assert.equal(reloaded.notebook.annotations.length, 9, 'All 9 pinned notes MUST remain intact');
    assert.equal(reloaded.notebook.timelineEntries.length, 1);
    assert.equal(reloaded.notebook.caseTheorySummary, 'Updated theory after pre-trial interview.');
    assert.equal(reloaded.notebook.closingPrepNotes, 'Original closing outline.');
    assert.equal(reloaded.notebook.witnessQuestions?.length, 3);
    assert.equal(
      reloaded.notebook.witnessQuestions?.find((q) => q.questionId === 'wq_accused_1')?.asked,
      true
    );
    assert.equal(
      reloaded.notebook.witnessQuestions?.find((q) => q.questionId === 'wq_vance_1')?.asked,
      false
    );
    assert.equal(reloaded.notebook.liveWitnessNotes?.length, 1);
    assert.equal(reloaded.notebook.liveWitnessNotes?.[0]?.flaggedAsContradiction, true);
    assert.equal(
      reloaded.notebook.witnessFreeformScratchpad?.['char_accused'],
      'Hesitated on Geneva call; solid on Leica receipt.'
    );

    // 6. Strict Privacy Audit: Witnesses, Opposing Counsel, and Blind Judge MUST NEVER see ANY scratchpad or pinned note!
    const secretQ = 'CANARY_PRIVATE_PREP_QUESTION_7711';
    const secretLive = 'CANARY_PRIVATE_LIVE_ADMISSION_7722';
    const secretPad = 'CANARY_PRIVATE_ROUGH_PAD_7733';
    const secretPin = 'CANARY_PRIVATE_PINNED_CLUE_7744';

    reloaded.notebook.witnessQuestions![0]!.questionText = secretQ;
    reloaded.notebook.liveWitnessNotes![0]!.text = secretLive;
    reloaded.notebook.witnessFreeformScratchpad!['char_accused'] = secretPad;
    reloaded.notebook.annotations[0]!.noteText = secretPin;

    for (const persona of raw.personas) {
      const profile = reloaded.cast.find((m) => m.characterId === persona.characterId)!;
      const prompts = buildSinglePersonaInstructions({
        casePublic: reloaded,
        profile,
        knowledge: { ...persona, caseId },
        contextMode: 'PRE_TRIAL_INTERVIEW',
        shownExhibits: [],
        ownPriorRecordedUtterances: [],
      });
      const serializedPersona = JSON.stringify(prompts);
      for (const secret of [secretQ, secretLive, secretPad, secretPin]) {
        assert.equal(
          serializedPersona.includes(secret),
          false,
          `Witness ${persona.fullName} prompt leaked private scratchpad token ${secret}`
        );
      }
    }

    const oppSerialized = JSON.stringify(
      buildOpposingCounselProjection(reloaded, { ...raw.opposingBrief, caseId })
    );
    const courtRecSerialized = JSON.stringify(buildCourtRecordProjection(reloaded));
    const judgeSerialized = JSON.stringify(buildJudgeSessionInput(reloaded));

    for (const secret of [secretQ, secretLive, secretPad, secretPin]) {
      assert.equal(oppSerialized.includes(secret), false, `Opposing Counsel leaked ${secret}`);
      assert.equal(courtRecSerialized.includes(secret), false, `Court Record leaked ${secret}`);
      assert.equal(judgeSerialized.includes(secret), false, `Blind Judge leaked ${secret}`);
    }
  } finally {
    SERVER_CONFIG.accessPasscode = prevPasscode;
    SERVER_CONFIG.dataDir = prevDataDir;
    server.close();
    await defaultCourtEngine.casesRepo.delete?.(caseId).catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});
