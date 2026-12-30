/**
 * THE RECORD STANDS — Investigative Leads & 3-Step Clerk Enquiries Service (Section B)
 *
 * Implements:
 * - B10: Auto-populated Leads list from starting/unlocked documents & witness interviews
 *        with exact quote + source (`DOC-xxx` / `INT-xxx`).
 * - B11 & B12: 3-step Request flow (pick lead -> enter reason -> confirm & request).
 *              Reason is NEVER graded on spelling/wording and NEVER causes a refusal;
 *              saved privately for post-trial debrief.
 * - B13: "Something else" typo/mishearing-tolerant pre-check asking "Did you mean...?"
 *        before spending a request (free if unclear; NEVER leaks unmentioned hidden items!).
 * - B14–B18: Three fixed categories (MATERIAL, INCIDENTAL, UNAVAILABLE) with identical
 *            public styling & wording. INCIDENTAL items are generated on demand by the case's
 *            locked thinking provider (CLAUDE or GPT), checked by a separate consistency verifier
 *            (with 1 same-provider rewrite if needed), permanently cached on first generation,
 *            and refunded ONLY if generation itself fails.
 * - B20–B23: Combined difficulty allowance (Apprentice 12, Barrister 8, KC 5), async-friendly
 *            state updates, and strict side privacy (player leads, requests, and unlocked items
 *            never reach Opposing Counsel or Blind Judge unless used/admitted in open court).
 */

import crypto from 'node:crypto';
import type { AdvocateRole } from '../../../src/shared/rules.js';
import {
  DIFFICULTY_REQUEST_ALLOWANCES,
  type CaseDifficulty,
  type CasePublic,
  type CharacterPublicProfile,
  type ClerkRequestRecordPublic,
  type EvidenceItemPublic,
  type InvestigativeLeadPublic,
} from '../../../src/shared/types.js';
import { resolveCaseThinkingProvider, resolveFishLive3VoiceForCharacter } from '../../config.js';
import type { createCourtEngine } from '../court-engine/state-machine.js';
import type {
  CanonicalTruthPrivate,
  HiddenEvidenceVault,
  HiddenEvidenceVaultItem,
  PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import { validateIncidentalDocumentConsistency } from '../umpire/hidden-evidence-verifier.js';
import { pickStockPortraitForCharacter } from '../umpire/stock-portraits.js';
import { callClaudeNonJudgeText } from '../voice/claude-nonjudge-client.js';
import { callGptNonJudgeText } from '../voice/gpt-nonjudge-client.js';

function normalizeLookupText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function damerauLevenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i += 1) d[i]![0] = i;
  for (let j = 0; j < cols; j += 1) d[0]![j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = val;
    }
  }
  return d[a.length]![b.length]!;
}

const FUZZY_STOPWORDS = new Set(['the', 'teh', 'and', 'for', 'from', 'with', 'that', 'this']);

function fuzzyMatchScore(query: string, candidate: string): number {
  const q = normalizeLookupText(query);
  const c = normalizeLookupText(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1.0;
  if (c.includes(q) || q.includes(c)) return 0.9;

  const qTokens = q.split(' ').filter((w) => w.length >= 3 && !FUZZY_STOPWORDS.has(w));
  const cTokens = c.split(' ').filter((w) => w.length >= 3 && !FUZZY_STOPWORDS.has(w));
  if (qTokens.length === 0 || cTokens.length === 0) {
    const dist = damerauLevenshteinDistance(q, c);
    return Math.max(0, 1 - dist / Math.max(q.length, c.length));
  }

  let matchedScore = 0;
  for (const qt of qTokens) {
    let best = 0;
    for (const ct of cTokens) {
      if (qt === ct) {
        best = 1;
        break;
      }
      const maxLen = Math.max(qt.length, ct.length);
      const dist = damerauLevenshteinDistance(qt, ct);
      const sim = 1 - dist / maxLen;
      if (sim > best) best = sim;
    }
    if (best >= 0.65) {
      matchedScore += best;
    }
  }

  return matchedScore / qTokens.length;
}

function findMatchingQuoteInText(text: string, probes: string[]): string | null {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);

  for (const probe of probes) {
    const normProbe = normalizeLookupText(probe);
    if (normProbe.length < 4) continue;
    for (const s of sentences) {
      if (normalizeLookupText(s).includes(normProbe)) {
        return s.slice(0, 220);
      }
    }
    // Token overlap fallback on individual sentences
    const tokens = normProbe.split(' ').filter((t) => t.length >= 4);
    if (tokens.length >= 2) {
      for (const s of sentences) {
        const ns = normalizeLookupText(s);
        const hits = tokens.filter((t) => ns.includes(t)).length;
        if (hits >= Math.ceil(tokens.length * 0.65)) {
          return s.slice(0, 220);
        }
      }
    }
  }
  return null;
}

const LEADING_NOISE_WORDS = new Set([
  'i', 'he', 'she', 'we', 'they', 'you', 'it', 'that', 'this', 'these', 'those', 'there', 'here',
  'and', 'but', 'or', 'nor', 'so', 'yet', 'not', 'only', 'just', 'also', 'even', 'still', 'then',
  'can', 'could', 'would', 'should', 'will', 'shall', 'may', 'might', 'must',
  'do', 'does', 'did', 'done', 'was', 'were', 'is', 'are', 'am', 'be', 'been', 'being',
  'have', 'has', 'had', 'having',
  'know', 'knew', 'known', 'saw', 'see', 'seen', 'looked', 'look', 'looking', 'checked', 'check',
  'read', 'reading', 'tell', 'told', 'said', 'say', 'saying', 'think', 'thought', 'remember',
  'remembered', 'heard', 'hear', 'found', 'find', 'got', 'get', 'took', 'take', 'taken',
  'left', 'leave', 'went', 'go', 'came', 'come', 'kept', 'keep', 'held', 'hold',
  'showed', 'show', 'shown', 'gave', 'give', 'given', 'made', 'make', 'mentioned', 'mention',
  'signed', 'wrote', 'write', 'sent', 'send', 'received', 'receive', 'opened', 'open', 'closed',
  'at', 'in', 'on', 'of', 'to', 'for', 'from', 'with', 'by', 'about', 'into', 'onto', 'over',
  'under', 'through', 'between', 'after', 'before', 'during', 'without', 'within',
  'my', 'his', 'her', 'our', 'their', 'your', 'its', 'a', 'an', 'the', 'some', 'any', 'no',
  'every', 'all', 'both', 'each', 'another', 'other', 'such', 'same', 'own', 'very', 'quite',
  'counsel', 'lord', 'lady', 'honour', 'sir', 'madam',
]);

const GENERIC_BARE_DOC_LABELS = new Set([
  'record', 'records', 'report', 'reports', 'statement', 'statements', 'contract', 'contracts',
  'will', 'wills', 'email', 'emails', 'note', 'notes', 'file', 'files', 'log', 'logs',
  'document', 'documents', 'letter', 'letters', 'book', 'sheet', 'list', 'policy', 'certificate',
  'register', 'diary', 'notebook', 'receipt', 'invoice', 'voicemail', 'manifest', 'ledger',
]);

function cleanOrganicDocumentLabel(raw: string): string | null {
  const words = raw
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  // Strip leading pronouns, verbs, prepositions, articles, conjunctions
  while (words.length > 0 && LEADING_NOISE_WORDS.has(words[0]!.toLowerCase().replace(/['’]s?$/, ''))) {
    words.shift();
  }
  if (words.length === 0) return null;

  // Reject if a noise verb/pronoun still appears in the middle (e.g. "I can only report")
  const lowered = words.map((w) => w.toLowerCase());
  if (lowered.some((w) => ['i', 'you', 'we', 'they', 'he', 'she', 'can', 'could', 'would', 'should', 'did', 'was', 'were', 'not', 'only', 'know', 'knew', 'looked', 'saw', 'told', 'said'].includes(w))) {
    return null;
  }

  const joined = words.join(' ').trim();
  if (joined.length < 4 || joined.length > 64) return null;
  const norm = normalizeLookupText(joined);
  if (!norm) return null;
  if (GENERIC_BARE_DOC_LABELS.has(norm)) return null;
  if (norm.split(' ').length < 2 && !/^(cctv|dashcam|logbook|voicemail|weighbridge)$/.test(norm)) {
    return null;
  }
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/**
 * B10, B18 & Review 2 Items 2, 3, 5:
 * Auto-extracts investigative leads ONLY from documents the player has actually opened
 * (`notebook.readEvidenceIds`) and witness interview/court answers they have heard.
 * - NEVER falls back to `loc.clueExcerpt` when a document/transcript does not actually contain a match.
 * - Uses opaque random `publicLeadId` (never exposing `itemId` or category).
 * - Shuffles newly discovered leads so they never appear in material-first order.
 * - Cleanly extracts organic witness-mentioned records/people without verb/junk phrases.
 */
export function extractInvestigativeLeadsFromCase(params: {
  casePublic: CasePublic;
  hiddenVault: HiddenEvidenceVault | null;
  includeUnreadDossierForAudit?: boolean;
}): InvestigativeLeadPublic[] {
  const existing = [...(params.casePublic.investigativeLeads || [])];
  const existingByLeadId = new Map(existing.map((l) => [l.leadId, l]));
  const existingNormLabels = new Set(existing.map((l) => normalizeLookupText(l.label)));
  const nowIso = new Date().toISOString();

  const items = params.hiddenVault?.items || [];
  const readSet = new Set(params.casePublic.notebook?.readEvidenceIds || []);

  // Build searchable sources ONLY from documents the player has opened + recorded interviews + court transcript
  const sources: Array<{
    sourceType: 'DOSSIER' | 'INTERVIEW' | 'COURT';
    sourceId: string;
    sourceTitle: string;
    text: string;
  }> = [];

  for (const doc of params.casePublic.dossier) {
    if (doc.privateToSide && doc.privateToSide !== params.casePublic.playerRole) continue;
    if (!params.includeUnreadDossierForAudit && !readSet.has(doc.evidenceId)) continue;
    sources.push({
      sourceType: 'DOSSIER',
      sourceId: doc.evidenceId,
      sourceTitle: doc.title,
      text: [doc.title, doc.summary, ...doc.pages.map((p) => `${p.heading || ''}\n${p.body}`)].join(
        '\n'
      ),
    });
  }

  for (const iv of params.casePublic.interviews) {
    if (iv.utterances.length === 0) continue;
    sources.push({
      sourceType: 'INTERVIEW',
      sourceId: iv.generatedEvidenceId || iv.interviewId,
      sourceTitle: `Pre-Trial Interview: ${iv.characterName}`,
      text: iv.utterances
        .filter((u) => u.speakerRole !== 'PLAYER_COUNSEL' && !u.struckFromRecord)
        .map((u) => `${u.speakerName}: ${u.text}`)
        .join('\n'),
    });
  }

  if (params.casePublic.courtTranscript.length > 0) {
    const witnessCourtLines = params.casePublic.courtTranscript
      .filter(
        (u) =>
          !u.struckFromRecord &&
          !u.isAdvocacyOnly &&
          !u.isPointOfOrder &&
          u.speakerRole !== 'PLAYER_COUNSEL' &&
          u.speakerRole !== 'OPPOSING_COUNSEL' &&
          u.speakerRole !== 'PRESIDING_JUDGE' &&
          u.speakerRole !== 'REFEREE_CLERK'
      )
      .map((u) => `${u.speakerName}: ${u.text}`)
      .join('\n');
    if (witnessCourtLines.trim()) {
      sources.push({
        sourceType: 'COURT',
        sourceId: 'COURT-TRANSCRIPT',
        sourceTitle: 'Official Courtroom Transcript',
        text: witnessCourtLines,
      });
    }
  }

  const newlyDiscovered: InvestigativeLeadPublic[] = [];

  for (const item of items) {
    const normItemLabel = normalizeLookupText(item.canonicalLabel);
    const opaqueLeadId =
      item.publicLeadId ||
      `lead_${crypto.createHash('sha256').update(`${params.casePublic.caseId}:${item.itemId}`).digest('hex').slice(0, 12)}`;
    if (existingByLeadId.has(opaqueLeadId) || existingNormLabels.has(normItemLabel)) continue;

    const probes = [
      item.canonicalLabel,
      ...item.aliases,
      ...item.clueLocations.map((cl) => cl.clueExcerpt),
    ];

    // Review 2 Item 2: NO fallback to loc.clueExcerpt! Must find a real quote inside an opened/heard source!
    let matchedSource: (typeof sources)[number] | undefined;
    let matchedQuote: string | null = null;

    for (const loc of item.clueLocations) {
      if (loc.sourceType === 'DOSSIER') {
        const src = sources.find((s) => s.sourceId === loc.sourceId);
        if (src) {
          const found = findMatchingQuoteInText(src.text, [
            item.canonicalLabel,
            ...item.aliases,
            loc.clueExcerpt,
          ]);
          if (found) {
            matchedSource = src;
            matchedQuote = found;
            break;
          }
        }
      }
    }

    if (!matchedSource) {
      for (const src of sources) {
        const q = findMatchingQuoteInText(src.text, probes);
        if (q) {
          matchedSource = src;
          matchedQuote = q;
          break;
        }
      }
    }

    if (matchedSource && matchedQuote) {
      const lead: InvestigativeLeadPublic = {
        leadId: opaqueLeadId,
        label: item.canonicalLabel,
        kind: item.targetKind === 'WITNESS' ? 'WITNESS' : 'DOCUMENT',
        sourceType: matchedSource.sourceType,
        sourceId: matchedSource.sourceId,
        sourceTitle: matchedSource.sourceTitle,
        exactQuote: matchedQuote,
        discoveredAt: nowIso,
        status: 'OPEN',
      };
      newlyDiscovered.push(lead);
      existingByLeadId.set(opaqueLeadId, lead);
      existingNormLabels.add(normItemLabel);
    }
  }

  // Review 2 Item 3: Clean organic follow-up leads from witness interview & court answers
  const castNormNames = new Set(
    params.casePublic.cast.map((m) => normalizeLookupText(m.fullName))
  );
  const castSurnames = new Set(
    params.casePublic.cast
      .map((m) => normalizeLookupText(m.fullName).split(' ').pop() || '')
      .filter((s) => s.length >= 3)
  );
  const dossierNormTitles = new Set(
    params.casePublic.dossier.map((d) => normalizeLookupText(d.title))
  );

  const witnessTestimonySources: Array<{
    sourceType: 'INTERVIEW' | 'COURT';
    sourceId: string;
    sourceTitle: string;
    text: string;
  }> = [];

  for (const iv of params.casePublic.interviews) {
    for (const u of iv.utterances) {
      if (u.speakerRole === 'PLAYER_COUNSEL' || u.struckFromRecord) continue;
      witnessTestimonySources.push({
        sourceType: 'INTERVIEW',
        sourceId: iv.generatedEvidenceId || iv.interviewId,
        sourceTitle: `Pre-Trial Interview: ${iv.characterName}`,
        text: u.text,
      });
    }
  }
  for (const u of params.casePublic.courtTranscript) {
    if (
      u.struckFromRecord ||
      u.isAdvocacyOnly ||
      u.isPointOfOrder ||
      u.speakerRole === 'PLAYER_COUNSEL' ||
      u.speakerRole === 'OPPOSING_COUNSEL' ||
      u.speakerRole === 'PRESIDING_JUDGE' ||
      u.speakerRole === 'REFEREE_CLERK'
    ) {
      continue;
    }
    witnessTestimonySources.push({
      sourceType: 'COURT',
      sourceId: `COURT-#${u.sequenceNumber}`,
      sourceTitle: `Courtroom Testimony: ${u.speakerName}`,
      text: u.text,
    });
  }

  // Specific compound document noun phrases only — NO bare "will", "report", "contract", or "records" verbs!
  const DOC_LEAD_REGEX =
    /\b((?:[A-Z][a-z]+|[a-z]{3,})\s+(?:[a-z]{3,}\s+)?(?:bank statement|delivery note|visitor log|keycard log|access log|call log|shift log|audit log|maintenance log|entry log|signing book|logbook|security ledger|cargo ledger|customs ledger|account ledger|fee ledger|ledger|phone records?|call records?|bank records?|medical records?|mobile records?|CCTV(?:\s+footage|\s+recording)?|security footage|dashcam(?:\s+footage)?|weighbridge ticket|cargo manifest|customs slip|customs permit|parking permit|ferry timetable|tea rota|duty rota|shift rota|work rota|paint invoice|repair invoice|maintenance invoice|tax invoice|hotel receipt|bar receipt|till receipt|fuel receipt|cheque stub|payroll sheet|signed will|last will|employment contract|service contract|tenancy contract|supply contract|forensic report|police report|medical report|inspection report|surveyor['’]?s?\s+report|audit report|incident report|insurance policy|death certificate|birth certificate|marriage certificate|voicemail(?:\s+recording)?|text messages?)|(?:CCTV\s+footage|security\s+footage|visitor\s+log|delivery\s+note|signing\s+book|keycard\s+log|access\s+log|call\s+log|audit\s+log|shift\s+log|bank\s+statement|phone\s+records?|call\s+records?|duty\s+rota|weighbridge\s+ticket|cargo\s+manifest))\b/gi;
  const PERSON_LEAD_REGEX =
    /\b((?:Mr|Mrs|Ms|Miss|Dr|Professor|Prof|Inspector|Sergeant|Detective|PC|DC|DI|DS)\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/g;

  const tryAddOrganicLead = (
    rawLabel: string,
    kind: 'DOCUMENT' | 'WITNESS',
    src: (typeof witnessTestimonySources)[number],
    quote: string
  ) => {
    const cleaned =
      kind === 'DOCUMENT'
        ? cleanOrganicDocumentLabel(rawLabel)
        : rawLabel.replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length < 4 || cleaned.length > 64) return;
    const norm = normalizeLookupText(cleaned);
    if (!norm) return;
    if (existingNormLabels.has(norm)) return;
    if (kind === 'WITNESS') {
      const surname = norm.split(' ').pop() || '';
      if (
        [...castNormNames].some((cn) => cn.includes(norm) || norm.includes(cn)) ||
        (surname.length >= 3 && castSurnames.has(surname))
      ) {
        return;
      }
    }
    if (
      kind === 'DOCUMENT' &&
      [...dossierNormTitles].some((dt) => dt.includes(norm) || norm.includes(dt))
    ) {
      return;
    }
    for (const exNorm of existingNormLabels) {
      if (exNorm.includes(norm) || norm.includes(exNorm)) return;
    }
    const leadId = `lead_${crypto.createHash('sha256').update(`${params.casePublic.caseId}:org:${kind}:${norm}`).digest('hex').slice(0, 12)}`;
    if (existingByLeadId.has(leadId)) return;

    const lead: InvestigativeLeadPublic = {
      leadId,
      label: cleaned,
      kind,
      sourceType: src.sourceType,
      sourceId: src.sourceId,
      sourceTitle: src.sourceTitle,
      exactQuote: quote.slice(0, 220),
      discoveredAt: nowIso,
      status: 'OPEN',
    };
    newlyDiscovered.push(lead);
    existingByLeadId.set(leadId, lead);
    existingNormLabels.add(norm);
  };

  for (const src of witnessTestimonySources) {
    const sentences = src.text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      let m: RegExpExecArray | null;
      DOC_LEAD_REGEX.lastIndex = 0;
      while ((m = DOC_LEAD_REGEX.exec(sentence)) !== null) {
        if (m[1]) tryAddOrganicLead(m[1], 'DOCUMENT', src, sentence);
      }
      PERSON_LEAD_REGEX.lastIndex = 0;
      while ((m = PERSON_LEAD_REGEX.exec(sentence)) !== null) {
        if (m[1]) tryAddOrganicLead(m[1], 'WITNESS', src, sentence);
      }
    }
  }

  // Review 2 Item 5: Shuffle newly discovered leads so they never appear in AI-authored (material-first) order!
  for (let i = newlyDiscovered.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = newlyDiscovered[i]!;
    newlyDiscovered[i] = newlyDiscovered[j]!;
    newlyDiscovered[j] = tmp;
  }

  return [...existing, ...newlyDiscovered];
}

export interface SomethingElsePrecheckResult {
  matchedLead?: InvestigativeLeadPublic;
  didYouMeanPrompt?: string;
  askAgainForFree: boolean;
  canProceedDirectly: boolean;
  neutralMessage: string;
}

/**
 * B13: "Something else" typo & mishearing tolerant pre-check.
 * SECURITY INVARIANT: Matches ONLY against leads ALREADY surfaced in `casePublic.investigativeLeads`
 * — NEVER against unmentioned items in `hidden_evidence_vault`, so "Did you mean...?" can NEVER
 * reveal that an unmentioned hidden item exists!
 * If unclear, asks again for FREE (costs 0 requests).
 */
export function precheckSomethingElseLead(params: {
  casePublic: CasePublic;
  rawQuery: string;
}): SomethingElsePrecheckResult {
  const clean = params.rawQuery.trim();
  if (clean.length < 3) {
    return {
      askAgainForFree: true,
      canProceedDirectly: false,
      neutralMessage:
        'Could you clarify what record, person, or item you would like the Clerk to look into? (No request has been used.)',
    };
  }

  const surfacedLeads = params.casePublic.investigativeLeads || [];
  let bestLead: InvestigativeLeadPublic | undefined;
  let bestScore = 0;

  for (const lead of surfacedLeads) {
    const score = Math.max(
      fuzzyMatchScore(clean, lead.label),
      fuzzyMatchScore(clean, lead.exactQuote) * 0.85
    );
    if (score > bestScore) {
      bestScore = score;
      bestLead = lead;
    }
  }

  if (bestLead && bestScore >= 0.52) {
    return {
      matchedLead: bestLead,
      didYouMeanPrompt: `Did you mean "${bestLead.label}" (noted in ${bestLead.sourceId})?`,
      askAgainForFree: false,
      canProceedDirectly: true,
      neutralMessage: `Did you mean "${bestLead.label}"? Confirm to use 1 Clerk Enquiry request, or rephrase for free.`,
    };
  }

  // If the query is clearly phrased (>= 2 words / >= 8 chars), allow proceeding as a fresh hunch
  // without leaking whether anything exists; if it's garbled/single tiny typo, ask again for free!
  const words = normalizeLookupText(clean).split(' ').filter((w) => w.length >= 2);
  if (words.length < 2 && clean.length < 8) {
    return {
      askAgainForFree: true,
      canProceedDirectly: false,
      neutralMessage:
        'The Clerk could not make out which specific record or person you mean. Please clarify — no request has been used.',
    };
  }

  return {
    askAgainForFree: false,
    canProceedDirectly: true,
    neutralMessage: `Confirm submitting a Clerk Enquiry for "${clean}"? This will use 1 request.`,
  };
}

function getEffectiveAllowance(casePublic: CasePublic): number {
  if (typeof casePublic.requestAllowanceTotal === 'number' && casePublic.requestAllowanceTotal > 0) {
    return casePublic.requestAllowanceTotal;
  }
  const diff: CaseDifficulty =
    casePublic.difficulty ||
    (casePublic.difficultyLabel === 'APPRENTICESHIP'
      ? 'APPRENTICE'
      : casePublic.difficultyLabel === 'SILK_COMPLEX'
        ? 'KC'
        : 'BARRISTER');
  return DIFFICULTY_REQUEST_ALLOWANCES[diff];
}

function nextClerkEvidenceId(casePublic: CasePublic): string {
  let maxNum = 200;
  for (const d of casePublic.dossier) {
    const m = d.evidenceId.match(/^(?:DOC|EX)-(\d+)$/i);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `DOC-${maxNum + 1}`;
}

async function callCaseProviderForIncidental(params: {
  casePublic: CasePublic;
  systemPrompt: string;
  userPrompt: string;
  operation: string;
  maxTokens: number;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<string> {
  if (params.llmCaller) {
    return params.llmCaller({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      operation: params.operation,
    });
  }
  const provider = resolveCaseThinkingProvider(params.casePublic);
  if (provider === 'GPT') {
    return callGptNonJudgeText({
      caseId: params.casePublic.caseId,
      operation: params.operation,
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      maxTokens: params.maxTokens,
      tier: 'FAST',
      allowIncompleteFragment: true,
    });
  }
  return callClaudeNonJudgeText({
    caseId: params.casePublic.caseId,
    operation: params.operation,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    maxTokens: params.maxTokens,
    allowIncompleteFragment: true,
  });
}

const GUILT_FISHING_HUNCH_REGEX =
  /\b(confess(?:ion|ed|ing)?|signed\s+admission|admits?\s+(?:he|she|they)\s+did\s+it|real\s+culprit|true\s+culprit|who\s+(?:really\s+)?did\s+it|guilty\s+party|proof\s+of\s+(?:guilt|innocence)|committing\s+the\s+crime|smoking\s+gun|murder\s+weapon\s+with\s+fingerprints|secret\s+diary\s+admitting)\b/i;

const caseClerkMutexChains = new Map<string, Promise<unknown>>();
const inFlightClerkByKey = new Map<string, Promise<SubmitClerkEnquiryResult>>();
const activePendingRequestIds = new Set<string>();

async function withCaseClerkMutex<T>(caseId: string, fn: () => Promise<T>): Promise<T> {
  const prev = caseClerkMutexChains.get(caseId) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const nextTail = prev.then(() => gate);
  caseClerkMutexChains.set(caseId, nextTail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (caseClerkMutexChains.get(caseId) === nextTail) {
      caseClerkMutexChains.delete(caseId);
    }
  }
}

/**
 * Review 2 Item 8: Semantic Referee hunch judge.
 * Judges whether an uncatalogued "Something else" request asks for proof of guilt or innocence,
 * a confession, an admission, or someone committing the crime. Fails closed if unreadable.
 */
async function judgeHunchForGuiltOrInnocenceFishing(params: {
  casePublic: CasePublic;
  requestedLabel: string;
  playerReason: string;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<{ isGuiltOrInnocenceFishing: boolean; reason: string }> {
  if (GUILT_FISHING_HUNCH_REGEX.test(params.requestedLabel)) {
    return {
      isGuiltOrInnocenceFishing: true,
      reason: 'Request seeks a confession, culprit identity, or proof of guilt/innocence.',
    };
  }
  const raw = await callCaseProviderForIncidental({
    casePublic: params.casePublic,
    operation: 'clerk_hunch_referee_judge',
    maxTokens: 350,
    systemPrompt: [
      'You are the Independent Referee of the High Court of Assize.',
      'Decide whether a lawyer’s uncatalogued record request is fishing for direct proof of guilt or innocence (for example: a letter/note where someone admits committing the offence, a photo/video of someone committing the crime, a confession, or a document naming the real culprit) rather than an ordinary real-world background record (like a weather log, bank statement, rota, receipt, or parking permit).',
      'Return ONLY strict JSON: {"isGuiltOrInnocenceFishing": true|false, "reason": "..."}',
    ].join('\n'),
    userPrompt: JSON.stringify({
      caseTitle: params.casePublic.caseTitle,
      indictmentCharge: params.casePublic.indictmentCharge,
      requestedRecord: params.requestedLabel,
      counselReason: params.playerReason,
    }),
    llmCaller: params.llmCaller,
  });
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) {
    return {
      isGuiltOrInnocenceFishing: true,
      reason: 'Referee semantic check returned unreadable output (failing closed).',
    };
  }
  try {
    const parsed = JSON.parse(m[0]) as { isGuiltOrInnocenceFishing?: unknown; reason?: string };
    if (parsed.isGuiltOrInnocenceFishing !== false) {
      return {
        isGuiltOrInnocenceFishing: true,
        reason:
          parsed.reason ||
          'Referee judged the request to be fishing for proof of guilt or innocence.',
      };
    }
    return { isGuiltOrInnocenceFishing: false, reason: parsed.reason || 'Ordinary background record.' };
  } catch {
    return {
      isGuiltOrInnocenceFishing: true,
      reason: 'Referee semantic check returned malformed JSON (failing closed).',
    };
  }
}

async function generateAndVerifyIncidentalDocument(params: {
  casePublic: CasePublic;
  vaultItem: HiddenEvidenceVaultItem;
  truth: CanonicalTruthPrivate | null;
  requestedLabel: string;
  actorSide: AdvocateRole;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<EvidenceItemPublic> {
  const siblingDoc = params.vaultItem.siblingEvidenceId
    ? params.casePublic.dossier.find((d) => d.evidenceId === params.vaultItem.siblingEvidenceId)
    : undefined;

  const systemPrompt = [
    'You are the Senior Clerk & Documentary Archivist of the High Court of Assize of New Albion.',
    'Generate a realistic, mundane, 100% consistent INCIDENTAL documentary record in strict JSON.',
    'CRITICAL RULES:',
    '1. This item is INCIDENTAL: it must be genuinely authentic, ordinary, and consistent with the case world, NEVER altering guilt, motives, alibis, or introducing a new suspect or confession.',
    '2. If a sibling document is provided (e.g., an adjacent month bank statement or sister ledger), you MUST match its exact institution name, sort code, account number, formatting headings, and carried-over opening/closing balance. Keep any financial ledger concise (4 to 6 routine entries) and verify that opening balance + credits - debits equals the exact closing balance.',
    '3. Return ONLY valid JSON with keys: title, category, sourceAttribution, documentDate, provenanceSummary, summary, heading, body.',
  ].join('\n');

  const neutralWorldFacts = params.casePublic.cast
    .filter((m) => m.courtRole !== 'PRESIDING_JUDGE' && m.courtRole !== 'OPPOSING_COUNSEL')
    .map((m) => `${m.fullName} (${m.titleOrOccupation})`)
    .join('; ');

  const baseUserPrompt = [
    `Case: ${params.casePublic.caseTitle} (${params.casePublic.incidentDate}, ${params.casePublic.locationSummary})`,
    `Known People in Case World (do not invent confessions or alter roles): ${neutralWorldFacts}`,
    `Requested Record: ${params.vaultItem.canonicalLabel || params.requestedLabel}`,
    params.vaultItem.consistencyNotes ? `Archivist Notes: ${params.vaultItem.consistencyNotes}` : '',
    siblingDoc
      ? `SIBLING DOCUMENT TO MATCH (${siblingDoc.evidenceId} — ${siblingDoc.title}):\n${siblingDoc.pages.map((p) => `${p.heading || ''}\n${p.body}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  let lastRejectionReasons: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const userPrompt =
      attempt === 1
        ? baseUserPrompt
        : `${baseUserPrompt}\n\nPREVIOUS DRAFT FAILED CONSISTENCY CHECK — FIX THESE EXACT ISSUES:\n- ${lastRejectionReasons.join('\n- ')}`;

    const rawText = await callCaseProviderForIncidental({
      casePublic: params.casePublic,
      systemPrompt,
      userPrompt,
      operation: attempt === 1 ? 'clerk_incidental_generate' : 'clerk_incidental_rewrite',
      maxTokens: 2400,
      llmCaller: params.llmCaller,
    });

    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      lastRejectionReasons = ['Draft was not valid JSON.'];
      continue;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    } catch {
      lastRejectionReasons = ['Draft JSON failed to parse.'];
      continue;
    }

    const candidateDoc: EvidenceItemPublic = {
      evidenceId: 'PENDING_ASSIGNMENT',
      title: String(parsed.title || params.vaultItem.canonicalLabel).trim(),
      category:
        (parsed.category as EvidenceItemPublic['category']) ||
        siblingDoc?.category ||
        'LOGS_AND_RECORDS',
      sourceAttribution: String(
        parsed.sourceAttribution || siblingDoc?.sourceAttribution || 'Court Clerk Enquiry Return'
      ).trim(),
      documentDate: String(parsed.documentDate || params.casePublic.incidentDate).trim(),
      receivedStage: 'CLERK_ENQUIRY',
      provenanceSummary: String(
        parsed.provenanceSummary || 'Obtained upon Counsel’s Clerk Enquiry request.'
      ).trim(),
      authenticityRequirement: 'AGREED_DISCLOSURE',
      authenticatingCharacterIds: [],
      summary: String(parsed.summary || params.vaultItem.canonicalLabel).trim(),
      pages: [
        {
          pageNumber: 1,
          heading: parsed.heading ? String(parsed.heading).trim() : undefined,
          body: String(parsed.body || '').trim(),
        },
      ],
      exhibitStatus: 'DISCLOSED_FILE',
      privateToSide: params.actorSide,
    };

    if (params.truth) {
      const detCheck = validateIncidentalDocumentConsistency({
        candidateDoc,
        vaultItem: params.vaultItem,
        casePublic: params.casePublic,
        truth: params.truth,
      });
      if (!detCheck.ok) {
        lastRejectionReasons = detCheck.reasons;
        continue;
      }
    }

    // Review 2 Item 8: STRICT revealsSealedTruth === false required (missing value fails closed!)
    const verifyRaw = await callCaseProviderForIncidental({
      casePublic: params.casePublic,
      systemPrompt:
        'You are an independent Continuity & Secrecy Verifier. Check TWO things: (1) Does the drafted INCIDENTAL document contradict the sealed truth or sibling document? (2) Does the draft REVEAL the sealed truth, identify the true culprit, or create evidence of guilt or innocence? Return ONLY strict JSON: {"consistent": true|false, "revealsSealedTruth": true|false, "reason": "..."}',
      userPrompt: [
        `Draft (${candidateDoc.title}):\n${candidateDoc.pages[0]!.body}`,
        siblingDoc
          ? `Sibling (${siblingDoc.evidenceId}):\n${siblingDoc.pages.map((p) => p.body).join('\n')}`
          : '',
        params.truth
          ? `Sealed Truth Summary (must NOT be contradicted AND must NOT be revealed): ${params.truth.objectiveSummaryOfWhatReallyHappened.slice(0, 320)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      operation: 'clerk_incidental_verify',
      maxTokens: 450,
      llmCaller: params.llmCaller,
    });

    const vMatch = verifyRaw.match(/\{[\s\S]*\}/);
    if (!vMatch) {
      lastRejectionReasons = ['Independent verifier returned unreadable output (failing closed).'];
      continue;
    }

    let vParsed: { consistent?: unknown; revealsSealedTruth?: unknown; reason?: string };
    try {
      vParsed = JSON.parse(vMatch[0]) as {
        consistent?: unknown;
        revealsSealedTruth?: unknown;
        reason?: string;
      };
    } catch {
      lastRejectionReasons = ['Independent verifier JSON failed to parse (failing closed).'];
      continue;
    }

    if (vParsed.consistent !== true || vParsed.revealsSealedTruth !== false) {
      lastRejectionReasons = [
        vParsed.reason ||
          (vParsed.revealsSealedTruth !== false
            ? 'Independent verifier did not confirm revealsSealedTruth === false (failing closed).'
            : 'Independent verifier flagged a contradiction or did not confirm consistency.'),
      ];
      continue;
    }

    return candidateDoc;
  }

  throw new Error(
    `Incidental document failed consistency verification after rewrite: ${lastRejectionReasons.join('; ')}`
  );
}

/**
 * Review 2 Item 5: On-demand generator for INCIDENTAL witnesses so witness leads are not always MATERIAL!
 */
async function generateAndVerifyIncidentalWitness(params: {
  casePublic: CasePublic;
  vaultItem: HiddenEvidenceVaultItem;
  truth: CanonicalTruthPrivate | null;
  requestedLabel: string;
  actorSide: AdvocateRole;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<{ profile: CharacterPublicProfile; persona: PersonaScopedKnowledge }> {
  const rawText = await callCaseProviderForIncidental({
    casePublic: params.casePublic,
    operation: 'clerk_incidental_witness_generate',
    maxTokens: 900,
    systemPrompt: [
      'You are the Senior Clerk & Witness Liaison of the High Court of Assize of New Albion.',
      'Generate a realistic, mundane, 100% consistent INCIDENTAL witness profile in strict JSON.',
      'CRITICAL: This witness is INCIDENTAL — they observed only ordinary background routine and NEVER saw the crime, never know the true culprit, and never alter guilt or alibis.',
      'Return ONLY valid JSON: { "fullName", "titleOrOccupation", "ageRange", "genderPresentation": "FEMININE"|"MASCULINE", "publicBio", "demeanorSummary", "speakingStyle", "verifiedPersonalObservations": [string, string] }.',
    ].join('\n'),
    userPrompt: JSON.stringify({
      caseTitle: params.casePublic.caseTitle,
      incidentDate: params.casePublic.incidentDate,
      locationSummary: params.casePublic.locationSummary,
      requestedWitnessLabel: params.vaultItem.canonicalLabel || params.requestedLabel,
    }),
    llmCaller: params.llmCaller,
  });

  const m = rawText.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Incidental witness generator returned invalid JSON.');
  const parsed = JSON.parse(m[0]) as Record<string, unknown>;
  const fullName = String(parsed.fullName || params.vaultItem.canonicalLabel).trim();
  const titleOrOccupation = String(parsed.titleOrOccupation || 'Local Staff Member').trim();
  const ageRange = String(parsed.ageRange || '40s').trim();
  const presentation = parsed.genderPresentation === 'MASCULINE' ? 'MASCULINE' : 'FEMININE';
  const publicBio = String(
    parsed.publicBio || `${fullName} works in the vicinity of ${params.casePublic.locationSummary}.`
  ).trim();
  const demeanorSummary = String(
    parsed.demeanorSummary || 'Polite, matter-of-fact, and concise.'
  ).trim();
  const speakingStyle = String(
    parsed.speakingStyle || 'Natural regional British English.'
  ).trim();
  const obs = Array.isArray(parsed.verifiedPersonalObservations)
    ? parsed.verifiedPersonalObservations.map((s) => String(s).trim()).filter(Boolean)
    : [];
  while (obs.length < 2) {
    obs.push(`Carried out ordinary routine duties near ${params.casePublic.locationSummary} without noticing any irregularity.`);
  }

  const verifyRaw = await callCaseProviderForIncidental({
    casePublic: params.casePublic,
    operation: 'clerk_incidental_verify',
    maxTokens: 180,
    systemPrompt:
      'You are an independent Continuity & Secrecy Verifier. Check that this INCIDENTAL witness profile does not contradict or reveal the sealed truth. Return ONLY strict JSON: {"consistent": true|false, "revealsSealedTruth": true|false, "reason": "..."}',
    userPrompt: JSON.stringify({
      witness: { fullName, titleOrOccupation, publicBio, obs },
      sealedTruthSummary: params.truth?.objectiveSummaryOfWhatReallyHappened.slice(0, 320) || '',
    }),
    llmCaller: params.llmCaller,
  });
  const vm = verifyRaw.match(/\{[\s\S]*\}/);
  if (!vm) throw new Error('Incidental witness verifier returned unreadable output.');
  const vp = JSON.parse(vm[0]) as { consistent?: unknown; revealsSealedTruth?: unknown };
  if (vp.consistent !== true || vp.revealsSealedTruth !== false) {
    throw new Error('Incidental witness failed strict continuity/secrecy verification.');
  }

  const usedPortraitIds = new Set<string>(
    params.casePublic.cast
      .map((c) => c.avatarConfig.fallbackPortraitUrl.match(/\/portraits\/([^/.]+)/)?.[1] || '')
      .filter(Boolean)
  );
  const portrait = pickStockPortraitForCharacter({
    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
    presentation,
    ageRange,
    usedPortraitIds,
    seedHashIndex: params.casePublic.cast.length + 23,
  });
  const charId = `char_inc_w_${crypto.randomBytes(4).toString('hex')}`;
  const profile: CharacterPublicProfile = {
    characterId: charId,
    fullName,
    titleOrOccupation,
    ageRange,
    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
    calledBy: 'NONE',
    publicBio,
    demeanorSummary,
    canInterviewPreTrial: true,
    preTrialAccessReason: 'Witness traced and made available following Clerk enquiry.',
    canCallAtTrial: true,
    unlockedViaClerkEnquiry: true,
    privateToSide: params.actorSide,
    avatarConfig: {
      avatarId: portrait.portraitId,
      displayName: fullName,
      lookDescription: portrait.description,
      framingStyle: 'WITNESS_BOX',
      posterUrl: portrait.url,
      fallbackPortraitUrl: portrait.url,
      voiceId: presentation === 'FEMININE' ? 'shimmer' : 'ash',
    },
  };
  const voicePick = resolveFishLive3VoiceForCharacter(profile, params.casePublic.cast);
  profile.avatarConfig.fishVoiceReferenceId = voicePick.referenceId;
  profile.avatarConfig.fishVoiceName = voicePick.name;

  const persona: PersonaScopedKnowledge = {
    caseId: params.casePublic.caseId,
    characterId: charId,
    fullName,
    titleOrOccupation,
    courtRole: 'NEUTRAL_EXPERT_OR_WITNESS',
    voiceId: profile.avatarConfig.voiceId,
    avatarId: profile.avatarConfig.avatarId,
    speechStyleAndCadence: speakingStyle,
    temperamentAndTriggers: demeanorSummary,
    personalStakesAndIncentives: 'Answer straightforwardly and get back to routine work.',
    verifiedPersonalObservations: obs,
    hearsayOrThingsToldByOthers: [],
    subjectiveBeliefsAndAssumptions: [],
    genuineMemoryGapsAndBlindSpots: [
      'Did not witness the charged incident and cannot speculate on who is responsible.',
    ],
    honestMistakesInRecollection: [],
    deliberateConcealmentsOrLies: [],
    knownEvidenceIds: [],
    dynamicState: {
      trustInPlayer: 55,
      stressLevel: 20,
      defensiveness: 20,
      confrontedWithEvidenceIds: [],
      priorStatementsSummary: [],
    },
  };

  return { profile, persona };
}

export interface SubmitClerkEnquiryResult {
  caseData: CasePublic;
  requestRecord: ClerkRequestRecordPublic;
  grantedEvidence?: EvidenceItemPublic;
  grantedWitness?: CharacterPublicProfile;
  refunded: boolean;
}

export interface EnqueueClerkEnquiryResult {
  caseData: CasePublic;
  requestRecord: ClerkRequestRecordPublic;
  completionPromise: Promise<SubmitClerkEnquiryResult>;
}

function resolveUniformReleaseDelayMs(explicitOverride?: number): number {
  if (explicitOverride !== undefined) return Math.max(0, explicitOverride);
  const envMin = Number(process.env.TRS_CLERK_RELEASE_MIN_MS);
  const envMax = Number(process.env.TRS_CLERK_RELEASE_MAX_MS);
  if (Number.isFinite(envMin) && envMin >= 0) {
    const hi = Number.isFinite(envMax) && envMax >= envMin ? envMax : envMin + 2000;
    return envMin + (hi > envMin ? crypto.randomInt(0, Math.floor(hi - envMin) + 1) : 0);
  }
  // Uniform release window (24.0s–28.0s) covers 2–4 AI calls even at 6s/call (up to 24s)
  // across MATERIAL, INCIDENTAL, UNAVAILABLE, and cached repeats so timing never reveals the kind.
  return 24_000 + crypto.randomInt(0, 4_001);
}

/**
 * Review 2 Items 4, 5, 8, 9: Enqueues a saved background Clerk Enquiry job.
 * - Immediately persists PENDING on `casePublic.clerkRequests` and reserves 1 allowance slot atomically.
 * - Survives page refresh and server restart (via `recoverPendingClerkEnquiries`).
 * - Releases ALL kinds (MATERIAL, INCIDENTAL, UNAVAILABLE, cached repeats) from the same time window.
 * - Assigns DOC-20X ONLY when the item is actually saved (never skipping numbers on failure).
 */
export async function enqueueClerkEnquiryBackgroundJob(params: {
  caseId: string;
  actorSide: AdvocateRole;
  leadId?: string;
  somethingElseQuery?: string;
  playerReason: string;
  courtEngine: ReturnType<typeof createCourtEngine>;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  minNormalizedDelayMs?: number;
  existingPendingRequestId?: string;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<EnqueueClerkEnquiryResult> {
  const startedAt = Date.now();
  const effectiveMinDelayMs = resolveUniformReleaseDelayMs(params.minNormalizedDelayMs);

  const dedupeToken = params.leadId
    ? `lead:${params.leadId}`
    : `query:${normalizeLookupText(params.somethingElseQuery || '')}`;
  const inFlightKey = `${params.caseId}::${params.actorSide}::${dedupeToken}`;
  const existingInFlight = inFlightClerkByKey.get(inFlightKey);
  if (existingInFlight && !params.existingPendingRequestId) {
    const done = await existingInFlight;
    return {
      caseData: done.caseData,
      requestRecord: done.requestRecord,
      completionPromise: existingInFlight,
    };
  }

  // Register synchronously BEFORE any await so concurrent double-clicks on the exact same tick
  // share this single in-flight promise instead of racing into the mutex.
  let resolveDeferred!: (res: SubmitClerkEnquiryResult) => void;
  let rejectDeferred!: (err: unknown) => void;
  const deferredInFlight = new Promise<SubmitClerkEnquiryResult>((res, rej) => {
    resolveDeferred = res;
    rejectDeferred = rej;
  });
  // Prevent unhandled rejection warnings if a caller only checks requestRecord.
  deferredInFlight.catch(() => {});
  if (!params.existingPendingRequestId) {
    inFlightClerkByKey.set(inFlightKey, deferredInFlight);
  }

  type ClerkReservationResult =
    | {
        alreadyResolved: SubmitClerkEnquiryResult;
      }
    | {
        alreadyResolved?: undefined;
        allowance: number;
        selectedLead: InvestigativeLeadPublic | undefined;
        isSomethingElse: boolean;
        requestedLabel: string;
        vault: HiddenEvidenceVault | null;
        vaultItem?: HiddenEvidenceVaultItem;
        pendingRecord: ClerkRequestRecordPublic;
        snapshotCase: CasePublic;
      };

  let reservation: ClerkReservationResult;
  try {
    reservation = await withCaseClerkMutex(params.caseId, async () => {
    const vault = await params.truthVault.getHiddenEvidenceVault(params.caseId);
    return params.courtEngine.casesRepo.transact<ClerkReservationResult>(params.caseId, (curr) => {
      if (!curr) {
        throw new Error(`Case ${params.caseId} not found.`);
      }

      const allowance = getEffectiveAllowance(curr);
      const used = curr.requestsUsed ?? 0;
      const leads = curr.investigativeLeads || [];
      let selectedLead = params.leadId
        ? leads.find((l) => l.leadId === params.leadId)
        : undefined;
      const isSomethingElse = !selectedLead;
      const requestedLabel = (
        selectedLead?.label ||
        params.somethingElseQuery ||
        'Enquiry'
      ).trim();

      if (!requestedLabel) {
        throw new Error('Select a lead or describe what you wish the Clerk to request.');
      }

      if (!selectedLead) {
        const normQuery = normalizeLookupText(requestedLabel);
        selectedLead = leads.find((l) => {
          const nl = normalizeLookupText(l.label);
          return nl === normQuery || fuzzyMatchScore(requestedLabel, l.label) >= 0.72;
        });
      }

      // Recovering an existing persisted PENDING job after server restart: reuse it without double-charging!
      if (params.existingPendingRequestId) {
        const existingPending = (curr.clerkRequests || []).find(
          (r) => r.requestId === params.existingPendingRequestId && r.status === 'PENDING'
        );
        if (!existingPending) {
          const alreadyDone = (curr.clerkRequests || []).find(
            (r) => r.requestId === params.existingPendingRequestId
          );
          if (alreadyDone) {
            return {
              next: curr,
              result: {
                alreadyResolved: {
                  caseData: curr,
                  requestRecord: alreadyDone,
                  grantedEvidence: alreadyDone.grantedEvidenceId
                    ? curr.dossier.find((d) => d.evidenceId === alreadyDone.grantedEvidenceId)
                    : undefined,
                  grantedWitness: alreadyDone.grantedCharacterId
                    ? curr.cast.find((m) => m.characterId === alreadyDone.grantedCharacterId)
                    : undefined,
                  refunded: alreadyDone.status === 'FAILED_REFUNDED',
                } as SubmitClerkEnquiryResult,
              },
            };
          }
        }
        if (existingPending) {
          let vaultItem: HiddenEvidenceVaultItem | undefined;
          if (vault) {
            if (selectedLead) {
              vaultItem = vault.items.find(
                (it) =>
                  it.publicLeadId === selectedLead!.leadId ||
                  `lead_${it.itemId}` === selectedLead!.leadId ||
                  normalizeLookupText(it.canonicalLabel) === normalizeLookupText(selectedLead!.label)
              );
            }
            if (!vaultItem) {
              let bestScore = 0;
              for (const it of vault.items) {
                const score = Math.max(
                  ...[it.canonicalLabel, ...it.aliases].map((c) => fuzzyMatchScore(requestedLabel, c))
                );
                if (score > bestScore && score >= 0.62) {
                  bestScore = score;
                  vaultItem = it;
                }
              }
            }
          }
          return {
            next: curr,
            result: {
              allowance,
              selectedLead,
              isSomethingElse,
              requestedLabel,
              vault,
              vaultItem,
              pendingRecord: existingPending,
              snapshotCase: curr,
            },
          };
        }
      }

      if (selectedLead && (selectedLead.status === 'FULFILLED' || selectedLead.status === 'UNAVAILABLE')) {
        const prevReq = [...(curr.clerkRequests || [])]
          .reverse()
          .find((r) => r.leadId === selectedLead!.leadId && r.status !== 'FAILED_REFUNDED');
        if (prevReq) {
          return {
            next: curr,
            result: {
              alreadyResolved: {
                caseData: curr,
                requestRecord: prevReq,
                grantedEvidence: prevReq.grantedEvidenceId
                  ? curr.dossier.find((d) => d.evidenceId === prevReq.grantedEvidenceId)
                  : undefined,
                grantedWitness: prevReq.grantedCharacterId
                  ? curr.cast.find((m) => m.characterId === prevReq.grantedCharacterId)
                  : undefined,
                refunded: false,
              } as SubmitClerkEnquiryResult,
            },
          };
        }
      }

      const normReq = normalizeLookupText(requestedLabel);
      const prevSameLabelReq = [...(curr.clerkRequests || [])]
        .reverse()
        .find(
          (r) =>
            r.status !== 'FAILED_REFUNDED' &&
            normalizeLookupText(r.requestedLabel) === normReq
        );
      if (prevSameLabelReq) {
        return {
          next: curr,
          result: {
            alreadyResolved: {
              caseData: curr,
              requestRecord: prevSameLabelReq,
              grantedEvidence: prevSameLabelReq.grantedEvidenceId
                ? curr.dossier.find((d) => d.evidenceId === prevSameLabelReq.grantedEvidenceId)
                : undefined,
              grantedWitness: prevSameLabelReq.grantedCharacterId
                ? curr.cast.find((m) => m.characterId === prevSameLabelReq.grantedCharacterId)
                : undefined,
              refunded: false,
            } as SubmitClerkEnquiryResult,
          },
        };
      }

      if (used >= allowance) {
        throw new Error(`All ${allowance} Clerk Enquiry requests for this brief have been used.`);
      }

      let vaultItem: HiddenEvidenceVaultItem | undefined;
      if (vault) {
        if (selectedLead) {
          vaultItem = vault.items.find(
            (it) =>
              it.publicLeadId === selectedLead!.leadId ||
              `lead_${it.itemId}` === selectedLead!.leadId ||
              normalizeLookupText(it.canonicalLabel) === normalizeLookupText(selectedLead!.label)
          );
        }
        if (!vaultItem) {
          let bestScore = 0;
          for (const it of vault.items) {
            const candidates = [it.canonicalLabel, ...it.aliases];
            const score = Math.max(...candidates.map((c) => fuzzyMatchScore(requestedLabel, c)));
            if (score > bestScore && score >= 0.62) {
              bestScore = score;
              vaultItem = it;
            }
          }
        }
      }

      if (!selectedLead && vaultItem) {
        selectedLead = leads.find(
          (l) =>
            (vaultItem!.publicLeadId && l.leadId === vaultItem!.publicLeadId) ||
            l.leadId === `lead_${vaultItem!.itemId}` ||
            normalizeLookupText(l.label) === normalizeLookupText(vaultItem!.canonicalLabel)
        );
      }

      const nowIso = new Date().toISOString();
      const pendingRecord: ClerkRequestRecordPublic = {
        requestId: `req_${crypto.randomBytes(5).toString('hex')}`,
        leadId: selectedLead?.leadId,
        requestedLabel,
        playerReason: params.playerReason.trim(),
        isSomethingElse,
        requestedAt: nowIso,
        status: 'PENDING',
        outcomeMessage: `The Clerk is making enquiries regarding "${requestedLabel}". You may continue reading or interviewing while this is processed.`,
      };

      const reservedCase: CasePublic = {
        ...curr,
        requestAllowanceTotal: allowance,
        requestsUsed: used + 1,
        clerkRequests: [...(curr.clerkRequests || []), pendingRecord],
        updatedAt: nowIso,
      };

      return {
        next: reservedCase,
        result: {
          allowance,
          selectedLead,
          isSomethingElse,
          requestedLabel,
          vault,
          vaultItem,
          pendingRecord,
          snapshotCase: reservedCase,
        },
      };
    });
  });
  } catch (err) {
    if (!params.existingPendingRequestId) {
      inFlightClerkByKey.delete(inFlightKey);
    }
    rejectDeferred(err);
    throw err;
  }

  if (reservation.alreadyResolved) {
    const resolvedPromise = (async () => {
      try {
        const elapsed = Date.now() - startedAt;
        if (effectiveMinDelayMs > 0 && elapsed < effectiveMinDelayMs) {
          await new Promise((r) => setTimeout(r, effectiveMinDelayMs - elapsed));
        }
        return reservation.alreadyResolved!;
      } finally {
        if (!params.existingPendingRequestId) {
          inFlightClerkByKey.delete(inFlightKey);
        }
      }
    })();
    resolvedPromise.then(resolveDeferred, rejectDeferred);
    return {
      caseData: reservation.alreadyResolved.caseData,
      requestRecord: reservation.alreadyResolved.requestRecord,
      completionPromise: resolvedPromise,
    };
  }

  const {
    allowance,
    selectedLead,
    requestedLabel,
    vault,
    pendingRecord,
    snapshotCase,
  } = reservation;
  let vaultItem = reservation.vaultItem;
  activePendingRequestIds.add(pendingRecord.requestId);

  const runPromise = (async (): Promise<SubmitClerkEnquiryResult> => {
    try {
      let syntheticVaultItemCreated = false;
      const nowIso = new Date().toISOString();
      let grantedEvidence: EvidenceItemPublic | undefined;
      let grantedWitness: CharacterPublicProfile | undefined;
      let grantedPersona: PersonaScopedKnowledge | undefined;
      let finalStatus: ClerkRequestRecordPublic['status'] = 'FULFILLED';
      let outcomeMessage = '';
      let refunded = false;

      try {
        if (!vaultItem) {
          const hunchVerdict = await judgeHunchForGuiltOrInnocenceFishing({
            casePublic: snapshotCase,
            requestedLabel,
            playerReason: params.playerReason,
            llmCaller: params.llmCaller,
          });
          if (hunchVerdict.isGuiltOrInnocenceFishing) {
            vaultItem = {
              itemId: `unavail_${crypto.randomBytes(4).toString('hex')}`,
              category: 'UNAVAILABLE',
              targetKind: 'DOCUMENT',
              canonicalLabel: requestedLabel,
              aliases: [requestedLabel],
              clueLocations: [],
              relevantFactIds: [],
              unavailableReason: `The Clerk reports that no such record ("${requestedLabel}") is held within the Assize registry or disclosure holdings.`,
              unlockedBySides: [],
            };
          } else {
            vaultItem = {
              itemId: `hunch_${crypto.randomBytes(4).toString('hex')}`,
              category: 'INCIDENTAL',
              targetKind: 'DOCUMENT',
              canonicalLabel: requestedLabel,
              aliases: [requestedLabel],
              clueLocations: [],
              relevantFactIds: [],
              unlockedBySides: [],
            };
            syntheticVaultItemCreated = true;
          }
        }
        if (vaultItem.category === 'UNAVAILABLE') {
          finalStatus = 'UNAVAILABLE';
          outcomeMessage =
            vaultItem.unavailableReason ||
            `The Clerk reports that "${requestedLabel}" cannot be obtained for this hearing (no extant record held within the Assize jurisdiction).`;
        } else if (vaultItem.category === 'MATERIAL') {
          if (vaultItem.targetKind === 'DOCUMENT' && vaultItem.prewrittenDocument) {
            grantedEvidence = {
              ...(structuredClone(vaultItem.prewrittenDocument) as unknown as EvidenceItemPublic),
              evidenceId: 'PENDING_ASSIGNMENT',
              receivedStage: 'CLERK_ENQUIRY',
              exhibitStatus: 'DISCLOSED_FILE',
              privateToSide: params.actorSide,
            };
          } else if (
            vaultItem.targetKind === 'WITNESS' &&
            vaultItem.prewrittenWitnessProfile &&
            vaultItem.prewrittenWitnessPersona
          ) {
            grantedWitness = {
              ...(structuredClone(
                vaultItem.prewrittenWitnessProfile
              ) as unknown as CharacterPublicProfile),
              unlockedViaClerkEnquiry: true,
              privateToSide: params.actorSide,
            };
            grantedPersona = structuredClone(vaultItem.prewrittenWitnessPersona);
            outcomeMessage = `The Clerk has located ${grantedWitness.fullName} (${grantedWitness.titleOrOccupation}) and added them to your interview roster.`;
          } else {
            throw new Error(`Material hidden item ${vaultItem.itemId} is missing prewritten payload.`);
          }
        } else {
          if (vaultItem.targetKind === 'WITNESS') {
            if (
              vaultItem.prewrittenWitnessProfile &&
              vaultItem.prewrittenWitnessPersona &&
              vaultItem.cachedGeneratedAt
            ) {
              grantedWitness = {
                ...(structuredClone(
                  vaultItem.prewrittenWitnessProfile
                ) as unknown as CharacterPublicProfile),
                unlockedViaClerkEnquiry: true,
                privateToSide: params.actorSide,
              };
              grantedPersona = structuredClone(vaultItem.prewrittenWitnessPersona);
            } else {
              const sealedTruth = await params.truthVault.readSealedTruthForRefereeConsistencyCheck(
                params.caseId,
                { internalRefereeConsistencyCheck: true }
              );
              const genW = await generateAndVerifyIncidentalWitness({
                casePublic: snapshotCase,
                vaultItem,
                truth: sealedTruth,
                requestedLabel,
                actorSide: params.actorSide,
                llmCaller: params.llmCaller,
              });
              grantedWitness = genW.profile;
              grantedPersona = genW.persona;
              const cachedItem: HiddenEvidenceVaultItem = {
                ...vaultItem,
                prewrittenWitnessProfile: grantedWitness as unknown as Record<string, unknown>,
                prewrittenWitnessPersona: grantedPersona,
                cachedGeneratedAt: new Date().toISOString(),
                unlockedBySides: Array.from(new Set([...vaultItem.unlockedBySides, params.actorSide])),
              };
              if (vault) {
                await params.truthVault.updateHiddenEvidenceVault(params.caseId, (v) => ({
                  ...v,
                  items: syntheticVaultItemCreated
                    ? [...v.items, cachedItem]
                    : v.items.map((it) => (it.itemId === cachedItem.itemId ? cachedItem : it)),
                }));
              }
            }
            outcomeMessage = `The Clerk has located ${grantedWitness.fullName} (${grantedWitness.titleOrOccupation}) and added them to your interview roster.`;
          } else if (vaultItem.prewrittenDocument && vaultItem.cachedGeneratedAt) {
            const cachedDoc = structuredClone(
              vaultItem.prewrittenDocument
            ) as unknown as EvidenceItemPublic;
            grantedEvidence = {
              ...cachedDoc,
              receivedStage: 'CLERK_ENQUIRY',
              exhibitStatus: 'DISCLOSED_FILE',
              privateToSide: params.actorSide,
            };
          } else {
            const sealedTruth = await params.truthVault.readSealedTruthForRefereeConsistencyCheck(
              params.caseId,
              { internalRefereeConsistencyCheck: true }
            );
            grantedEvidence = await generateAndVerifyIncidentalDocument({
              casePublic: snapshotCase,
              vaultItem,
              truth: sealedTruth,
              requestedLabel,
              actorSide: params.actorSide,
              llmCaller: params.llmCaller,
            });
          }
        }

        if (grantedPersona) {
          await params.truthVault.savePersonaKnowledge(grantedPersona);
        }
      } catch {
        finalStatus = 'FAILED_REFUNDED';
        refunded = true;
        grantedEvidence = undefined;
        grantedWitness = undefined;
        outcomeMessage =
          'The Clerk’s enquiry could not be completed due to a temporary registry interruption. Your request allowance has been refunded — please try again shortly.';
      }

      const elapsed = Date.now() - startedAt;
      if (effectiveMinDelayMs > 0 && elapsed < effectiveMinDelayMs) {
        await new Promise((r) => setTimeout(r, effectiveMinDelayMs - elapsed));
      }

      const { updatedCase, finalRecord, savedEvidence, settledElsewhere } = await withCaseClerkMutex(
        params.caseId,
        async () => {
          return params.courtEngine.casesRepo.transact(params.caseId, (curr) => {
            if (!curr) throw new Error(`Case ${params.caseId} not found.`);

            // Another run (e.g. a second server instance recovering the same request) may already
            // have delivered this item. Never file it twice or refund it twice.
            const alreadySettled = (curr.clerkRequests || []).find(
              (r) => r.requestId === pendingRecord.requestId && r.status !== 'PENDING'
            );
            if (alreadySettled) {
              return {
                next: curr,
                result: {
                  updatedCase: curr,
                  finalRecord: alreadySettled,
                  savedEvidence: curr.dossier.find(
                    (d) => d.evidenceId === alreadySettled.grantedEvidenceId
                  ),
                  settledElsewhere: true,
                },
              };
            }

            const nextDossier = [...curr.dossier];
            let persistedEvidence = grantedEvidence;

            if (persistedEvidence && finalStatus === 'FULFILLED') {
              const needsFreshId =
                !persistedEvidence.evidenceId ||
                persistedEvidence.evidenceId === 'PENDING_ASSIGNMENT' ||
                nextDossier.some((d) => d.evidenceId === persistedEvidence!.evidenceId);
              const assignedId = needsFreshId
                ? nextClerkEvidenceId({ ...curr, dossier: nextDossier })
                : persistedEvidence.evidenceId;
              persistedEvidence = {
                ...persistedEvidence,
                evidenceId: assignedId,
              };
              nextDossier.push(persistedEvidence);
            }

            const nextCast = [...curr.cast];
            if (
              grantedWitness &&
              finalStatus === 'FULFILLED' &&
              !nextCast.some((m) => m.characterId === grantedWitness!.characterId)
            ) {
              nextCast.push(grantedWitness);
            }

            const finalOutcomeMsg =
              persistedEvidence && finalStatus === 'FULFILLED'
                ? `The Clerk has obtained ${persistedEvidence.evidenceId}: "${persistedEvidence.title}" and placed it in your private file.`
                : outcomeMessage;

            const resolvedRecord: ClerkRequestRecordPublic = {
              ...pendingRecord,
              resolvedAt: new Date().toISOString(),
              status: finalStatus,
              outcomeMessage: finalOutcomeMsg,
              grantedEvidenceId: persistedEvidence?.evidenceId,
              grantedCharacterId: grantedWitness?.characterId,
            };

            const matchedLeadIds = new Set<string>();
            if (selectedLead) matchedLeadIds.add(selectedLead.leadId);
            if (vaultItem?.publicLeadId) matchedLeadIds.add(vaultItem.publicLeadId);
            if (vaultItem) matchedLeadIds.add(`lead_${vaultItem.itemId}`);

            const nextLeads = (curr.investigativeLeads || []).map((l) => {
              if (
                matchedLeadIds.has(l.leadId) ||
                (vaultItem &&
                  normalizeLookupText(l.label) === normalizeLookupText(vaultItem.canonicalLabel))
              ) {
                if (finalStatus === 'FULFILLED') {
                  return {
                    ...l,
                    status: 'FULFILLED' as const,
                    fulfilledEvidenceId: persistedEvidence?.evidenceId,
                    fulfilledCharacterId: grantedWitness?.characterId,
                  };
                }
                if (finalStatus === 'UNAVAILABLE') {
                  return {
                    ...l,
                    status: 'UNAVAILABLE' as const,
                    refusalReason: finalOutcomeMsg,
                  };
                }
              }
              return l;
            });

            const existingReqs = curr.clerkRequests || [];
            const hasPending = existingReqs.some((r) => r.requestId === pendingRecord.requestId);
            const nextRequests = hasPending
              ? existingReqs.map((r) =>
                  r.requestId === pendingRecord.requestId ? resolvedRecord : r
                )
              : [...existingReqs, resolvedRecord];

            const nextCase: CasePublic = {
              ...curr,
              dossier: nextDossier,
              cast: nextCast,
              requestAllowanceTotal: allowance,
              requestsUsed: refunded
                ? Math.max(0, (curr.requestsUsed ?? 1) - 1)
                : (curr.requestsUsed ?? 1),
              investigativeLeads: nextLeads,
              clerkRequests: nextRequests,
              updatedAt: new Date().toISOString(),
            };

            return {
              next: nextCase,
              result: {
                updatedCase: nextCase,
                finalRecord: resolvedRecord,
                savedEvidence: persistedEvidence,
                settledElsewhere: false,
              },
            };
          });
        }
      );

      if (settledElsewhere) {
        return {
          caseData: updatedCase,
          requestRecord: finalRecord,
          grantedEvidence: savedEvidence,
          grantedWitness: updatedCase.cast.find(
            (m) => m.characterId === finalRecord.grantedCharacterId
          ),
          refunded: finalRecord.status === 'FAILED_REFUNDED',
        };
      }

      if (finalStatus === 'FULFILLED' && vaultItem) {
        const updatedItem: HiddenEvidenceVaultItem = {
          ...vaultItem,
          ...(savedEvidence
            ? {
                assignedEvidenceId: savedEvidence.evidenceId,
                ...(vaultItem.category === 'INCIDENTAL'
                  ? {
                      prewrittenDocument: savedEvidence as unknown as Record<string, unknown>,
                      cachedGeneratedAt: vaultItem.cachedGeneratedAt || nowIso,
                    }
                  : {}),
              }
            : {}),
          unlockedBySides: Array.from(new Set([...vaultItem.unlockedBySides, params.actorSide])),
        };
        if (vault) {
          await params.truthVault.updateHiddenEvidenceVault(params.caseId, (v) => ({
            ...v,
            items: syntheticVaultItemCreated
              ? [...v.items, updatedItem]
              : v.items.map((it) => (it.itemId === updatedItem.itemId ? updatedItem : it)),
          }));
        } else if (savedEvidence) {
          await params.truthVault.saveHiddenEvidenceVault({
            caseId: params.caseId,
            schemaVersion: 1,
            items: [updatedItem],
            scorableFactsVerified: true,
            uncluedFactIdsExcluded: [],
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }

      return {
        caseData: updatedCase,
        requestRecord: finalRecord,
        grantedEvidence: savedEvidence,
        grantedWitness,
        refunded,
      };
    } finally {
      activePendingRequestIds.delete(pendingRecord.requestId);
      inFlightClerkByKey.delete(inFlightKey);
    }
  })();

  runPromise.then(resolveDeferred, rejectDeferred);
  return {
    caseData: snapshotCase,
    requestRecord: pendingRecord,
    completionPromise: runPromise,
  };
}

export async function recoverPendingClerkEnquiries(params: {
  caseId: string;
  courtEngine: ReturnType<typeof createCourtEngine>;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  minNormalizedDelayMs?: number;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<SubmitClerkEnquiryResult[]> {
  const c = await params.courtEngine.getCase(params.caseId);
  if (!c) return [];
  const orphaned = (c.clerkRequests || []).filter(
    (r) => r.status === 'PENDING' && !activePendingRequestIds.has(r.requestId)
  );
  // Claim every request before the first await below, so simultaneous page loads cannot each
  // start their own copy of the same enquiry.
  for (const req of orphaned) activePendingRequestIds.add(req.requestId);

  const results: SubmitClerkEnquiryResult[] = [];
  try {
    for (const req of orphaned) {
      const enqueued = await enqueueClerkEnquiryBackgroundJob({
        caseId: params.caseId,
        actorSide: c.playerRole,
        leadId: req.leadId,
        somethingElseQuery: req.leadId ? undefined : req.requestedLabel,
        playerReason: req.playerReason,
        courtEngine: params.courtEngine,
        truthVault: params.truthVault,
        minNormalizedDelayMs: params.minNormalizedDelayMs,
        existingPendingRequestId: req.requestId,
        llmCaller: params.llmCaller,
      });
      results.push(await enqueued.completionPromise);
    }
  } finally {
    for (const req of orphaned) activePendingRequestIds.delete(req.requestId);
  }
  return results;
}

export async function submitClerkEnquiryRequest(params: {
  caseId: string;
  actorSide: AdvocateRole;
  leadId?: string;
  somethingElseQuery?: string;
  playerReason: string;
  courtEngine: ReturnType<typeof createCourtEngine>;
  truthVault: ReturnType<typeof createTruthVaultRepositories>;
  minNormalizedDelayMs?: number;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<SubmitClerkEnquiryResult> {
  const enqueued = await enqueueClerkEnquiryBackgroundJob(params);
  return enqueued.completionPromise;
}
