/**
 * THE RECORD STANDS — M13 First Playtest Fixes Regression Suite ($0.00 Deterministic Core)
 *
 * Verifies spoiler-free architectural invariants for M13 Items 1–10 & Additions A, B, C:
 * 1. Witness Signed Statement Injection & Accused Police Account Extraction (Item 2).
 * 2. 5-Part Structured Knowledge Profile, Anti-Capitulation Rules & Addition A Reconciliation (Item 3).
 * 3. Full Verbatim Shown Exhibit Persistence Across Sessions & Text/Voice Modalities (Item 4).
 * 4. Multi-Turn Chronological Conversation History Reconstruction (Items 1, 2, 4).
 * 5. Streaming Stage-Direction Stripper & Modality Separation + UI Stage-Direction Cue HTML (Items 6, 7).
 * 6. Verbatim Plain-Text Copy Formatters Across All 8 Surfaces (Item 8).
 * 7. Programmatic Authoritative Documentary SVG Renderer for Receipts & Signing Books (Item 10).
 * 8. Test Spend Isolation From Player Case Cost Records (Addition C).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SERVER_CONFIG } from '../server/config.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import {
  buildChronologicalCharacterConversationHistory,
  buildSinglePersonaInstructions,
  collectAllShownExhibitsForCharacter,
  findWitnessOwnSignedOrAuthoredDocuments,
} from '../server/domains/projections/case-projections.js';
import {
  createStreamingStageDirectionStripper,
  stripStageDirectionsForSpeech,
} from '../server/domains/voice/claude-nonjudge-client.js';
import {
  classifyDocumentaryLayout,
  isTextCriticalDocumentaryExhibit,
  renderProgrammaticDocumentarySvg,
} from '../server/domains/umpire/documentary-renderer.js';
import { generateScopedVisualAsset } from '../server/domains/umpire/media-pipeline.js';
import {
  getUsageSummary,
  isTestOrQaUsageBucket,
  recordProviderUsage,
} from '../server/security/session-auth.js';
import {
  formatDossierDocumentForCopy,
  formatFullNotebookForCopy,
  formatFullTranscriptForCopy,
  formatJudgmentAndVerdictForCopy,
  formatPinnedNoteForCopy,
  formatSingleUtteranceForCopy,
  formatWitnessQuestionSheetForCopy,
  renderFormattedUtteranceHtml,
} from '../client/copy-utils.js';

test('M13.1 — Witnesses receive their own signed statements verbatim, 5-part epistemic profile, and full shown exhibits across modalities', () => {
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_m13_witness_memory',
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });

  const c = structuredClone(bundle.casePublic);
  const witness = c.cast.find((m) => m.courtRole === 'PROSECUTION_WITNESS')!;
  assert.ok(witness, 'Expected a prosecution witness in QA fixture');

  // Add a signed witness statement authored by this witness AND a voicemail audio exhibit mentioning their name
  c.dossier.push(
    {
      evidenceId: 'DOC-191',
      title: `Signed Witness Statement of ${witness.fullName}`,
      category: 'WITNESS_STATEMENTS',
      sourceAttribution: `${witness.fullName} (${witness.titleOrOccupation})`,
      documentDate: '15 October 2026, 10:15',
      receivedStage: 'INITIAL_DISCLOSURE',
      provenanceSummary: 'Signed Section 9 statement.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [witness.characterId],
      summary: 'Signed statement regarding corridor lamp and signing book.',
      pages: [
        {
          pageNumber: 1,
          heading: 'STATEMENT OF WITNESS',
          body: `1. I, ${witness.fullName}, checked the east corridor lamp at 21:42 and noted my journey book in my coat pocket.`,
        },
      ],
      exhibitStatus: 'DISCLOSED_FILE',
    },
    {
      evidenceId: 'DOC-199',
      title: 'Recorded Voicemail Clip (08:12 BST)',
      category: 'AUDIO_EXHIBITS',
      sourceAttribution: `Voicemail left by ${witness.fullName} at 08:12 BST`,
      documentDate: '15 October 2026, 08:12 BST',
      receivedStage: 'INITIAL_DISCLOSURE',
      provenanceSummary: 'Extracted voicemail audio.',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [witness.characterId],
      summary: 'Twenty-second voicemail left at 08:12 BST.',
      pages: [
        {
          pageNumber: 1,
          heading: 'VOICEMAIL TRANSCRIPT (08:12:09 BST)',
          body: 'Timestamp: 08:12:09 BST. "Please call me back before nine o’clock regarding the ledger key."',
        },
      ],
      exhibitStatus: 'DISCLOSED_FILE',
    }
  );

  // Verify findWitnessOwnSignedOrAuthoredDocuments includes DOC-191 but excludes AUDIO_EXHIBITS DOC-199
  const ownDocs = findWitnessOwnSignedOrAuthoredDocuments(c, witness);
  assert.ok(ownDocs.some((d) => d.evidenceId === 'DOC-191'));
  assert.ok(!ownDocs.some((d) => d.evidenceId === 'DOC-199'));

  // Simulate DOC-199 being shown in a prior text turn (even before confrontedWithEvidenceIds reload)
  c.interviews.push({
    interviewId: 'iv_m13_1',
    characterId: witness.characterId,
    characterName: witness.fullName,
    startedAt: '2026-12-27T18:00:00.000Z',
    utterances: [
      {
        utteranceId: 'u_1',
        sequenceNumber: 1,
        timestamp: '2026-12-27T18:00:05.000Z',
        stage: 'PREPARATION',
        speakerId: 'PLAYER_COUNSEL',
        speakerName: 'Defence Counsel',
        speakerRole: 'PLAYER_COUNSEL',
        text: 'Please look at DOC-199 and confirm the exact voicemail timestamp.',
        referencedEvidenceIds: ['DOC-199'],
        struckFromRecord: false,
        isAdvocacyOnly: false,
      },
      {
        utteranceId: 'u_2',
        sequenceNumber: 2,
        timestamp: '2026-12-27T18:00:12.000Z',
        stage: 'PREPARATION',
        speakerId: witness.characterId,
        speakerName: witness.fullName,
        speakerRole: witness.courtRole,
        text: 'Looking at DOC-199, it records 08:12:09 BST.',
        referencedEvidenceIds: ['DOC-199'],
        struckFromRecord: false,
        isAdvocacyOnly: false,
      },
    ],
  });

  const persona = structuredClone(
    bundle.personas.find((p) => p.characterId === witness.characterId)!
  );
  const shown = collectAllShownExhibitsForCharacter(c, witness.characterId, persona);
  assert.ok(shown.some((d) => d.evidenceId === 'DOC-199'));

  const history = buildChronologicalCharacterConversationHistory(c, witness.characterId);
  assert.equal(history.length, 2);
  assert.equal(history[0]?.role, 'user');
  assert.match(history[0]?.content || '', /DOC-199/);
  assert.equal(history[1]?.role, 'assistant');

  const { liveFrontendInstructions: voicePrompt } = buildSinglePersonaInstructions({
    casePublic: c,
    profile: witness,
    knowledge: persona,
    contextMode: 'PRE_TRIAL_INTERVIEW',
    shownExhibits: shown,
    ownPriorRecordedUtterances: c.interviews[0]!.utterances,
    outputModality: 'LIVE_VOICE',
  });
  const { liveFrontendInstructions: textPrompt } = buildSinglePersonaInstructions({
    casePublic: c,
    profile: witness,
    knowledge: persona,
    contextMode: 'PRE_TRIAL_INTERVIEW',
    shownExhibits: shown,
    ownPriorRecordedUtterances: c.interviews[0]!.utterances,
    outputModality: 'TEXT_INTERVIEW',
  });

  // 1. Verbatim signed statement present
  assert.match(voicePrompt, /1\. YOUR OWN SIGNED STATEMENT\(S\) & AUTHORED RECORDS/);
  assert.match(voicePrompt, /checked the east corridor lamp at 21:42/);
  // 2. 5-part structured epistemic profile + anti-capitulation rule present
  assert.match(voicePrompt, /2\. FACTS YOU ARE CERTAIN OF/);
  assert.match(voicePrompt, /3\. FACTS YOU ARE UNCERTAIN ABOUT OR DO NOT KNOW/);
  assert.match(voicePrompt, /4\. FACTS YOU/);
  assert.match(voicePrompt, /5\. INFORMATION YOU ARE DELIBERATELY CONCEALING/);
  assert.match(voicePrompt, /ANTI-CAPITULATION & EPISTEMIC INTEGRITY RULES/);
  assert.match(voicePrompt, /NEVER start every answer with "Yeah"/);
  // 3. Shown exhibit verbatim timestamp preserved & prior knowledge distinguished
  assert.match(voicePrompt, /08:12:09 BST/);
  assert.match(voicePrompt, /Clearly distinguish what you knew beforehand from what you are reading/);
  // 4. Modality separation for stage directions
  assert.match(voicePrompt, /NEVER output asterisks \(\*\.\.\.\*\), stage directions/);
  assert.match(textPrompt, /physical stage directions enclosed in single asterisks/);
});

test('M13.2 — Streaming stage-direction stripper removes *actions* across chunk boundaries while UI formatter styles them cleanly', () => {
  const raw =
    '*adjusts spectacles and glances down at DOC-103* I signed that statement on the fifteenth, Counsel, *taps the margin lightly* and I stand by paragraph four.';
  const stripped = stripStageDirectionsForSpeech(raw);
  assert.equal(
    stripped,
    'I signed that statement on the fifteenth, Counsel, and I stand by paragraph four.'
  );
  assert.ok(!stripped.includes('*'));

  // Test chunk-by-chunk streaming where asterisks split mid-token
  const chunks = [
    '*adjusts spec',
    'tacles* I signed ',
    'that statement, *pauses ',
    'briefly* Counsel.',
  ];
  const stripper = createStreamingStageDirectionStripper();
  let streamed = '';
  for (const ch of chunks) {
    streamed += stripper.pushDelta(ch);
  }
  streamed += stripper.flushRemainder();
  assert.equal(streamed.replace(/\s+/g, ' ').trim(), 'I signed that statement, Counsel.');
  assert.ok(!streamed.includes('*'));

  // Verify UI HTML formatter renders stage directions as <em class="stage-direction-cue"> and escapes XSS
  const html = renderFormattedUtteranceHtml('*leans forward* Answer: <script>alert(1)</script>');
  assert.match(html, /<em class="stage-direction-cue"[^>]*>\*leans forward\*<\/em>/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('M13.3 — Copy formatters export complete multi-page documents, chronological transcripts, Q&A pairs, question sheets, notebooks, and verdicts', () => {
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_m13_copy_formatters',
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });
  const c = structuredClone(bundle.casePublic);
  c.caseReferenceCode = 'ALB-9M4K-2P7X';

  const multiPageDoc = {
    ...c.dossier[0]!,
    pages: [
      { pageNumber: 1, heading: 'PAGE ONE HEADING', body: 'First page verbatim contents.' },
      { pageNumber: 2, heading: 'PAGE TWO HEADING', body: 'Second page verbatim contents.' },
    ],
  };
  const copiedDoc = formatDossierDocumentForCopy(multiPageDoc, c.caseTitle);
  assert.match(copiedDoc, new RegExp(multiPageDoc.evidenceId));
  assert.match(copiedDoc, /\[Page 1 of 2\]/);
  assert.match(copiedDoc, /First page verbatim contents\./);
  assert.match(copiedDoc, /\[Page 2 of 2\]/);
  assert.match(copiedDoc, /Second page verbatim contents\./);

  // Feed reverse-ordered utterances and verify chronological ascending output (#1 -> #2)
  const utt2 = {
    utteranceId: 'u2',
    sequenceNumber: 2,
    timestamp: '2026-12-27T18:10:08.000Z',
    stage: 'PREPARATION' as const,
    speakerId: 'char_witness_1',
    speakerName: 'Witness One',
    speakerRole: 'PROSECUTION_WITNESS' as const,
    text: '*nods slowly* Yes, at 21:14 sharp.',
    referencedEvidenceIds: ['DOC-105'],
    struckFromRecord: false,
    isAdvocacyOnly: false,
  };
  const utt1 = {
    utteranceId: 'u1',
    sequenceNumber: 1,
    timestamp: '2026-12-27T18:10:00.000Z',
    stage: 'PREPARATION' as const,
    speakerId: 'PLAYER_COUNSEL',
    speakerName: 'Defence Counsel',
    speakerRole: 'PLAYER_COUNSEL' as const,
    text: 'Look at DOC-105. What time did you badge in?',
    referencedEvidenceIds: ['DOC-105'],
    struckFromRecord: false,
    isAdvocacyOnly: false,
  };

  const fullTx = formatFullTranscriptForCopy({
    heading: 'PRE-TRIAL INTERVIEW TRANSCRIPT',
    caseTitle: c.caseTitle,
    docketRef: c.caseReferenceCode,
    utterances: [utt2, utt1],
  });
  const pos1 = fullTx.indexOf('[Turn #1]');
  const pos2 = fullTx.indexOf('[Turn #2]');
  assert.ok(pos1 >= 0 && pos2 > pos1, 'Expected chronological Turn #1 before Turn #2');
  assert.match(fullTx, /\[Exhibits: DOC-105\]/);

  const qaPair = formatSingleUtteranceForCopy({
    utterance: utt2,
    allUtterances: [utt1, utt2],
    includePrecedingQuestion: true,
    caseTitle: c.caseTitle,
  });
  assert.match(qaPair, /\[Turn #1\].*Defence Counsel/);
  assert.match(qaPair, /\[Turn #2\].*Witness One/);

  const targetChar = c.cast[0]!;
  c.notebook.witnessQuestions = [
    {
      questionId: 'wq1',
      characterId: targetChar.characterId,
      questionText: 'Confirm the timestamp on DOC-105.',
      linkedEvidenceId: 'DOC-105',
      asked: true,
      createdAt: '2026-12-27T18:00:00.000Z',
    },
  ];
  c.notebook.annotations = [
    {
      annotationId: 'an1',
      evidenceId: 'DOC-105',
      noteText: 'Key controller clock offset note.',
      argumentTag: 'Timeline & Chronology',
      pinnedToBoard: true,
      createdAt: '2026-12-27T18:00:00.000Z',
    },
  ];

  const qSheet = formatWitnessQuestionSheetForCopy(c, targetChar);
  assert.match(qSheet, /\[✓\] Q1 \[Ref: DOC-105\]: Confirm the timestamp on DOC-105\./);

  const pinTxt = formatPinnedNoteForCopy(c.notebook.annotations[0]!, c.dossier[0], c.caseTitle);
  assert.match(pinTxt, /Key controller clock offset note\./);

  const nbTxt = formatFullNotebookForCopy(c);
  assert.match(nbTxt, /PRIVATE COUNSEL NOTEBOOK/);
  assert.match(nbTxt, /Key controller clock offset note\./);

  c.verdict = {
    verdictId: 'v_m13',
    caseId: c.caseId,
    verdict: 'NOT_GUILTY',
    playerSucceeded: true,
    presidingJudgeName: 'Mr Justice Ravenscroft',
    burdenAndStandardApplied: 'Beyond reasonable doubt',
    headlineSummary: 'Acquitted on the admitted record.',
    acceptedFacts: ['Clock offset established.'],
    unresolvedOrRejectedPoints: ['Unauthenticated ledger excluded.'],
    evidentiaryWeightAnalysis: [
      { itemType: 'EXHIBIT', itemId: 'DOC-105', significance: 'Established door timing.' },
    ],
    reasonsForOutcome: ['Reasonable doubt remained.'],
    fullWrittenJudgment: 'Upon the closed Court Record, the Crown has not made the Court sure.',
    inputRecordHash: 'abc123def456',
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    committedAt: '2026-12-27T19:00:00.000Z',
    immutableLock: true,
  };
  const verdictTxt = formatJudgmentAndVerdictForCopy(c);
  assert.match(verdictTxt, /VERDICT: NOT GUILTY/);
  assert.match(verdictTxt, /\[EXHIBIT DOC-105\]/);
});

test('M13.4 — Programmatic documentary exhibit renderer produces 100% verbatim SVG plates for receipts and signing books while leaving physical scene photos to camera rendering', async () => {
  const prevAssetsDir = SERVER_CONFIG.generatedAssetsDir;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m13-doc-render-'));
  SERVER_CONFIG.generatedAssetsDir = tmpDir;

  try {
    // 1. Receipt with front line-items + reverse handwritten endorsement
    const receiptSrc = {
      evidenceId: 'DOC-207',
      title: 'Photograph of Dining Receipt (Front and Reverse)',
      category: 'VISUAL_EXHIBITS',
      documentDate: '19 November 2026, 21:08',
      sourceAttribution: 'Forensic Property Bag B-44',
      visualPrompt: 'Overhead photograph of cream club dining receipt front and reverse.',
      pages: [
        {
          pageNumber: 1,
          heading: 'TRANSCRIPTION OF DINING RECEIPT',
          body: [
            'FRONT (printed thermal ink):',
            'THE ALBION GRILL, BISHOPSGATE',
            '19/11/2026  21:08',
            'Oak Room, Table 7 | Covers: 2',
            'Booking name: H. VANE',
            'Set supper x 2: £84.00',
            'Claret carafe: £39.50',
            'Service (12.5%): £15.44',
            'TOTAL: £138.94',
            'Settled to member account',
            '',
            'REVERSE (handwritten in blue ballpoint):',
            '219',
          ].join('\n'),
        },
      ],
    };

    assert.equal(isTextCriticalDocumentaryExhibit(receiptSrc), true);
    assert.equal(classifyDocumentaryLayout(receiptSrc), 'RECEIPT_SLIP');

    const renderedReceipt = await generateScopedVisualAsset({
      caseId: 'm13_test_doc_render',
      exhibitCode: receiptSrc.evidenceId,
      title: receiptSrc.title,
      scopedFactualVisualPrompt: receiptSrc.visualPrompt,
      documentarySource: receiptSrc,
      skipExternalForUnitTest: true,
    });
    assert.equal(renderedReceipt.renderedProgrammatically, true);
    assert.ok(renderedReceipt.publicUrl.endsWith('.svg'));

    const receiptSvg = await fs.readFile(
      path.join(tmpDir, path.basename(renderedReceipt.publicUrl)),
      'utf8'
    );
    assert.match(receiptSvg, /THE ALBION GRILL, BISHOPSGATE/);
    assert.match(receiptSvg, /Booking name: H\. VANE/);
    assert.match(receiptSvg, /£84\.00/);
    assert.match(receiptSvg, /£39\.50/);
    assert.match(receiptSvg, /£138\.94/);
    assert.match(receiptSvg, />219</);

    // 2. Bound signing book / register with pipe-delimited columns
    const ledgerSrc = {
      evidenceId: 'DOC-208',
      title: 'Gatehouse Night Signing Register (19 November 2026)',
      category: 'VISUAL_EXHIBITS',
      documentDate: '19 November 2026',
      sourceAttribution: 'Custodian Desk Register',
      visualPrompt: 'Open ruled signing book page on dark forensic mat.',
      pages: [
        {
          pageNumber: 1,
          heading: 'EXTRACT FROM NIGHT REGISTER',
          body: [
            'DATE: Thu 19 November 2026 (20:00 onwards)',
            'NAME / INITIALS | IN | OUT | REMARKS',
            'P. Tarkin (porter) | 20:05 | 20:48 | West wing rounds',
            'M.V. | — | 22:19 | ',
            'Night patrol | 23:15 | 23:40 | All secure',
          ].join('\n'),
        },
      ],
    };

    assert.equal(isTextCriticalDocumentaryExhibit(ledgerSrc), true);
    assert.equal(classifyDocumentaryLayout(ledgerSrc), 'LEDGER_REGISTER');
    const { svg: ledgerSvg } = renderProgrammaticDocumentarySvg(ledgerSrc);
    assert.match(ledgerSvg, /P\. Tarkin \(porter\)/);
    assert.match(ledgerSvg, /20:48/);
    assert.match(ledgerSvg, /M\.V\./);
    assert.match(ledgerSvg, /22:19/);
    assert.match(ledgerSvg, /All secure/);

    // 3. Pure physical scene photo without documentary text transcription stays non-programmatic
    const physicalSceneSrc = {
      evidenceId: 'DOC-210',
      title: 'Photograph of East Stairwell Fire Door and Brass Latch',
      category: 'VISUAL_EXHIBITS',
      documentDate: '20 November 2026',
      visualPrompt:
        'Eye-level forensic photograph of oak fire door, scuffed brass latch, and rain-wet stone threshold.',
      pages: [
        {
          pageNumber: 1,
          body: 'Scene photograph taken by SOCO showing the east stairwell fire door and brass latch.',
        },
      ],
    };
    assert.equal(isTextCriticalDocumentaryExhibit(physicalSceneSrc), false);
  } finally {
    SERVER_CONFIG.generatedAssetsDir = prevAssetsDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M13.5 — Addition C: Test & QA spend buckets are logged separately and excluded from player case expenditure', async () => {
  assert.equal(isTestOrQaUsageBucket('m13_test_marchbank_copy'), true);
  assert.equal(isTestOrQaUsageBucket('qa_fixture_case_1'), true);
  assert.equal(isTestOrQaUsageBucket('case_c7907639532f9b47'), false);

  const prevDataDir = SERVER_CONFIG.dataDir;
  const tmpData = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m13-spend-'));
  SERVER_CONFIG.dataDir = tmpData;
  try {
    await recordProviderUsage({
      caseId: 'case_player_real_brief',
      provider: 'anthropic',
      operation: 'claude_text_character_turn',
      model: 'claude-haiku-4-5-20251001',
      inputTokens: 1000,
      outputTokens: 300,
      estimatedCostUsd: 0.0025,
      latencyMs: 600,
    });
    await recordProviderUsage({
      caseId: 'm13_test_isolated_regression',
      provider: 'anthropic',
      operation: 'claude_text_character_turn',
      model: 'claude-haiku-4-5-20251001',
      inputTokens: 8000,
      outputTokens: 2500,
      estimatedCostUsd: 0.0205,
      latencyMs: 850,
    });

    const globalPlayerOnly = await getUsageSummary();
    const realCaseOnly = await getUsageSummary('case_player_real_brief');
    const explicitTestOnly = await getUsageSummary('m13_test_isolated_regression');
    assert.equal(globalPlayerOnly.totalEstimatedCostUsd, 0.0025);
    assert.equal(realCaseOnly.totalEstimatedCostUsd, 0.0025);
    assert.equal(explicitTestOnly.totalEstimatedCostUsd, 0.0205);
  } finally {
    SERVER_CONFIG.dataDir = prevDataDir;
    await fs.rm(tmpData, { recursive: true, force: true });
  }
});
