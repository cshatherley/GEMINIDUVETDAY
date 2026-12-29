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

import {
  deriveEffectiveTrialState,
  type CasePublic,
  type CharacterPublicProfile,
  type EvidenceItemPublic,
  type LiveWitnessNoteEntry,
  type WitnessPrepQuestion,
  type WitnessQuestionScope,
} from '../src/shared/types.js';

export type ScratchpadSubTab = 'QUESTIONS' | 'PINNED' | 'LIVE_NOTES';

function esc(s: string | number | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function describeExhibitCourtStatus(
  doc: EvidenceItemPublic,
  c: CasePublic,
  shownExhibitInCall: string | null = null
): {
  label: string;
  shortLabel: string;
  badgeClass: string;
  isShownToWitness: boolean;
  hasActiveWitnessSeenIt: boolean;
  activeWitnessSeenNote: string;
  isAdmitted: boolean;
  isExcluded: boolean;
} {
  const eff = deriveEffectiveTrialState(c);
  const shownSet = new Set<string>(eff.state.shownInCourtEvidenceIds || []);
  for (const u of c.courtTranscript) {
    if (!u.struckFromRecord) {
      for (const eid of u.referencedEvidenceIds || []) shownSet.add(eid);
    }
  }

  const activeWitness = c.activeWitnessId
    ? c.cast.find((m) => m.characterId === c.activeWitnessId) || null
    : null;
  const activeWitnessSurname = activeWitness
    ? activeWitness.fullName.trim().split(/\s+/).slice(-1)[0] || activeWitness.fullName
    : null;

  const activeWitnessSeenList = c.activeWitnessId
    ? eff.state.witnessSeenEvidenceIdsByChar?.[c.activeWitnessId] || []
    : [];
  const hasActiveWitnessSeenIt = activeWitness
    ? shownExhibitInCall === doc.evidenceId || activeWitnessSeenList.includes(doc.evidenceId)
    : false;
  const activeWitnessSeenNote = activeWitness
    ? hasActiveWitnessSeenIt
      ? `Seen by ${activeWitnessSurname} ✓`
      : `Not shown to ${activeWitnessSurname}`
    : '';

  const isShownToWitness = activeWitness
    ? hasActiveWitnessSeenIt
    : shownExhibitInCall === doc.evidenceId || shownSet.has(doc.evidenceId);

  if (doc.exhibitStatus === 'ADMITTED') {
    const witnessSuffix = activeWitness
      ? hasActiveWitnessSeenIt
        ? ` · SEEN BY ${activeWitnessSurname!.toUpperCase()}`
        : ` · ${activeWitnessSurname!.toUpperCase()} HAS NOT SEEN`
      : '';
    return {
      label: `✓ ADMITTED COURT EVIDENCE${witnessSuffix}`,
      shortLabel: activeWitness
        ? hasActiveWitnessSeenIt
          ? `✓ ADMITTED · SEEN`
          : `✓ ADMITTED · UNSEEN BY WITNESS`
        : '✓ ADMITTED',
      badgeClass: 'badge-admitted',
      isShownToWitness,
      hasActiveWitnessSeenIt,
      activeWitnessSeenNote,
      isAdmitted: true,
      isExcluded: false,
    };
  }
  if (doc.exhibitStatus === 'EXCLUDED') {
    return {
      label: '✕ REFUSED / EXCLUDED',
      shortLabel: '✕ EXCLUDED',
      badgeClass: 'badge-excluded',
      isShownToWitness,
      hasActiveWitnessSeenIt,
      activeWitnessSeenNote,
      isAdmitted: false,
      isExcluded: true,
    };
  }
  if (doc.receivedStage === 'PRE_TRIAL_INTERVIEW' || doc.category === 'INTERVIEW_TRANSCRIPTS') {
    if (shownSet.has(doc.evidenceId) || hasActiveWitnessSeenIt) {
      return {
        label: '👁 SHOWN IN COURT (NOT ADMITTED)',
        shortLabel: '👁 SHOWN (UNADMITTED)',
        badgeClass: 'badge-brass',
        isShownToWitness: true,
        hasActiveWitnessSeenIt,
        activeWitnessSeenNote,
        isAdmitted: false,
        isExcluded: false,
      };
    }
    return {
      label: '🔒 PRIVATE CHAMBERS RECORD',
      shortLabel: '🔒 PRIVATE CHAMBERS',
      badgeClass: '',
      isShownToWitness: false,
      hasActiveWitnessSeenIt: false,
      activeWitnessSeenNote,
      isAdmitted: false,
      isExcluded: false,
    };
  }
  if (isShownToWitness) {
    return {
      label: activeWitness
        ? `👁 SHOWN TO ${activeWitnessSurname!.toUpperCase()} (NOT ADMITTED)`
        : '👁 SHOWN TO WITNESS (NOT ADMITTED)',
      shortLabel: '👁 SHOWN (UNADMITTED)',
      badgeClass: 'badge-brass',
      isShownToWitness: true,
      hasActiveWitnessSeenIt,
      activeWitnessSeenNote,
      isAdmitted: false,
      isExcluded: false,
    };
  }
  return {
    label: activeWitness
      ? `IN DOSSIER (NOT ADMITTED · NOT SHOWN TO ${activeWitnessSurname!.toUpperCase()})`
      : 'IN DOSSIER (NOT ADMITTED)',
    shortLabel: 'NOT ADMITTED',
    badgeClass: '',
    isShownToWitness: false,
    hasActiveWitnessSeenIt: false,
    activeWitnessSeenNote,
    isAdmitted: false,
    isExcluded: false,
  };
}

function renderInlineExhibitWordingCard(
  c: CasePublic,
  doc: EvidenceItemPublic,
  selectedPage: number,
  liveCallOpen: boolean,
  canShowNow: boolean,
  canTenderNow: boolean,
  shownExhibitInCall: string | null
): string {
  const totalPages = Math.max(1, doc.pages.length);
  const pageNum = Math.max(1, Math.min(totalPages, selectedPage));
  const pageObj = doc.pages[pageNum - 1] || doc.pages[0];
  const st = describeExhibitCourtStatus(doc, c, shownExhibitInCall);

  return `
    <div id="inline-exhibit-peek-scroll" class="scratchpad-exhibit-peek" data-testid="scratchpad-exhibit-peek">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem;">
        <div>
          <span style="font-family:var(--font-mono);font-size:0.74rem;font-weight:700;letter-spacing:0.04em;">
            ${esc(doc.evidenceId)} · ${esc(st.label)}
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
        <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
          <button
            type="button"
            class="btn btn-brass btn-compact"
            style="min-height:30px;padding:0.18rem 0.6rem;font-size:0.74rem;"
            data-show-witness="${esc(doc.evidenceId)}"
            ${!canShowNow ? 'disabled' : ''}
          >
            👁 ${liveCallOpen ? `Show Witness (${esc(doc.evidenceId)})` : `Show Witness`}
          </button>
          ${
            st.isAdmitted
              ? `<span class="badge badge-admitted" style="font-size:0.72rem;">✓ Admitted</span>`
              : canTenderNow
                ? `<button
                    type="button"
                    class="btn btn-verdigris btn-compact"
                    style="min-height:30px;padding:0.18rem 0.6rem;font-size:0.74rem;"
                    data-tender-doc="${esc(doc.evidenceId)}"
                  >⚖ Tender Exhibit</button>`
                : ''
          }
        </div>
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
  questionScope: WitnessQuestionScope;
  hideFinishedQuestions: boolean;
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
  canShowExhibitNow: boolean;
  canTenderExhibitNow: boolean;
  shownExhibitInCall: string | null;
}): string {
  const {
    caseData: c,
    callableCast,
    activeInterviewCharacter,
    scratchpadCharacterId,
    expanded,
    activeSubTab,
    questionScope,
    hideFinishedQuestions,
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
    canShowExhibitNow,
    canTenderExhibitNow,
    shownExhibitInCall,
  } = params;

  const isPrepStage = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
  const targetChar =
    callableCast.find((m) => m.characterId === scratchpadCharacterId) || activeInterviewCharacter;

  const allQuestions: WitnessPrepQuestion[] = c.notebook.witnessQuestions || [];
  const witnessAllQuestions = allQuestions.filter((q) => q.characterId === targetChar.characterId);
  const witnessCourtQuestions = witnessAllQuestions.filter(
    (q) => (q.questionScope || 'INTERVIEW') === 'COURT'
  );
  const witnessInterviewQuestions = witnessAllQuestions.filter(
    (q) => (q.questionScope || 'INTERVIEW') === 'INTERVIEW'
  );
  const witnessQuestions =
    questionScope === 'COURT' ? witnessCourtQuestions : witnessInterviewQuestions;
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
      aria-label="Private Counsel Preparation Scratchpad"
    >
      <div class="scratchpad-header-bar">
        <div style="display:flex;align-items:center;gap:0.38rem;flex-wrap:wrap;min-width:0;">
          <span style="font-family:var(--font-serif);font-weight:700;font-size:1rem;color:var(--accent-brass-strong);">
            🗒 ${isPrepStage ? 'Counsel Interview Pad' : 'Counsel Courtroom Pad'}
          </span>
          <span class="badge badge-brass" title="Never visible to witnesses, Opposing Counsel, or the Judge">PRIVATE</span>
          <span class="badge" data-testid="scratchpad-q-progress">
            ${questionScope === 'COURT' ? '⚖ Court' : '🗂 Intv'} ${askedCount}/${witnessQuestions.length}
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
            <span>${questionScope === 'COURT' ? 'Court Qs' : 'Interview Qs'}</span>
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
              ? renderInlineExhibitWordingCard(
                  c,
                  peekingDoc,
                  peekingPageNumber,
                  liveCallOpen,
                  canShowExhibitNow,
                  canTenderExhibitNow,
                  shownExhibitInCall
                )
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
                  witnessCourtQuestions,
                  witnessInterviewQuestions,
                  questionScope,
                  hideFinishedQuestions,
                  draftQuestionText,
                  draftQuestionExhibitId,
                  editingQuestionId,
                  editingQuestionText,
                  peekingEvidenceId,
                  liveCallOpen,
                  canShowExhibitNow,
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
  witnessCourtQuestions: WitnessPrepQuestion[];
  witnessInterviewQuestions: WitnessPrepQuestion[];
  questionScope: WitnessQuestionScope;
  hideFinishedQuestions: boolean;
  draftQuestionText: string;
  draftQuestionExhibitId: string;
  editingQuestionId: string | null;
  editingQuestionText: string;
  peekingEvidenceId: string | null;
  liveCallOpen: boolean;
  canShowExhibitNow: boolean;
}): string {
  const {
    caseData: c,
    callableCast,
    activeInterviewCharacter,
    targetChar,
    allQuestions,
    witnessQuestions,
    witnessCourtQuestions,
    witnessInterviewQuestions,
    questionScope,
    hideFinishedQuestions,
    draftQuestionText,
    draftQuestionExhibitId,
    editingQuestionId,
    editingQuestionText,
    peekingEvidenceId,
    liveCallOpen,
    canShowExhibitNow,
  } = params;

  const tickedOnActiveSheet = witnessQuestions.filter((q) => q.asked).length;
  const visibleQuestions = hideFinishedQuestions
    ? witnessQuestions.filter((q) => !q.asked)
    : witnessQuestions;
  const unaskedInterviewCount = witnessInterviewQuestions.filter((q) => !q.asked).length;

  return `
    <div>
      <!-- Stage 1D.1: Separate Court Question Sheet vs Pre-Trial Interview Sheet + Hide Ticked Toggle -->
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.45rem;">
        <div style="display:inline-flex;gap:0.3rem;flex-wrap:wrap;" role="group" aria-label="Question Sheet Type">
          <button
            type="button"
            data-testid="btn-q-scope-court"
            class="filter-chip ${questionScope === 'COURT' ? 'active' : ''}"
            data-scratchpad-q-scope="COURT"
            style="min-height:32px;padding:0.2rem 0.6rem;font-size:0.76rem;"
          >
            ⚖ Court Sheet (${witnessCourtQuestions.filter((q) => q.asked).length}/${witnessCourtQuestions.length})
          </button>
          <button
            type="button"
            data-testid="btn-q-scope-interview"
            class="filter-chip ${questionScope === 'INTERVIEW' ? 'active' : ''}"
            data-scratchpad-q-scope="INTERVIEW"
            style="min-height:32px;padding:0.2rem 0.6rem;font-size:0.76rem;"
          >
            🗂 Interview Sheet (${witnessInterviewQuestions.filter((q) => q.asked).length}/${witnessInterviewQuestions.length})
          </button>
        </div>
        <div style="display:inline-flex;gap:0.3rem;align-items:center;flex-wrap:wrap;">
          <button
            type="button"
            id="btn-toggle-hide-ticked"
            data-testid="btn-toggle-hide-ticked"
            class="filter-chip ${hideFinishedQuestions ? 'active' : ''}"
            style="min-height:28px;padding:0.15rem 0.5rem;font-size:0.72rem;"
            title="Hide or show ticked finished questions"
          >
            ${hideFinishedQuestions ? `👁 Show All (${witnessQuestions.length})` : `Hide Ticked (${tickedOnActiveSheet})`}
          </button>
          <button
            type="button"
            class="btn-copy-chip"
            data-copy-q-sheet="${esc(targetChar.characterId)}"
            data-copy-q-scope="${esc(questionScope)}"
            title="Copy ${esc(targetChar.fullName)} ${questionScope === 'COURT' ? 'Court' : 'Interview'} question sheet"
          >
            📋 Copy Sheet
          </button>
        </div>
      </div>

      <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);margin-bottom:0.3rem;">
        ${questionScope === 'COURT' ? 'COURT EXAMINATION SHEET BY WITNESS' : 'PRE-TRIAL INTERVIEW SHEET BY WITNESS'} ${liveCallOpen ? '(MIC &amp; AVATAR STAY LIVE)' : ''}
      </div>
      <div class="chip-scroll-row" style="margin-bottom:0.55rem;">
        ${callableCast
          .map((m) => {
            const qs = allQuestions.filter(
              (q) =>
                q.characterId === m.characterId &&
                (q.questionScope || 'INTERVIEW') === questionScope
            );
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
          placeholder="Prepare ${questionScope === 'COURT' ? 'Court examination' : 'Pre-Trial interview'} question for ${esc(targetChar.fullName)}… (Paste multiple lines to add a list)"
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
            + Save to ${questionScope === 'COURT' ? 'Court' : 'Interview'} Sheet
          </button>
        </div>
      </form>

      ${
        questionScope === 'COURT' && unaskedInterviewCount > 0
          ? `<div style="margin-bottom:0.55rem;">
              <button
                type="button"
                class="btn btn-compact"
                style="min-height:30px;padding:0.15rem 0.6rem;font-size:0.74rem;width:100%;"
                data-import-unasked-to-court="${esc(targetChar.characterId)}"
              >
                + Copy ${unaskedInterviewCount} Unasked Interview Question${unaskedInterviewCount === 1 ? '' : 's'} into Court Sheet (keeps Interview Sheet intact)
              </button>
             </div>`
          : ''
      }

      <div data-testid="scratchpad-question-list">
        ${
          witnessQuestions.length === 0
            ? `<div style="padding:0.6rem;border-radius:var(--radius-sm);background:rgba(255,255,255,0.03);font-size:0.84rem;color:var(--text-muted);">
                No ${questionScope === 'COURT' ? 'Court examination' : 'Pre-Trial interview'} questions saved for <strong>${esc(targetChar.fullName)}</strong> yet.${
                  questionScope === 'COURT' && witnessInterviewQuestions.length > 0
                    ? ` Your Pre-Trial Interview Sheet (${witnessInterviewQuestions.length} Qs) remains saved under <strong>🗂 Interview Sheet</strong>.`
                    : ' Add questions above and tick them off as you examine.'
                }
               </div>`
            : visibleQuestions.length === 0
              ? `<div style="padding:0.6rem;border-radius:var(--radius-sm);background:rgba(255,255,255,0.03);font-size:0.84rem;color:var(--text-muted);">
                  All ${witnessQuestions.length} question${witnessQuestions.length === 1 ? '' : 's'} on this sheet are ticked ✓ (${tickedOnActiveSheet} hidden). Tap <strong>Show All</strong> above to review them.
                 </div>`
              : visibleQuestions
                  .map((q) => {
                    const idx = witnessQuestions.findIndex((item) => item.questionId === q.questionId);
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
                                            ${!canShowExhibitNow ? 'disabled' : ''}
                                          >
                                            👁 Show Witness ↗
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
