/**
 * THE RECORD STANDS — Persistent Cross-Device Chambers Case Library UI
 *
 * Renders the Chambers Hall persistent library across phone, tablet, and PC:
 *   - Cross-Device Account Continuity Bar (`Primary Chambers Counsel` or `@Handle`)
 *   - Docket Reference ID (`ALB-XXXX-XXXX`) 1-tap copy & recovery drawer
 *   - Three first-class library views:
 *       1. Resume Case (all active in-progress briefs with live prep progress)
 *       2. New Case (fresh on-demand Umpire compilation desk)
 *       3. Completed Cases (verdict-locked archive, scorecard review & rehearsal replay)
 */

import type { AdvocateRole } from '../src/shared/rules.js';
import { STAGE_LABELS } from '../src/shared/rules.js';
import type {
  CaseHistoryEntryPublic,
  PlayerAccountSummaryPublic,
  UmpireJobStatusPublic,
  VoiceReasoningEngine,
} from '../src/shared/types.js';

export type CaseLibraryTab = 'RESUME' | 'NEW_CASE' | 'COMPLETED';

function esc(s: string | number | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatUpdatedRelative(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function renderPersistentCaseLibrary(params: {
  account: PlayerAccountSummaryPublic | null;
  history: CaseHistoryEntryPublic[];
  activeJob: UmpireJobStatusPublic | null;
  activeLibraryTab: CaseLibraryTab;
  recoverDrawerOpen: boolean;
  recoverCodeDraft: string;
  selectedNewGameRole: 'AUTO' | AdvocateRole;
  selectedEngine: VoiceReasoningEngine;
}): string {
  const {
    account,
    history,
    activeJob,
    activeLibraryTab,
    recoverDrawerOpen,
    recoverCodeDraft,
    selectedNewGameRole,
    selectedEngine,
  } = params;

  const activeCases = history.filter((h) => !h.verdictOutcome);
  const completedCases = history.filter((h) => Boolean(h.verdictOutcome));

  // Only show "Fresh Brief Sealed — Break Ribbon" banner if a READY job hasn't been started yet
  const readyCaseEntry =
    activeJob?.stage === 'READY' && activeJob.readyCaseId
      ? history.find((h) => h.caseId === activeJob.readyCaseId)
      : undefined;
  const showJobBanner =
    Boolean(activeJob) &&
    activeJob!.stage !== 'CANCELLED' &&
    (activeJob!.stage !== 'READY' ||
      !readyCaseEntry ||
      (readyCaseEntry.currentStage === 'BRIEFING' &&
        readyCaseEntry.readDocsCount === 0 &&
        readyCaseEntry.pinnedNotesCount === 0));

  return `
    <section id="chambers-case-library" class="arrival-actions" aria-label="Chambers Persistent Case Library">
      <!-- Cross-Device Account Continuity & Docket Reference Recovery Bar -->
      <div class="library-account-bar" data-testid="library-account-bar">
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;min-width:0;">
          <span class="badge ${account?.syncedAcrossDevices ? 'badge-admitted' : ''}">
            ${account?.syncedAcrossDevices ? '⇄ Synced Across Devices' : 'Local Browser'}
          </span>
          <strong style="font-size:0.86rem;color:var(--text-primary);">
            ${esc(account?.displayLabel || 'Chambers Counsel')}
          </strong>
        </div>
        <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
          <button
            id="btn-toggle-recover-ref"
            type="button"
            class="btn btn-compact"
            style="min-height:32px;padding:0.2rem 0.58rem;font-size:0.75rem;"
          >
            ${recoverDrawerOpen ? 'Close Docket ID ▲' : '🔑 Docket ID'}
          </button>
          <button
            id="btn-open-account-modal"
            type="button"
            class="btn btn-compact"
            style="min-height:32px;padding:0.2rem 0.58rem;font-size:0.75rem;"
          >
            👤 Counsel Account
          </button>
        </div>
      </div>

      ${
        recoverDrawerOpen
          ? `
            <form id="form-recover-docket-ref" class="chamber-card" style="padding:0.75rem;margin-bottom:0.75rem;border-color:var(--accent-brass);">
              <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass-strong);margin-bottom:0.25rem;">
                RECOVER OR LINK BRIEF BY DOCKET REFERENCE ID
              </div>
              <p style="font-size:0.82rem;color:var(--text-secondary);margin:0 0 0.5rem;">
                Enter any case’s <code>ALB-XXXX-XXXX</code> Docket Reference ID from another device or domain to link and open it in this library with all notes intact.
              </p>
              <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                <input
                  id="input-recover-docket-ref"
                  class="input-field"
                  style="flex:1;min-width:170px;min-height:40px;font-family:var(--font-mono);text-transform:uppercase;"
                  placeholder="e.g. ALB-7K4M-9P2X"
                  value="${esc(recoverCodeDraft)}"
                  required
                />
                <button id="btn-submit-recover-ref" class="btn btn-brass btn-compact" style="min-height:40px;" type="submit">
                  Link &amp; Open Brief
                </button>
              </div>
            </form>
          `
          : ''
      }

      ${
        showJobBanner && activeJob
          ? `
            <div class="chamber-card" style="border-color:var(--accent-brass);margin-bottom:0.75rem;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem;">
                <span class="badge badge-brass">${
                  activeJob.stage === 'READY' ? 'Fresh Brief Sealed' : 'Umpire Compiling'
                }</span>
                <span style="font-family:var(--font-mono);font-size:0.78rem;color:var(--text-muted);">${activeJob.progressPercent}%</span>
              </div>
              <p style="margin:0.35rem 0 0.75rem;font-weight:600;">${esc(activeJob.statusHeadline)}</p>
              ${
                activeJob.stage === 'READY' && activeJob.readyCaseId
                  ? `<button id="btn-start-ready-job" data-case-id="${esc(activeJob.readyCaseId)}" class="btn btn-brass btn-block" type="button">Break Ribbon &amp; Start Compiled Case</button>`
                  : `<button id="btn-view-compile-desk" class="btn btn-brass btn-block" type="button">View Umpire Preparation Desk</button>`
              }
            </div>
          `
          : ''
      }

      <!-- Three Persistent Case Library Views: Resume Case | New Case | Completed Cases -->
      <div class="library-nav-tabs" role="tablist" aria-label="Case Library Sections">
        <button
          type="button"
          role="tab"
          aria-selected="${activeLibraryTab === 'RESUME' ? 'true' : 'false'}"
          class="library-nav-tab ${activeLibraryTab === 'RESUME' ? 'active' : ''}"
          data-library-tab="RESUME"
        >
          <span>Resume Case</span>
          <span style="font-size:0.68rem;opacity:0.86;">${activeCases.length} active</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${activeLibraryTab === 'NEW_CASE' ? 'true' : 'false'}"
          class="library-nav-tab ${activeLibraryTab === 'NEW_CASE' ? 'active' : ''}"
          data-library-tab="NEW_CASE"
        >
          <span>New Case</span>
          <span style="font-size:0.68rem;opacity:0.86;">Fresh compile</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${activeLibraryTab === 'COMPLETED' ? 'true' : 'false'}"
          class="library-nav-tab ${activeLibraryTab === 'COMPLETED' ? 'active' : ''}"
          data-library-tab="COMPLETED"
        >
          <span>Completed</span>
          <span style="font-size:0.68rem;opacity:0.86;">${completedCases.length} judged</span>
        </button>
      </div>

      ${
        activeLibraryTab === 'RESUME'
          ? renderActiveCasesSection(activeCases)
          : activeLibraryTab === 'NEW_CASE'
            ? renderNewCaseCommissionSection({
                totalHistoryCount: history.length,
                selectedNewGameRole,
                selectedEngine,
              })
            : renderCompletedCasesSection(completedCases)
      }
    </section>
  `;
}

function renderActiveCasesSection(activeCases: CaseHistoryEntryPublic[]): string {
  if (activeCases.length === 0) {
    return `
      <div class="chamber-card" data-testid="library-resume-empty">
        <h2 style="font-size:1.3rem;margin-bottom:0.35rem;">No Active Briefs in Progress</h2>
        <p style="font-size:0.88rem;color:var(--text-secondary);margin:0 0 0.75rem;">
          Commission a fresh brief from the Umpire, or tap <strong>🔑 Docket ID</strong> above to link a brief from another device.
        </p>
        <button type="button" class="btn btn-brass btn-block" data-library-tab="NEW_CASE">
          Commission a Fresh Case →
        </button>
      </div>
    `;
  }

  return `
    <div style="display:flex;flex-direction:column;gap:0.7rem;" data-testid="library-active-cases-list">
      ${activeCases
        .map((item, idx) => {
          const updatedStr = formatUpdatedRelative(item.updatedAt);
          return `
            <div class="chamber-card" style="${idx === 0 ? 'border-color:var(--accent-brass);' : ''}" data-active-case-id="${esc(item.caseId)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.4rem;">
                <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
                  <span class="badge badge-brass">${esc(item.playerRole)}</span>
                  <span class="badge">${esc(STAGE_LABELS[item.currentStage])}</span>
                  ${item.isGuidedTutorial ? `<span class="badge">Guided Case 1</span>` : ''}
                  ${item.isReplayMode ? `<span class="badge badge-crimson">REPLAY</span>` : ''}
                </div>
                <button
                  type="button"
                  class="docket-ref-pill"
                  data-copy-ref="${esc(item.caseReferenceCode)}"
                  title="Tap to copy Docket Reference ID for cross-device recovery"
                >
                  <span>${esc(item.caseReferenceCode)}</span>
                  <span>📋</span>
                </button>
              </div>

              <h2 style="font-size:1.32rem;margin:0 0 0.22rem;">${esc(item.caseTitle)}</h2>
              <p style="margin:0 0 0.55rem;font-size:0.87rem;color:var(--text-secondary);">
                ${esc(item.indictmentCharge)}
              </p>

              <div style="display:flex;gap:0.38rem;flex-wrap:wrap;margin-bottom:0.7rem;">
                <span class="badge">📁 ${item.readDocsCount}/${item.totalDocsCount} Docs Reviewed</span>
                <span class="badge">📌 ${item.pinnedNotesCount} Pinned Notes</span>
                ${
                  item.preparedQuestionsCount > 0
                    ? `<span class="badge">🗒 ${item.preparedQuestionsCount} Prep Qs</span>`
                    : ''
                }
                ${
                  item.exhibitsAdmittedCount > 0
                    ? `<span class="badge badge-admitted">⚖ ${item.exhibitsAdmittedCount} Admitted</span>`
                    : ''
                }
                ${
                  updatedStr
                    ? `<span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--text-muted);align-self:center;">Saved ${esc(updatedStr)}</span>`
                    : ''
                }
              </div>

              <button
                class="btn btn-brass btn-block"
                type="button"
                data-open-case="${esc(item.caseId)}"
                ${idx === 0 ? 'id="btn-resume-case"' : ''}
              >
                Resume Case — ${esc(item.caseTitle)} →
              </button>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderNewCaseCommissionSection(params: {
  totalHistoryCount: number;
  selectedNewGameRole: 'AUTO' | AdvocateRole;
  selectedEngine: VoiceReasoningEngine;
}): string {
  const { totalHistoryCount, selectedNewGameRole, selectedEngine: _selectedEngine } = params;

  return `
    <div class="chamber-card" data-testid="library-new-case-card">
      <h2 style="font-size:1.35rem;margin-bottom:0.3rem;">Commission a Fresh Case</h2>
      <p style="margin:0 0 0.6rem;font-size:0.9rem;color:var(--text-secondary);">
        ${
          totalHistoryCount === 0
            ? 'Your first brief is a freshly compiled Guided Apprenticeship with full Senior Clerk coaching.'
            : 'Dispatches the Umpire to construct a brand-new factual ledger, dossier, visual exhibits & live witness cast (~3–10 mins) without disturbing your saved briefs.'
        }
      </p>
      <div class="role-selector-row" role="group" aria-label="Preferred Counsel Role" style="margin-bottom:0.55rem;">
        <button type="button" class="role-chip ${selectedNewGameRole === 'AUTO' ? 'active' : ''}" data-role-pick="AUTO">Balanced Auto</button>
        <button type="button" class="role-chip ${selectedNewGameRole === 'DEFENCE' ? 'active' : ''}" data-role-pick="DEFENCE">Defence Counsel</button>
        <button type="button" class="role-chip ${selectedNewGameRole === 'PROSECUTION' ? 'active' : ''}" data-role-pick="PROSECUTION">Crown Counsel</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.45rem;margin-bottom:0.65rem;">
        <label style="font-size:0.78rem;color:var(--text-secondary);">
          Difficulty (Clerk Requests)
          <select id="sel-new-game-difficulty" class="select-field" style="margin-top:0.2rem;font-size:0.82rem;">
            <option value="APPRENTICE">Apprentice (12 requests)</option>
            <option value="BARRISTER" selected>Barrister (8 requests)</option>
            <option value="KC">KC (5 requests)</option>
          </select>
        </label>
        <label style="font-size:0.78rem;color:var(--text-secondary);">
          Crime Category
          <select id="sel-new-game-crime" class="select-field" style="margin-top:0.2rem;font-size:0.82rem;">
            <option value="SURPRISE_ME" selected>Surprise Me (Varied)</option>
            <option value="MURDER">Murder</option>
            <option value="POISONING">Poisoning</option>
            <option value="ARSON">Arson</option>
            <option value="ROBBERY">Robbery</option>
            <option value="ART_THEFT_AND_FORGERY">Art Theft &amp; Forgery</option>
            <option value="BLACKMAIL">Blackmail</option>
            <option value="KIDNAPPING">Kidnapping / Detention</option>
            <option value="SABOTAGE">Sabotage</option>
            <option value="SMUGGLING">Smuggling</option>
            <option value="FRAUD">Fraud</option>
            <option value="MARITIME_OR_COUNTRY_HOUSE_DEATH">Maritime / Country-House Death</option>
            <option value="ECCENTRIC_ASSIZE_DISPUTE">Eccentric Assize Dispute</option>
          </select>
        </label>
      </div>
      <button id="btn-new-game" class="btn btn-brass btn-block" type="button">
        New Game — Dispatch Umpire Compiler
      </button>
    </div>
  `;
}

function renderCompletedCasesSection(completedCases: CaseHistoryEntryPublic[]): string {
  if (completedCases.length === 0) {
    return `
      <div class="chamber-card" data-testid="library-completed-empty">
        <h2 style="font-size:1.3rem;margin-bottom:0.35rem;">No Completed Cases Yet</h2>
        <p style="font-size:0.88rem;color:var(--text-secondary);margin:0;">
          Once a Presiding Judge delivers and locks a verdict, your judged briefs, 0–100 Legal Craft Scorecards, and role-switched Rehearsal Replays will appear here across all your devices.
        </p>
      </div>
    `;
  }

  return `
    <div class="chamber-card" data-testid="library-completed-cases-list">
      <h2 style="font-size:1.25rem;margin-bottom:0.55rem;">Completed Assize Judgments &amp; Rehearsal Archive</h2>
      <div style="display:flex;flex-direction:column;gap:0.6rem;">
        ${completedCases
          .map(
            (item) => `
              <div style="padding:0.7rem;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--bg-panel);" data-completed-case-id="${esc(item.caseId)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.3rem;">
                  <div style="display:flex;gap:0.3rem;flex-wrap:wrap;align-items:center;">
                    ${item.isReplayMode ? `<span class="badge badge-crimson">REPLAY</span>` : ''}
                    <span class="badge">${esc(item.playerRole)}</span>
                    ${
                      item.verdictOutcome
                        ? `<span class="badge ${item.playerSucceeded ? 'badge-admitted' : 'badge-excluded'}">${esc(item.verdictOutcome.replace('_', ' '))}</span>`
                        : ''
                    }
                  </div>
                  <button
                    type="button"
                    class="docket-ref-pill"
                    data-copy-ref="${esc(item.caseReferenceCode)}"
                    title="Copy Docket Reference ID"
                  >
                    <span>${esc(item.caseReferenceCode)}</span>
                    <span>📋</span>
                  </button>
                </div>

                <strong style="font-size:1.05rem;display:block;margin-bottom:0.15rem;">${esc(item.caseTitle)}</strong>
                <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.45rem;">
                  ${esc(item.indictmentCharge)} · ${item.exhibitsAdmittedCount} admitted exhibits
                </div>

                <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                  <button type="button" class="btn btn-brass btn-compact" data-open-case="${esc(item.caseId)}">
                    Open Record &amp; Scorecard
                  </button>
                  <button type="button" class="btn btn-compact" data-replay-case="${esc(item.caseId)}" data-replay-role="${esc(item.playerRole)}">
                    Replay Frozen Snapshot
                  </button>
                  <button type="button" class="btn btn-compact" data-replay-case="${esc(item.caseId)}" data-replay-role="${item.playerRole === 'DEFENCE' ? 'PROSECUTION' : 'DEFENCE'}">
                    Replay as ${item.playerRole === 'DEFENCE' ? 'Crown' : 'Defence'}
                  </button>
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}

export function renderCounselAccountModal(params: {
  account: PlayerAccountSummaryPublic | null;
  passcodeRequired: boolean;
}): string {
  const { account, passcodeRequired } = params;

  return `
    <div class="modal-backdrop">
      <div class="modal-sheet">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem;">
          <h2 style="font-size:1.4rem;">Cross-Device Counsel Account</h2>
          <button type="button" class="btn btn-compact" data-close-modal="1">Close</button>
        </div>

        <div style="padding:0.65rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);margin-bottom:0.75rem;font-size:0.86rem;">
          <div style="font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass);margin-bottom:0.2rem;">CURRENT ACTIVE IDENTITY</div>
          <strong>${esc(account?.displayLabel || 'Chambers Counsel')}</strong>
          <div style="color:var(--text-secondary);font-size:0.81rem;margin-top:0.2rem;">
            ${
              account?.accountMode === 'PRIMARY_CHAMBERS'
                ? 'Automatically synced across every phone, tablet, PC, and domain alias unlocked with your Chambers Passcode.'
                : account?.accountMode === 'COUNSEL_HANDLE'
                  ? 'Synced across every device signed into this Counsel Handle + Passphrase.'
                  : 'Stored in this browser session only. Sign into a Counsel Handle below to sync your Case Library across phone and PC.'
            }
          </div>
          ${
            account?.accountMode === 'COUNSEL_HANDLE'
              ? `<button id="btn-signout-counsel-account" type="button" class="btn btn-compact" style="margin-top:0.5rem;">
                  ${passcodeRequired ? 'Return to Primary Chambers Account' : 'Sign Out of Counsel Handle'}
                 </button>`
              : ''
          }
        </div>

        <form id="form-counsel-account-signin" style="display:flex;flex-direction:column;gap:0.5rem;">
          <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--text-muted);">
            ${
              account?.accountMode === 'COUNSEL_HANDLE'
                ? 'SWITCH TO ANOTHER NAMED COUNSEL HANDLE'
                : 'SIGN IN OR CREATE A NAMED COUNSEL HANDLE'
            }
          </div>
          <div>
            <label for="input-counsel-handle" style="display:block;font-size:0.8rem;margin-bottom:0.18rem;">Counsel Handle (3–28 chars):</label>
            <input id="input-counsel-handle" class="input-field" placeholder="e.g. ChrisKC" autocomplete="username" required />
          </div>
          <div>
            <label for="input-counsel-passphrase" style="display:block;font-size:0.8rem;margin-bottom:0.18rem;">Secret Passphrase / PIN (4+ chars):</label>
            <input id="input-counsel-passphrase" type="password" class="input-field" placeholder="Passphrase…" autocomplete="current-password" required />
          </div>
          <button type="submit" class="btn btn-brass btn-block" style="margin-top:0.25rem;">
            Sign In / Sync Case Library
          </button>
        </form>
      </div>
    </div>
  `;
}
