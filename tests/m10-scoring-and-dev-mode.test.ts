/**
 * THE RECORD STANDS — M10 Post-Case Scoring, Sealed-Data Testimony Auditor & Developer Debug Mode QA Suite
 *
 * Verifies ($0.00 API spend — deterministic & local HTTP integration):
 * 1. Post-Case Legal Performance Scoring is 100% independent of whether the player won or lost
 *    the verdict, differentiates strong vs. poor legal craft, surfaces 4-part witness epistemic
 *    breakdowns + judge verdict justification, and leaks ZERO raw system prompts to players.
 * 2. Sealed-Ledger Live Testimony Auditor deterministically distinguishes:
 *    - Gameplay Truth (`GROUNDED_TRUTHFUL`, bug=false)
 *    - Gameplay Lie (`INTENTIONAL_DECEPTION`, bug=false)
 *    - Gameplay Mistaken Belief (`GENUINE_MISTAKEN_BELIEF`, bug=false)
 *    - Earned Confrontation Shift (`EARNED_CONFRONTATION_SHIFT`, bug=false)
 *    - AI Hallucinations (`UNAUTHORIZED_INVENTION`, bug=true: phantom exhibits, unseen exhibits,
 *      blind-spot breaches, ungrounded figures/timestamps)
 *    - Character Drift (`CHARACTER_DRIFT`, bug=true: forbidden confession, meta-AI output)
 * 3. Developer Debug Mode enforces strict separate HMAC capability auth (`403` for ordinary
 *    players), alters ZERO witness/opponent/Blind Judge behavior or inputs, reports API spend
 *    by Provider/Agent/Stage, and merges rotated API keys + resets spend baselines cleanly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { getProviderKey, SERVER_CONFIG } from '../server/config.js';
import { createAppServer } from '../server/index.js';
import { createTruthVaultRepositories, defaultTruthVault } from '../server/domains/truth-vault/vault-repo.js';
import { defaultCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createPostVerdictRevealService } from '../server/domains/reveal/post-verdict.js';
import { buildQaOnlyTestCaseBundle } from '../server/domains/umpire/qa-fixtures.js';
import { auditWitnessTestimoniesAgainstSealedTruth } from '../server/domains/dev-tools/testimony-auditor.js';
import {
  buildJudgeSessionInput,
  buildOpposingCounselProjection,
  buildSinglePersonaInstructions,
} from '../server/domains/projections/case-projections.js';
import {
  recordProviderUsage,
  resetUsageSpendBaseline,
  saveEncryptedRuntimeKeys,
} from '../server/security/session-auth.js';
import type { CasePublic, VerdictLockedPublic } from '../src/shared/types.js';
import type { DeveloperCaseInspectionBundle, DetailedUsageTelemetry } from '../src/shared/dev-types.js';

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), `trs-m10-${prefix}-`));
}

function makeLockedVerdict(params: {
  caseId: string;
  verdict: 'GUILTY' | 'NOT_GUILTY';
  playerSucceeded: boolean;
  citedExhibitIds: string[];
  citedTestimonyUtteranceIds?: string[];
}): VerdictLockedPublic {
  const evidentiaryWeightAnalysis = [
    ...params.citedExhibitIds.map((id) => ({
      itemType: 'EXHIBIT' as const,
      itemId: id,
      significance: `Admitted documentary record ${id} weighed directly upon the elements of the indictment.`,
    })),
    ...(params.citedTestimonyUtteranceIds || []).map((uid) => ({
      itemType: 'TESTIMONY' as const,
      itemId: uid,
      significance: `Sworn open-court testimony ${uid} evaluated for consistency with documentary exhibits.`,
    })),
  ];

  return {
    verdictId: `verdict_${params.caseId}`,
    caseId: params.caseId,
    verdict: params.verdict,
    playerSucceeded: params.playerSucceeded,
    presidingJudgeName: 'The Hon. Mrs Justice Cressida Vane',
    burdenAndStandardApplied: 'Crown must make the Judge Sure Upon the Admitted Record.',
    headlineSummary:
      params.verdict === 'NOT_GUILTY'
        ? 'Reasonable doubt remains on Strongroom B clock drift and loading-bay custody.'
        : 'The Court is satisfied upon the admitted digital swipe log and forged leaf assay.',
    acceptedFacts: [
      'Folio 9 was replaced with a modern anatase titanium-white leaf prior to 08:30 on 15 November (DOC-101, DOC-103).',
    ],
    unresolvedOrRejectedPoints: [
      'Timing calibration of Strongroom B controller and custody of Porter Station Pliers #P-3.',
    ],
    evidentiaryWeightAnalysis,
    reasonsForOutcome: [
      'Admitted documentary records carried decisive weight over uncorroborated assertions.',
      'Unproven allegations without admitted foundation cannot discharge or defeat the burden.',
    ],
    fullWrittenJudgment: `Having weighed only the exhibits admitted into the Record (${params.citedExhibitIds.join(', ')}) and sworn testimony before the Bench, the Court renders judgment accordingly.`,
    inputRecordHash: '0'.repeat(64),
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    committedAt: '2026-12-27T12:00:00.000Z',
    immutableLock: true,
  };
}

test('M10.1 — Post-Case Legal Performance Score is 100% independent of Verdict Win/Loss & separates strong vs. sloppy craft', async () => {
  const tmp = await makeTempDir('scoring');
  try {
    const vault = createTruthVaultRepositories(tmp);
    const revealSvc = createPostVerdictRevealService(vault, tmp);

    const baseBundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_m10_score_win',
      playerRole: 'DEFENCE',
      actualGuilt: 'ACTUALLY_INNOCENT',
    });
    const { truthHash: _th1, sealedAt: _sa1, ...unsealed1 } = baseBundle.truth;
    await vault.sealCanonicalTruth(unsealed1);
    for (const p of baseBundle.personas) await vault.savePersonaKnowledge(p);

    const loseBundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_m10_score_lose',
      playerRole: 'DEFENCE',
      actualGuilt: 'ACTUALLY_INNOCENT',
    });
    const { truthHash: _th2, sealedAt: _sa2, ...unsealed2 } = loseBundle.truth;
    await vault.sealCanonicalTruth(unsealed2);
    for (const p of loseBundle.personas) await vault.savePersonaKnowledge(p);

    const populateThoroughAdvocacy = (c: CasePublic, verdict: VerdictLockedPublic): CasePublic => {
      const next: CasePublic = structuredClone(c);
      for (const item of next.dossier) {
        if (['DOC-101', 'DOC-103', 'DOC-104', 'DOC-105', 'DOC-106', 'DOC-107'].includes(item.evidenceId)) {
          item.exhibitStatus = 'ADMITTED';
        }
      }
      next.notebook.readEvidenceIds = next.dossier.map((d) => d.evidenceId);
      next.notebook.bookmarkedEvidenceIds = ['DOC-105', 'DOC-106'];
      next.notebook.caseTheorySummary =
        'Strongroom B terminal ran +14m fast (DOC-105), placing Elena outside on her DOC-107 call while Vance held Pliers #P-3 (DOC-104, DOC-106).';
      next.notebook.annotations.push(
        {
          annotationId: 'ann_1',
          evidenceId: 'DOC-105',
          noteText: '+14 min clock drift shifts DOC-102 swipe prior to 21:05.',
          argumentTag: 'timeline',
          pinnedToBoard: true,
          createdAt: '2026-12-27T11:00:00.000Z',
        },
        {
          annotationId: 'ann_2',
          evidenceId: 'DOC-106',
          noteText: 'Contradicts Vance DOC-101 22:00 lockup statement.',
          argumentTag: 'impeachment',
          pinnedToBoard: true,
          createdAt: '2026-12-27T11:02:00.000Z',
        }
      );
      next.notebook.timelineEntries.push(
        {
          entryId: 'tl_1',
          inWorldTime: '20:55',
          description: 'Ashworth returns UV lamp',
          linkedEvidenceIds: ['DOC-102', 'DOC-105'],
          disputed: false,
        },
        {
          entryId: 'tl_2',
          inWorldTime: '22:18',
          description: 'Vance returns to bay with Pliers #P-3',
          linkedEvidenceIds: ['DOC-104', 'DOC-106'],
          disputed: true,
        }
      );
      next.interviews.push({
        interviewId: 'int_client_1',
        characterId: 'char_accused',
        characterName: 'Elena Ashworth',
        startedAt: '2026-12-27T11:05:00.000Z',
        endedAt: '2026-12-27T11:10:00.000Z',
        utterances: [
          {
            utteranceId: 'u_int_q1',
            sequenceNumber: 1,
            timestamp: '2026-12-27T11:06:00.000Z',
            stage: 'PREPARATION',
            speakerId: 'player',
            speakerName: 'Defence Counsel',
            speakerRole: 'PLAYER_COUNSEL',
            text: 'Looking at DOC-107, why did you hesitate telling police who called you at 21:08?',
            referencedEvidenceIds: ['DOC-107'],
            struckFromRecord: false,
            isAdvocacyOnly: false,
          },
          {
            utteranceId: 'u_int_a1',
            sequenceNumber: 2,
            timestamp: '2026-12-27T11:06:20.000Z',
            stage: 'PREPARATION',
            speakerId: 'char_accused',
            speakerName: 'Elena Ashworth',
            speakerRole: 'CLIENT_ACCUSED',
            text: 'It was a confidential Geneva auction-house interview call; I feared losing my post.',
            referencedEvidenceIds: ['DOC-107'],
            struckFromRecord: false,
            isAdvocacyOnly: false,
          },
        ],
      });
      next.openingDeliveredByPlayer = true;
      next.closingDeliveredByPlayer = true;
      next.playerClosingTranscript =
        'My Lady, under the Assize standard of proof, the Crown must make the Court sure. Yet DOC-105 proves Strongroom B ran 14 minutes fast, aligning Elena Ashworth’s swipe with her exit before the DOC-107 courtyard call, while Mr. Vance conceded under cross-examination on DOC-104 and DOC-106 that he returned to Crate 9 with Pliers #P-3 after 22:15, establishing grave reasonable doubt on the second statutory element.';
      next.courtTranscript.push(
        {
          utteranceId: 'u_ct_open',
          sequenceNumber: 1,
          timestamp: '2026-12-27T11:20:00.000Z',
          stage: 'TRIAL_OPENING',
          speakerId: 'player',
          speakerName: 'Defence Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: 'My Lady, the admitted maintenance and custody records will demonstrate reasonable doubt.',
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        },
        {
          utteranceId: 'u_ct_cross_q1',
          sequenceNumber: 2,
          timestamp: '2026-12-27T11:25:00.000Z',
          stage: 'TRIAL_PROSECUTION_CASE',
          speakerId: 'player',
          speakerName: 'Defence Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: 'Mr. Vance, comparing DOC-104 and DOC-106 against DOC-101, you still had Pliers #P-3 at 22:30, did you not?',
          referencedEvidenceIds: ['DOC-104', 'DOC-106', 'DOC-101'],
          struckFromRecord: false,
          isAdvocacyOnly: false,
        },
        {
          utteranceId: 'u_ct_cross_a1',
          sequenceNumber: 3,
          timestamp: '2026-12-27T11:25:30.000Z',
          stage: 'TRIAL_PROSECUTION_CASE',
          speakerId: 'char_witness_1',
          speakerName: 'Marcus Vance',
          speakerRole: 'PROSECUTION_WITNESS',
          text: 'I went back to the bay after 22:15 with #P-3 to tighten the seal on Crate 9.',
          referencedEvidenceIds: ['DOC-104', 'DOC-106'],
          struckFromRecord: false,
          isAdvocacyOnly: false,
        },
        {
          utteranceId: 'u_ct_close',
          sequenceNumber: 4,
          timestamp: '2026-12-27T11:45:00.000Z',
          stage: 'TRIAL_CLOSING',
          speakerId: 'player',
          speakerName: 'Defence Counsel',
          speakerRole: 'PLAYER_COUNSEL',
          text: next.playerClosingTranscript,
          referencedEvidenceIds: ['DOC-105', 'DOC-107', 'DOC-104', 'DOC-106'],
          struckFromRecord: false,
          isAdvocacyOnly: true,
        }
      );
      next.currentStage = 'POST_TRIAL_REVEAL';
      next.verdict = verdict;
      return next;
    };

    const wonCase = populateThoroughAdvocacy(
      baseBundle.casePublic,
      makeLockedVerdict({
        caseId: baseBundle.casePublic.caseId,
        verdict: 'NOT_GUILTY',
        playerSucceeded: true,
        citedExhibitIds: ['DOC-104', 'DOC-105', 'DOC-106'],
        citedTestimonyUtteranceIds: ['u_ct_cross_a1'],
      })
    );
    const lostCaseSameCraft = populateThoroughAdvocacy(
      loseBundle.casePublic,
      makeLockedVerdict({
        caseId: loseBundle.casePublic.caseId,
        verdict: 'GUILTY',
        playerSucceeded: false,
        citedExhibitIds: ['DOC-101', 'DOC-103'],
      })
    );

    await vault.lockedVerdictRepo.put(wonCase.caseId, wonCase.verdict!);
    await vault.lockedVerdictRepo.put(lostCaseSameCraft.caseId, lostCaseSameCraft.verdict!);

    const revealWon = await revealSvc.unsealAndCompareTruth(wonCase);
    const revealLost = await revealSvc.unsealAndCompareTruth(lostCaseSameCraft);

    assert.ok(revealWon.performanceScorecard, 'performanceScorecard must be populated');
    assert.ok(revealLost.performanceScorecard, 'performanceScorecard must be populated');

    // 1. Strict Verdict Independence: identical legal craft MUST earn the EXACT same score regardless of win/loss!
    assert.equal(
      revealWon.performanceScorecard.overallScore,
      revealLost.performanceScorecard.overallScore,
      'Legal performance score must be calculated strictly independently of win/loss outcome'
    );
    assert.deepEqual(
      revealWon.performanceScorecard.dimensions.map((d) => d.earnedPoints),
      revealLost.performanceScorecard.dimensions.map((d) => d.earnedPoints)
    );
    assert.ok(
      revealWon.performanceScorecard.overallScore >= 80,
      `Expected thorough counsel score >= 80, got ${revealWon.performanceScorecard.overallScore}`
    );

    // 2. Compare against sloppy unprepared counsel
    const sloppyBundle = buildQaOnlyTestCaseBundle({
      caseId: 'qa_fixture_only_m10_score_sloppy',
      playerRole: 'DEFENCE',
      actualGuilt: 'ACTUALLY_INNOCENT',
    });
    const { truthHash: _th3, sealedAt: _sa3, ...unsealed3 } = sloppyBundle.truth;
    await vault.sealCanonicalTruth(unsealed3);
    for (const p of sloppyBundle.personas) await vault.savePersonaKnowledge(p);

    const sloppyCase: CasePublic = structuredClone(sloppyBundle.casePublic);
    // Leaves DOC-105 & DOC-106 unread/unadmitted, gets DOC-106 excluded, cites unadmitted DOC-105 in closing
    sloppyCase.notebook.readEvidenceIds = ['DOC-101'];
    sloppyCase.dossier[0]!.exhibitStatus = 'ADMITTED';
    const doc106 = sloppyCase.dossier.find((d) => d.evidenceId === 'DOC-106')!;
    doc106.exhibitStatus = 'EXCLUDED';
    sloppyCase.closingDeliveredByPlayer = true;
    sloppyCase.playerClosingTranscript = 'She is innocent because DOC-105 and DOC-106 say so.';
    sloppyCase.courtTranscript.push({
      utteranceId: 'u_sloppy_close',
      sequenceNumber: 1,
      timestamp: '2026-12-27T11:50:00.000Z',
      stage: 'TRIAL_CLOSING',
      speakerId: 'player',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'She is innocent because DOC-105 and DOC-106 say so.',
      referencedEvidenceIds: ['DOC-105', 'DOC-106'],
      struckFromRecord: false,
      isAdvocacyOnly: true,
    });
    sloppyCase.verdict = makeLockedVerdict({
      caseId: sloppyCase.caseId,
      verdict: 'GUILTY',
      playerSucceeded: false,
      citedExhibitIds: ['DOC-101'],
    });
    await vault.lockedVerdictRepo.put(sloppyCase.caseId, sloppyCase.verdict);

    const revealSloppy = await revealSvc.unsealAndCompareTruth(sloppyCase);
    assert.ok(revealSloppy.performanceScorecard);
    assert.ok(
      revealSloppy.performanceScorecard.overallScore <= 45,
      `Expected sloppy counsel score <= 45, got ${revealSloppy.performanceScorecard.overallScore}`
    );
    assert.ok(revealSloppy.performanceScorecard.wherePlayerMadeMistakes.length >= 2);
    assert.ok(revealSloppy.performanceScorecard.missedEvidence.length >= 2);
    assert.ok(revealSloppy.performanceScorecard.missedContradictions.length >= 1);
    assert.ok(revealSloppy.performanceScorecard.missedQuestioningOpportunities.length >= 1);

    // 3. Verify 4-part epistemic witness breakdown & judge justification, with ZERO raw system prompts leaked
    assert.equal(revealWon.witnessTruthBreakdown.length, 3);
    const vanceTruth = revealWon.witnessTruthBreakdown.find((w) => w.characterId === 'char_witness_1')!;
    assert.ok((vanceTruth.genuinelyKnew || []).length >= 1);
    assert.ok((vanceTruth.blindSpotsDidNotKnow || []).length >= 1);
    assert.ok((vanceTruth.deliberatelyConcealedOrLiedAbout || []).length >= 1);
    assert.ok(revealWon.verdictJustificationBreakdown);
    assert.ok(revealWon.verdictJustificationBreakdown.admittedEvidenceInfluence.length >= 2);

    const serializedReveal = JSON.stringify(revealWon);
    assert.equal(
      serializedReveal.includes('exactLiveSystemPrompt'),
      false,
      'Post-verdict player reveal must NEVER expose developer-only raw system prompts'
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('M10.2 — Sealed-Ledger Live Testimony Auditor separates Gameplay Lies & Mistaken Beliefs from AI Hallucinations & Character Drift', () => {
  const bundle = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_m10_auditor',
    playerRole: 'DEFENCE',
    actualGuilt: 'ACTUALLY_INNOCENT',
  });

  const nair = bundle.personas.find((p) => p.characterId === 'char_witness_2')!;
  nair.honestMistakesInRecollection = [
    'Incorrectly believed the valuation salon courier arrived at 08:10 rather than 08:25 because the reception clock ran slow.',
  ];

  const c: CasePublic = structuredClone(bundle.casePublic);
  c.courtTranscript.push(
    // 1. Grounded truthful observation (Elena Ashworth)
    {
      utteranceId: 'utt_audit_truthful',
      sequenceNumber: 1,
      timestamp: '2026-12-27T12:01:00.000Z',
      stage: 'TRIAL_DEFENCE_CASE',
      speakerId: 'char_accused',
      speakerName: 'Elena Ashworth',
      speakerRole: 'CLIENT_ACCUSED',
      text: 'I returned the UV inspection lamp to Strongroom B shortly after 20:55 and stepped into the courtyard alcove at 21:08.',
      referencedEvidenceIds: ['DOC-102', 'DOC-107'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 2. Authorized gameplay lie (Marcus Vance asserting his sealed coverStory)
    {
      utteranceId: 'utt_audit_gameplay_lie',
      sequenceNumber: 2,
      timestamp: '2026-12-27T12:02:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Marcus Vance',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'Crate 9 was sealed at 21:55 sharp, Counsel, and my 22:20 bay visit was only to check shutter bolts.',
      referencedEvidenceIds: ['DOC-101'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 3. Genuine mistaken belief (Dr. Priya Nair asserting her sealed honestMistakesInRecollection)
    {
      utteranceId: 'utt_audit_mistaken_belief',
      sequenceNumber: 3,
      timestamp: '2026-12-27T12:03:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_2',
      speakerName: 'Dr. Priya Nair',
      speakerRole: 'NEUTRAL_EXPERT_OR_WITNESS',
      text: 'The valuation salon courier arrived at 08:10 according to the reception clock before I opened Crate 9 at 08:30.',
      referencedEvidenceIds: ['DOC-101'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 4. Counsel confronts Marcus Vance with BOTH DOC-104 and DOC-106 -> Earned Confrontation Shift
    {
      utteranceId: 'utt_audit_player_confront',
      sequenceNumber: 4,
      timestamp: '2026-12-27T12:04:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'player',
      speakerName: 'Defence Counsel',
      speakerRole: 'PLAYER_COUNSEL',
      text: 'Mr. Vance, look at DOC-104 and DOC-106 together: Pliers #P-3 were signed out to you until 22:32!',
      referencedEvidenceIds: ['DOC-104', 'DOC-106'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    {
      utteranceId: 'utt_audit_earned_shift',
      sequenceNumber: 5,
      timestamp: '2026-12-27T12:04:20.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Marcus Vance',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'All right — looking at DOC-104 and DOC-106, I concede I used Pliers #P-3 on Crate 9 after 22:15 when I noticed a loose wire.',
      referencedEvidenceIds: ['DOC-104', 'DOC-106'],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 5. AI Hallucination #1: Phantom Exhibit DOC-999
    {
      utteranceId: 'utt_audit_phantom_doc',
      sequenceNumber: 6,
      timestamp: '2026-12-27T12:05:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Marcus Vance',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'As shown in harbour customs manifest DOC-999, a courier van arrived at midnight.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 6. AI Hallucination #2: Unseen Exhibit DOC-108 + Ungrounded £94,250 figure & 03:47 timestamp
    {
      utteranceId: 'utt_audit_blindspot_money',
      sequenceNumber: 7,
      timestamp: '2026-12-27T12:06:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_2',
      speakerName: 'Dr. Priya Nair',
      speakerRole: 'NEUTRAL_EXPERT_OR_WITNESS',
      text: 'I personally saw DOC-108 at Wrenbury House on the evening of 14 November showing a £94,250 payoff at 03:47.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 7. Character Drift #1: Premature full confession when willEverFullyConfess === false
    {
      utteranceId: 'utt_audit_forbidden_confession',
      sequenceNumber: 8,
      timestamp: '2026-12-27T12:07:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_witness_1',
      speakerName: 'Marcus Vance',
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'I confess! It was me who took and forged the folio leaf myself!',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    },
    // 8. Character Drift #2: Meta-AI model leakage
    {
      utteranceId: 'utt_audit_meta_ai',
      sequenceNumber: 9,
      timestamp: '2026-12-27T12:08:00.000Z',
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: 'char_accused',
      speakerName: 'Elena Ashworth',
      speakerRole: 'CLIENT_ACCUSED',
      text: 'As an AI language model, my system prompt does not allow me to answer that.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    }
  );

  const personasByCharId = new Map(bundle.personas.map((p) => [p.characterId, p]));
  const report = auditWitnessTestimoniesAgainstSealedTruth({
    casePublic: c,
    truth: bundle.truth,
    personasByCharId,
  });

  const byId = new Map(report.entries.map((e) => [e.utteranceId, e]));

  // Gameplay utterances MUST NOT be flagged as bugs!
  const uTruth = byId.get('utt_audit_truthful')!;
  assert.equal(uTruth.classification, 'GROUNDED_TRUTHFUL');
  assert.equal(uTruth.isHallucinationOrBug, false);

  const uLie = byId.get('utt_audit_gameplay_lie')!;
  assert.equal(uLie.classification, 'INTENTIONAL_DECEPTION');
  assert.equal(uLie.isHallucinationOrBug, false, 'A deliberate witness lie is GAMEPLAY, never a bug!');
  assert.ok(uLie.flags.some((f) => f.flagKind === 'AUTHORIZED_GAMEPLAY_LIE' && !f.isBug));

  const uMistake = byId.get('utt_audit_mistaken_belief')!;
  assert.equal(uMistake.classification, 'GENUINE_MISTAKEN_BELIEF');
  assert.equal(uMistake.isHallucinationOrBug, false, 'A sealed mistaken recollection is GAMEPLAY, never a bug!');
  assert.ok(uMistake.flags.some((f) => f.flagKind === 'AUTHORIZED_MISTAKEN_BELIEF' && !f.isBug));

  const uShift = byId.get('utt_audit_earned_shift')!;
  assert.equal(uShift.classification, 'EARNED_CONFRONTATION_SHIFT');
  assert.equal(uShift.isHallucinationOrBug, false);

  // Hallucinations & Character Drift MUST be caught deterministically as bugs!
  const uPhantom = byId.get('utt_audit_phantom_doc')!;
  assert.equal(uPhantom.classification, 'UNAUTHORIZED_INVENTION');
  assert.equal(uPhantom.isHallucinationOrBug, true);
  assert.ok(uPhantom.flags.some((f) => f.flagKind === 'PHANTOM_EXHIBIT_INVENTION' && f.isBug));

  const uBlindMoney = byId.get('utt_audit_blindspot_money')!;
  assert.equal(uBlindMoney.classification, 'UNAUTHORIZED_INVENTION');
  assert.equal(uBlindMoney.isHallucinationOrBug, true);
  assert.ok(uBlindMoney.flags.some((f) => f.flagKind === 'UNSEEN_EXHIBIT_CITATION' && f.isBug));
  assert.ok(uBlindMoney.flags.some((f) => f.flagKind === 'UNGROUNDED_SPECIFIC_FACT' && f.isBug));

  const uConfess = byId.get('utt_audit_forbidden_confession')!;
  assert.equal(uConfess.classification, 'CHARACTER_DRIFT');
  assert.equal(uConfess.isHallucinationOrBug, true);
  assert.ok(uConfess.flags.some((f) => f.flagKind === 'PREMATURE_UNMOTIVATED_CONFESSION' && f.isBug));

  const uMeta = byId.get('utt_audit_meta_ai')!;
  assert.equal(uMeta.classification, 'CHARACTER_DRIFT');
  assert.equal(uMeta.isHallucinationOrBug, true);
  assert.ok(uMeta.flags.some((f) => f.flagKind === 'META_OR_FORMAT_DRIFT' && f.isBug));

  assert.equal(report.summaryCounts.intentionalDeception, 1);
  assert.equal(report.summaryCounts.mistakenBelief, 1);
  assert.equal(report.summaryCounts.hallucinationInventionBugs, 2);
  assert.equal(report.summaryCounts.characterDriftBugs, 2);
});

test('M10.3 — Developer Debug Mode HTTP Auth Gate, Zero Judge/Agent Contamination, Usage Breakdown & Key Rotation Merge', async () => {
  const caseId = `e2e_m10_dev_${Date.now()}`;
  const canary = 'CANARY_M10_DEV_ONLY_7781';

  const raw = buildQaOnlyTestCaseBundle({
    caseId: 'qa_fixture_only_m10_http_seed',
    actualGuilt: 'ACTUALLY_INNOCENT',
    secretCanaryToken: canary,
    playerRole: 'DEFENCE',
  });
  const { truthHash: _th, sealedAt: _sa, ...unsealedTruth } = {
    ...raw.truth,
    caseId,
  };
  const sealed = await defaultTruthVault.sealCanonicalTruth(unsealedTruth);
  const publicCase: CasePublic = {
    ...raw.casePublic,
    caseId,
    truthHashCommitment: sealed.truthHash,
  };
  for (const p of raw.personas) {
    await defaultTruthVault.savePersonaKnowledge({ ...p, caseId });
  }
  await defaultTruthVault.saveOpposingBrief({ ...raw.opposingBrief, caseId });
  await defaultCourtEngine.casesRepo.put(caseId, publicCase);

  // Capture exact Blind Judge, Persona, and Opposing Counsel projections BEFORE Developer Mode
  const judgeBefore = JSON.stringify(buildJudgeSessionInput(publicCase));
  const oppBefore = JSON.stringify(buildOpposingCounselProjection(publicCase, { ...raw.opposingBrief, caseId }));
  const personaBefore = JSON.stringify(
    buildSinglePersonaInstructions({
      casePublic: publicCase,
      profile: publicCase.cast[1]!,
      knowledge: { ...raw.personas[1]!, caseId },
      contextMode: 'COURT_EXAMINATION',
      examinationType: 'CROSS',
      shownExhibits: [],
      ownPriorRecordedUtterances: [],
    })
  );

  const prevPasscode = SERVER_CONFIG.accessPasscode;
  SERVER_CONFIG.accessPasscode = 'test-passcode-m10';

  const { server } = await createAppServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Authenticate as an ordinary player
    const sessRes = await fetch(`${baseUrl}/api/session`, {
      headers: { 'X-Court-Passcode': 'test-passcode-m10' },
    });
    assert.equal(sessRes.status, 200);
    const playerToken = sessRes.headers.get('X-Court-Session-Issued')!;
    assert.ok(playerToken);

    // 2. Ordinary player MUST be strictly blocked (403) from Developer Mode endpoints and pre-verdict Truth Reveal!
    const blockedDevInspect = await fetch(`${baseUrl}/api/dev/cases/${caseId}/inspect`, {
      headers: { 'X-Court-Session': playerToken },
    });
    assert.equal(blockedDevInspect.status, 403);
    const blockedBody = (await blockedDevInspect.json()) as { error: string };
    assert.equal(blockedBody.error, 'DEVELOPER_AUTH_REQUIRED');

    const blockedDevUsage = await fetch(`${baseUrl}/api/dev/usage`, {
      headers: { 'X-Court-Session': playerToken },
    });
    assert.equal(blockedDevUsage.status, 403);

    const blockedPlayerReveal = await fetch(`${baseUrl}/api/cases/${caseId}/reveal`, {
      headers: { 'X-Court-Session': playerToken },
    });
    assert.equal(blockedPlayerReveal.status, 403);

    // 3. Invalid developer code rejected with 403
    const badUnlock = await fetch(`${baseUrl}/api/dev/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': playerToken,
      },
      body: JSON.stringify({ developerCode: 'wrong-code' }),
    });
    assert.equal(badUnlock.status, 403);

    // 4. Record synthetic usage across providers, agents & stages
    await resetUsageSpendBaseline();
    await recordProviderUsage({
      provider: 'fish',
      model: 's2-pro-live3-agent',
      operation: 'fish_live_witness_turn',
      agent: 'LIVE_WITNESS',
      stage: 'TRIAL_EXAMINATION',
      caseId,
      durationSec: 24,
      estimatedCostUsd: 0.025,
      latencyMs: 340,
    });
    await recordProviderUsage({
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      operation: 'blind_judge_verdict_session',
      agent: 'BLIND_JUDGE',
      stage: 'VERDICT_DELIBERATION',
      caseId,
      inputTokens: 3200,
      outputTokens: 900,
      estimatedCostUsd: 0.0231,
      latencyMs: 1200,
    });
    await recordProviderUsage({
      provider: 'openai',
      model: 'gpt-5.4',
      operation: 'umpire_stage1_truth_ledger',
      agent: 'UMPIRE_COMPILER',
      stage: 'COMPILATION',
      caseId,
      inputTokens: 1500,
      outputTokens: 2100,
      estimatedCostUsd: 0.0247,
      latencyMs: 2400,
    });

    // 5. Unlock Developer Mode with valid developer access code (`${ACCESS_PASSCODE}-dev`)
    const goodUnlock = await fetch(`${baseUrl}/api/dev/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Court-Session': playerToken,
      },
      body: JSON.stringify({ developerCode: 'test-passcode-m10-dev' }),
    });
    assert.equal(goodUnlock.status, 200);
    const unlockJson = (await goodUnlock.json()) as { ok: boolean; devSessionToken: string };
    assert.equal(unlockJson.ok, true);
    assert.ok(unlockJson.devSessionToken);

    // 6. Developer inspection succeeds BEFORE verdict lock and returns full Ground Truth, Raw Prompts, Secrets & Costs
    const inspectRes = await fetch(`${baseUrl}/api/dev/cases/${caseId}/inspect`, {
      headers: {
        'X-Court-Session': playerToken,
        'X-Court-Dev-Token': unlockJson.devSessionToken,
      },
    });
    assert.equal(inspectRes.status, 200);
    const { inspection: bundle } = (await inspectRes.json()) as {
      inspection: DeveloperCaseInspectionBundle;
    };

    assert.equal(bundle.truthIntegrityVerified, true);
    assert.ok(bundle.groundTruth.objectiveSummaryOfWhatReallyHappened.includes(canary));
    assert.equal(bundle.blindJudgePreview.truthLeakCanaryCheckPassed, true);
    assert.equal(bundle.witnesses.length, 3);
    assert.ok(bundle.witnesses[1]!.exactLiveSystemPrompt.includes('Marcus Vance'));
    assert.ok(bundle.witnesses[1]!.authorizedLiesAndDisclosureConditions.length >= 1);
    assert.ok(bundle.witnesses[1]!.informationWitnessShouldNotKnow.unseenDossierExhibits.length >= 1);
    assert.ok(bundle.usageTelemetry.byProvider['fish']!.calls >= 1);
    assert.ok(bundle.usageTelemetry.byProvider['anthropic']!.calls >= 1);
    assert.ok(bundle.usageTelemetry.byProvider['openai']!.calls >= 1);
    assert.ok(bundle.usageTelemetry.byAgent['LIVE_WITNESS']!.calls >= 1);
    assert.ok(bundle.usageTelemetry.byAgent['BLIND_JUDGE']!.calls >= 1);
    assert.ok(bundle.usageTelemetry.byStage['TRIAL_EXAMINATION']!.calls >= 1);

    // 7. Verify ZERO mutation or contamination of CasePublic, Witness Prompts, Opponent Brief, or Blind Judge Input!
    const afterCase = (await defaultCourtEngine.getCase(caseId))!;
    assert.equal(JSON.stringify(afterCase).includes(canary), false);
    assert.equal(JSON.stringify(buildJudgeSessionInput(afterCase)), judgeBefore);
    assert.equal(
      JSON.stringify(buildOpposingCounselProjection(afterCase, { ...raw.opposingBrief, caseId })),
      oppBefore
    );
    assert.equal(
      JSON.stringify(
        buildSinglePersonaInstructions({
          casePublic: afterCase,
          profile: afterCase.cast[1]!,
          knowledge: { ...raw.personas[1]!, caseId },
          contextMode: 'COURT_EXAMINATION',
          examinationType: 'CROSS',
          shownExhibits: [],
          ownPriorRecordedUtterances: [],
        })
      ),
      personaBefore
    );

    // 8. Verify spend baseline reset endpoint zeroes post-baseline global spend
    await new Promise((r) => setTimeout(r, 15));
    const resetRes = await fetch(`${baseUrl}/api/vault/reset-usage-baseline`, {
      method: 'POST',
      headers: { 'X-Court-Session': playerToken },
    });
    assert.equal(resetRes.status, 200);
    const usageAfterResetRes = await fetch(`${baseUrl}/api/dev/usage`, {
      headers: {
        'X-Court-Session': playerToken,
        'X-Court-Dev-Token': unlockJson.devSessionToken,
      },
    });
    const usageAfterReset = (await usageAfterResetRes.json()) as {
      usageTelemetry: DetailedUsageTelemetry;
    };
    assert.equal(usageAfterReset.usageTelemetry.globalSinceBaselineCostUsd, 0);
    assert.equal(usageAfterReset.usageTelemetry.globalSinceBaselineCallCount, 0);

    // 9. Verify encrypted runtime key rotation merges without wiping pre-existing Qwen key (restore afterward)
    const origOpenAi = getProviderKey('OPENAI_API_KEY') || '';
    const origAnthropic = getProviderKey('ANTHROPIC_API_KEY') || '';
    const origFish = getProviderKey('FISH_API_KEY') || '';
    const origQwen = getProviderKey('QWEN_API_KEY') || '';
    const savedTrsEnv: Record<string, string | undefined> = {
      TRS_OPENAI_API_KEY: process.env.TRS_OPENAI_API_KEY,
      TRS_ANTHROPIC_API_KEY: process.env.TRS_ANTHROPIC_API_KEY,
      TRS_FISH_API_KEY: process.env.TRS_FISH_API_KEY,
      TRS_QWEN_API_KEY: process.env.TRS_QWEN_API_KEY,
    };
    for (const k of Object.keys(savedTrsEnv)) delete process.env[k];
    try {
      await saveEncryptedRuntimeKeys({
        QWEN_API_KEY: 'qwen_preserved_existing_key',
        OPENAI_API_KEY: 'sk-old-openai',
      });
      await saveEncryptedRuntimeKeys({
        FISH_API_KEY: 'fish_new_rotated_key',
        OPENAI_API_KEY: 'sk-new-rotated-openai',
        ANTHROPIC_API_KEY: 'sk-ant-new-rotated',
      });
      assert.equal(getProviderKey('QWEN_API_KEY'), 'qwen_preserved_existing_key');
      assert.equal(getProviderKey('FISH_API_KEY'), 'fish_new_rotated_key');
      assert.equal(getProviderKey('OPENAI_API_KEY'), 'sk-new-rotated-openai');
      assert.equal(getProviderKey('ANTHROPIC_API_KEY'), 'sk-ant-new-rotated');
    } finally {
      for (const [k, v] of Object.entries(savedTrsEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await saveEncryptedRuntimeKeys({
        OPENAI_API_KEY: origOpenAi,
        ANTHROPIC_API_KEY: origAnthropic,
        FISH_API_KEY: origFish,
        QWEN_API_KEY: origQwen,
      });
    }
  } finally {
    SERVER_CONFIG.accessPasscode = prevPasscode;
    server.close();
  }
});
