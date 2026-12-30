/**
 * THE RECORD STANDS — Top-Down v3 Courtroom Floor Layout (Section D1)
 *
 * Mirrors the final v3 courtroom layout on desktop (>= 960px):
 *   1. Full-width top bar: JUDGE'S BENCH · COMMENTS & RULINGS + live status + Point of Order
 *   2. Upper 2-col row: THE WITNESS BOX (framed stock portrait) | CURRENT QUESTION (active Q&A / handover)
 *   3. Middle 2-col row: EVIDENCE & EXHIBITS (active exhibit + Inspect + Pinned Items) | COURT TRANSCRIPT (FULL HISTORY)
 *   4. Bottom 3-col floor: PROSECUTION (crimson) | QUESTION & ACTION CONSOLE (brass) | DEFENCE (navy)
 *      (Automatically swaps (YOU) vs (AI) labels when the player is Prosecution.)
 *
 * On mobile (< 960px), stacks cleanly in thumb-friendly portrait order with zero horizontal overflow.
 */

import type { CasePublic, CharacterPublicProfile, EvidenceItemPublic } from '../src/shared/types.js';
import { PORTRAIT_SILHOUETTE_SVG_DATA_URI, renderSvgIcon } from './assize-svg-art.js';

export interface CourtroomV3Slots {
  caseData: CasePublic;
  activeCharacter: CharacterPublicProfile;
  activeCharacterRoleLabel: string;
  judgeName: string;
  latestBenchComment: string;
  benchStatusLabel: string;
  liveMicActive: boolean;
  micMuted: boolean;
  isCharacterSpeaking?: boolean;
  currentQuestionHtml: string;
  actionConsoleHtml: string;
  transcriptHtml: string;
  featuredExhibit: EvidenceItemPublic | null;
  pinnedItems: Array<{
    id: string;
    label: string;
    detail: string;
    evidenceId?: string;
  }>;
  nextPreparedQuestion: {
    questionId: string;
    text: string;
    linkedEvidenceId?: string;
    remainingCount: number;
  } | null;
  privateCounts: {
    notes: number;
    interviewQuestions: number;
    courtQuestions: number;
    exhibits: number;
    admittedExhibits: number;
    openLeads?: number;
  };
  opponentCounselName: string;
  isOpponentTurn: boolean;
  esc: (value: string) => string;
}

export function renderCourtroomV3Layout(slots: CourtroomV3Slots): string {
  const {
    caseData: c,
    activeCharacter: char,
    activeCharacterRoleLabel,
    judgeName,
    latestBenchComment,
    benchStatusLabel,
    liveMicActive,
    micMuted,
    isCharacterSpeaking = false,
    currentQuestionHtml,
    actionConsoleHtml,
    transcriptHtml,
    featuredExhibit,
    pinnedItems,
    nextPreparedQuestion,
    privateCounts,
    opponentCounselName,
    isOpponentTurn,
    esc,
  } = slots;

  const playerIsProsecution = c.playerRole === 'PROSECUTION';
  const crownIsYou = playerIsProsecution;
  const defenceIsYou = !playerIsProsecution;
  const openLeadsCount =
    privateCounts.openLeads ??
    (c.investigativeLeads || []).filter((l) => l.status === 'OPEN').length;

  const renderPlayerBenchCard = (sideTitle: string, accentClass: 'crown' | 'defence') => {
    const isActiveTurn = !isOpponentTurn;
    return `
      <section class="courtroom-v3-bench-card courtroom-v3-bench-${accentClass} ${isActiveTurn ? 'active-turn' : ''}" data-testid="courtroom-v3-player-bench">
        <div class="courtroom-v3-panel-head">
          <span>${esc(sideTitle)} (YOU)</span>
          <span class="badge ${isActiveTurn ? 'badge-brass' : ''}" style="font-size:0.66rem;">
            ${isActiveTurn ? 'AT THE PODIUM' : 'SEATED'}
          </span>
        </div>

        <div class="courtroom-v3-next-q-box">
          <div class="courtroom-v3-mini-kicker">YOUR NEXT PREPARED QUESTION</div>
          ${
            nextPreparedQuestion
              ? `
                <label style="display:flex;align-items:flex-start;gap:0.45rem;cursor:pointer;font-size:0.84rem;line-height:1.4;color:var(--text-primary);">
                  <input type="checkbox" data-toggle-prep-q="${esc(nextPreparedQuestion.questionId)}" style="margin-top:0.2rem;width:16px;height:16px;accent-color:var(--accent-brass);flex-shrink:0;" />
                  <span>
                    “${esc(nextPreparedQuestion.text)}”
                    ${
                      nextPreparedQuestion.linkedEvidenceId
                        ? `<button type="button" class="badge badge-brass" style="margin-left:0.25rem;cursor:pointer;font-size:0.64rem;" data-peek-exhibit="${esc(nextPreparedQuestion.linkedEvidenceId)}">${renderSvgIcon('eye', 12)} ${esc(nextPreparedQuestion.linkedEvidenceId)}</button>`
                        : ''
                    }
                  </span>
                </label>
                <div style="font-size:0.71rem;color:var(--text-muted);margin-top:0.28rem;">
                  ${nextPreparedQuestion.remainingCount} prepared question${nextPreparedQuestion.remainingCount === 1 ? '' : 's'} remaining for ${esc(char.fullName)}
                </div>
              `
              : `
                <div style="font-size:0.8rem;color:var(--text-muted);">
                  No unticked court questions for ${esc(char.fullName)}. Add them in your Notebook or Court Sheet.
                </div>
              `
          }
        </div>

        <div class="courtroom-v3-quick-grid">
          <button type="button" class="courtroom-v3-quick-chip" data-tab="NOTEBOOK">
            <span>Private Notes</span>
            <strong>${privateCounts.notes}</strong>
          </button>
          <button type="button" class="courtroom-v3-quick-chip" data-tab="NOTEBOOK">
            <span>Court Sheet</span>
            <strong>${privateCounts.courtQuestions}</strong>
          </button>
          <button type="button" class="courtroom-v3-quick-chip" data-open-leads-drawer="1" data-testid="btn-courtroom-leads-drawer">
            <span>${renderSvgIcon('leads', 13)} Leads &amp; Clerk</span>
            <strong>${openLeadsCount}</strong>
          </button>
          <button type="button" class="courtroom-v3-quick-chip" data-tab="DOSSIER">
            <span>Exhibits</span>
            <strong>${privateCounts.admittedExhibits}/${privateCounts.exhibits}</strong>
          </button>
        </div>
      </section>
    `;
  };

  const renderOpponentBenchCard = (sideTitle: string, accentClass: 'crown' | 'defence') => {
    const isActiveTurn = isOpponentTurn;
    return `
      <section class="courtroom-v3-bench-card courtroom-v3-bench-${accentClass} ${isActiveTurn ? 'active-turn' : ''}" data-testid="courtroom-v3-opponent-bench">
        <div class="courtroom-v3-panel-head">
          <span>${esc(sideTitle)} (OPPOSING)</span>
          <span class="badge ${isActiveTurn ? 'badge-crimson' : ''}" style="font-size:0.66rem;">
            ${isActiveTurn ? 'EXAMINING' : 'SEATED'}
          </span>
        </div>
        <div style="font-family:var(--font-serif);font-size:1.05rem;font-weight:700;color:var(--text-primary);margin-bottom:0.25rem;">
          ${esc(opponentCounselName)}
        </div>
        <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.45;">
          ${
            isActiveTurn
              ? 'Opposing counsel currently holds the floor. Listen closely and raise an Objection or Point of Order whenever warranted.'
              : 'Opposing counsel is seated and monitoring your examination. Be ready for objections on leading or inadmissible questions.'
          }
        </div>
        <div style="margin-top:0.55rem;padding-top:0.45rem;border-top:1px solid rgba(255,255,255,0.08);font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);display:flex;justify-content:space-between;gap:0.4rem;">
          <span>Admitted Record</span>
          <strong>${privateCounts.admittedExhibits} exhibit${privateCounts.admittedExhibits === 1 ? '' : 's'}</strong>
        </div>
      </section>
    `;
  };

  const featuredExhibitStatusLabel = featuredExhibit
    ? featuredExhibit.exhibitStatus === 'ADMITTED'
      ? 'ADMITTED'
      : featuredExhibit.exhibitStatus === 'EXCLUDED'
        ? 'REFUSED'
        : featuredExhibit.exhibitStatus === 'MARKED_FOR_ID'
          ? 'SHOWN TO WITNESS'
          : featuredExhibit.exhibitStatus === 'CHALLENGED_PENDING'
            ? 'CHALLENGED'
            : 'IN BUNDLE'
    : '';

  return `
    <div class="courtroom-v3-shell" data-testid="courtroom-v3-shell">
      <!-- 1. TOP BAR: JUDGE'S BENCH · COMMENTS & RULINGS -->
      <section class="courtroom-v3-bench-bar" data-testid="courtroom-v3-judges-bench">
        <div class="courtroom-v3-bench-bar-left">
          <div class="courtroom-v3-panel-kicker">${renderSvgIcon('scales', 13)} JUDGE’S BENCH · ${esc(judgeName.toUpperCase())} · COMMENTS &amp; RULINGS</div>
          <div class="courtroom-v3-bench-comment">${esc(latestBenchComment)}</div>
        </div>
        <div class="courtroom-v3-bench-bar-right">
          <div class="courtroom-v3-bench-status">
            <span class="courtroom-v3-mini-kicker">CURRENT BENCH STATUS</span>
            <span class="badge ${liveMicActive && !micMuted ? 'badge-admitted' : 'badge-brass'}" style="font-size:0.73rem;">
              ${esc(benchStatusLabel)}
            </span>
          </div>
          <button type="button" id="btn-v3-point-of-order" class="btn btn-compact" data-open-point-of-order="1" style="min-height:36px;padding:0.25rem 0.65rem;font-size:0.76rem;">
            ${renderSvgIcon('scales', 14)} Point of Order
          </button>
        </div>
      </section>

      <!-- 2. UPPER ROW: THE WITNESS BOX | CURRENT QUESTION -->
      <div class="courtroom-v3-upper-grid">
        <section class="courtroom-v3-panel courtroom-v3-witness-box" data-testid="courtroom-v3-witness-box">
          <div class="courtroom-v3-panel-head">
            <span>THE WITNESS BOX</span>
            <span class="badge ${isCharacterSpeaking ? 'badge-brass' : liveMicActive && !micMuted ? 'badge-admitted' : ''}" style="font-size:0.68rem;">
              ${
                isCharacterSpeaking
                  ? 'SPEAKING'
                  : liveMicActive
                    ? micMuted
                      ? 'MIC MUTED'
                      : 'LIVE MICROPHONE'
                    : c.activeWitnessId === char.characterId
                      ? 'SWORN IN BOX'
                      : 'IN COURT'
              }
            </span>
          </div>

          <div class="courtroom-v3-portrait-frame ${isCharacterSpeaking ? 'is-speaking-highlight' : ''}">
            <img
              src="${esc(char.avatarConfig.fallbackPortraitUrl || PORTRAIT_SILHOUETTE_SVG_DATA_URI)}"
              alt="${esc(char.fullName)}"
              class="courtroom-v3-portrait-img"
              onerror="this.onerror=null;this.src='${PORTRAIT_SILHOUETTE_SVG_DATA_URI}';"
            />
            <div class="courtroom-v3-portrait-overlay">
              <div class="courtroom-v3-witness-name">${esc(char.fullName)}</div>
              <div class="courtroom-v3-witness-role">${esc(activeCharacterRoleLabel)} · ${esc(char.titleOrOccupation)}</div>
            </div>
          </div>
        </section>

        <section class="courtroom-v3-panel courtroom-v3-current-q" data-testid="courtroom-v3-current-question">
          <div class="courtroom-v3-panel-head">
            <span>CURRENT QUESTION &amp; EXCHANGE</span>
            <span class="badge badge-brass" style="font-size:0.68rem;">
              ${esc(c.currentStage === 'TRIAL_PROSECUTION_CASE' ? 'CROWN CASE' : 'DEFENCE CASE')}
            </span>
          </div>
          <div class="courtroom-v3-current-q-body">
            ${currentQuestionHtml}
          </div>
        </section>
      </div>

      <!-- 3. MIDDLE ROW: EVIDENCE & EXHIBITS | COURT TRANSCRIPT (FULL HISTORY) -->
      <div class="courtroom-v3-middle-grid">
        <section class="courtroom-v3-panel courtroom-v3-exhibits-panel" data-testid="courtroom-v3-exhibits">
          <div class="courtroom-v3-panel-head">
            <span>EVIDENCE &amp; EXHIBITS</span>
            ${
              featuredExhibit
                ? `<button type="button" class="btn btn-compact btn-brass" data-peek-exhibit="${esc(featuredExhibit.evidenceId)}" style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.72rem;">${renderSvgIcon('eye', 13)} Inspect Exhibit</button>`
                : `<button type="button" class="btn btn-compact" data-tab="DOSSIER" style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.72rem;">${renderSvgIcon('folder', 13)} Open Dossier</button>`
            }
          </div>

          ${
            featuredExhibit
              ? `
                <div class="courtroom-v3-featured-exhibit">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.3rem;">
                    <span class="badge badge-brass">${esc(featuredExhibit.evidenceId)}</span>
                    <span class="badge ${featuredExhibit.exhibitStatus === 'ADMITTED' ? 'badge-admitted' : featuredExhibit.exhibitStatus === 'EXCLUDED' ? 'badge-crimson' : ''}" style="font-size:0.66rem;">
                      ${esc(featuredExhibitStatusLabel)}
                    </span>
                  </div>
                  <div style="font-weight:700;font-size:0.9rem;color:var(--text-primary);margin-bottom:0.2rem;">
                    ${esc(featuredExhibit.title)}
                  </div>
                  <div style="font-size:0.78rem;color:var(--text-secondary);line-height:1.4;margin-bottom:0.4rem;">
                    ${esc(featuredExhibit.summary)}
                  </div>
                  ${
                    featuredExhibit.imageUrl
                      ? `<img src="${esc(featuredExhibit.imageUrl)}" alt="${esc(featuredExhibit.title)}" class="courtroom-v3-exhibit-thumb" data-peek-exhibit="${esc(featuredExhibit.evidenceId)}" />`
                      : ''
                  }
                </div>
              `
              : `<div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.6rem;">No exhibit highlighted yet. Select any exhibit in the Action Console or Dossier to inspect or put to the witness.</div>`
          }

          <div class="courtroom-v3-pinned-box">
            <div class="courtroom-v3-mini-kicker" style="margin-bottom:0.35rem;">PINNED ITEMS (PRIVATE TO YOU · ${pinnedItems.length})</div>
            ${
              pinnedItems.length === 0
                ? `<div style="font-size:0.78rem;color:var(--text-muted);">Pin key notes or exhibits in your Dossier or Notebook for instant courtroom reference.</div>`
                : `<div class="courtroom-v3-pinned-list">
                    ${pinnedItems
                      .slice(0, 6)
                      .map(
                        (item) => `
                          <div class="courtroom-v3-pinned-row">
                            <div style="min-width:0;flex:1;">
                              <div style="font-size:0.78rem;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                ${esc(item.label)}
                              </div>
                              <div style="font-size:0.73rem;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                ${esc(item.detail)}
                              </div>
                            </div>
                            ${
                              item.evidenceId
                                ? `<button type="button" class="btn-copy-chip" style="min-height:26px;padding:0.1rem 0.45rem;font-size:0.7rem;" data-peek-exhibit="${esc(item.evidenceId)}">👁</button>`
                                : ''
                            }
                          </div>
                        `
                      )
                      .join('')}
                  </div>`
            }
          </div>
        </section>

        <section class="courtroom-v3-panel courtroom-v3-transcript-panel" data-testid="courtroom-v3-transcript">
          <div class="courtroom-v3-panel-head">
            <span>COURT TRANSCRIPT (FULL HISTORY)</span>
            <span class="badge" style="font-size:0.68rem;">${c.courtTranscript.length} TURNS</span>
          </div>
          <div class="courtroom-v3-transcript-scroll">
            ${transcriptHtml}
          </div>
        </section>
      </div>

      <!-- 4. BOTTOM ROW: 3-COLUMN COURTROOM FLOOR (CROWN | ACTION CONSOLE | DEFENCE) -->
      <div class="courtroom-v3-floor-grid">
        <div class="courtroom-v3-floor-left">
          ${
            crownIsYou
              ? renderPlayerBenchCard('PROSECUTION · CROWN COUNSEL', 'crown')
              : renderOpponentBenchCard('PROSECUTION · CROWN COUNSEL', 'crown')
          }
        </div>

        <section class="courtroom-v3-panel courtroom-v3-action-console" data-testid="courtroom-v3-action-console">
          <div class="courtroom-v3-panel-head">
            <span>QUESTION &amp; ACTION CONSOLE</span>
            <span class="badge badge-brass" style="font-size:0.68rem;">
              ${isOpponentTurn ? 'OPPOSING COUNSEL’S FLOOR' : 'YOUR FLOOR'}
            </span>
          </div>
          <div class="courtroom-v3-console-body">
            ${actionConsoleHtml}
          </div>
        </section>

        <div class="courtroom-v3-floor-right">
          ${
            defenceIsYou
              ? renderPlayerBenchCard('DEFENCE COUNSEL', 'defence')
              : renderOpponentBenchCard('DEFENCE COUNSEL', 'defence')
          }
        </div>
      </div>
    </div>
  `;
}
