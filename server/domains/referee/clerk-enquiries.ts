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
import { resolveCaseThinkingProvider } from '../../config.js';
import type { createCourtEngine } from '../court-engine/state-machine.js';
import type {
  CanonicalTruthPrivate,
  HiddenEvidenceVault,
  HiddenEvidenceVaultItem,
  PersonaScopedKnowledge,
} from '../truth-vault/schema.js';
import type { createTruthVaultRepositories } from '../truth-vault/vault-repo.js';
import { validateIncidentalDocumentConsistency } from '../umpire/hidden-evidence-verifier.js';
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

/**
 * B10 & B18: Auto-extracts investigative leads from newly revealed dossier documents or
 * witness interview/court transcripts. Every surfaced lead carries ONLY neutral public fields
 * (label, kind, sourceId, sourceTitle, exactQuote, status) — NEVER exposing whether the item
 * is MATERIAL, INCIDENTAL, or UNAVAILABLE.
 */
export function extractInvestigativeLeadsFromCase(params: {
  casePublic: CasePublic;
  hiddenVault: HiddenEvidenceVault | null;
}): InvestigativeLeadPublic[] {
  const existing = [...(params.casePublic.investigativeLeads || [])];
  const existingByLeadId = new Map(existing.map((l) => [l.leadId, l]));
  const nowIso = new Date().toISOString();

  const items = params.hiddenVault?.items || [];

  // Build searchable sources from player-visible dossier + interviews + court transcript
  const sources: Array<{
    sourceType: 'DOSSIER' | 'INTERVIEW' | 'COURT';
    sourceId: string;
    sourceTitle: string;
    text: string;
  }> = [];

  for (const doc of params.casePublic.dossier) {
    if (doc.privateToSide && doc.privateToSide !== params.casePublic.playerRole) continue;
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
      text: iv.utterances.map((u) => `${u.speakerName}: ${u.text}`).join('\n'),
    });
  }

  if (params.casePublic.courtTranscript.length > 0) {
    sources.push({
      sourceType: 'COURT',
      sourceId: 'COURT-TRANSCRIPT',
      sourceTitle: 'Official Courtroom Transcript',
      text: params.casePublic.courtTranscript
        .filter((u) => !u.struckFromRecord)
        .map((u) => `${u.speakerName}: ${u.text}`)
        .join('\n'),
    });
  }

  for (const item of items) {
    const leadId = `lead_${item.itemId}`;
    if (existingByLeadId.has(leadId)) continue;

    const probes = [
      ...item.clueLocations.map((cl) => cl.clueExcerpt),
      item.canonicalLabel,
      ...item.aliases,
    ];

    // Check explicit clueLocations first (only if that source is currently visible to the player)
    let matchedSource: (typeof sources)[number] | undefined;
    let matchedQuote: string | null = null;

    for (const loc of item.clueLocations) {
      if (loc.sourceType === 'DOSSIER') {
        const src = sources.find((s) => s.sourceId === loc.sourceId);
        if (src) {
          matchedSource = src;
          matchedQuote = findMatchingQuoteInText(src.text, [loc.clueExcerpt, item.canonicalLabel]) || loc.clueExcerpt;
          break;
        }
      }
    }

    // Otherwise scan all player-visible sources (including newly recorded witness interviews!)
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
        leadId,
        label: item.canonicalLabel,
        kind: item.targetKind === 'WITNESS' ? 'WITNESS' : 'DOCUMENT',
        sourceType: matchedSource.sourceType,
        sourceId: matchedSource.sourceId,
        sourceTitle: matchedSource.sourceTitle,
        exactQuote: matchedQuote,
        discoveredAt: nowIso,
        status: 'OPEN',
      };
      existing.push(lead);
      existingByLeadId.set(leadId, lead);
    }
  }

  // Item 2: Also extract organic follow-up leads named by witnesses in interview & court answers
  // (records, CCTV, receipts, statements, logs, or third-party people not already in cast/leads).
  const existingNormLabels = new Set(existing.map((l) => normalizeLookupText(l.label)));
  const castNormNames = new Set(
    params.casePublic.cast.map((m) => normalizeLookupText(m.fullName))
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

  const DOC_LEAD_REGEX =
    /\b(?:the\s+)?((?:[A-Za-z0-9'’-]+\s+){0,3}(?:bank statement|statements?|receipt|invoice|ledger|logbook|signing book|visitor log|keycard log|access log|call log|phone records?|mobile records?|voicemail|CCTV(?:\s+footage|\s+recording)?|security footage|dashcam|diary|notebook|manifest|delivery note|audit log|email|emails|text messages?|contract|will|policy|certificate|report|register|records?))\b/gi;
  const PERSON_LEAD_REGEX =
    /\b((?:Mr|Mrs|Ms|Miss|Dr|Professor|Prof|Inspector|Sergeant|Detective|PC|DC|DI|DS)\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/g;

  const tryAddOrganicLead = (
    rawLabel: string,
    kind: 'DOCUMENT' | 'WITNESS',
    src: (typeof witnessTestimonySources)[number],
    quote: string
  ) => {
    const cleaned = rawLabel.replace(/^the\s+/i, '').replace(/\s+/g, ' ').trim();
    if (cleaned.length < 4 || cleaned.length > 72) return;
    const norm = normalizeLookupText(cleaned);
    if (!norm || norm.split(' ').length < 2) return;
    if (existingNormLabels.has(norm)) return;
    if (kind === 'WITNESS' && [...castNormNames].some((cn) => cn.includes(norm) || norm.includes(cn))) {
      return;
    }
    if (kind === 'DOCUMENT' && [...dossierNormTitles].some((dt) => dt.includes(norm))) {
      return;
    }
    // Skip if already covered by an existing lead with strong token overlap
    for (const exNorm of existingNormLabels) {
      if (exNorm.includes(norm) || norm.includes(exNorm)) return;
    }
    const leadHash = crypto.createHash('sha1').update(`${kind}:${norm}`).digest('hex').slice(0, 10);
    const leadId = `lead_org_${leadHash}`;
    if (existingByLeadId.has(leadId)) return;

    const titled = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    const lead: InvestigativeLeadPublic = {
      leadId,
      label: titled,
      kind,
      sourceType: src.sourceType,
      sourceId: src.sourceId,
      sourceTitle: src.sourceTitle,
      exactQuote: quote.slice(0, 220),
      discoveredAt: nowIso,
      status: 'OPEN',
    };
    existing.push(lead);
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

  return existing;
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
  /\b(confess(?:ion|ed|ing)?|signed\s+admission|real\s+culprit|true\s+culprit|who\s+(?:really\s+)?did\s+it|guilty\s+party|proof\s+of\s+(?:guilt|innocence)|smoking\s+gun|murder\s+weapon\s+with\s+fingerprints|secret\s+diary\s+admitting)\b/i;

const caseClerkMutexChains = new Map<string, Promise<unknown>>();
const inFlightClerkByKey = new Map<string, Promise<SubmitClerkEnquiryResult>>();
const reservedClerkSeqByCase = new Map<string, number>();

function reserveNextClerkEvidenceId(casePublic: CasePublic): string {
  const fromDossier = Number(nextClerkEvidenceId(casePublic).replace(/^DOC-/i, '')) || 201;
  const prevReserved = reservedClerkSeqByCase.get(casePublic.caseId) || 200;
  const nextNum = Math.max(fromDossier, prevReserved + 1);
  reservedClerkSeqByCase.set(casePublic.caseId, nextNum);
  return `DOC-${nextNum}`;
}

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

async function generateAndVerifyIncidentalDocument(params: {
  casePublic: CasePublic;
  vaultItem: HiddenEvidenceVaultItem;
  truth: CanonicalTruthPrivate | null;
  requestedLabel: string;
  actorSide: AdvocateRole;
  assignedEvidenceId: string;
  llmCaller?: (req: { systemPrompt: string; userPrompt: string; operation: string }) => Promise<string>;
}): Promise<EvidenceItemPublic> {
  const siblingDoc = params.vaultItem.siblingEvidenceId
    ? params.casePublic.dossier.find((d) => d.evidenceId === params.vaultItem.siblingEvidenceId)
    : undefined;

  const newEvidenceId = params.assignedEvidenceId;
  const systemPrompt = [
    'You are the Senior Clerk & Documentary Archivist of the High Court of Assize of New Albion.',
    'Generate a realistic, mundane, 100% consistent INCIDENTAL documentary record in strict JSON.',
    'CRITICAL RULES:',
    '1. This item is INCIDENTAL: it must be genuinely authentic, ordinary, and consistent with the case world, NEVER altering guilt, motives, alibis, or introducing a new suspect or confession.',
    '2. If a sibling document is provided (e.g., an adjacent month bank statement or sister ledger), you MUST match its exact institution name, sort code, account number, formatting headings, and carried-over opening/closing balance.',
    '3. Return ONLY valid JSON with keys: title, category, sourceAttribution, documentDate, provenanceSummary, summary, heading, body.',
  ].join('\n');

  // Item 7: NEVER pass actualCulpritCharacterId or the sealed solution summary to the incidental writer!
  // Supply only neutral world-consistency facts it must not contradict.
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

  // Attempt 1 + at most 1 same-provider rewrite if consistency verification fails (B16)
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
      maxTokens: 900,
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
      evidenceId: newEvidenceId,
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

    // 1. Deterministic structural + sibling parity + confession guard check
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

    // 2. Separate AI consistency & non-revelation verifier pass (Item 7: FAIL CLOSED!)
    const verifyRaw = await callCaseProviderForIncidental({
      casePublic: params.casePublic,
      systemPrompt:
        'You are an independent Continuity & Secrecy Verifier. Check TWO things: (1) Does the drafted INCIDENTAL document contradict the sealed truth or sibling document? (2) Does the draft REVEAL the sealed truth, identify the true culprit, or create evidence of guilt or innocence? Return ONLY strict JSON: {"consistent": true|false, "revealsSealedTruth": true|false, "reason": "..."}',
      userPrompt: [
        `Draft (${candidateDoc.evidenceId} — ${candidateDoc.title}):\n${candidateDoc.pages[0]!.body}`,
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
      maxTokens: 200,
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

    if (vParsed.consistent !== true || vParsed.revealsSealedTruth === true) {
      lastRejectionReasons = [
        vParsed.reason ||
          (vParsed.revealsSealedTruth === true
            ? 'Independent verifier flagged that the draft reveals sealed truth or creates evidence of guilt/innocence.'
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

export interface SubmitClerkEnquiryResult {
  caseData: CasePublic;
  requestRecord: ClerkRequestRecordPublic;
  grantedEvidence?: EvidenceItemPublic;
  grantedWitness?: CharacterPublicProfile;
  refunded: boolean;
}

/**
 * B11–B23 & Review Items 4–7: Executes a 3-step Clerk Enquiry request for a lead or "Something else" hunch.
 * - Atomically serializes per case and deduplicates concurrent/repeat requests (Item 5).
 * - Assigns uniform sequential DOC-20X IDs and normalized timing across MATERIAL, INCIDENTAL, UNAVAILABLE, and cached repeats (Item 4).
 * - Closes matched leads even when requested via "Something else" (Item 6).
 * - Blocks guilt/confession-fishing hunches and fails closed on verifier errors (Item 7).
 */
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
  const dedupeToken = params.leadId
    ? `lead:${params.leadId}`
    : `query:${normalizeLookupText(params.somethingElseQuery || '')}`;
  const inFlightKey = `${params.caseId}::${params.actorSide}::${dedupeToken}`;
  const existingInFlight = inFlightClerkByKey.get(inFlightKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runPromise = (async (): Promise<SubmitClerkEnquiryResult> => {
    const startedAt = Date.now();
    // Default production timing band (1.4s–1.85s) hides MATERIAL/UNAVAILABLE/cached vs INCIDENTAL generation!
    const effectiveMinDelayMs =
      params.minNormalizedDelayMs !== undefined
        ? params.minNormalizedDelayMs
        : 1400 + Math.floor(Math.random() * 450);

    // Step 1: Atomically inspect, deduplicate, and reserve allowance + sequential evidenceId under per-case lock!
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
          reservedEvidenceId: string;
          reservedRequestId: string;
          snapshotCase: CasePublic;
        };

    const reservation = await withCaseClerkMutex(params.caseId, async () => {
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

        // Item 6: If "Something else" matches an existing lead, bind to it so it is closed and never double-charged!
        if (!selectedLead) {
          const normQuery = normalizeLookupText(requestedLabel);
          selectedLead = leads.find((l) => {
            const nl = normalizeLookupText(l.label);
            return nl === normQuery || fuzzyMatchScore(requestedLabel, l.label) >= 0.72;
          });
        }

        // Item 5: If this lead or exact normalized label was ALREADY resolved, return existing record at 0 extra cost!
        if (selectedLead && (selectedLead.status === 'FULFILLED' || selectedLead.status === 'UNAVAILABLE')) {
          const prevReq = [...(curr.clerkRequests || [])]
            .reverse()
            .find((r) => r.leadId === selectedLead!.leadId);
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
          throw new Error(
            `All ${allowance} Clerk Enquiry requests for this brief have been used.`
          );
        }

        // Locate matching vault item
        let vaultItem: HiddenEvidenceVaultItem | undefined;
        if (vault) {
          if (selectedLead) {
            const expectedItemId = selectedLead.leadId.replace(/^lead_/, '');
            vaultItem = vault.items.find((it) => it.itemId === expectedItemId);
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

        // Also match lead by matched vaultItem.itemId if "Something else" matched a vault item directly (Item 6)
        if (!selectedLead && vaultItem) {
          selectedLead = leads.find((l) => l.leadId === `lead_${vaultItem!.itemId}`);
        }

        // Reserve allowance AND sequential uniform DOC-20X ID atomically right now (Items 4 & 5)!
        const reservedEvidenceId = reserveNextClerkEvidenceId(curr);
        const reservedRequestId = `req_${crypto.randomBytes(5).toString('hex')}`;
        const reservedCase: CasePublic = {
          ...curr,
          requestAllowanceTotal: allowance,
          requestsUsed: used + 1,
          updatedAt: new Date().toISOString(),
        };

        return {
          next: reservedCase,
          result: {
            alreadyResolved: undefined as SubmitClerkEnquiryResult | undefined,
            allowance,
            selectedLead,
            isSomethingElse,
            requestedLabel,
            vault,
            vaultItem,
            reservedEvidenceId,
            reservedRequestId,
            snapshotCase: reservedCase,
          },
        };
      });
    });

    if (reservation.alreadyResolved) {
      // Normalize timing even for already-resolved repeats (Item 4)
      const elapsed = Date.now() - startedAt;
      if (effectiveMinDelayMs > 0 && elapsed < effectiveMinDelayMs) {
        await new Promise((r) => setTimeout(r, effectiveMinDelayMs - elapsed));
      }
      return reservation.alreadyResolved;
    }

    const {
      allowance,
      selectedLead,
      isSomethingElse,
      requestedLabel,
      vault,
      reservedEvidenceId,
      reservedRequestId,
      snapshotCase,
    } = reservation;
    let vaultItem = reservation.vaultItem;

    // Item 7: Uncatalogued "Something else" hunch asking for a confession or proof of guilt/innocence
    // must NEVER fabricate incriminating/exonerating evidence — treat as UNAVAILABLE!
    let syntheticVaultItemCreated = false;
    if (!vaultItem) {
      if (GUILT_FISHING_HUNCH_REGEX.test(requestedLabel)) {
        vaultItem = {
          itemId: `unavail_${crypto.randomBytes(4).toString('hex')}`,
          category: 'UNAVAILABLE',
          targetKind: 'DOCUMENT',
          canonicalLabel: requestedLabel,
          aliases: [requestedLabel],
          clueLocations: [],
          unavailableReason: `The Clerk reports that no such record ("${requestedLabel}") exists within the Assize registry or disclosure holdings.`,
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
          unlockedBySides: [],
        };
        syntheticVaultItemCreated = true;
      }
    }

    const nowIso = new Date().toISOString();
    let grantedEvidence: EvidenceItemPublic | undefined;
    let grantedWitness: CharacterPublicProfile | undefined;
    let grantedPersona: PersonaScopedKnowledge | undefined;
    let finalStatus: ClerkRequestRecordPublic['status'] = 'FULFILLED';
    let outcomeMessage = '';
    let refunded = false;

    try {
      if (vaultItem.category === 'UNAVAILABLE') {
        finalStatus = 'UNAVAILABLE';
        outcomeMessage =
          vaultItem.unavailableReason ||
          `The Clerk reports that "${requestedLabel}" cannot be obtained for this hearing (no extant record held within the Assize jurisdiction).`;
      } else if (vaultItem.category === 'MATERIAL') {
        if (vaultItem.targetKind === 'DOCUMENT' && vaultItem.prewrittenDocument) {
          // Item 4: Use the uniform sequential reservedEvidenceId so numbering never leaks MATERIAL vs INCIDENTAL!
          grantedEvidence = {
            ...(structuredClone(vaultItem.prewrittenDocument) as unknown as EvidenceItemPublic),
            evidenceId: reservedEvidenceId,
            receivedStage: 'CLERK_ENQUIRY',
            exhibitStatus: 'DISCLOSED_FILE',
            privateToSide: params.actorSide,
          };
          outcomeMessage = `The Clerk has obtained ${grantedEvidence.evidenceId}: "${grantedEvidence.title}" and placed it in your private file.`;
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
        // INCIDENTAL: return permanently cached item if already generated, otherwise generate + verify + cache!
        if (vaultItem.prewrittenDocument && vaultItem.cachedGeneratedAt) {
          const cachedDoc = structuredClone(
            vaultItem.prewrittenDocument
          ) as unknown as EvidenceItemPublic;
          grantedEvidence = {
            ...cachedDoc,
            evidenceId: cachedDoc.evidenceId || reservedEvidenceId,
            receivedStage: 'CLERK_ENQUIRY',
            exhibitStatus: 'DISCLOSED_FILE',
            privateToSide: params.actorSide,
          };
          outcomeMessage = `The Clerk has obtained ${grantedEvidence.evidenceId}: "${grantedEvidence.title}" and placed it in your private file.`;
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
            assignedEvidenceId: reservedEvidenceId,
            llmCaller: params.llmCaller,
          });
          outcomeMessage = `The Clerk has obtained ${grantedEvidence.evidenceId}: "${grantedEvidence.title}" and placed it in your private file.`;

          // Permanently cache the verified incidental item in hidden_evidence_vault!
          const cachedItem: HiddenEvidenceVaultItem = {
            ...vaultItem,
            prewrittenDocument: grantedEvidence as unknown as Record<string, unknown>,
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
          } else {
            await params.truthVault.saveHiddenEvidenceVault({
              caseId: params.caseId,
              schemaVersion: 1,
              items: [cachedItem],
              scorableFactsVerified: true,
              uncluedFactIdsExcluded: [],
              createdAt: nowIso,
              updatedAt: nowIso,
            });
          }
        }
      }

      if (vault && !syntheticVaultItemCreated && finalStatus === 'FULFILLED') {
        await params.truthVault.updateHiddenEvidenceVault(params.caseId, (v) => ({
          ...v,
          items: v.items.map((it) =>
            it.itemId === vaultItem!.itemId
              ? {
                  ...it,
                  unlockedBySides: Array.from(new Set([...it.unlockedBySides, params.actorSide])),
                }
              : it
          ),
        }));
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

    // Item 4: Normalized response timing floor across ALL three categories + cached repeats!
    const elapsed = Date.now() - startedAt;
    if (effectiveMinDelayMs > 0 && elapsed < effectiveMinDelayMs) {
      await new Promise((r) => setTimeout(r, effectiveMinDelayMs - elapsed));
    }

    // Step 2: Atomically commit the obtained item (or refund the reserved allowance) under per-case lock!
    const updatedVault = await params.truthVault.getHiddenEvidenceVault(params.caseId);
    const { updatedCase, finalRecord, savedEvidence } = await withCaseClerkMutex(
      params.caseId,
      async () => {
        return params.courtEngine.casesRepo.transact(params.caseId, (curr) => {
          if (!curr) throw new Error(`Case ${params.caseId} not found.`);
          const nextDossier = [...curr.dossier];
          let persistedEvidence = grantedEvidence;

          if (persistedEvidence) {
            // Ensure zero ID collision even if another document was added in between
            if (nextDossier.some((d) => d.evidenceId === persistedEvidence!.evidenceId)) {
              persistedEvidence = {
                ...persistedEvidence,
                evidenceId: nextClerkEvidenceId(curr),
              };
            }
            nextDossier.push(persistedEvidence);
          }

          const nextCast = [...curr.cast];
          if (
            grantedWitness &&
            !nextCast.some((m) => m.characterId === grantedWitness!.characterId)
          ) {
            nextCast.push(grantedWitness);
          }

          const finalOutcomeMsg =
            persistedEvidence && finalStatus === 'FULFILLED'
              ? `The Clerk has obtained ${persistedEvidence.evidenceId}: "${persistedEvidence.title}" and placed it in your private file.`
              : outcomeMessage;

          const requestRecord: ClerkRequestRecordPublic = {
            requestId: reservedRequestId,
            leadId: selectedLead?.leadId,
            requestedLabel,
            playerReason: params.playerReason.trim(),
            isSomethingElse,
            requestedAt: nowIso,
            resolvedAt: new Date().toISOString(),
            status: finalStatus,
            outcomeMessage: finalOutcomeMsg,
            grantedEvidenceId: persistedEvidence?.evidenceId,
            grantedCharacterId: grantedWitness?.characterId,
          };

          const matchedLeadIds = new Set<string>();
          if (selectedLead) matchedLeadIds.add(selectedLead.leadId);
          if (vaultItem) matchedLeadIds.add(`lead_${vaultItem.itemId}`);

          const nextLeads = (curr.investigativeLeads || []).map((l) => {
            if (matchedLeadIds.has(l.leadId)) {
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

          const nextRequests = [...(curr.clerkRequests || []), requestRecord];
          const nextCase: CasePublic = {
            ...curr,
            dossier: nextDossier,
            cast: nextCast,
            requestAllowanceTotal: allowance,
            // Refund the atomically reserved slot if generation failed!
            requestsUsed: refunded ? Math.max(0, (curr.requestsUsed ?? 1) - 1) : (curr.requestsUsed ?? 1),
            investigativeLeads: nextLeads,
            clerkRequests: nextRequests,
            updatedAt: new Date().toISOString(),
          };

          if (finalStatus === 'FULFILLED' && updatedVault) {
            nextCase.investigativeLeads = extractInvestigativeLeadsFromCase({
              casePublic: nextCase,
              hiddenVault: updatedVault,
            });
          }

          return {
            next: nextCase,
            result: {
              updatedCase: nextCase,
              finalRecord: requestRecord,
              savedEvidence: persistedEvidence,
            },
          };
        });
      }
    );

    return {
      caseData: updatedCase,
      requestRecord: finalRecord,
      grantedEvidence: savedEvidence,
      grantedWitness,
      refunded,
    };
  })();

  inFlightClerkByKey.set(inFlightKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightClerkByKey.delete(inFlightKey);
  }
}
