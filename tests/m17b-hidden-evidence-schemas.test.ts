/**
 * THE RECORD STANDS — Section B1 Regression Suite:
 * Difficulty Allowances, Hidden Evidence Vault, Clue & Scorable-Fact Verifier (B19, B26),
 * Incidental Sibling Consistency Checker (B16), and 10 Diverse Non-Office Case Outlines (B30, E45).
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { DIFFICULTY_REQUEST_ALLOWANCES, type EvidenceItemPublic } from '../src/shared/types.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import type { HiddenEvidenceVault } from '../server/domains/truth-vault/schema.js';
import {
  validateIncidentalDocumentConsistency,
  verifyHiddenEvidenceCluesAndScorableFacts,
} from '../server/domains/umpire/hidden-evidence-verifier.js';
import {
  buildDiverseCaseOutlines,
  CASE_CONTENT_SAFETY_RULES,
  createDiversityManager,
  CRIME_CATEGORY_SEEDS,
  OFFICE_PROCUREMENT_BLOCKLIST_REGEX,
} from '../server/domains/umpire/archetypes.js';
import { seedPortableFixtureToDir } from './fixtures/invented-trial-fixtures.js';

test('B20 — Central difficulty request allowances match Apprentice=12, Barrister=8, KC=5', () => {
  assert.equal(DIFFICULTY_REQUEST_ALLOWANCES.APPRENTICE, 12);
  assert.equal(DIFFICULTY_REQUEST_ALLOWANCES.BARRISTER, 8);
  assert.equal(DIFFICULTY_REQUEST_ALLOWANCES.KC, 5);
});

test('B19 & B26 — Clue & scorable-fact verifier catches un-clued MATERIAL items and un-clued f_6-style facts, and passes when clued', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17b-b1-'));
  try {
    const seeded = await seedPortableFixtureToDir(tmpDir, 'case_b1_verifier');
    const tv = createTruthVaultRepositories(tmpDir);
    const truth = (await tv.readSealedTruthForDeveloperAudit(seeded.casePublic.caseId, {
      verifiedDeveloperMode: true,
    }))!;

    const startingPersonas = [];
    for (const m of seeded.casePublic.cast) {
      const p = await tv.getSinglePersonaKnowledge(seeded.casePublic.caseId, m.characterId);
      if (p) startingPersonas.push(p);
    }

    // Inject an un-clued Marchbank-style f_6 fact (£12,000 brother-in-law surveying invoice never mentioned anywhere)
    const truthWithUncluedFact = {
      ...truth,
      canonicalFacts: [
        ...truth.canonicalFacts,
        {
          factId: 'f_unclued_test',
          statement:
            'The £12,000 paid on 2 November to the brother-in-law surveying consultancy was a disguised bribe.',
          certaintyInWorld: 'ESTABLISHED_TRUE' as const,
          supportingEvidenceIds: ['DOC-101'],
        },
      ],
    };

    const sampleDossierDoc = seeded.casePublic.dossier[0]!;
    const excerptFromStart = sampleDossierDoc.pages[0]!.body.slice(0, 60);

    const vault: HiddenEvidenceVault = {
      caseId: seeded.casePublic.caseId,
      schemaVersion: 1,
      items: [
        {
          itemId: 'hid_mat_clued',
          category: 'MATERIAL',
          targetKind: 'DOCUMENT',
          canonicalLabel: 'Harbour Crane Maintenance Log',
          aliases: ['crane log'],
          clueLocations: [
            {
              sourceType: 'DOSSIER',
              sourceId: sampleDossierDoc.evidenceId,
              clueExcerpt: excerptFromStart,
            },
          ],
          unlockedBySides: [],
        },
        {
          itemId: 'hid_mat_unclued',
          category: 'MATERIAL',
          targetKind: 'DOCUMENT',
          canonicalLabel: 'Secret Zurich Vault Ledger',
          aliases: ['zurich vault'],
          clueLocations: [
            {
              sourceType: 'DOSSIER',
              sourceId: 'DOC-999',
              clueExcerpt: 'nonexistent secret zurich bullion vault',
            },
          ],
          unlockedBySides: [],
        },
      ],
      scorableFactsVerified: false,
      uncluedFactIdsExcluded: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await tv.saveHiddenEvidenceVault(vault);
    const loaded = await tv.getHiddenEvidenceVault(seeded.casePublic.caseId);
    assert.equal(loaded?.items.length, 2);

    const report = verifyHiddenEvidenceCluesAndScorableFacts({
      truth: truthWithUncluedFact,
      startingDossier: seeded.casePublic.dossier,
      startingPersonas,
      hiddenVault: loaded,
      requestAllowance: 8,
    });

    assert.equal(report.ok, false);
    assert.ok(report.verifiedMaterialItemIds.includes('hid_mat_clued'));
    assert.ok(report.uncluedMaterialItemIds.includes('hid_mat_unclued'));
    assert.ok(
      report.uncluedFactIds.includes('f_unclued_test'),
      'Verifier MUST flag f_6-style un-clued canonical facts so scoring excludes them'
    );
    assert.ok(
      report.issues.some((i) => i.kind === 'INSUFFICIENT_TOTAL_LEADS'),
      'Verifier must flag when total leads <= requestAllowance'
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('B16 — Sibling incidental consistency checker verifies matching bank account details and carried-over balance, and rejects mismatches', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17b-sib-'));
  try {
    const seeded = await seedPortableFixtureToDir(tmpDir, 'case_b1_sibling');
    const tv = createTruthVaultRepositories(tmpDir);
    const truth = (await tv.readSealedTruthForDeveloperAudit(seeded.casePublic.caseId, {
      verifiedDeveloperMode: true,
    }))!;

    const aprilBankDoc: EvidenceItemPublic = {
      evidenceId: 'DOC-199',
      title: 'Albion & Thames Bank Statement — April 2026',
      category: 'LOGS_AND_RECORDS',
      sourceAttribution: 'Albion & Thames Bank plc',
      documentDate: '30 April 2026',
      receivedStage: 'INITIAL_DISCLOSURE',
      provenanceSummary: 'Disclosed by bank order',
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      summary: 'April statement for account 40-12-88 / 81492033.',
      pages: [
        {
          pageNumber: 1,
          heading: 'ALBION & THAMES BANK PLC — ACCOUNT STATEMENT',
          body: 'Sort Code: 40-12-88 | Account No: 81492033\nPeriod: 1 April – 30 April 2026\nOpening Balance: £4,812.40\n05 Apr: Standing Order — Water Rates £42.00\nClosing Balance: £4,770.40',
        },
      ],
      exhibitStatus: 'DISCLOSED_FILE',
    };
    seeded.casePublic.dossier.push(aprilBankDoc);

    const vaultItem = {
      itemId: 'hid_march_bank',
      category: 'INCIDENTAL' as const,
      targetKind: 'DOCUMENT' as const,
      canonicalLabel: 'March 2026 Bank Statement',
      aliases: ['march bank statement'],
      clueLocations: [],
      siblingEvidenceId: 'DOC-199',
      unlockedBySides: [],
    };

    const matchingMarchDoc: EvidenceItemPublic = {
      ...aprilBankDoc,
      evidenceId: 'DOC-201',
      title: 'Albion & Thames Bank Statement — March 2026',
      documentDate: '31 March 2026',
      receivedStage: 'CLERK_ENQUIRY',
      pages: [
        {
          pageNumber: 1,
          heading: 'ALBION & THAMES BANK PLC — ACCOUNT STATEMENT',
          body: 'Sort Code: 40-12-88 | Account No: 81492033\nPeriod: 1 March – 31 March 2026\nOpening Balance: £5,012.40\n14 Mar: Grocery & Hardware £200.00\nClosing Balance: £4,812.40',
        },
      ],
    };

    const okRes = validateIncidentalDocumentConsistency({
      candidateDoc: matchingMarchDoc,
      vaultItem,
      casePublic: seeded.casePublic,
      truth,
    });
    assert.equal(okRes.ok, true, `Expected matching sibling pair to pass, got: ${okRes.reasons.join('; ')}`);

    // Mismatched sort code & mismatched carried-over balance MUST be rejected!
    const badMarchDoc: EvidenceItemPublic = {
      ...matchingMarchDoc,
      summary: 'March statement for wrong account 99-00-11 / 12345678.',
      pages: [
        {
          pageNumber: 1,
          heading: 'ALBION & THAMES BANK PLC — ACCOUNT STATEMENT',
          body: 'Sort Code: 99-00-11 | Account No: 12345678\nPeriod: 1 March – 31 March 2026\nOpening Balance: £5,000.00\nClosing Balance: £9,999.00',
        },
      ],
    };

    const badRes = validateIncidentalDocumentConsistency({
      candidateDoc: badMarchDoc,
      vaultItem,
      casePublic: seeded.casePublic,
      truth,
    });
    assert.equal(badRes.ok, false);
    assert.ok(badRes.reasons.length >= 2, 'Should flag both account mismatch and balance mismatch');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('B30 & E45 — 10 diverse one-paragraph case outlines span varied crimes & outcomes with zero office/procurement cases and strict content safety', async () => {
  assert.equal(CRIME_CATEGORY_SEEDS.length, 12);
  assert.match(CASE_CONTENT_SAFETY_RULES, /sexual offences/i);
  assert.match(CASE_CONTENT_SAFETY_RULES, /child victims/i);

  const outlines = buildDiverseCaseOutlines(10);
  assert.equal(outlines.length, 10);
  const categories = new Set(outlines.map((o) => o.crimeCategory));
  const settings = new Set(outlines.map((o) => o.setting));
  const outcomes = new Set(outlines.map((o) => o.truthOutcome));

  assert.equal(categories.size, 10, '10 outlines should cover 10 distinct crime categories');
  assert.equal(settings.size, 10, '10 outlines should cover 10 distinct settings');
  assert.equal(outcomes.size, 5, '10 outlines should span all 5 truth outcomes including accident & no crime');

  for (const o of outlines) {
    assert.equal(
      OFFICE_PROCUREMENT_BLOCKLIST_REGEX.test(o.oneParagraphOutline),
      false,
      `Outline #${o.index} must not be an office/procurement case: ${o.oneParagraphOutline}`
    );
  }

  // Verify private past_cases_history avoids repeating recent categories
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17b-div-'));
  try {
    const dm = createDiversityManager(tmpDir);
    const seenCats: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const pick = await dm.selectFreshCaseSeed({
        playerId: 'player_div',
        isGuidedTutorial: false,
      });
      seenCats.push(pick.crimeCategorySeed.category);
      await dm.recordFingerprint(
        {
          caseId: `case_div_${i}`,
          playerId: 'player_div',
          domainId: pick.domain.domainId,
          topologyId: pick.topology.topologyId,
          playerRole: pick.playerRole,
          caseTitle: `R v. Test${i}`,
          accusedName: `Test${i}`,
          truthHash: 'a'.repeat(64),
          createdAt: new Date(Date.now() + i * 1000).toISOString(),
        },
        {
          crimeCategory: pick.crimeCategorySeed.category,
          setting: pick.crimeCategorySeed.setting,
          culpritArchetype: pick.crimeCategorySeed.culpritArchetype,
          truthOutcome: pick.truthOutcomeTarget,
          decidingEvidenceType: pick.crimeCategorySeed.decidingEvidenceType,
        }
      );
    }
    assert.equal(new Set(seenCats).size, 6, '6 consecutive Surprise Me cases must never repeat a category');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
