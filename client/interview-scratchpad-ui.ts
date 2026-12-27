/**
 * THE RECORD STANDS — Mobile Interview & Cross-Examination Preparation Scratchpad UI
 *
 * Strictly Private Counsel Workproduct (stored in `CasePublic.notebook`, NEVER sent to
 * witnesses, opposing counsel, or the Blind Judge).
 *
 * Provides three non-interrupting tools directly inside the live witness screen while
 * the microphone and TalkingAvatar WebRTC stream remain active:
 *   1. Prepared Questions — separate per-witness checklists, tickable as you ask them.
 *   2. Pinned Evidence — instant access to pinned notes + exact document wording & timestamps.
 *   3. Live Notes — rapid admission/contradiction jotter + auto-saving per-witness pad.
 */

import type {
  CasePublic,
  CharacterPublicProfile,
  EvidenceItemPublic,
  LiveWitnessNoteEntry,
  WitnessPrepQuestion,
} from '../src/shared/types.js';

export type ScratchpadSubTab = 'QUESTIONS' | 'PINNED' | 'LIVE_NOTES';

function esc(s: string | number | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineExhibitWordingCard(
  doc: EvidenceItemPublic,
  selectedPage: number,
  liveCallOpen: boolean
): string {
  const totalPages = Math.max(1, doc.pages.length);
  const pageNum = Math.max(1, Math.min(totalPages, selectedPage));
  const pageObj = doc.pages[pageNum - 1] || doc.pages[0];

  return `
    <div id="inline-exhibit-peek-scroll" class="scratchpad-exhibit-peek" data-testid="scratchpad-exhibit-peek">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem;">
        <div>
          <span style="font-family:var(--font-mono);font-size:0.74rem;font-weight:700;letter-spacing:0.04em;">
            ${esc(doc.evidenceId)} · ${esc(doc.exhibitStatus)}
          </span>
          <div style="font-family:var(--font-serif);font-size:1.05rem;font-weight:700;line-height:1.25;">
            ${esc(doc.title)}
          </div>
        </div>
        <div style="display:flex;gap:0.3rem;align-items:center;">
          <button
            type="button"
            class="btn-copy-chip"
            data-copy-doc="${esc(doc.evidenceId)}"
            title="Copy full exhibit document or transcript"
          >
            📋 Copy Exhibit
          </button>
          <button
            type="button"
            class="btn btn-compact"
            style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.74rem;background:rgba(20,15,10,0.88);color:#f5ede0;"
            data-close-peek-exhibit="1"
          >
            Close ✕
          </button>
        </div>
      </div>

      <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--ink-vellum-muted);margin-bottom:0.45rem;padding-bottom:0.35rem;border-bottom:1px solid rgba(0,0,0,0.16);">
        <div><strong>🕒 Timestamp / Date:</strong> ${esc(doc.documentDate)} · ${esc(doc.sourceAttribution)}</div>
        <div><strong>Provenance:</strong> ${esc(doc.provenanceSummary)}</div>
      </div>

      ${
        doc.imageUrl
          ? `<div style="margin-bottom:0.5rem;">
              <img
                src="${esc(doc.imageUrl)}"
                alt="${esc(doc.imageAlt || doc.title)}"
                data-zoom-img="${esc(doc.imageUrl)}"
                style="max-width:100%;max-height:150px;object-fit:cover;border-radius:4px;border:1px solid rgba(0,0,0,0.25);cursor:zoom-in;"
              />
              ${
                doc.imageCaption
                  ? `<div style="font-size:0.75rem;color:var(--ink-vellum-muted);margin-top:0.15rem;">${esc(doc.imageCaption)}</div>`
                  : ''
              }
             </div>`
          : ''
      }

      ${
        pageObj
          ? `
            ${
              pageObj.heading
                ? `<div style="font-weight:700;font-size:0.86rem;margin-bottom:0.25rem;">${esc(pageObj.heading)}</div>`
                : ''
            }
            <div style="font-size:0.86rem;line-height:1.45;white-space:pre-wrap;">${esc(pageObj.body)}</div>
          `
          : `<div style="font-size:0.86rem;line-height:1.45;">${esc(doc.summary)}</div>`
      }

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-top:0.55rem;padding-top:0.45rem;border-top:1px solid rgba(0,0,0,0.16);">
        ${
          totalPages > 1
            ? `<div style="display:flex;align-items:center;gap:0.35rem;font-family:var(--font-mono);font-size:0.73rem;">
                <button type="button" class="btn btn-compact" style="min-height:28px;padding:0.1rem 0.45rem;background:rgba(20,15,10,0.85);color:#f5ede0;" data-peek-page="${pageNum - 1}" ${pageNum <= 1 ? 'disabled' : ''}>◀</button>
                <span>Page ${pageNum}/${totalPages}</span>
                <button type="button" class="btn btn-compact" style="min-height:28px;padding:0.1rem 0.45rem;background:rgba(20,15,10,0.85);color:#f5ede0;" data-peek-page="${pageNum + 1}" ${pageNum >= totalPages ? 'disabled' : ''}>▶</button>
               </div>`
            : `<span style="font-family:var(--font-mono);font-size:0.72rem;color:var(--ink-vellum-muted);">Page 1/1</span>`
        }
        <button
          type="button"
          class="btn btn-brass btn-compact"
          style="min-height:30px;padding:0.18rem 0.6rem;font-size:0.75rem;"
          data-show-witness="${esc(doc.evidenceId)}"
        >
          ${liveCallOpen ? `Put ${esc(doc.evidenceId)} on Live Lectern` : `Select ${esc(doc.evidenceId)} for Witness`}
        </button>
      </div>
    </div>
  `;
}

export function renderInterviewScratchpadPanel(params: {
  caseData: CasePublic;
  callableCast: CharacterPublicProfile[];
  activeInterviewCharacter: CharacterPublicProfile;
  scratchpadCharacterId: string;
  expanded: boolean;
  activeSubTab: ScratchpadSubTab;
  draftQuestionText: string;
  draftQuestionExhibitId: string;
  editingQuestionId: string | null;
  editingQuestionText: string;
  pinFilterQuery: string;
  peekingEvidenceId: string | null;
  peekingPageNumber: number;
  liveNoteDraftText: string;
  liveNoteExhibitId: string;
  liveNoteIsContradiction: boolean;
  liveNotesFilterMode: 'CURRENT_WITNESS' | 'ALL_WITNESSES';
  syncStatusLabel: 'IDLE' | 'SAVING' | 'SAVED';
  liveCallOpen: boolean;
}): string {
  const {
    caseData: c,
    callableCast,
    activeInterviewCharacter,
    scratchpadCharacterId,
    expanded,
    activeSubTab,
    draftQuestionText,
    draftQuestionExhibitId,
    editingQuestionId,
    editingQuestionText,
    pinFilterQuery,
    peekingEvidenceId,
    peekingPageNumber,
    liveNoteDraftText,
    liveNoteExhibitId,
    liveNoteIsContradiction,
    liveNotesFilterMode,
    syncStatusLabel,
    liveCallOpen,
  } = params;

  const targetChar =
    callableCast.find((m) => m.characterId === scratchpadCharacterId) || activeInterviewCharacter;

  const allQuestions: WitnessPrepQuestion[] = c.notebook.witnessQuestions || [];
  const witnessQuestions = allQuestions.filter((q) => q.characterId === targetChar.characterId);
  const askedCount = witnessQuestions.filter((q) => q.asked).length;

  const annotations = c.notebook.annotations || [];
  const bookmarkedOnlyDocs = c.dossier.filter(
    (d) =>
      c.notebook.bookmarkedEvidenceIds.includes(d.evidenceId) &&
      !annotations.some((an) => an.evidenceId === d.evidenceId)
  );
  const totalPinnedCount = annotations.length + bookmarkedOnlyDocs.length;

  const allLiveNotes: LiveWitnessNoteEntry[] = c.notebook.liveWitnessNotes || [];
  const witnessLiveNotes = allLiveNotes.filter((n) => n.characterId === targetChar.characterId);
  const freeformText = c.notebook.witnessFreeformScratchpad?.[targetChar.characterId] || '';

  const peekingDoc = peekingEvidenceId
    ? c.dossier.find((d) => d.evidenceId === peekingEvidenceId) || null
    : null;

  return `
    <section
      id="interview-scratchpad-card"
      class="interview-scratchpad-shell"
      aria-label="Private Counsel Interview Preparation Scratchpad"
    >
      <div class="scratchpad-header-bar">
        <div style="display:flex;align-items:center;gap:0.38rem;flex-wrap:wrap;min-width:0;">
          <span style="font-family:var(--font-serif);font-weight:700;font-size:1rem;color:var(--accent-brass-strong);">
            🗒 Counsel Interview Pad
          </span>
          <span class="badge badge-brass" title="Never visible to witnesses, Opposing Counsel, or the Judge">PRIVATE</span>
          <span class="badge" data-testid="scratchpad-q-progress">
            ✓ ${askedCount}/${witnessQuestions.length} Qs
          </span>
          <span class="badge">📌 ${annotations.length} Notes</span>
          ${
            syncStatusLabel === 'SAVING'
              ? `<span style="font-family:var(--font-mono);font-size:0.7rem;color:var(--accent-brass);">Saving…</span>`
              : syncStatusLabel === 'SAVED'
                ? `<span style="font-family:var(--font-mono);font-size:0.7rem;color:hsl(156,55%,72%);">Saved ✓</span>`
                : ''
          }
        </div>
        <button
          id="btn-toggle-scratchpad"
          type="button"
          class="btn btn-compact"
          style="min-height:36px;padding:0.25rem 0.65rem;font-size:0.78rem;"
          aria-expanded="${expanded ? 'true' : 'false'}"
        >
          ${expanded ? 'Hide Pad ▲' : 'Open Pad ▼'}
        </button>
      </div>

      ${
        !expanded
          ? ''
          : `
        <div class="scratchpad-mode-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected="${activeSubTab === 'QUESTIONS' ? 'true' : 'false'}"
            class="scratchpad-mode-btn ${activeSubTab === 'QUESTIONS' ? 'active' : ''}"
            data-scratchpad-tab="QUESTIONS"
          >
            <span>Prepared Qs</span>
            <span style="font-size:0.67rem;opacity:0.86;">${askedCount}/${witnessQuestions.length} ticked</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="${activeSubTab === 'PINNED' ? 'true' : 'false'}"
            class="scratchpad-mode-btn ${activeSubTab === 'PINNED' ? 'active' : ''}"
            data-scratchpad-tab="PINNED"
          >
            <span>Pinned Evidence</span>
            <span style="font-size:0.67rem;opacity:0.86;">${annotations.length} notes${bookmarkedOnlyDocs.length ? ` + ${bookmarkedOnlyDocs.length} ★` : ''}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="${activeSubTab === 'LIVE_NOTES' ? 'true' : 'false'}"
            class="scratchpad-mode-btn ${activeSubTab === 'LIVE_NOTES' ? 'active' : ''}"
            data-scratchpad-tab="LIVE_NOTES"
          >
            <span>Live Notes</span>
            <span style="font-size:0.67rem;opacity:0.86;">${allLiveNotes.length} jotted</span>
          </button>
        </div>

        <div id="interview-scratchpad-scroll" class="scratchpad-body">
          ${
            peekingDoc
              ? renderInlineExhibitWordingCard(peekingDoc, peekingPageNumber, liveCallOpen)
              : ''
          }

          ${
            activeSubTab === 'QUESTIONS'
              ? renderPreparedQuestionsPane({
                  caseData: c,
                  callableCast,
                  activeInterviewCharacter,
                  targetChar,
                  allQuestions,
                  witnessQuestions,
                  draftQuestionText,
                  draftQuestionExhibitId,
                  editingQuestionId,
                  editingQuestionText,
                  peekingEvidenceId,
                  liveCallOpen,
                })
              : activeSubTab === 'PINNED'
                ? renderPinnedEvidencePane({
                    caseData: c,
                    annotations,
                    bookmarkedOnlyDocs,
                    totalPinnedCount,
                    pinFilterQuery,
                    peekingEvidenceId,
                    liveCallOpen,
                  })
                : renderLiveNotesPane({
                    caseData: c,
                    targetChar,
                    allLiveNotes,
                    witnessLiveNotes,
                    freeformText,
                    liveNoteDraftText,
                    liveNoteExhibitId,
                    liveNoteIsContradiction,
                    liveNotesFilterMode,
                    peekingEvidenceId,
                  })
          }
        </div>
      `
      }
    </section>
  `;
}

function renderPreparedQuestionsPane(params: {
  caseData: CasePublic;
  callableCast: CharacterPublicProfile[];
  activeInterviewCharacter: CharacterPublicProfile;
  targetChar: CharacterPublicProfile;
  allQuestions: WitnessPrepQuestion[];
  witnessQuestions: WitnessPrepQuestion[];
  draftQuestionText: string;
  draftQuestionExhibitId: string;
  editingQuestionId: string | null;
  editingQuestionText: string;
  peekingEvidenceId: string | null;
  liveCallOpen: boolean;
}): string {
  const {
    caseData: c,
    callableCast,
    activeInterviewCharacter,
    targetChar,
    allQuestions,
    witnessQuestions,
    draftQuestionText,
    draftQuestionExhibitId,
    editingQuestionId,
    editingQuestionText,
    peekingEvidenceId,
    liveCallOpen,
  } = params;

  return `
    <div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem;">
        <div style="font-family:var(--font-mono);font-size:0.71rem;color:var(--text-muted);">
          QUESTION SHEET BY WITNESS ${liveCallOpen ? '(SWITCHING SHEET KEEPS MIC &amp; AVATAR LIVE)' : ''}
        </div>
        <button
          type="button"
          class="btn-copy-chip"
          data-copy-q-sheet="${esc(targetChar.characterId)}"
          title="Copy ${esc(targetChar.fullName)} question sheet"
        >
          📋 Copy Q Sheet
        </button>
      </div>
      <div class="chip-scroll-row" style="margin-bottom:0.55rem;">
        ${callableCast
          .map((m) => {
            const qs = allQuestions.filter((q) => q.characterId === m.characterId);
            const done = qs.filter((q) => q.asked).length;
            const isSheetActive = m.characterId === targetChar.characterId;
            const isOnMic = liveCallOpen && m.characterId === activeInterviewCharacter.characterId;
            return `
              <button
                type="button"
                class="filter-chip ${isSheetActive ? 'active' : ''}"
                data-scratchpad-char="${esc(m.characterId)}"
              >
                ${isOnMic ? '🎙 ' : ''}${esc(m.fullName)} (${done}/${qs.length})
              </button>
            `;
          })
          .join('')}
      </div>

      <form id="form-scratchpad-add-q" style="margin-bottom:0.65rem;">
        <textarea
          id="input-scratchpad-question"
          class="textarea-field"
          rows="2"
          style="min-height:60px;padding:0.5rem 0.65rem;font-size:0.88rem;"
          placeholder="Prepare question for ${esc(targetChar.fullName)}… (Paste multiple lines to add a list at once)"
        >${esc(draftQuestionText)}</textarea>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;margin-top:0.38rem;">
          <select
            id="sel-scratchpad-q-exhibit"
            class="select-field"
            style="flex:1;min-width:145px;min-height:38px;padding:0.25rem 0.5rem;font-size:0.8rem;"
            aria-label="Optional linked exhibit for prepared question"
          >
            <option value="">Optional: Link Exhibit…</option>
            ${c.dossier
              .map(
                (d) =>
                  `<option value="${esc(d.evidenceId)}" ${
                    draftQuestionExhibitId === d.evidenceId ? 'selected' : ''
                  }>${esc(d.evidenceId)}: ${esc(d.title.slice(0, 28))}</option>`
              )
              .join('')}
          </select>
          <button
            id="btn-scratchpad-add-q"
            type="submit"
            class="btn btn-brass btn-compact"
            style="min-height:38px;padding:0.3rem 0.8rem;"
          >
            + Save Question
          </button>
        </div>
      </form>

      <div data-testid="scratchpad-question-list">
        ${
          witnessQuestions.length === 0
            ? `<div style="padding:0.6rem;border-radius:var(--radius-sm);background:rgba(255,255,255,0.03);font-size:0.84rem;color:var(--text-muted);">
                No prepared questions saved for <strong>${esc(targetChar.fullName)}</strong> yet. Add questions above and tick them off as you interrogate.
               </div>`
            : witnessQuestions
                .map((q, idx) => {
                  const linkedDoc = q.linkedEvidenceId
                    ? c.dossier.find((d) => d.evidenceId === q.linkedEvidenceId)
                    : undefined;
                  const isEditing = editingQuestionId === q.questionId;
                  const isPeeking = Boolean(linkedDoc && peekingEvidenceId === linkedDoc.evidenceId);

                  return `
                    <div class="scratchpad-q-row ${q.asked ? 'asked' : ''}" data-question-id="${esc(q.questionId)}">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked="${q.asked ? 'true' : 'false'}"
                        aria-label="Mark question ${idx + 1} as ${q.asked ? 'unasked' : 'asked'}"
                        class="scratchpad-tick-btn ${q.asked ? 'checked' : ''}"
                        data-toggle-prep-q="${esc(q.questionId)}"
                      >✓</button>

                      <div style="flex:1;min-width:0;">
                        ${
                          isEditing
                            ? `
                              <div style="display:flex;flex-direction:column;gap:0.35rem;">
                                <textarea
                                  id="input-scratchpad-edit-q"
                                  class="textarea-field"
                                  rows="2"
                                  style="min-height:56px;padding:0.45rem;font-size:0.87rem;"
                                >${esc(editingQuestionText)}</textarea>
                                <div style="display:flex;gap:0.35rem;">
                                  <button type="button" class="btn btn-brass btn-compact" style="min-height:30px;padding:0.15rem 0.6rem;font-size:0.75rem;" data-save-edit-q="${esc(q.questionId)}">Save</button>
                                  <button type="button" class="btn btn-compact" style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.75rem;" data-cancel-edit-q="1">Cancel</button>
                                </div>
                              </div>
                            `
                            : `
                              <div class="scratchpad-q-text">${esc(q.questionText)}</div>
                              <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.35rem;margin-top:0.32rem;">
                                <div style="display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap;">
                                  ${
                                    q.asked
                                      ? `<span class="badge badge-admitted" style="font-size:0.66rem;padding:0.1rem 0.4rem;">Asked ✓</span>`
                                      : `<span style="font-family:var(--font-mono);font-size:0.69rem;color:var(--text-muted);">Q${idx + 1}</span>`
                                  }
                                  ${
                                    linkedDoc
                                      ? `
                                        <button
                                          type="button"
                                          class="badge badge-brass"
                                          style="cursor:pointer;font-size:0.7rem;"
                                          data-peek-exhibit="${esc(linkedDoc.evidenceId)}"
                                          title="${esc(linkedDoc.title)}"
                                        >
                                          ${isPeeking ? '▾ Hide' : '👁 Wording:'} ${esc(linkedDoc.evidenceId)}
                                        </button>
                                        <button
                                          type="button"
                                          class="badge"
                                          style="cursor:pointer;font-size:0.69rem;"
                                          data-show-witness="${esc(linkedDoc.evidenceId)}"
                                        >
                                          Lectern ↗
                                        </button>
                                      `
                                      : ''
                                  }
                                </div>
                                <div style="display:flex;gap:0.25rem;">
                                  <button
                                    type="button"
                                    class="btn btn-compact"
                                    style="min-height:26px;padding:0.08rem 0.42rem;font-size:0.72rem;"
                                    data-start-edit-q="${esc(q.questionId)}"
                                    aria-label="Edit question"
                                  >✎</button>
                                  <button
                                    type="button"
                                    class="btn btn-compact"
                                    style="min-height:26px;padding:0.08rem 0.42rem;font-size:0.72rem;"
                                    data-delete-prep-q="${esc(q.questionId)}"
                                    aria-label="Delete question"
                                  >✕</button>
                                </div>
                              </div>
                            `
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function renderPinnedEvidencePane(params: {
  caseData: CasePublic;
  annotations: CasePublic['notebook']['annotations'];
  bookmarkedOnlyDocs: EvidenceItemPublic[];
  totalPinnedCount: number;
  pinFilterQuery: string;
  peekingEvidenceId: string | null;
  liveCallOpen: boolean;
}): string {
  const {
    caseData: c,
    annotations,
    bookmarkedOnlyDocs,
    totalPinnedCount,
    pinFilterQuery,
    peekingEvidenceId,
    liveCallOpen,
  } = params;

  const q = pinFilterQuery.trim().toLowerCase();
  const filteredAnnotations = q
    ? annotations.filter((an) => {
        const doc = c.dossier.find((d) => d.evidenceId === an.evidenceId);
        const hay = `${an.evidenceId} ${an.argumentTag || ''} ${an.noteText} ${an.quoteText || ''} ${doc?.title || ''} ${doc?.documentDate || ''}`.toLowerCase();
        return hay.includes(q);
      })
    : annotations;

  const filteredBookmarks = q
    ? bookmarkedOnlyDocs.filter((d) =>
        `${d.evidenceId} ${d.title} ${d.documentDate} ${d.summary}`.toLowerCase().includes(q)
      )
    : bookmarkedOnlyDocs;

  return `
    <div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.5rem;">
        <span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--text-muted);">
          PINNED CLUES, TIMESTAMPS &amp; INLINE VERBATIM WORDING (${totalPinnedCount})
        </span>
        <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
          <button
            type="button"
            class="btn-copy-chip"
            data-copy-all-pins="1"
            title="Copy all pinned evidence notes"
          >
            📋 Copy Pins
          </button>
          <input
            id="input-scratchpad-pin-filter"
            class="input-field"
            type="search"
            style="max-width:170px;min-height:32px;padding:0.2rem 0.5rem;font-size:0.79rem;"
            placeholder="Filter DOC, time…"
            value="${esc(pinFilterQuery)}"
          />
        </div>
      </div>

      ${
        filteredAnnotations.length === 0 && filteredBookmarks.length === 0
          ? `<div style="padding:0.65rem;border-radius:var(--radius-sm);background:rgba(255,255,255,0.03);font-size:0.84rem;color:var(--text-muted);">
              ${
                q
                  ? 'No pinned notes match that filter.'
                  : 'No pinned notes yet. Pin notes on any Dossier exhibit to reference them here mid-interview.'
              }
             </div>`
          : `
            <div data-testid="scratchpad-pinned-notes-list">
              ${filteredAnnotations
                .map((an) => {
                  const doc = c.dossier.find((d) => d.evidenceId === an.evidenceId);
                  const isPeeking = peekingEvidenceId === an.evidenceId;
                  return `
                    <div class="scratchpad-pin-card" data-pin-annotation-id="${esc(an.annotationId)}">
                      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.35rem;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
                          <span class="badge badge-brass">${esc(an.evidenceId)}</span>
                          ${
                            an.argumentTag
                              ? `<span class="badge" style="font-size:0.68rem;">${esc(an.argumentTag)}</span>`
                              : ''
                          }
                        </div>
                        <div style="display:flex;align-items:center;gap:0.35rem;">
                          ${
                            doc?.documentDate
                              ? `<span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);">🕒 ${esc(doc.documentDate)}</span>`
                              : ''
                          }
                          <button
                            type="button"
                            class="btn-copy-chip"
                            style="min-height:24px;padding:0.08rem 0.42rem;font-size:0.68rem;"
                            data-copy-pin="${esc(an.annotationId)}"
                            title="Copy this pinned note"
                          >
                            📋 Copy
                          </button>
                        </div>
                      </div>

                      ${
                        doc
                          ? `<div style="font-size:0.81rem;color:var(--text-secondary);margin-top:0.2rem;font-weight:600;">${esc(doc.title)}</div>`
                          : ''
                      }

                      ${
                        an.quoteText
                          ? `<blockquote style="margin:0.3rem 0;padding:0.3rem 0.5rem;background:rgba(255,255,255,0.04);border-left:2px solid var(--border-strong);font-size:0.81rem;font-style:italic;color:var(--text-secondary);">“${esc(an.quoteText)}”</blockquote>`
                          : ''
                      }

                      <div style="font-size:0.9rem;color:var(--text-primary);margin-top:0.28rem;line-height:1.4;white-space:pre-wrap;">${esc(an.noteText)}</div>

                      <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.45rem;">
                        ${
                          doc
                            ? `
                              <button
                                type="button"
                                class="btn btn-compact"
                                style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.74rem;"
                                data-peek-exhibit="${esc(an.evidenceId)}"
                              >
                                ${isPeeking ? '▾ Hide Wording' : '👁 Exact Wording & Timestamps'}
                              </button>
                              <button
                                type="button"
                                class="btn btn-compact"
                                style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.74rem;"
                                data-show-witness="${esc(an.evidenceId)}"
                              >
                                ${liveCallOpen ? 'Put on Lectern' : 'Select Exhibit'}
                              </button>
                            `
                            : ''
                        }
                        <button
                          type="button"
                          class="btn btn-brass btn-compact"
                          style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.74rem;"
                          data-question-from-pin="${esc(an.annotationId)}"
                        >
                          + Prep Question
                        </button>
                      </div>
                    </div>
                  `;
                })
                .join('')}

              ${filteredBookmarks
                .map((doc) => {
                  const isPeeking = peekingEvidenceId === doc.evidenceId;
                  return `
                    <div class="scratchpad-pin-card" style="border-left-color:var(--border-strong);">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;flex-wrap:wrap;">
                        <div>
                          <span class="badge">★ ${esc(doc.evidenceId)}</span>
                          <strong style="font-size:0.85rem;margin-left:0.3rem;">${esc(doc.title)}</strong>
                        </div>
                        <span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);">🕒 ${esc(doc.documentDate)}</span>
                      </div>
                      <div style="font-size:0.83rem;color:var(--text-secondary);margin-top:0.25rem;">${esc(doc.summary)}</div>
                      <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.4rem;">
                        <button
                          type="button"
                          class="btn btn-compact"
                          style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.74rem;"
                          data-peek-exhibit="${esc(doc.evidenceId)}"
                        >
                          ${isPeeking ? '▾ Hide Wording' : '👁 Exact Wording & Timestamps'}
                        </button>
                        <button
                          type="button"
                          class="btn btn-compact"
                          style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.74rem;"
                          data-show-witness="${esc(doc.evidenceId)}"
                        >
                          ${liveCallOpen ? 'Put on Lectern' : 'Select Exhibit'}
                        </button>
                        <button
                          type="button"
                          class="btn-copy-chip"
                          data-copy-doc="${esc(doc.evidenceId)}"
                        >
                          📋 Copy Doc
                        </button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
      }
    </div>
  `;
}

function renderLiveNotesPane(params: {
  caseData: CasePublic;
  targetChar: CharacterPublicProfile;
  allLiveNotes: LiveWitnessNoteEntry[];
  witnessLiveNotes: LiveWitnessNoteEntry[];
  freeformText: string;
  liveNoteDraftText: string;
  liveNoteExhibitId: string;
  liveNoteIsContradiction: boolean;
  liveNotesFilterMode: 'CURRENT_WITNESS' | 'ALL_WITNESSES';
  peekingEvidenceId: string | null;
}): string {
  const {
    caseData: c,
    targetChar,
    allLiveNotes,
    witnessLiveNotes,
    freeformText,
    liveNoteDraftText,
    liveNoteExhibitId,
    liveNoteIsContradiction,
    liveNotesFilterMode,
    peekingEvidenceId,
  } = params;

  const displayedNotes =
    liveNotesFilterMode === 'CURRENT_WITNESS' ? witnessLiveNotes : allLiveNotes;

  return `
    <div>
      <form id="form-scratchpad-live-note" style="margin-bottom:0.7rem;">
        <label for="input-scratchpad-live-note" style="display:block;font-family:var(--font-mono);font-size:0.71rem;color:var(--text-muted);margin-bottom:0.25rem;">
          JOT LIVE ADMISSION OR CONTRADICTION · ${esc(targetChar.fullName.toUpperCase())}
        </label>
        <textarea
          id="input-scratchpad-live-note"
          class="textarea-field"
          rows="2"
          style="min-height:58px;padding:0.5rem 0.65rem;font-size:0.88rem;"
          placeholder="e.g. Just admitted checking the terminal at 21:40 — clashes with DOC-102!"
        >${esc(liveNoteDraftText)}</textarea>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex-wrap:wrap;margin-top:0.38rem;">
          <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;flex:1;">
            <select
              id="sel-scratchpad-live-exhibit"
              class="select-field"
              style="width:auto;max-width:175px;min-height:36px;padding:0.2rem 0.45rem;font-size:0.78rem;"
              aria-label="Optional linked exhibit for live note"
            >
              <option value="">Optional: Exhibit…</option>
              ${c.dossier
                .map(
                  (d) =>
                    `<option value="${esc(d.evidenceId)}" ${
                      liveNoteExhibitId === d.evidenceId ? 'selected' : ''
                    }>${esc(d.evidenceId)}: ${esc(d.title.slice(0, 22))}</option>`
                )
                .join('')}
            </select>
            <label style="display:inline-flex;align-items:center;gap:0.3rem;font-size:0.79rem;cursor:pointer;">
              <input id="chk-live-note-contradiction" type="checkbox" ${liveNoteIsContradiction ? 'checked' : ''} />
              <span>⚠ Contradiction</span>
            </label>
          </div>
          <button
            id="btn-scratchpad-add-livenote"
            type="submit"
            class="btn btn-brass btn-compact"
            style="min-height:36px;padding:0.25rem 0.75rem;"
          >
            + Jot Note
          </button>
        </div>
      </form>

      <div style="margin-bottom:0.7rem;">
        <label for="textarea-witness-freeform" style="display:flex;justify-content:space-between;align-items:center;font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);margin-bottom:0.22rem;">
          <span>CONTINUOUS ROUGH PAD (${esc(targetChar.fullName)})</span>
          <span>Auto-saves quietly</span>
        </label>
        <textarea
          id="textarea-witness-freeform"
          data-freeform-char="${esc(targetChar.characterId)}"
          class="textarea-field"
          rows="2"
          style="min-height:60px;padding:0.48rem 0.65rem;font-size:0.86rem;"
          placeholder="Continuous rough jottings while listening…"
        >${esc(freeformText)}</textarea>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.4rem;">
        <span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--text-muted);">
          LOGGED LIVE OBSERVATIONS (${displayedNotes.length})
        </span>
        <div style="display:flex;gap:0.3rem;align-items:center;flex-wrap:wrap;">
          <button
            type="button"
            class="btn-copy-chip"
            data-copy-live-notes="1"
            title="Copy live observations and rough pad"
          >
            📋 Copy Notes
          </button>
          <button
            type="button"
            class="filter-chip ${liveNotesFilterMode === 'CURRENT_WITNESS' ? 'active' : ''}"
            style="min-height:28px;padding:0.12rem 0.5rem;font-size:0.72rem;"
            data-livenotes-scope="CURRENT_WITNESS"
          >${esc(targetChar.fullName)} (${witnessLiveNotes.length})</button>
          <button
            type="button"
            class="filter-chip ${liveNotesFilterMode === 'ALL_WITNESSES' ? 'active' : ''}"
            style="min-height:28px;padding:0.12rem 0.5rem;font-size:0.72rem;"
            data-livenotes-scope="ALL_WITNESSES"
          >All (${allLiveNotes.length})</button>
        </div>
      </div>

      <div data-testid="scratchpad-live-notes-list">
        ${
          displayedNotes.length === 0
            ? `<div style="padding:0.55rem;border-radius:var(--radius-sm);background:rgba(255,255,255,0.03);font-size:0.83rem;color:var(--text-muted);">
                No timestamped live observations jotted yet.
               </div>`
            : displayedNotes
                .slice()
                .reverse()
                .map((n) => {
                  const timeStr = (() => {
                    try {
                      return new Date(n.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      });
                    } catch {
                      return '';
                    }
                  })();
                  const isPeeking = Boolean(
                    n.linkedEvidenceId && peekingEvidenceId === n.linkedEvidenceId
                  );
                  return `
                    <div class="scratchpad-live-note-card ${n.flaggedAsContradiction ? 'contradiction' : ''}" data-live-note-id="${esc(n.noteId)}">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;flex-wrap:wrap;font-family:var(--font-mono);font-size:0.7rem;color:var(--text-secondary);">
                        <div>
                          <strong>${esc(n.characterName)}</strong> · ${esc(n.stageLabel)} ${timeStr ? `· ${esc(timeStr)}` : ''}
                          ${n.flaggedAsContradiction ? `<span class="badge badge-crimson" style="margin-left:0.25rem;font-size:0.65rem;">⚠ CONTRADICTION</span>` : ''}
                        </div>
                        <button
                          type="button"
                          class="btn btn-compact"
                          style="min-height:24px;padding:0.05rem 0.38rem;font-size:0.7rem;"
                          data-delete-live-note="${esc(n.noteId)}"
                          aria-label="Delete live note"
                        >✕</button>
                      </div>
                      <div style="font-size:0.89rem;margin-top:0.25rem;white-space:pre-wrap;">${esc(n.text)}</div>
                      <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.38rem;">
                        ${
                          n.linkedEvidenceId
                            ? `<button
                                type="button"
                                class="badge badge-brass"
                                style="cursor:pointer;font-size:0.7rem;"
                                data-peek-exhibit="${esc(n.linkedEvidenceId)}"
                              >${isPeeking ? '▾ Hide' : '👁 Wording:'} ${esc(n.linkedEvidenceId)}</button>`
                            : ''
                        }
                        <button
                          type="button"
                          class="btn btn-compact"
                          style="min-height:26px;padding:0.1rem 0.48rem;font-size:0.72rem;"
                          data-question-from-livenote="${esc(n.noteId)}"
                        >+ Follow-Up Q</button>
                        ${
                          n.linkedEvidenceId
                            ? `<button
                                type="button"
                                class="btn btn-compact"
                                style="min-height:26px;padding:0.1rem 0.48rem;font-size:0.72rem;"
                                data-promote-livenote-pin="${esc(n.noteId)}"
                              >📌 Pin to ${esc(n.linkedEvidenceId)}</button>`
                            : ''
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}
