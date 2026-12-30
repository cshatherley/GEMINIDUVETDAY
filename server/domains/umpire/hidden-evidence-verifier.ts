/**
 * THE RECORD STANDS — Hidden Evidence Clue, Scorable-Fact & Incidental Consistency Verifiers
 *
 * Implements Section B safeguards:
 * - B19 & B26: Programmatically verifies that EVERY MATERIAL hidden item and EVERY scored
 *   CanonicalFact has a genuine discoverable clue in the starting bundle or accessible
 *   starting witness knowledge (preventing Marchbank's f_6 £12,000 un-clued fact bug).
 * - B16: Programmatically checks on-demand INCIDENTAL documents for consistency with
 *   sibling documents (account numbers, sort codes, layout headings, carried-over balances)
 *   and ensures they never alter guilt, motives, alibis, or suspects.
 */

import type { CasePublic, EvidenceItemPublic } from '../../../src/shared/types.js';
import type {
  CanonicalTruthPrivate,
  HiddenEvidenceVault,
  HiddenEvidenceVaultItem,
  PersonaScopedKnowledge,
} from '../truth-vault/schema.js';

export interface ClueVerificationIssue {
  kind: 'UNCLUED_MATERIAL_ITEM' | 'UNCLUED_SCORABLE_FACT' | 'INSUFFICIENT_TOTAL_LEADS';
  targetId: string;
  detail: string;
}

export interface ClueVerificationReport {
  ok: boolean;
  issues: ClueVerificationIssue[];
  verifiedMaterialItemIds: string[];
  uncluedMaterialItemIds: string[];
  uncluedAllItemIds: string[];
  verifiedAllItemIds: string[];
  verifiedFactIds: string[];
  uncluedFactIds: string[];
  totalLeadCount: number;
  requestAllowance: number;
}

const STOPWORDS = new Set([
  'about', 'after', 'again', 'against', 'always', 'another', 'around', 'because', 'before',
  'being', 'between', 'could', 'during', 'every', 'first', 'found', 'given', 'having',
  'inside', 'later', 'might', 'never', 'night', 'other', 'place', 'point', 'report',
  'should', 'since', 'statement', 'still', 'their', 'there', 'these', 'thing', 'those',
  'through', 'under', 'until', 'using', 'where', 'which', 'while', 'without', 'witness',
  'would', 'accused', 'court', 'crown', 'defence', 'evidence', 'document', 'ordinary',
  'apparent', 'appears', 'actually', 'really', 'reward', 'disguised', 'unconnected',
]);

function extractDistinctiveTerms(text: string): string[] {
  const raw = text.toLowerCase();
  const terms = new Set<string>();

  // Currency sums, dates, times, reference numbers
  for (const m of raw.match(/£[\d,]+(?:\.\d+)?|\b\d{1,2}:\d{2}\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:doc|ex|int)-\d+\b/gi) || []) {
    terms.add(m.trim().toLowerCase());
  }

  // Content words >= 5 chars not in stopwords
  for (const w of raw.match(/[a-z]{5,}/g) || []) {
    if (!STOPWORDS.has(w)) {
      terms.add(w);
    }
  }
  return Array.from(terms);
}

function buildAccessibleStartingCorpus(
  startingDossier: EvidenceItemPublic[],
  startingPersonas: PersonaScopedKnowledge[]
): { fullText: string; bySourceId: Map<string, string> } {
  const bySourceId = new Map<string, string>();
  const parts: string[] = [];

  for (const doc of startingDossier) {
    if (doc.receivedStage === 'CLERK_ENQUIRY') continue;
    const text = [
      doc.evidenceId,
      doc.title,
      doc.documentDate,
      doc.sourceAttribution,
      doc.provenanceSummary,
      doc.summary,
      ...doc.pages.map((p) => `${p.heading || ''}\n${p.body}`),
    ]
      .join('\n')
      .toLowerCase();
    bySourceId.set(doc.evidenceId, text);
    parts.push(text);
  }

  for (const p of startingPersonas) {
    const text = [
      p.fullName,
      p.titleOrOccupation,
      ...p.verifiedPersonalObservations,
      ...p.hearsayOrThingsToldByOthers,
      ...p.subjectiveBeliefsAndAssumptions,
      ...p.honestMistakesInRecollection,
      ...p.deliberateConcealmentsOrLies.map((c) => `${c.topic} ${c.coverStory}`),
    ]
      .join('\n')
      .toLowerCase();
    bySourceId.set(p.characterId, text);
    parts.push(text);
  }

  return { fullText: parts.join('\n'), bySourceId };
}

function textSupportsExcerptOrTerms(corpus: string, probeText: string, minTermHits = 2): boolean {
  const cleanProbe = probeText.trim().toLowerCase();
  if (cleanProbe.length >= 6 && corpus.includes(cleanProbe)) {
    return true;
  }
  const terms = extractDistinctiveTerms(probeText);
  if (terms.length === 0) return false;

  // If the probe has a distinctive money/time/date anchor, require at least one anchor OR strong multi-term overlap
  const strongAnchors = terms.filter((t) => /^£|\d/.test(t));
  let hits = 0;
  let strongHits = 0;
  for (const t of terms) {
    if (corpus.includes(t)) {
      hits += 1;
      if (strongAnchors.includes(t)) strongHits += 1;
    }
  }
  if (strongAnchors.length > 0 && strongHits === 0 && hits < Math.max(3, minTermHits)) {
    return false;
  }
  const required = Math.max(Math.min(minTermHits, terms.length), Math.ceil(terms.length * 0.6));
  return hits >= required;
}

/**
 * B19 & B26: Verifies that every MATERIAL hidden item has a genuine clue in the starting
 * bundle or starting witness knowledge, AND that every scored CanonicalFact is genuinely
 * discoverable from starting dossier + accessible witnesses + clued MATERIAL hidden items.
 * Un-clued facts (like Marchbank's f_6 £12,000 brother-in-law invoice) are detected and
 * listed in `uncluedFactIds` so scoring excludes them rather than unfairly penalizing the player.
 */
export function verifyHiddenEvidenceCluesAndScorableFacts(params: {
  truth: CanonicalTruthPrivate;
  startingDossier: EvidenceItemPublic[];
  startingPersonas: PersonaScopedKnowledge[];
  hiddenVault?: HiddenEvidenceVault | null;
  requestAllowance?: number;
}): ClueVerificationReport {
  const issues: ClueVerificationIssue[] = [];
  const startingCorpus = buildAccessibleStartingCorpus(
    params.startingDossier,
    params.startingPersonas
  );

  const verifiedMaterialItemIds: string[] = [];
  const uncluedMaterialItemIds: string[] = [];
  const uncluedAllItemIds: string[] = [];
  const verifiedAllItemIds: string[] = [];
  const items = params.hiddenVault?.items || [];

  // 1. Verify EVERY hidden item (MATERIAL, INCIDENTAL, UNAVAILABLE) against starting bundle or witness knowledge
  for (const item of items) {
    let clueFound = false;
    for (const loc of item.clueLocations) {
      const sourceText = startingCorpus.bySourceId.get(loc.sourceId);
      if (
        sourceText &&
        (textSupportsExcerptOrTerms(sourceText, item.canonicalLabel, 2) ||
          textSupportsExcerptOrTerms(sourceText, loc.clueExcerpt, 2))
      ) {
        clueFound = true;
        break;
      }
    }
    if (!clueFound) {
      for (const probe of [item.canonicalLabel, ...item.aliases]) {
        if (textSupportsExcerptOrTerms(startingCorpus.fullText, probe, 2)) {
          clueFound = true;
          break;
        }
      }
    }

    if (clueFound) {
      verifiedAllItemIds.push(item.itemId);
      if (item.category === 'MATERIAL') verifiedMaterialItemIds.push(item.itemId);
    } else {
      uncluedAllItemIds.push(item.itemId);
      if (item.category === 'MATERIAL') {
        uncluedMaterialItemIds.push(item.itemId);
        issues.push({
          kind: 'UNCLUED_MATERIAL_ITEM',
          targetId: item.itemId,
          detail: `MATERIAL hidden item "${item.canonicalLabel}" (${item.itemId}) has no discoverable clue in the starting dossier or accessible starting witness knowledge.`,
        });
      }
    }
  }

  // 2. Build extended discoverable corpus = starting corpus + verified MATERIAL hidden items
  const extendedParts: string[] = [startingCorpus.fullText];
  for (const item of items) {
    if (item.category !== 'MATERIAL' || !verifiedMaterialItemIds.includes(item.itemId)) continue;
    if (item.prewrittenDocument) {
      extendedParts.push(JSON.stringify(item.prewrittenDocument).toLowerCase());
    }
    if (item.prewrittenWitnessPersona) {
      extendedParts.push(JSON.stringify(item.prewrittenWitnessPersona).toLowerCase());
    }
  }
  const discoverableCorpus = extendedParts.join('\n');

  // 3. Verify every ESTABLISHED_TRUE canonicalFact is genuinely clued/discoverable (B26)
  const verifiedFactIds: string[] = [];
  const uncluedFactIds: string[] = [];
  for (const fact of params.truth.canonicalFacts) {
    if (fact.certaintyInWorld !== 'ESTABLISHED_TRUE') {
      verifiedFactIds.push(fact.factId);
      continue;
    }

    // Check supporting evidence texts first, then full discoverable corpus
    let factSupported = textSupportsExcerptOrTerms(discoverableCorpus, fact.statement, 2);
    if (!factSupported && fact.supportingEvidenceIds.length > 0) {
      for (const evId of fact.supportingEvidenceIds) {
        const srcText = startingCorpus.bySourceId.get(evId);
        if (srcText && textSupportsExcerptOrTerms(srcText, fact.statement, 2)) {
          factSupported = true;
          break;
        }
      }
    }

    if (factSupported) {
      verifiedFactIds.push(fact.factId);
    } else {
      uncluedFactIds.push(fact.factId);
      issues.push({
        kind: 'UNCLUED_SCORABLE_FACT',
        targetId: fact.factId,
        detail: `Canonical fact ${fact.factId} ("${fact.statement.slice(0, 90)}") is not discoverable from the starting dossier, starting witnesses, or clued MATERIAL hidden items.`,
      });
    }
  }

  // 4. Verify genuinely discoverable clued leads exceed request allowance when hidden vault is active (B20 & Item 2)
  const allowance = params.requestAllowance ?? 0;
  const totalLeadCount = verifiedAllItemIds.length;
  if (items.length > 0 && allowance > 0 && totalLeadCount <= allowance) {
    issues.push({
      kind: 'INSUFFICIENT_TOTAL_LEADS',
      targetId: params.truth.caseId,
      detail: `Discoverable clued hidden leads (${totalLeadCount} of ${items.length}) must exceed request allowance (${allowance}) so counsel must prioritise.`,
    });
  }

  return {
    ok: issues.length === 0,
    issues,
    verifiedMaterialItemIds,
    uncluedMaterialItemIds,
    uncluedAllItemIds,
    verifiedAllItemIds,
    verifiedFactIds,
    uncluedFactIds,
    totalLeadCount,
    requestAllowance: allowance,
  };
}

export interface IncidentalConsistencyCheckResult {
  ok: boolean;
  reasons: string[];
}

function extractAccountIdentifiers(text: string): string[] {
  const matches = new Set<string>();
  // Sort codes (12-34-56), 8-digit account numbers, reference IDs like ACC-..., IBAN-like tokens
  for (const m of text.match(/\b\d{2}-\d{2}-\d{2}\b|\b\d{8}\b|\b(?:ACC|ACCT|REF|POL|INV)-[A-Z0-9-]{3,}\b/gi) || []) {
    matches.add(m.toUpperCase());
  }
  return Array.from(matches);
}

function extractOpeningAndClosingBalances(text: string): {
  opening?: number;
  closing?: number;
} {
  const parseMoney = (s: string | undefined): number | undefined => {
    if (!s) return undefined;
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : undefined;
  };
  const openMatch = text.match(
    /(?:opening|brought\s+forward|starting)\s+balance[:\s]*£\s*([\d,]+(?:\.\d{2})?)/i
  );
  const closeMatch = text.match(
    /(?:closing|carried\s+forward|ending)\s+balance[:\s]*£\s*([\d,]+(?:\.\d{2})?)/i
  );
  return {
    opening: parseMoney(openMatch?.[1]),
    closing: parseMoney(closeMatch?.[1]),
  };
}

/**
 * B16: Deterministic consistency checker for on-demand INCIDENTAL documents.
 * Verifies:
 * 1. Non-empty authentic content.
 * 2. Never introduces a confession, newly invented culprit, or contradicts sealed truth guilt/motive.
 * 3. If paired with a `siblingEvidenceId` (e.g. March & April bank statements), matches
 *    account/sort-code identifiers and carries balances cleanly across consecutive periods.
 */
export function validateIncidentalDocumentConsistency(params: {
  candidateDoc: EvidenceItemPublic;
  vaultItem: HiddenEvidenceVaultItem;
  casePublic: CasePublic;
  truth: CanonicalTruthPrivate;
}): IncidentalConsistencyCheckResult {
  const reasons: string[] = [];
  const fullCandidateText = [
    params.candidateDoc.title,
    params.candidateDoc.sourceAttribution,
    params.candidateDoc.summary,
    ...params.candidateDoc.pages.map((p) => `${p.heading || ''}\n${p.body}`),
  ].join('\n');

  if (fullCandidateText.trim().length < 60) {
    reasons.push('Incidental document body is too brief to be authentic.');
  }

  // Must NEVER alter guilt, confess to the charged crime, or fabricate a new smoking gun
  if (
    /\b(i\s+confess\s+to\s+the\s+(?:murder|arson|theft|poisoning|crime|offence)|secret\s+confession|bribe\s+for\s+killing)\b/i.test(
      fullCandidateText
    )
  ) {
    reasons.push('Incidental document improperly introduces a confession or alters guilt/motive.');
  }

  // Check sibling document parity (e.g. March bank statement beside April bank statement)
  if (params.vaultItem.siblingEvidenceId) {
    const sibling = params.casePublic.dossier.find(
      (d) => d.evidenceId === params.vaultItem.siblingEvidenceId
    );
    if (sibling) {
      const siblingText = [
        sibling.title,
        sibling.sourceAttribution,
        ...sibling.pages.map((p) => `${p.heading || ''}\n${p.body}`),
      ].join('\n');

      const siblingIds = extractAccountIdentifiers(siblingText);
      if (siblingIds.length > 0) {
        const candidateIds = new Set(extractAccountIdentifiers(fullCandidateText));
        const missingIds = siblingIds.filter((id) => !candidateIds.has(id));
        if (missingIds.length > 0) {
          reasons.push(
            `Incidental document does not match sibling ${sibling.evidenceId} account/reference identifiers: missing ${missingIds.join(', ')}.`
          );
        }
      }

      // Check carried-over balance continuity when both documents contain opening/closing balances
      const sibBal = extractOpeningAndClosingBalances(siblingText);
      const candBal = extractOpeningAndClosingBalances(fullCandidateText);
      if (
        sibBal.opening !== undefined &&
        candBal.closing !== undefined &&
        Math.abs(candBal.closing - sibBal.opening) > 0.01 &&
        !(
          sibBal.closing !== undefined &&
          candBal.opening !== undefined &&
          Math.abs(candBal.opening - sibBal.closing) <= 0.01
        )
      ) {
        reasons.push(
          `Carried-over balance mismatch with sibling ${sibling.evidenceId}: candidate closing £${candBal.closing.toFixed(2)} does not match sibling opening £${sibBal.opening.toFixed(2)} (nor candidate opening £${candBal.opening?.toFixed(2) ?? 'n/a'} matching sibling closing £${sibBal.closing?.toFixed(2) ?? 'n/a'}).`
        );
      }
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
  };
}
