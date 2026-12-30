/**
 * THE RECORD STANDS — Section B2 & E44 Regression Suite:
 * Auto-Extracted Leads, "Something Else" Free Pre-Check (Zero Secret Leak),
 * 3-Step Clerk Enquiries (MATERIAL, 5x INCIDENTAL + Sibling Bank Pair + Consistency Rewrite
 * + Permanent Cache + Failure Refund, UNAVAILABLE Refusal), Strict Privacy Isolation (B23),
 * and Tougher Guilty Witness Directives (B24) on BOTH Claude & GPT.
 */

process.env.TRS_DISABLE_FIRESTORE = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import * as configMod from '../server/config.js';
import type { EvidenceItemPublic } from '../src/shared/types.js';
import { createCourtEngine } from '../server/domains/court-engine/state-machine.js';
import { createTruthVaultRepositories } from '../server/domains/truth-vault/vault-repo.js';
import type { HiddenEvidenceVault } from '../server/domains/truth-vault/schema.js';
import {
  extractInvestigativeLeadsFromCase,
  precheckSomethingElseLead,
  submitClerkEnquiryRequest,
} from '../server/domains/referee/clerk-enquiries.js';
import {
  buildJudgeSessionInput,
  buildOpposingCounselProjection,
  buildSinglePersonaInstructions,
  verifyClosedCourtRecordBeforeDeliberation,
} from '../server/domains/projections/case-projections.js';
import { seedPortableFixtureToDir } from './fixtures/invented-trial-fixtures.js';

test('B10–B24 & E44 — Full hidden evidence lifecycle on CLAUDE and GPT (leads, typos, 5 incidentals, sibling bank pair, rewrite, cache, refund, unavailable, privacy)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trs-m17c-clerk-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevCfgDataDir = configMod.SERVER_CONFIG.dataDir;
  const prevAnthUrl = process.env.ANTHROPIC_BASE_URL;
  const prevAnthKey = process.env.ANTHROPIC_API_KEY;
  const prevOaiUrl = process.env.OPENAI_BASE_URL;
  const prevOaiKey = process.env.OPENAI_API_KEY;

  let forceBadDraftOnce = false;
  let forceProviderError = false;
  let modelCallCount = 0;

  const mockServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      modelCallCount += 1;
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (forceProviderError) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Simulated registry outage' } }));
        return;
      }

      const isVerifier =
        bodyStr.includes('Continuity & Secrecy Verifier') || bodyStr.includes('Continuity Verifier');
      const isMarchBank = bodyStr.includes('March 2026 Bank Statement');
      const isRewrite = bodyStr.includes('PREVIOUS DRAFT FAILED CONSISTENCY CHECK');

      let replyText = '';
      if (isVerifier) {
        replyText = JSON.stringify({
          consistent: true,
          revealsSealedTruth: false,
          reason: 'Matches world and sibling without revealing sealed truth.',
        });
      } else if (isMarchBank && forceBadDraftOnce && !isRewrite) {
        // First draft intentionally fails sibling account & balance check!
        forceBadDraftOnce = false;
        replyText = JSON.stringify({
          title: 'Albion & Thames Bank Statement — March 2026',
          category: 'LOGS_AND_RECORDS',
          sourceAttribution: 'Albion & Thames Bank plc',
          documentDate: '31 March 2026',
          provenanceSummary: 'Obtained via Clerk Enquiry',
          summary: 'March statement for wrong account 99-00-11 / 12345678.',
          heading: 'ALBION & THAMES BANK PLC — ACCOUNT STATEMENT',
          body: 'Sort Code: 99-00-11 | Account No: 12345678\nPeriod: 1 March – 31 March 2026\nOpening Balance: £5,000.00\nClosing Balance: £9,999.00',
        });
      } else if (isMarchBank) {
        // Matching sibling pair: Sort Code 40-12-88, Account 81492033, Closing Balance £4,812.40 == April Opening £4,812.40
        replyText = JSON.stringify({
          title: 'Albion & Thames Bank Statement — March 2026',
          category: 'LOGS_AND_RECORDS',
          sourceAttribution: 'Albion & Thames Bank plc',
          documentDate: '31 March 2026',
          provenanceSummary: 'Obtained via Clerk Enquiry',
          summary: 'March 2026 statement for account 40-12-88 / 81492033.',
          heading: 'ALBION & THAMES BANK PLC — ACCOUNT STATEMENT',
          body: 'Sort Code: 40-12-88 | Account No: 81492033\nPeriod: 1 March – 31 March 2026\nOpening Balance: £5,012.40\n14 Mar: Hardware & Coal £200.00\nClosing Balance: £4,812.40',
        });
      } else {
        replyText = JSON.stringify({
          title: 'Routine Municipal Record',
          category: 'LOGS_AND_RECORDS',
          sourceAttribution: 'New Albion Registry',
          documentDate: '12 April 2026',
          provenanceSummary: 'Obtained via Clerk Enquiry',
          summary: 'Routine background record showing ordinary daily operations with no irregular entries.',
          heading: 'ROUTINE ARCHIVE EXTRACT',
          body: 'All routine entries for the week were checked and signed off by the duty clerk at 17:00 without incident or anomaly.',
        });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url?.includes('/responses')) {
        res.end(
          JSON.stringify({
            id: `resp_${modelCallCount}`,
            status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: replyText }] }],
            output_text: replyText,
            usage: { input_tokens: 180, output_tokens: 90 },
          })
        );
      } else {
        res.end(
          JSON.stringify({
            id: `msg_${modelCallCount}`,
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-4-5',
            content: [{ type: 'text', text: replyText }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 180, output_tokens: 90 },
          })
        );
      }
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const port = (mockServer.address() as { port: number }).port;

  try {
    process.env.DATA_DIR = tmpDir;
    configMod.SERVER_CONFIG.dataDir = tmpDir;
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-mock-b2';
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;
    process.env.OPENAI_API_KEY = 'sk-oai-mock-b2';

    for (const provider of ['CLAUDE', 'GPT'] as const) {
      const subDir = path.join(tmpDir, provider);
      const caseId = `case_m17c_${provider.toLowerCase()}`;
      const seeded = await seedPortableFixtureToDir(subDir, caseId);
      const ce = createCourtEngine(subDir);
      const tv = createTruthVaultRepositories(subDir);

      // Add April bank statement sibling + clues to starting dossier
      const aprilBankDoc: EvidenceItemPublic = {
        evidenceId: 'DOC-190',
        title: 'Albion & Thames Bank Statement — April 2026',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Albion & Thames Bank plc',
        documentDate: '30 April 2026',
        receivedStage: 'INITIAL_DISCLOSURE',
        provenanceSummary: 'Disclosed by bank order',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: [],
        summary: 'April 2026 statement for account 40-12-88 / 81492033.',
        pages: [
          {
            pageNumber: 1,
            heading: 'ALBION & THAMES BANK PLC — ACCOUNT STATEMENT',
            body: 'Sort Code: 40-12-88 | Account No: 81492033\nPeriod: 1 April – 30 April 2026\nOpening Balance: £4,812.40 (brought forward from March 2026 Bank Statement).\nSee also Canal Lock Weather Log, Harbourmaster Tea Rota, Wharf Paint Invoice, Pier Parking Permit, Night Ferry Timetable, and Destroyed 2019 Customs Ledger.\nNote: Boiler-Room Key Sign-Out Sheet was held at the gatehouse.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      };

      await ce.casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new Error('missing');
        curr.thinkingProvider = provider;
        curr.difficulty = 'APPRENTICE';
        curr.requestAllowanceTotal = 12;
        curr.requestsUsed = 0;
        curr.dossier.push(aprilBankDoc);
        return { next: curr, result: curr };
      });

      const materialDoc: EvidenceItemPublic = {
        evidenceId: 'DOC-250',
        title: 'Boiler-Room Key Sign-Out Sheet',
        category: 'LOGS_AND_RECORDS',
        sourceAttribution: 'Gatehouse Porter',
        documentDate: '14 October 2026',
        receivedStage: 'CLERK_ENQUIRY',
        provenanceSummary: 'Pre-written Material Hidden Exhibit',
        authenticityRequirement: 'AGREED_DISCLOSURE',
        authenticatingCharacterIds: [],
        summary: 'Shows who signed out the boiler-room master key at 20:45.',
        pages: [
          {
            pageNumber: 1,
            heading: 'GATEHOUSE KEY LOG',
            body: '20:45 — Master Key #4 signed out by S. Mercer. SECRET_PLAYER_DISCOVERY_TOKEN_991.',
          },
        ],
        exhibitStatus: 'DISCLOSED_FILE',
      };

      const vault: HiddenEvidenceVault = {
        caseId,
        schemaVersion: 1,
        items: [
          {
            itemId: 'mat_key_log',
            category: 'MATERIAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Boiler-Room Key Sign-Out Sheet',
            aliases: ['boiler room key log', 'key sign out'],
            clueLocations: [
              {
                sourceType: 'DOSSIER',
                sourceId: 'DOC-190',
                clueExcerpt: 'Boiler-Room Key Sign-Out Sheet',
              },
            ],
            prewrittenDocument: materialDoc as unknown as Record<string, unknown>,
            unlockedBySides: [],
          },
          {
            itemId: 'inc_march_bank',
            category: 'INCIDENTAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'March 2026 Bank Statement',
            aliases: ['march bank statement', 'march statement'],
            siblingEvidenceId: 'DOC-190',
            clueLocations: [
              {
                sourceType: 'DOSSIER',
                sourceId: 'DOC-190',
                clueExcerpt: 'March 2026 Bank Statement',
              },
            ],
            unlockedBySides: [],
          },
          {
            itemId: 'inc_weather',
            category: 'INCIDENTAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Canal Lock Weather Log',
            aliases: ['weather log'],
            clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-190', clueExcerpt: 'Canal Lock Weather Log' }],
            unlockedBySides: [],
          },
          {
            itemId: 'inc_tea',
            category: 'INCIDENTAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Harbourmaster Tea Rota',
            aliases: ['tea rota'],
            clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-190', clueExcerpt: 'Harbourmaster Tea Rota' }],
            unlockedBySides: [],
          },
          {
            itemId: 'inc_paint',
            category: 'INCIDENTAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Wharf Paint Invoice',
            aliases: ['paint invoice'],
            clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-190', clueExcerpt: 'Wharf Paint Invoice' }],
            unlockedBySides: [],
          },
          {
            itemId: 'inc_parking',
            category: 'INCIDENTAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Pier Parking Permit',
            aliases: ['parking permit'],
            clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-190', clueExcerpt: 'Pier Parking Permit' }],
            unlockedBySides: [],
          },
          {
            itemId: 'unavail_2019',
            category: 'UNAVAILABLE',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Destroyed 2019 Customs Ledger',
            aliases: ['2019 customs ledger'],
            clueLocations: [{ sourceType: 'DOSSIER', sourceId: 'DOC-190', clueExcerpt: 'Destroyed 2019 Customs Ledger' }],
            unavailableReason:
              'The 2019 Customs Ledger was lawfully pulped under the five-year statutory retention schedule in January 2025.',
            unlockedBySides: [],
          },
          {
            itemId: 'unmentioned_secret',
            category: 'MATERIAL',
            targetKind: 'DOCUMENT',
            canonicalLabel: 'Unmentioned Secret Lighthouse Diary',
            aliases: ['lighthouse diary'],
            clueLocations: [],
            unlockedBySides: [],
          },
        ],
        scorableFactsVerified: true,
        uncluedFactIdsExcluded: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await tv.saveHiddenEvidenceVault(vault);

      // 1. Auto-extract Leads (B10 & B18) — only after opening DOC-190 (Review 2 Item 2)
      await ce.markEvidenceRead(caseId, 'DOC-190');
      const caseSnap = (await ce.getCase(caseId))!;
      const leads = extractInvestigativeLeadsFromCase({ casePublic: caseSnap, hiddenVault: vault });
      assert.equal(leads.length, 7, `${provider}: all 7 mentioned leads should auto-extract (not the unmentioned one)`);
      assert.ok(
        !leads.some((l) => l.label.includes('Lighthouse')),
        'Unmentioned item must never appear in surfaced leads'
      );
      for (const l of leads) {
        assert.equal('category' in l, false, 'Public leads MUST never expose MATERIAL/INCIDENTAL/UNAVAILABLE');
      }
      const leadIdByLabel = (substr: string) => {
        const found = leads.find((l) => l.label.toLowerCase().includes(substr.toLowerCase()));
        assert.ok(found, `Expected lead matching "${substr}"`);
        return found.leadId;
      };
      await ce.casesRepo.transact(caseId, (curr) => {
        if (!curr) throw new Error('missing');
        curr.investigativeLeads = leads;
        return { next: curr, result: curr };
      });

      // 2. "Something else" typo pre-check (B13): catches typo on surfaced lead, asks free clarification on garbled input, NEVER leaks unmentioned item!
      const cWithLeads = (await ce.getCase(caseId))!;
      const typoCheck = precheckSomethingElseLead({
        casePublic: cWithLeads,
        rawQuery: 'teh march bnak statemnt',
      });
      assert.equal(typoCheck.matchedLead?.label, 'March 2026 Bank Statement');
      assert.match(typoCheck.didYouMeanPrompt || '', /Did you mean "March 2026 Bank Statement"/);

      const secretProbe = precheckSomethingElseLead({
        casePublic: cWithLeads,
        rawQuery: 'lighthouse diary',
      });
      assert.equal(secretProbe.matchedLead, undefined, 'Pre-check MUST never leak an unmentioned hidden item');
      assert.equal(secretProbe.didYouMeanPrompt, undefined);

      const garbled = precheckSomethingElseLead({ casePublic: cWithLeads, rawQuery: 'zz' });
      assert.equal(garbled.askAgainForFree, true);

      // 3. Request MATERIAL doc with badly spelt reason (B12 & B15) -> 0 LLM calls, reason saved privately!
      const callsBeforeMat = modelCallCount;
      const matRes = await submitClerkEnquiryRequest({
        caseId,
        actorSide: cWithLeads.playerRole,
        leadId: leadIdByLabel('Boiler-Room Key Sign-Out Sheet'),
        playerReason: 'wanna chek hoo took teh boyler keyz lol',
        courtEngine: ce,
        truthVault: tv,
        minNormalizedDelayMs: 5,
      });
      assert.equal(modelCallCount, callsBeforeMat, 'MATERIAL hidden item must be prewritten (0 AI calls)');
      assert.equal(matRes.requestRecord.status, 'FULFILLED');
      assert.equal(matRes.grantedEvidence?.evidenceId, 'DOC-201');
      assert.equal(matRes.caseData.requestsUsed, 1);

      // 4. Request March 2026 Bank Statement (sibling pair!) with forced bad draft #1 -> deterministic verifier rejects -> 1 same-provider rewrite succeeds! (B16 & E44)
      forceBadDraftOnce = true;
      const marchRes = await submitClerkEnquiryRequest({
        caseId,
        actorSide: cWithLeads.playerRole,
        leadId: leadIdByLabel('March 2026 Bank Statement'),
        playerReason: 'Check carried-over balance from March into April',
        courtEngine: ce,
        truthVault: tv,
        minNormalizedDelayMs: 5,
      });
      assert.equal(marchRes.requestRecord.status, 'FULFILLED');
      const marchBody = marchRes.grantedEvidence!.pages[0]!.body;
      assert.ok(marchBody.includes('40-12-88') && marchBody.includes('81492033'));
      assert.ok(marchBody.includes('£4,812.40'));

      // 5. Repeat request for March Bank Statement returns EXACT cached item with 0 extra LLM calls (B16)
      const callsBeforeCache = modelCallCount;
      const marchRepeat = await submitClerkEnquiryRequest({
        caseId,
        actorSide: cWithLeads.playerRole,
        leadId: leadIdByLabel('March 2026 Bank Statement'),
        playerReason: 'Re-checking March bank statement',
        courtEngine: ce,
        truthVault: tv,
        minNormalizedDelayMs: 5,
      });
      assert.equal(modelCallCount, callsBeforeCache, 'Cached INCIDENTAL must use 0 extra LLM calls');
      assert.equal(marchRepeat.grantedEvidence?.pages[0]?.body, marchBody);

      // 6. Request 4 more incidental items (total 5 distinct incidental items tested per E44!)
      for (const labelSub of ['Weather', 'Tea', 'Paint', 'Parking']) {
        const r = await submitClerkEnquiryRequest({
          caseId,
          actorSide: cWithLeads.playerRole,
          leadId: leadIdByLabel(labelSub),
          playerReason: 'Checking background record',
          courtEngine: ce,
          truthVault: tv,
          minNormalizedDelayMs: 5,
        });
        assert.equal(r.requestRecord.status, 'FULFILLED');
      }

      // 7. Request UNAVAILABLE item -> refused with believable reason & costs 1 request (B17 & E44)
      const usedBeforeUnavail = (await ce.getCase(caseId))!.requestsUsed!;
      const unavailRes = await submitClerkEnquiryRequest({
        caseId,
        actorSide: cWithLeads.playerRole,
        leadId: leadIdByLabel('2019'),
        playerReason: 'Check 2019 customs',
        courtEngine: ce,
        truthVault: tv,
        minNormalizedDelayMs: 5,
      });
      assert.equal(unavailRes.requestRecord.status, 'UNAVAILABLE');
      assert.match(unavailRes.requestRecord.outcomeMessage || '', /pulped|retention/i);
      assert.equal(unavailRes.caseData.requestsUsed, usedBeforeUnavail + 1);

      // 8. Simulated provider outage on a fresh incidental hunch -> REFUNDED with neutral message (B16)
      const usedBeforeFail = (await ce.getCase(caseId))!.requestsUsed!;
      forceProviderError = true;
      const failRes = await submitClerkEnquiryRequest({
        caseId,
        actorSide: cWithLeads.playerRole,
        somethingElseQuery: 'Harbour Tide Gauge Calibration Sheet',
        playerReason: 'Checking tide gauge',
        courtEngine: ce,
        truthVault: tv,
        minNormalizedDelayMs: 5,
      });
      forceProviderError = false;
      assert.equal(failRes.refunded, true);
      assert.equal(failRes.requestRecord.status, 'FAILED_REFUNDED');
      assert.equal(failRes.caseData.requestsUsed, usedBeforeFail, 'Failed generation MUST refund the request');

      // 9. Strict Privacy Isolation (B23): Opponent & Blind Judge NEVER see private unlocked docs, leads, or request reasons!
      const latestCase = (await ce.getCase(caseId))!;
      const oppBrief = (await tv.getOpposingBrief(caseId))!;
      const oppProj = buildOpposingCounselProjection(latestCase, oppBrief);
      const oppJson = JSON.stringify(oppProj);
      assert.ok(!oppJson.includes('DOC-250'), 'Opponent MUST NOT see player-unlocked CLERK_ENQUIRY doc before court use');
      assert.ok(!oppJson.includes('SECRET_PLAYER_DISCOVERY_TOKEN_991'));
      assert.ok(!oppJson.includes('boyler keyz'));

      const judgeInput = buildJudgeSessionInput(latestCase);
      const judgeJson = JSON.stringify(judgeInput);
      assert.ok(!judgeJson.includes('DOC-250'));
      assert.ok(!judgeJson.includes('SECRET_PLAYER_DISCOVERY_TOKEN_991'));
      assert.ok(!judgeJson.includes('boyler keyz'));
      const closedCheck = verifyClosedCourtRecordBeforeDeliberation({ casePublic: latestCase, judgeInput });
      assert.equal(closedCheck.checks.zeroPrivateNotesLeaked, true);

      // 10. Tougher Guilty Witnesses (B24): Persona instructions include anti-capitulation & tactical partial-retreat rule
      const witProfile = latestCase.cast.find((m) => m.courtRole === 'PROSECUTION_WITNESS')!;
      const witKnowledge = (await tv.getSinglePersonaKnowledge(caseId, witProfile.characterId))!;
      witKnowledge.deliberateConcealmentsOrLies = [
        {
          topic: 'Key handling',
          coverStory: 'I never touched the boiler-room key.',
          motiveToConceal: 'Avoid criminal liability',
          pressureOrEvidenceThatShiftsThem: 'Confronted with signed gatehouse key log DOC-250',
          willEverFullyConfess: false,
        },
      ];
      const built = buildSinglePersonaInstructions({
        casePublic: latestCase,
        profile: witProfile,
        knowledge: witKnowledge,
        contextMode: 'PRE_TRIAL_INTERVIEW',
        shownExhibits: [],
        ownPriorRecordedUtterances: [],
      });
      assert.match(built.liveFrontendInstructions, /TACTICAL RETREAT RULE \(B24\)/);
      assert.match(built.liveFrontendInstructions, /retreat ONLY one narrow step at a time/i);
    }
  } finally {
    mockServer.close();
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    configMod.SERVER_CONFIG.dataDir = prevCfgDataDir;
    if (prevAnthUrl === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = prevAnthUrl;
    if (prevAnthKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthKey;
    if (prevOaiUrl === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = prevOaiUrl;
    if (prevOaiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOaiKey;
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
