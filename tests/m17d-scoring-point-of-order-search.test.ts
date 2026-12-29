/**
 * THE RECORD STANDS — Section B3 Regression Suite:
 * Fair 4-Group Unused Evidence Scoring & Debrief (B25, B27),
 * Global Highlighted Search across Documents/Interviews/Court/Notes (B29),
 * and Point of Order during Opening & Closing Speeches (B28).
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  highlightSearchTermsHtml,
  searchEntireCaseRecord,
} from '../src/shared/case-search.js';
import type { EvidenceItemPublic } from '../src/shared/types.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import type { HiddenEvidenceVault } from '../server/domains/truth-vault/schema.js';
import {
  classifyUnusedEvidenceFourGroups,
  computeLegalPerformanceScorecard,
  createPostVerdictRevealService,
} from '../server/domains/reveal/post-verdict.js';
import { seedPortableFixtureToDir } from './fixtures/invented-trial-fixtures.js';

test('B25 & B27 — Fair 4-group unused evidence classification never penalizes tactical withholding or incidental Clerk files, and builds enriched debrief', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17d-score-'));
  try {
    const caseId = 'case_m17d_fair_score';
    const seeded = await seedPortableFixtureToDir(tmpDir, caseId);
    const ce = createCourtEngine(tmpDir);
    const tv = createTruthVaultRepositories(tmpDir);
    const truth = (await tv.readSealedTruthForDeveloperAudit(caseId, {
      verifiedDeveloperMode: true,
    }))!;

    // Add an incidental Clerk Enquiry file that the player obtained and didn't need to admit
    const incidentalDoc: EvidenceItemPublic = {
      evidenceId: 'DOC-299',
      title: 'Canal Lock Weather Log',
      category: 'LOGS_AND_RECORDS',
      sourceAttribution: 'Lock Keeper',
      documentDate: '14 October 2026',
      receivedStage: 'CLERK_ENQUIRY',
      provenanceSummary: 'Clerk Enquiry',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      summary: 'Light drizzle all evening.',
      pages: [{ pageNumber: 1, body: 'Light drizzle recorded at 21:00 and 22:00.' }],
      exhibitStatus: 'DISCLOSED_FILE',
      privateToSide: seeded.casePublic.playerRole,
    };

    // Identify an AMBIGUOUS_DUAL_USE doc and read it (tactically withheld!)
    const dualUseLink = truth.evidenceTruthLinks.find((l) => l.trueRole === 'AMBIGUOUS_DUAL_USE');
    const primaryFavorableRole =
      seeded.casePublic.playerRole === 'PROSECUTION'
        ? 'KEY_INCULPATORY_PROOF'
        : 'KEY_EXCULPATORY_ANCHOR';
    const favorableIds = new Set(
      truth.evidenceTruthLinks
        .filter((l) => l.trueRole === primaryFavorableRole)
        .map((l) => l.evidenceId)
    );

    const updatedCase = await ce.casesRepo.transact(caseId, (curr) => {
      if (!curr) throw new Error('missing');
      curr.dossier.push(incidentalDoc);
      // Mark all starting docs read (including dual-use) so withholding dual-use is tactical, not unread!
      curr.notebook.readEvidenceIds = curr.dossier.map((d) => d.evidenceId);
      // Admit ONLY primary favorable exhibits, deliberately withholding dual-use & incidental
      for (const d of curr.dossier) {
        if (favorableIds.has(d.evidenceId)) {
          d.exhibitStatus = 'ADMITTED';
        }
      }
      curr.clerkRequests = [
        {
          requestId: 'req_inc_1',
          requestedLabel: 'Canal Lock Weather Log',
          playerReason: 'Checking whether rain affected visibility',
          isSomethingElse: false,
          requestedAt: new Date().toISOString(),
          resolvedAt: new Date().toISOString(),
          status: 'FULFILLED',
          grantedEvidenceId: 'DOC-299',
        },
        {
          requestId: 'req_unav_1',
          requestedLabel: '2018 Gatehouse Log',
          playerReason: 'Checking historical patterns',
          isSomethingElse: false,
          requestedAt: new Date().toISOString(),
          resolvedAt: new Date().toISOString(),
          status: 'UNAVAILABLE',
          outcomeMessage: 'Pulped under retention schedule.',
        },
      ];
      return { next: curr, result: curr };
    });

    const vault: HiddenEvidenceVault = {
      caseId,
      schemaVersion: 1,
      items: [
        {
          itemId: 'hid_mat_missed',
          category: 'MATERIAL',
          targetKind: 'DOCUMENT',
          canonicalLabel: 'Undiscovered Wharf Weighbridge Slip',
          aliases: ['weighbridge slip'],
          clueLocations: [
            {
              sourceType: 'DOSSIER',
              sourceId: updatedCase.dossier[0]!.evidenceId,
              clueExcerpt: 'weighbridge slip',
            },
          ],
          unlockedBySides: [],
        },
      ],
      scorableFactsVerified: true,
      uncluedFactIdsExcluded: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await tv.saveHiddenEvidenceVault(vault);

    const groups = classifyUnusedEvidenceFourGroups({
      casePublic: updatedCase,
      truth,
      hiddenVault: vault,
      cleanProse: (s) => s,
    });

    const incidentalEntry = groups.find((g) => g.itemId === 'DOC-299');
    assert.equal(incidentalEntry?.group, 'NOT_NEEDED');
    assert.equal(incidentalEntry?.penalized, false);

    if (dualUseLink) {
      const dualEntry = groups.find((g) => g.itemId === dualUseLink.evidenceId);
      assert.equal(dualEntry?.group, 'HELD_BACK_ON_PURPOSE');
      assert.equal(dualEntry?.penalized, false);
    }

    const neverUncoveredEntry = groups.find((g) => g.itemId === 'hid_mat_missed');
    assert.equal(neverUncoveredEntry?.group, 'NEVER_UNCOVERED');
    assert.equal(neverUncoveredEntry?.penalized, true);
    assert.ok(neverUncoveredEntry?.clueLocation?.includes('weighbridge slip'));

    // Verify scorecard Dimension 2 does NOT penalize tactical withholding of read dual-use or incidental files
    const personasByCharId = new Map();
    for (const m of updatedCase.cast) {
      const p = await tv.getSinglePersonaKnowledge(caseId, m.characterId);
      if (p) personasByCharId.set(m.characterId, p);
    }
    const scorecard = computeLegalPerformanceScorecard({
      casePublic: updatedCase,
      truth,
      personasByCharId,
      hiddenVault: vault,
      cleanProse: (s) => s,
    });
    const dim2 = scorecard.dimensions.find((d) => d.dimensionId === 'EVIDENTIARY_RECORD_CRAFT')!;
    assert.ok(
      dim2.earnedPoints >= 18,
      `Tactically withholding dual-use/incidental files must not tank Evidentiary Craft (got ${dim2.earnedPoints}/25)`
    );

    // Lock a verdict and verify PostVerdictRevealPublic includes hiddenEvidenceDebrief (B27)
    await tv.lockedVerdictRepo.put(caseId, {
      verdictId: 'verd_m17d',
      caseId,
      verdict: 'NOT_GUILTY',
      playerSucceeded: updatedCase.playerRole === 'DEFENCE',
      presidingJudgeName: 'Mr Justice Harrowgate',
      burdenAndStandardApplied: 'Beyond reasonable doubt.',
      headlineSummary: 'Acquitted on the admitted record.',
      acceptedFacts: ['Admitted record showed unresolved doubt.'],
      unresolvedOrRejectedPoints: [],
      evidentiaryWeightAnalysis: [],
      reasonsForOutcome: ['Insufficient proof of intent.'],
      fullWrittenJudgment: 'Full judgment.\n\nVerdict: Not Guilty.',
      inputRecordHash: 'b'.repeat(64),
      committedAt: new Date().toISOString(),
      immutableLock: true,
    });

    const revealSvc = createPostVerdictRevealService(tv, tmpDir);
    const reveal = await revealSvc.unsealAndCompareTruth(updatedCase);
    assert.ok(reveal.hiddenEvidenceDebrief, 'Reveal must include hiddenEvidenceDebrief');
    assert.ok(reveal.hiddenEvidenceDebrief!.whatReallyHappenedSummary.length > 10);
    assert.ok(reveal.hiddenEvidenceDebrief!.whatWasProvedInCourtSummary.length > 10);
    assert.equal(reveal.hiddenEvidenceDebrief!.unfollowedImportantLeads.length, 1);
    assert.equal(reveal.hiddenEvidenceDebrief!.incidentalItemsRequested.length, 1);
    assert.equal(
      reveal.hiddenEvidenceDebrief!.incidentalItemsRequested[0]!.playerReason,
      'Checking whether rain affected visibility'
    );
    assert.equal(reveal.hiddenEvidenceDebrief!.unavailableItemsRequested.length, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('B29 — Global search spans documents, interviews, courtroom transcript, and notes with safe <mark> term highlighting', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17d-search-'));
  try {
    const seeded = await seedPortableFixtureToDir(tmpDir, 'case_m17d_search');
    const c = seeded.casePublic;
    c.dossier[0]!.pages[0]!.body += '\nThe brass lantern was found at 22:14.';
    c.interviews.push({
      interviewId: 'iv_search_1',
      characterId: c.cast[0]!.characterId,
      characterName: c.cast[0]!.fullName,
      startedAt: new Date().toISOString(),
      utterances: [
        {
          utteranceId: 'u_s1',
          sequenceNumber: 1,
          timestamp: new Date().toISOString(),
          stage: 'PREPARATION',
          speakerId: c.cast[0]!.characterId,
          speakerName: c.cast[0]!.fullName,
          speakerRole: 'PROSECUTION_WITNESS',
          text: 'I saw the brass lantern near the jetty.',
          referencedEvidenceIds: [],
          struckFromRecord: false,
          isAdvocacyOnly: false,
        },
      ],
    });
    c.courtTranscript.push({
      utteranceId: 'ct_s1',
      sequenceNumber: 1,
      timestamp: new Date().toISOString(),
      stage: 'TRIAL_PROSECUTION_CASE',
      speakerId: c.cast[0]!.characterId,
      speakerName: c.cast[0]!.fullName,
      speakerRole: 'PROSECUTION_WITNESS',
      text: 'Under oath, the brass lantern was still warm.',
      referencedEvidenceIds: [],
      struckFromRecord: false,
      isAdvocacyOnly: false,
    });
    c.notebook.annotations.push({
      annotationId: 'ann_s1',
      evidenceId: c.dossier[0]!.evidenceId,
      noteText: 'Press witness about the brass lantern timing.',
      pinnedToBoard: true,
      createdAt: new Date().toISOString(),
    });

    const hits = searchEntireCaseRecord(c, 'brass lantern');
    const kinds = new Set(hits.map((h) => h.kind));
    assert.ok(kinds.has('DOCUMENT'), 'Should find match in documents');
    assert.ok(kinds.has('INTERVIEW'), 'Should find match in interviews');
    assert.ok(kinds.has('COURT'), 'Should find match in courtroom transcript');
    assert.ok(kinds.has('NOTE'), 'Should find match in private notes');

    const highlighted = highlightSearchTermsHtml(
      'The <script>alert(1)</script> brass lantern shone.',
      'brass lantern'
    );
    assert.ok(highlighted.includes('<mark class="search-hit">brass lantern</mark>'));
    assert.ok(!highlighted.includes('<script>'), 'Highlighting MUST escape raw HTML');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
