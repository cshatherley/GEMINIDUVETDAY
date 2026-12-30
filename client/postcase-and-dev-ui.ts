/**
 * THE RECORD STANDS — Post-Case Legal Performance Breakdown & Developer Debug Panel UI
 *
 * Pure HTML renderers for:
 * 1. Post-Case Legal Performance Scorecard, Missed Opportunities, Epistemic Witness Matrix,
 *    Verdict Justification & Objective Truth Revelation (`renderPostCaseScoringAndAnalysis`).
 * 2. Persistent Read-Only Developer Bench Inspector (`renderPersistentDeveloperDebugPanel`) —
 *    rendered ONLY when server-verified `developerAuthorized` is active.
 * 3. Key Rotation, Spend Baseline Reset & Developer Unlock UI (`renderVaultAndDevSettingsBlock`).
 */

import type {
  AdminRuntimeSettingsPublic,
  DeveloperCaseInspectionBundle,
  TestimonyAuditClassification,
  UsageBucketBreakdown,
} from '../src/shared/dev-types.js';
import type {
  CasePublic,
  PostVerdictRevealPublic,
  ThinkingProvider,
} from '../src/shared/types.js';
import type { SessionUsageSummaryPublic, VaultRotationStatusPublic } from './api-client.js';
import { renderSvgIcon } from './assize-svg-art.js';

function esc(s: string | number | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPlainEvidenceRole(role: string | undefined | null): string {
  switch (String(role || '').toUpperCase()) {
    case 'KEY_INCULPATORY_PROOF':
    case 'KEY_PROOF':
      return 'Key Prosecution Evidence';
    case 'KEY_EXCULPATORY_ANCHOR':
    case 'EXCULPATORY_ANCHOR':
      return 'Key Defence Evidence';
    case 'PLAUSIBLE_RED_HERRING':
    case 'RED_HERRING':
      return 'Misleading Lead';
    case 'AMBIGUOUS_DUAL_USE':
      return 'Double-Edged Evidence';
    case 'CORROBORATING_CONTEXT':
    case 'CORROBORATING_DETAIL':
      return 'Supporting Context';
    default:
      return String(role || 'Supporting Evidence').replace(/_/g, ' ');
  }
}

export function renderPostCaseScoringAndAnalysis(
  c: CasePublic,
  rev: PostVerdictRevealPublic
): string {
  const sc = rev.performanceScorecard;
  const vj = rev.verdictJustificationBreakdown;

  return `
    <section id="post-case-analysis-root" class="chamber-card" style="border-color:var(--accent-brass);padding:1rem;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.6rem;">
        <span class="badge badge-brass">POST-TRIAL ADVOCACY REVIEW &amp; WHAT REALLY HAPPENED</span>
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
          <button
            id="btn-copy-postcase-report"
            type="button"
            class="btn-copy-chip"
            data-copy-postcase="1"
          >
            ${renderSvgIcon('copy', 13)} Copy Full Report
          </button>
          <span class="badge badge-crimson">${esc(rev.verdictVsTruthOutcome.replace(/_/g, ' '))}</span>
        </div>
      </div>

      ${
        sc
          ? `
        <!-- 1. Overall Legal Performance Score (Strictly Separate From Trial Win/Loss!) -->
        <div class="score-hero-grid">
          <div class="score-crest-box" data-testid="legal-performance-score-box">
            <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-secondary);letter-spacing:0.06em;">LEGAL CRAFT SCORE</div>
            <div class="score-number-big">${sc.overallScore}<span style="font-size:1.2rem;color:var(--text-muted);">/${sc.maxScore}</span></div>
            <div class="badge badge-brass" style="margin-top:0.4rem;text-align:center;">${esc(sc.honorificGrade)}</div>
          </div>
          <div>
            <h2 style="font-size:1.45rem;margin-bottom:0.3rem;">Advocacy Craft vs. Trial Outcome</h2>
            <p style="font-size:0.88rem;color:var(--text-primary);margin:0 0 0.4rem;">
              <strong>How Your Score Was Calculated:</strong> ${esc(sc.scoringMethodologySummary)}
            </p>
            <p style="font-size:0.84rem;color:var(--accent-brass-strong);margin:0;">
              <strong>Scored Separately From Verdict (${c.verdict?.playerSucceeded ? 'Trial Won' : 'Trial Lost'}):</strong> ${esc(sc.verdictIndependenceExplanation)}
            </p>
          </div>
        </div>

        <!-- 5 Dimension Breakdown -->
        <div style="display:flex;flex-direction:column;gap:0.55rem;margin-bottom:1rem;">
          ${sc.dimensions
            .map((d) => {
              const pct = Math.max(0, Math.min(100, Math.round((d.earnedPoints / d.maxPoints) * 100)));
              return `
                <div style="padding:0.6rem 0.7rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;">
                    <strong style="font-size:0.9rem;">${esc(d.label)}</strong>
                    <span class="badge badge-brass">${d.earnedPoints} / ${d.maxPoints} pts</span>
                  </div>
                  <div class="dim-bar-track"><div class="dim-bar-fill" style="width:${pct}%"></div></div>
                  <div style="font-size:0.83rem;color:var(--text-primary);">${esc(d.assessmentSummary)}</div>
                  <div style="font-size:0.76rem;color:var(--text-muted);margin-top:0.15rem;">Formula: ${esc(d.formulaExplanation)}</div>
                </div>
              `;
            })
            .join('')}
        </div>

        <!-- 2. What You Did Well & Where You Made Mistakes -->
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:0.65rem;margin-bottom:1rem;">
          <div style="padding:0.7rem;background:hsla(158,38%,22%,0.22);border:1px solid hsla(158,45%,52%,0.4);border-radius:var(--radius-sm);">
            <h3 style="font-size:1.1rem;color:hsl(156,55%,74%);margin-bottom:0.4rem;">✓ What You Did Well</h3>
            <ul style="margin:0;padding-left:1.15rem;font-size:0.85rem;display:flex;flex-direction:column;gap:0.3rem;">
              ${sc.whatPlayerDidWell.map((item) => `<li>${esc(item)}</li>`).join('')}
            </ul>
          </div>
          <div style="padding:0.7rem;background:hsla(356,56%,26%,0.22);border:1px solid hsla(356,62%,58%,0.42);border-radius:var(--radius-sm);">
            <h3 style="font-size:1.1rem;color:hsl(356,82%,82%);margin-bottom:0.4rem;">⚠ Where Mistakes Were Made</h3>
            <ul style="margin:0;padding-left:1.15rem;font-size:0.85rem;display:flex;flex-direction:column;gap:0.3rem;">
              ${sc.wherePlayerMadeMistakes.map((item) => `<li>${esc(item)}</li>`).join('')}
            </ul>
          </div>
        </div>

        <!-- 3. Missed Evidence, Contradictions & Questioning Opportunities -->
        <div style="margin-bottom:1.1rem;padding:0.75rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
          <h3 style="font-size:1.2rem;margin-bottom:0.5rem;">Missed Evidence, Contradictions &amp; Questioning Angles</h3>

          <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--accent-brass);margin-bottom:0.3rem;">MISSED OR UNADMITTED CORE EXHIBITS (${sc.missedEvidence.length})</div>
          ${
            sc.missedEvidence.length === 0
              ? `<p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 0.65rem;">None — every core probative exhibit entered the Court Record.</p>`
              : `<div style="display:flex;flex-direction:column;gap:0.38rem;margin-bottom:0.7rem;">
                  ${sc.missedEvidence
                    .map(
                      (me) => `
                    <div style="padding:0.48rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.84rem;">
                      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.3rem;">
                        <strong>${esc(me.evidenceId)}: ${esc(me.title)}</strong>
                        <div>
                          <span class="badge">${esc(formatPlainEvidenceRole(me.trueRole))}</span>
                          <span class="badge badge-crimson">${esc(me.statusAtClose.replace(/_/g, ' '))}</span>
                        </div>
                      </div>
                      <div style="color:var(--text-secondary);margin-top:0.2rem;">${esc(me.whyItMattered)}</div>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }

          <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--accent-brass);margin-bottom:0.3rem;">MISSED CONTRADICTIONS &amp; UNREBUTTED INFERENCES (${sc.missedContradictions.length})</div>
          ${
            sc.missedContradictions.length === 0
              ? `<p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 0.65rem;">None — key apparent contradictions and cover stories were confronted.</p>`
              : `<div style="display:flex;flex-direction:column;gap:0.38rem;margin-bottom:0.7rem;">
                  ${sc.missedContradictions
                    .map(
                      (mc) => `
                    <div style="padding:0.48rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.84rem;">
                      <strong>${esc(mc.contradictionTitle)}</strong>
                      <span class="badge" style="margin-left:0.3rem;">${esc(mc.anchorsInvolved.join(', '))}</span>
                      <div style="color:var(--text-secondary);margin-top:0.2rem;">${esc(mc.explanation)}</div>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }

          <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--accent-brass);margin-bottom:0.3rem;">MISSED QUESTIONING OPPORTUNITIES (${sc.missedQuestioningOpportunities.length})</div>
          ${
            sc.missedQuestioningOpportunities.length === 0
              ? `<p style="font-size:0.84rem;color:var(--text-secondary);margin:0;">None — every callable witness and pre-trial interview angle was pressed.</p>`
              : `<div style="display:flex;flex-direction:column;gap:0.38rem;">
                  ${sc.missedQuestioningOpportunities
                    .map(
                      (mq) => `
                    <div style="padding:0.48rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.84rem;">
                      <strong>${esc(mq.characterName)}</strong> <span class="badge">${esc(mq.courtRole)}</span>
                      <div style="color:var(--text-secondary);margin-top:0.18rem;">${esc(mq.opportunityDescription)}</div>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }
        </div>
      `
          : ''
      }

      ${
        vj
          ? `
        <!-- 4. The Judge's Verdict Justification & Admitted Evidence Influence -->
        <div style="margin-bottom:1.1rem;padding:0.75rem;background:var(--bg-panel);border:1px solid var(--border-strong);border-radius:var(--radius-sm);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.4rem;">
            <h3 style="font-size:1.2rem;">Judge’s Verdict Justification &amp; Admitted Record Influence</h3>
            <span class="badge ${vj.playerSucceeded ? 'badge-admitted' : 'badge-excluded'}">${esc(vj.verdict.replace(/_/g, ' '))}</span>
          </div>
          <p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 0.5rem;">
            <strong>${esc(vj.presidingJudgeName)}</strong> decided strictly on the closed Court Record under <em>${esc(vj.burdenAndStandardApplied)}</em>—with no knowledge of what really happened behind the scenes.
          </p>
          ${
            vj.acceptedFacts.length > 0
              ? `<div style="margin-bottom:0.55rem;">
                  <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);">ACCEPTED FACTS ON THE ADMITTED RECORD</div>
                  <ul style="margin:0.2rem 0 0;padding-left:1.15rem;font-size:0.84rem;">
                    ${vj.acceptedFacts.map((af) => `<li>${esc(af)}</li>`).join('')}
                  </ul>
                </div>`
              : ''
          }
          ${
            vj.unresolvedOrRejectedPoints.length > 0
              ? `<div style="margin-bottom:0.55rem;">
                  <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);">UNRESOLVED DOUBTS OR REJECTED SUBMISSIONS</div>
                  <ul style="margin:0.2rem 0 0;padding-left:1.15rem;font-size:0.84rem;color:var(--text-secondary);">
                    ${vj.unresolvedOrRejectedPoints.map((up) => `<li>${esc(up)}</li>`).join('')}
                  </ul>
                </div>`
              : ''
          }
          <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);margin-bottom:0.3rem;">HOW EACH ADMITTED ITEM INFLUENCED THE VERDICT VS. REALITY</div>
          <div style="display:flex;flex-direction:column;gap:0.4rem;">
            ${vj.admittedEvidenceInfluence
              .map(
                (inf) => `
              <div style="padding:0.5rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.84rem;">
                <div><strong>[${esc(inf.itemType)}] ${esc(inf.displayTitle)}</strong></div>
                <div style="margin-top:0.18rem;"><strong>Judge’s Weight:</strong> ${esc(inf.judgeWeightExplanation)}</div>
                <div style="margin-top:0.15rem;color:var(--accent-brass-strong);font-size:0.8rem;"><strong>Hidden Reality Context:</strong> ${esc(inf.underlyingTruthContext)}</div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `
          : ''
      }

      <!-- 5. Full Revelation of What Objectively Happened -->
      <div style="margin-bottom:1.1rem;padding:0.75rem;background:hsla(356,50%,16%,0.25);border:1px solid var(--accent-crimson);border-radius:var(--radius-sm);">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.35rem;">
          <h3 style="font-size:1.25rem;">What Actually Happened (Unsealed Record)</h3>
          <span class="badge badge-crimson">${esc(rev.actualAccusedGuilt.replace(/_/g, ' '))}</span>
        </div>
        <p style="white-space:pre-wrap;font-size:0.92rem;margin:0 0 0.7rem;">${esc(rev.objectiveNarrativeSummary)}</p>

        <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);margin-bottom:0.25rem;">WHERE THE COURT RECORD DIFFERED FROM OBJECTIVE REALITY</div>
        <ul style="margin:0 0 0.75rem;padding-left:1.15rem;font-size:0.85rem;color:var(--text-secondary);">
          ${rev.whereCourtDifferedFromTruth.map((w) => `<li>${esc(w)}</li>`).join('')}
        </ul>

        <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);margin-bottom:0.3rem;">CHRONOLOGICAL OBJECTIVE TIMELINE</div>
        <div style="display:flex;flex-direction:column;gap:0.35rem;">
          ${rev.canonicalTimeline
            .map(
              (ct) => `
            <div style="padding:0.45rem 0.6rem;background:var(--bg-panel);border-radius:var(--radius-sm);font-size:0.83rem;display:flex;justify-content:space-between;gap:0.5rem;align-items:flex-start;">
              <div><strong>${esc(ct.time)}</strong> — ${esc(ct.whatActuallyHappened)}</div>
              <span class="badge ${ct.wasProvenInCourt ? 'badge-admitted' : ''}" style="flex-shrink:0;">${ct.wasProvenInCourt ? 'Proven' : 'Unproven'}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <!-- 6. Per-Witness Epistemic Breakdown: Knew / Misbelieved / Blind Spots / Deliberate Lies -->
      <h3 style="font-size:1.22rem;margin:0 0 0.45rem;">Witness Knowledge, Mistaken Beliefs &amp; Deliberate Deception</h3>
      <div style="display:flex;flex-direction:column;gap:0.6rem;margin-bottom:1rem;">
        ${rev.witnessTruthBreakdown
          .map(
            (wb) => `
          <div style="padding:0.7rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);font-size:0.85rem;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;margin-bottom:0.3rem;">
              <div>
                <strong style="font-size:0.98rem;">${esc(wb.characterName)}</strong>
                ${wb.titleOrOccupation ? `<span style="color:var(--text-muted);font-size:0.8rem;"> · ${esc(wb.titleOrOccupation)}</span>` : ''}
              </div>
              <span class="badge ${wb.wereTheyDeceptiveOrMistaken === 'TRUTHFUL' ? 'badge-admitted' : 'badge-crimson'}">${esc(wb.wereTheyDeceptiveOrMistaken.replace(/_/g, ' '))}</span>
            </div>
            <div style="font-size:0.8rem;color:var(--accent-brass-strong);margin-bottom:0.45rem;">Your Handling: ${esc(wb.howPlayerHandledThem)}</div>

            ${
              wb.genuinelyKnew && wb.genuinelyKnew.length > 0
                ? `<div style="margin-bottom:0.4rem;">
                    <div style="font-family:var(--font-mono);font-size:0.71rem;color:hsl(156,52%,72%);">GENUINELY KNEW (PERSONAL OBSERVATIONS)</div>
                    <ul style="margin:0.15rem 0 0;padding-left:1.1rem;">${wb.genuinelyKnew.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
                   </div>`
                : ''
            }
            ${
              wb.incorrectlyBelievedOrMisremembered &&
              wb.incorrectlyBelievedOrMisremembered.length > 0
                ? `<div style="margin-bottom:0.4rem;">
                    <div style="font-family:var(--font-mono);font-size:0.71rem;color:hsl(202,85%,76%);">INCORRECTLY BELIEVED OR MISREMEMBERED</div>
                    <ul style="margin:0.15rem 0 0;padding-left:1.1rem;">${wb.incorrectlyBelievedOrMisremembered.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>
                   </div>`
                : ''
            }
            ${
              wb.deliberatelyConcealedOrLiedAbout &&
              wb.deliberatelyConcealedOrLiedAbout.length > 0
                ? `<div style="margin-bottom:0.4rem;">
                    <div style="font-family:var(--font-mono);font-size:0.71rem;color:hsl(356,82%,80%);">DELIBERATELY CONCEALED OR LIED ABOUT</div>
                    ${wb.deliberatelyConcealedOrLiedAbout
                      .map(
                        (lie) => `
                      <div style="margin-top:0.2rem;padding:0.42rem 0.55rem;background:var(--bg-elevated);border-radius:4px;">
                        <div><strong>Topic:</strong> ${esc(lie.topic)} <span class="badge ${lie.wasConfrontedByPlayer ? 'badge-admitted' : ''}">${lie.wasConfrontedByPlayer ? 'Confronted' : 'Unconfronted'}</span></div>
                        <div><strong>Cover Story:</strong> “${esc(lie.coverStory)}”</div>
                        <div><strong>Motive:</strong> ${esc(lie.motiveToConceal)}</div>
                        <div style="color:var(--text-secondary);"><strong>Shift / Disclosure Condition:</strong> ${esc(lie.disclosureCondition)}</div>
                      </div>
                    `
                      )
                      .join('')}
                   </div>`
                : ''
            }
            ${
              wb.blindSpotsDidNotKnow && wb.blindSpotsDidNotKnow.length > 0
                ? `<div>
                    <div style="font-family:var(--font-mono);font-size:0.71rem;color:var(--text-muted);">GENUINE BLIND SPOTS (DID NOT KNOW)</div>
                    <ul style="margin:0.15rem 0 0;padding-left:1.1rem;color:var(--text-secondary);">${wb.blindSpotsDidNotKnow.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
                   </div>`
                : ''
            }
          </div>
        `
          )
          .join('')}
      </div>

      <!-- 6B. Hidden Evidence, Clerk Enquiries & Fair 4-Group Unused Evidence Debrief (Items 11 & 12) -->
      ${(() => {
        const hd = rev.hiddenEvidenceDebrief;
        if (!hd) return '';
        const pendingClarifications = hd.ambiguousReadUnusedEvidence || [];
        const groupMeta: Array<{
          key: 'HELD_BACK_ON_PURPOSE' | 'NOT_NEEDED' | 'MISSED' | 'NEVER_UNCOVERED';
          label: string;
          badgeClass: string;
          note: string;
        }> = [
          {
            key: 'HELD_BACK_ON_PURPOSE',
            label: 'Held Back on Purpose (No Penalty)',
            badgeClass: 'badge-admitted',
            note: 'Tactical withholdings, double-edged files, or distractions you wisely kept off the Court Record.',
          },
          {
            key: 'NOT_NEEDED',
            label: 'Not Needed (No Penalty)',
            badgeClass: 'badge',
            note: 'Background records or supporting context not required to prove your case.',
          },
          {
            key: 'MISSED',
            label: 'Missed Helpful Evidence',
            badgeClass: 'badge-crimson',
            note: 'Helpful available exhibits left unread or confirmed missed.',
          },
          {
            key: 'NEVER_UNCOVERED',
            label: 'Never Uncovered (Clued Hidden Evidence)',
            badgeClass: 'badge-brass',
            note: 'Material hidden documents or witnesses clued in the file that were never requested from the Clerk.',
          },
        ];
        return `
          <div id="hidden-evidence-debrief-root" style="margin-bottom:1.1rem;padding:0.75rem;background:var(--bg-panel);border:1px solid var(--accent-brass);border-radius:var(--radius-sm);">
            <h3 style="font-size:1.2rem;margin:0 0 0.45rem;">Hidden Evidence, Clerk Enquiries &amp; Unused Files</h3>

            ${
              pendingClarifications.length > 0
                ? `<div id="scoring-clarification-prompt" style="margin-bottom:0.75rem;padding:0.65rem;background:hsla(42,60%,22%,0.22);border:1px solid var(--accent-brass);border-radius:var(--radius-sm);">
                    <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--accent-brass-strong);margin-bottom:0.3rem;">QUICK CHECK BEFORE FINALISING YOUR SCORE</div>
                    <p style="font-size:0.84rem;margin:0 0 0.5rem;">You read the following helpful document(s) in Chambers without putting them before the Judge. Let the scorer know whether you held each one back deliberately:</p>
                    <div style="display:flex;flex-direction:column;gap:0.45rem;">
                      ${pendingClarifications
                        .map(
                          (item) => `
                        <div style="padding:0.5rem;background:var(--bg-elevated);border-radius:4px;font-size:0.84rem;">
                          <div style="margin-bottom:0.35rem;"><strong>${esc(item.evidenceId)}: ${esc(item.title)}</strong></div>
                          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                            <button type="button" class="btn btn-compact btn-brass" data-clarify-evidence="${esc(item.evidenceId)}" data-clarify-choice="HELD_BACK_ON_PURPOSE">Held back on purpose (no penalty)</button>
                            <button type="button" class="btn btn-compact" data-clarify-evidence="${esc(item.evidenceId)}" data-clarify-choice="MISSED">I missed it</button>
                          </div>
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
            }

            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0.55rem;margin-bottom:0.75rem;">
              <div style="padding:0.55rem;background:var(--bg-elevated);border-radius:4px;font-size:0.83rem;">
                <div style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass);margin-bottom:0.2rem;">WHAT REALLY HAPPENED</div>
                <div>${esc(hd.whatReallyHappenedSummary)}</div>
              </div>
              <div style="padding:0.55rem;background:var(--bg-elevated);border-radius:4px;font-size:0.83rem;">
                <div style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass);margin-bottom:0.2rem;">WHAT WAS PROVED IN COURT</div>
                <div>${esc(hd.whatWasProvedInCourtSummary)}</div>
              </div>
            </div>

            ${
              hd.materialItems.length > 0
                ? `<div style="margin-bottom:0.7rem;">
                    <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);margin-bottom:0.25rem;">HIDDEN MATERIAL EVIDENCE (${hd.materialItems.filter((m) => m.uncoveredByPlayer).length}/${hd.materialItems.length} UNCOVERED)</div>
                    <div style="display:flex;flex-direction:column;gap:0.35rem;">
                      ${hd.materialItems
                        .map(
                          (m) => `
                        <div style="padding:0.48rem 0.6rem;background:var(--bg-elevated);border-radius:4px;font-size:0.83rem;">
                          <div style="display:flex;justify-content:space-between;gap:0.35rem;flex-wrap:wrap;">
                            <strong>${esc(m.label)}</strong>
                            <div>
                              <span class="badge">${esc(m.targetKind)}</span>
                              <span class="badge ${m.uncoveredByPlayer ? 'badge-admitted' : 'badge-crimson'}">${m.uncoveredByPlayer ? 'Uncovered' : 'Not Requested'}</span>
                            </div>
                          </div>
                          ${m.clueLocations.length > 0 ? `<div style="font-size:0.78rem;color:var(--text-secondary);margin-top:0.2rem;">Clue: ${esc(m.clueLocations.join(' · '))}</div>` : ''}
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
            }

            ${
              hd.incidentalItemsRequested.length > 0 || hd.unavailableItemsRequested.length > 0
                ? `<div style="margin-bottom:0.7rem;">
                    <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);margin-bottom:0.25rem;">OTHER CLERK ENQUIRIES (INCIDENTAL &amp; UNAVAILABLE — CREDITED, NO PENALTY)</div>
                    <div style="display:flex;flex-direction:column;gap:0.3rem;">
                      ${hd.incidentalItemsRequested
                        .map(
                          (inc) => `
                        <div style="padding:0.42rem 0.55rem;background:var(--bg-elevated);border-radius:4px;font-size:0.82rem;">
                          <strong>${esc(inc.label)}</strong> <span class="badge">Background Record</span>
                          <div style="color:var(--text-secondary);font-size:0.78rem;">Your reason: ${esc(inc.playerReason)}</div>
                        </div>
                      `
                        )
                        .join('')}
                      ${hd.unavailableItemsRequested
                        .map(
                          (un) => `
                        <div style="padding:0.42rem 0.55rem;background:var(--bg-elevated);border-radius:4px;font-size:0.82rem;">
                          <strong>${esc(un.label)}</strong> <span class="badge">Unavailable</span>
                          <div style="color:var(--text-secondary);font-size:0.78rem;">${esc(un.refusalReason)}</div>
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
            }

            <div style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass);margin-bottom:0.35rem;">UNUSED EVIDENCE AUDIT (4 GROUPS)</div>
            <div style="display:flex;flex-direction:column;gap:0.5rem;">
              ${groupMeta
                .map((gm) => {
                  const items = (hd.unusedEvidenceByGroup || []).filter((e) => e.group === gm.key);
                  if (items.length === 0) return '';
                  return `
                    <div style="padding:0.5rem 0.6rem;background:var(--bg-elevated);border-radius:4px;font-size:0.83rem;">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.25rem;">
                        <strong>${esc(gm.label)}</strong>
                        <span class="badge ${gm.badgeClass}">${items.length}</span>
                      </div>
                      <div style="font-size:0.76rem;color:var(--text-muted);margin-bottom:0.3rem;">${esc(gm.note)}</div>
                      <ul style="margin:0;padding-left:1.1rem;display:flex;flex-direction:column;gap:0.25rem;">
                        ${items
                          .map(
                            (it) =>
                              `<li><strong>${esc(it.itemId)}: ${esc(it.title)}</strong> — ${esc(it.reason)}${it.clueLocation ? ` <span style="color:var(--text-muted);">(Clue: ${esc(it.clueLocation)})</span>` : ''}</li>`
                          )
                          .join('')}
                      </ul>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      })()}

      <!-- 7. Complete Dossier Truth Audit -->
      <details style="margin-bottom:1rem;">
        <summary style="cursor:pointer;font-weight:600;color:var(--accent-brass-strong);">Full Dossier Truth &amp; Admission Matrix (${rev.crucialEvidenceAudit.length} items)</summary>
        <div style="display:flex;flex-direction:column;gap:0.4rem;margin-top:0.5rem;">
          ${rev.crucialEvidenceAudit
            .map(
              (ea) => `
            <div style="padding:0.55rem;background:var(--bg-panel);border-radius:var(--radius-sm);font-size:0.84rem;">
              <strong>${esc(ea.evidenceId)}: ${esc(ea.title)}</strong>
              <span class="badge" style="margin-left:0.35rem;">${esc(formatPlainEvidenceRole(ea.trueRoleInCase))}</span>
              <span class="badge ${ea.wasAdmittedInCourt ? 'badge-admitted' : ''}" style="margin-left:0.25rem;">${ea.wasAdmittedInCourt ? 'Admitted' : ea.wasExaminedByPlayer ? 'Read Only' : 'Unread'}</span>
              <div style="color:var(--text-secondary);margin-top:0.2rem;">${esc(ea.impactNote)}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </details>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;margin-top:0.8rem;">
        <button id="btn-postgame-new-case" class="btn btn-brass" style="grid-column:span 2;" type="button">
          Prepare Fresh Next Case (3 Consultations) →
        </button>
        <button type="button" class="btn btn-compact" data-replay-case="${esc(c.caseId)}" data-replay-role="${esc(c.playerRole)}">Replay Same Role</button>
        <button type="button" class="btn btn-compact" data-replay-case="${esc(c.caseId)}" data-replay-role="${c.playerRole === 'DEFENCE' ? 'PROSECUTION' : 'DEFENCE'}">Replay Opposite Role</button>
      </div>
    </section>
  `;
}

function badgeClassForAudit(cls: TestimonyAuditClassification): string {
  switch (cls) {
    case 'UNAUTHORIZED_INVENTION':
    case 'CHARACTER_DRIFT':
      return 'badge-dev-bug';
    case 'INTENTIONAL_DECEPTION':
      return 'badge-dev-lie';
    case 'GENUINE_MISTAKEN_BELIEF':
    case 'EARNED_CONFRONTATION_SHIFT':
      return 'badge-dev-mistake';
    default:
      return 'badge-admitted';
  }
}

function renderUsageTable(title: string, map: Record<string, UsageBucketBreakdown>): string {
  const rows = Object.entries(map).sort((a, b) => b[1].costUsd - a[1].costUsd);
  if (rows.length === 0) {
    return `<div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:0.65rem;">${esc(title)}: No calls recorded in this scope yet.</div>`;
  }
  return `
    <div style="margin-bottom:0.8rem;">
      <div style="font-family:var(--font-mono);font-size:0.73rem;color:hsl(202,88%,76%);margin-bottom:0.25rem;">${esc(title)}</div>
      <div style="display:flex;flex-direction:column;gap:0.28rem;">
        ${rows
          .map(
            ([k, v]) => `
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;padding:0.4rem 0.55rem;background:hsla(220,22%,15%,0.9);border-radius:4px;font-family:var(--font-mono);font-size:0.75rem;">
            <strong>${esc(k)}</strong>
            <span style="color:var(--text-secondary);">
              ${v.calls} call(s)
              ${v.inputTokens || v.outputTokens ? ` · ${v.inputTokens.toLocaleString()} in / ${v.outputTokens.toLocaleString()} out tok` : ''}
              ${v.audioDurationSec ? ` · ${v.audioDurationSec}s audio` : ''}
              ${v.mediaCount ? ` · ${v.mediaCount} media` : ''}
              · <strong style="color:var(--accent-brass-strong);">$${v.costUsd.toFixed(4)}</strong>
            </span>
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

export function renderPersistentDeveloperDebugPanel(params: {
  inspection: DeveloperCaseInspectionBundle | null;
  loading: boolean;
  expanded: boolean;
  activeSubTab: 'TRUTH' | 'WITNESSES' | 'AUDIT' | 'COSTS';
  selectedWitnessId: string | null;
  auditFilter: 'ALL' | 'BUGS_ONLY' | 'LIES_AND_MISTAKES';
}): string {
  const { inspection, loading, expanded, activeSubTab, selectedWitnessId, auditFilter } = params;
  const counts = inspection?.testimonyAudit.summaryCounts;
  const totalBugs = (counts?.hallucinationInventionBugs || 0) + (counts?.characterDriftBugs || 0);

  return `
    <aside id="developer-debug-panel" class="dev-debug-shell" aria-label="Developer Ground-Truth and Testimony Audit Inspector">
      <div class="dev-debug-topbar">
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
          <span class="badge" style="background:hsl(204,68%,36%);color:#fff;border-color:hsl(204,80%,65%);">🛠 DEVELOPER DEBUG MODE</span>
          ${
            inspection
              ? `
                <span class="badge ${inspection.truthIntegrityVerified ? 'badge-admitted' : 'badge-dev-bug'}">
                  SHA-256 ${inspection.truthIntegrityVerified ? 'SEAL INTACT ✓' : 'HASH MISMATCH ✗'}
                </span>
                <span class="badge badge-dev-lie">Culprit: ${esc(inspection.groundTruth.actualCulpritDisplayName)}</span>
                <span class="badge ${totalBugs > 0 ? 'badge-dev-bug' : 'badge-admitted'}" data-testid="dev-bug-counter">
                  ${totalBugs > 0 ? `⚠ ${totalBugs} HALLUCINATION/DRIFT BUG(S)` : '0 HALLUCINATIONS'}
                </span>
                <span class="badge badge-dev-lie">${counts?.intentionalDeception || 0} Auth Lies</span>
                <span class="badge">$${inspection.usageTelemetry.caseCostUsd.toFixed(4)}</span>
              `
              : `<span style="font-size:0.78rem;color:var(--text-secondary);">${loading ? 'Loading sealed case truth…' : 'Ready'}</span>`
          }
        </div>
        <div style="display:flex;gap:0.35rem;">
          <button type="button" id="btn-dev-refresh" class="dev-subtab-btn" title="Re-audit against sealed case data">↻ Audit</button>
          <button type="button" id="btn-dev-toggle-expand" class="dev-subtab-btn active">
            ${expanded ? 'Collapse ▼' : 'Inspect Truth & Prompts ▲'}
          </button>
        </div>
      </div>

      ${
        expanded
          ? `
        <div class="dev-debug-subtabs" role="tablist">
          <button type="button" class="dev-subtab-btn ${activeSubTab === 'TRUTH' ? 'active' : ''}" data-dev-tab="TRUTH">
            1. Ground Truth
          </button>
          <button type="button" class="dev-subtab-btn ${activeSubTab === 'WITNESSES' ? 'active' : ''}" data-dev-tab="WITNESSES">
            2. Witness Prompts &amp; Secrets (${inspection?.witnesses.length || 0})
          </button>
          <button type="button" class="dev-subtab-btn ${activeSubTab === 'AUDIT' ? 'active' : ''}" data-dev-tab="AUDIT">
            3. Live Testimony Audit (${counts?.totalWitnessTurns || 0})
          </button>
          <button type="button" class="dev-subtab-btn ${activeSubTab === 'COSTS' ? 'active' : ''}" data-dev-tab="COSTS">
            4. API Usage &amp; Costs
          </button>
        </div>

        <div id="dev-debug-scroll-body" class="dev-debug-body">
          ${
            !inspection
              ? `<p style="margin:0;color:var(--text-secondary);">${loading ? 'Reading immutable CanonicalTruthPrivate & building persona projections…' : 'Open a case to inspect its sealed ledger.'}</p>`
              : activeSubTab === 'TRUTH'
                ? `
                  <div class="dev-stat-grid">
                    <div class="dev-stat-box">
                      <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">ACCUSED ACTUAL STATUS</div>
                      <strong>${esc(inspection.groundTruth.actualAccusedDidCommitChargedAct)}</strong>
                    </div>
                    <div class="dev-stat-box">
                      <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">TRUE CULPRIT</div>
                      <strong>${esc(inspection.groundTruth.actualCulpritDisplayName)}</strong>
                    </div>
                    <div class="dev-stat-box">
                      <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">BLIND JUDGE ISOLATION</div>
                      <strong style="color:${inspection.blindJudgePreview.truthLeakCanaryCheckPassed ? 'hsl(156,58%,72%)' : 'hsl(356,85%,76%)'};">
                        ${inspection.blindJudgePreview.truthLeakCanaryCheckPassed ? 'VERIFIED BLIND ✓' : 'LEAK DETECTED ✗'}
                      </strong>
                    </div>
                  </div>

                  <div style="margin-bottom:0.65rem;padding:0.6rem;background:hsla(220,24%,14%,0.9);border-radius:var(--radius-sm);">
                    <div style="font-family:var(--font-mono);font-size:0.71rem;color:hsl(202,88%,76%);">IMMUTABLE OBJECTIVE SUMMARY (SEALED AT ${esc(inspection.sealedAt)})</div>
                    <p style="margin:0.25rem 0 0.45rem;white-space:pre-wrap;">${esc(inspection.groundTruth.objectiveSummaryOfWhatReallyHappened)}</p>
                    <div style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass);">HIDDEN MOTIVE</div>
                    <p style="margin:0.2rem 0 0;">${esc(inspection.groundTruth.hiddenMotiveExplanation)}</p>
                  </div>

                  <div style="margin-bottom:0.65rem;">
                    <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(202,88%,76%);margin-bottom:0.25rem;">SEALED CANONICAL TIMELINE (${inspection.groundTruth.canonicalTimeline.length})</div>
                    ${inspection.groundTruth.canonicalTimeline
                      .map(
                        (te) => `
                      <div style="padding:0.4rem 0.55rem;margin-bottom:0.3rem;background:hsla(220,20%,15%,0.85);border-radius:4px;">
                        <strong>[${esc(te.eventId)}] ${esc(te.inWorldTimestamp)} @ ${esc(te.location)}</strong>
                        <span class="badge" style="margin-left:0.3rem;">${esc(te.actorNames.join(', '))}</span>
                        ${te.isDisputedAtTrial ? `<span class="badge badge-dev-lie">DISPUTED</span>` : ''}
                        <div style="color:var(--text-secondary);margin-top:0.15rem;">${esc(te.objectiveDescription)}</div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>

                  <div style="margin-bottom:0.65rem;">
                    <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(202,88%,76%);margin-bottom:0.25rem;">SEALED CANONICAL FACTS &amp; APPARENT TRAPS (${inspection.groundTruth.canonicalFacts.length})</div>
                    ${inspection.groundTruth.canonicalFacts
                      .map(
                        (cf) => `
                      <div style="padding:0.4rem 0.55rem;margin-bottom:0.3rem;background:hsla(220,20%,15%,0.85);border-radius:4px;">
                        <strong>[${esc(cf.factId)}]</strong> ${esc(cf.statement)}
                        <span class="badge" style="margin-left:0.3rem;">${esc(cf.supportingEvidenceIds.join(', '))}</span>
                        ${
                          cf.misleadingApparentInference
                            ? `<div style="color:var(--accent-brass-strong);font-size:0.79rem;margin-top:0.15rem;">Trap / Apparent Inference: ${esc(cf.misleadingApparentInference)}</div>`
                            : ''
                        }
                      </div>
                    `
                      )
                      .join('')}
                  </div>

                  <div>
                    <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(202,88%,76%);margin-bottom:0.25rem;">DOSSIER SECRET TRUTH ROLES (${inspection.groundTruth.evidenceTruthLinks.length})</div>
                    ${inspection.groundTruth.evidenceTruthLinks
                      .map(
                        (el) => `
                      <div style="padding:0.4rem 0.55rem;margin-bottom:0.28rem;background:hsla(220,20%,15%,0.85);border-radius:4px;">
                        <strong>${esc(el.evidenceId)}: ${esc(el.title)}</strong>
                        <span class="badge badge-dev-lie" style="margin-left:0.3rem;">${esc(el.trueRole)}</span>
                        <span class="badge" style="margin-left:0.25rem;">${esc(el.exhibitStatus)}</span>
                        <div style="color:var(--text-secondary);margin-top:0.12rem;">${esc(el.hiddenExplanation)}</div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>

                  ${
                    inspection.savedJudgeDeliberationInput
                      ? `<div style="margin-top:0.7rem;padding:0.6rem;background:hsla(220,24%,14%,0.92);border:1px solid hsla(156,55%,48%,0.45);border-radius:var(--radius-sm);" data-testid="dev-saved-judge-input">
                          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;margin-bottom:0.35rem;">
                            <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(156,65%,75%);">
                              EXACT SAVED JUDGE DELIBERATION INPUT (#42 · ${esc(inspection.savedJudgeDeliberationInput.model)})
                            </div>
                            <span class="badge ${inspection.savedJudgeDeliberationInput.verificationPassed ? 'badge-admitted' : 'badge-dev-bug'}">
                              ${inspection.savedJudgeDeliberationInput.verificationPassed ? 'CLOSED RECORD VERIFIED ✓' : 'VERIFICATION FAILED ✗'}
                            </span>
                          </div>
                          <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-secondary);margin-bottom:0.4rem;">
                            SHA-256: ${esc(inspection.savedJudgeDeliberationInput.inputRecordHash)} · Captured: ${esc(inspection.savedJudgeDeliberationInput.capturedAt)}
                          </div>
                          <details>
                            <summary style="cursor:pointer;font-family:var(--font-mono);font-size:0.74rem;color:hsl(202,88%,76%);">Inspect Exact User Payload &amp; System Prompt Sent to Blind Judge</summary>
                            <pre style="margin-top:0.4rem;max-height:240px;overflow:auto;padding:0.5rem;background:rgba(0,0,0,0.45);border-radius:4px;font-size:0.7rem;white-space:pre-wrap;">${esc(inspection.savedJudgeDeliberationInput.exactUserPayloadJson)}</pre>
                          </details>
                        </div>`
                      : ''
                  }
                `
                : activeSubTab === 'WITNESSES'
                  ? (() => {
                      const activeW =
                        inspection.witnesses.find((w) => w.characterId === selectedWitnessId) ||
                        inspection.witnesses[0];
                      if (!activeW) return `<p>No callable witnesses found.</p>`;
                      return `
                        <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.65rem;">
                          ${inspection.witnesses
                            .map(
                              (w) => `
                            <button type="button" class="dev-subtab-btn ${w.characterId === activeW.characterId ? 'active' : ''}" data-dev-witness="${esc(w.characterId)}">
                              ${esc(w.fullName)} (${esc(
                                w.courtRole === 'NEUTRAL_EXPERT_OR_WITNESS'
                                  ? 'Expert'
                                  : w.courtRole === 'CLIENT_ACCUSED'
                                    ? 'Accused'
                                    : w.courtRole.replace('_WITNESS', '')
                              )})
                            </button>
                          `
                            )
                            .join('')}
                        </div>

                        <div class="dev-stat-grid">
                          <div class="dev-stat-box">
                            <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">TRUST / STRESS / DEFENSIVE</div>
                            <strong>${activeW.dynamicState.trustInPlayer} / ${activeW.dynamicState.stressLevel} / ${activeW.dynamicState.defensiveness}</strong>
                          </div>
                          <div class="dev-stat-box">
                            <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">VOICE &amp; AVATAR</div>
                            <strong>${esc(activeW.voiceConfig.fishVoiceName || activeW.voiceConfig.openAiVoiceId)} · ${esc(activeW.voiceConfig.talkingAvatarId)}</strong>
                          </div>
                          <div class="dev-stat-box">
                            <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">CONFRONTED EXHIBITS</div>
                            <strong>${esc(activeW.dynamicState.confrontedWithEvidenceIds.join(', ') || 'None yet')}</strong>
                          </div>
                        </div>

                        <!-- Facts Witness Knows -->
                        <div style="margin-bottom:0.6rem;padding:0.55rem;background:hsla(158,35%,18%,0.28);border:1px solid hsla(158,45%,50%,0.35);border-radius:4px;">
                          <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(156,58%,74%);">FACTS WITNESS GENUINELY KNOWS</div>
                          <ul style="margin:0.2rem 0 0;padding-left:1.1rem;">
                            ${activeW.factsWitnessKnows.verifiedPersonalObservations.map((o) => `<li>${esc(o)}</li>`).join('')}
                            ${activeW.factsWitnessKnows.hearsayOrThingsToldByOthers.map((h) => `<li><em>[Hearsay]</em> ${esc(h)}</li>`).join('')}
                          </ul>
                          <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:0.25rem;">
                            Known Exhibits: ${esc(activeW.factsWitnessKnows.knownDossierExhibits.map((e) => e.evidenceId).join(', ') || 'None')}
                          </div>
                        </div>

                        <!-- False Beliefs & Honest Mistakes -->
                        <div style="margin-bottom:0.6rem;padding:0.55rem;background:hsla(204,45%,20%,0.28);border:1px solid hsla(204,55%,55%,0.35);border-radius:4px;">
                          <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(202,88%,78%);">FALSE BELIEFS &amp; MISTAKEN RECOLLECTIONS (GAMEPLAY, NOT BUGS)</div>
                          ${
                            activeW.falseBeliefsAndMistakes.honestMistakesInRecollection.length === 0 &&
                            activeW.falseBeliefsAndMistakes.subjectiveBeliefsAndAssumptions.length === 0
                              ? `<div style="color:var(--text-muted);margin-top:0.15rem;">No authored memory mistakes for this witness.</div>`
                              : `<ul style="margin:0.2rem 0 0;padding-left:1.1rem;">
                                  ${activeW.falseBeliefsAndMistakes.honestMistakesInRecollection.map((m) => `<li><strong>[Mistake]</strong> ${esc(m)}</li>`).join('')}
                                  ${activeW.falseBeliefsAndMistakes.subjectiveBeliefsAndAssumptions.map((s) => `<li><strong>[Assumption]</strong> ${esc(s)}</li>`).join('')}
                                 </ul>`
                          }
                        </div>

                        <!-- Authorized Lies & Disclosure Conditions -->
                        <div style="margin-bottom:0.6rem;padding:0.55rem;background:hsla(38,55%,20%,0.26);border:1px solid hsla(39,65%,55%,0.4);border-radius:4px;">
                          <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(42,92%,76%);">AUTHORIZED LIES &amp; DISCLOSURE CONDITIONS (GAMEPLAY)</div>
                          ${
                            activeW.authorizedLiesAndDisclosureConditions.length === 0
                              ? `<div style="color:var(--text-muted);margin-top:0.15rem;">No deliberate lies authored for this witness.</div>`
                              : activeW.authorizedLiesAndDisclosureConditions
                                  .map(
                                    (lie) => `
                                  <div style="margin-top:0.3rem;padding:0.42rem;background:hsla(220,24%,10%,0.7);border-radius:4px;">
                                    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.3rem;">
                                      <strong>Topic: ${esc(lie.topic)}</strong>
                                      <span class="badge ${lie.conditionCurrentlySatisfied ? 'badge-admitted' : 'badge-dev-lie'}">
                                        ${lie.conditionCurrentlySatisfied ? 'SHIFT TRIGGER MET' : 'COVER ACTIVE'}
                                      </span>
                                    </div>
                                    <div><strong>Cover Story:</strong> “${esc(lie.coverStory)}”</div>
                                    <div><strong>Motive:</strong> ${esc(lie.motiveToConceal)}</div>
                                    <div><strong>Disclosure Condition:</strong> ${esc(lie.disclosureCondition)}</div>
                                    <div style="font-size:0.77rem;color:var(--text-muted);">Will ever fully confess on stand: <strong>${lie.willEverFullyConfess ? 'YES (if cornered)' : 'NO (never theatrical confession)'}</strong></div>
                                  </div>
                                `
                                  )
                                  .join('')
                          }
                        </div>

                        <!-- Information Witness Should NOT Know -->
                        <div style="margin-bottom:0.65rem;padding:0.55rem;background:hsla(356,55%,20%,0.26);border:1px solid hsla(356,65%,58%,0.42);border-radius:4px;">
                          <div style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(356,90%,82%);">INFORMATION WITNESS MUST NOT KNOW (LEAKING THESE = AI HALLUCINATION BUG!)</div>
                          <div style="margin-top:0.2rem;"><strong>Sealed Blind Spots:</strong></div>
                          <ul style="margin:0.15rem 0 0.4rem;padding-left:1.1rem;">
                            ${activeW.informationWitnessShouldNotKnow.explicitBlindSpots.map((b) => `<li>${esc(b)}</li>`).join('')}
                          </ul>
                          <div style="font-size:0.8rem;margin-bottom:0.25rem;">
                            <strong>Unseen Exhibits (${activeW.informationWitnessShouldNotKnow.unseenDossierExhibits.length}):</strong>
                            ${esc(activeW.informationWitnessShouldNotKnow.unseenDossierExhibits.map((e) => `${e.evidenceId} (${e.title})`).join('; ') || 'None')}
                          </div>
                          ${
                            activeW.informationWitnessShouldNotKnow.unseenTimelineEventsOutsidePresence.length > 0
                              ? `<div style="font-size:0.8rem;margin-bottom:0.25rem;">
                                  <strong>Events Outside Witness Presence:</strong>
                                  ${esc(
                                    activeW.informationWitnessShouldNotKnow.unseenTimelineEventsOutsidePresence
                                      .map((ev) => `[${ev.eventId} @ ${ev.timestamp}] ${ev.description}`)
                                      .join(' | ')
                                  )}
                                 </div>`
                              : ''
                          }
                          ${
                            activeW.informationWitnessShouldNotKnow.otherCharactersPrivateSecrets.length > 0
                              ? `<div style="font-size:0.8rem;">
                                  <strong>Other Characters’ Private Secrets:</strong>
                                  ${esc(
                                    activeW.informationWitnessShouldNotKnow.otherCharactersPrivateSecrets
                                      .map((s) => `${s.otherCharacterName}: ${s.secretSummary}`)
                                      .join(' | ')
                                  )}
                                 </div>`
                              : ''
                          }
                        </div>

                        <!-- Exact Raw System Prompt (Developer Only!) -->
                        <div>
                          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.3rem;">
                            <span style="font-family:var(--font-mono);font-size:0.72rem;color:hsl(202,88%,76%);">EXACT LIVE SYSTEM PROMPT &amp; SECRET INSTRUCTIONS (DEV-ONLY)</span>
                            <button type="button" class="dev-subtab-btn" id="btn-copy-dev-prompt" data-copy-prompt="${esc(activeW.exactLiveSystemPrompt)}">Copy Prompt</button>
                          </div>
                          <pre class="dev-terminal-pre" data-testid="dev-raw-system-prompt">${esc(activeW.exactLiveSystemPrompt)}</pre>
                        </div>
                      `;
                    })()
                  : activeSubTab === 'AUDIT'
                    ? (() => {
                        const allEntries = inspection.testimonyAudit.entries;
                        const filtered = allEntries.filter((e) => {
                          if (auditFilter === 'BUGS_ONLY') {
                            return e.isHallucinationOrBug || e.hasSelfContradiction;
                          }
                          if (auditFilter === 'LIES_AND_MISTAKES') {
                            return (
                              e.classification === 'INTENTIONAL_DECEPTION' ||
                              e.classification === 'GENUINE_MISTAKEN_BELIEF' ||
                              e.classification === 'EARNED_CONFRONTATION_SHIFT'
                            );
                          }
                          return true;
                        });

                        return `
                          <div style="padding:0.5rem 0.65rem;background:hsla(204,50%,18%,0.35);border:1px solid hsla(204,60%,58%,0.3);border-radius:4px;margin-bottom:0.6rem;font-size:0.8rem;">
                            <strong>Deterministic Sealed-Data Audit:</strong> Compares every witness answer directly against sealed <code>CanonicalTruthPrivate</code>, <code>PersonaScopedKnowledge</code>, unseen exhibits, and prior statements. <strong>A deliberate witness lie is gameplay. An AI hallucination is a bug.</strong>
                          </div>

                          <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.6rem;">
                            <button type="button" class="dev-subtab-btn ${auditFilter === 'ALL' ? 'active' : ''}" data-dev-audit-filter="ALL">
                              All Turns (${allEntries.length})
                            </button>
                            <button type="button" class="dev-subtab-btn ${auditFilter === 'LIES_AND_MISTAKES' ? 'active' : ''}" data-dev-audit-filter="LIES_AND_MISTAKES">
                              Gameplay Lies/Mistakes (${(counts?.intentionalDeception || 0) + (counts?.mistakenBelief || 0) + (counts?.earnedConfrontationShift || 0)})
                            </button>
                            <button type="button" class="dev-subtab-btn ${auditFilter === 'BUGS_ONLY' ? 'active' : ''}" data-dev-audit-filter="BUGS_ONLY">
                              Bugs &amp; Contradictions (${totalBugs + (counts?.selfContradictions || 0)})
                            </button>
                          </div>

                          ${
                            filtered.length === 0
                              ? `<p style="color:var(--text-muted);margin:0;">No witness testimony turns match this filter yet. Interrogate a witness via microphone or text to watch live audit classifications appear here.</p>`
                              : `<div style="display:flex;flex-direction:column;gap:0.5rem;">
                                  ${filtered
                                    .slice()
                                    .reverse()
                                    .map(
                                      (entry) => `
                                    <div style="padding:0.6rem;background:hsla(220,22%,14%,0.92);border:1px solid ${entry.isHallucinationOrBug ? 'hsl(356,78%,56%)' : 'hsla(204,35%,60%,0.22)'};border-radius:var(--radius-sm);">
                                      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.3rem;margin-bottom:0.3rem;">
                                        <strong>${esc(entry.characterName)} <span style="font-weight:400;color:var(--text-muted);font-size:0.76rem;">(${esc(entry.sourceChannel)} · #${entry.sequenceNumber})</span></strong>
                                        <div style="display:flex;gap:0.25rem;flex-wrap:wrap;">
                                          <span class="badge ${badgeClassForAudit(entry.classification)}">${esc(entry.classification.replace(/_/g, ' '))}</span>
                                          ${entry.hasSelfContradiction ? `<span class="badge badge-crimson">SELF-CONTRADICTION</span>` : ''}
                                        </div>
                                      </div>
                                      <div style="font-size:0.79rem;color:var(--text-muted);margin-bottom:0.2rem;"><strong>Q:</strong> ${esc(entry.counselQuestionText)}</div>
                                      <div style="font-size:0.86rem;margin-bottom:0.3rem;"><strong>A:</strong> “${esc(entry.witnessAnswerText)}”</div>
                                      <div style="font-size:0.78rem;color:hsl(202,80%,78%);margin-bottom:0.25rem;">${esc(entry.groundingSummary)}</div>
                                      ${
                                        entry.flags.length > 0
                                          ? `<div style="display:flex;flex-direction:column;gap:0.22rem;margin-top:0.25rem;padding-top:0.25rem;border-top:1px solid rgba(255,255,255,0.08);font-size:0.77rem;">
                                              ${entry.flags
                                                .map(
                                                  (fl) => `
                                                <div>
                                                  <span class="badge ${fl.isBug ? 'badge-dev-bug' : 'badge-dev-lie'}">${fl.isBug ? 'BUG' : 'GAMEPLAY'} · ${esc(fl.flagKind)}</span>
                                                  <span> ${esc(fl.summary)}</span>
                                                  <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);">Sealed Ref: ${esc(fl.sealedDataReference)}</div>
                                                </div>
                                              `
                                                )
                                                .join('')}
                                            </div>`
                                          : ''
                                      }
                                    </div>
                                  `
                                    )
                                    .join('')}
                                </div>`
                          }
                        `;
                      })()
                    : `
                      <div class="dev-stat-grid">
                        <div class="dev-stat-box">
                          <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">THIS CASE SPEND</div>
                          <strong style="color:var(--accent-brass-strong);">$${inspection.usageTelemetry.caseCostUsd.toFixed(4)}</strong>
                          <div style="font-size:0.72rem;color:var(--text-muted);">${inspection.usageTelemetry.caseCallCount} API calls</div>
                        </div>
                        <div class="dev-stat-box">
                          <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">GLOBAL SINCE KEY RESET</div>
                          <strong>$${inspection.usageTelemetry.globalSinceBaselineCostUsd.toFixed(4)}</strong>
                          <div style="font-size:0.72rem;color:var(--text-muted);">${inspection.usageTelemetry.globalSinceBaselineCallCount} calls</div>
                        </div>
                        <div class="dev-stat-box">
                          <div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">BASELINE STARTED</div>
                          <strong style="font-size:0.75rem;">${esc(inspection.usageTelemetry.baselineStartedAt ? new Date(inspection.usageTelemetry.baselineStartedAt).toLocaleTimeString() : 'All-Time')}</strong>
                          <div><button type="button" id="btn-dev-reset-spend" class="dev-subtab-btn" style="margin-top:0.25rem;min-height:28px;padding:0.15rem 0.45rem;">Zero Baseline</button></div>
                        </div>
                      </div>

                      ${renderUsageTable('BY PROVIDER', inspection.usageTelemetry.byProvider)}
                      ${renderUsageTable('BY AGENT DOMAIN', inspection.usageTelemetry.byAgent)}
                      ${renderUsageTable('BY PROCEDURAL STAGE', inspection.usageTelemetry.byStage)}

                      ${
                        inspection.usageTelemetry.recentEntries.length > 0
                          ? `<details>
                              <summary style="cursor:pointer;font-family:var(--font-mono);font-size:0.75rem;color:hsl(202,88%,76%);">Recent Individual API Calls (${inspection.usageTelemetry.recentEntries.length})</summary>
                              <div style="display:flex;flex-direction:column;gap:0.25rem;margin-top:0.4rem;">
                                ${inspection.usageTelemetry.recentEntries
                                  .slice(0, 25)
                                  .map(
                                    (e) => `
                                  <div style="padding:0.35rem 0.5rem;background:hsla(220,24%,12%,0.9);border-radius:4px;font-family:var(--font-mono);font-size:0.71rem;">
                                    <strong>${esc(e.provider.toUpperCase())}</strong> · ${esc(e.agent)} · ${esc(e.stage)} · ${esc(e.model)}
                                    <div style="color:var(--text-muted);">${esc(e.operation)} · ${e.latencyMs}ms · $${e.estimatedCostUsd.toFixed(5)}</div>
                                  </div>
                                `
                                  )
                                  .join('')}
                              </div>
                            </details>`
                          : ''
                      }
                    `
          }
        </div>
      `
          : ''
      }
    </aside>
  `;
}

export function renderVaultAndDevSettingsBlock(params: {
  devAuthorized: boolean;
  devPanelVisible: boolean;
  vaultStatus: VaultRotationStatusPublic | null;
  usage: SessionUsageSummaryPublic | null;
  lastKeyVerifyReport: Record<string, { ok: boolean; detail: string }> | null;
  adminSettings?: AdminRuntimeSettingsPublic | null;
  currentCaseProvider?: ThinkingProvider | null;
}): string {
  const {
    devAuthorized,
    devPanelVisible,
    vaultStatus,
    usage,
    lastKeyVerifyReport,
    adminSettings,
    currentCaseProvider,
  } = params;
  const sinceCost = usage?.sinceBaselineCostUsd ?? usage?.totalEstimatedCostUsd ?? 0;
  const sinceCalls = usage?.sinceBaselineCallCount ?? usage?.callCount ?? 0;
  const activeDefaultProvider: ThinkingProvider =
    adminSettings?.defaultThinkingProvider || 'CLAUDE';
  const dailyLimitUsd = adminSettings?.dailySpendLimitUsd ?? 12;
  const todaySpendUsd = adminSettings?.todaySpendUsd ?? 0;

  return `
    ${
      devAuthorized
        ? `
      <!-- 0. Admin-Only Thinking Provider (CLAUDE vs GPT) & Daily Spending Limit -->
      <div style="margin-top:0.9rem;padding-top:0.85rem;border-top:1px solid var(--border-subtle);" data-testid="admin-thinking-provider-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;margin-bottom:0.35rem;">
          <h3 style="font-size:1.12rem;">Admin AI Thinking Provider &amp; Daily Limit</h3>
          <span class="badge badge-admitted">ADMIN · ${esc(activeDefaultProvider)}</span>
        </div>
        <p style="font-size:0.8rem;color:var(--text-secondary);margin:0 0 0.5rem;">
          Controls all thinking (witnesses, opposing counsel, blind judge, mentor, referee, case creation &amp; debrief) for newly started briefs. Fish Live 3 voices stay unchanged. Every case stays permanently on the provider it started with${
            currentCaseProvider
              ? ` (current brief locked to <strong>${esc(currentCaseProvider)}</strong>)`
              : ''
          }.
        </p>

        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.65rem;" role="group" aria-label="Admin Thinking Provider">
          <button
            type="button"
            class="role-chip ${activeDefaultProvider === 'GPT' ? 'active' : ''}"
            data-admin-provider-pick="GPT"
            style="flex:1;justify-content:center;"
          >
            GPT (${esc(adminSettings?.modelsByProvider.GPT.strongModel || 'gpt-6.2-sol')} + ${esc(adminSettings?.modelsByProvider.GPT.fastWitnessModel || 'gpt-6.1-terra')})
          </button>
          <button
            type="button"
            class="role-chip ${activeDefaultProvider === 'CLAUDE' ? 'active' : ''}"
            data-admin-provider-pick="CLAUDE"
            style="flex:1;justify-content:center;"
          >
            Claude (${esc(adminSettings?.modelsByProvider.CLAUDE.strongModel || 'claude-sonnet-5-6')} + ${esc(adminSettings?.modelsByProvider.CLAUDE.fastWitnessModel || 'claude-haiku-5-5')})
          </button>
        </div>

        <form id="form-admin-daily-limit" style="display:flex;align-items:flex-end;gap:0.45rem;flex-wrap:wrap;padding:0.55rem;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
          <div style="flex:1;min-width:160px;">
            <label for="input-admin-daily-limit" style="display:block;font-family:var(--font-mono);font-size:0.72rem;margin-bottom:0.2rem;">
              DAILY SPEND LIMIT (USD/DAY UTC) · Today: $${todaySpendUsd.toFixed(4)} / $${dailyLimitUsd.toFixed(2)}
            </label>
            <input
              id="input-admin-daily-limit"
              type="number"
              step="0.5"
              min="0.5"
              max="500"
              value="${dailyLimitUsd.toFixed(2)}"
              class="input-field"
            />
          </div>
          <button class="btn btn-brass btn-compact" type="submit">Save Daily Cap</button>
        </form>
      </div>

      <!-- 1. API Key Rotation & Accurate Spend Tracking Vault (Admin Only) -->
      <div style="margin-top:0.9rem;padding-top:0.85rem;border-top:1px solid var(--border-subtle);">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;margin-bottom:0.35rem;">
          <h3 style="font-size:1.12rem;">Rotate Dedicated Game API Keys &amp; Spend Counter</h3>
          <span class="badge badge-brass">$${sinceCost.toFixed(4)} (${sinceCalls} calls)</span>
        </div>
        <p style="font-size:0.8rem;color:var(--text-secondary);margin:0 0 0.55rem;">
          Encrypted at rest with AES-256-GCM in Firestore (never logged or returned to browsers). Leave any field blank to keep its existing key unchanged.
        </p>

        ${
          vaultStatus?.spendBaselineStartedAt
            ? `<div style="font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass-strong);margin-bottom:0.5rem;">
                Active spend baseline since: ${esc(new Date(vaultStatus.spendBaselineStartedAt).toLocaleString())}
               </div>`
            : ''
        }

        ${
          lastKeyVerifyReport && Object.keys(lastKeyVerifyReport).length > 0
            ? `<div style="margin-bottom:0.6rem;padding:0.5rem;background:var(--bg-elevated);border:1px solid var(--border-strong);border-radius:var(--radius-sm);font-size:0.8rem;">
                ${Object.entries(lastKeyVerifyReport)
                  .map(
                    ([k, r]) =>
                      `<div style="display:flex;justify-content:space-between;gap:0.4rem;"><strong>${esc(k)}</strong><span style="color:${r.ok ? 'hsl(156,58%,72%)' : 'hsl(356,85%,78%)'};">${esc(r.detail)}</span></div>`
                  )
                  .join('')}
               </div>`
            : ''
        }

        <form id="form-vault-rotate-keys" style="display:flex;flex-direction:column;gap:0.48rem;">
          <div>
            <label for="input-key-fish" style="display:block;font-family:var(--font-mono);font-size:0.73rem;margin-bottom:0.15rem;">
              FISH_API_KEY ${vaultStatus?.rotatedProviders?.FISH_API_KEY ? `<span style="color:var(--accent-brass);">· rotated</span>` : ''}
            </label>
            <input id="input-key-fish" type="password" autocomplete="off" class="input-field" placeholder="Paste dedicated Fish Audio API key…" />
          </div>
          <div>
            <label for="input-key-openai" style="display:block;font-family:var(--font-mono);font-size:0.73rem;margin-bottom:0.15rem;">
              OPENAI_API_KEY ${vaultStatus?.rotatedProviders?.OPENAI_API_KEY ? `<span style="color:var(--accent-brass);">· rotated</span>` : ''}
            </label>
            <input id="input-key-openai" type="password" autocomplete="off" class="input-field" placeholder="Paste dedicated OpenAI API key…" />
          </div>
          <div>
            <label for="input-key-anthropic" style="display:block;font-family:var(--font-mono);font-size:0.73rem;margin-bottom:0.15rem;">
              ANTHROPIC_API_KEY ${vaultStatus?.rotatedProviders?.ANTHROPIC_API_KEY ? `<span style="color:var(--accent-brass);">· rotated</span>` : ''}
            </label>
            <input id="input-key-anthropic" type="password" autocomplete="off" class="input-field" placeholder="Paste dedicated Anthropic API key…" />
          </div>

          <details style="margin-top:0.15rem;">
            <summary style="cursor:pointer;font-size:0.78rem;color:var(--text-muted);">Or paste multi-line .env block (optional)</summary>
            <textarea id="textarea-vault-env" class="textarea-field" rows="3" style="margin-top:0.35rem;" placeholder="TRS_FISH_API_KEY=...\nTRS_OPENAI_API_KEY=...\nTRS_ANTHROPIC_API_KEY=..."></textarea>
          </details>

          <label style="display:flex;align-items:center;gap:0.45rem;font-size:0.82rem;margin-top:0.15rem;">
            <input id="chk-reset-spend-on-save" type="checkbox" checked />
            <span>Reset tracked spend counter baseline to <code>$0.00</code> on save</span>
          </label>

          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.2rem;">
            <button class="btn btn-brass btn-compact" style="flex:1;" type="submit">
              Encrypt, Verify &amp; Save Keys
            </button>
            <button id="btn-reset-spend-only" class="btn btn-compact" type="button">
              Zero Spend Counter
            </button>
          </div>
        </form>
      </div>
    `
        : ''
    }

    <!-- 2. Developer Debug Mode Gate (Sealed From Ordinary Players!) -->
    <div style="margin-top:1rem;padding-top:0.85rem;border-top:1px solid var(--border-subtle);">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;margin-bottom:0.35rem;">
        <h3 style="font-size:1.12rem;">Developer &amp; Admin Bench</h3>
        <span class="badge ${devAuthorized ? 'badge-admitted' : ''}">${devAuthorized ? 'AUTHORIZED' : 'SEALED'}</span>
      </div>
      <p style="font-size:0.8rem;color:var(--text-secondary);margin:0 0 0.55rem;">
        ${
          devAuthorized
            ? 'Pre-verdict ground truth, witness prompts, live testimony audit, thinking provider switcher, and spend cap controls are active.'
            : 'Restricted chambers access for game administrators.'
        }
      </p>

      ${
        devAuthorized
          ? `
            <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
              <button id="btn-toggle-dev-panel-vis" type="button" class="btn btn-brass btn-compact" style="flex:1;">
                ${devPanelVisible ? 'Hide Persistent Debug Panel' : 'Show Persistent Debug Panel'}
              </button>
              <button id="btn-lock-dev-mode" type="button" class="btn btn-compact">
                Exit Developer Mode
              </button>
            </div>
          `
          : `
            <form id="form-unlock-dev-mode" style="display:flex;gap:0.45rem;flex-wrap:wrap;">
              <input id="input-dev-access-code" type="password" autocomplete="off" class="input-field" style="flex:1;min-width:180px;" placeholder="Developer Access Code…" required />
              <button class="btn btn-brass btn-compact" type="submit">Unlock Dev Bench</button>
            </form>
          `
      }
    </div>
  `;
}
