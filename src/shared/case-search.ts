/**
 * THE RECORD STANDS — Global Case Search & Safe Highlighting Helper (Section B29)
 *
 * Searches across:
 * 1. Dossier documents (title, summary, all pages)
 * 2. Pre-trial interviews & courtroom testimony transcripts
 * 3. Private Counsel notes (pinned annotations, live witness notes, prepared questions, theory/closing notes)
 *
 * Returns structured match list + safe HTML `<mark>` highlighting for opened items.
 */

import type { CasePublic } from './types.js';

export type GlobalSearchResultKind = 'DOCUMENT' | 'INTERVIEW' | 'COURT' | 'NOTE';

export interface GlobalSearchMatch {
  kind: GlobalSearchResultKind;
  targetId: string;
  title: string;
  snippet: string;
  matchCount: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSnippet(text: string, query: string): { snippet: string; matchCount: number } {
  const rx = new RegExp(escapeRegExp(query), 'gi');
  const matches = text.match(rx);
  if (!matches || matches.length === 0) return { snippet: '', matchCount: 0 };
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  const start = Math.max(0, idx - 55);
  const end = Math.min(text.length, idx + query.length + 95);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return {
    snippet: `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`,
    matchCount: matches.length,
  };
}

/**
 * Safely escapes HTML and wraps every case-insensitive match of `query` in `<mark class="search-hit">`.
 */
export function highlightSearchTermsHtml(rawText: string, query: string): string {
  const escaped = escapeHtml(rawText || '');
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return escaped;
  const rx = new RegExp(`(${escapeRegExp(escapeHtml(cleanQuery))})`, 'gi');
  return escaped.replace(rx, '<mark class="search-hit">$1</mark>');
}

/**
 * Searches across documents, interviews, courtroom transcript, and private notes.
 */
export function searchEntireCaseRecord(casePublic: CasePublic, rawQuery: string): GlobalSearchMatch[] {
  const query = rawQuery.trim();
  if (query.length < 2) return [];

  const results: GlobalSearchMatch[] = [];

  // 1. Documents
  for (const doc of casePublic.dossier) {
    const full = [doc.evidenceId, doc.title, doc.summary, ...doc.pages.map((p) => `${p.heading || ''}\n${p.body}`)].join('\n');
    const hit = buildSnippet(full, query);
    if (hit.matchCount > 0) {
      results.push({
        kind: 'DOCUMENT',
        targetId: doc.evidenceId,
        title: `${doc.evidenceId}: ${doc.title}`,
        snippet: hit.snippet,
        matchCount: hit.matchCount,
      });
    }
  }

  // 2. Pre-trial interviews
  for (const iv of casePublic.interviews) {
    const full = iv.utterances.map((u) => `#${u.sequenceNumber} ${u.speakerName}: ${u.text}`).join('\n');
    const hit = buildSnippet(full, query);
    if (hit.matchCount > 0) {
      results.push({
        kind: 'INTERVIEW',
        targetId: iv.characterId,
        title: `Interview: ${iv.characterName}`,
        snippet: hit.snippet,
        matchCount: hit.matchCount,
      });
    }
  }

  // 3. Courtroom transcript
  if (casePublic.courtTranscript.length > 0) {
    const full = casePublic.courtTranscript
      .map((u) => `#${u.sequenceNumber} ${u.speakerName}: ${u.text}`)
      .join('\n');
    const hit = buildSnippet(full, query);
    if (hit.matchCount > 0) {
      results.push({
        kind: 'COURT',
        targetId: 'COURT_TRANSCRIPT',
        title: 'Official Courtroom Transcript',
        snippet: hit.snippet,
        matchCount: hit.matchCount,
      });
    }
  }

  // 4. Private notes (annotations, live notes, prepared questions, theory & closing prep)
  const noteParts: Array<{ id: string; title: string; text: string }> = [
    ...casePublic.notebook.annotations.map((a) => ({
      id: a.annotationId,
      title: `Pinned Note (${a.evidenceId})`,
      text: `${a.argumentTag || ''} ${a.noteText}`,
    })),
    ...(casePublic.notebook.liveWitnessNotes || []).map((n) => ({
      id: n.noteId,
      title: `Live Note (${n.characterName})`,
      text: n.text,
    })),
    ...(casePublic.notebook.witnessQuestions || []).map((q) => ({
      id: q.questionId,
      title: `Prepared Question (${q.questionScope || 'INTERVIEW'})`,
      text: q.questionText,
    })),
  ];
  if (casePublic.notebook.caseTheorySummary.trim()) {
    noteParts.push({
      id: 'theory',
      title: 'Case Theory Summary',
      text: casePublic.notebook.caseTheorySummary,
    });
  }
  if (casePublic.notebook.closingPrepNotes.trim()) {
    noteParts.push({
      id: 'closing_prep',
      title: 'Closing Preparation Notes',
      text: casePublic.notebook.closingPrepNotes,
    });
  }

  for (const np of noteParts) {
    const hit = buildSnippet(np.text, query);
    if (hit.matchCount > 0) {
      results.push({
        kind: 'NOTE',
        targetId: np.id,
        title: np.title,
        snippet: hit.snippet,
        matchCount: hit.matchCount,
      });
    }
  }

  return results;
}
