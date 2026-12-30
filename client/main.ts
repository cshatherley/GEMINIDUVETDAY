/**
 * THE RECORD STANDS — Mobile-First Interactive Courtroom Application Controller
 *
 * Implements the full end-to-end playable flow on Android Portrait & Desktop:
 * A. Arrival, New Game (fresh Umpire compilation), Resume & Labelled Replay
 * B. Umpire Background Compilation Desk with spoken greeting & durable polling
 * C. Briefing, Searchable Dossier, Multi-Page Vellum Reader, Photo Zoom, Compare A/B & Notebook
 * D. Live Two-Way Voice (`gpt-live-1.1` patient guard + PTT) & Talking Avatar (`832x468` WebRTC)
 * E. Full Courtroom: Opening, Direct/Cross, Exhibit Admission, Objections, Spoken Closing,
 *    Blind Anthropic Judgment, and Post-Lock Sealed Truth Comparison.
 */

import type {
  AdvocateRole,
  LegalRuleSummary,
  ObjectionGround,
  ProceduralStage,
} from '../src/shared/rules.js';
import {
  applyMishearingSuggestionAtPosition,
  resolveSpeechAudioRetryFeedback,
  splitJudgmentReasonsAndFinalVerdict,
} from '../src/shared/completion-utils.js';
import {
  highlightSearchTermsHtml,
  searchEntireCaseRecord,
} from '../src/shared/case-search.js';
import { renderCourtroomV3Layout } from './courtroom-v3-ui.js';
import {
  PORTRAIT_SILHOUETTE_SVG_DATA_URI,
  renderAssizeCrestSvg,
  renderLetterpressVerdictStamp,
  renderSvgIcon,
  renderWaxSealSvg,
} from './assize-svg-art.js';
import { STAGE_LABELS } from '../src/shared/rules.js';
import {
  deriveEffectiveTrialState,
  getEligibleTrialWitnessesForSide,
  type CaseHistoryEntryPublic,
  type CasePublic,
  type EvidenceCategory,
  type EvidenceItemPublic,
  type LiveWitnessNoteEntry,
  type PlayerAccountSummaryPublic,
  type PostVerdictRevealPublic,
  type SpeechChunkGapWarning,
  type SpeechMishearingSuggestion,
  type ThinkingProvider,
  type UmpireJobStatusPublic,
  type VoiceReasoningEngine,
  type WitnessPrepQuestion,
  type WitnessQuestionScope,
} from '../src/shared/types.js';
import type {
  AdminRuntimeSettingsPublic,
  DeveloperCaseInspectionBundle,
} from '../src/shared/dev-types.js';
import {
  apiClient,
  ApiHttpError,
  getSavedEngineMode,
  hasExplicitSavedEngineMode,
  setSavedDevToken,
  setSavedEngineMode,
  setSavedPasscode,
  setSavedSessionToken,
  type GuidedPromptInfo,
  type SessionUsageSummaryPublic,
  type VaultRotationStatusPublic,
} from './api-client.js';
import { CourtAudioAndAvatarController } from './audio-engine.js';
import {
  renderCounselAccountModal,
  renderPersistentCaseLibrary,
  type CaseLibraryTab,
} from './case-library-ui.js';
import {
  describeExhibitCourtStatus,
  renderInterviewScratchpadPanel,
  type ScratchpadSubTab,
} from './interview-scratchpad-ui.js';
import {
  renderPersistentDeveloperDebugPanel,
  renderPostCaseScoringAndAnalysis,
  renderVaultAndDevSettingsBlock,
} from './postcase-and-dev-ui.js';
import { getJudicialFormsOfAddress } from '../src/shared/completion-utils.js';
import {
  copyTextToClipboard,
  formatAllPinnedNotesForCopy,
  formatCastRoleDisplay,
  formatDossierDocumentForCopy,
  formatFullNotebookForCopy,
  formatFullTranscriptForCopy,
  formatJudgmentAndVerdictForCopy,
  formatLiveNotesForCopy,
  formatPinnedNoteForCopy,
  formatPostCaseReportForCopy,
  formatSingleUtteranceForCopy,
  formatWitnessQuestionSheetForCopy,
  renderFormattedUtteranceHtml,
} from './copy-utils.js';

type ActiveView = 'ARRIVAL' | 'COMPILING' | 'CASE_WORKSPACE';
type WorkspaceTab = 'DOSSIER' | 'SPEAK' | 'NOTEBOOK' | 'DOCKET';

interface AppState {
  view: ActiveView;
  loadingMessage: string | null;
  toastMessage: string | null;
  toastTone: 'INFO' | 'WARN' | 'SUCCESS';
  passcodeRequired: boolean;
  passcodeUnlocked: boolean;

  account: PlayerAccountSummaryPublic | null;
  libraryTab: CaseLibraryTab;
  libraryTabManuallySelected: boolean;
  recoverDrawerOpen: boolean;
  recoverCodeDraft: string;

  providers: Record<string, { configured: boolean; pinnedModel?: string; notes?: string }>;
  vaultStatus: VaultRotationStatusPublic | null;
  usageSummary: SessionUsageSummaryPublic | null;
  lastKeyVerifyReport: Record<string, { ok: boolean; detail: string }> | null;

  // Developer Debug Mode state (strictly gated by server-verified developerAuthorized)
  devAuthorized: boolean;
  devPanelVisible: boolean;
  devPanelExpanded: boolean;
  devActiveSubTab: 'TRUTH' | 'WITNESSES' | 'AUDIT' | 'COSTS';
  devSelectedWitnessId: string | null;
  devAuditFilter: 'ALL' | 'BUGS_ONLY' | 'LIES_AND_MISTAKES';
  devInspection: DeveloperCaseInspectionBundle | null;
  adminSettings: AdminRuntimeSettingsPublic | null;
  devLoading: boolean;

  selectedEngine: VoiceReasoningEngine;
  rules: LegalRuleSummary[];
  history: CaseHistoryEntryPublic[];
  activeJob: UmpireJobStatusPublic | null;
  selectedNewGameRole: 'AUTO' | AdvocateRole;
  notifyWhenReady: boolean;

  currentCase: CasePublic | null;
  guidedPrompt: GuidedPromptInfo | null;
  postVerdictReveal: PostVerdictRevealPublic | null;
  verdictOutcomeRevealedByCase: Record<string, boolean>;

  // Workspace UI state
  activeTab: WorkspaceTab;
  theaterCollapsed: boolean;
  selectedCategory: 'ALL' | 'BOOKMARKS' | EvidenceCategory;
  searchQuery: string;
  selectedEvidenceId: string | null;
  selectedPageNumber: number;
  comparePinA: string | null;
  comparePinB: string | null;
  compareModeOpen: boolean;
  compareMobileSlot: 'A' | 'B';
  zoomedImageUrl: string | null;

  // Voice & Avatar UI state
  selectedCharacterId: string | null;
  voiceCallStatus: string;
  voiceCallDetail: string;
  avatarVideoState: 'IDLE' | 'CONNECTING' | 'LIVE' | 'MUTED' | 'FALLBACK';
  avatarFallbackReason: string;
  liveRollingSpeaker: string;
  liveRollingText: string;
  voiceLevel: number;
  lastAudioLatencyMs: number | null;
  lastAvatarLatencyMs: number | null;
  shownExhibitInCall: string | null;
  lastShownReceiptMessage: string | null;
  liveExhibitPickerOpen: boolean;
  liveExhibitFilter: string;
  transcriptSearch: string;
  lastCopiedBadgeKey: string | null;
  opponentSilentPace: boolean;
  latestOpponentTenderedEvidenceId: string | null;

  // Interview & Cross-Examination Preparation Scratchpad UI state
  scratchpadExpanded: boolean;
  scratchpadSubTab: ScratchpadSubTab;
  scratchpadQuestionScope: WitnessQuestionScope;
  scratchpadQuestionScopeManuallySet: boolean;
  scratchpadHideFinished: boolean;
  scratchpadCharacterId: string | null;
  scratchpadDraftQuestion: string;
  scratchpadDraftExhibitId: string;
  scratchpadEditingQuestionId: string | null;
  scratchpadEditingQuestionText: string;
  scratchpadPinFilter: string;
  scratchpadPeekEvidenceId: string | null;
  scratchpadPeekPageNumber: number;
  scratchpadLiveNoteDraft: string;
  scratchpadLiveNoteExhibitId: string;
  scratchpadLiveNoteContradiction: boolean;
  scratchpadLiveNotesScope: 'CURRENT_WITNESS' | 'ALL_WITNESSES';
  scratchpadSyncStatus: 'IDLE' | 'SAVING' | 'SAVED';

  // Private Teleprompter & Monologue Recording (Opening & Closing + Live Witness Call)
  teleprompterExpanded: boolean;
  teleprompterTab: 'OUTLINE' | 'THEORY' | 'EXHIBITS';
  monologueRecording: boolean;
  monologueDraftText: string;
  monologueOriginalSttText: string | null;
  monologueSttSuggestions: SpeechMishearingSuggestion[];
  monologueChunkWarnings: SpeechChunkGapWarning[];
  activeMonologueStopper:
    | (() => Promise<{
        base64: string;
        mimeType: string;
        interimText: string;
        audioChunks?: Array<{ audioBase64: string; mimeType: string }>;
      }>)
    | null;

  clerkEnquiryInFlight: boolean;
  clerkEnquiryPrecheckMsg: string | null;
  waxSealCracking: boolean;

  // Modals
  activeModal:
    | null
    | 'RULES'
    | 'SETTINGS'
    | 'PASSCODE'
    | 'COUNSEL_ACCOUNT'
    | 'TENDER_EXHIBIT'
    | 'RAISE_OBJECTION'
    | 'POINT_OF_ORDER'
    | 'CONFIRM_PHASE_END'
    | 'CONFIRM_CONSULTATION'
    | 'FIX_STT_TYPO'
    | 'PIN_NOTE'
    | 'COPY_FALLBACK'
    | 'LEADS_DRAWER';
  clerkEnquiryDidYouMean?: { leadId: string; label: string } | null;
  clerkEnquiryPendingConfirm?: {
    leadId?: string;
    somethingElseQuery?: string;
    label: string;
    reason: string;
  } | null;
  modalTargetEvidenceId?: string;
  modalTargetUtteranceId?: string;
  modalObjectionTargetEvidenceId?: string;
  pendingPhaseEndKind?:
    | 'CONCLUDE_EXAM'
    | 'REST_CASE'
    | 'HANDOVER_AFTER_OPPONENT_REST'
    | 'ADVANCE_TO_CROWN_CASE';
  pendingPhaseEndTitle?: string;
  pendingPhaseEndBody?: string;
  pendingPhaseEndZeroWitnesses?: boolean;
  modalOpenedAtMs?: number;
  modalSttDraft?: string;
  pendingConsultationQuestion?: string;
  proceduralHelpReply?: string;
  copyFallbackTitle?: string;
  copyFallbackText?: string;
}

function buildClientTailoredExhibitFoundation(
  doc: CasePublic['dossier'][number] | undefined,
  c: CasePublic
): string {
  const judgeMember = c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
  const honorific = getJudicialFormsOfAddress(judgeMember?.fullName).directHonorific;
  const sideLabel = c.playerRole === 'PROSECUTION' ? 'the Crown' : 'the Defence';
  if (!doc) {
    return `${honorific}, ${sideLabel} tenders this exhibit into the Court Record under Assize Code § 3.`;
  }
  const activeWitness = c.activeWitnessId
    ? c.cast.find((w) => w.characterId === c.activeWitnessId)
    : undefined;
  const dateClause = doc.documentDate ? `, dated ${doc.documentDate}` : '';
  const cleanProv = (doc.provenanceSummary || '').trim().replace(/\.$/, '');
  const authBasis =
    doc.authenticityRequirement === 'AGREED_DISCLOSURE'
      ? cleanProv
        ? `produced from ${cleanProv.charAt(0).toLowerCase() + cleanProv.slice(1)}`
        : 'of agreed provenance in the disclosed file'
      : activeWitness && doc.authenticatingCharacterIds.includes(activeWitness.characterId)
        ? `authenticated in open court by ${activeWitness.fullName}`
        : 'authenticated under Assize Code § 3';

  const purposeByCategory: Record<string, string> = {
    WITNESS_STATEMENTS: 'to place the witness’s signed account before the Court',
    INTERVIEW_TRANSCRIPTS: 'to establish the recorded prior answers put during examination',
    FORENSIC_AND_TECHNICAL: 'to establish the forensic examination findings and device timings',
    LOGS_AND_RECORDS: 'to establish the contemporaneous logged entries and chronology recorded therein',
    CORRESPONDENCE: 'to establish the contemporaneous communication recorded on its face',
    VISUAL_EXHIBITS: 'to place the contemporaneous physical entry recorded on its face before the Court',
    AUDIO_EXHIBITS: 'to place the recorded audio communication and its timestamp on the Court Record',
    INCIDENT_REPORTS: 'to establish the recorded operational chronology',
  };
  const purpose =
    purposeByCategory[doc.category] ||
    'as contemporaneous evidence directly relevant to the matters in issue';

  return `${honorific}, ${sideLabel} tenders ${doc.evidenceId} ("${doc.title}"${dateClause}), ${authBasis}, ${purpose} under Assize Code § 3.`;
}

const audioCtrl = new CourtAudioAndAvatarController();
let jobPollTimer: number | null = null;
let scratchpadSaveChain: Promise<void> = Promise.resolve();
let scratchpadInFlightCount = 0;
let freeformSaveTimer: number | null = null;
let copyFlashTimer: number | null = null;
let lastRenderedView: AppState['view'] = 'ARRIVAL';
let lastRenderedTab: WorkspaceTab = 'DOSSIER';

const state: AppState = {
  view: 'ARRIVAL',
  loadingMessage: null,
  toastMessage: null,
  toastTone: 'INFO',
  passcodeRequired: false,
  passcodeUnlocked: true,

  account: null,
  libraryTab: 'RESUME',
  libraryTabManuallySelected: false,
  recoverDrawerOpen: false,
  recoverCodeDraft: '',

  providers: {},
  vaultStatus: null,
  usageSummary: null,
  lastKeyVerifyReport: null,

  devAuthorized: false,
  devPanelVisible: true,
  devPanelExpanded: false,
  devActiveSubTab: 'TRUTH',
  devSelectedWitnessId: null,
  devAuditFilter: 'ALL',
  devInspection: null,
  adminSettings: null,
  devLoading: false,

  selectedEngine: getSavedEngineMode(),
  rules: [],
  history: [],
  activeJob: null,
  selectedNewGameRole: 'AUTO',
  notifyWhenReady: false,

  currentCase: null,
  guidedPrompt: null,
  postVerdictReveal: null,
  verdictOutcomeRevealedByCase: {},

  activeTab: 'DOSSIER',
  theaterCollapsed: false,
  selectedCategory: 'ALL',
  searchQuery: '',
  selectedEvidenceId: null,
  selectedPageNumber: 1,
  comparePinA: null,
  comparePinB: null,
  compareModeOpen: false,
  compareMobileSlot: 'A',
  zoomedImageUrl: null,

  selectedCharacterId: null,
  voiceCallStatus: 'IDLE',
  voiceCallDetail: 'Tap Start Voice Call to speak via your microphone',
  avatarVideoState: 'IDLE',
  avatarFallbackReason: '',
  liveRollingSpeaker: '',
  liveRollingText: '',
  voiceLevel: 0,
  lastAudioLatencyMs: null,
  lastAvatarLatencyMs: null,
  shownExhibitInCall: null,
  lastShownReceiptMessage: null,
  liveExhibitPickerOpen: false,
  liveExhibitFilter: '',
  transcriptSearch: '',
  lastCopiedBadgeKey: null,
  opponentSilentPace: false,
  latestOpponentTenderedEvidenceId: null,

  scratchpadExpanded: true,
  scratchpadSubTab: 'QUESTIONS',
  scratchpadQuestionScope: 'INTERVIEW',
  scratchpadQuestionScopeManuallySet: false,
  scratchpadHideFinished: false,
  scratchpadCharacterId: null,
  scratchpadDraftQuestion: '',
  scratchpadDraftExhibitId: '',
  scratchpadEditingQuestionId: null,
  scratchpadEditingQuestionText: '',
  scratchpadPinFilter: '',
  scratchpadPeekEvidenceId: null,
  scratchpadPeekPageNumber: 1,
  scratchpadLiveNoteDraft: '',
  scratchpadLiveNoteExhibitId: '',
  scratchpadLiveNoteContradiction: false,
  scratchpadLiveNotesScope: 'CURRENT_WITNESS',
  scratchpadSyncStatus: 'IDLE',

  teleprompterExpanded: true,
  teleprompterTab: 'OUTLINE',
  monologueRecording: false,
  monologueDraftText: '',
  monologueOriginalSttText: null,
  monologueSttSuggestions: [],
  monologueChunkWarnings: [],
  activeMonologueStopper: null,
  clerkEnquiryInFlight: false,
  clerkEnquiryPrecheckMsg: null,
  waxSealCracking: false,

  activeModal: null,
};

function markVerdictOutcomeRevealed(caseId: string): void {
  state.verdictOutcomeRevealedByCase[caseId] = true;
  try {
    localStorage.setItem(`trs_verdict_revealed_${caseId}`, '1');
  } catch {
    // ignore storage quota errors
  }
}

function isVerdictOutcomeRevealed(c: CasePublic): boolean {
  if (!c.verdict) return false;
  if (c.currentStage === 'POST_TRIAL_REVEAL' || Boolean(state.postVerdictReveal)) {
    return true;
  }
  if (state.verdictOutcomeRevealedByCase[c.caseId] === true) {
    return true;
  }
  try {
    if (localStorage.getItem(`trs_verdict_revealed_${c.caseId}`) === '1') {
      state.verdictOutcomeRevealedByCase[c.caseId] = true;
      return true;
    }
  } catch {
    // ignore
  }
  // Review Item 19: Never default to true on a reload while reasons are still being delivered!
  return false;
}

function syncDefaultLibraryTab(): void {
  if (state.libraryTabManuallySelected) return;
  const hasActive = state.history.some((h) => !h.verdictOutcome);
  state.libraryTab = hasActive ? 'RESUME' : 'NEW_CASE';
}

function esc(s: string | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg: string, tone: AppState['toastTone'] = 'INFO'): void {
  state.toastMessage = msg;
  state.toastTone = tone;
  render();
  window.setTimeout(() => {
    if (state.toastMessage === msg) {
      state.toastMessage = null;
      render();
    }
  }, 4200);
}

async function triggerCopyWithFeedback(
  text: string,
  label: string,
  badgeKey?: string
): Promise<void> {
  const outcome = await copyTextToClipboard(text);
  if (outcome.ok) {
    if (badgeKey) {
      state.lastCopiedBadgeKey = badgeKey;
      if (copyFlashTimer !== null) window.clearTimeout(copyFlashTimer);
      copyFlashTimer = window.setTimeout(() => {
        copyFlashTimer = null;
        if (state.lastCopiedBadgeKey === badgeKey) {
          state.lastCopiedBadgeKey = null;
          render();
        }
      }, 1800);
    }
    showToast(`Copied ${label} to clipboard.`, 'SUCCESS');
    return;
  }

  state.copyFallbackTitle = label;
  state.copyFallbackText = text;
  state.activeModal = 'COPY_FALLBACK';
  render();
  const fallbackTa = document.getElementById('textarea-copy-fallback') as HTMLTextAreaElement | null;
  if (fallbackTa) {
    fallbackTa.focus({ preventScroll: true });
    fallbackTa.select();
  }
}

/**
 * Atomically switches the active participant/witness across portrait, TalkingAvatar mount,
 * live caption strip, transcript feed, and scratchpad so stale dialogue or names from a
 * previous witness can NEVER linger over the new witness's portrait (Item 9).
 */
async function switchActiveCharacter(c: CasePublic, nextCharId: string): Promise<void> {
  const isDifferent = state.selectedCharacterId !== nextCharId;
  if (isDifferent && audioCtrl.liveCallOpen) {
    await audioCtrl.stopLiveCharacterCall();
  }
  if (isDifferent) {
    state.liveRollingSpeaker = '';
    state.liveRollingText = '';
    state.shownExhibitInCall = null;
    state.liveExhibitPickerOpen = false;
    state.liveExhibitFilter = '';
    state.avatarVideoState = 'IDLE';
    state.avatarFallbackReason = '';
    state.voiceCallStatus = 'IDLE';
    state.voiceCallDetail = 'Tap Start Voice Call to speak via your microphone';
    state.transcriptSearch = '';
    if (state.devAuthorized) {
      state.devSelectedWitnessId = nextCharId;
    }
  }
  state.selectedCharacterId = nextCharId;
  state.scratchpadCharacterId = nextCharId;
  state.scratchpadEditingQuestionId = null;
  render();
}

function enqueueScratchpadSave(
  caseId: string,
  patch: Partial<CasePublic['notebook']>,
  opts?: { skipRenderOnComplete?: boolean }
): void {
  scratchpadInFlightCount += 1;
  state.scratchpadSyncStatus = 'SAVING';
  scratchpadSaveChain = scratchpadSaveChain
    .then(async () => {
      const r = await apiClient.saveNotebook(caseId, patch);
      scratchpadInFlightCount = Math.max(0, scratchpadInFlightCount - 1);
      if (state.currentCase?.caseId === caseId && scratchpadInFlightCount === 0) {
        state.currentCase.notebook = {
          ...state.currentCase.notebook,
          ...r.caseData.notebook,
        };
        if (r.guidedPrompt) state.guidedPrompt = r.guidedPrompt;
        state.scratchpadSyncStatus = 'SAVED';
        if (!opts?.skipRenderOnComplete) {
          render();
        } else {
          const badgeParent = document.querySelector('.scratchpad-header-bar');
          if (badgeParent) {
            render();
          }
        }
      }
    })
    .catch((err) => {
      scratchpadInFlightCount = Math.max(0, scratchpadInFlightCount - 1);
      state.scratchpadSyncStatus = 'IDLE';
      showToast(err instanceof Error ? err.message : 'Could not save scratchpad note', 'WARN');
    });
}

async function refreshDeveloperInspection(silent = true): Promise<void> {
  if (!state.devAuthorized || !state.currentCase) return;
  if (!silent) {
    state.devLoading = true;
    render();
  }
  try {
    const out = await apiClient.inspectCaseAsDeveloper(state.currentCase.caseId);
    state.devInspection = out.inspection;
    if (
      !state.devSelectedWitnessId ||
      !out.inspection.witnesses.some((w) => w.characterId === state.devSelectedWitnessId)
    ) {
      state.devSelectedWitnessId =
        state.selectedCharacterId &&
        out.inspection.witnesses.some((w) => w.characterId === state.selectedCharacterId)
          ? state.selectedCharacterId
          : out.inspection.witnesses[0]?.characterId || null;
    }
  } catch (err) {
    if (err instanceof ApiHttpError && err.status === 403) {
      state.devAuthorized = false;
      state.devInspection = null;
      state.adminSettings = null;
      setSavedDevToken('');
    }
  } finally {
    state.devLoading = false;
    render();
  }
}

async function refreshAdminSettings(): Promise<void> {
  if (!state.devAuthorized) {
    state.adminSettings = null;
    return;
  }
  try {
    const out = await apiClient.getAdminSettings();
    state.adminSettings = out.adminSettings;
  } catch (err) {
    if (err instanceof ApiHttpError && err.status === 403) {
      state.devAuthorized = false;
      state.adminSettings = null;
      setSavedDevToken('');
    }
  }
}

async function bootstrap(): Promise<void> {
  try {
    const health = await apiClient.getHealth();
    state.passcodeRequired = health.passcodeRequired;
    state.providers = health.providers;
    if (health.defaultEngine && !hasExplicitSavedEngineMode()) {
      state.selectedEngine = health.defaultEngine;
      setSavedEngineMode(health.defaultEngine);
    }

    const sess = await apiClient.getSession();
    state.passcodeUnlocked = true;
    state.account = sess.account || null;
    state.providers = sess.providers;
    state.vaultStatus = sess.vaultStatus || null;
    state.usageSummary = sess.usage || null;
    state.devAuthorized = Boolean(sess.developerAuthorized);
    if (state.devAuthorized) {
      await refreshAdminSettings();
    }
    if (sess.defaultEngine && !hasExplicitSavedEngineMode()) {
      state.selectedEngine = sess.defaultEngine;
      setSavedEngineMode(sess.defaultEngine);
    }
    state.rules = sess.rules;
    state.history = sess.history;
    state.activeJob = sess.activeJob;
    syncDefaultLibraryTab();

    // Convenience `?dev=1` query shortcut opens Audio & Vault / Developer Bench unlock modal
    if (window.location.search.includes('dev=1') && !state.devAuthorized) {
      state.activeModal = 'SETTINGS';
    }

    // Resume last case from URL hash if present (`#case=case_...`)
    const hashMatch = window.location.hash.match(/case=([a-zA-Z0-9_-]+)/);
    if (hashMatch?.[1]) {
      await openCaseById(hashMatch[1]);
      return;
    }

    if (
      state.activeJob &&
      state.activeJob.stage !== 'READY' &&
      state.activeJob.stage !== 'CANCELLED'
    ) {
      state.view = 'COMPILING';
      startJobPolling(state.activeJob.jobId);
    }
  } catch (err) {
    if (err instanceof ApiHttpError && err.code === 'PASSCODE_REQUIRED') {
      state.passcodeUnlocked = false;
      state.activeModal = 'PASSCODE';
    } else {
      showToast(err instanceof Error ? err.message : 'Connection error', 'WARN');
    }
  }
  render();
}

let pendingAutoGreetingJobId: string | null = null;
const autoPlayedGreetingJobIds = new Set<string>();

function maybeAutoPlayChiefClerkGreeting(job: UmpireJobStatusPublic | null): void {
  if (!job || !job.umpireGreetingAudioUrl) return;
  if (pendingAutoGreetingJobId !== job.jobId) return;
  if (autoPlayedGreetingJobIds.has(job.jobId)) return;
  autoPlayedGreetingJobIds.add(job.jobId);
  pendingAutoGreetingJobId = null;
  void audioCtrl.playRecordedClipUrl(job.umpireGreetingAudioUrl, {
    onStateChange: () => render(),
  });
}

function startJobPolling(jobId: string): void {
  if (jobPollTimer) window.clearInterval(jobPollTimer);
  jobPollTimer = window.setInterval(async () => {
    try {
      const prevStage = state.activeJob?.stage;
      const status = await apiClient.getJobStatus(jobId);
      state.activeJob = status;
      maybeAutoPlayChiefClerkGreeting(status);
      if (
        status.stage === 'READY' ||
        status.stage === 'FAILED' ||
        status.stage === 'CANCELLED'
      ) {
        if (jobPollTimer) {
          window.clearInterval(jobPollTimer);
          jobPollTimer = null;
        }
        if (status.stage === 'READY' && prevStage !== 'READY') {
          audioCtrl.playUiChime('READY');
          if (state.notifyWhenReady && 'Notification' in window && Notification.permission === 'granted') {
            new Notification('The Record Stands — Brief Ready', {
              body: status.statusHeadline,
            });
          }
          const sess = await apiClient.getSession();
          state.account = sess.account || state.account;
          state.history = sess.history;
          syncDefaultLibraryTab();
        }
      }
      render();
    } catch {
      // keep polling resilient across mobile Wi-Fi / cell handoffs
    }
  }, 2500);
}

async function openCaseById(caseId: string): Promise<void> {
  audioCtrl.stopRecordedClip();
  await audioCtrl.stopLiveCharacterCall();
  state.loadingMessage = 'Opening Chambers Brief…';
  render();
  try {
    const { caseData, guidedPrompt } = await apiClient.getCase(caseId);
    state.currentCase = caseData;
    state.guidedPrompt = guidedPrompt;
    state.postVerdictReveal = null;
    state.devInspection = null;
    state.view = 'CASE_WORKSPACE';
    const isTrialStage =
      caseData.currentStage === 'TRIAL_OPENING' ||
      caseData.currentStage === 'TRIAL_PROSECUTION_CASE' ||
      caseData.currentStage === 'TRIAL_DEFENCE_CASE' ||
      caseData.currentStage === 'TRIAL_CLOSING';
    state.activeTab =
      caseData.verdict || caseData.currentStage === 'POST_TRIAL_REVEAL'
        ? 'DOCKET'
        : isTrialStage
          ? 'SPEAK'
          : 'DOSSIER';
    state.selectedEvidenceId = caseData.dossier[0]?.evidenceId || null;
    state.selectedPageNumber = 1;
    const defaultChar =
      caseData.activeWitnessId ||
      caseData.cast.find((c) => c.canInterviewPreTrial)?.characterId ||
      caseData.cast.find((c) => c.canCallAtTrial)?.characterId ||
      null;
    state.selectedCharacterId = defaultChar;
    state.scratchpadCharacterId = defaultChar;
    state.scratchpadQuestionScope = isTrialStage ? 'COURT' : 'INTERVIEW';
    state.scratchpadQuestionScopeManuallySet = false;
    state.scratchpadPeekEvidenceId = null;
    state.scratchpadEditingQuestionId = null;
    state.scratchpadSyncStatus = 'IDLE';
    state.liveRollingSpeaker = '';
    state.liveRollingText = '';
    state.shownExhibitInCall = null;
    state.lastShownReceiptMessage = null;
    state.latestOpponentTenderedEvidenceId = null;
    state.liveExhibitPickerOpen = false;
    state.liveExhibitFilter = '';
    state.avatarVideoState = 'IDLE';
    state.avatarFallbackReason = '';
    state.devSelectedWitnessId = defaultChar;
    window.location.hash = `case=${caseData.caseId}`;

    if (caseData.currentStage === 'POST_TRIAL_REVEAL' && caseData.verdict) {
      const rev = await apiClient.unsealTruthReveal(caseData.caseId);
      state.postVerdictReveal = rev.reveal;
    }
    if (state.devAuthorized) {
      await refreshDeveloperInspection(true);
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not open case', 'WARN');
  } finally {
    state.loadingMessage = null;
    render();
  }
}

function getActiveSceneBackdrop(c: CasePublic): string {
  if (c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION') {
    return '/assets/scenes/interview-room.jpg';
  }
  return '/assets/scenes/assize-courtroom.jpg';
}

function getDisplayCharacter(c: CasePublic) {
  const isExam =
    c.currentStage === 'TRIAL_PROSECUTION_CASE' || c.currentStage === 'TRIAL_DEFENCE_CASE';
  const eff = isExam ? deriveEffectiveTrialState(c) : null;
  const oppCharId = c.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL')?.characterId;

  const targetId = isExam
    ? c.activeWitnessId ||
      (eff?.turnOwner === 'OPPOSING_COUNSEL' ? oppCharId : state.selectedCharacterId)
    : c.currentStage === 'VERDICT_DELIBERATION' || c.currentStage === 'VERDICT_LOCKED'
      ? c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE')?.characterId
      : state.selectedCharacterId;
  return (
    c.cast.find((m) => m.characterId === targetId) ||
    c.cast.find((m) => m.canCallAtTrial) ||
    c.cast[0]!
  );
}

/* ==========================================================================
   RENDER FUNCTIONS
   ========================================================================== */

function renderArrivalView(): string {
  return `
    <main class="arrival-hero">
      <header class="arrival-topbar">
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
          ${renderAssizeCrestSvg(30)}
          <span class="badge badge-brass">Old St. Jude’s Sessions House</span>
          ${
            state.devAuthorized
              ? `<span class="badge" style="background:hsl(204,68%,36%);color:#fff;border-color:hsl(204,80%,65%);">DEV MODE</span>`
              : ''
          }
        </div>
        <div style="display:flex;gap:0.45rem;">
          <button id="btn-open-rules" class="btn btn-compact" type="button">Assize Code</button>
          <button id="btn-open-settings" class="btn btn-compact" type="button">Audio &amp; Settings</button>
        </div>
      </header>

      <section class="arrival-center">
        <div style="display:flex;justify-content:center;margin-bottom:0.35rem;">${renderAssizeCrestSvg(52)}</div>
        <div class="jurisdiction-kicker">High Court of Assize · Metropolitan Circuit of New Albion</div>
        <h1 class="hero-title">THE RECORD STANDS</h1>
        <p class="hero-subtitle">Advocacy, Live Cross-Examination &amp; The Blind Bench</p>
        <p class="hero-lead">
          Every brief is prepared fresh around a sealed hidden truth. Question witnesses naturally with your voice, decide what enters the closed Court Record, and argue before an independent Judge who never sees what really happened.
        </p>
        <p class="ai-disclosure-footer" style="padding:0 0 0.5rem;">
          All witnesses, opposing counsel, and the Presiding Judge in this fictional courtroom game are played by AI.
        </p>

        ${
          Object.keys(state.providers).length > 0 &&
          (!(state.providers.fishLive3Claude?.configured || state.providers.openai?.configured) ||
            !state.providers.anthropicJudge?.configured)
            ? `
          <div class="chamber-card" style="border-color:var(--accent-amber-warn);">
            <span class="badge badge-brass">One-Time Setup</span>
            <p style="margin:0.4rem 0 0.7rem;font-size:0.9rem;">
              Live AI keys are not yet loaded. Tap below to open Audio &amp; Settings.
            </p>
            <button id="btn-setup-vault-banner" class="btn btn-brass btn-block" type="button">Open Audio &amp; Settings</button>
          </div>
        `
            : ''
        }

        ${renderPersistentCaseLibrary({
          account: state.account,
          history: state.history,
          activeJob: state.activeJob,
          activeLibraryTab: state.libraryTab,
          recoverDrawerOpen: state.recoverDrawerOpen,
          recoverCodeDraft: state.recoverCodeDraft,
          selectedNewGameRole: state.selectedNewGameRole,
          selectedEngine: state.selectedEngine,
        })}
      </section>

      <footer class="fictional-footer">
        Work of original interactive fiction · High Court of Assize of New Albion · No real cases, persons, or legal advice.
      </footer>
    </main>
  `;
}

function renderCompilingView(): string {
  const job = state.activeJob;
  if (!job) return renderArrivalView();

  const stages: Array<{ id: UmpireJobStatusPublic['stage']; label: string }> = [
    { id: 'ESTABLISHING_CASE', label: '1. Establishing original case concept & sealed factual ledger' },
    { id: 'COMPILING_EVIDENCE', label: '2. Drafting disclosure bundle, logs, statements & distractors' },
    { id: 'GENERATING_MEDIA', label: '3. Developing photographic plates & recorded audio exhibits' },
    { id: 'CASTING_PERSONAS_AND_AVATARS', label: '4. Preparing witnesses, voices & courtroom portraits' },
    { id: 'CONFIGURING_COURT_AND_TUTOR', label: '5. Briefing blind opposing counsel & courtroom boundaries' },
    { id: 'VALIDATING_INTEGRITY', label: '6. Auditing timeline causality & blind-judge isolation' },
  ];

  const elapsedSec = Math.floor(job.elapsedMs / 1000);
  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;

  return `
    <main class="compile-screen">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.8rem;">
        <button id="btn-back-arrival" class="btn btn-compact" type="button">← Chambers Hall</button>
        <span class="badge badge-brass">Elapsed ${mins}m ${secs < 10 ? '0' : ''}${secs}s</span>
      </div>

      <div class="jurisdiction-kicker">Umpire Case Compilation · Fresh On-Demand Build</div>
      <h1 style="font-size:2rem;margin-bottom:0.4rem;">Preparing Your Assize Brief</h1>

      <div class="umpire-quote-box">
        <div style="font-family:var(--font-mono);font-size:0.75rem;color:var(--accent-brass);margin-bottom:0.25rem;">CHIEF CLERK &amp; UMPIRE</div>
        <p style="margin:0 0 0.65rem;font-family:var(--font-serif);font-size:1.22rem;font-style:italic;">
          “${esc(job.umpireSpokenGreeting)}”
        </p>
        ${
          job.umpireGreetingAudioUrl
            ? `
              <button
                id="btn-play-clerk-greeting"
                type="button"
                class="btn btn-brass btn-block"
                data-play-recorded-clip="${esc(job.umpireGreetingAudioUrl)}"
                style="min-height:44px;margin-bottom:0.45rem;"
              >
                ${
                  audioCtrl.isClipPlaying && audioCtrl.activeClipUrl === job.umpireGreetingAudioUrl
                    ? '⏹ Stop Chief Clerk Greeting'
                    : `${renderSvgIcon('audio', 13)} Play Chief Clerk Greeting`
                }
              </button>
              <audio
                controls
                preload="auto"
                data-preserve-audio="umpire-greeting"
                data-audio-src="${esc(job.umpireGreetingAudioUrl)}"
                src="${esc(job.umpireGreetingAudioUrl)}"
                style="width:100%;min-height:54px;display:block;"
              ></audio>
            `
            : `<span style="font-size:0.8rem;color:var(--text-muted);">Synthesizing Umpire voice greeting…</span>`
        }
      </div>

      <div class="chamber-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${esc(job.statusHeadline)}</strong>
          <span class="badge">${job.progressPercent}%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${job.progressPercent}%"></div>
        </div>
        <p style="font-size:0.85rem;color:var(--text-secondary);margin:0.4rem 0 0;">
          This job runs durably on the server—you can lock your phone, close this tab under the duvet, and return anytime. If validation finishes early, your brief unlocks immediately.
        </p>

        <ul class="stage-checklist">
          ${stages
            .map((s) => {
              const isDone = job.checkpointsCompleted.includes(s.id) || job.stage === 'READY';
              const isActive = job.stage === s.id;
              return `
                <li class="${isDone ? 'done' : isActive ? 'active' : ''}">
                  <span>${esc(s.label)}</span>
                  <span style="font-family:var(--font-mono);font-size:0.76rem;">
                    ${isDone ? 'VERIFIED' : isActive ? 'WORKING…' : 'PENDING'}
                  </span>
                </li>
              `;
            })
            .join('')}
        </ul>

        ${
          job.stage === 'FAILED'
            ? `
          <div role="alert" style="padding:0.75rem;background:var(--accent-crimson-soft);border:1px solid var(--accent-crimson);border-radius:var(--radius-sm);margin-bottom:0.75rem;">
            <strong>Compilation Paused:</strong> ${esc(job.errorMessage || 'Provider interruption')}
          </div>
          <div style="display:flex;gap:0.5rem;">
            <button id="btn-retry-job" class="btn btn-brass" style="flex:1;" type="button">Resume From Last Checkpoint</button>
            <button id="btn-cancel-job" class="btn" type="button">Cancel</button>
          </div>
        `
            : job.stage === 'READY' && job.readyCaseId
              ? `
          <button id="btn-open-compiled-case" data-case-id="${esc(job.readyCaseId)}" class="btn btn-brass btn-block" type="button">
            Break Ribbon &amp; Start Case Now →
          </button>
        `
              : `
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.6rem;">
            <button id="btn-toggle-notify" class="btn btn-compact" style="flex:1;" type="button">
              ${state.notifyWhenReady ? '✓ Ready Notification Armed' : 'Notify Me When Ready'}
            </button>
            <button id="btn-cancel-job" class="btn btn-compact" type="button">Cancel Job</button>
          </div>
        `
        }
      </div>
    </main>
  `;
}

function renderDossierTab(c: CasePublic): string {
  if (state.compareModeOpen && (state.comparePinA || state.comparePinB)) {
    const docA = c.dossier.find((d) => d.evidenceId === state.comparePinA);
    const docB = c.dossier.find((d) => d.evidenceId === state.comparePinB);

    const renderCompareCard = (doc: EvidenceItemPublic | undefined, slot: 'A' | 'B') => {
      if (!doc) {
        return `<div class="chamber-card"><p style="color:var(--text-muted);">Pin a second dossier item to Slot ${slot} to compare dates, quotes, and provenance side by side.</p></div>`;
      }
      const copyKey = `doc:${doc.evidenceId}`;
      const docSt = describeExhibitCourtStatus(doc, c, state.shownExhibitInCall);
      return `
        <article class="vellum-sheet" style="margin-top:0;">
          <div class="vellum-meta" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;">
            <span><strong>SLOT ${slot} · ${esc(doc.evidenceId)}</strong> (${esc(doc.documentDate)})</span>
            <div style="display:flex;gap:0.35rem;align-items:center;">
              <button type="button" class="btn-copy-chip ${state.lastCopiedBadgeKey === copyKey ? 'copied-flash' : ''}" data-copy-doc="${esc(doc.evidenceId)}">
                ${state.lastCopiedBadgeKey === copyKey ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy`}
              </button>
              <span class="badge ${docSt.badgeClass}" style="${docSt.badgeClass ? '' : 'color:var(--ink-vellum);border-color:rgba(0,0,0,0.25);'}">${esc(docSt.shortLabel)}</span>
            </div>
          </div>
          <h3 style="font-size:1.25rem;margin-bottom:0.45rem;">${esc(doc.title)}</h3>
          <div class="vellum-body" style="font-size:0.95rem;max-height:360px;overflow-y:auto;">${esc(
            doc.pages.map((p) => p.body).join('\n\n')
          )}</div>
        </article>
      `;
    };

    return `
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.75rem;flex-wrap:wrap;">
          <h2 style="font-size:1.35rem;">Exhibit Comparison Board</h2>
          <div style="display:flex;gap:0.4rem;">
            <button type="button" class="btn btn-compact ${state.compareMobileSlot === 'A' ? 'btn-brass' : ''}" data-compare-slot="A">Focus A (${esc(state.comparePinA || 'Empty')})</button>
            <button type="button" class="btn btn-compact ${state.compareMobileSlot === 'B' ? 'btn-brass' : ''}" data-compare-slot="B">Focus B (${esc(state.comparePinB || 'Empty')})</button>
            <button type="button" class="btn btn-compact" id="btn-close-compare">Back to Filing</button>
          </div>
        </div>
        <p style="font-size:0.86rem;color:var(--text-secondary);margin-top:0;">
          Compare dates, controller timestamps, and witness accounts directly. Pin any discrepancy you uncover into your private Notebook.
        </p>
        <div class="compare-grid">
          <div class="${state.compareMobileSlot === 'B' ? 'mobile-dim' : ''}">${renderCompareCard(docA, 'A')}</div>
          <div class="${state.compareMobileSlot === 'A' ? 'mobile-dim' : ''}">${renderCompareCard(docB, 'B')}</div>
        </div>
      </div>
    `;
  }

  const q = state.searchQuery.trim().toLowerCase();
  const readSet = new Set(c.notebook.readEvidenceIds);
  const bookSet = new Set(c.notebook.bookmarkedEvidenceIds);

  const filtered = c.dossier.filter((item) => {
    if (state.selectedCategory === 'BOOKMARKS' && !bookSet.has(item.evidenceId)) return false;
    if (
      state.selectedCategory !== 'ALL' &&
      state.selectedCategory !== 'BOOKMARKS' &&
      item.category !== state.selectedCategory
    ) {
      return false;
    }
    if (!q) return true;
    const hay = `${item.evidenceId} ${item.title} ${item.documentDate} ${item.sourceAttribution} ${item.summary} ${item.pages
      .map((p) => p.body)
      .join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  const selectedDoc =
    c.dossier.find((d) => d.evidenceId === state.selectedEvidenceId) || filtered[0] || null;
  const pageCount = selectedDoc?.pages.length || 1;
  const safePageIdx = Math.min(pageCount, Math.max(1, state.selectedPageNumber)) - 1;
  const activePage = selectedDoc?.pages[safePageIdx];

  const categories: Array<{ id: AppState['selectedCategory']; label: string }> = [
    { id: 'ALL', label: `All (${c.dossier.length})` },
    { id: 'BOOKMARKS', label: `★ Saved (${bookSet.size})` },
    { id: 'INCIDENT_REPORTS', label: 'Reports' },
    { id: 'WITNESS_STATEMENTS', label: 'Statements' },
    { id: 'INTERVIEW_TRANSCRIPTS', label: 'Interviews' },
    { id: 'VISUAL_EXHIBITS', label: 'Photos' },
    { id: 'FORENSIC_AND_TECHNICAL', label: 'Forensic' },
    { id: 'LOGS_AND_RECORDS', label: 'Logs' },
    { id: 'CORRESPONDENCE', label: 'Comms' },
    { id: 'AUDIO_EXHIBITS', label: 'Audio' },
  ];

  const isExamStage =
    c.currentStage === 'TRIAL_PROSECUTION_CASE' || c.currentStage === 'TRIAL_DEFENCE_CASE';
  const effTrial = isExamStage ? deriveEffectiveTrialState(c) : null;
  const isPrepStage = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
  const canTenderNow =
    isExamStage &&
    Boolean(c.activeWitnessId) &&
    effTrial?.turnOwner === 'PLAYER';
  const canShowToWitnessNow =
    isPrepStage ||
    (isExamStage && Boolean(c.activeWitnessId) && effTrial?.turnOwner === 'PLAYER');

  return `
    <div>
      ${
        c.currentStage === 'BRIEFING'
          ? `
        <section class="chamber-card" style="border-color:var(--accent-brass);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.4rem;">
            <span class="badge badge-brass">Indictment &amp; Role Assignment</span>
            <span class="badge">Truth Seal ${esc(c.truthHashCommitment.slice(0, 10))}…</span>
          </div>
          <h2 style="font-size:1.45rem;margin-bottom:0.3rem;">${esc(c.caseTitle)} — ${esc(c.playerRole)} BRIEF</h2>
          <p style="margin:0.2rem 0 0.5rem;color:var(--accent-brass-strong);font-weight:600;">${esc(c.indictmentCharge)}</p>
          <p style="margin:0 0 0.65rem;font-size:0.93rem;">${esc(c.clientBriefing)}</p>
          <div style="font-size:0.86rem;color:var(--text-secondary);margin-bottom:0.75rem;">
            <strong>Statutory Elements Crown Must Prove:</strong>
            <ul style="margin:0.3rem 0 0.5rem;padding-left:1.2rem;">
              ${c.statutoryElementsToProve.map((el) => `<li>${esc(el)}</li>`).join('')}
            </ul>
            <strong>Your Tactical Objectives:</strong>
            <ul style="margin:0.3rem 0 0;padding-left:1.2rem;">
              ${c.roleObjectives.map((ob) => `<li>${esc(ob)}</li>`).join('')}
            </ul>
          </div>
          <button id="btn-begin-prep" class="btn btn-brass btn-block" type="button">Enter Chambers Case Preparation →</button>
        </section>
      `
          : ''
      }

      <div class="search-row">
        <input
          id="input-dossier-search"
          class="input-field"
          type="search"
          placeholder="Search documents, interviews, transcript &amp; notes…"
          value="${esc(state.searchQuery)}"
        />
        ${
          state.comparePinA || state.comparePinB
            ? `<button id="btn-open-compare" class="btn btn-brass btn-compact" type="button">Compare (${[state.comparePinA, state.comparePinB].filter(Boolean).length}/2)</button>`
            : ''
        }
      </div>

      ${(() => {
        const q = state.searchQuery.trim();
        if (q.length < 2) return '';
        const matches = searchEntireCaseRecord(c, q);
        if (matches.length === 0) return '';
        return `
          <div class="chamber-card" style="padding:0.65rem 0.8rem;margin-bottom:0.75rem;border-color:var(--accent-brass);" data-testid="global-search-results">
            <div style="font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass-strong);margin-bottom:0.4rem;">
              GLOBAL SEARCH MATCHES ACROSS FILES, INTERVIEWS &amp; NOTES (${matches.length})
            </div>
            <div style="display:flex;flex-direction:column;gap:0.35rem;max-height:175px;overflow-y:auto;">
              ${matches
                .slice(0, 14)
                .map(
                  (m) => `
                  <button
                    type="button"
                    class="btn btn-compact"
                    style="text-align:left;justify-content:space-between;display:flex;flex-direction:column;align-items:flex-start;gap:0.15rem;padding:0.4rem 0.55rem;"
                    data-search-jump-kind="${esc(m.kind)}"
                    data-search-jump-id="${esc(m.targetId)}"
                  >
                    <span style="font-size:0.77rem;font-weight:700;color:var(--accent-brass-strong);">[${esc(m.kind)}] ${esc(m.title)} (${m.matchCount})</span>
                    <span style="font-size:0.78rem;color:var(--text-secondary);white-space:normal;">${highlightSearchTermsHtml(m.snippet, q)}</span>
                  </button>
                `
                )
                .join('')}
            </div>
          </div>
        `;
      })()}

      ${(() => {
        const leads = c.investigativeLeads || [];
        const totalAllow = c.requestAllowanceTotal || 0;
        if (leads.length === 0 && totalAllow === 0) return '';
        const usedAllow = c.requestsUsed || 0;
        const leftAllow = Math.max(0, totalAllow - usedAllow);
        const openLeads = leads.filter((l) => l.status === 'OPEN');
        return `
          <details id="clerk-enquiries-panel" class="chamber-card" style="padding:0.7rem 0.85rem;margin-bottom:0.8rem;border-color:var(--accent-brass);" data-testid="clerk-enquiries-panel">
            <summary style="cursor:pointer;font-weight:700;font-size:0.95rem;display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
              <span>${renderSvgIcon('leads', 15)} Investigative Leads &amp; Clerk Enquiries (${openLeads.length} open)</span>
              <span class="badge badge-brass">${leftAllow} of ${totalAllow} requests left</span>
            </summary>
            ${
              state.clerkEnquiryInFlight
                ? `<div style="margin-top:0.5rem;padding:0.45rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.82rem;color:var(--accent-brass-strong);">
                    ⏳ The clerk is making enquiries… You may continue reading or interviewing witnesses.
                   </div>`
                : ''
            }
            <form id="form-clerk-enquiry" style="margin-top:0.6rem;display:flex;flex-direction:column;gap:0.5rem;">
              <label style="font-size:0.8rem;color:var(--text-secondary);">
                1. Pick a lead (or “Something else”):
                <select id="sel-clerk-lead" class="select-field" style="margin-top:0.2rem;">
                  ${openLeads
                    .map(
                      (l) =>
                        `<option value="${esc(l.leadId)}">${esc(l.label)} (${esc(l.sourceId)})</option>`
                    )
                    .join('')}
                  <option value="__SOMETHING_ELSE__">Something else (describe a hunch…)</option>
                </select>
              </label>
              <input
                id="input-clerk-something-else"
                class="input-field"
                type="text"
                placeholder="If ‘Something else’, describe the record or person…"
                style="display:${openLeads.length === 0 ? 'block' : 'none'};"
              />
              ${
                state.clerkEnquiryPrecheckMsg
                  ? `<div style="font-size:0.8rem;color:var(--accent-brass-strong);padding:0.45rem 0.55rem;background:var(--bg-elevated);border:1px solid var(--accent-brass);border-radius:var(--radius-sm);">
                      <div>${esc(state.clerkEnquiryPrecheckMsg)}</div>
                      ${
                        state.clerkEnquiryDidYouMean
                          ? `<div style="margin-top:0.4rem;display:flex;gap:0.4rem;flex-wrap:wrap;">
                               <button type="button" id="btn-clerk-didyoumean-yes" class="btn btn-brass btn-compact">
                                 Yes, request “${esc(state.clerkEnquiryDidYouMean.label)}”
                               </button>
                               <button type="button" id="btn-clerk-didyoumean-no" class="btn btn-compact">
                                 No, request what I typed instead
                               </button>
                             </div>`
                          : ''
                      }
                    </div>`
                  : ''
              }
              <label style="font-size:0.8rem;color:var(--text-secondary);">
                2. Why do you want this? (Saved privately for your debrief — spelling never matters):
                <div style="display:flex;gap:0.35rem;align-items:center;margin-top:0.2rem;">
                  <input id="input-clerk-reason" class="input-field" type="text" placeholder="Optional note on what you hope to check…" style="flex:1;" />
                  <button type="button" id="btn-speak-clerk-reason" class="btn btn-compact" title="Speak your reason" style="min-height:38px;padding:0.2rem 0.55rem;white-space:nowrap;">
                    ${renderSvgIcon('mic', 14)} Speak
                  </button>
                </div>
              </label>
              ${
                state.clerkEnquiryPendingConfirm
                  ? `<div id="clerk-confirm-box" style="padding:0.55rem;background:hsla(42,60%,20%,0.25);border:1px solid var(--accent-brass);border-radius:var(--radius-sm);font-size:0.82rem;">
                      <div style="margin-bottom:0.4rem;">
                        Confirm: use <strong>1 of ${leftAllow}</strong> remaining Clerk enquiries to request <strong>“${esc(state.clerkEnquiryPendingConfirm.label)}”</strong>?
                      </div>
                      <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                        <button type="button" id="btn-clerk-confirm-yes" class="btn btn-brass btn-compact">Confirm Request</button>
                        <button type="button" id="btn-clerk-confirm-cancel" class="btn btn-compact">Cancel</button>
                      </div>
                    </div>`
                  : `<button type="submit" class="btn btn-brass btn-compact" ${leftAllow <= 0 || state.clerkEnquiryInFlight ? 'disabled' : ''}>
                      3. Request from Clerk (Uses 1 of ${leftAllow} left)
                    </button>`
              }
            </form>
          </details>
        `;
      })()}

      <div class="chip-scroll-row" role="tablist">
        ${categories
          .map(
            (cat) => `
          <button type="button" class="filter-chip ${state.selectedCategory === cat.id ? 'active' : ''}" data-cat="${cat.id}">
            ${esc(cat.label)}
          </button>
        `
          )
          .join('')}
      </div>

      <div class="dossier-list">
        ${
          filtered.length === 0
            ? `<div class="chamber-card"><p style="margin:0;color:var(--text-muted);">No dossier files match your current filter. Clear search or switch category.</p></div>`
            : filtered
                .map((item) => {
                  const isUnread = !readSet.has(item.evidenceId);
                  const isSelected = selectedDoc?.evidenceId === item.evidenceId;
                  const itemStatus = describeExhibitCourtStatus(item, c, state.shownExhibitInCall);
                  return `
                  <div
                    class="dossier-item-card ${isUnread ? 'unread' : ''}"
                    style="${isSelected ? 'border-color:var(--accent-brass);background:var(--bg-elevated);' : ''}"
                    data-select-doc="${esc(item.evidenceId)}"
                  >
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.2rem;">
                      <span style="font-family:var(--font-mono);font-size:0.8rem;color:var(--accent-brass-strong);">
                        ${bookSet.has(item.evidenceId) ? '★ ' : ''}${esc(item.evidenceId)} · ${esc(item.documentDate)}
                      </span>
                      <div style="display:flex;gap:0.3rem;flex-wrap:wrap;">
                        ${isUnread ? `<span class="badge badge-brass">UNREAD</span>` : ''}
                        <span class="badge ${itemStatus.badgeClass}" data-testid="exhibit-status-badge-${esc(item.evidenceId)}">${esc(itemStatus.shortLabel)}</span>
                      </div>
                    </div>
                    <div style="font-weight:700;font-size:1rem;margin-bottom:0.2rem;">${esc(item.title)}</div>
                    <div style="font-size:0.86rem;color:var(--text-secondary);">${esc(item.summary)}</div>
                  </div>
                `;
                })
                .join('')
        }
      </div>

      ${
        selectedDoc
          ? (() => {
              const docCopyKey = `doc:${selectedDoc.evidenceId}`;
              const isDocCopied = state.lastCopiedBadgeKey === docCopyKey;
              const selStatus = describeExhibitCourtStatus(
                selectedDoc,
                c,
                state.shownExhibitInCall
              );
              return `
        <article class="vellum-sheet" id="active-document-viewer">
          <div class="vellum-meta">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;">
              <strong>${esc(selectedDoc.evidenceId)} · ${esc(selectedDoc.category.replace(/_/g, ' '))}</strong>
              <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
                <span class="badge ${selStatus.badgeClass}" style="${selStatus.badgeClass ? '' : 'color:var(--ink-vellum);border-color:rgba(0,0,0,0.3);'}">${esc(selStatus.label)}</span>
                <span>Date: ${esc(selectedDoc.documentDate)}</span>
                <button
                  type="button"
                  id="btn-copy-active-doc-top"
                  class="btn-copy-chip ${isDocCopied ? 'copied-flash' : ''}"
                  data-copy-doc="${esc(selectedDoc.evidenceId)}"
                  title="Copy full document with reference ID, date, provenance &amp; all pages"
                >
                  ${isDocCopied ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy ${pageCount > 1 ? `All ${pageCount} Pages` : 'Document'}`}
                </button>
              </div>
            </div>
            <div>Source: ${esc(selectedDoc.sourceAttribution)}</div>
            <div>Provenance: ${esc(selectedDoc.provenanceSummary)} (${
              selectedDoc.authenticityRequirement === 'AGREED_DISCLOSURE'
                ? 'Agreed Disclosure'
                : 'Requires Witness Authentication on Stand'
            })</div>
            ${
              selectedDoc.exclusionReason
                ? `<div style="color:#8b1e24;font-weight:700;margin-top:0.25rem;">RULING: ${esc(selectedDoc.exclusionReason)}</div>`
                : ''
            }
          </div>

          <h2 style="font-size:1.45rem;margin-bottom:0.65rem;">${esc(selectedDoc.title)}</h2>

          ${
            selectedDoc.imageUrl
              ? `
            <div class="exhibit-photo-frame">
              <img src="${esc(selectedDoc.imageUrl)}" alt="${esc(selectedDoc.imageAlt || selectedDoc.title)}" data-zoom-img="${esc(selectedDoc.imageUrl)}" />
              <div class="exhibit-caption">${esc(selectedDoc.imageCaption || selectedDoc.title)} (Tap image to zoom)</div>
            </div>
          `
              : ''
          }

          ${
            selectedDoc.audioUrl
              ? `
            <div style="margin:0.75rem 0;padding:0.65rem;background:var(--bg-vellum-alt);border-radius:var(--radius-sm);">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.4rem;flex-wrap:wrap;">
                <div style="font-family:var(--font-mono);font-size:0.76rem;">RECORDED AUDIO EXHIBIT — ${esc(selectedDoc.evidenceId)}</div>
                <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                  <button
                    type="button"
                    class="btn-copy-chip ${isDocCopied ? 'copied-flash' : ''}"
                    data-copy-doc="${esc(selectedDoc.evidenceId)}"
                  >
                    ${isDocCopied ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy Transcript`}
                  </button>
                  <button
                    type="button"
                    class="btn btn-compact btn-brass"
                    data-play-recorded-clip="${esc(selectedDoc.audioUrl)}"
                  >
                    ${
                      audioCtrl.isClipPlaying && audioCtrl.activeClipUrl === selectedDoc.audioUrl
                        ? '⏹ Stop Audio'
                        : `${renderSvgIcon('audio', 13)} Play Exhibit`
                    }
                  </button>
                </div>
              </div>
              <audio
                controls
                preload="metadata"
                data-preserve-audio="exhibit-${esc(selectedDoc.evidenceId)}"
                data-audio-src="${esc(selectedDoc.audioUrl)}"
                src="${esc(selectedDoc.audioUrl)}"
                style="width:100%;min-height:54px;display:block;"
              ></audio>
            </div>
          `
              : ''
          }

          ${
            activePage?.heading
              ? `<h3 style="font-size:1.1rem;margin-bottom:0.4rem;">${esc(activePage.heading)}</h3>`
              : ''
          }
          <div class="vellum-body">${highlightSearchTermsHtml(activePage?.body || '', state.searchQuery)}</div>

          ${
            pageCount > 1
              ? `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:0.9rem;padding-top:0.65rem;border-top:1px solid rgba(0,0,0,0.15);">
              <button type="button" class="btn btn-compact" id="btn-prev-page" ${safePageIdx === 0 ? 'disabled' : ''}>← Prev Page</button>
              <span style="font-family:var(--font-mono);font-size:0.8rem;">Page ${safePageIdx + 1} of ${pageCount}</span>
              <button type="button" class="btn btn-compact" id="btn-next-page" ${safePageIdx >= pageCount - 1 ? 'disabled' : ''}>Next Page →</button>
            </div>
          `
              : ''
          }

          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:1rem;padding-top:0.8rem;border-top:1px solid rgba(0,0,0,0.18);">
            <button
              type="button"
              id="btn-copy-active-doc-bottom"
              class="btn-copy-chip ${isDocCopied ? 'copied-flash' : ''}"
              data-copy-doc="${esc(selectedDoc.evidenceId)}"
            >
              ${isDocCopied ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy Document`}
            </button>
            <button type="button" class="btn btn-compact" data-bookmark-doc="${esc(selectedDoc.evidenceId)}">
              ${bookSet.has(selectedDoc.evidenceId) ? '★ Bookmarked' : '☆ Bookmark'}
            </button>
            <button type="button" class="btn btn-compact" data-pin-compare="${esc(selectedDoc.evidenceId)}">
              Pin to Compare
            </button>
            <button type="button" class="btn btn-compact" data-quick-note="${esc(selectedDoc.evidenceId)}">
              + Pin Note
            </button>
            <button
              type="button"
              class="btn btn-brass btn-compact"
              data-show-witness="${esc(selectedDoc.evidenceId)}"
              ${!canShowToWitnessNow ? 'disabled' : ''}
              title="Place exhibit before witness for questioning (does NOT admit to Judge's record)"
            >
              👁 Show Witness ${selStatus.isShownToWitness ? '✓' : ''}
            </button>
            ${
              selStatus.isAdmitted
                ? `<span class="badge badge-admitted" style="padding:0.35rem 0.7rem;font-size:0.8rem;">✓ Admitted Court Evidence</span>`
                : isExamStage
                  ? `<button
                      type="button"
                      class="btn btn-verdigris btn-compact"
                      id="btn-tender-exhibit"
                      data-tender-doc="${esc(selectedDoc.evidenceId)}"
                      ${!canTenderNow ? 'disabled' : ''}
                      title="Formally submit exhibit for admission into the Blind Judge's Court Record"
                    >
                      ⚖ Tender Exhibit ${selStatus.isExcluded ? '(Re-Tender)' : ''}
                    </button>`
                  : ''
            }
          </div>
        </article>
      `;
            })()
          : ''
      }
    </div>
  `;
}

function renderCourtroomTurnBanner(c: CasePublic): string {
  const isCourtStage =
    c.currentStage === 'TRIAL_OPENING' ||
    c.currentStage === 'TRIAL_PROSECUTION_CASE' ||
    c.currentStage === 'TRIAL_DEFENCE_CASE' ||
    c.currentStage === 'TRIAL_CLOSING' ||
    c.currentStage === 'VERDICT_DELIBERATION';
  if (!isCourtStage) return '';

  const eff = deriveEffectiveTrialState(c);
  const oppMember = c.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
  const judgeMember = c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
  const swornWitness = c.activeWitnessId
    ? c.cast.find((m) => m.characterId === c.activeWitnessId) || null
    : null;

  const oppSideLabel = c.opposingRole === 'PROSECUTION' ? 'Crown' : 'Defence';
  const playerSideLabel = c.playerRole === 'PROSECUTION' ? 'Crown' : 'Defence';

  const turnOwnerText =
    eff.turnOwner === 'PLAYER'
      ? `YOUR TURN (${playerSideLabel.toUpperCase()} COUNSEL)`
      : eff.turnOwner === 'OPPOSING_COUNSEL'
        ? `${oppSideLabel.toUpperCase()} COUNSEL (${oppMember?.fullName || 'Opposing KC'})`
        : eff.turnOwner === 'JUDGE'
          ? `PRESIDING BENCH (${judgeMember?.fullName || 'Presiding Judge'})`
          : 'COURT CONVENED';

  const bannerModifier =
    eff.turnOwner === 'PLAYER'
      ? 'player-turn'
      : eff.turnOwner === 'OPPOSING_COUNSEL'
        ? 'opponent-turn'
        : '';

  return `
    <section
      class="court-turn-banner ${bannerModifier}"
      data-testid="courtroom-turn-banner"
      aria-label="Courtroom Turn and Examination Status"
    >
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
          <span class="badge ${eff.turnOwner === 'PLAYER' ? 'badge-brass' : eff.turnOwner === 'OPPOSING_COUNSEL' ? 'badge-crimson' : ''}">
            ${eff.turnOwner === 'PLAYER' ? '● YOUR FLOOR' : eff.turnOwner === 'OPPOSING_COUNSEL' ? `● ${oppSideLabel.toUpperCase()} FLOOR` : '⚖ BENCH'}
          </span>
          <span style="font-family:var(--font-mono);font-size:0.73rem;color:var(--accent-brass-strong);">
            ${esc(STAGE_LABELS[c.currentStage])}
          </span>
        </div>
        <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
          ${
            c.currentStage !== 'VERDICT_DELIBERATION'
              ? `<button
                  type="button"
                  id="btn-point-of-order"
                  data-testid="btn-point-of-order"
                  class="btn btn-compact"
                  style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.73rem;"
                >
                  ⚖ Point of Order
                </button>`
              : ''
          }
          ${
            audioCtrl.isClipPlaying
              ? `<button
                  type="button"
                  id="btn-banner-skip-audio"
                  class="btn btn-brass btn-compact"
                  style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.73rem;"
                >
                  ${renderSvgIcon('skip', 13)} Skip Audio
                </button>`
              : ''
          }
        </div>
      </div>

      <div class="court-turn-grid">
        <div class="court-turn-cell">
          <div class="court-turn-kicker">Whose Turn</div>
          <div class="court-turn-val" data-testid="banner-whose-turn" title="${esc(turnOwnerText)}">${esc(turnOwnerText)}</div>
        </div>
        <div class="court-turn-cell">
          <div class="court-turn-kicker">Examination Type</div>
          <div class="court-turn-val" data-testid="banner-exam-type" title="${esc(eff.examinationLabel)}">${esc(eff.examinationLabel)}</div>
        </div>
        <div class="court-turn-cell" style="grid-column:span 2;">
          <div class="court-turn-kicker">Current Witness in the Box</div>
          <div class="court-turn-val" data-testid="banner-current-witness">
            ${
              swornWitness
                ? `${esc(swornWitness.fullName)} — ${esc(swornWitness.titleOrOccupation)}`
                : 'Witness Box Empty'
            }
          </div>
        </div>
      </div>

      <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.35;" data-testid="banner-player-actions">
        <strong style="color:var(--accent-brass-strong);">Available Action:</strong> ${esc(eff.allowedPlayerActionsSummary)}
      </div>
    </section>
  `;
}

function renderPrivateMonologueTeleprompter(c: CasePublic, isOpening: boolean): string {
  const admitted = c.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const pins = c.notebook.annotations || [];
  const outlineText = c.notebook.closingPrepNotes?.trim() || '';
  const theoryText = c.notebook.caseTheorySummary?.trim() || '';

  return `
    <div
      class="private-teleprompter ${state.monologueRecording ? 'recording-live' : ''}"
      data-testid="private-teleprompter"
    >
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem;">
        <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
          <span style="font-family:var(--font-mono);font-size:0.72rem;font-weight:700;color:var(--accent-brass-strong);">
            📜 PRIVATE TELEPROMPTER ${state.monologueRecording ? '· LIVE WHILE RECORDING' : ''}
          </span>
          <span class="badge badge-brass" style="font-size:0.65rem;">COUNSEL EYES ONLY</span>
        </div>
        <button
          type="button"
          id="btn-toggle-teleprompter"
          class="btn btn-compact"
          style="min-height:26px;padding:0.1rem 0.5rem;font-size:0.72rem;"
        >
          ${state.teleprompterExpanded ? 'Minimize ▲' : 'Show Notes ▼'}
        </button>
      </div>

      ${
        !state.teleprompterExpanded
          ? ''
          : `
            <div style="display:flex;gap:0.3rem;flex-wrap:wrap;margin-bottom:0.45rem;">
              <button
                type="button"
                class="filter-chip ${state.teleprompterTab === 'OUTLINE' ? 'active' : ''}"
                data-teleprompter-tab="OUTLINE"
                style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.73rem;"
              >
                Speech Outline
              </button>
              <button
                type="button"
                class="filter-chip ${state.teleprompterTab === 'THEORY' ? 'active' : ''}"
                data-teleprompter-tab="THEORY"
                style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.73rem;"
              >
                Case Theory &amp; Timeline
              </button>
              <button
                type="button"
                class="filter-chip ${state.teleprompterTab === 'EXHIBITS' ? 'active' : ''}"
                data-teleprompter-tab="EXHIBITS"
                style="min-height:28px;padding:0.12rem 0.55rem;font-size:0.73rem;"
              >
                ${isOpening ? `Pinned Notes (${pins.length})` : `Admitted (${admitted.length}) &amp; Pins (${pins.length})`}
              </button>
            </div>

            <div class="teleprompter-scroll" style="font-size:0.85rem;line-height:1.45;">
              ${
                state.teleprompterTab === 'OUTLINE'
                  ? outlineText
                    ? `<div style="white-space:pre-wrap;">${esc(outlineText)}</div>`
                    : theoryText
                      ? `<div style="white-space:pre-wrap;">${esc(theoryText)}</div>`
                      : `<div style="color:var(--text-muted);">No speech outline saved in Notebook yet. Switch to <strong>Pinned Notes</strong> or jot points in your Notebook tab—everything stays readable here while your microphone records.</div>`
                  : state.teleprompterTab === 'THEORY'
                    ? `
                      ${
                        theoryText
                          ? `<div style="white-space:pre-wrap;margin-bottom:0.45rem;">${esc(theoryText)}</div>`
                          : `<div style="color:var(--text-muted);margin-bottom:0.4rem;">No working case theory entered yet.</div>`
                      }
                      ${
                        c.notebook.timelineEntries.length > 0
                          ? `<div style="border-top:1px solid var(--border-subtle);padding-top:0.35rem;">
                              ${c.notebook.timelineEntries
                                .map(
                                  (te) =>
                                    `<div style="font-size:0.8rem;margin-bottom:0.2rem;"><strong style="font-family:var(--font-mono);color:var(--accent-brass);">${esc(te.inWorldTime)}</strong> — ${esc(te.description)}</div>`
                                )
                                .join('')}
                             </div>`
                          : ''
                      }
                    `
                    : `
                      ${
                        !isOpening
                          ? `<div style="margin-bottom:0.45rem;">
                              <strong style="font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass-strong);">ADMITTED EXHIBITS ON JUDGE'S RECORD (${admitted.length}):</strong>
                              ${
                                admitted.length === 0
                                  ? `<div style="color:var(--accent-amber-warn);font-size:0.8rem;">None admitted.</div>`
                                  : admitted
                                      .map(
                                        (a) =>
                                          `<div style="font-size:0.8rem;">• <strong>${esc(a.evidenceId)}</strong> (${esc(a.documentDate)}): ${esc(a.title)}</div>`
                                      )
                                      .join('')
                              }
                             </div>`
                          : ''
                      }
                      <div>
                        <strong style="font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass-strong);">PINNED NOTES (${pins.length}):</strong>
                        ${
                          pins.length === 0
                            ? `<div style="color:var(--text-muted);font-size:0.8rem;">No pinned exhibit notes.</div>`
                            : pins
                                .map(
                                  (p) =>
                                    `<div style="font-size:0.8rem;margin-bottom:0.25rem;">• <strong>[${esc(p.evidenceId)}]</strong> ${esc(p.noteText)}</div>`
                                )
                                .join('')
                        }
                      </div>
                    `
              }
            </div>
          `
      }
    </div>
  `;
}

function renderSpeakTab(c: CasePublic): string {
  const isPrep = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
  const isExam =
    c.currentStage === 'TRIAL_PROSECUTION_CASE' || c.currentStage === 'TRIAL_DEFENCE_CASE';
  const isOpening = c.currentStage === 'TRIAL_OPENING';
  const isClosing = c.currentStage === 'TRIAL_CLOSING';

  const eff = deriveEffectiveTrialState(c);
  const oppMember = c.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
  const oppSideTitle = c.opposingRole === 'PROSECUTION' ? 'Crown' : 'Defence';
  const playerSideTitle = c.playerRole === 'PROSECUTION' ? 'Crown' : 'Defence';

  const callableCast = c.cast.filter((m) => m.canCallAtTrial);
  const activeChar = getDisplayCharacter(c);

  // Sync default question sheet scope automatically if user hasn't manually overridden it
  const effectiveQuestionScope: WitnessQuestionScope = state.scratchpadQuestionScopeManuallySet
    ? state.scratchpadQuestionScope
    : isPrep
      ? 'INTERVIEW'
      : 'COURT';

  // Monologue view for Opening Address or Final Closing Speech
  if (isOpening || isClosing) {
    const alreadyDelivered = isOpening ? c.openingDeliveredByPlayer : c.closingDeliveredByPlayer;
    const playerUtterance = [...c.courtTranscript]
      .reverse()
      .find(
        (u) =>
          u.stage === c.currentStage &&
          u.speakerRole === 'PLAYER_COUNSEL' &&
          u.isAdvocacyOnly &&
          !u.isPointOfOrder
      );
    const opponentOpeningUtt = isOpening
      ? c.courtTranscript.find(
          (u) => u.speakerRole === 'OPPOSING_COUNSEL' && u.isAdvocacyOnly && !u.isPointOfOrder
        )
      : undefined;

    const renderOpponentClosingCard = () => {
      if (!isClosing || !c.opponentClosingTranscript) return '';
      return `
        <div class="opponent-floor-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.4rem;">
            <span class="badge badge-crimson">${esc(oppSideTitle)} Closing Speech · ${esc(oppMember?.fullName || 'Opposing Counsel')}</span>
            <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
              ${
                c.opponentClosingAudioUrl
                  ? `<button
                      type="button"
                      class="btn btn-compact btn-brass"
                      data-play-recorded-clip="${esc(c.opponentClosingAudioUrl)}"
                      style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.75rem;"
                    >
                      ${
                        audioCtrl.isClipPlaying && audioCtrl.activeClipUrl === c.opponentClosingAudioUrl
                          ? `${renderSvgIcon('skip', 13)} Skip Audio`
                          : `${renderSvgIcon('audio', 13)} Play Spoken Speech`
                      }
                    </button>`
                  : `<button
                      type="button"
                      class="btn btn-compact btn-brass"
                      data-retry-speech-audio="OPPONENT_CLOSING"
                      style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.75rem;"
                    >
                      ${renderSvgIcon('audio', 13)} Try the audio again
                    </button>`
              }
              <button type="button" class="btn-copy-chip" data-copy-opponent-closing="1">${renderSvgIcon('copy', 13)} Copy</button>
            </div>
          </div>
          ${
            c.opponentClosingAudioUrl
              ? `<audio
                  controls
                  preload="metadata"
                  data-preserve-audio="opponent-closing"
                  data-audio-src="${esc(c.opponentClosingAudioUrl)}"
                  src="${esc(c.opponentClosingAudioUrl)}"
                  style="width:100%;min-height:48px;display:block;margin-bottom:0.55rem;"
                ></audio>`
              : `<div style="font-size:0.78rem;color:var(--accent-brass);margin-bottom:0.4rem;">
                  Spoken audio was unavailable — the full written speech is preserved below.
                </div>`
          }
          <p style="white-space:pre-wrap;font-size:0.93rem;line-height:1.5;margin:0;">${esc(c.opponentClosingTranscript)}</p>
        </div>
      `;
    };

    const crownClosedFirstBeforeDefence =
      isClosing && c.opposingRole === 'PROSECUTION' && Boolean(c.opponentClosingTranscript);
    const postReplyMishearingOnlyLock =
      isClosing &&
      c.playerRole === 'PROSECUTION' &&
      c.closingDeliveredByPlayer &&
      c.closingDeliveredByOpponent &&
      !c.verdict;

    return `
      <div>
        ${renderCourtroomTurnBanner(c)}

        ${
          isOpening && opponentOpeningUtt
            ? `
              <div class="opponent-floor-card" data-testid="opponent-opening-card">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.4rem;">
                  <span class="badge badge-crimson">${esc(oppSideTitle)} Opening Address · ${esc(oppMember?.fullName || 'Opposing KC')}</span>
                  <div style="display:flex;gap:0.35rem;align-items:center;">
                    ${
                      c.opponentOpeningAudioUrl
                        ? `<button
                            type="button"
                            class="btn btn-brass btn-compact"
                            data-play-recorded-clip="${esc(c.opponentOpeningAudioUrl)}"
                            style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.75rem;"
                          >
                            ${
                              audioCtrl.isClipPlaying && audioCtrl.activeClipUrl === c.opponentOpeningAudioUrl
                                ? `${renderSvgIcon('skip', 13)} Skip Audio`
                                : `${renderSvgIcon('audio', 13)} Hear Opening`
                            }
                          </button>`
                        : `<button
                            type="button"
                            class="btn btn-brass btn-compact"
                            data-retry-speech-audio="OPPONENT_OPENING"
                            style="min-height:30px;padding:0.15rem 0.55rem;font-size:0.75rem;"
                          >
                            ${renderSvgIcon('audio', 13)} Try the audio again
                          </button>`
                    }
                    <button type="button" class="btn-copy-chip" data-copy-utterance="${esc(opponentOpeningUtt.utteranceId)}">${renderSvgIcon('copy', 13)} Copy</button>
                  </div>
                </div>
                <p style="white-space:pre-wrap;font-size:0.93rem;line-height:1.5;margin:0;">${esc(opponentOpeningUtt.text)}</p>
              </div>
            `
            : ''
        }

        ${crownClosedFirstBeforeDefence ? renderOpponentClosingCard() : ''}

        <div class="chamber-card" style="border-color:var(--accent-brass);">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;">
            <span class="badge badge-brass">${isOpening ? `Assize Opening Address (${playerSideTitle})` : `Final Closing Speech (${playerSideTitle})`}</span>
            ${
              playerUtterance
                ? `<button type="button" class="btn-copy-chip" data-copy-utterance="${esc(playerUtterance.utteranceId)}">${renderSvgIcon('copy', 13)} Copy Delivered Speech</button>`
                : ''
            }
          </div>
          <h2 style="font-size:1.45rem;margin:0.35rem 0;">${
            isOpening
              ? `Deliver Your ${playerSideTitle} Opening Address`
              : `Deliver Your Final Spoken Closing Argument`
          }</h2>
          <p style="font-size:0.9rem;color:var(--text-secondary);margin:0 0 0.75rem;">
            ${
              isOpening
                ? 'Outline your case theory concisely into your microphone. Assize Code § 5: speeches frame your advocacy, while proof requires Admitted Exhibits and Sworn Testimony.'
                : 'Speak naturally into your microphone. Synthesize the Admitted Exhibits and Sworn Testimony against the statutory elements. You may correct speech-recognition mishearings before locking.'
            }
          </p>

          ${renderPrivateMonologueTeleprompter(c, isOpening)}

          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.7rem;">
            ${
              !state.monologueRecording
                ? `<button id="btn-start-monologue-mic" class="btn btn-crimson" style="flex:1;" type="button" ${alreadyDelivered ? 'disabled' : ''}>● Record Speech via Microphone</button>`
                : `<button id="btn-stop-monologue-mic" class="btn btn-brass" style="flex:1;" type="button">■ Stop &amp; Transcribe Speech</button>`
            }
          </div>

          ${
            state.monologueChunkWarnings.length > 0
              ? `<div style="margin-bottom:0.65rem;padding:0.55rem 0.7rem;border-radius:var(--radius-sm);border:1px solid var(--accent-brass);background:rgba(196,154,69,0.14);font-size:0.83rem;">
                  <strong style="display:block;margin-bottom:0.2rem;">⚠ Audio Transcription Gap Detected</strong>
                  <ul style="margin:0;padding-left:1.1rem;">
                    ${state.monologueChunkWarnings.map((w) => `<li>${esc(w.message)}</li>`).join('')}
                  </ul>
                </div>`
              : ''
          }

          ${
            state.monologueSttSuggestions.length > 0
              ? `<div style="margin-bottom:0.65rem;padding:0.55rem 0.7rem;border-radius:var(--radius-sm);border:1px solid rgba(196,154,69,0.5);background:rgba(255,255,255,0.04);font-size:0.83rem;">
                  <div style="font-weight:600;margin-bottom:0.35rem;">Possible mishearings (your words were left unchanged — accept or ignore):</div>
                  <div style="display:flex;flex-direction:column;gap:0.35rem;">
                    ${state.monologueSttSuggestions
                      .map(
                        (s, idx) => `
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.45rem;flex-wrap:wrap;padding:0.3rem 0.45rem;border-radius:4px;background:rgba(0,0,0,0.22);">
                            <span>Heard <strong>“${esc(s.heardText)}”</strong> → replace with <strong>“${esc(s.suggestedText)}”</strong> <span style="color:var(--text-muted);font-size:0.77rem;">(${esc(s.reason)})</span></span>
                            <span style="display:flex;gap:0.3rem;">
                              <button type="button" class="btn btn-compact btn-brass" style="min-height:26px;padding:0.1rem 0.45rem;font-size:0.74rem;" data-accept-stt-sugg="${idx}">Accept</button>
                              <button type="button" class="btn btn-compact" style="min-height:26px;padding:0.1rem 0.45rem;font-size:0.74rem;" data-ignore-stt-sugg="${idx}">Ignore</button>
                            </span>
                          </div>
                        `
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }

          <label style="display:block;font-size:0.82rem;color:var(--text-muted);margin-bottom:0.25rem;" for="textarea-monologue">
            Spoken Transcript / Accessible Speech Draft (${
              postReplyMishearingOnlyLock
                ? 'Defence Counsel has replied — only speech-recognition mishearing corrections are permitted'
                : alreadyDelivered && !c.verdict
                  ? 'Edit or paste corrections below — only this final version goes to the Judge'
                  : 'Review before submitting to the Record'
            }):
          </label>
          <textarea id="textarea-monologue" class="textarea-field" rows="6" placeholder="Your transcribed speech appears here as you speak (or type directly in silent/accessibility mode)…">${esc(
            state.monologueDraftText !== ''
              ? state.monologueDraftText
              : alreadyDelivered
                ? playerUtterance?.text || ''
                : ''
          )}</textarea>

          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.75rem;">
            ${
              !alreadyDelivered
                ? `<button id="btn-deliver-closing" class="btn btn-brass btn-block" type="button">
                    Deliver ${isOpening ? 'Opening Address' : 'Closing Argument'} to Court Record
                  </button>`
                : !c.verdict
                  ? `
                    <button id="btn-save-corrected-monologue" class="btn btn-brass" style="flex:1;" type="button">
                      ✓ ${
                        postReplyMishearingOnlyLock
                          ? 'Save Mishearing Correction to Closing Speech'
                          : `Save Corrected ${isOpening ? 'Opening' : 'Closing'} Speech to Court Record`
                      }
                    </button>
                    ${
                      playerUtterance
                        ? `<button type="button" class="btn btn-compact" data-fix-stt="${esc(playerUtterance.utteranceId)}">Correct a Mishearing</button>`
                        : ''
                    }
                  `
                  : ''
            }
          </div>
        </div>

        ${!crownClosedFirstBeforeDefence ? renderOpponentClosingCard() : ''}

        ${
          isClosing && c.closingDeliveredByPlayer && c.closingDeliveredByOpponent
            ? `
              <button id="btn-request-verdict" class="btn btn-brass btn-block" style="margin-bottom:0.8rem;" type="button">
                Conclude Hearing &amp; Request Blind Judicial Verdict →
              </button>
            `
            : ''
        }

        ${
          isOpening && c.openingDeliveredByPlayer && c.openingDeliveredByOpponent
            ? `
              <button id="btn-proceed-crown-case" class="btn btn-brass btn-block" type="button">
                Proceed to Crown Case Witness Examination →
              </button>
            `
            : ''
        }
      </div>
    `;
  }

  // Witness Interrogation & Adversarial Courtroom Examination Deck
  const relevantTranscript = isPrep
    ? c.interviews.find((i) => i.characterId === activeChar.characterId)?.utterances || []
    : c.courtTranscript;

  const tSearch = state.transcriptSearch.trim().toLowerCase();
  const visibleUtterances = tSearch
    ? relevantTranscript.filter((u) =>
        `${u.speakerName} ${u.text} ${u.referencedEvidenceIds.join(' ')}`
          .toLowerCase()
          .includes(tSearch)
      )
    : relevantTranscript;

  const isPlayerActiveCourtTurn =
    isExam &&
    eff.turnOwner === 'PLAYER' &&
    Boolean(c.activeWitnessId) &&
    c.activeWitnessId === activeChar.characterId;

  const canQuestionCurrentChar = isPrep
    ? activeChar.canInterviewPreTrial
    : isPlayerActiveCourtTurn;

  // Fix #6: When locked out of questioning in Court, guarantee live microphone & paid voice call are closed immediately!
  if (isExam && !canQuestionCurrentChar && audioCtrl.liveCallOpen) {
    void audioCtrl.stopLiveCharacterCall();
  }

  const canTenderInCourtNow = isPlayerActiveCourtTurn;

  const liveExFilter = state.liveExhibitFilter.trim().toLowerCase();
  const liveFilteredDossier = liveExFilter
    ? c.dossier.filter((d) =>
        `${d.evidenceId} ${d.title} ${d.documentDate} ${d.category}`
          .toLowerCase()
          .includes(liveExFilter)
      )
    : c.dossier;
  const shownDoc = state.shownExhibitInCall
    ? c.dossier.find((d) => d.evidenceId === state.shownExhibitInCall) || null
    : null;

  const fullTranscriptCopyKey = isPrep
    ? `full-transcript:${activeChar.characterId}`
    : 'full-transcript:court';

  // Eligible witnesses when Player is choosing a witness for Player's Case-in-Chief
  const eligiblePlayerWitnesses = isExam ? getEligibleTrialWitnessesForSide(c, c.playerRole) : [];
  const calledCrownSet = new Set(eff.state.prosecutionWitnessIdsCalled);

  // Crown Opening Card when resuming R v. Marchbank right after Defence Opening (`OPPONENT_OPENING_DUE`)
  const crownOpeningUtt =
    isExam && eff.subPhase === 'OPPONENT_OPENING_DUE'
      ? c.courtTranscript.find(
          (u) => u.speakerRole === 'OPPOSING_COUNSEL' && u.isAdvocacyOnly && !u.isPointOfOrder
        )
      : undefined;

  // Fix #5: Only show Q&A turns from the CURRENT active examination phase (`sequenceNumber > currentPhaseStartSeq`),
  // so at handover the previous side's Q&A clears immediately!
  const phaseStartSeq = eff.state.currentPhaseStartSeq || 0;
  const latestNonAdvocacyTurns = isExam
    ? c.courtTranscript
        .filter((u) => !u.isAdvocacyOnly && u.sequenceNumber > phaseStartSeq)
        .slice(-2)
    : [];

  const whoIsPreparingSummary = !isExam
    ? ''
    : eff.subPhase === 'AWAITING_CASE_HANDOVER'
      ? `${eff.caseInChiefSide === 'PROSECUTION' ? 'Defence' : 'Closing'} Counsel is preparing for the next stage.`
      : eff.subPhase === 'AWAITING_WITNESS_CALL'
        ? eff.turnOwner === 'PLAYER'
          ? `${playerSideTitle} Counsel is preparing to call a witness or rest.`
          : `${oppMember?.fullName || `${oppSideTitle} Counsel`} is preparing to call the next ${oppSideTitle.toLowerCase()} witness.`
        : eff.turnOwner === 'PLAYER'
          ? `${playerSideTitle} Counsel is preparing ${eff.examinationLabel} of ${activeChar.fullName}.`
          : `${oppMember?.fullName || `${oppSideTitle} Counsel`} is preparing ${eff.examinationLabel} of ${activeChar.fullName}.`;

  // Active witness's unticked questions for the Live Voice Teleprompter strip
  const activeWitnessUntickedQs = (c.notebook.witnessQuestions || []).filter(
    (q) =>
      q.characterId === activeChar.characterId &&
      (q.questionScope || 'INTERVIEW') === effectiveQuestionScope &&
      !q.asked
  );

  const avatarStatusBadgeHtml = audioCtrl.liveCallOpen
    ? `<span class="badge badge-admitted" data-testid="avatar-status-pill">● Live Voice Active</span>`
    : `<span class="badge" data-testid="avatar-status-pill">Portrait &amp; Voice Ready</span>`;

  const currentQuestionSectionHtml = `
      ${
        isExam &&
        eff.subPhase !== 'OPPONENT_OPENING_DUE' &&
        latestNonAdvocacyTurns.length === 0 &&
        (eff.state.lastHandoverAnnouncementText || whoIsPreparingSummary)
          ? `
            <section class="chamber-card" style="padding:0.65rem 0.8rem;margin-bottom:0.65rem;border-left:3px solid var(--accent-brass);" data-testid="handover-prep-banner">
              ${
                eff.state.lastHandoverAnnouncementText
                  ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.3rem;">
                      <div style="font-size:0.89rem;">
                        <strong>${esc(eff.state.lastHandoverSpeakerName || 'Counsel')}:</strong>
                        <span>“${esc(eff.state.lastHandoverAnnouncementText)}”</span>
                      </div>
                      ${
                        eff.state.lastHandoverAudioUrl
                          ? `<button type="button" class="btn btn-compact" style="min-height:26px;padding:0.08rem 0.45rem;font-size:0.72rem;" data-play-recorded-clip="${esc(eff.state.lastHandoverAudioUrl)}">${renderSvgIcon('audio', 13)} Replay</button>`
                          : ''
                      }
                     </div>`
                  : ''
              }
              <div style="font-size:0.83rem;color:var(--accent-brass-strong);font-weight:600;" data-testid="handover-preparing-label">
                Floor Handover · ${esc(whoIsPreparingSummary)}
              </div>
            </section>
          `
          : ''
      }

      ${
        isExam && eff.subPhase === 'OPPONENT_OPENING_DUE'
          ? `
            <section class="opponent-floor-card" data-testid="crown-opening-stage-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.45rem;">
                <div>
                  <span class="badge badge-crimson">1. Crown Opening Address</span>
                  <strong style="margin-left:0.35rem;font-size:0.95rem;">${esc(oppMember?.fullName || 'Crown Counsel')}</strong>
                </div>
                <div style="display:flex;gap:0.35rem;align-items:center;flex-wrap:wrap;">
                  ${
                    audioCtrl.isClipPlaying
                      ? `<button type="button" id="btn-skip-opponent-audio" class="btn btn-brass btn-compact" style="min-height:32px;padding:0.15rem 0.6rem;font-size:0.76rem;">${renderSvgIcon('skip', 13)} Skip Audio</button>`
                      : `<button type="button" id="btn-hear-crown-opening" class="btn btn-compact" style="min-height:32px;padding:0.15rem 0.6rem;font-size:0.76rem;">${renderSvgIcon('audio', 13)} Hear Crown Opening</button>`
                  }
                  ${
                    crownOpeningUtt
                      ? `<button type="button" class="btn-copy-chip" data-copy-utterance="${esc(crownOpeningUtt.utteranceId)}">${renderSvgIcon('copy', 13)} Copy</button>`
                      : ''
                  }
                </div>
              </div>
              <div style="padding:0.65rem 0.75rem;background:rgba(0,0,0,0.28);border-radius:var(--radius-sm);border-left:3px solid hsl(356,58%,48%);font-size:0.93rem;line-height:1.5;white-space:pre-wrap;margin-bottom:0.7rem;">${
                crownOpeningUtt
                  ? renderFormattedUtteranceHtml(crownOpeningUtt.text)
                  : 'Crown Counsel stands ready to deliver the Crown Opening Address before calling the first prosecution witness.'
              }</div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                <label style="font-size:0.78rem;color:var(--text-secondary);display:inline-flex;align-items:center;gap:0.3rem;cursor:pointer;">
                  <input id="chk-opponent-silent-pace" type="checkbox" ${state.opponentSilentPace ? 'checked' : ''} />
                  <span>Read silently at own pace (skip spoken clips)</span>
                </label>
                <button
                  id="btn-advance-past-crown-opening"
                  class="btn btn-brass"
                  style="flex:1;min-width:210px;"
                  type="button"
                >
                  Proceed to Crown’s First Witness →
                </button>
              </div>
            </section>
          `
          : ''
      }

      ${
        isExam && eff.subPhase === 'AWAITING_CASE_HANDOVER'
          ? `
            <section class="chamber-card" style="border-color:var(--accent-brass);" data-testid="case-handover-card">
              <span class="badge badge-brass">Case-in-Chief Concluded</span>
              <h3 style="font-size:1.25rem;margin:0.35rem 0;">
                The ${esc(eff.caseInChiefSide === 'PROSECUTION' ? 'Crown' : 'Defence')} Has Rested Its Case
              </h3>
              ${
                eff.state.lastHandoverAnnouncementText
                  ? `<div style="padding:0.45rem 0.65rem;margin-bottom:0.55rem;background:rgba(0,0,0,0.24);border-left:3px solid var(--accent-brass);border-radius:var(--radius-sm);font-size:0.88rem;">
                      <strong>${esc(eff.state.lastHandoverSpeakerName || 'Counsel')}:</strong> “${esc(eff.state.lastHandoverAnnouncementText)}”
                     </div>`
                  : ''
              }
              <p style="font-size:0.88rem;color:var(--text-secondary);margin:0 0 0.7rem;">
                ${
                  eff.caseInChiefSide === 'PROSECUTION'
                    ? 'All Crown witnesses called in chief have completed direct, cross, and re-examination. Confirm when ready to open the Defence Case.'
                    : 'All Defence witnesses have completed examination. Confirm when ready to proceed to Final Closing Speeches.'
                }
              </p>
              <button
                id="btn-confirm-case-handover"
                class="btn btn-brass btn-block"
                type="button"
              >
                ${
                  eff.caseInChiefSide === 'PROSECUTION'
                    ? 'Confirm & Open Defence Case →'
                    : 'Confirm & Proceed to Closing Speeches →'
                }
              </button>
            </section>
          `
          : ''
      }

      ${
        isExam &&
        eff.turnOwner === 'OPPOSING_COUNSEL' &&
        eff.subPhase !== 'OPPONENT_OPENING_DUE'
          ? `
            <section class="opponent-floor-card" data-testid="opponent-floor-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.45rem;">
                <div>
                  <span class="badge badge-crimson">${esc(oppSideTitle)} Holds the Floor</span>
                  <strong style="margin-left:0.35rem;font-size:0.95rem;">
                    ${esc(oppMember?.fullName || 'Opposing Counsel')} · ${esc(eff.examinationLabel)}
                  </strong>
                </div>
                <label style="font-size:0.76rem;color:var(--text-secondary);display:inline-flex;align-items:center;gap:0.3rem;cursor:pointer;">
                  <input id="chk-opponent-silent-pace" type="checkbox" ${state.opponentSilentPace ? 'checked' : ''} />
                  <span>Read silently</span>
                </label>
              </div>

              ${
                latestNonAdvocacyTurns.length > 0
                  ? `<div style="padding:0.55rem 0.7rem;background:rgba(0,0,0,0.28);border-radius:var(--radius-sm);margin-bottom:0.65rem;display:flex;flex-direction:column;gap:0.4rem;" data-testid="current-phase-qa-box">
                      ${latestNonAdvocacyTurns
                        .map(
                          (u) => `
                            <div style="font-size:0.88rem;line-height:1.42;${u.struckFromRecord ? 'opacity:0.55;text-decoration:line-through;' : ''}">
                              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);">
                                <span>#${u.sequenceNumber} · ${esc(u.speakerName)} ${u.struckFromRecord ? '(STRUCK)' : ''}</span>
                                ${
                                  u.spokenAudioUrl
                                    ? `<button type="button" class="btn-copy-chip" style="min-height:22px;padding:0.04rem 0.36rem;font-size:0.66rem;" data-play-recorded-clip="${esc(u.spokenAudioUrl)}">${renderSvgIcon('audio', 13)} Replay</button>`
                                    : ''
                                }
                              </div>
                              <div>${renderFormattedUtteranceHtml(u.text, u.speakerRole)}</div>
                            </div>
                          `
                        )
                        .join('')}
                     </div>`
                  : `<p style="font-size:0.86rem;color:var(--text-secondary);margin:0 0 0.65rem;">
                      ${
                        eff.subPhase === 'AWAITING_WITNESS_CALL'
                          ? `${esc(oppMember?.fullName || 'Opposing Counsel')} is preparing to call the next ${esc(oppSideTitle.toLowerCase())} witness to the Witness Box.`
                          : `${esc(oppMember?.fullName || 'Opposing Counsel')} is preparing ${esc(eff.examinationLabel)} of ${esc(activeChar.fullName)}. Advance at your reading pace or object at any time.`
                      }
                     </p>`
              }

              <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                <button
                  id="btn-next-opponent-step"
                  class="btn btn-brass"
                  style="flex:2;min-width:175px;"
                  type="button"
                >
                  ▶ ${
                    eff.subPhase === 'AWAITING_WITNESS_CALL'
                      ? `Call Next ${esc(oppSideTitle)} Witness`
                      : `Next ${esc(oppSideTitle)} Question`
                  }
                </button>
                ${
                  audioCtrl.isClipPlaying
                    ? `<button id="btn-skip-opponent-audio" class="btn btn-compact" type="button">${renderSvgIcon('skip', 13)} Skip Audio</button>`
                    : ''
                }
                <button
                  id="btn-objection"
                  class="btn btn-crimson btn-compact"
                  style="flex:1;min-width:130px;"
                  type="button"
                >
                  ⚖ Raise Objection!
                </button>
              </div>
              ${
                state.latestOpponentTenderedEvidenceId
                  ? `<div style="margin-top:0.45rem;">
                      <button
                        type="button"
                        class="btn btn-crimson btn-compact btn-block"
                        data-object-exhibit="${esc(state.latestOpponentTenderedEvidenceId)}"
                        style="min-height:34px;font-size:0.78rem;"
                      >
                        ⚖ Challenge Admission of Exhibit ${esc(state.latestOpponentTenderedEvidenceId)}
                      </button>
                     </div>`
                  : ''
              }
            </section>
          `
          : isExam && eff.turnOwner === 'PLAYER' && latestNonAdvocacyTurns.length > 0
            ? `
              <section class="chamber-card" style="padding:0.75rem 0.85rem;border-color:var(--border-subtle);" data-testid="current-player-qa-box">
                <div style="font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass);margin-bottom:0.4rem;">
                  CURRENT QUESTION &amp; ANSWER · ${esc(activeChar.fullName.toUpperCase())}
                </div>
                <div style="display:flex;flex-direction:column;gap:0.4rem;">
                  ${latestNonAdvocacyTurns
                    .map(
                      (u) => `
                        <div style="font-size:0.88rem;line-height:1.42;${u.struckFromRecord ? 'opacity:0.55;text-decoration:line-through;' : ''}">
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);">
                            <span>#${u.sequenceNumber} · ${esc(u.speakerName)} ${u.struckFromRecord ? '(STRUCK)' : ''}</span>
                            ${
                              u.spokenAudioUrl
                                ? `<button type="button" class="btn-copy-chip" style="min-height:22px;padding:0.04rem 0.36rem;font-size:0.66rem;" data-play-recorded-clip="${esc(u.spokenAudioUrl)}" title="Replay saved audio (no cost, does not advance trial)">${renderSvgIcon('audio', 13)} Replay</button>`
                                : ''
                            }
                          </div>
                          <div>${renderFormattedUtteranceHtml(u.text, u.speakerRole)}</div>
                        </div>
                      `
                    )
                    .join('')}
                </div>
              </section>
            `
            : ''
      }
  `;

  const actionConsoleSectionHtml = `
      ${
        isPrep
          ? `
            <div class="chamber-card" style="padding:0.85rem;">
              <div style="font-family:var(--font-mono);font-size:0.75rem;color:var(--accent-brass);margin-bottom:0.4rem;">
                SELECT PARTICIPANT FOR PRE-TRIAL INTERVIEW
              </div>
              <div class="chip-scroll-row" style="margin-bottom:0.4rem;">
                ${callableCast
                  .map((m) => {
                    const isSelected = activeChar.characterId === m.characterId;
                    const lockedPre = !m.canInterviewPreTrial;
                    return `
                      <button
                        type="button"
                        class="filter-chip ${isSelected ? 'active' : ''}"
                        data-pick-char="${esc(m.characterId)}"
                        title="${esc(m.preTrialAccessReason)}"
                      >
                        ${lockedPre ? `${renderSvgIcon('lock', 12)} ` : ''}${esc(m.fullName)} (${esc(formatCastRoleDisplay(m, c))})
                      </button>
                    `;
                  })
                  .join('')}
              </div>
              <div style="font-size:0.84rem;color:var(--text-secondary);">
                <strong>${esc(activeChar.fullName)}</strong> — ${esc(activeChar.titleOrOccupation)} (${esc(formatCastRoleDisplay(activeChar, c))}) ·
                <span>${esc(activeChar.preTrialAccessReason)}</span>
              </div>
            </div>
          `
          : isExam && eff.turnOwner === 'PLAYER' && eff.subPhase === 'AWAITING_WITNESS_CALL'
            ? `
              <div class="chamber-card" style="padding:0.85rem;border-color:var(--accent-brass);" data-testid="player-witness-call-card">
                <div style="font-family:var(--font-mono);font-size:0.75rem;color:var(--accent-brass);margin-bottom:0.35rem;">
                  CALL WITNESS FOR ${esc(playerSideTitle.toUpperCase())} CASE-IN-CHIEF
                </div>
                <p style="font-size:0.83rem;color:var(--text-secondary);margin:0 0 0.55rem;">
                  ${
                    c.playerRole === 'PROSECUTION'
                      ? 'Select a prosecution witness to swear into the Witness Box. Assize Rule: The Crown can never call the Accused.'
                      : 'Select any Defence witness, the Accused (optional), or any witness the Crown chose not to call.'
                  }
                </p>
                ${
                  eligiblePlayerWitnesses.length === 0
                    ? `<p style="font-size:0.86rem;color:var(--accent-brass-strong);margin:0 0 0.65rem;">All eligible ${esc(playerSideTitle.toLowerCase())} witnesses have been called. You may now rest your case.</p>`
                    : `<div style="display:flex;flex-direction:column;gap:0.45rem;margin-bottom:0.7rem;">
                        ${eligiblePlayerWitnesses
                          .map((w) => {
                            const uncalledCrown =
                              c.playerRole === 'DEFENCE' &&
                              w.calledBy === 'PROSECUTION' &&
                              !calledCrownSet.has(w.characterId);
                            const roleTag =
                              w.courtRole === 'CLIENT_ACCUSED'
                                ? 'The Accused (Optional)'
                                : uncalledCrown
                                  ? `${formatCastRoleDisplay(w, c)} · Uncalled by Crown`
                                  : formatCastRoleDisplay(w, c);
                            return `
                              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;padding:0.55rem 0.65rem;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
                                <div style="min-width:0;flex:1;">
                                  <div style="font-weight:700;font-size:0.94rem;">${esc(w.fullName)}</div>
                                  <div style="font-size:0.78rem;color:var(--text-secondary);">${esc(w.titleOrOccupation)} · <span style="color:var(--accent-brass-strong);">${esc(roleTag)}</span></div>
                                </div>
                                <button
                                  type="button"
                                  class="btn btn-brass btn-compact"
                                  data-call-witness-id="${esc(w.characterId)}"
                                >
                                  Call to Stand →
                                </button>
                              </div>
                            `;
                          })
                          .join('')}
                       </div>`
                }
                <button
                  id="btn-rest-player-case"
                  class="btn ${eligiblePlayerWitnesses.length === 0 ? 'btn-brass' : ''} btn-block"
                  type="button"
                >
                  Rest ${esc(playerSideTitle)} Case…
                </button>
              </div>
            `
            : ''
      }

      <div class="voice-control-deck">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;">
          <div style="display:flex;align-items:center;gap:0.32rem;flex-wrap:wrap;">
            <span class="badge ${audioCtrl.liveCallOpen && canQuestionCurrentChar ? 'badge-admitted' : ''}" data-testid="voice-status-badge">${
              isExam && !canQuestionCurrentChar
                ? 'LOCKED · MIC CLOSED'
                : esc(audioCtrl.liveCallOpen ? state.voiceCallStatus : state.voiceCallStatus === 'LISTENING' ? 'IDLE' : state.voiceCallStatus)
            }</span>
            ${
              state.devAuthorized
                ? `<span class="badge badge-brass">${
                    state.selectedEngine === 'FISH_CLAUDE'
                      ? `Fish Live 3 + ${esc(c.thinkingProvider || 'CLAUDE')}`
                      : 'OpenAI GPT-Live-1.1'
                  }</span>`
                : ''
            }
            ${
              state.devAuthorized && state.lastAudioLatencyMs !== null
                ? `<span class="badge" title="Measured turnaround from speech end to first witness audio packet">Reply ${state.lastAudioLatencyMs}ms</span>`
                : ''
            }
          </div>
        </div>

        ${
          state.devAuthorized
            ? `<div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.45rem;" role="group" aria-label="Select Live Voice Transport (Admin)">
                <button type="button" class="filter-chip ${state.selectedEngine === 'FISH_CLAUDE' ? 'active' : ''}" data-engine-pick="FISH_CLAUDE" style="flex:1;justify-content:center;">
                  Fish Live 3 Duplex (${esc(c.thinkingProvider || 'CLAUDE')})
                </button>
                <button type="button" class="filter-chip ${state.selectedEngine === 'OPENAI_LIVE' ? 'active' : ''}" data-engine-pick="OPENAI_LIVE" style="flex:1;justify-content:center;">
                  OpenAI GPT-Live-1.1
                </button>
               </div>`
            : ''
        }

        ${
          isExam && !canQuestionCurrentChar
            ? `<div data-testid="out-of-turn-lock-notice" style="margin-top:0.5rem;padding:0.48rem 0.65rem;border-radius:var(--radius-sm);background:rgba(180,48,54,0.16);border:1px solid hsla(356,56%,48%,0.5);font-size:0.81rem;color:var(--text-primary);">
                ${renderSvgIcon('lock', 13)} <strong>Questioning Locked:</strong> ${
                  eff.turnOwner === 'OPPOSING_COUNSEL'
                    ? `${esc(oppMember?.fullName || 'Opposing Counsel')} currently holds the floor (${esc(eff.examinationLabel)}). You may raise an Objection above or prepare questions in your Court Pad below.`
                    : !c.activeWitnessId
                      ? 'Call an eligible witness into the Witness Box above before questioning.'
                      : 'Wait for your active examination turn.'
                }
               </div>`
            : `<p style="font-size:0.84rem;color:var(--text-secondary);margin:0.4rem 0 0;">
                ${esc(state.voiceCallDetail)}
                ${state.shownExhibitInCall ? ` · On Lectern: <strong>${esc(state.shownExhibitInCall)}</strong>` : ''}
               </p>`
        }

        <div class="voice-btn-grid">
          ${
            !audioCtrl.liveCallOpen
              ? `<button id="btn-mic-toggle" class="btn btn-brass" style="grid-column:span 2;" type="button" ${
                  !canQuestionCurrentChar ? 'disabled' : ''
                }>
                  🎙 ${
                    isExam
                      ? `Start Live ${esc(eff.examinationLabel)} Voice Session`
                      : 'Start Live Voice & Witness Session'
                  }
                 </button>`
              : `
                <button id="btn-mic-mute" class="btn ${audioCtrl.micMuted ? 'btn-crimson' : ''}" type="button">
                  ${audioCtrl.micMuted ? 'Unmute Mic' : 'Mute Mic'}
                </button>
                <button id="btn-interrupt-witness" class="btn" type="button">Interrupt Witness</button>
                <button id="btn-toggle-ptt-mode" class="btn btn-compact" type="button">
                  Mode: ${audioCtrl.pushToTalkMode ? 'Hold-to-Speak' : 'Patient Auto'}
                </button>
                <button id="btn-end-voice-call" class="btn btn-crimson btn-compact" type="button">End Call</button>
                ${
                  audioCtrl.pushToTalkMode
                    ? `<button id="btn-ptt-hold" class="btn btn-brass" style="grid-column:span 2;" type="button">Hold While Speaking Question</button>`
                    : ''
                }
              `
          }
        </div>

        ${
          (audioCtrl.liveCallOpen || (isExam && canQuestionCurrentChar)) &&
          activeWitnessUntickedQs.length > 0
            ? `
              <div class="private-teleprompter ${audioCtrl.liveCallOpen ? 'recording-live' : ''}" style="margin-top:0.65rem;margin-bottom:0;" data-testid="live-voice-teleprompter">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;margin-bottom:0.3rem;">
                  <span style="font-family:var(--font-mono);font-size:0.7rem;font-weight:700;color:var(--accent-brass-strong);">
                    📜 NEXT ${esc(effectiveQuestionScope)} QUESTIONS · ${esc(activeChar.fullName.toUpperCase())} (${activeWitnessUntickedQs.length} LEFT)
                  </span>
                  <button
                    type="button"
                    id="btn-toggle-teleprompter"
                    class="btn btn-compact"
                    style="min-height:24px;padding:0.06rem 0.45rem;font-size:0.69rem;"
                  >
                    ${state.teleprompterExpanded ? 'Hide ▲' : 'Show ▼'}
                  </button>
                </div>
                ${
                  state.teleprompterExpanded
                    ? `<div style="display:flex;flex-direction:column;gap:0.3rem;max-height:135px;overflow-y:auto;">
                        ${activeWitnessUntickedQs
                          .slice(0, 4)
                          .map(
                            (q) => `
                              <div style="display:flex;align-items:flex-start;gap:0.4rem;font-size:0.83rem;line-height:1.35;">
                                <button
                                  type="button"
                                  class="scratchpad-tick-btn"
                                  style="width:22px;height:22px;min-width:22px;font-size:0.72rem;"
                                  data-toggle-prep-q="${esc(q.questionId)}"
                                  title="Tick off question"
                                >✓</button>
                                <div style="flex:1;min-width:0;">
                                  ${esc(q.questionText)}
                                  ${
                                    q.linkedEvidenceId
                                      ? `<button type="button" class="badge badge-brass" style="margin-left:0.25rem;cursor:pointer;font-size:0.66rem;" data-peek-exhibit="${esc(q.linkedEvidenceId)}">👁 ${esc(q.linkedEvidenceId)}</button>`
                                      : ''
                                  }
                                </div>
                              </div>
                            `
                          )
                          .join('')}
                       </div>`
                    : ''
                }
              </div>
            `
            : ''
        }

        ${
          state.lastShownReceiptMessage
            ? `<div data-testid="exhibit-shown-receipt" style="margin-top:0.55rem;padding:0.42rem 0.6rem;border-radius:var(--radius-sm);background:hsla(156,42%,22%,0.42);border:1px solid hsla(156,55%,52%,0.55);font-size:0.79rem;color:#e8fff2;">
                ✓ ${esc(state.lastShownReceiptMessage)}
               </div>`
            : ''
        }

        <!-- Stage 1D.3 & M13 Item 5: Distinct Show Witness vs Tender Exhibit vs Admitted Drawer -->
        <div class="live-exhibit-bar">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.45rem;flex-wrap:wrap;">
            <button
              id="btn-toggle-live-exhibit-picker"
              data-testid="btn-toggle-live-exhibit-picker"
              type="button"
              class="btn ${audioCtrl.liveCallOpen ? 'btn-brass' : ''} btn-compact"
              style="flex:1;min-height:40px;"
              aria-expanded="${state.liveExhibitPickerOpen ? 'true' : 'false'}"
              ${!canQuestionCurrentChar ? 'disabled' : ''}
            >
              📄 ${isExam ? 'Show Witness / Tender Exhibit' : 'Put Exhibit to Witness'} ${state.liveExhibitPickerOpen ? '▲' : '▼'}
            </button>
            ${
              shownDoc
                ? `<span class="badge badge-brass" title="${esc(shownDoc.title)}">Shown: ${esc(shownDoc.evidenceId)}</span>`
                : ''
            }
          </div>

          ${
            state.liveExhibitPickerOpen
              ? `
                <div class="live-exhibit-drawer" data-testid="live-exhibit-drawer">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.4rem;">
                    <span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);">
                      EXHIBITS · ${esc(activeChar.fullName.toUpperCase())}
                    </span>
                    <input
                      id="input-live-exhibit-filter"
                      class="input-field"
                      type="search"
                      style="max-width:175px;min-height:32px;padding:0.2rem 0.5rem;font-size:0.79rem;"
                      placeholder="Filter DOC, date…"
                      value="${esc(state.liveExhibitFilter)}"
                    />
                  </div>
                  <p style="font-size:0.76rem;color:var(--text-muted);margin:0 0 0.5rem;">
                    <strong>👁 Show Witness</strong> places the document on the witness lectern for questioning (without disconnecting live voice).
                    ${isExam ? '<strong>⚖ Tender</strong> formally submits it for admission into the Blind Judge’s Court Record.' : 'Private presentation never auto-admits courtroom evidence.'}
                  </p>
                  ${
                    liveFilteredDossier.length === 0
                      ? `<div style="font-size:0.82rem;color:var(--text-muted);">No exhibits match that filter.</div>`
                      : liveFilteredDossier
                          .map((doc) => {
                            const docSt = describeExhibitCourtStatus(
                              doc,
                              c,
                              state.shownExhibitInCall
                            );
                            const isOnLectern = state.shownExhibitInCall === doc.evidenceId;
                            return `
                              <div class="live-exhibit-row ${isOnLectern ? 'on-lectern' : ''}">
                                <div style="min-width:0;flex:1;">
                                  <div style="display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap;font-family:var(--font-mono);font-size:0.72rem;color:var(--accent-brass-strong);">
                                    <span>${esc(doc.evidenceId)} · ${esc(doc.documentDate)}</span>
                                    <span class="badge ${docSt.badgeClass}" style="font-size:0.64rem;padding:0.06rem 0.38rem;">${esc(docSt.shortLabel)}</span>
                                  </div>
                                  <div style="font-size:0.84rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                    ${esc(doc.title)}
                                  </div>
                                </div>
                                <div style="display:flex;gap:0.28rem;flex-shrink:0;flex-wrap:wrap;justify-content:flex-end;">
                                  <button
                                    type="button"
                                    class="btn btn-compact"
                                    style="min-height:32px;padding:0.14rem 0.44rem;font-size:0.72rem;"
                                    data-peek-exhibit="${esc(doc.evidenceId)}"
                                  >
                                    Peek
                                  </button>
                                  <button
                                    type="button"
                                    class="btn btn-brass btn-compact"
                                    style="min-height:32px;padding:0.14rem 0.52rem;font-size:0.73rem;"
                                    data-put-live-exhibit="${esc(doc.evidenceId)}"
                                  >
                                    👁 Show Witness
                                  </button>
                                  ${
                                    isExam
                                      ? docSt.isAdmitted
                                        ? `<span class="badge badge-admitted" style="display:inline-flex;align-items:center;font-size:0.69rem;padding:0.15rem 0.45rem;">✓ Admitted</span>`
                                        : `<button
                                            type="button"
                                            class="btn btn-verdigris btn-compact"
                                            style="min-height:32px;padding:0.14rem 0.52rem;font-size:0.73rem;"
                                            data-tender-doc="${esc(doc.evidenceId)}"
                                            ${!canTenderInCourtNow ? 'disabled' : ''}
                                          >
                                            ⚖ Tender
                                          </button>`
                                      : ''
                                  }
                                </div>
                              </div>
                            `;
                          })
                          .join('')
                  }
                </div>
              `
              : ''
          }
        </div>

        ${
          state.avatarVideoState === 'MUTED'
            ? `<button id="btn-unmute-avatar" class="btn btn-brass btn-compact btn-block" style="margin-top:0.5rem;" type="button">${renderSvgIcon('audio', 13)} Tap to Unmute Live Witness Video Audio</button>`
            : ''
        }

        ${
          isExam && isPlayerActiveCourtTurn
            ? `
              <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.7rem;padding-top:0.7rem;border-top:1px solid var(--border-subtle);">
                <button id="btn-conclude-exam-phase" class="btn btn-brass btn-compact" style="flex:2;" type="button">
                  ✓ Conclude ${esc(eff.examinationLabel)}…
                </button>
                <button id="btn-objection" class="btn btn-crimson btn-compact" style="flex:1;" type="button">
                  ⚖ Object
                </button>
              </div>
            `
            : ''
        }
      </div>

      ${renderInterviewScratchpadPanel({
        caseData: c,
        callableCast,
        activeInterviewCharacter: activeChar,
        scratchpadCharacterId: state.scratchpadCharacterId || activeChar.characterId,
        expanded: state.scratchpadExpanded,
        activeSubTab: state.scratchpadSubTab,
        questionScope: effectiveQuestionScope,
        hideFinishedQuestions: state.scratchpadHideFinished,
        draftQuestionText: state.scratchpadDraftQuestion,
        draftQuestionExhibitId: state.scratchpadDraftExhibitId,
        editingQuestionId: state.scratchpadEditingQuestionId,
        editingQuestionText: state.scratchpadEditingQuestionText,
        pinFilterQuery: state.scratchpadPinFilter,
        peekingEvidenceId: state.scratchpadPeekEvidenceId,
        peekingPageNumber: state.scratchpadPeekPageNumber,
        liveNoteDraftText: state.scratchpadLiveNoteDraft,
        liveNoteExhibitId: state.scratchpadLiveNoteExhibitId,
        liveNoteIsContradiction: state.scratchpadLiveNoteContradiction,
        liveNotesFilterMode: state.scratchpadLiveNotesScope,
        syncStatusLabel: state.scratchpadSyncStatus,
        liveCallOpen: audioCtrl.liveCallOpen,
        canShowExhibitNow: canQuestionCurrentChar,
        canTenderExhibitNow: canTenderInCourtNow,
        shownExhibitInCall: state.shownExhibitInCall,
      })}

      <!-- Accessible Text Interrogation & Outage Fallback -->
      <form id="form-text-question" class="chamber-card" style="padding:0.8rem;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.45rem;">
          <label for="input-text-question" style="font-size:0.76rem;font-family:var(--font-mono);color:var(--text-muted);">
            TEXT / ACCESSIBILITY QUESTION FALLBACK
          </label>
          <select id="select-confront-exhibit" class="select-field" style="width:auto;max-width:100%;min-height:34px;padding:0.2rem 0.5rem;font-size:0.8rem;" ${!canQuestionCurrentChar ? 'disabled' : ''}>
            <option value="">Optional: Show Exhibit…</option>
            ${c.dossier
              .map(
                (d) =>
                  `<option value="${esc(d.evidenceId)}" ${
                    state.shownExhibitInCall === d.evidenceId ? 'selected' : ''
                  }>${esc(d.evidenceId)}: ${esc(d.title.slice(0, 26))}</option>`
              )
              .join('')}
          </select>
        </div>
        <div style="display:flex;gap:0.45rem;">
          <input
            id="input-text-question"
            class="input-field"
            type="text"
            placeholder="${
              canQuestionCurrentChar
                ? `Ask ${esc(activeChar.fullName)} a question…`
                : 'Questioning locked until your examination turn…'
            }"
            ${!canQuestionCurrentChar ? 'disabled' : ''}
          />
          <button id="btn-send-text-q" class="btn btn-brass btn-compact" type="submit" ${
            !canQuestionCurrentChar ? 'disabled' : ''
          }>Ask</button>
        </div>
      </form>
  `;

  const transcriptSectionHtml = `
      <!-- Verbatim Speaker-Attributed Transcript -->
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;margin:${isExam ? '0 0 0.45rem' : '0.8rem 0 0.45rem'};">
        <h3 style="font-size:${isExam ? '0.96rem' : '1.15rem'};margin:0;">${isPrep ? `Verbatim Interview Record (${relevantTranscript.length})` : `Official Courtroom Transcript (${relevantTranscript.length})`}</h3>
        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
          <button
            id="btn-copy-full-transcript"
            type="button"
            class="btn-copy-chip ${state.lastCopiedBadgeKey === fullTranscriptCopyKey ? 'copied-flash' : ''}"
            data-copy-full-transcript="${isPrep ? 'INTERVIEW' : 'COURT'}"
            ${relevantTranscript.length === 0 ? 'disabled' : ''}
          >
            ${state.lastCopiedBadgeKey === fullTranscriptCopyKey ? '✓ Copied Full Transcript' : `${renderSvgIcon('copy', 13)} Copy Full Transcript`}
          </button>
          <input
            id="input-transcript-search"
            class="input-field"
            style="max-width:175px;min-height:34px;padding:0.25rem 0.55rem;font-size:0.81rem;"
            type="search"
            placeholder="Filter transcript…"
            value="${esc(state.transcriptSearch)}"
          />
        </div>
      </div>

      <div class="transcript-feed">
        ${
          visibleUtterances.length === 0
            ? `<div class="chamber-card"><p style="margin:0;color:var(--text-muted);font-size:0.88rem;">${
                isPrep
                  ? `No recorded turns yet for ${esc(activeChar.fullName)}. Start a live microphone call or send a question above.`
                  : 'No courtroom transcript turns match this filter yet.'
              }</p></div>`
            : visibleUtterances
                .slice()
                .reverse()
                .map((u) => {
                  const turnCopyKey = `utt:${u.utteranceId}`;
                  const qaCopyKey = `qa:${u.utteranceId}`;
                  return `
                <div class="utterance-card ${u.speakerRole === 'PLAYER_COUNSEL' ? 'player' : ''} ${u.struckFromRecord ? 'struck' : ''}">
                  <div class="utterance-header">
                    <span>#${u.sequenceNumber} · <strong>${esc(u.speakerName)}</strong> ${u.isPointOfOrder ? '(Point of Order)' : u.isAdvocacyOnly ? '(Court Speech / Ruling)' : ''}</span>
                    <span style="display:inline-flex;align-items:center;gap:0.28rem;flex-wrap:wrap;">
                      ${u.struckFromRecord ? '<strong style="color:#e57373;">STRUCK</strong>' : ''}
                      ${
                        u.spokenAudioUrl
                          ? `<button type="button" class="btn-copy-chip" style="min-height:24px;padding:0.08rem 0.42rem;font-size:0.68rem;" data-play-recorded-clip="${esc(u.spokenAudioUrl)}" title="Replay saved spoken audio (no cost, does not advance trial)">${renderSvgIcon('audio', 13)} Replay</button>`
                          : ''
                      }
                      ${
                        u.speakerRole !== 'PLAYER_COUNSEL' && !u.isAdvocacyOnly
                          ? `<button type="button" class="btn-copy-chip ${state.lastCopiedBadgeKey === qaCopyKey ? 'copied-flash' : ''}" style="min-height:24px;padding:0.08rem 0.42rem;font-size:0.68rem;" data-copy-qa="${esc(u.utteranceId)}" title="Copy Counsel question + Witness answer">${state.lastCopiedBadgeKey === qaCopyKey ? '✓ Q&amp;A' : `${renderSvgIcon('copy', 13)} Q&amp;A`}</button>`
                          : ''
                      }
                      <button
                        type="button"
                        class="btn-copy-chip ${state.lastCopiedBadgeKey === turnCopyKey ? 'copied-flash' : ''}"
                        style="min-height:24px;padding:0.08rem 0.42rem;font-size:0.68rem;"
                        data-copy-utterance="${esc(u.utteranceId)}"
                        title="Copy Turn #${u.sequenceNumber}"
                      >
                        ${state.lastCopiedBadgeKey === turnCopyKey ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy`}
                      </button>
                      ${
                        u.speakerRole === 'PLAYER_COUNSEL' && !c.verdict
                          ? `<button type="button" class="btn btn-compact" style="min-height:24px;padding:0.08rem 0.42rem;font-size:0.7rem;" data-fix-stt="${esc(u.utteranceId)}">Fix wording</button>`
                          : ''
                      }
                    </span>
                  </div>
                  <div style="font-size:0.94rem;line-height:1.45;">${renderFormattedUtteranceHtml(u.text, u.speakerRole)}</div>
                  ${
                    u.referencedEvidenceIds.length
                      ? `<div style="margin-top:0.3rem;display:flex;gap:0.3rem;flex-wrap:wrap;">
                          ${u.referencedEvidenceIds
                            .map(
                              (eid) =>
                                `<button type="button" class="badge badge-brass" style="cursor:pointer;" data-jump-doc="${esc(eid)}">${esc(eid)}</button>`
                            )
                            .join('')}
                         </div>`
                      : ''
                  }
                </div>
              `;
                })
                .join('')
        }
      </div>
  `;

  if (isExam) {
    const judgeMember = c.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
    const latestJudgeTurn = [...c.courtTranscript]
      .reverse()
      .find((u) => u.speakerRole === 'PRESIDING_JUDGE');
    const latestBenchComment = latestJudgeTurn
      ? latestJudgeTurn.text
      : eff.turnOwner === 'OPPOSING_COUNSEL'
        ? `${oppMember?.fullName || `${oppSideTitle} Counsel`} has the floor for ${eff.examinationLabel}. Listen closely and raise any Objection or Point of Order.`
        : `${playerSideTitle} Counsel has the floor for ${eff.examinationLabel}. Put your questions clearly to ${activeChar.fullName}.`;

    const benchStatusLabel = audioCtrl.liveCallOpen
      ? audioCtrl.micMuted
        ? 'MIC MUTED'
        : 'LIVE MICROPHONE · LISTENING'
      : eff.turnOwner === 'OPPOSING_COUNSEL'
        ? `${oppSideTitle.toUpperCase()} EXAMINING`
        : `${playerSideTitle.toUpperCase()} AT PODIUM`;

    const lastReferencedEvidenceId =
      state.shownExhibitInCall ||
      [...c.courtTranscript]
        .reverse()
        .find((u) => u.referencedEvidenceIds.length > 0)?.referencedEvidenceIds[0] ||
      c.dossier.find((d) => d.exhibitStatus === 'ADMITTED')?.evidenceId ||
      c.dossier[0]?.evidenceId;
    const featuredExhibit = lastReferencedEvidenceId
      ? c.dossier.find((d) => d.evidenceId === lastReferencedEvidenceId) || null
      : null;

    const pinnedItems = [
      ...c.notebook.annotations
        .filter((a) => a.pinnedToBoard)
        .map((a) => ({
          id: a.annotationId,
          label: a.evidenceId ? `${a.evidenceId} · Pinned Note` : 'Pinned Note',
          detail: a.noteText,
          evidenceId: a.evidenceId,
        })),
      ...c.dossier
        .filter(
          (d) =>
            d.exhibitStatus === 'ADMITTED' &&
            !c.notebook.annotations.some((a) => a.pinnedToBoard && a.evidenceId === d.evidenceId)
        )
        .slice(0, 4)
        .map((d) => ({
          id: d.evidenceId,
          label: `${d.evidenceId} · Admitted`,
          detail: d.title,
          evidenceId: d.evidenceId,
        })),
    ];

    const allCourtQsForWitness = (c.notebook.witnessQuestions || []).filter(
      (q) => q.characterId === activeChar.characterId && (q.questionScope || 'INTERVIEW') === 'COURT'
    );
    const untickedCourtQs = allCourtQsForWitness.filter((q) => !q.asked);
    const nextQ = untickedCourtQs[0] || activeWitnessUntickedQs[0] || null;
    const allWitnessQs = c.notebook.witnessQuestions || [];

    return renderCourtroomV3Layout({
      caseData: c,
      activeCharacter: activeChar,
      activeCharacterRoleLabel: formatCastRoleDisplay(activeChar, c),
      judgeName: judgeMember?.fullName || 'Presiding Judge',
      latestBenchComment,
      benchStatusLabel,
      liveMicActive: audioCtrl.liveCallOpen,
      micMuted: audioCtrl.micMuted,
      currentQuestionHtml: currentQuestionSectionHtml.trim()
        ? currentQuestionSectionHtml
        : `<div style="font-size:0.86rem;color:var(--text-secondary);">Ready for ${esc(eff.examinationLabel)} of ${esc(activeChar.fullName)}. Use the Action Console below to proceed.</div>`,
      actionConsoleHtml: actionConsoleSectionHtml,
      transcriptHtml: transcriptSectionHtml,
      featuredExhibit,
      pinnedItems,
      nextPreparedQuestion: nextQ
        ? {
            questionId: nextQ.questionId,
            text: nextQ.questionText,
            linkedEvidenceId: nextQ.linkedEvidenceId,
            remainingCount: untickedCourtQs.length || activeWitnessUntickedQs.length,
          }
        : null,
      privateCounts: {
        notes: c.notebook.annotations.length,
        interviewQuestions: allWitnessQs.filter((q) => (q.questionScope || 'INTERVIEW') === 'INTERVIEW').length,
        courtQuestions: allWitnessQs.filter((q) => (q.questionScope || 'INTERVIEW') === 'COURT').length,
        exhibits: c.dossier.length,
        admittedExhibits: c.dossier.filter((d) => d.exhibitStatus === 'ADMITTED').length,
      },
      opponentCounselName: oppMember?.fullName || `${oppSideTitle} Counsel`,
      isOpponentTurn: eff.turnOwner === 'OPPOSING_COUNSEL',
      esc,
    });
  }

  return `
    <div>
      ${renderCourtroomTurnBanner(c)}
      ${currentQuestionSectionHtml}
      ${actionConsoleSectionHtml}
      ${transcriptSectionHtml}
    </div>
  `;
}

function renderNotebookTab(c: CasePublic): string {
  const allQs = c.notebook.witnessQuestions || [];
  const courtQsTotal = allQs.filter((q) => (q.questionScope || 'INTERVIEW') === 'COURT').length;
  const intvQsTotal = allQs.filter((q) => (q.questionScope || 'INTERVIEW') === 'INTERVIEW').length;

  return `
    <div>
      <div class="chamber-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;">
          <span class="badge badge-brass">Confidential Counsel Workproduct</span>
          <button
            id="btn-copy-full-notebook"
            type="button"
            class="btn-copy-chip ${state.lastCopiedBadgeKey === 'notebook:full' ? 'copied-flash' : ''}"
            data-copy-full-notebook="1"
          >
            ${state.lastCopiedBadgeKey === 'notebook:full' ? '✓ Copied Notebook' : `${renderSvgIcon('copy', 13)} Copy Full Notebook`}
          </button>
        </div>
        <h2 style="font-size:1.35rem;margin:0.35rem 0 0.2rem;">Private Case Theory &amp; Teleprompter Notes</h2>
        <p style="font-size:0.84rem;color:var(--text-muted);margin:0 0 0.7rem;">
          Strictly private to your Chambers. Never visible to Opposing Counsel or the Presiding Judge. Visible on your Private Teleprompter while recording speeches.
        </p>

        <label style="display:block;font-size:0.83rem;margin-bottom:0.25rem;" for="nb-theory">Working Case Theory &amp; Contradictions:</label>
        <textarea id="nb-theory" class="textarea-field" placeholder="Assemble your factual hypothesis, witness credibility notes, and burden analysis…">${esc(
          c.notebook.caseTheorySummary
        )}</textarea>

        <label style="display:block;font-size:0.83rem;margin:0.7rem 0 0.25rem;" for="nb-closing">Speech Teleprompter Outline (Stays Readable While Recording Opening &amp; Closing):</label>
        <textarea id="nb-closing" class="textarea-field" placeholder="Key admitted exhibits to cite and statutory doubts/proofs to press…">${esc(
          c.notebook.closingPrepNotes
        )}</textarea>

        <button id="btn-save-notebook" class="btn btn-brass btn-block" style="margin-top:0.7rem;" type="button">
          Save Private Notebook
        </button>
      </div>

      <div class="chamber-card">
        <h3 style="font-size:1.2rem;margin-bottom:0.5rem;">Proposed Timeline Hypothesis</h3>
        <form id="form-add-timeline" style="display:grid;grid-template-columns:110px 1fr;gap:0.45rem;margin-bottom:0.75rem;">
          <input id="tl-time" class="input-field" placeholder="e.g. 21:18" required />
          <input id="tl-desc" class="input-field" placeholder="Event &amp; Exhibit ID (e.g. DOC-105 drift)" required />
          <button class="btn btn-compact" style="grid-column:span 2;" type="submit">+ Add Timeline Anchor</button>
        </form>
        <div style="display:flex;flex-direction:column;gap:0.45rem;">
          ${
            c.notebook.timelineEntries.length === 0
              ? `<p style="margin:0;font-size:0.85rem;color:var(--text-muted);">No timeline anchors pinned yet.</p>`
              : c.notebook.timelineEntries
                  .map(
                    (te) => `
                  <div style="padding:0.55rem 0.7rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);display:flex;justify-content:space-between;gap:0.5rem;">
                    <div>
                      <strong style="font-family:var(--font-mono);color:var(--accent-brass);">${esc(te.inWorldTime)}</strong> — ${esc(te.description)}
                    </div>
                    <button type="button" class="btn btn-compact" style="min-height:28px;padding:0.1rem 0.45rem;" data-del-tl="${esc(te.entryId)}">✕</button>
                  </div>
                `
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="chamber-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.5rem;">
          <h3 style="font-size:1.2rem;margin:0;">Pinned Exhibit Notes (${c.notebook.annotations.length})</h3>
          <button
            type="button"
            class="btn-copy-chip ${state.lastCopiedBadgeKey === 'pins:all' ? 'copied-flash' : ''}"
            data-copy-all-pins="1"
            ${c.notebook.annotations.length === 0 ? 'disabled' : ''}
          >
            ${state.lastCopiedBadgeKey === 'pins:all' ? '✓ Copied All Pins' : `${renderSvgIcon('copy', 13)} Copy All Pins`}
          </button>
        </div>
        ${
          c.notebook.annotations.length === 0
            ? `<p style="margin:0;font-size:0.85rem;color:var(--text-muted);">Open any document in Dossier and tap "+ Pin Note" to attach clue annotations.</p>`
            : c.notebook.annotations
                .map(
                  (an) => `
                <div style="padding:0.6rem;background:var(--bg-panel);border-left:3px solid var(--accent-brass);margin-bottom:0.45rem;border-radius:0 var(--radius-sm) var(--radius-sm) 0;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;font-family:var(--font-mono);font-size:0.76rem;color:var(--accent-brass-strong);">
                    <div>
                      <button type="button" class="badge badge-brass" style="cursor:pointer;" data-jump-doc="${esc(an.evidenceId)}">${esc(an.evidenceId)}</button>
                      ${an.argumentTag ? ` · ${esc(an.argumentTag)}` : ''}
                    </div>
                    <button
                      type="button"
                      class="btn-copy-chip ${state.lastCopiedBadgeKey === `pin:${an.annotationId}` ? 'copied-flash' : ''}"
                      style="min-height:24px;padding:0.08rem 0.42rem;font-size:0.68rem;"
                      data-copy-pin="${esc(an.annotationId)}"
                    >
                      ${state.lastCopiedBadgeKey === `pin:${an.annotationId}` ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy`}
                    </button>
                  </div>
                  <div style="font-size:0.9rem;margin-top:0.25rem;white-space:pre-wrap;">${esc(an.noteText)}</div>
                </div>
              `
                )
                .join('')
        }
      </div>

      <div class="chamber-card">
        <h3 style="font-size:1.2rem;margin-bottom:0.35rem;">
          Witness Question Sheets (${courtQsTotal} Court · ${intvQsTotal} Interview · ${(c.notebook.liveWitnessNotes || []).length} Live Notes)
        </h3>
        <p style="font-size:0.83rem;color:var(--text-muted);margin:0 0 0.6rem;">
          Separate tick lists are preserved for Pre-Trial Interviews and Courtroom Examinations.
        </p>
        <div style="display:flex;flex-direction:column;gap:0.45rem;">
          ${c.cast
            .filter(
              (m) =>
                m.courtRole !== 'PRESIDING_JUDGE' &&
                m.courtRole !== 'OPPOSING_COUNSEL' &&
                m.courtRole !== 'REFEREE_CLERK'
            )
            .map((m) => {
              const charQs = allQs.filter((q) => q.characterId === m.characterId);
              const courtQs = charQs.filter((q) => (q.questionScope || 'INTERVIEW') === 'COURT');
              const intvQs = charQs.filter((q) => (q.questionScope || 'INTERVIEW') === 'INTERVIEW');
              const lNotes = (c.notebook.liveWitnessNotes || []).filter(
                (n) => n.characterId === m.characterId
              );
              const qCopyKey = `qsheet:${m.characterId}`;
              return `
                <div style="padding:0.55rem 0.7rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.45rem;">
                  <div>
                    <strong>${esc(m.fullName)}</strong>
                    <div style="font-size:0.78rem;color:var(--text-secondary);">
                      ⚖ Court: ${courtQs.filter((q) => q.asked).length}/${courtQs.length} · 🗂 Interview: ${intvQs.filter((q) => q.asked).length}/${intvQs.length} · ${lNotes.length} live notes
                    </div>
                  </div>
                  <div style="display:flex;gap:0.35rem;align-items:center;flex-wrap:wrap;">
                    <button
                      type="button"
                      class="btn-copy-chip ${state.lastCopiedBadgeKey === qCopyKey ? 'copied-flash' : ''}"
                      data-copy-q-sheet="${esc(m.characterId)}"
                      data-copy-q-scope="BOTH"
                    >
                      ${state.lastCopiedBadgeKey === qCopyKey ? '✓ Copied' : `${renderSvgIcon('copy', 13)} Copy Sheets`}
                    </button>
                    <button
                      type="button"
                      class="btn btn-brass btn-compact"
                      style="min-height:32px;padding:0.2rem 0.65rem;font-size:0.76rem;"
                      data-jump-scratchpad-char="${esc(m.characterId)}"
                    >
                      Open Pad →
                    </button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    </div>
  `;
}

function renderDocketAndVerdictTab(c: CasePublic): string {
  const admitted = c.dossier.filter((d) => d.exhibitStatus === 'ADMITTED');
  const excluded = c.dossier.filter((d) => d.exhibitStatus === 'EXCLUDED');
  const swornCount = c.courtTranscript.filter((u) => !u.struckFromRecord && !u.isAdvocacyOnly).length;
  const verdictRevealed = isVerdictOutcomeRevealed(c);
  const verdictSplit = c.verdict
    ? splitJudgmentReasonsAndFinalVerdict(c.verdict.fullWrittenJudgment, c.verdict.verdict)
    : null;

  return `
    <div>
      ${renderCourtroomTurnBanner(c)}
      ${
        c.verdict
          ? `
        <section class="vellum-sheet" style="margin-top:0;margin-bottom:1rem;border:2px solid var(--accent-brass);" data-testid="verdict-sheet">
          <div class="vellum-meta" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;">
            <span><strong>IN THE HIGH COURT OF ASSIZE OF NEW ALBION</strong></span>
            <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
              <span>${
                state.devAuthorized && c.verdict.provider && c.verdict.model
                  ? `IMMUTABLE LOCK · ${esc(c.verdict.provider.toUpperCase())} (${esc(c.verdict.model)})`
                  : 'OFFICIAL JUDGMENT SEAL'
              }</span>
              ${
                verdictRevealed
                  ? `<button
                      id="btn-copy-verdict"
                      type="button"
                      class="btn-copy-chip ${state.lastCopiedBadgeKey === 'verdict:judgment' ? 'copied-flash' : ''}"
                      data-copy-verdict="1"
                    >
                      ${state.lastCopiedBadgeKey === 'verdict:judgment' ? '✓ Copied Judgment' : `${renderSvgIcon('copy', 13)} Copy Judgment`}
                    </button>`
                  : ''
              }
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.6rem;">
            <h2 style="font-size:1.5rem;">${
              verdictRevealed
                ? `JUDGMENT OF ${esc(c.verdict.presidingJudgeName.toUpperCase())}`
                : `REASONS FOR JUDGMENT — ${esc(c.verdict.presidingJudgeName.toUpperCase())}`
            }</h2>
            ${
              !verdictRevealed
                ? `<button id="btn-skip-to-final-verdict" type="button" class="btn btn-compact btn-brass" data-testid="btn-skip-to-final-verdict">
                    ${renderSvgIcon('skip', 13)} Skip to Final Verdict
                   </button>`
                : ''
            }
          </div>

          ${
            c.verdict.spokenAudioUrl
              ? `<div style="margin-bottom:0.85rem;padding:0.6rem;background:var(--bg-vellum-alt);border-radius:var(--radius-sm);">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.4rem;flex-wrap:wrap;">
                    <div style="font-family:var(--font-mono);font-size:0.75rem;">SPOKEN JUDGMENT — ${esc(c.verdict.presidingJudgeName)}</div>
                    <button
                      type="button"
                      class="btn btn-compact btn-brass"
                      data-play-recorded-clip="${esc(c.verdict.spokenAudioUrl)}"
                    >
                      ${
                        audioCtrl.isClipPlaying && audioCtrl.activeClipUrl === c.verdict.spokenAudioUrl
                          ? '⏹ Stop Judgment'
                          : `${renderSvgIcon('audio', 13)} Play Spoken Judgment`
                      }
                    </button>
                  </div>
                  <audio
                    controls
                    preload="auto"
                    data-preserve-audio="judicial-verdict"
                    data-audio-src="${esc(c.verdict.spokenAudioUrl)}"
                    src="${esc(c.verdict.spokenAudioUrl)}"
                    style="width:100%;min-height:54px;display:block;"
                  ></audio>
                 </div>`
              : `<div style="margin-bottom:0.85rem;padding:0.6rem;background:var(--bg-vellum-alt);border-radius:var(--radius-sm);display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                  <div style="font-size:0.82rem;color:var(--ink-vellum-muted);">
                    Spoken judgment audio was unavailable when the written verdict locked.
                  </div>
                  <button
                    type="button"
                    class="btn btn-compact btn-brass"
                    data-retry-speech-audio="VERDICT"
                  >
                    ${renderSvgIcon('audio', 13)} Try the audio again
                  </button>
                 </div>`
          }

          <div style="font-size:0.92rem;margin-bottom:0.75rem;">
            <strong>Standard Applied:</strong> ${esc(c.verdict.burdenAndStandardApplied)}
          </div>

          <div class="vellum-body" style="margin-bottom:0.9rem;">${esc(verdictSplit?.reasonsText || c.verdict.fullWrittenJudgment)}</div>

          <div style="font-size:0.9rem;border-top:1px solid rgba(0,0,0,0.18);padding-top:0.7rem;margin-bottom:0.85rem;">
            <strong>Cited Admitted Record Weight:</strong>
            <ul style="padding-left:1.2rem;margin:0.35rem 0;">
              ${c.verdict.evidentiaryWeightAnalysis
                .map(
                  (cite) =>
                    `<li><strong>[${esc(cite.itemType)} ${esc(cite.itemId)}]</strong>: ${esc(cite.significance)}</li>`
                )
                .join('')}
            </ul>
            ${
              state.devAuthorized
                ? `<div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--ink-vellum-muted);margin-top:0.5rem;">
                    Court Record SHA-256: ${esc(c.verdict.inputRecordHash.slice(0, 24))}…
                  </div>`
                : ''
            }
          </div>

          ${
            verdictRevealed
              ? `
                <div data-testid="final-verdict-pronouncement" style="padding:0.85rem;background:var(--bg-vellum-alt);border:2px solid var(--accent-brass);border-radius:var(--radius-sm);margin-top:0.65rem;">
                  ${renderLetterpressVerdictStamp(
                    c.verdict.verdict,
                    c.verdict.playerSucceeded ? 'COUNSEL SUCCEEDED' : 'COUNSEL DEFEATED',
                    c.updatedAt
                      ? new Date(c.updatedAt).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        })
                      : undefined
                  )}
                  <p style="font-weight:700;font-size:1.03rem;margin:0.45rem 0;">${esc(c.verdict.headlineSummary)}</p>
                  ${
                    verdictSplit?.finalVerdictLine
                      ? `<div style="font-size:0.94rem;font-style:italic;">${esc(verdictSplit.finalVerdictLine)}</div>`
                      : ''
                  }
                </div>
                ${
                  !state.postVerdictReveal
                    ? `<div style="display:flex;flex-direction:column;align-items:center;gap:0.45rem;margin-top:1rem;">
                        ${renderWaxSealSvg(state.waxSealCracking)}
                        <button id="btn-unseal-truth" class="btn btn-crimson btn-block" type="button">
                          Break Wax Seal &amp; View Performance Score + What Really Happened
                        </button>
                       </div>`
                    : ''
                }
              `
              : `
                <div data-testid="verdict-pending-pronouncement" style="padding:0.85rem;background:var(--bg-vellum-alt);border:1px dashed var(--accent-brass);border-radius:var(--radius-sm);text-align:center;">
                  <div style="font-family:var(--font-mono);font-size:0.78rem;margin-bottom:0.4rem;">
                    THE COURT IS DELIVERING ITS REASONS — VERDICT PRONOUNCED LAST
                  </div>
                  <button id="btn-reveal-verdict-now" type="button" class="btn btn-brass btn-compact">
                    Proceed to Final Verdict →
                  </button>
                </div>
              `
          }
        </section>
      `
          : ''
      }

      ${
        state.postVerdictReveal
          ? renderPostCaseScoringAndAnalysis(c, state.postVerdictReveal)
          : ''
      }

      <!-- Admitted Court Record Projection Summary -->
      <div class="chamber-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem;">
          <h3 style="font-size:1.25rem;">Closed Court Record (What the Blind Judge Sees)</h3>
          <span class="badge badge-admitted">${admitted.length} Admitted · ${swornCount} Sworn Turns</span>
        </div>
        <p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 0.65rem;">
          Assize Code § 2: Only items listed below as ADMITTED plus non-struck courtroom testimony enter the Presiding Judge’s isolated deliberation. Excluded (${excluded.length}) and untendered files are physically omitted.
        </p>
        ${
          admitted.length === 0
            ? `<p style="font-size:0.88rem;color:var(--accent-amber-warn);margin:0 0 0.6rem;">No exhibits admitted yet. Tender key exhibits during Witness Examination!</p>`
            : `<div style="display:flex;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.7rem;">
                ${admitted
                  .map(
                    (a) =>
                      `<button type="button" class="badge badge-admitted" style="cursor:pointer;padding:0.3rem 0.6rem;" data-jump-doc="${esc(a.evidenceId)}">✓ ${esc(a.evidenceId)}: ${esc(a.title.slice(0, 30))}</button>`
                  )
                  .join('')}
               </div>`
        }

        ${
          !c.verdict
            ? `
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.5rem;">
            ${
              c.currentStage === 'PREPARATION' || c.currentStage === 'BRIEFING'
                ? `<button id="btn-convene-court" class="btn btn-brass btn-block" type="button">Convene Assize Trial (Enter Courtroom) →</button>`
                : ''
            }
            ${
              c.currentStage === 'TRIAL_OPENING' &&
              c.openingDeliveredByPlayer &&
              c.openingDeliveredByOpponent
                ? `<button class="btn btn-brass btn-compact" type="button" data-goto-stage="TRIAL_PROSECUTION_CASE">Proceed to Crown Case →</button>`
                : ''
            }
            ${
              c.currentStage === 'TRIAL_PROSECUTION_CASE' ||
              c.currentStage === 'TRIAL_DEFENCE_CASE'
                ? `<button class="btn btn-brass btn-block" type="button" data-tab="SPEAK">Go to Courtroom Examination Floor →</button>`
                : ''
            }
            ${
              (c.currentStage === 'TRIAL_CLOSING' &&
                c.closingDeliveredByPlayer &&
                c.closingDeliveredByOpponent) ||
              c.currentStage === 'VERDICT_DELIBERATION'
                ? `<button id="btn-request-verdict-docket" class="btn btn-brass btn-block" type="button">Submit Admitted Record to Blind Judge for Verdict →</button>`
                : ''
            }
          </div>
        `
            : ''
        }
      </div>

      <!-- Senior Clerk Referee Panel (Guided Case 1 OR 3 Consultations on Case 2+) -->
      <div class="chamber-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.4rem;">
          <h3 style="font-size:1.2rem;">Senior Clerk Referee</h3>
          ${
            c.isGuidedTutorial && !c.hints.tutorialOptedOut
              ? `<span class="badge badge-brass">Case 1 Guided Apprenticeship</span>`
              : `<span class="badge badge-brass">${c.hints.remainingConsultations} / ${c.hints.maxConsultations} Investigative Consultations Left</span>`
          }
        </div>
        <p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 0.65rem;">
          ${
            c.isGuidedTutorial && !c.hints.tutorialOptedOut
              ? 'Full interactive coaching is active for Case 1 (zero deduction). Ask any investigative or procedural question below.'
              : 'Consultations derive strictly from your disclosed files—pointing out unread angles or comparisons without knowing hidden truth. Available during Preparation only.'
          }
        </p>

        ${
          c.isGuidedTutorial
            ? `<button id="btn-toggle-tutorial-opt" class="btn btn-compact" style="margin-bottom:0.65rem;" type="button">
                ${c.hints.tutorialOptedOut ? 'Re-enable Guided Apprenticeship' : 'Experienced Lawyer: Minimize Tutorial Banner'}
               </button>`
            : ''
        }

        <form id="form-referee-consult" style="margin-bottom:0.75rem;">
          <textarea id="input-consult-q" class="textarea-field" style="min-height:72px;" placeholder="${
            c.isGuidedTutorial
              ? 'Ask your pupil-master Clerk what to compare or examine next…'
              : c.hints.activeConsultationId
                ? 'Ask a follow-up clarification on your active topic (free) or start a new consultation topic…'
                : 'Describe your investigative question (will prompt confirmation before spending 1 of 3 consultations)…'
          }" ${
            !c.isGuidedTutorial &&
            c.currentStage !== 'PREPARATION' &&
            c.currentStage !== 'BRIEFING'
              ? 'disabled'
              : ''
          }></textarea>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.45rem;">
            ${
              c.isGuidedTutorial && !c.hints.tutorialOptedOut
                ? `<button class="btn btn-brass btn-compact" type="submit" data-consult-mode="GUIDED_TUTORIAL">Ask Apprentice Guide</button>`
                : `
                  ${
                    c.hints.activeConsultationId
                      ? `<button class="btn btn-compact" type="submit" data-consult-mode="CLARIFY_ACTIVE_TOPIC">Clarify Current Topic (0 Cost)</button>`
                      : ''
                  }
                  <button class="btn btn-brass btn-compact" type="submit" data-consult-mode="START_NEW_TOPIC" ${
                    c.hints.remainingConsultations <= 0 ||
                    (c.currentStage !== 'PREPARATION' && c.currentStage !== 'BRIEFING')
                      ? 'disabled'
                      : ''
                  }>New Investigative Consultation (Costs 1)</button>
                `
            }
          </div>
        </form>

        ${c.hints.consultations
          .slice()
          .reverse()
          .map(
            (topic) => `
            <div style="padding:0.65rem;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);margin-bottom:0.5rem;">
              <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--accent-brass);margin-bottom:0.3rem;">TOPIC: ${esc(topic.topicSummary)}</div>
              ${topic.messages
                .map(
                  (m) => `
                <div style="font-size:0.88rem;margin-bottom:0.35rem;">
                  <strong>${m.sender === 'PLAYER' ? 'You' : 'Senior Clerk'}:</strong> ${esc(m.text)}
                </div>
              `
                )
                .join('')}
            </div>
          `
          )
          .join('')}

        <hr style="border:none;border-top:1px solid var(--border-subtle);margin:0.85rem 0;" />
        <form id="form-procedural-help">
          <label for="input-proc-q" style="display:block;font-size:0.78rem;font-family:var(--font-mono);color:var(--text-muted);margin-bottom:0.3rem;">
            UNLIMITED FREE PROCEDURAL &amp; ASSIZE RULES HELP
          </label>
          <div style="display:flex;gap:0.45rem;">
            <input id="input-proc-q" class="input-field" placeholder="e.g. How do I authenticate an exhibit?" />
            <button class="btn btn-compact" type="submit">Rules Help</button>
          </div>
        </form>
        ${
          state.proceduralHelpReply
            ? `<div style="margin-top:0.55rem;padding:0.65rem;background:rgba(255,255,255,0.04);border-radius:var(--radius-sm);font-size:0.86rem;white-space:pre-wrap;">${esc(state.proceduralHelpReply)}</div>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderWorkspaceView(): string {
  const c = state.currentCase;
  if (!c) return renderArrivalView();

  const char = getDisplayCharacter(c);
  const backdrop = getActiveSceneBackdrop(c);
  const admittedCount = c.dossier.filter((d) => d.exhibitStatus === 'ADMITTED').length;

  const isCourtroomV3 =
    state.activeTab === 'SPEAK' &&
    (c.currentStage === 'TRIAL_PROSECUTION_CASE' || c.currentStage === 'TRIAL_DEFENCE_CASE');

  return `
    <div style="display:flex;flex-direction:column;min-height:100dvh;">
      <header class="workspace-header">
        <button id="btn-exit-chambers" class="btn btn-compact" style="padding:0.35rem 0.6rem;" type="button" aria-label="Return to Chambers">←</button>
        <div class="header-title-col">
          <div class="header-case-title">${esc(c.caseTitle)} ${c.isReplayMode ? '· [REPLAY]' : ''}</div>
          <div class="header-meta-row">
            <span class="badge badge-brass">${esc(c.playerRole)}</span>
            <span class="badge">${esc(STAGE_LABELS[c.currentStage])}</span>
            <span class="badge ${c.isGuidedTutorial ? 'badge-brass' : ''}">
              ${c.isGuidedTutorial ? 'Guided' : `Hints ${c.hints.remainingConsultations}/3`}
            </span>
            ${
              c.caseReferenceCode
                ? `<button type="button" class="docket-ref-pill" data-copy-ref="${esc(c.caseReferenceCode)}" title="Tap to copy Docket Reference ID for cross-device recovery"><span>${esc(c.caseReferenceCode)}</span><span>${renderSvgIcon('copy', 12)}</span></button>`
                : ''
            }
            ${
              state.devAuthorized
                ? `<span class="badge" style="background:hsl(204,68%,36%);color:#fff;border-color:hsl(204,80%,65%);">🛠 DEV</span>`
                : ''
            }
          </div>
        </div>
        <button id="btn-open-settings" class="btn btn-compact" style="padding:0.35rem 0.65rem;" type="button">
          ${audioCtrl.mix.quietMode ? `${renderSvgIcon('mute', 14)} Quiet` : `${renderSvgIcon('audio', 14)} Audio`}
        </button>
      </header>

      ${
        state.devAuthorized && state.devPanelVisible
          ? renderPersistentDeveloperDebugPanel({
              inspection: state.devInspection,
              loading: state.devLoading,
              expanded: state.devPanelExpanded,
              activeSubTab: state.devActiveSubTab,
              selectedWitnessId: state.devSelectedWitnessId,
              auditFilter: state.devAuditFilter,
            })
          : ''
      }

      ${
        state.guidedPrompt && !(c.verdict && !isVerdictOutcomeRevealed(c))
          ? `
        <aside class="guided-banner" aria-label="Senior Clerk Apprenticeship Guidance">
          <div class="guided-banner-head">
            <span>⚖ ${esc(state.guidedPrompt.stepTitle)}</span>
          </div>
          <div style="color:var(--text-primary);margin-bottom:0.2rem;">${esc(state.guidedPrompt.guidanceText)}</div>
          <div style="color:var(--accent-brass-strong);font-size:0.83rem;">Next: ${esc(state.guidedPrompt.suggestedNextAction)}</div>
        </aside>
      `
          : ''
      }

      <div class="workspace-grid ${isCourtroomV3 ? 'courtroom-v3-active' : ''}">
        ${
          isCourtroomV3
            ? renderSpeakTab(c)
            : `
        <!-- Upper Stage Theater (Inline Witness Box + Portrait) -->
        <section
          class="stage-theater ${state.theaterCollapsed ? 'collapsed' : ''}"
          style="background-image:linear-gradient(180deg,rgba(14,11,8,0.55),rgba(14,11,8,0.88)),url('${esc(backdrop)}');"
        >
          <div class="witness-box-shell">
            <div class="voice-ring-indicator" style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;">
              <span style="display:inline-flex;align-items:center;gap:0.35rem;">
                <span class="mic-dot ${audioCtrl.liveCallOpen && !audioCtrl.micMuted ? 'live' : ''}"></span>
                <span>${
                  audioCtrl.liveCallOpen
                    ? audioCtrl.micMuted
                      ? 'MIC MUTED'
                      : 'LIVE MICROPHONE · LISTENING'
                    : esc(formatCastRoleDisplay(char, c))
                }</span>
              </span>
              <button type="button" class="btn btn-compact" data-open-leads-drawer="1" data-testid="btn-interview-leads-drawer" style="min-height:28px;padding:0.12rem 0.5rem;font-size:0.72rem;">
                ${renderSvgIcon('leads', 12)} Leads (${(c.investigativeLeads || []).filter((l) => l.status === 'OPEN').length})
              </button>
            </div>

            <div class="portrait-fallback-layer">
              <img
                class="portrait-img"
                src="${esc(char.avatarConfig.fallbackPortraitUrl || PORTRAIT_SILHOUETTE_SVG_DATA_URI)}"
                alt="${esc(char.fullName)}"
                onerror="this.onerror=null;this.src='${PORTRAIT_SILHOUETTE_SVG_DATA_URI}';"
              />
            </div>

            <div class="live-caption-strip">
              ${(() => {
                const isPrepStage =
                  c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
                const matchedRollingMember = state.liveRollingSpeaker
                  ? c.cast.find((m) => m.fullName === state.liveRollingSpeaker)
                  : undefined;
                // Safety guard (#13 & M13 Item 9): Across ALL stages, whenever a live voice call is NOT actively open,
                // NEVER display another speaker's name (such as "Defence Counsel" from an earlier speech) over `char`'s portrait!
                const staleOtherSpeaker =
                  !audioCtrl.liveCallOpen &&
                  Boolean(state.liveRollingSpeaker) &&
                  (!matchedRollingMember || matchedRollingMember.characterId !== char.characterId);
                const effectiveSpeaker = staleOtherSpeaker
                  ? char.fullName
                  : state.liveRollingSpeaker || char.fullName;
                const effectiveText = staleOtherSpeaker ? '' : state.liveRollingText;
                const roleTitle =
                  !staleOtherSpeaker && matchedRollingMember
                    ? `${formatCastRoleDisplay(matchedRollingMember, c)} · ${matchedRollingMember.titleOrOccupation}`
                    : effectiveSpeaker.includes('(You)') ||
                        effectiveSpeaker === 'Defence Counsel' ||
                        effectiveSpeaker === 'Crown Counsel'
                      ? `${c.playerRole === 'PROSECUTION' ? 'Crown' : 'Defence'} Counsel`
                      : `${formatCastRoleDisplay(char, c)} · ${char.titleOrOccupation}`;
                const charPrepTurns =
                  c.interviews.find((i) => i.characterId === char.characterId)?.utterances.length || 0;
                const defaultCaption = isPrepStage
                  ? charPrepTurns > 0
                    ? `${char.fullName} — ${charPrepTurns} recorded pre-trial turn${charPrepTurns === 1 ? '' : 's'}. Ready to continue questioning.`
                    : `${char.fullName} — Chambers Preparation. Inspect dossier exhibits or begin questioning.`
                  : c.verdict
                    ? isVerdictOutcomeRevealed(c)
                      ? `Judgment locked: ${c.verdict.verdict.replace('_', ' ')}.`
                      : `${c.verdict.presidingJudgeName} is delivering the reasons for judgment.`
                    : c.activeWitnessId === char.characterId
                      ? `${char.fullName} sworn in the Witness Box.`
                      : `${char.fullName} (${formatCastRoleDisplay(char, c)}).`;

                return `
                  <div data-testid="live-caption-speaker" style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${esc(effectiveSpeaker)} · ${esc(roleTitle)}
                  </div>
                  <div class="live-caption-text" data-testid="live-caption-text">
                    ${effectiveText ? renderFormattedUtteranceHtml(effectiveText) : esc(defaultCaption)}
                  </div>
                `;
              })()}
            </div>
          </div>

          <div class="theater-mini-bar">
            <span style="font-size:0.8rem;color:var(--text-secondary);">
              ${esc(char.fullName)} · ${esc(char.titleOrOccupation)}
            </span>
            <div style="display:flex;gap:0.4rem;">
              ${
                c.currentStage === 'PREPARATION'
                  ? `<button id="btn-header-convene" class="btn btn-brass btn-compact" style="min-height:34px;padding:0.2rem 0.6rem;font-size:0.78rem;" type="button">Convene Trial →</button>`
                  : ''
              }
              <button id="btn-collapse-theater" class="btn btn-compact" style="min-height:34px;padding:0.2rem 0.6rem;font-size:0.78rem;" type="button">
                ${state.theaterCollapsed ? 'Show Court View' : 'Maximize Reader'}
              </button>
            </div>
          </div>
        </section>

        <!-- Active Workspace Pane -->
        <main class="workspace-pane">
          ${
            state.activeTab === 'DOSSIER'
              ? renderDossierTab(c)
              : state.activeTab === 'SPEAK'
                ? renderSpeakTab(c)
                : state.activeTab === 'NOTEBOOK'
                  ? renderNotebookTab(c)
                  : renderDocketAndVerdictTab(c)
          }
        </main>
        `
        }
      </div>

      <!-- Mobile Thumb-Zone Bottom Tab Bar -->
      <nav class="bottom-tab-bar" aria-label="Lawyer Workspace Navigation">
        <button id="tab-dossier" type="button" class="tab-btn ${state.activeTab === 'DOSSIER' ? 'active' : ''}" data-tab="DOSSIER">
          <span>${renderSvgIcon('folder', 15)} Dossier</span>
          <span style="font-family:var(--font-mono);font-size:0.68rem;">${c.notebook.readEvidenceIds.length}/${c.dossier.length}</span>
        </button>
        <button id="tab-speak" type="button" class="tab-btn ${state.activeTab === 'SPEAK' ? 'active' : ''}" data-tab="SPEAK">
          <span>${renderSvgIcon('mic', 15)} Speak</span>
          <span style="font-family:var(--font-mono);font-size:0.68rem;">${audioCtrl.liveCallOpen ? 'LIVE' : 'Voice'}</span>
        </button>
        <button id="tab-notebook" type="button" class="tab-btn ${state.activeTab === 'NOTEBOOK' ? 'active' : ''}" data-tab="NOTEBOOK">
          <span>${renderSvgIcon('notes', 15)} Notebook</span>
          <span style="font-family:var(--font-mono);font-size:0.68rem;">${c.notebook.annotations.length + c.notebook.timelineEntries.length}</span>
        </button>
        <button id="tab-docket" type="button" class="tab-btn ${state.activeTab === 'DOCKET' ? 'active' : ''}" data-tab="DOCKET">
          <span>${renderSvgIcon('scales', 15)} Court</span>
          <span style="font-family:var(--font-mono);font-size:0.68rem;">${c.verdict ? 'VERDICT' : `${admittedCount} Adm`}</span>
        </button>
      </nav>
    </div>
  `;
}

function renderModal(): string {
  if (state.zoomedImageUrl) {
    return `
      <div class="modal-backdrop" id="lightbox-close" style="align-items:center;">
        <div style="max-width:96vw;max-height:92dvh;text-align:center;">
          <img src="${esc(state.zoomedImageUrl)}" alt="Zoomed Forensic Plate" style="max-width:95vw;max-height:82dvh;object-fit:contain;border-radius:var(--radius-sm);border:1px solid var(--accent-brass);" />
          <div style="margin-top:0.6rem;">
            <button type="button" class="btn btn-brass btn-compact" id="btn-close-zoom">Close Exhibit Plate</button>
          </div>
        </div>
      </div>
    `;
  }

  if (!state.activeModal) return '';

  if (state.activeModal === 'PASSCODE') {
    return `
      <div class="modal-backdrop">
        <form id="form-passcode" class="modal-sheet">
          <h2 style="font-size:1.45rem;margin-bottom:0.4rem;">Chambers Private Access</h2>
          <p style="font-size:0.9rem;color:var(--text-secondary);">Enter the personal Chambers Passcode to unlock live voice, Umpire compilation, and avatar sessions.</p>
          <input id="input-passcode" type="password" class="input-field" placeholder="Access passcode…" required />
          <button class="btn btn-brass btn-block" style="margin-top:0.75rem;" type="submit">Unlock Chambers</button>
        </form>
      </div>
    `;
  }

  if (state.activeModal === 'COUNSEL_ACCOUNT') {
    return renderCounselAccountModal({
      account: state.account,
      passcodeRequired: state.passcodeRequired,
    });
  }

  if (state.activeModal === 'RULES') {
    return `
      <div class="modal-backdrop">
        <div class="modal-sheet">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.7rem;">
            <h2 style="font-size:1.5rem;">The New Albion Assize Code</h2>
            <button type="button" class="btn btn-compact" data-close-modal="1">Close</button>
          </div>
          ${state.rules
            .map(
              (r) => `
            <div style="margin-bottom:0.8rem;padding-bottom:0.75rem;border-bottom:1px solid var(--border-subtle);">
              <div style="font-family:var(--font-mono);font-size:0.76rem;color:var(--accent-brass);">${esc(r.codeSection)} — ${esc(r.title)}</div>
              <div style="font-size:0.92rem;margin:0.2rem 0;">${esc(r.summary)}</div>
              <div style="font-size:0.84rem;color:var(--text-secondary);"><em>In practice:</em> ${esc(r.practicalEffect)}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;
  }

  if (state.activeModal === 'SETTINGS') {
    const provEntries = Object.entries(state.providers);
    const currentCaseProvider: ThinkingProvider | null = state.currentCase
      ? state.currentCase.thinkingProvider || 'CLAUDE'
      : null;
    return `
      <div class="modal-backdrop">
        <div class="modal-sheet">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.7rem;">
            <h2 style="font-size:1.45rem;">${state.devAuthorized ? 'Audio Mix &amp; Admin AI Controls' : 'Audio Mix &amp; Chambers Settings'}</h2>
            <button type="button" class="btn btn-compact" data-close-modal="1">Done</button>
          </div>

          <div style="margin-bottom:1rem;">
            <label style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.6rem;">
              <span><strong>Quiet Mode</strong> (Mute all audio &amp; ambience)</span>
              <input id="chk-quiet-mode" type="checkbox" ${audioCtrl.mix.quietMode ? 'checked' : ''} />
            </label>
            <label style="display:block;font-size:0.85rem;margin-bottom:0.45rem;">
              Voice Volume (${Math.round(audioCtrl.mix.voiceVolume * 100)}%)
              <input id="rng-voice-vol" type="range" min="0" max="100" value="${Math.round(audioCtrl.mix.voiceVolume * 100)}" style="width:100%;" />
            </label>
            <label style="display:block;font-size:0.85rem;margin-bottom:0.55rem;">
              Chambers Ambience (${Math.round(audioCtrl.mix.ambienceVolume * 100)}%)
              <input id="rng-amb-vol" type="range" min="0" max="50" value="${Math.round(audioCtrl.mix.ambienceVolume * 100)}" style="width:100%;" />
            </label>
            <label style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.45rem;">
              <span><strong>Mute Sound Effects</strong> (Courtroom Foley &amp; cues only)</span>
              <input id="chk-sfx-muted" type="checkbox" ${audioCtrl.mix.sfxMuted ? 'checked' : ''} />
            </label>
            <label style="display:block;font-size:0.85rem;">
              Sound Effects Volume (${Math.round(audioCtrl.mix.sfxVolume * 100)}%)
              <input id="rng-sfx-vol" type="range" min="0" max="100" value="${Math.round(audioCtrl.mix.sfxVolume * 100)}" style="width:100%;" />
            </label>
          </div>

          ${
            state.devAuthorized
              ? `
                <div style="margin-bottom:0.95rem;padding-top:0.85rem;border-top:1px solid var(--border-subtle);">
                  <h3 style="font-size:1.1rem;margin-bottom:0.35rem;">Live Voice Transport (Admin)</h3>
                  <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                    <button type="button" class="role-chip ${state.selectedEngine === 'FISH_CLAUDE' ? 'active' : ''}" data-engine-pick="FISH_CLAUDE" style="flex:1;">
                      Fish Live 3 Duplex (Default)
                    </button>
                    <button type="button" class="role-chip ${state.selectedEngine === 'OPENAI_LIVE' ? 'active' : ''}" data-engine-pick="OPENAI_LIVE" style="flex:1;">
                      OpenAI GPT-Live-1.1
                    </button>
                  </div>
                </div>

                <h3 style="font-size:1.15rem;margin-bottom:0.4rem;">Authorized Live Providers</h3>
                <div style="display:flex;flex-direction:column;gap:0.35rem;margin-bottom:0.9rem;">
                  ${provEntries
                    .map(
                      ([k, v]) => `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding:0.45rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.84rem;">
                      <span><strong>${esc(k)}</strong> ${v.pinnedModel ? `· <span style="color:var(--text-muted);">${esc(v.pinnedModel)}</span>` : ''}</span>
                      <span class="badge ${v.configured ? 'badge-admitted' : 'badge-excluded'}">${v.configured ? 'ACTIVE' : 'UNSET'}</span>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              `
              : ''
          }

          ${renderVaultAndDevSettingsBlock({
            devAuthorized: state.devAuthorized,
            devPanelVisible: state.devPanelVisible,
            vaultStatus: state.vaultStatus,
            usage: state.usageSummary,
            lastKeyVerifyReport: state.lastKeyVerifyReport,
            adminSettings: state.adminSettings,
            currentCaseProvider,
          })}
        </div>
      </div>
    `;
  }

  if (state.activeModal === 'TENDER_EXHIBIT' && state.currentCase) {
    const doc = state.currentCase.dossier.find((d) => d.evidenceId === state.modalTargetEvidenceId);
    const activeWitness = state.currentCase.activeWitnessId
      ? state.currentCase.cast.find((w) => w.characterId === state.currentCase!.activeWitnessId) ||
        null
      : null;
    const docStatus = doc
      ? describeExhibitCourtStatus(doc, state.currentCase, state.shownExhibitInCall)
      : null;
    const defaultFoundation = buildClientTailoredExhibitFoundation(doc, state.currentCase);

    return `
      <div class="modal-backdrop">
        <form id="form-tender-exhibit" class="modal-sheet">
          <h2 style="font-size:1.4rem;margin-bottom:0.35rem;">Tender Exhibit ${esc(doc?.evidenceId)}</h2>
          <p style="font-size:0.88rem;color:var(--text-secondary);margin:0 0 0.55rem;">
            <strong>${esc(doc?.title)}</strong>${doc?.documentDate ? ` · <span>${esc(doc.documentDate)}</span>` : ''}<br/>
            Authentication Rule: ${
              doc?.authenticityRequirement === 'AGREED_DISCLOSURE'
                ? 'Agreed Disclosure — admissible upon stating relevance to an element in issue.'
                : 'Requires an authenticating witness with personal knowledge in the Witness Box (Assize Code § 3).'
            }
          </p>

          ${
            activeWitness
              ? `<div style="margin-bottom:0.65rem;padding:0.55rem 0.65rem;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);font-size:0.82rem;" data-testid="tender-witness-visibility-box">
                  <div style="font-family:var(--font-mono);font-size:0.71rem;color:var(--accent-brass-strong);margin-bottom:0.35rem;">
                    WITNESS LECTERN VISIBILITY (${esc(docStatus?.activeWitnessSeenNote || '')})
                  </div>
                  <label style="display:flex;align-items:flex-start;gap:0.45rem;margin-bottom:0.35rem;cursor:pointer;">
                    <input type="radio" name="tender-show-mode" value="BOTH" checked />
                    <span><strong>Tender to Record &amp; Put Before ${esc(activeWitness.fullName)}</strong> — admits to the Judge and places the exhibit in front of the witness for questioning.</span>
                  </label>
                  <label style="display:flex;align-items:flex-start;gap:0.45rem;cursor:pointer;">
                    <input type="radio" name="tender-show-mode" value="BENCH_ONLY" />
                    <span><strong>Tender to Bench Only</strong> — admits to the Judge’s Court Record only (${esc(activeWitness.fullName)} will not have seen it unless shown separately).</span>
                  </label>
                 </div>`
              : `<div style="margin-bottom:0.65rem;padding:0.5rem 0.65rem;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);font-size:0.81rem;color:var(--text-secondary);">
                  No witness is currently in the Witness Box — tendering places this exhibit before the Presiding Judge only (no witness has seen it).
                 </div>`
          }

          <label for="input-foundation" style="display:block;font-size:0.83rem;margin-bottom:0.25rem;">State Relevance &amp; Foundation to the Bench:</label>
          <textarea id="input-foundation" class="textarea-field" required>${esc(defaultFoundation)}</textarea>
          <div style="display:flex;gap:0.5rem;margin-top:0.75rem;">
            <button type="button" class="btn" data-close-modal="1">Cancel</button>
            <button type="submit" class="btn btn-verdigris" style="flex:1;">Submit Exhibit to Court Record</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.activeModal === 'RAISE_OBJECTION') {
    const targetEvId = state.modalObjectionTargetEvidenceId;
    const judgeMember = state.currentCase?.cast.find((m) => m.courtRole === 'PRESIDING_JUDGE');
    const honorific = getJudicialFormsOfAddress(judgeMember?.fullName).directHonorific;
    return `
      <div class="modal-backdrop">
        <form id="form-raise-objection" class="modal-sheet">
          <h2 style="font-size:1.4rem;margin-bottom:0.35rem;">
            ${targetEvId ? `Challenge Exhibit ${esc(targetEvId)}` : 'Raise Courtroom Objection'}
          </h2>
          ${
            targetEvId
              ? `<p style="font-size:0.85rem;color:var(--text-secondary);margin:0 0 0.55rem;">Objecting to Opposing Counsel’s tender of <strong>${esc(targetEvId)}</strong> under Assize Code § 2 &amp; § 3.</p>`
              : ''
          }
          <label for="sel-obj-ground" style="display:block;font-size:0.83rem;margin-bottom:0.25rem;">Assize Code Ground:</label>
          <select id="sel-obj-ground" class="select-field" style="margin-bottom:0.65rem;">
            <option value="LEADING_ON_DIRECT" ${!targetEvId ? 'selected' : ''}>Leading Witness on Direct Examination (§ 4)</option>
            <option value="SPECULATION">Speculation Outside Personal Knowledge (§ 4)</option>
            <option value="ASSUMES_FACTS_NOT_IN_EVIDENCE">Assumes Facts Not in Evidence (§ 2)</option>
            <option value="LACKS_FOUNDATION_OR_PROVENANCE" ${targetEvId ? 'selected' : ''}>Lacks Foundation or Provenance (§ 3)</option>
            <option value="MISSTATES_THE_RECORD">Misstates the Admitted Record (§ 4)</option>
            <option value="UNPROVEN_HEARSAY">Unproven Second-Hand Hearsay (§ 3)</option>
            <option value="HARASSMENT_OR_BADGERING">Badgering or Argumentative (§ 4)</option>
            <option value="IRRELEVANT_DISTRACTION">Irrelevant Distraction (§ 2)</option>
          </select>
          <label for="input-obj-arg" style="display:block;font-size:0.83rem;margin-bottom:0.25rem;">Submission to Presiding Bench:</label>
          <textarea id="input-obj-arg" class="textarea-field" required>${
            targetEvId
              ? `${esc(honorific)}, Exhibit ${esc(targetEvId)} lacks proper foundation through this witness contrary to Assize Code § 3.`
              : `${esc(honorific)}, my learned friend’s question is improper under Assize Code § 4 and should be struck.`
          }</textarea>
          <div style="display:flex;gap:0.5rem;margin-top:0.75rem;">
            <button type="button" class="btn" data-close-modal="1">Withdraw</button>
            <button type="submit" class="btn btn-crimson" style="flex:1;">Stand &amp; Object</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.activeModal === 'CONFIRM_PHASE_END' && state.currentCase) {
    return `
      <div class="modal-backdrop">
        <div class="modal-sheet" data-testid="modal-confirm-phase-end">
          <h2 style="font-size:1.4rem;margin-bottom:0.4rem;">${esc(state.pendingPhaseEndTitle || 'Confirm Courtroom Phase Transition?')}</h2>
          <p style="font-size:0.92rem;color:var(--text-secondary);margin:0 0 0.85rem;">
            ${esc(state.pendingPhaseEndBody || 'Once confirmed, the floor will pass to the next procedural phase.')}
          </p>
          <div style="display:flex;gap:0.5rem;">
            <button type="button" class="btn" data-close-modal="1">Stay in Current Phase</button>
            <button type="button" id="btn-confirm-phase-end-yes" class="btn btn-brass" style="flex:1;">Confirm &amp; Proceed →</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.activeModal === 'CONFIRM_CONSULTATION' && state.currentCase) {
    return `
      <div class="modal-backdrop">
        <div class="modal-sheet">
          <h2 style="font-size:1.4rem;margin-bottom:0.4rem;">Spend 1 Investigative Consultation?</h2>
          <p style="font-size:0.92rem;color:var(--text-secondary);">
            You have <strong>${state.currentCase.hints.remainingConsultations} of 3</strong> consultations remaining for this case. Confirming will deduct 1 consultation (and allow up to 2 free follow-up clarifications on this same topic). If a service error occurs, nothing is deducted.
          </p>
          <div style="display:flex;gap:0.5rem;margin-top:0.85rem;">
            <button type="button" class="btn" data-close-modal="1">Cancel (Keep ${state.currentCase.hints.remainingConsultations})</button>
            <button type="button" id="btn-confirm-spend-consult" class="btn btn-brass" style="flex:1;">Confirm &amp; Consult Clerk</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.activeModal === 'FIX_STT_TYPO') {
    return `
      <div class="modal-backdrop">
        <form id="form-fix-stt" class="modal-sheet">
          <h2 style="font-size:1.35rem;margin-bottom:0.35rem;">Correct Speech-Recognition Mishearing</h2>
          <p style="font-size:0.85rem;color:var(--text-secondary);">
            Fix misheard names, numbers, or exhibit IDs (e.g. "dock one zero two" → "DOC-102"). Substantive rewrites exceeding word-similarity bounds are rejected.
          </p>
          <textarea id="input-stt-fix" class="textarea-field" rows="5" required>${esc(state.modalSttDraft)}</textarea>
          <div style="display:flex;gap:0.5rem;margin-top:0.75rem;">
            <button type="button" class="btn" data-close-modal="1">Cancel</button>
            <button type="submit" class="btn btn-brass" style="flex:1;">Save Verbatim Correction</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.activeModal === 'PIN_NOTE' && state.currentCase) {
    const doc = state.currentCase.dossier.find((d) => d.evidenceId === state.modalTargetEvidenceId);
    return `
      <div class="modal-backdrop">
        <form id="form-pin-note" class="modal-sheet">
          <h2 style="font-size:1.4rem;margin-bottom:0.35rem;">Pin Counsel Note · ${esc(doc?.evidenceId)}</h2>
          <p style="font-size:0.86rem;color:var(--text-secondary);margin:0 0 0.65rem;">
            <strong>${esc(doc?.title)}</strong> — Saved privately to your Chambers Notebook.
          </p>
          <label for="sel-note-tag" style="display:block;font-size:0.82rem;margin-bottom:0.25rem;">Argument Tag:</label>
          <select id="sel-note-tag" class="select-field" style="margin-bottom:0.65rem;">
            <option value="Timeline &amp; Chronology">Timeline &amp; Chronology</option>
            <option value="Witness Credibility / Contradiction">Witness Credibility / Contradiction</option>
            <option value="Forensic &amp; Methodological Limit">Forensic &amp; Methodological Limit</option>
            <option value="Admissibility &amp; Provenance">Admissibility &amp; Provenance</option>
            <option value="Exculpatory Anchor">Exculpatory Anchor</option>
            <option value="Inculpatory Proof">Inculpatory Proof</option>
          </select>
          <label for="input-pin-note-text" style="display:block;font-size:0.82rem;margin-bottom:0.25rem;">Private Observation or Contradiction:</label>
          <textarea id="input-pin-note-text" class="textarea-field" rows="4" placeholder="Note exact timestamps, quotes, or questions to press on the stand…" required></textarea>
          <div style="display:flex;gap:0.5rem;margin-top:0.75rem;">
            <button type="button" class="btn" data-close-modal="1">Cancel</button>
            <button type="submit" class="btn btn-brass" style="flex:1;">Pin to Private Notebook</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.activeModal === 'COPY_FALLBACK') {
    return `
      <div class="modal-backdrop">
        <div class="modal-sheet">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.45rem;">
            <h2 style="font-size:1.3rem;">Copy ${esc(state.copyFallbackTitle || 'Text')}</h2>
            <button type="button" class="btn btn-compact" data-close-modal="1">Close</button>
          </div>
          <p style="font-size:0.83rem;color:var(--text-secondary);margin:0 0 0.5rem;">
            Automatic clipboard access was restricted by this browser view. Tap <strong>Select All</strong> below, then tap Copy on your device menu.
          </p>
          <textarea
            id="textarea-copy-fallback"
            class="textarea-field"
            rows="10"
            readonly
            style="font-family:var(--font-mono);font-size:0.78rem;"
          >${esc(state.copyFallbackText || '')}</textarea>
          <div style="display:flex;gap:0.5rem;margin-top:0.65rem;">
            <button type="button" id="btn-select-fallback-copy" class="btn btn-brass" style="flex:1;">Select All Text</button>
            <button type="button" class="btn" data-close-modal="1">Done</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.activeModal === 'POINT_OF_ORDER' && state.currentCase) {
    return `
      <div class="modal-backdrop">
        <form id="form-point-of-order" class="modal-sheet">
          <h2 style="font-size:1.4rem;margin-bottom:0.35rem;">Raise a Point of Order</h2>
          <p style="font-size:0.86rem;color:var(--text-secondary);margin:0 0 0.65rem;">
            Address the Presiding Judge directly on procedure, improper references during an opening or closing speech, or record accuracy. The Judge will give a short reasoned ruling.
          </p>
          <textarea
            id="input-point-of-order"
            class="textarea-field"
            rows="4"
            placeholder="State your Point of Order concisely…"
            required
          ></textarea>
          <div style="display:flex;gap:0.5rem;margin-top:0.75rem;">
            <button type="button" class="btn" data-close-modal="1">Cancel</button>
            <button type="submit" class="btn btn-brass" style="flex:1;">Submit Point of Order</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.activeModal === 'LEADS_DRAWER' && state.currentCase) {
    const c = state.currentCase;
    const leads = c.investigativeLeads || [];
    const openLeads = leads.filter((l) => l.status === 'OPEN');
    const allow = c.requestAllowanceTotal ?? 8;
    const used = c.requestsUsed ?? 0;
    const left = Math.max(0, allow - used);
    return `
      <div class="modal-backdrop">
        <div class="modal-sheet" data-testid="leads-drawer-modal" style="max-height:86vh;overflow-y:auto;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.45rem;">
            <h2 style="font-size:1.3rem;margin:0;">${renderSvgIcon('leads', 16)} Leads &amp; Clerk Enquiries</h2>
            <span class="badge badge-brass">${left} of ${allow} left</span>
          </div>
          <p style="font-size:0.83rem;color:var(--text-secondary);margin:0 0 0.65rem;">
            Leads spotted automatically in documents, interviews, and courtroom testimony. Your requests remain private until used in open court.
          </p>
          ${
            state.clerkEnquiryInFlight
              ? `<div style="margin-bottom:0.6rem;padding:0.45rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);font-size:0.82rem;color:var(--accent-brass-strong);">
                  The clerk is making enquiries in the background…
                 </div>`
              : ''
          }
          ${
            openLeads.length === 0
              ? `<p style="font-size:0.84rem;color:var(--text-muted);">No open leads listed yet. You can still submit a “Something else” enquiry in the Dossier.</p>`
              : `<div style="display:flex;flex-direction:column;gap:0.45rem;margin-bottom:0.75rem;">
                  ${openLeads
                    .map(
                      (l) => `
                    <div style="padding:0.5rem 0.6rem;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);font-size:0.83rem;">
                      <div style="font-weight:700;">${esc(l.label)} <span class="badge" style="margin-left:0.25rem;font-size:0.68rem;">${esc(l.sourceId)}</span></div>
                      <div style="color:var(--text-secondary);font-size:0.78rem;margin-top:0.15rem;">“${esc(l.exactQuote)}”</div>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
            <button type="button" class="btn" data-close-modal="1">Close</button>
            <button type="button" class="btn btn-brass" style="flex:1;" id="btn-leads-drawer-goto-clerk">
              Open Clerk Request Form →
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return '';
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const sameViewAndTab =
    lastRenderedView === state.view &&
    (state.view !== 'CASE_WORKSPACE' || lastRenderedTab === state.activeTab);
  const prevWindowScrollY = sameViewAndTab ? window.scrollY : 0;
  const prevWorkspaceScroll = sameViewAndTab
    ? document.querySelector('.workspace-pane')?.scrollTop ?? 0
    : 0;
  const prevDevScroll = document.getElementById('dev-debug-scroll-body')?.scrollTop ?? 0;
  const prevScratchpadScroll = document.getElementById('interview-scratchpad-scroll')?.scrollTop ?? 0;
  const prevPeekScroll = document.getElementById('inline-exhibit-peek-scroll')?.scrollTop ?? 0;

  // Preserve active search / scratchpad input or textarea DOM element if focused so mobile IME / keystrokes never detach during live voice updates!
  const PRESERVABLE_FIELD_IDS = new Set([
    'input-dossier-search',
    'input-transcript-search',
    'input-live-exhibit-filter',
    'input-scratchpad-question',
    'input-scratchpad-edit-q',
    'input-scratchpad-pin-filter',
    'input-scratchpad-live-note',
    'textarea-witness-freeform',
    'input-text-question',
    'input-recover-docket-ref',
    'input-counsel-handle',
    'input-counsel-passphrase',
  ]);
  const activeEl = document.activeElement;
  const preserveFieldId =
    (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) &&
    PRESERVABLE_FIELD_IDS.has(activeEl.id)
      ? activeEl.id
      : null;
  const preservedField: HTMLInputElement | HTMLTextAreaElement | null =
    preserveFieldId &&
    (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement)
      ? activeEl
      : null;

  // Preserve mounted <audio data-preserve-audio="..."> elements across 2.5s poll ticks & toast re-renders
  // so native HTML5 audio playback is NEVER reset or interrupted!
  const preservedAudioMap = new Map<string, HTMLAudioElement>();
  root.querySelectorAll<HTMLAudioElement>('audio[data-preserve-audio]').forEach((audioEl) => {
    const key = `${audioEl.dataset.preserveAudio || ''}::${audioEl.dataset.audioSrc || ''}`;
    if (audioEl.dataset.preserveAudio && audioEl.dataset.audioSrc) {
      preservedAudioMap.set(key, audioEl);
    }
  });

  const viewHtml =
    state.view === 'COMPILING'
      ? renderCompilingView()
      : state.view === 'CASE_WORKSPACE'
        ? renderWorkspaceView()
        : renderArrivalView();

  const toastHtml = state.toastMessage
    ? `<div role="status" style="position:fixed;top:0.8rem;left:50%;transform:translateX(-50%);z-index:200;max-width:92vw;padding:0.65rem 1rem;border-radius:var(--radius-sm);background:${
        state.toastTone === 'WARN'
          ? 'hsl(356,58%,34%)'
          : state.toastTone === 'SUCCESS'
            ? 'hsl(158,42%,28%)'
            : 'hsl(26,22%,18%)'
      };border:1px solid var(--accent-brass);box-shadow:var(--shadow-soft);font-size:0.88rem;">${esc(
        state.toastMessage
      )}</div>`
    : '';

  const loadingHtml = state.loadingMessage
    ? `<div style="position:fixed;inset:0;z-index:180;background:rgba(12,9,7,0.72);display:flex;align-items:center;justify-content:center;padding:1rem;">
        <div class="chamber-card" style="text-align:center;max-width:340px;border-color:var(--accent-brass);">
          <div class="jurisdiction-kicker">High Court of Assize</div>
          <div style="font-size:1.05rem;font-weight:600;">${esc(state.loadingMessage)}</div>
        </div>
       </div>`
    : '';

  root.innerHTML = `${toastHtml}${loadingHtml}${viewHtml}${renderModal()}`;
  lastRenderedView = state.view;
  lastRenderedTab = state.activeTab;

  if (sameViewAndTab) {
    const nextWorkspaceEl = document.querySelector('.workspace-pane');
    if (nextWorkspaceEl && prevWorkspaceScroll > 0) {
      nextWorkspaceEl.scrollTop = prevWorkspaceScroll;
    }
    if (prevWindowScrollY > 0 && window.scrollY !== prevWindowScrollY) {
      window.scrollTo(0, prevWindowScrollY);
    }
  }

  const nextDevScrollEl = document.getElementById('dev-debug-scroll-body');
  if (nextDevScrollEl && prevDevScroll > 0) {
    nextDevScrollEl.scrollTop = prevDevScroll;
  }

  const nextScratchpadScrollEl = document.getElementById('interview-scratchpad-scroll');
  if (nextScratchpadScrollEl && prevScratchpadScroll > 0) {
    nextScratchpadScrollEl.scrollTop = prevScratchpadScroll;
  }

  const nextPeekScrollEl = document.getElementById('inline-exhibit-peek-scroll');
  if (nextPeekScrollEl && prevPeekScroll > 0) {
    nextPeekScrollEl.scrollTop = prevPeekScroll;
  }

  if (preservedField && preserveFieldId) {
    const replacementSlot = document.getElementById(preserveFieldId);
    const sameFreeformTarget =
      preserveFieldId !== 'textarea-witness-freeform' ||
      preservedField.dataset.freeformChar === replacementSlot?.dataset.freeformChar;
    if (replacementSlot && replacementSlot !== preservedField && sameFreeformTarget) {
      replacementSlot.replaceWith(preservedField);
      preservedField.focus({ preventScroll: true });
    }
  }

  if (preservedAudioMap.size > 0) {
    root.querySelectorAll<HTMLAudioElement>('audio[data-preserve-audio]').forEach((slot) => {
      const key = `${slot.dataset.preserveAudio || ''}::${slot.dataset.audioSrc || ''}`;
      const prev = preservedAudioMap.get(key);
      if (prev && prev !== slot) {
        slot.replaceWith(prev);
      }
    });
  }

  bindDomEvents();
}

/* ==========================================================================
   DOM EVENT WIRING
   ========================================================================== */
function bindDomEvents(): void {
  // Tactile Web Audio recorded-clip playback buttons (Chief Clerk greeting, audio exhibits, spoken judgment)
  document.querySelectorAll<HTMLElement>('[data-play-recorded-clip]').forEach((btn) => {
    btn.onclick = async () => {
      const clipUrl = btn.dataset.playRecordedClip;
      if (!clipUrl) return;

      // Pause any native <audio> element so Web Audio and native <audio> never overlap
      document.querySelectorAll<HTMLAudioElement>('audio').forEach((el) => {
        if (!el.paused) el.pause();
      });

      if (audioCtrl.isClipPlaying && audioCtrl.activeClipUrl === clipUrl) {
        audioCtrl.stopRecordedClip(() => render());
        return;
      }

      const ok = await audioCtrl.playRecordedClipUrl(clipUrl, {
        bypassQuietMode: true,
        onStateChange: () => render(),
      });
      if (!ok) {
        showToast('Could not play audio clip — check device media volume.', 'WARN');
      }
    };
  });

  // If user presses play directly on a native <audio> scrubber, stop any Web Audio clip so they never double-play
  document.querySelectorAll<HTMLAudioElement>('audio[data-preserve-audio]').forEach((el) => {
    el.onplay = () => {
      if (audioCtrl.isClipPlaying) {
        audioCtrl.stopRecordedClip(() => render());
      }
    };
  });

  // Role chips on Arrival
  document.querySelectorAll<HTMLElement>('[data-role-pick]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedNewGameRole = btn.dataset.rolePick as AppState['selectedNewGameRole'];
      render();
    };
  });

  // Selectable Voice & Reasoning Engine (`FISH_CLAUDE` vs `OPENAI_LIVE`)
  document.querySelectorAll<HTMLElement>('[data-engine-pick]').forEach((btn) => {
    btn.onclick = async () => {
      const nextEngine = btn.dataset.enginePick as VoiceReasoningEngine;
      if (!nextEngine || state.selectedEngine === nextEngine) return;
      if (audioCtrl.liveCallOpen) {
        await audioCtrl.stopLiveCharacterCall();
      }
      state.selectedEngine = nextEngine;
      setSavedEngineMode(nextEngine);
      showToast(
        nextEngine === 'FISH_CLAUDE'
          ? 'Engine switched to Fish Live 3 + Claude (full-duplex).'
          : 'Engine switched to OpenAI GPT-Live-1.1 (low eagerness).',
        'INFO'
      );
      render();
    };
  });

  // New Game (Fresh Umpire Compilation!)
  const btnNewGame = document.getElementById('btn-new-game');
  if (btnNewGame) {
    btnNewGame.onclick = async () => {
      audioCtrl.ensureAudioUnlocked();
      audioCtrl.startSubtleAmbience();
      state.loadingMessage = 'Dispatching The Umpire…';
      render();
      try {
        const diffVal =
          ((document.getElementById('sel-new-game-difficulty') as HTMLSelectElement | null)
            ?.value as CasePublic['difficulty']) || 'BARRISTER';
        const crimeVal =
          ((document.getElementById('sel-new-game-crime') as HTMLSelectElement | null)
            ?.value as CasePublic['crimeCategory']) || 'SURPRISE_ME';
        const job = await apiClient.startNewGame({
          requestedRole:
            state.selectedNewGameRole === 'AUTO' ? undefined : state.selectedNewGameRole,
          difficulty: diffVal,
          crimeCategory: crimeVal,
        });
        state.activeJob = job;
        state.view = 'COMPILING';
        pendingAutoGreetingJobId = job.jobId;
        maybeAutoPlayChiefClerkGreeting(job);
        startJobPolling(job.jobId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to start compilation', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const btnViewDesk = document.getElementById('btn-view-compile-desk');
  if (btnViewDesk && state.activeJob) {
    btnViewDesk.onclick = () => {
      audioCtrl.ensureAudioUnlocked();
      state.view = 'COMPILING';
      startJobPolling(state.activeJob!.jobId);
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('#btn-start-ready-job, #btn-open-compiled-case').forEach((b) => {
    b.onclick = () => {
      const cid = b.dataset.caseId;
      if (cid) void openCaseById(cid);
    };
  });

  // Persistent Case Library navigation tabs (Resume Case | New Case | Completed)
  document.querySelectorAll<HTMLElement>('[data-library-tab]').forEach((b) => {
    b.onclick = () => {
      const nextTab = b.dataset.libraryTab as CaseLibraryTab | undefined;
      if (!nextTab) return;
      state.libraryTab = nextTab;
      state.libraryTabManuallySelected = true;
      render();
    };
  });

  // 1-tap copy Docket Reference ID (`ALB-XXXX-XXXX`)
  document.querySelectorAll<HTMLElement>('[data-copy-ref]').forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      const ref = b.dataset.copyRef;
      if (!ref) return;
      try {
        await navigator.clipboard?.writeText(ref);
      } catch {
        // fallback: still show reference clearly in toast
      }
      showToast(
        `Copied Docket Reference ${ref} — tap 🔑 Docket ID on any device to link this brief.`,
        'SUCCESS'
      );
    };
  });

  // Toggle Docket Reference recovery drawer
  const btnToggleRecover = document.getElementById('btn-toggle-recover-ref');
  if (btnToggleRecover) {
    btnToggleRecover.onclick = () => {
      state.recoverDrawerOpen = !state.recoverDrawerOpen;
      render();
    };
  }

  const inputRecoverRef = document.getElementById('input-recover-docket-ref') as HTMLInputElement | null;
  if (inputRecoverRef) {
    inputRecoverRef.oninput = () => {
      state.recoverCodeDraft = inputRecoverRef.value;
    };
  }

  const formRecoverRef = document.getElementById('form-recover-docket-ref') as HTMLFormElement | null;
  if (formRecoverRef) {
    formRecoverRef.onsubmit = async (e) => {
      e.preventDefault();
      const rawCode =
        (document.getElementById('input-recover-docket-ref') as HTMLInputElement | null)?.value.trim() ||
        state.recoverCodeDraft.trim();
      if (!rawCode) return;
      state.loadingMessage = 'Locating & linking Chambers Brief…';
      render();
      try {
        const out = await apiClient.recoverCaseByReference(rawCode);
        state.history = out.history;
        state.recoverDrawerOpen = false;
        state.recoverCodeDraft = '';
        state.libraryTabManuallySelected = false;
        syncDefaultLibraryTab();
        showToast(
          `Linked ${out.caseData.caseTitle} (${out.caseReferenceCode}) to your Case Library.`,
          'SUCCESS'
        );
        await openCaseById(out.caseData.caseId);
      } catch (err) {
        state.loadingMessage = null;
        showToast(
          err instanceof Error ? err.message : 'Could not find a brief with that Docket Reference ID',
          'WARN'
        );
      }
    };
  }

  // Open Cross-Device Counsel Account modal
  const btnAccountModal = document.getElementById('btn-open-account-modal');
  if (btnAccountModal) {
    btnAccountModal.onclick = () => {
      state.activeModal = 'COUNSEL_ACCOUNT';
      render();
    };
  }

  const formCounselAccount = document.getElementById('form-counsel-account-signin') as HTMLFormElement | null;
  if (formCounselAccount) {
    formCounselAccount.onsubmit = async (e) => {
      e.preventDefault();
      const handle =
        (document.getElementById('input-counsel-handle') as HTMLInputElement | null)?.value.trim() || '';
      const passphrase =
        (document.getElementById('input-counsel-passphrase') as HTMLInputElement | null)?.value || '';
      if (!handle || !passphrase) return;

      state.loadingMessage = 'Syncing Cross-Device Counsel Account…';
      render();
      try {
        const out = await apiClient.signInCounselAccount({
          handle,
          passphrase,
          adoptCurrentBrowserCases: true,
        });
        if (out.sessionToken) {
          setSavedSessionToken(out.sessionToken);
        }
        state.account = out.account;
        state.history = out.history;
        state.activeJob = out.activeJob;
        state.libraryTabManuallySelected = false;
        syncDefaultLibraryTab();
        state.activeModal = null;
        showToast(
          out.createdNew
            ? `Created Counsel Account ${out.account.displayLabel} — synced across devices.`
            : `Signed into ${out.account.displayLabel} (${out.history.length} saved brief${out.history.length === 1 ? '' : 's'}).`,
          'SUCCESS'
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Counsel sign-in failed', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const btnSignOutAccount = document.getElementById('btn-signout-counsel-account');
  if (btnSignOutAccount) {
    btnSignOutAccount.onclick = async () => {
      state.loadingMessage = 'Switching Chambers session…';
      render();
      try {
        const out = await apiClient.signOutCounselAccount();
        if (out.sessionToken) {
          setSavedSessionToken(out.sessionToken);
        }
        state.account = out.account;
        state.history = out.history;
        state.activeJob = out.activeJob;
        state.libraryTabManuallySelected = false;
        syncDefaultLibraryTab();
        state.activeModal = null;
        showToast(`Switched to ${out.account.displayLabel}.`, 'INFO');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not switch account', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  document.querySelectorAll<HTMLElement>('[data-open-case]').forEach((b) => {
    b.onclick = () => {
      const cid = b.dataset.openCase;
      if (cid) void openCaseById(cid);
    };
  });

  document.querySelectorAll<HTMLElement>('[data-replay-case]').forEach((b) => {
    b.onclick = async () => {
      const cid = b.dataset.replayCase;
      const role = b.dataset.replayRole as AdvocateRole | undefined;
      if (!cid) return;
      state.loadingMessage = 'Cloning Frozen Rehearsal Snapshot…';
      render();
      try {
        const replay = await apiClient.createReplay(cid, role);
        const sess = await apiClient.getSession();
        state.account = sess.account || state.account;
        state.history = sess.history;
        syncDefaultLibraryTab();
        await openCaseById(replay.caseId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Replay failed', 'WARN');
        state.loadingMessage = null;
        render();
      }
    };
  });

  const btnBackArrival = document.getElementById('btn-back-arrival');
  if (btnBackArrival) {
    btnBackArrival.onclick = () => {
      audioCtrl.stopRecordedClip();
      state.view = 'ARRIVAL';
      render();
    };
  }

  const btnExitChambers = document.getElementById('btn-exit-chambers');
  if (btnExitChambers) {
    btnExitChambers.onclick = async () => {
      audioCtrl.stopRecordedClip();
      await audioCtrl.stopLiveCharacterCall();
      window.location.hash = '';
      const sess = await apiClient.getSession();
      state.account = sess.account || state.account;
      state.history = sess.history;
      state.activeJob = sess.activeJob;
      syncDefaultLibraryTab();
      state.view = 'ARRIVAL';
      render();
    };
  }

  const btnCancelJob = document.getElementById('btn-cancel-job');
  if (btnCancelJob && state.activeJob) {
    btnCancelJob.onclick = async () => {
      audioCtrl.stopRecordedClip();
      state.activeJob = await apiClient.cancelJob(state.activeJob!.jobId);
      state.view = 'ARRIVAL';
      render();
    };
  }

  const btnRetryJob = document.getElementById('btn-retry-job');
  if (btnRetryJob && state.activeJob) {
    btnRetryJob.onclick = async () => {
      audioCtrl.ensureAudioUnlocked();
      state.activeJob = await apiClient.retryJob(state.activeJob!.jobId);
      pendingAutoGreetingJobId = state.activeJob.jobId;
      maybeAutoPlayChiefClerkGreeting(state.activeJob);
      startJobPolling(state.activeJob.jobId);
      render();
    };
  }

  const btnNotify = document.getElementById('btn-toggle-notify');
  if (btnNotify) {
    btnNotify.onclick = async () => {
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
      state.notifyWhenReady = !state.notifyWhenReady;
      render();
    };
  }

  // Top modals
  const btnRules = document.getElementById('btn-open-rules');
  if (btnRules) btnRules.onclick = () => { state.activeModal = 'RULES'; render(); };

  const openSettingsModal = () => {
    state.activeModal = 'SETTINGS';
    render();
    if (state.devAuthorized) {
      void refreshAdminSettings().then(() => render());
    }
  };
  const btnSettings = document.getElementById('btn-open-settings');
  if (btnSettings) btnSettings.onclick = openSettingsModal;
  const btnVaultBanner = document.getElementById('btn-setup-vault-banner');
  if (btnVaultBanner) btnVaultBanner.onclick = openSettingsModal;

  document.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((b) => {
    b.onclick = () => {
      state.activeModal = null;
      render();
    };
  });

  // Passcode form
  const formPasscode = document.getElementById('form-passcode') as HTMLFormElement | null;
  if (formPasscode) {
    formPasscode.onsubmit = async (e) => {
      e.preventDefault();
      const val = (document.getElementById('input-passcode') as HTMLInputElement).value.trim();
      setSavedPasscode(val);
      state.activeModal = null;
      await bootstrap();
    };
  }

  // Audio Settings & Server Vault
  const chkQuiet = document.getElementById('chk-quiet-mode') as HTMLInputElement | null;
  if (chkQuiet) {
    chkQuiet.onchange = () => {
      audioCtrl.updateMix({ quietMode: chkQuiet.checked });
      render();
    };
  }
  const rngVoice = document.getElementById('rng-voice-vol') as HTMLInputElement | null;
  if (rngVoice) {
    rngVoice.oninput = () => {
      audioCtrl.updateMix({ voiceVolume: Number(rngVoice.value) / 100 });
    };
  }
  const rngAmb = document.getElementById('rng-amb-vol') as HTMLInputElement | null;
  if (rngAmb) {
    rngAmb.oninput = () => {
      audioCtrl.updateMix({ ambienceVolume: Number(rngAmb.value) / 100 });
    };
  }
  const chkSfxMuted = document.getElementById('chk-sfx-muted') as HTMLInputElement | null;
  if (chkSfxMuted) {
    chkSfxMuted.onchange = () => {
      audioCtrl.updateMix({ sfxMuted: chkSfxMuted.checked });
      render();
    };
  }
  const rngSfxVol = document.getElementById('rng-sfx-vol') as HTMLInputElement | null;
  if (rngSfxVol) {
    rngSfxVol.oninput = () => {
      audioCtrl.updateMix({ sfxVolume: Number(rngSfxVol.value) / 100 });
    };
  }
  const formRotateKeys = document.getElementById('form-vault-rotate-keys') as HTMLFormElement | null;
  if (formRotateKeys) {
    formRotateKeys.onsubmit = async (e) => {
      e.preventDefault();
      const fishVal = (document.getElementById('input-key-fish') as HTMLInputElement | null)?.value.trim() || '';
      const openAiVal = (document.getElementById('input-key-openai') as HTMLInputElement | null)?.value.trim() || '';
      const anthropicVal = (document.getElementById('input-key-anthropic') as HTMLInputElement | null)?.value.trim() || '';
      const envTxt = (document.getElementById('textarea-vault-env') as HTMLTextAreaElement | null)?.value.trim() || '';
      const resetSpend = Boolean(
        (document.getElementById('chk-reset-spend-on-save') as HTMLInputElement | null)?.checked
      );

      if (!fishVal && !openAiVal && !anthropicVal && !envTxt) {
        showToast('Enter at least one new API key or .env block to save.', 'WARN');
        return;
      }

      state.loadingMessage = 'Encrypting keys & verifying live provider endpoints…';
      render();
      try {
        const out = await apiClient.configureVault({
          envText: envTxt || undefined,
          resetSpendBaseline: resetSpend,
          verifyKeys: true,
          keys: {
            ...(fishVal ? { FISH_API_KEY: fishVal } : {}),
            ...(openAiVal ? { OPENAI_API_KEY: openAiVal } : {}),
            ...(anthropicVal ? { ANTHROPIC_API_KEY: anthropicVal } : {}),
          },
        });
        state.providers = out.providers;
        state.vaultStatus = out.vaultStatus || state.vaultStatus;
        state.usageSummary = out.usage || state.usageSummary;
        state.lastKeyVerifyReport = out.verificationResults || null;
        if (state.devAuthorized && state.currentCase) {
          await refreshDeveloperInspection(true);
        }
        showToast(
          `Updated ${out.updatedProviders.join(', ') || 'vault keys'}${resetSpend ? ' & reset spend baseline to $0.00' : ''}.`,
          'SUCCESS'
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to update keys', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const handleResetSpendOnly = async () => {
    try {
      const out = await apiClient.resetUsageBaseline();
      state.usageSummary = out.usage;
      state.vaultStatus = out.vaultStatus;
      if (state.devAuthorized && state.currentCase) {
        await refreshDeveloperInspection(true);
      }
      showToast('Tracked spend baseline reset to $0.0000.', 'SUCCESS');
      render();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reset spend baseline', 'WARN');
    }
  };
  const btnResetSpendModal = document.getElementById('btn-reset-spend-only');
  if (btnResetSpendModal) btnResetSpendModal.onclick = () => void handleResetSpendOnly();
  const btnResetSpendDev = document.getElementById('btn-dev-reset-spend');
  if (btnResetSpendDev) btnResetSpendDev.onclick = () => void handleResetSpendOnly();

  // Admin-Only Thinking Provider (CLAUDE vs GPT) & Daily Spend Limit Controls
  document.querySelectorAll<HTMLElement>('[data-admin-provider-pick]').forEach((btn) => {
    btn.onclick = async () => {
      const nextProv = btn.dataset.adminProviderPick as ThinkingProvider | undefined;
      if (!nextProv || state.adminSettings?.defaultThinkingProvider === nextProv) return;
      try {
        const res = await apiClient.saveAdminSettings({ defaultThinkingProvider: nextProv });
        state.adminSettings = res.adminSettings;
        showToast(
          `Admin Thinking Provider set to ${nextProv} for new briefs. Existing cases remain locked to their starting provider.`,
          'SUCCESS'
        );
        render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to update thinking provider', 'WARN');
      }
    };
  });

  const formAdminDailyLimit = document.getElementById(
    'form-admin-daily-limit'
  ) as HTMLFormElement | null;
  if (formAdminDailyLimit) {
    formAdminDailyLimit.onsubmit = async (e) => {
      e.preventDefault();
      const raw = (
        document.getElementById('input-admin-daily-limit') as HTMLInputElement | null
      )?.value;
      const limitVal = Number(raw);
      if (!Number.isFinite(limitVal) || limitVal < 0.1 || limitVal > 500) {
        showToast('Enter a daily spend limit between $0.10 and $500.00.', 'WARN');
        return;
      }
      try {
        const res = await apiClient.saveAdminSettings({ dailySpendLimitUsd: limitVal });
        state.adminSettings = res.adminSettings;
        showToast(
          `Daily spend limit updated to $${res.adminSettings.dailySpendLimitUsd.toFixed(2)}/day UTC.`,
          'SUCCESS'
        );
        render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to save daily spend limit', 'WARN');
      }
    };
  }

  // Developer Debug Mode Unlock / Lock / Panel Controls
  const formUnlockDev = document.getElementById('form-unlock-dev-mode') as HTMLFormElement | null;
  if (formUnlockDev) {
    formUnlockDev.onsubmit = async (e) => {
      e.preventDefault();
      const code =
        (document.getElementById('input-dev-access-code') as HTMLInputElement | null)?.value.trim() ||
        '';
      if (!code) return;
      try {
        const out = await apiClient.unlockDeveloperMode(code);
        setSavedDevToken(out.devSessionToken);
        state.devAuthorized = true;
        state.devPanelVisible = true;
        state.devPanelExpanded = true;
        await refreshAdminSettings();
        if (state.currentCase) {
          await refreshDeveloperInspection(false);
        }
        showToast('Developer & Admin Bench unlocked — thinking provider, spend cap & live audit active.', 'SUCCESS');
        render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Invalid Developer Access Code', 'WARN');
      }
    };
  }

  const btnLockDev = document.getElementById('btn-lock-dev-mode');
  if (btnLockDev) {
    btnLockDev.onclick = async () => {
      await apiClient.lockDeveloperMode().catch(() => undefined);
      setSavedDevToken('');
      state.devAuthorized = false;
      state.devInspection = null;
      state.adminSettings = null;
      state.devPanelExpanded = false;
      showToast('Exited Developer Debug Mode — returned to sealed player view.', 'INFO');
      render();
    };
  }

  const btnToggleDevVis = document.getElementById('btn-toggle-dev-panel-vis');
  if (btnToggleDevVis) {
    btnToggleDevVis.onclick = () => {
      state.devPanelVisible = !state.devPanelVisible;
      render();
    };
  }

  const btnDevExpand = document.getElementById('btn-dev-toggle-expand');
  if (btnDevExpand) {
    btnDevExpand.onclick = () => {
      state.devPanelExpanded = !state.devPanelExpanded;
      if (state.devPanelExpanded && !state.devInspection && state.currentCase) {
        void refreshDeveloperInspection(false);
      } else {
        render();
      }
    };
  }

  const btnDevRefresh = document.getElementById('btn-dev-refresh');
  if (btnDevRefresh) {
    btnDevRefresh.onclick = () => void refreshDeveloperInspection(false);
  }

  document.querySelectorAll<HTMLElement>('[data-dev-tab]').forEach((b) => {
    b.onclick = () => {
      state.devActiveSubTab = b.dataset.devTab as AppState['devActiveSubTab'];
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-dev-witness]').forEach((b) => {
    b.onclick = () => {
      state.devSelectedWitnessId = b.dataset.devWitness || null;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-dev-audit-filter]').forEach((b) => {
    b.onclick = () => {
      state.devAuditFilter = b.dataset.devAuditFilter as AppState['devAuditFilter'];
      render();
    };
  });

  const btnCopyDevPrompt = document.getElementById('btn-copy-dev-prompt');
  if (btnCopyDevPrompt) {
    btnCopyDevPrompt.onclick = async () => {
      const txt = btnCopyDevPrompt.dataset.copyPrompt || '';
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        showToast('Copied exact live witness system prompt to clipboard.', 'SUCCESS');
      } catch {
        showToast('Clipboard permission unavailable in this browser context.', 'WARN');
      }
    };
  }

  // Workspace Navigation Tabs
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => {
    b.onclick = () => {
      state.activeTab = b.dataset.tab as WorkspaceTab;
      render();
    };
  });

  const btnCollapse = document.getElementById('btn-collapse-theater');
  if (btnCollapse) {
    btnCollapse.onclick = () => {
      state.theaterCollapsed = !state.theaterCollapsed;
      render();
    };
  }

  // Case workspace bindings
  const c = state.currentCase;
  if (!c) return;

  const btnBeginPrep = document.getElementById('btn-begin-prep');
  if (btnBeginPrep) {
    btnBeginPrep.onclick = async () => {
      const r = await apiClient.advanceStage(c.caseId, 'PREPARATION');
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      render();
    };
  }

  const searchInput = document.getElementById('input-dossier-search') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.oninput = () => {
      state.searchQuery = searchInput.value;
      render();
      const el = document.getElementById('input-dossier-search') as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  // Section B (B29): Global Search jumps across Documents, Interviews, Courtroom Transcript & Notes
  document.querySelectorAll<HTMLElement>('[data-search-jump-kind]').forEach((btn) => {
    btn.onclick = () => {
      const kind = btn.dataset.searchJumpKind;
      const targetId = btn.dataset.searchJumpId || '';
      if (kind === 'DOCUMENT') {
        state.selectedEvidenceId = targetId;
        state.selectedPageNumber = 1;
        state.activeTab = 'DOSSIER';
        render();
        document.getElementById('active-document-viewer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else if (kind === 'INTERVIEW') {
        state.selectedCharacterId = targetId;
        state.transcriptSearch = state.searchQuery;
        state.activeTab = 'SPEAK';
        render();
      } else if (kind === 'COURT') {
        state.transcriptSearch = state.searchQuery;
        state.activeTab = 'SPEAK';
        render();
      } else if (kind === 'NOTE') {
        state.activeTab = 'NOTEBOOK';
        render();
      }
    };
  });

  // Section B (B11-B13, B21): 3-Step Clerk Enquiries form (async non-blocking)
  const selClerkLead = document.getElementById('sel-clerk-lead') as HTMLSelectElement | null;
  const inputClerkOther = document.getElementById('input-clerk-something-else') as HTMLInputElement | null;
  if (selClerkLead && inputClerkOther) {
    selClerkLead.onchange = () => {
      inputClerkOther.style.display = selClerkLead.value === '__SOMETHING_ELSE__' ? 'block' : 'none';
      state.clerkEnquiryPrecheckMsg = null;
    };
  }
  const executeClerkSubmission = (reqParams: {
    leadId?: string;
    somethingElseQuery?: string;
    playerReason: string;
  }) => {
    state.clerkEnquiryInFlight = true;
    state.clerkEnquiryPrecheckMsg = null;
    state.clerkEnquiryDidYouMean = null;
    state.clerkEnquiryPendingConfirm = null;
    render();
    // Run asynchronously in background so the player can keep reading/interviewing (Item 4-UI)
    void (async () => {
      try {
        const out = await apiClient.submitClerkRequest(c.caseId, reqParams);
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        showToast(
          out.requestRecord.outcomeMessage || 'Clerk enquiry completed.',
          out.requestRecord.status === 'FULFILLED' ? 'SUCCESS' : 'INFO'
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Clerk enquiry failed', 'WARN');
      } finally {
        state.clerkEnquiryInFlight = false;
        render();
      }
    })();
  };

  const btnSpeakClerkReason = document.getElementById('btn-speak-clerk-reason');
  if (btnSpeakClerkReason) {
    btnSpeakClerkReason.onclick = () => {
      const win = window as unknown as {
        SpeechRecognition?: new () => {
          lang: string;
          interimResults: boolean;
          onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onerror: (() => void) | null;
          start: () => void;
        };
        webkitSpeechRecognition?: new () => {
          lang: string;
          interimResults: boolean;
          onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onerror: (() => void) | null;
          start: () => void;
        };
      };
      const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (!SpeechRec) {
        showToast('Speech input is not supported in this browser — please type your reason.', 'INFO');
        return;
      }
      const rec = new SpeechRec();
      rec.lang = 'en-GB';
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
        const inputEl = document.getElementById('input-clerk-reason') as HTMLInputElement | null;
        if (spoken && inputEl) {
          inputEl.value = inputEl.value ? `${inputEl.value} ${spoken}` : spoken;
          showToast('Spoken reason captured.');
        }
      };
      rec.onerror = () => {
        showToast('Could not hear microphone — please try again or type your reason.', 'WARN');
      };
      rec.start();
      showToast('Listening for your enquiry reason…');
    };
  }

  const btnDidYouMeanYes = document.getElementById('btn-clerk-didyoumean-yes');
  if (btnDidYouMeanYes && state.clerkEnquiryDidYouMean) {
    const matched = state.clerkEnquiryDidYouMean;
    btnDidYouMeanYes.onclick = () => {
      const reasonVal =
        (document.getElementById('input-clerk-reason') as HTMLInputElement | null)?.value.trim() || '';
      executeClerkSubmission({
        leadId: matched.leadId,
        playerReason: reasonVal,
      });
    };
  }
  const btnDidYouMeanNo = document.getElementById('btn-clerk-didyoumean-no');
  if (btnDidYouMeanNo) {
    btnDidYouMeanNo.onclick = () => {
      const otherVal =
        (document.getElementById('input-clerk-something-else') as HTMLInputElement | null)?.value.trim() || '';
      const reasonVal =
        (document.getElementById('input-clerk-reason') as HTMLInputElement | null)?.value.trim() || '';
      state.clerkEnquiryDidYouMean = null;
      state.clerkEnquiryPrecheckMsg = null;
      state.clerkEnquiryPendingConfirm = {
        somethingElseQuery: otherVal,
        label: otherVal || 'Custom enquiry',
        reason: reasonVal,
      };
      render();
    };
  }

  const btnClerkConfirmYes = document.getElementById('btn-clerk-confirm-yes');
  if (btnClerkConfirmYes && state.clerkEnquiryPendingConfirm) {
    const pending = state.clerkEnquiryPendingConfirm;
    btnClerkConfirmYes.onclick = () => {
      executeClerkSubmission({
        leadId: pending.leadId,
        somethingElseQuery: pending.somethingElseQuery,
        playerReason: pending.reason,
      });
    };
  }
  const btnClerkConfirmCancel = document.getElementById('btn-clerk-confirm-cancel');
  if (btnClerkConfirmCancel) {
    btnClerkConfirmCancel.onclick = () => {
      state.clerkEnquiryPendingConfirm = null;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-open-leads-drawer]').forEach((btn) => {
    btn.onclick = () => {
      state.activeModal = 'LEADS_DRAWER';
      render();
    };
  });
  const btnLeadsGotoClerk = document.getElementById('btn-leads-drawer-goto-clerk');
  if (btnLeadsGotoClerk) {
    btnLeadsGotoClerk.onclick = () => {
      state.activeModal = null;
      state.activeTab = 'DOSSIER';
      render();
      setTimeout(() => {
        const det = document.getElementById('clerk-enquiries-panel') as HTMLDetailsElement | null;
        if (det) {
          det.open = true;
          det.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    };
  }

  const formClerk = document.getElementById('form-clerk-enquiry') as HTMLFormElement | null;
  if (formClerk) {
    formClerk.onsubmit = async (e) => {
      e.preventDefault();
      const leadSel = document.getElementById('sel-clerk-lead') as HTMLSelectElement | null;
      const leadVal = leadSel?.value || '';
      const otherVal =
        (document.getElementById('input-clerk-something-else') as HTMLInputElement | null)?.value.trim() ||
        '';
      const reasonVal =
        (document.getElementById('input-clerk-reason') as HTMLInputElement | null)?.value.trim() ||
        '';
      const isOther = leadVal === '__SOMETHING_ELSE__';

      if (isOther && !state.clerkEnquiryPrecheckMsg) {
        try {
          const check = await apiClient.precheckClerkRequest(c.caseId, otherVal);
          state.clerkEnquiryPrecheckMsg = check.neutralMessage;
          state.clerkEnquiryDidYouMean =
            check.didYouMeanPrompt && check.matchedLead?.leadId && check.matchedLead?.label
              ? { leadId: check.matchedLead.leadId, label: check.matchedLead.label }
              : null;
          render();
          if (check.askAgainForFree || check.didYouMeanPrompt) {
            return;
          }
        } catch {
          // proceed to confirmation if precheck unavailable
        }
      }

      const selectedLeadObj = (c.investigativeLeads || []).find((l) => l.leadId === leadVal);
      const label = isOther ? otherVal || 'Custom enquiry' : selectedLeadObj?.label || leadVal;
      state.clerkEnquiryPendingConfirm = {
        leadId: isOther ? undefined : leadVal,
        somethingElseQuery: isOther ? otherVal : undefined,
        label,
        reason: reasonVal,
      };
      render();
    };
  }

  // Section B (B28) + Section D1: Point of Order button & modal
  document
    .querySelectorAll<HTMLElement>('#btn-point-of-order, [data-open-point-of-order]')
    .forEach((btn) => {
      btn.onclick = () => {
        audioCtrl.stopRecordedClip();
        audioCtrl.playCourtroomSfx('OBJECTION');
        state.activeModal = 'POINT_OF_ORDER';
        render();
      };
    });
  const formPointOfOrder = document.getElementById('form-point-of-order') as HTMLFormElement | null;
  if (formPointOfOrder) {
    formPointOfOrder.onsubmit = async (e) => {
      e.preventDefault();
      const submission =
        (document.getElementById('input-point-of-order') as HTMLTextAreaElement | null)?.value.trim() ||
        '';
      if (submission.length < 4) return;
      state.loadingMessage = 'Presiding Judge considering Point of Order…';
      render();
      try {
        const out = await apiClient.raisePointOfOrder(c.caseId, submission);
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        state.activeModal = null;
        audioCtrl.playCourtroomSfx('RULING');
        showToast(out.rulingText, 'INFO');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Point of Order failed', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  document.querySelectorAll<HTMLElement>('[data-cat]').forEach((b) => {
    b.onclick = () => {
      state.selectedCategory = b.dataset.cat as AppState['selectedCategory'];
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-select-doc]').forEach((card) => {
    card.onclick = async () => {
      const eid = card.dataset.selectDoc!;
      state.selectedEvidenceId = eid;
      state.selectedPageNumber = 1;
      render();
      document.getElementById('active-document-viewer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (!c.notebook.readEvidenceIds.includes(eid)) {
        const r = await apiClient.markRead(c.caseId, eid);
        state.currentCase = r.caseData;
        state.guidedPrompt = r.guidedPrompt;
        render();
      }
    };
  });

  document.querySelectorAll<HTMLElement>('[data-jump-doc]').forEach((b) => {
    b.onclick = () => {
      state.selectedEvidenceId = b.dataset.jumpDoc!;
      state.selectedPageNumber = 1;
      state.activeTab = 'DOSSIER';
      state.compareModeOpen = false;
      render();
    };
  });

  const btnPrevPage = document.getElementById('btn-prev-page');
  if (btnPrevPage) btnPrevPage.onclick = () => { state.selectedPageNumber -= 1; audioCtrl.playCourtroomSfx('PAGE_TURN'); render(); };
  const btnNextPage = document.getElementById('btn-next-page');
  if (btnNextPage) btnNextPage.onclick = () => { state.selectedPageNumber += 1; audioCtrl.playCourtroomSfx('PAGE_TURN'); render(); };

  document.querySelectorAll<HTMLElement>('[data-zoom-img]').forEach((img) => {
    img.onclick = () => {
      state.zoomedImageUrl = img.dataset.zoomImg!;
      render();
    };
  });
  const btnCloseZoom = document.getElementById('btn-close-zoom');
  const lbClose = document.getElementById('lightbox-close');
  if (btnCloseZoom) btnCloseZoom.onclick = () => { state.zoomedImageUrl = null; render(); };
  if (lbClose) {
    lbClose.onclick = (e) => {
      if (e.target === lbClose) {
        state.zoomedImageUrl = null;
        render();
      }
    };
  }

  document.querySelectorAll<HTMLElement>('[data-bookmark-doc]').forEach((b) => {
    b.onclick = async () => {
      const r = await apiClient.toggleBookmark(c.caseId, b.dataset.bookmarkDoc!);
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-pin-compare]').forEach((b) => {
    b.onclick = () => {
      const eid = b.dataset.pinCompare!;
      if (!state.comparePinA || state.comparePinA === eid) {
        state.comparePinA = eid;
        showToast(`Pinned ${eid} to Compare Slot A. Pin a second item to compare.`, 'INFO');
      } else {
        state.comparePinB = eid;
        state.compareModeOpen = true;
      }
      render();
    };
  });

  const btnOpenCompare = document.getElementById('btn-open-compare');
  if (btnOpenCompare) btnOpenCompare.onclick = () => { state.compareModeOpen = true; render(); };
  const btnCloseCompare = document.getElementById('btn-close-compare');
  if (btnCloseCompare) btnCloseCompare.onclick = () => { state.compareModeOpen = false; render(); };

  document.querySelectorAll<HTMLElement>('[data-compare-slot]').forEach((b) => {
    b.onclick = () => {
      state.compareMobileSlot = b.dataset.compareSlot as 'A' | 'B';
      render();
    };
  });

  const performShowExhibitToActiveWitness = async (eid: string) => {
    const doc = c.dossier.find((d) => d.evidenceId === eid);
    const activeChar = getDisplayCharacter(c);
    state.shownExhibitInCall = eid;
    state.liveExhibitPickerOpen = false;
    audioCtrl.playCourtroomSfx('EXHIBIT');
    const sentLive = audioCtrl.showExhibitOnLiveCall(eid);
    if (sentLive) {
      state.voiceCallDetail = `Put ${eid}${doc ? ` (${doc.title})` : ''} to ${activeChar.fullName} — listening to acknowledgement…`;
      state.lastShownReceiptMessage = `Shown to ${activeChar.fullName} on Live Lectern: ${eid}${doc ? ` (${doc.title})` : ''} — NOT yet admitted to Judge’s Record.`;
      showToast(
        `Shown ${eid} to ${activeChar.fullName} (voice call remains live).`,
        'SUCCESS'
      );
      render();
      return;
    }

    try {
      const out = await apiClient.showExhibitInCourt(c.caseId, {
        characterId: activeChar.characterId,
        evidenceId: eid,
      });
      state.currentCase = out.caseData;
      state.activeTab = 'SPEAK';
      state.lastShownReceiptMessage = `Shown to ${out.shownToWitnessName}: ${out.shownEvidenceId} (${out.shownExhibitTitle}) — NOT yet admitted to Judge’s Record.`;
      showToast(
        `Placed ${out.shownEvidenceId} before ${out.shownToWitnessName}. Ask your question or Tender to admit.`,
        'SUCCESS'
      );
    } catch (err) {
      state.activeTab = 'SPEAK';
      showToast(
        err instanceof Error ? err.message : `Could not show ${eid} right now`,
        'WARN'
      );
    }
    render();
  };

  document.querySelectorAll<HTMLElement>('[data-show-witness]').forEach((b) => {
    b.onclick = () => {
      const eid = b.dataset.showWitness!;
      void performShowExhibitToActiveWitness(eid);
    };
  });

  document.querySelectorAll<HTMLElement>('[data-quick-note]').forEach((b) => {
    b.onclick = () => {
      state.modalTargetEvidenceId = b.dataset.quickNote!;
      state.activeModal = 'PIN_NOTE';
      render();
    };
  });

  const formPinNote = document.getElementById('form-pin-note') as HTMLFormElement | null;
  if (formPinNote && state.modalTargetEvidenceId) {
    formPinNote.onsubmit = async (e) => {
      e.preventDefault();
      const eid = state.modalTargetEvidenceId!;
      const argumentTag = (document.getElementById('sel-note-tag') as HTMLSelectElement).value;
      const noteText = (document.getElementById('input-pin-note-text') as HTMLTextAreaElement).value.trim();
      if (!noteText) return;
      const nextAnn = [
        ...c.notebook.annotations,
        {
          annotationId: `ann_${Date.now()}`,
          evidenceId: eid,
          noteText,
          argumentTag,
          pinnedToBoard: true,
          createdAt: new Date().toISOString(),
        },
      ];
      const r = await apiClient.saveNotebook(c.caseId, { annotations: nextAnn });
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      state.activeModal = null;
      showToast(`Pinned note on ${eid} to Private Notebook.`, 'SUCCESS');
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-tender-doc]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      state.modalTargetEvidenceId = btn.dataset.tenderDoc;
      state.activeModal = 'TENDER_EXHIBIT';
      render();
    };
  });

  const formTender = document.getElementById('form-tender-exhibit') as HTMLFormElement | null;
  if (formTender && state.modalTargetEvidenceId) {
    formTender.onsubmit = async (e) => {
      e.preventDefault();
      const arg = (document.getElementById('input-foundation') as HTMLTextAreaElement).value.trim();
      const showModeEl = formTender.querySelector<HTMLInputElement>(
        'input[name="tender-show-mode"]:checked'
      );
      const alsoShowToActiveWitness = Boolean(c.activeWitnessId) && showModeEl?.value !== 'BENCH_ONLY';
      state.loadingMessage = 'Adjudicating Exhibit Foundation…';
      render();
      try {
        const r = await apiClient.tenderExhibit(
          c.caseId,
          state.modalTargetEvidenceId!,
          arg,
          alsoShowToActiveWitness
        );
        state.currentCase = r.caseData;
        state.guidedPrompt = r.guidedPrompt;
        if (r.shownToActiveWitness) {
          state.shownExhibitInCall = r.exhibit.evidenceId;
          const activeW = r.caseData.cast.find((w) => w.characterId === r.caseData.activeWitnessId);
          state.lastShownReceiptMessage = `Placed ${r.exhibit.evidenceId} ("${r.exhibit.title}") before ${activeW?.fullName || 'witness'} and tendered to Court Record.`;
        }
        state.activeModal = null;
        audioCtrl.playUiChime('RULING');
        showToast(
          r.exhibit.exhibitStatus === 'ADMITTED'
            ? r.shownToActiveWitness
              ? `${r.exhibit.evidenceId} ADMITTED to Court Record & placed before witness.`
              : `${r.exhibit.evidenceId} ADMITTED to Bench Record (witness has not seen it).`
            : `${r.exhibit.evidenceId} REFUSED / EXCLUDED: ${r.exhibit.exclusionReason || 'Foundation required.'}`,
          r.exhibit.exhibitStatus === 'ADMITTED' ? 'SUCCESS' : 'WARN'
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Tender failed', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  // Speak Tab — Character Picker & Call Witness (Item 9 atomic witness switch)
  document.querySelectorAll<HTMLElement>('[data-pick-char]').forEach((b) => {
    b.onclick = async () => {
      const cid = b.dataset.pickChar!;
      await switchActiveCharacter(c, cid);
    };
  });

  document.querySelectorAll<HTMLElement>('[data-jump-scratchpad-char]').forEach((b) => {
    b.onclick = async () => {
      const cid = b.dataset.jumpScratchpadChar!;
      if (!audioCtrl.liveCallOpen) {
        await switchActiveCharacter(c, cid);
      } else {
        state.scratchpadCharacterId = cid;
      }
      state.scratchpadExpanded = true;
      state.scratchpadSubTab = 'QUESTIONS';
      state.activeTab = 'SPEAK';
      render();
    };
  });

  const handleCallWitnessToStand = async (cid: string) => {
    if (!cid) return;
    await audioCtrl.stopLiveCharacterCall();
    state.loadingMessage = 'Swearing Witness into the Box…';
    render();
    try {
      const r = await apiClient.callWitness(c.caseId, cid);
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      state.selectedCharacterId = cid;
      state.scratchpadCharacterId = cid;
      if (!state.scratchpadQuestionScopeManuallySet) {
        state.scratchpadQuestionScope = 'COURT';
      }
      state.liveRollingSpeaker = '';
      state.liveRollingText = '';
      state.shownExhibitInCall = null;
      state.lastShownReceiptMessage = null;
      state.liveExhibitPickerOpen = false;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not call witness', 'WARN');
    } finally {
      state.loadingMessage = null;
      render();
    }
  };

  const btnCallWitness = document.getElementById('btn-call-selected-witness');
  if (btnCallWitness) {
    btnCallWitness.onclick = () => void handleCallWitnessToStand(btnCallWitness.dataset.charId || '');
  }
  document.querySelectorAll<HTMLElement>('[data-call-witness-id]').forEach((b) => {
    b.onclick = () => void handleCallWitnessToStand(b.dataset.callWitnessId || '');
  });

  // ==========================================================================
  // M13 Item 5 & Stage 1D.3: Live Voice Exhibit Presentation Controls
  // ==========================================================================
  const btnToggleLiveExPicker = document.getElementById('btn-toggle-live-exhibit-picker');
  if (btnToggleLiveExPicker) {
    btnToggleLiveExPicker.onclick = () => {
      state.liveExhibitPickerOpen = !state.liveExhibitPickerOpen;
      render();
    };
  }

  const inputLiveExFilter = document.getElementById('input-live-exhibit-filter') as HTMLInputElement | null;
  if (inputLiveExFilter) {
    inputLiveExFilter.oninput = () => {
      state.liveExhibitFilter = inputLiveExFilter.value;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-put-live-exhibit]').forEach((b) => {
    b.onclick = () => {
      const eid = b.dataset.putLiveExhibit!;
      void performShowExhibitToActiveWitness(eid);
    };
  });

  // ==========================================================================
  // M13 Item 8: One-Tap Copy Controls Across Every Game Surface
  // ==========================================================================
  document.querySelectorAll<HTMLElement>('[data-copy-doc]').forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      const eid = b.dataset.copyDoc!;
      const doc = c.dossier.find((d) => d.evidenceId === eid);
      if (!doc) return;
      await triggerCopyWithFeedback(
        formatDossierDocumentForCopy(doc, c.caseTitle),
        `${doc.evidenceId}: ${doc.title}`,
        `doc:${doc.evidenceId}`
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-full-transcript]').forEach((b) => {
    b.onclick = async () => {
      const mode = b.dataset.copyFullTranscript;
      const activeChar = getDisplayCharacter(c);
      if (mode === 'INTERVIEW') {
        const interview = c.interviews.find((i) => i.characterId === activeChar.characterId);
        const utts = interview?.utterances || [];
        await triggerCopyWithFeedback(
          formatFullTranscriptForCopy({
            heading: `PRE-TRIAL INTERVIEW TRANSCRIPT — ${activeChar.fullName}`,
            caseTitle: c.caseTitle,
            docketRef: c.caseReferenceCode,
            participantLine: `Participant: ${activeChar.fullName} (${activeChar.titleOrOccupation})`,
            utterances: utts,
          }),
          `${activeChar.fullName} interview transcript (${utts.length} turns)`,
          `full-transcript:${activeChar.characterId}`
        );
      } else {
        await triggerCopyWithFeedback(
          formatFullTranscriptForCopy({
            heading: `OFFICIAL ASSIZE COURTROOM TRANSCRIPT`,
            caseTitle: c.caseTitle,
            docketRef: c.caseReferenceCode,
            participantLine: `Stage: ${STAGE_LABELS[c.currentStage]}`,
            utterances: c.courtTranscript,
          }),
          `Courtroom transcript (${c.courtTranscript.length} turns)`,
          'full-transcript:court'
        );
      }
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-utterance]').forEach((b) => {
    b.onclick = async () => {
      const uid = b.dataset.copyUtterance!;
      let pool = c.courtTranscript;
      let contextLabel = 'Official Courtroom Transcript';
      let found = pool.find((u) => u.utteranceId === uid);
      if (!found) {
        for (const iv of c.interviews) {
          const hit = iv.utterances.find((u) => u.utteranceId === uid);
          if (hit) {
            found = hit;
            pool = iv.utterances;
            contextLabel = `Pre-Trial Interview (${iv.characterName})`;
            break;
          }
        }
      }
      if (!found) return;
      await triggerCopyWithFeedback(
        formatSingleUtteranceForCopy({
          utterance: found,
          allUtterances: pool,
          includePrecedingQuestion: false,
          caseTitle: c.caseTitle,
          contextLabel,
        }),
        `Turn #${found.sequenceNumber} (${found.speakerName})`,
        `utt:${found.utteranceId}`
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-qa]').forEach((b) => {
    b.onclick = async () => {
      const uid = b.dataset.copyQa!;
      let pool = c.courtTranscript;
      let contextLabel = 'Official Courtroom Transcript';
      let found = pool.find((u) => u.utteranceId === uid);
      if (!found) {
        for (const iv of c.interviews) {
          const hit = iv.utterances.find((u) => u.utteranceId === uid);
          if (hit) {
            found = hit;
            pool = iv.utterances;
            contextLabel = `Pre-Trial Interview (${iv.characterName})`;
            break;
          }
        }
      }
      if (!found) return;
      await triggerCopyWithFeedback(
        formatSingleUtteranceForCopy({
          utterance: found,
          allUtterances: pool,
          includePrecedingQuestion: true,
          caseTitle: c.caseTitle,
          contextLabel,
        }),
        `Q&A Turn #${found.sequenceNumber} (${found.speakerName})`,
        `qa:${found.utteranceId}`
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-opponent-closing]').forEach((b) => {
    b.onclick = async () => {
      if (!c.opponentClosingTranscript) return;
      const opp = c.cast.find((m) => m.courtRole === 'OPPOSING_COUNSEL');
      const txt = [
        `=== OPPOSING COUNSEL CLOSING SPEECH (${opp?.fullName || 'Opposing Counsel'}) ===`,
        `Case: ${c.caseTitle}${c.caseReferenceCode ? ` (${c.caseReferenceCode})` : ''}`,
        `Status: Advocacy Only (Not Evidence)`,
        '----------------------------------------',
        c.opponentClosingTranscript.trim(),
      ].join('\n');
      await triggerCopyWithFeedback(txt, 'Opposing Counsel closing reply');
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-q-sheet]').forEach((b) => {
    b.onclick = async () => {
      const cid = b.dataset.copyQSheet!;
      const rawScope = b.dataset.copyQScope as 'INTERVIEW' | 'COURT' | 'BOTH' | undefined;
      const member = c.cast.find((m) => m.characterId === cid);
      if (!member) return;
      const scope = rawScope || 'BOTH';
      await triggerCopyWithFeedback(
        formatWitnessQuestionSheetForCopy(c, member, scope),
        `${member.fullName} ${scope === 'COURT' ? 'Court' : scope === 'INTERVIEW' ? 'Interview' : 'prepared'} question sheet`,
        `qsheet:${member.characterId}`
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-pin]').forEach((b) => {
    b.onclick = async () => {
      const annId = b.dataset.copyPin!;
      const ann = c.notebook.annotations.find((a) => a.annotationId === annId);
      if (!ann) return;
      const doc = c.dossier.find((d) => d.evidenceId === ann.evidenceId);
      await triggerCopyWithFeedback(
        formatPinnedNoteForCopy(ann, doc, c.caseTitle),
        `Pinned note (${ann.evidenceId})`,
        `pin:${ann.annotationId}`
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-all-pins]').forEach((b) => {
    b.onclick = async () => {
      await triggerCopyWithFeedback(
        formatAllPinnedNotesForCopy(c),
        `All pinned evidence notes (${c.notebook.annotations.length})`,
        'pins:all'
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-live-notes]').forEach((b) => {
    b.onclick = async () => {
      const targetCharId = state.scratchpadCharacterId || getDisplayCharacter(c).characterId;
      const targetMember =
        c.cast.find((m) => m.characterId === targetCharId) || getDisplayCharacter(c);
      const allLive = c.notebook.liveWitnessNotes || [];
      const notes =
        state.scratchpadLiveNotesScope === 'CURRENT_WITNESS'
          ? allLive.filter((n) => n.characterId === targetMember.characterId)
          : allLive;
      const scopeLabel =
        state.scratchpadLiveNotesScope === 'CURRENT_WITNESS'
          ? targetMember.fullName
          : 'All Witnesses';
      const pad =
        state.scratchpadLiveNotesScope === 'CURRENT_WITNESS'
          ? c.notebook.witnessFreeformScratchpad?.[targetMember.characterId]
          : undefined;
      await triggerCopyWithFeedback(
        formatLiveNotesForCopy(c, notes, scopeLabel, pad),
        `Live observations (${scopeLabel})`
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-full-notebook]').forEach((b) => {
    b.onclick = async () => {
      await triggerCopyWithFeedback(
        formatFullNotebookForCopy(c),
        `Private Notebook (${c.caseTitle})`,
        'notebook:full'
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-verdict]').forEach((b) => {
    b.onclick = async () => {
      await triggerCopyWithFeedback(
        formatJudgmentAndVerdictForCopy(c),
        `Judicial Verdict (${c.caseTitle})`,
        'verdict:judgment'
      );
    };
  });

  document.querySelectorAll<HTMLElement>('[data-copy-postcase]').forEach((b) => {
    b.onclick = async () => {
      if (!state.postVerdictReveal) return;
      await triggerCopyWithFeedback(
        formatPostCaseReportForCopy(c, state.postVerdictReveal),
        `Full Post-Case Report (${c.caseTitle})`
      );
    };
  });

  // ==========================================================================
  // Counsel Interview & Cross-Examination Preparation Scratchpad Events
  // (Zero interruption to active microphone or TalkingAvatar WebRTC stream!)
  // ==========================================================================
  const btnToggleScratchpad = document.getElementById('btn-toggle-scratchpad');
  if (btnToggleScratchpad) {
    btnToggleScratchpad.onclick = () => {
      state.scratchpadExpanded = !state.scratchpadExpanded;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-scratchpad-tab]').forEach((b) => {
    b.onclick = () => {
      state.scratchpadSubTab = b.dataset.scratchpadTab as ScratchpadSubTab;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-scratchpad-q-scope]').forEach((b) => {
    b.onclick = () => {
      const nextScope = b.dataset.scratchpadQScope as WitnessQuestionScope;
      if (nextScope === 'COURT' || nextScope === 'INTERVIEW') {
        state.scratchpadQuestionScope = nextScope;
        state.scratchpadQuestionScopeManuallySet = true;
        state.scratchpadEditingQuestionId = null;
        render();
      }
    };
  });

  const btnHideTicked = document.getElementById('btn-toggle-hide-ticked');
  if (btnHideTicked) {
    btnHideTicked.onclick = () => {
      state.scratchpadHideFinished = !state.scratchpadHideFinished;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-import-unasked-to-court]').forEach((b) => {
    b.onclick = () => {
      const charId = b.dataset.importUnaskedToCourt!;
      const existing = c.notebook.witnessQuestions || [];
      const existingCourtTexts = new Set(
        existing
          .filter(
            (q) =>
              q.characterId === charId &&
              (q.questionScope || 'INTERVIEW') === 'COURT'
          )
          .map((q) => q.questionText.trim().toLowerCase())
      );
      const unaskedInterview = existing.filter(
        (q) =>
          q.characterId === charId &&
          (q.questionScope || 'INTERVIEW') === 'INTERVIEW' &&
          !q.asked &&
          !existingCourtTexts.has(q.questionText.trim().toLowerCase())
      );
      if (unaskedInterview.length === 0) {
        showToast('All unasked interview questions are already on this Court Sheet.', 'INFO');
        return;
      }
      const nowIso = new Date().toISOString();
      const copiedItems: WitnessPrepQuestion[] = unaskedInterview.map((q, idx) => ({
        questionId: `wq_court_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        characterId: charId,
        questionScope: 'COURT',
        questionText: q.questionText,
        linkedEvidenceId: q.linkedEvidenceId,
        asked: false,
        createdAt: nowIso,
      }));
      const nextQuestions = [...existing, ...copiedItems];
      c.notebook.witnessQuestions = nextQuestions;
      enqueueScratchpadSave(c.caseId, { witnessQuestions: nextQuestions });
      showToast(
        `Copied ${copiedItems.length} question${copiedItems.length === 1 ? '' : 's'} into Court Sheet (Interview Sheet preserved).`,
        'SUCCESS'
      );
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-scratchpad-char]').forEach((b) => {
    b.onclick = () => {
      state.scratchpadCharacterId = b.dataset.scratchpadChar!;
      state.scratchpadEditingQuestionId = null;
      render();
    };
  });

  const inputScratchQ = document.getElementById('input-scratchpad-question') as HTMLTextAreaElement | null;
  if (inputScratchQ) {
    inputScratchQ.oninput = () => {
      state.scratchpadDraftQuestion = inputScratchQ.value;
    };
  }

  const selScratchQEx = document.getElementById('sel-scratchpad-q-exhibit') as HTMLSelectElement | null;
  if (selScratchQEx) {
    selScratchQEx.onchange = () => {
      state.scratchpadDraftExhibitId = selScratchQEx.value;
    };
  }

  const formAddScratchQ = document.getElementById('form-scratchpad-add-q') as HTMLFormElement | null;
  if (formAddScratchQ) {
    formAddScratchQ.onsubmit = (e) => {
      e.preventDefault();
      const qField = document.getElementById('input-scratchpad-question') as HTMLTextAreaElement | null;
      const exField = document.getElementById('sel-scratchpad-q-exhibit') as HTMLSelectElement | null;
      const rawText = (qField?.value ?? state.scratchpadDraftQuestion).trim();
      if (!rawText) return;
      const targetCharId = state.scratchpadCharacterId || getDisplayCharacter(c).characterId;
      const linkedEv = (exField?.value ?? state.scratchpadDraftExhibitId) || undefined;
      const isPrepStage = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';
      const activeScope: WitnessQuestionScope = state.scratchpadQuestionScopeManuallySet
        ? state.scratchpadQuestionScope
        : isPrepStage
          ? 'INTERVIEW'
          : 'COURT';

      // Support single question OR pasting a multi-line bulleted/numbered list of questions!
      const lines = rawText
        .split(/\r?\n/)
        .map((ln) => ln.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').trim())
        .filter((ln) => ln.length > 0);
      if (lines.length === 0) return;

      const nowIso = new Date().toISOString();
      const newItems: WitnessPrepQuestion[] = lines.map((lineText, idx) => ({
        questionId: `wq_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        characterId: targetCharId,
        questionScope: activeScope,
        questionText: lineText.slice(0, 800),
        linkedEvidenceId: linkedEv,
        asked: false,
        createdAt: nowIso,
      }));

      const nextQuestions = [...(c.notebook.witnessQuestions || []), ...newItems];
      c.notebook.witnessQuestions = nextQuestions;
      state.scratchpadDraftQuestion = '';
      if (qField) qField.value = '';
      enqueueScratchpadSave(c.caseId, { witnessQuestions: nextQuestions });
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-toggle-prep-q]').forEach((b) => {
    b.onclick = () => {
      const qid = b.dataset.togglePrepQ!;
      const nowIso = new Date().toISOString();
      const nextQuestions = (c.notebook.witnessQuestions || []).map((q) =>
        q.questionId === qid
          ? {
              ...q,
              asked: !q.asked,
              askedAt: !q.asked ? nowIso : undefined,
            }
          : q
      );
      c.notebook.witnessQuestions = nextQuestions;
      enqueueScratchpadSave(c.caseId, { witnessQuestions: nextQuestions });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-start-edit-q]').forEach((b) => {
    b.onclick = () => {
      const qid = b.dataset.startEditQ!;
      const found = (c.notebook.witnessQuestions || []).find((q) => q.questionId === qid);
      if (!found) return;
      state.scratchpadEditingQuestionId = qid;
      state.scratchpadEditingQuestionText = found.questionText;
      render();
    };
  });

  const inputEditQ = document.getElementById('input-scratchpad-edit-q') as HTMLTextAreaElement | null;
  if (inputEditQ) {
    inputEditQ.oninput = () => {
      state.scratchpadEditingQuestionText = inputEditQ.value;
    };
  }

  document.querySelectorAll<HTMLElement>('[data-save-edit-q]').forEach((b) => {
    b.onclick = () => {
      const qid = b.dataset.saveEditQ!;
      const editEl = document.getElementById('input-scratchpad-edit-q') as HTMLTextAreaElement | null;
      const updatedText = (editEl?.value ?? state.scratchpadEditingQuestionText).trim();
      if (!updatedText) return;
      const nextQuestions = (c.notebook.witnessQuestions || []).map((q) =>
        q.questionId === qid ? { ...q, questionText: updatedText.slice(0, 800) } : q
      );
      c.notebook.witnessQuestions = nextQuestions;
      state.scratchpadEditingQuestionId = null;
      state.scratchpadEditingQuestionText = '';
      enqueueScratchpadSave(c.caseId, { witnessQuestions: nextQuestions });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-cancel-edit-q]').forEach((b) => {
    b.onclick = () => {
      state.scratchpadEditingQuestionId = null;
      state.scratchpadEditingQuestionText = '';
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-delete-prep-q]').forEach((b) => {
    b.onclick = () => {
      const qid = b.dataset.deletePrepQ!;
      const nextQuestions = (c.notebook.witnessQuestions || []).filter((q) => q.questionId !== qid);
      c.notebook.witnessQuestions = nextQuestions;
      if (state.scratchpadEditingQuestionId === qid) {
        state.scratchpadEditingQuestionId = null;
      }
      enqueueScratchpadSave(c.caseId, { witnessQuestions: nextQuestions });
      render();
    };
  });

  // Inline Exhibit Exact Wording & Timestamps Viewer (Zero navigation away from interview!)
  document.querySelectorAll<HTMLElement>('[data-peek-exhibit]').forEach((b) => {
    b.onclick = () => {
      const eid = b.dataset.peekExhibit!;
      if (state.scratchpadPeekEvidenceId === eid) {
        state.scratchpadPeekEvidenceId = null;
      } else {
        state.scratchpadPeekEvidenceId = eid;
        state.scratchpadPeekPageNumber = 1;
        state.scratchpadExpanded = true;
      }
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-close-peek-exhibit]').forEach((b) => {
    b.onclick = () => {
      state.scratchpadPeekEvidenceId = null;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-peek-page]').forEach((b) => {
    b.onclick = () => {
      const pg = Number(b.dataset.peekPage || '1');
      if (Number.isFinite(pg) && pg >= 1) {
        state.scratchpadPeekPageNumber = pg;
        render();
      }
    };
  });

  const inputPinFilter = document.getElementById('input-scratchpad-pin-filter') as HTMLInputElement | null;
  if (inputPinFilter) {
    inputPinFilter.oninput = () => {
      state.scratchpadPinFilter = inputPinFilter.value;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-question-from-pin]').forEach((b) => {
    b.onclick = () => {
      const annId = b.dataset.questionFromPin!;
      const ann = c.notebook.annotations.find((a) => a.annotationId === annId);
      if (!ann) return;
      state.scratchpadSubTab = 'QUESTIONS';
      state.scratchpadDraftExhibitId = ann.evidenceId;
      if (!state.scratchpadDraftQuestion.trim()) {
        state.scratchpadDraftQuestion = `Regarding ${ann.evidenceId}: `;
      }
      render();
      const qField = document.getElementById('input-scratchpad-question') as HTMLTextAreaElement | null;
      if (qField) {
        qField.focus();
        qField.setSelectionRange(qField.value.length, qField.value.length);
      }
    };
  });

  // Live Notes (Rapid Admission/Contradiction Jotter + Continuous Auto-Saving Pad)
  const inputLiveNote = document.getElementById('input-scratchpad-live-note') as HTMLTextAreaElement | null;
  if (inputLiveNote) {
    inputLiveNote.oninput = () => {
      state.scratchpadLiveNoteDraft = inputLiveNote.value;
    };
  }

  const selLiveNoteEx = document.getElementById('sel-scratchpad-live-exhibit') as HTMLSelectElement | null;
  if (selLiveNoteEx) {
    selLiveNoteEx.onchange = () => {
      state.scratchpadLiveNoteExhibitId = selLiveNoteEx.value;
    };
  }

  const chkLiveContradiction = document.getElementById('chk-live-note-contradiction') as HTMLInputElement | null;
  if (chkLiveContradiction) {
    chkLiveContradiction.onchange = () => {
      state.scratchpadLiveNoteContradiction = chkLiveContradiction.checked;
    };
  }

  const formLiveNote = document.getElementById('form-scratchpad-live-note') as HTMLFormElement | null;
  if (formLiveNote) {
    formLiveNote.onsubmit = (e) => {
      e.preventDefault();
      const lnField = document.getElementById('input-scratchpad-live-note') as HTMLTextAreaElement | null;
      const exField = document.getElementById('sel-scratchpad-live-exhibit') as HTMLSelectElement | null;
      const chkField = document.getElementById('chk-live-note-contradiction') as HTMLInputElement | null;
      const txt = (lnField?.value ?? state.scratchpadLiveNoteDraft).trim();
      if (!txt) return;

      const targetCharId = state.scratchpadCharacterId || getDisplayCharacter(c).characterId;
      const targetCharObj =
        c.cast.find((m) => m.characterId === targetCharId) || getDisplayCharacter(c);
      const isPrepStage = c.currentStage === 'BRIEFING' || c.currentStage === 'PREPARATION';

      const newNote: LiveWitnessNoteEntry = {
        noteId: `ln_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        characterId: targetCharObj.characterId,
        characterName: targetCharObj.fullName,
        stageLabel: isPrepStage ? 'Pre-Trial Interview' : 'Court Examination',
        text: txt.slice(0, 1200),
        linkedEvidenceId: (exField?.value ?? state.scratchpadLiveNoteExhibitId) || undefined,
        flaggedAsContradiction: Boolean(chkField?.checked ?? state.scratchpadLiveNoteContradiction),
        createdAt: new Date().toISOString(),
      };

      const nextLiveNotes = [...(c.notebook.liveWitnessNotes || []), newNote];
      c.notebook.liveWitnessNotes = nextLiveNotes;
      state.scratchpadLiveNoteDraft = '';
      state.scratchpadLiveNoteContradiction = false;
      if (lnField) lnField.value = '';
      enqueueScratchpadSave(c.caseId, { liveWitnessNotes: nextLiveNotes });
      render();
    };
  }

  const textareaFreeform = document.getElementById('textarea-witness-freeform') as HTMLTextAreaElement | null;
  if (textareaFreeform) {
    textareaFreeform.oninput = () => {
      const targetCharId =
        textareaFreeform.dataset.freeformChar ||
        state.scratchpadCharacterId ||
        getDisplayCharacter(c).characterId;
      const val = textareaFreeform.value;
      c.notebook.witnessFreeformScratchpad = {
        ...(c.notebook.witnessFreeformScratchpad || {}),
        [targetCharId]: val,
      };
      state.scratchpadSyncStatus = 'SAVING';
      if (freeformSaveTimer !== null) {
        window.clearTimeout(freeformSaveTimer);
      }
      freeformSaveTimer = window.setTimeout(() => {
        freeformSaveTimer = null;
        enqueueScratchpadSave(
          c.caseId,
          {
            witnessFreeformScratchpad: {
              [targetCharId]: val,
            },
          },
          { skipRenderOnComplete: true }
        );
      }, 600);
    };
  }

  document.querySelectorAll<HTMLElement>('[data-livenotes-scope]').forEach((b) => {
    b.onclick = () => {
      state.scratchpadLiveNotesScope = b.dataset.livenotesScope as 'CURRENT_WITNESS' | 'ALL_WITNESSES';
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-delete-live-note]').forEach((b) => {
    b.onclick = () => {
      const nid = b.dataset.deleteLiveNote!;
      const nextLiveNotes = (c.notebook.liveWitnessNotes || []).filter((n) => n.noteId !== nid);
      c.notebook.liveWitnessNotes = nextLiveNotes;
      enqueueScratchpadSave(c.caseId, { liveWitnessNotes: nextLiveNotes });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-question-from-livenote]').forEach((b) => {
    b.onclick = () => {
      const nid = b.dataset.questionFromLivenote!;
      const found = (c.notebook.liveWitnessNotes || []).find((n) => n.noteId === nid);
      if (!found) return;
      state.scratchpadCharacterId = found.characterId;
      state.scratchpadSubTab = 'QUESTIONS';
      state.scratchpadDraftExhibitId = found.linkedEvidenceId || '';
      state.scratchpadDraftQuestion = found.text;
      render();
      const qField = document.getElementById('input-scratchpad-question') as HTMLTextAreaElement | null;
      if (qField) {
        qField.focus();
        qField.setSelectionRange(qField.value.length, qField.value.length);
      }
    };
  });

  document.querySelectorAll<HTMLElement>('[data-promote-livenote-pin]').forEach((b) => {
    b.onclick = () => {
      const nid = b.dataset.promoteLivenotePin!;
      const found = (c.notebook.liveWitnessNotes || []).find((n) => n.noteId === nid);
      if (!found || !found.linkedEvidenceId) return;
      const nextAnn = [
        ...c.notebook.annotations,
        {
          annotationId: `ann_${Date.now()}`,
          evidenceId: found.linkedEvidenceId,
          noteText: `[${found.characterName} · ${found.stageLabel}] ${found.text}`,
          argumentTag: found.flaggedAsContradiction
            ? 'Witness Credibility / Contradiction'
            : 'Live Interview Note',
          pinnedToBoard: true,
          createdAt: new Date().toISOString(),
        },
      ];
      c.notebook.annotations = nextAnn;
      enqueueScratchpadSave(c.caseId, { annotations: nextAnn });
      showToast(`Pinned observation onto ${found.linkedEvidenceId}.`, 'SUCCESS');
      render();
    };
  });

  // Private Teleprompter controls (active during Opening, Closing, and Live Witness Examination)
  const btnToggleTeleprompter = document.getElementById('btn-toggle-teleprompter');
  if (btnToggleTeleprompter) {
    btnToggleTeleprompter.onclick = () => {
      state.teleprompterExpanded = !state.teleprompterExpanded;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-teleprompter-tab]').forEach((b) => {
    b.onclick = () => {
      const next = b.dataset.teleprompterTab as AppState['teleprompterTab'];
      if (next) {
        state.teleprompterTab = next;
        render();
      }
    };
  });

  // Live GPT-Live-1.1 / Fish Live 3 + TalkingAvatar Controls
  const chkVideo = document.getElementById('chk-avatar-video') as HTMLInputElement | null;
  if (chkVideo) {
    chkVideo.onchange = () => {
      audioCtrl.toggleAvatarVideoMidCall(chkVideo.checked);
      if (!chkVideo.checked) state.avatarVideoState = 'FALLBACK';
      render();
    };
  }

  const btnMicToggle = document.getElementById('btn-mic-toggle');
  if (btnMicToggle) {
    btnMicToggle.onclick = async () => {
      const char = getDisplayCharacter(c);
      state.theaterCollapsed = false;
      render();
      try {
        await audioCtrl.startLiveCharacterCall({
          caseId: c.caseId,
          characterId: char.characterId,
          enableVideo: false,
          avatarContainerEl: null,
          getAvatarContainerEl: () => null,
          onStatus: (st, detail) => {
            state.voiceCallStatus = st;
            if (detail) state.voiceCallDetail = detail;
            render();
          },
          onTranscriptDelta: (ev) => {
            const currentChar = state.currentCase
              ? getDisplayCharacter(state.currentCase)
              : char;
            if (ev.characterId && ev.characterId !== currentChar.characterId) {
              return;
            }
            state.liveRollingSpeaker =
              ev.speaker === 'PLAYER'
                ? `${c.playerRole} Counsel (You)`
                : ev.speakerName || currentChar.fullName;
            state.liveRollingText = ev.cumulative;
            const spkEl = document.querySelector('[data-testid="live-caption-speaker"]');
            if (spkEl) {
              const roleLabel =
                ev.speaker === 'PLAYER'
                  ? `${c.playerRole} Counsel`
                  : currentChar.titleOrOccupation;
              spkEl.textContent = `${state.liveRollingSpeaker} · ${roleLabel}`;
            }
            const strip = document.querySelector('[data-testid="live-caption-text"]');
            if (strip) strip.innerHTML = renderFormattedUtteranceHtml(ev.cumulative);
          },
          onExhibitShown: (ev) => {
            const currentChar = state.currentCase
              ? getDisplayCharacter(state.currentCase)
              : char;
            if (ev.characterId && ev.characterId !== currentChar.characterId) {
              return;
            }
            state.shownExhibitInCall = ev.evidenceId;
            state.voiceCallDetail = `${currentChar.fullName} received ${ev.evidenceId}: ${ev.title}`;
            state.lastShownReceiptMessage = `Confirmed by ${currentChar.fullName}: ${ev.evidenceId} (${ev.title}) received on lectern — NOT yet admitted to Judge’s Record.`;
            render();
          },
          onAvatarVideoState: (avSt, reason) => {
            state.avatarVideoState = avSt;
            state.avatarFallbackReason = reason || '';
            render();
          },
          onObjectionRuled: (obj) => {
            showToast(
              `Objection by ${obj.raisedBy} (${obj.ground}) — ${obj.ruling}: ${obj.explanation}`,
              obj.ruling === 'SUSTAINED' ? 'WARN' : 'INFO'
            );
          },
          onCaseSynced: async () => {
            const optimisticNotebook =
              scratchpadInFlightCount > 0 || freeformSaveTimer !== null
                ? structuredClone(state.currentCase?.notebook)
                : null;
            const latest = await apiClient.getCase(c.caseId);
            if (optimisticNotebook) {
              latest.caseData.notebook.witnessQuestions = optimisticNotebook.witnessQuestions;
              latest.caseData.notebook.liveWitnessNotes = optimisticNotebook.liveWitnessNotes;
              latest.caseData.notebook.witnessFreeformScratchpad =
                optimisticNotebook.witnessFreeformScratchpad;
            }
            state.currentCase = latest.caseData;
            state.guidedPrompt = latest.guidedPrompt;
            void refreshDeveloperInspection(true);
            render();
          },
          onVoiceLevel: (lvl) => {
            state.voiceLevel = lvl;
          },
          onLatencyMeasured: (kind, ms) => {
            if (kind === 'AUDIO') state.lastAudioLatencyMs = ms;
            else state.lastAvatarLatencyMs = ms;
          },
        });
      } catch (err) {
        state.voiceCallStatus = 'MIC_UNAVAILABLE';
        state.voiceCallDetail =
          'Microphone unavailable — you can type your question below.';
        showToast(
          err instanceof Error
            ? `Microphone access failed (${err.message}). Text interrogation fallback is ready below.`
            : 'Microphone unavailable.',
          'WARN'
        );
        render();
      }
    };
  }

  const btnMute = document.getElementById('btn-mic-mute');
  if (btnMute) {
    btnMute.onclick = () => {
      audioCtrl.micMuted = !audioCtrl.micMuted;
      render();
    };
  }

  const btnInterrupt = document.getElementById('btn-interrupt-witness');
  if (btnInterrupt) {
    btnInterrupt.onclick = () => {
      audioCtrl.interruptWitness();
      showToast('Interrupted witness response.', 'INFO');
    };
  }

  const btnPttMode = document.getElementById('btn-toggle-ptt-mode');
  if (btnPttMode) {
    btnPttMode.onclick = () => {
      audioCtrl.pushToTalkMode = !audioCtrl.pushToTalkMode;
      audioCtrl.pushToTalkHeld = false;
      render();
    };
  }

  const btnPttHold = document.getElementById('btn-ptt-hold');
  if (btnPttHold) {
    const press = () => {
      audioCtrl.pushToTalkHeld = true;
      btnPttHold.textContent = '● Transmitting Question… (Release when done)';
    };
    const release = () => {
      audioCtrl.pushToTalkHeld = false;
      btnPttHold.textContent = 'Hold While Speaking Question';
    };
    btnPttHold.onpointerdown = press;
    btnPttHold.onpointerup = release;
    btnPttHold.onpointerleave = release;
  }

  const btnEndCall = document.getElementById('btn-end-voice-call');
  if (btnEndCall) {
    btnEndCall.onclick = async () => {
      await audioCtrl.stopLiveCharacterCall();
      state.avatarVideoState = 'IDLE';
      const latest = await apiClient.getCase(c.caseId);
      state.currentCase = latest.caseData;
      state.guidedPrompt = latest.guidedPrompt;
      void refreshDeveloperInspection(true);
      render();
    };
  }

  const btnUnmuteAv = document.getElementById('btn-unmute-avatar');
  if (btnUnmuteAv) {
    btnUnmuteAv.onclick = () => {
      audioCtrl.unmuteAvatarIfBlocked();
      state.avatarVideoState = 'LIVE';
      render();
    };
  }

  // Text Interrogation Fallback
  const formTextQ = document.getElementById('form-text-question') as HTMLFormElement | null;
  if (formTextQ) {
    formTextQ.onsubmit = async (e) => {
      e.preventDefault();
      const input = document.getElementById('input-text-question') as HTMLInputElement;
      const selEx = document.getElementById('select-confront-exhibit') as HTMLSelectElement;
      const chosenEx = selEx?.value || undefined;
      const q = input.value.trim();
      if (!q) return;
      const char = getDisplayCharacter(c);
      state.loadingMessage = `${char.fullName} is responding…`;
      render();
      try {
        const out = await apiClient.askTextFallback(c.caseId, {
          characterId: char.characterId,
          questionText: q,
          shownEvidenceId: chosenEx,
        });
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        const stillSameChar =
          getDisplayCharacter(out.caseData).characterId === char.characterId;
        if (stillSameChar) {
          state.liveRollingSpeaker = char.fullName;
          state.liveRollingText = out.replyText;
          if (chosenEx) {
            state.shownExhibitInCall = chosenEx;
            const shownDocObj = out.caseData.dossier.find((d) => d.evidenceId === chosenEx);
            state.lastShownReceiptMessage = `Shown to ${char.fullName}: ${chosenEx}${shownDocObj ? ` (${shownDocObj.title})` : ''} — NOT yet admitted to Judge’s Record.`;
          }
        }
        void refreshDeveloperInspection(true);
        if (out.objectionRuling) {
          showToast(
            `Objection (${out.objectionRuling.ground}) — ${out.objectionRuling.ruling}: ${out.objectionRuling.explanation}`,
            out.objectionRuling.ruling === 'SUSTAINED' ? 'WARN' : 'INFO'
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Question failed', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const inputTSearch = document.getElementById('input-transcript-search') as HTMLInputElement | null;
  if (inputTSearch) {
    inputTSearch.oninput = () => {
      state.transcriptSearch = inputTSearch.value;
      render();
      const el = document.getElementById('input-transcript-search') as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  // ==========================================================================
  // Stage 1A: Adversarial Opponent Floor Driver, Audio Skip, Objections & Confirmed Phase Transitions
  // ==========================================================================
  const chkSilentPace = document.getElementById('chk-opponent-silent-pace') as HTMLInputElement | null;
  if (chkSilentPace) {
    chkSilentPace.onchange = () => {
      state.opponentSilentPace = chkSilentPace.checked;
      if (state.opponentSilentPace && audioCtrl.isClipPlaying) {
        audioCtrl.stopRecordedClip(() => render());
      } else {
        render();
      }
    };
  }

  const skipAnyClipHandler = () => {
    audioCtrl.stopRecordedClip(() => render());
    render();
  };
  const btnSkipOppAudio = document.getElementById('btn-skip-opponent-audio');
  const btnBannerSkipAudio = document.getElementById('btn-banner-skip-audio');
  if (btnSkipOppAudio) btnSkipOppAudio.onclick = skipAnyClipHandler;
  if (btnBannerSkipAudio) btnBannerSkipAudio.onclick = skipAnyClipHandler;

  const executeOpponentStep = async (opts?: { advancePastOpening?: boolean; forceHearOpeningOnly?: boolean }) => {
    audioCtrl.ensureAudioUnlocked();
    audioCtrl.stopRecordedClip();
    if (audioCtrl.liveCallOpen) {
      await audioCtrl.stopLiveCharacterCall();
    }
    const oppSideTitle = c.opposingRole === 'PROSECUTION' ? 'Crown' : 'Defence';
    state.loadingMessage = opts?.forceHearOpeningOnly
      ? `Synthesizing ${oppSideTitle} Opening voice…`
      : opts?.advancePastOpening
        ? `${oppSideTitle} calling first witness to the Box…`
        : `${oppSideTitle} Counsel addressing the Witness Box…`;
    render();
    try {
      const skipTts = opts?.forceHearOpeningOnly
        ? false
        : state.opponentSilentPace || audioCtrl.mix.quietMode;
      const out = await apiClient.opponentTrialStep(c.caseId, {
        skipTts,
        advancePastOpening: Boolean(opts?.advancePastOpening),
      });
      state.currentCase = out.caseData;
      state.guidedPrompt = out.guidedPrompt;
      state.latestOpponentTenderedEvidenceId = out.tenderedEvidenceId || null;

      if (out.caseData.activeWitnessId) {
        state.selectedCharacterId = out.caseData.activeWitnessId;
        state.scratchpadCharacterId = out.caseData.activeWitnessId;
      }

      if (
        out.stepType === 'EXAMINATION_PHASE_CONCLUDED' ||
        out.stepType === 'OPPONENT_CASE_RESTED'
      ) {
        state.liveRollingSpeaker = '';
        state.liveRollingText = '';
      } else {
        const lastTurn = out.caseData.courtTranscript[out.caseData.courtTranscript.length - 1];
        if (lastTurn) {
          state.liveRollingSpeaker = lastTurn.speakerName;
          state.liveRollingText = lastTurn.text;
        }
      }

      if (out.stepType === 'EXAMINATION_PHASE_CONCLUDED') {
        const nextEff = deriveEffectiveTrialState(out.caseData);
        showToast(
          nextEff.turnOwner === 'PLAYER'
            ? `Your turn: ${nextEff.examinationLabel}!`
            : `${oppSideTitle} concluded examination phase.`,
          'SUCCESS'
        );
      } else if (out.stepType === 'OPPONENT_CASE_RESTED') {
        showToast(`The ${oppSideTitle} rests its case! Confirm handover when ready.`, 'SUCCESS');
      } else if (out.tenderedEvidenceId) {
        showToast(
          `${oppSideTitle} tendered ${out.tenderedEvidenceId} into the Record (you may challenge foundation).`,
          'INFO'
        );
      }

      void refreshDeveloperInspection(true);
      state.loadingMessage = null;
      render();

      if (!skipTts && out.audioClips && out.audioClips.length > 0) {
        void audioCtrl.playClipQueue(
          out.audioClips.map((cl) => ({ url: cl.url, label: cl.speakerName })),
          {
            bypassQuietMode: Boolean(opts?.forceHearOpeningOnly),
            onClipChange: () => {
              render();
            },
          }
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Opponent step failed', 'WARN');
      state.loadingMessage = null;
      render();
    }
  };

  const btnHearCrownOpening = document.getElementById('btn-hear-crown-opening');
  if (btnHearCrownOpening) {
    btnHearCrownOpening.onclick = async () => {
      if (c.opponentOpeningAudioUrl) {
        audioCtrl.ensureAudioUnlocked();
        await audioCtrl.playRecordedClipUrl(c.opponentOpeningAudioUrl, {
          bypassQuietMode: true,
          onStateChange: () => render(),
        });
        return;
      }
      await executeOpponentStep({ forceHearOpeningOnly: true });
    };
  }

  const btnAdvancePastOpening = document.getElementById('btn-advance-past-crown-opening');
  if (btnAdvancePastOpening) {
    btnAdvancePastOpening.onclick = () => void executeOpponentStep({ advancePastOpening: true });
  }

  const btnNextOppStep = document.getElementById('btn-next-opponent-step');
  if (btnNextOppStep) {
    btnNextOppStep.onclick = () => void executeOpponentStep();
  }

  // Confirmed Phase-End Triggers (`Conclude Examination`, `Rest Case`, `Confirm Case Handover`, `Proceed to Crown Case`)
  const openPhaseEndConfirmModal = (params: {
    kind: NonNullable<AppState['pendingPhaseEndKind']>;
    title: string;
    body: string;
    zeroWitnesses?: boolean;
  }) => {
    state.pendingPhaseEndKind = params.kind;
    state.pendingPhaseEndTitle = params.title;
    state.pendingPhaseEndBody = params.body;
    state.pendingPhaseEndZeroWitnesses = Boolean(params.zeroWitnesses);
    state.modalOpenedAtMs = Date.now();
    state.activeModal = 'CONFIRM_PHASE_END';
    render();
  };

  const btnConcludeExam = document.getElementById('btn-conclude-exam-phase');
  if (btnConcludeExam) {
    btnConcludeExam.onclick = () => {
      const eff = deriveEffectiveTrialState(c);
      const witness = c.cast.find((w) => w.characterId === c.activeWitnessId);
      const oppSideTitle = c.opposingRole === 'PROSECUTION' ? 'Crown' : 'Defence';
      openPhaseEndConfirmModal({
        kind: 'CONCLUDE_EXAM',
        title: `Conclude ${eff.examinationLabel}?`,
        body:
          c.activeExaminationMode === 'DIRECT'
            ? `Have you finished your Examination-in-Chief of ${witness?.fullName || 'this witness'} and tendered any exhibits requiring their authentication? Confirming hands the witness to ${oppSideTitle} Counsel for Cross-Examination.`
            : c.activeExaminationMode === 'CROSS'
              ? `Have you finished Cross-Examining ${witness?.fullName || 'this witness'}? Confirming hands the floor to ${oppSideTitle} Counsel for brief Re-Examination.`
              : `Confirm releasing ${witness?.fullName || 'this witness'} from the Witness Box?`,
      });
    };
  }

  const btnRestPlayerCase = document.getElementById('btn-rest-player-case');
  if (btnRestPlayerCase) {
    btnRestPlayerCase.onclick = () => {
      const eff = deriveEffectiveTrialState(c);
      const calledByPlayerCount =
        c.playerRole === 'PROSECUTION'
          ? eff.state.prosecutionWitnessIdsCalled.length
          : eff.state.defenceWitnessIdsCalled.length;
      const playerSideTitle = c.playerRole === 'PROSECUTION' ? 'Crown' : 'Defence';

      // Item #9: Exact required neutral confirmation when resting without calling a witness (zero tactical hint!)
      if (calledByPlayerCount === 0) {
        openPhaseEndConfirmModal({
          kind: 'REST_CASE',
          title: 'Rest without calling a witness?',
          body: "Rest without calling a witness? You can't call anyone after this.",
          zeroWitnesses: true,
        });
        return;
      }

      openPhaseEndConfirmModal({
        kind: 'REST_CASE',
        title: `Rest the ${playerSideTitle} Case?`,
        body:
          c.playerRole === 'PROSECUTION'
            ? 'Once the Crown rests its case-in-chief, no further prosecution witnesses may be called and the floor passes to the Defence Case.'
            : 'Once the Defence rests its case, witness testimony closes and both sides proceed to Final Closing Speeches.',
        zeroWitnesses: false,
      });
    };
  }

  const btnConfirmHandover = document.getElementById('btn-confirm-case-handover');
  if (btnConfirmHandover) {
    btnConfirmHandover.onclick = () => {
      const eff = deriveEffectiveTrialState(c);
      openPhaseEndConfirmModal({
        kind: 'HANDOVER_AFTER_OPPONENT_REST',
        title:
          eff.caseInChiefSide === 'PROSECUTION'
            ? 'Open the Defence Case?'
            : 'Proceed to Final Closing Speeches?',
        body:
          eff.caseInChiefSide === 'PROSECUTION'
            ? 'The Crown has rested its case. Confirm to open the Defence Case-in-Chief.'
            : 'The Defence has rested its case. Confirm to close witness evidence and enter Final Closing Speeches.',
      });
    };
  }

  const btnConfirmPhaseYes = document.getElementById('btn-confirm-phase-end-yes');
  if (btnConfirmPhaseYes) {
    btnConfirmPhaseYes.onclick = async () => {
      // Mobile thumb-zone double-tap guard (#9): ignore phantom fallthrough taps < 320ms after modal open
      if (state.modalOpenedAtMs && Date.now() - state.modalOpenedAtMs < 320) {
        return;
      }
      const kind = state.pendingPhaseEndKind;
      const confirmZeroWitnesses = Boolean(state.pendingPhaseEndZeroWitnesses);
      state.activeModal = null;
      state.pendingPhaseEndZeroWitnesses = false;
      audioCtrl.stopRecordedClip();
      if (audioCtrl.liveCallOpen) {
        await audioCtrl.stopLiveCharacterCall();
      }
      state.liveRollingSpeaker = '';
      state.liveRollingText = '';
      state.loadingMessage = 'Recording procedural transition…';
      render();
      try {
        if (kind === 'CONCLUDE_EXAM') {
          const out = await apiClient.concludeExamPhase(c.caseId, true);
          state.currentCase = out.caseData;
          state.guidedPrompt = out.guidedPrompt;
          state.shownExhibitInCall = null;
          state.lastShownReceiptMessage = null;
        } else if (kind === 'REST_CASE' || kind === 'HANDOVER_AFTER_OPPONENT_REST') {
          const out = await apiClient.restCase(c.caseId, {
            confirmed: true,
            confirmZeroWitnesses,
            skipTts: state.opponentSilentPace || audioCtrl.mix.quietMode,
          });
          state.currentCase = out.caseData;
          state.guidedPrompt = out.guidedPrompt;
          state.shownExhibitInCall = null;
          state.lastShownReceiptMessage = null;
        } else if (kind === 'ADVANCE_TO_CROWN_CASE') {
          const r = await apiClient.advanceStage(c.caseId, 'TRIAL_PROSECUTION_CASE');
          state.currentCase = r.caseData;
          state.guidedPrompt = r.guidedPrompt;
        }
        void refreshDeveloperInspection(true);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Phase transition failed', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  // Objections (Question OR Exhibit Tender)
  const btnObjection = document.getElementById('btn-objection');
  if (btnObjection) {
    btnObjection.onclick = () => {
      audioCtrl.stopRecordedClip();
      audioCtrl.playCourtroomSfx('OBJECTION');
      state.modalObjectionTargetEvidenceId = undefined;
      state.activeModal = 'RAISE_OBJECTION';
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-object-exhibit]').forEach((b) => {
    b.onclick = () => {
      audioCtrl.stopRecordedClip();
      state.modalObjectionTargetEvidenceId = b.dataset.objectExhibit || undefined;
      state.activeModal = 'RAISE_OBJECTION';
      render();
    };
  });

  const formObj = document.getElementById('form-raise-objection') as HTMLFormElement | null;
  if (formObj) {
    formObj.onsubmit = async (e) => {
      e.preventDefault();
      const ground = (document.getElementById('sel-obj-ground') as HTMLSelectElement)
        .value as ObjectionGround;
      const argument = (document.getElementById('input-obj-arg') as HTMLTextAreaElement).value.trim();
      const targetEvidenceId = state.modalObjectionTargetEvidenceId;
      state.loadingMessage = 'Bench Ruling on Objection…';
      render();
      try {
        const out = await apiClient.raiseObjection(c.caseId, {
          ground,
          argument,
          targetEvidenceId,
        });
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        state.activeModal = null;
        state.modalObjectionTargetEvidenceId = undefined;
        if (targetEvidenceId && out.ruling.ruling === 'SUSTAINED') {
          state.latestOpponentTenderedEvidenceId = null;
        }
        audioCtrl.playUiChime('RULING');
        void refreshDeveloperInspection(true);
        showToast(
          `${out.ruling.ruling}: ${out.ruling.explanation}`,
          out.ruling.ruling === 'SUSTAINED' ? 'SUCCESS' : 'INFO'
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Objection failed', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const btnOppCross = document.getElementById('btn-opponent-cross');
  if (btnOppCross) {
    btnOppCross.onclick = () => void executeOpponentStep();
  }

  // Opening & Closing Speech Monologue Recording + Delivery + In-Place Correction (#2)
  const textareaMono = document.getElementById('textarea-monologue') as HTMLTextAreaElement | null;
  if (textareaMono) {
    textareaMono.oninput = () => {
      state.monologueDraftText = textareaMono.value;
    };
  }

  const btnStartMono = document.getElementById('btn-start-monologue-mic');
  if (btnStartMono) {
    btnStartMono.onclick = async () => {
      try {
        const rec = await audioCtrl.startMonologueRecording((interim) => {
          state.monologueDraftText = interim;
          const ta = document.getElementById('textarea-monologue') as HTMLTextAreaElement | null;
          if (ta) ta.value = interim;
        });
        state.monologueRecording = true;
        state.activeMonologueStopper = rec.stopAndCollect;
        render();
      } catch (err) {
        showToast(
          `Microphone unavailable (${err instanceof Error ? err.message : 'denied'}). Type your speech directly below.`,
          'WARN'
        );
      }
    };
  }

  const btnStopMono = document.getElementById('btn-stop-monologue-mic');
  if (btnStopMono && state.activeMonologueStopper) {
    btnStopMono.onclick = async () => {
      const stopper = state.activeMonologueStopper!;
      state.monologueRecording = false;
      state.activeMonologueStopper = null;
      state.loadingMessage = 'Transcribing spoken address verbatim…';
      render();
      try {
        const captured = await stopper();
        try {
          const tr = await apiClient.transcribeAudio(
            captured.base64,
            captured.mimeType,
            c.caseId,
            captured.audioChunks
          );
          if (tr.text) state.monologueDraftText = tr.text;
          state.monologueOriginalSttText = tr.rawOriginalText || tr.text || null;
          state.monologueSttSuggestions = tr.suggestions || [];
          state.monologueChunkWarnings = tr.chunkWarnings || [];
        } catch {
          if (captured.interimText) {
            state.monologueDraftText = captured.interimText;
            state.monologueOriginalSttText = captured.interimText;
          }
        }
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  document.querySelectorAll<HTMLElement>('[data-accept-stt-sugg]').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.acceptSttSugg);
      const sugg = state.monologueSttSuggestions[idx];
      if (!sugg) return;
      const ta = document.getElementById('textarea-monologue') as HTMLTextAreaElement | null;
      const current = ta ? ta.value : state.monologueDraftText;
      const remaining = state.monologueSttSuggestions.filter((_, i) => i !== idx);
      const applied = applyMishearingSuggestionAtPosition(current, sugg, remaining);
      state.monologueDraftText = applied.text;
      state.monologueSttSuggestions = applied.updatedSuggestions;
      if (!applied.applied) {
        showToast('That phrase was already edited — suggestion dismissed.', 'INFO');
      }
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-ignore-stt-sugg]').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.ignoreSttSugg);
      state.monologueSttSuggestions = state.monologueSttSuggestions.filter((_, i) => i !== idx);
      render();
    };
  });

  document.querySelectorAll<HTMLElement>('[data-retry-speech-audio]').forEach((btn) => {
    btn.onclick = async () => {
      const target = btn.dataset.retrySpeechAudio as
        | 'VERDICT'
        | 'OPPONENT_CLOSING'
        | 'OPPONENT_OPENING';
      if (!target) return;
      state.loadingMessage = 'Synthesizing spoken audio from locked record…';
      render();
      try {
        const out = await apiClient.retrySpeechAudio(c.caseId, target);
        state.currentCase = out.caseData;
        const fb = resolveSpeechAudioRetryFeedback(out);
        showToast(fb.message, fb.level);
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Voice synthesis is still unavailable — the written text remains safely locked.',
          'WARN'
        );
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  });

  const saveOrDeliverMonologueSpeech = async (isCorrectionSave = false) => {
    const ta = document.getElementById('textarea-monologue') as HTMLTextAreaElement | null;
    const text = (ta ? ta.value : state.monologueDraftText).trim();
    if (!text) {
      showToast('Record or enter your speech before submitting.', 'WARN');
      return;
    }
    state.loadingMessage = isCorrectionSave
      ? 'Updating final corrected speech on the Court Record…'
      : c.currentStage === 'TRIAL_OPENING'
        ? 'Recording Opening Address & hearing Opposing Counsel…'
        : 'Recording Final Argument & hearing Opposing Counsel Reply…';
    render();
    try {
      let audioWarning: string | undefined;
      const sttOpts = state.monologueOriginalSttText
        ? { originalSttText: state.monologueOriginalSttText }
        : undefined;
      if (c.currentStage === 'TRIAL_OPENING') {
        const out = await apiClient.submitOpening(c.caseId, text, sttOpts);
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        audioWarning = out.audioSynthesisWarning;
      } else {
        const out = await apiClient.submitClosing(c.caseId, text, sttOpts);
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        audioWarning = out.audioSynthesisWarning;
      }
      state.monologueDraftText = '';
      state.monologueOriginalSttText = null;
      state.monologueSttSuggestions = [];
      state.monologueChunkWarnings = [];
      state.liveRollingSpeaker = '';
      state.liveRollingText = '';
      void refreshDeveloperInspection(true);
      if (audioWarning) {
        showToast(audioWarning, 'WARN');
      } else {
        showToast(
          isCorrectionSave
            ? 'Corrected speech saved — only this final version will reach the Judge.'
            : 'Speech entered into the Record (tagged as Advocacy).',
          'SUCCESS'
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not record speech', 'WARN');
    } finally {
      state.loadingMessage = null;
      render();
    }
  };

  const btnDeliverSpeech = document.getElementById('btn-deliver-closing');
  if (btnDeliverSpeech) {
    btnDeliverSpeech.onclick = () => void saveOrDeliverMonologueSpeech(false);
  }

  const btnSaveCorrectedMono = document.getElementById('btn-save-corrected-monologue');
  if (btnSaveCorrectedMono) {
    btnSaveCorrectedMono.onclick = () => void saveOrDeliverMonologueSpeech(true);
  }

  const btnProceedCrown = document.getElementById('btn-proceed-crown-case');
  if (btnProceedCrown) {
    btnProceedCrown.onclick = () => {
      openPhaseEndConfirmModal({
        kind: 'ADVANCE_TO_CROWN_CASE',
        title: 'Proceed to Witness Examinations?',
        body: 'Opening speeches are complete. Confirm advancing to the Crown Case-in-Chief.',
      });
    };
  }

  // STT Typo Correction Modal
  document.querySelectorAll<HTMLElement>('[data-fix-stt]').forEach((b) => {
    b.onclick = () => {
      const uid = b.dataset.fixStt!;
      const allUtts = [
        ...c.courtTranscript,
        ...c.interviews.flatMap((i) => i.utterances),
      ];
      const found = allUtts.find((u) => u.utteranceId === uid);
      if (!found) return;
      state.modalTargetUtteranceId = uid;
      state.modalSttDraft = found.text;
      state.activeModal = 'FIX_STT_TYPO';
      render();
    };
  });

  const formFixStt = document.getElementById('form-fix-stt') as HTMLFormElement | null;
  if (formFixStt && state.modalTargetUtteranceId) {
    formFixStt.onsubmit = async (e) => {
      e.preventDefault();
      const txt = (document.getElementById('input-stt-fix') as HTMLTextAreaElement).value;
      try {
        const out = await apiClient.correctTranscriptTypo(
          c.caseId,
          state.modalTargetUtteranceId!,
          txt
        );
        state.currentCase = out.caseData;
        state.monologueDraftText = '';
        state.activeModal = null;
        void refreshDeveloperInspection(true);
        showToast('Speech-recognition correction saved.', 'SUCCESS');
        render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Correction rejected', 'WARN');
      }
    };
  }

  // Notebook Tab Actions
  const btnSaveNb = document.getElementById('btn-save-notebook');
  if (btnSaveNb) {
    btnSaveNb.onclick = async () => {
      const caseTheorySummary = (document.getElementById('nb-theory') as HTMLTextAreaElement).value;
      const closingPrepNotes = (document.getElementById('nb-closing') as HTMLTextAreaElement).value;
      const r = await apiClient.saveNotebook(c.caseId, {
        caseTheorySummary,
        closingPrepNotes,
      });
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      showToast('Private Notebook saved.', 'SUCCESS');
      render();
    };
  }

  const formTl = document.getElementById('form-add-timeline') as HTMLFormElement | null;
  if (formTl) {
    formTl.onsubmit = async (e) => {
      e.preventDefault();
      const inWorldTime = (document.getElementById('tl-time') as HTMLInputElement).value.trim();
      const description = (document.getElementById('tl-desc') as HTMLInputElement).value.trim();
      if (!inWorldTime || !description) return;
      const nextTl = [
        ...c.notebook.timelineEntries,
        {
          entryId: `tl_${Date.now()}`,
          inWorldTime,
          description,
          linkedEvidenceIds: [],
          disputed: false,
        },
      ];
      const r = await apiClient.saveNotebook(c.caseId, { timelineEntries: nextTl });
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-del-tl]').forEach((b) => {
    b.onclick = async () => {
      const nextTl = c.notebook.timelineEntries.filter((t) => t.entryId !== b.dataset.delTl);
      const r = await apiClient.saveNotebook(c.caseId, { timelineEntries: nextTl });
      state.currentCase = r.caseData;
      render();
    };
  });

  // Stage Transitions, Verdict & Sealed Truth Reveal
  const conveneHandler = async () => {
    await audioCtrl.stopLiveCharacterCall();
    state.loadingMessage = 'Convening High Court of Assize…';
    render();
    try {
      const r = await apiClient.advanceStage(c.caseId, 'TRIAL_OPENING');
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      state.liveRollingSpeaker = '';
      state.liveRollingText = '';
      state.activeTab = 'SPEAK';
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not convene trial', 'WARN');
    } finally {
      state.loadingMessage = null;
      render();
    }
  };

  const btnConvene = document.getElementById('btn-convene-court');
  const btnHeaderConvene = document.getElementById('btn-header-convene');
  if (btnConvene) btnConvene.onclick = conveneHandler;
  if (btnHeaderConvene) btnHeaderConvene.onclick = conveneHandler;

  document.querySelectorAll<HTMLElement>('[data-goto-stage]').forEach((b) => {
    b.onclick = async () => {
      await audioCtrl.stopLiveCharacterCall();
      const target = b.dataset.gotoStage as ProceduralStage;
      const r = await apiClient.advanceStage(c.caseId, target);
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      state.liveRollingSpeaker = '';
      state.liveRollingText = '';
      state.activeTab = 'SPEAK';
      render();
    };
  });

  const requestVerdictHandler = async () => {
    // Item #2 & #42: Before sending the closed record to the Judge, check if the player pasted or edited
    // corrected Closing text into `#textarea-monologue` (or `state.monologueDraftText`) without tapping Save first!
    const ta = document.getElementById('textarea-monologue') as HTMLTextAreaElement | null;
    const candidateClosing = (
      ta ? ta.value : state.monologueDraftText
    ).trim();
    const savedClosing = (c.playerClosingTranscript || '').trim();

    await audioCtrl.stopLiveCharacterCall();
    audioCtrl.stopRecordedClip();
    audioCtrl.startJudgeRetiringSfx();
    state.loadingMessage =
      'All rise — Presiding Judge retiring for blind deliberation on the Closed Court Record…';
    render();
    try {
      if (
        c.currentStage === 'TRIAL_CLOSING' &&
        candidateClosing.length >= 10 &&
        candidateClosing !== savedClosing
      ) {
        const synced = await apiClient.submitClosing(c.caseId, candidateClosing);
        state.currentCase = synced.caseData;
        state.guidedPrompt = synced.guidedPrompt;
        state.monologueDraftText = '';
      }
      const out = await apiClient.requestVerdict(c.caseId);
      state.currentCase = out.caseData;
      state.guidedPrompt = out.guidedPrompt;
      state.verdictOutcomeRevealedByCase[c.caseId] = false;
      state.liveRollingSpeaker = out.verdict.presidingJudgeName;
      state.liveRollingText = 'Delivering reasons for judgment…';
      state.activeTab = 'DOCKET';
      void refreshDeveloperInspection(true);

      // Section A (#7): Three oak knocks + courtroom hush before judicial speech begins (never over speech!)
      await audioCtrl.playJudgeReturningSfx();
      state.loadingMessage = null;
      render();

      if (out.audioSynthesisWarning) {
        showToast(
          `Written judgment locked. ${out.audioSynthesisWarning}`,
          'WARN'
        );
      } else {
        showToast(
          `${out.verdict.presidingJudgeName} has returned to deliver judgment.`,
          'SUCCESS'
        );
        if (out.verdict.spokenAudioUrl && !audioCtrl.mix.quietMode) {
          void audioCtrl.playRecordedClipUrl(out.verdict.spokenAudioUrl, {
            bypassQuietMode: false,
            onStateChange: () => {
              if (!audioCtrl.isClipPlaying && !isVerdictOutcomeRevealed(c)) {
                markVerdictOutcomeRevealed(c.caseId);
              }
              render();
            },
          });
        }
      }
    } catch (err) {
      audioCtrl.stopRetiringDeliberationSfx();
      showToast(
        err instanceof Error
          ? err.message
          : 'Judicial deliberation paused — retry when Judge service is available.',
        'WARN'
      );
      state.loadingMessage = null;
      render();
    }
  };

  const revealVerdictOutcomeNow = () => {
    audioCtrl.stopRetiringDeliberationSfx();
    markVerdictOutcomeRevealed(c.caseId);
    render();
  };
  const btnSkipVerdict = document.getElementById('btn-skip-to-final-verdict');
  const btnRevealVerdictNow = document.getElementById('btn-reveal-verdict-now');
  if (btnSkipVerdict) btnSkipVerdict.onclick = revealVerdictOutcomeNow;
  if (btnRevealVerdictNow) btnRevealVerdictNow.onclick = revealVerdictOutcomeNow;

  const verdictAudioEl = document.querySelector<HTMLAudioElement>(
    'audio[data-preserve-audio="judicial-verdict"]'
  );
  if (verdictAudioEl && c.verdict && !isVerdictOutcomeRevealed(c)) {
    verdictAudioEl.ontimeupdate = () => {
      if (
        Number.isFinite(verdictAudioEl.duration) &&
        verdictAudioEl.duration > 4 &&
        verdictAudioEl.currentTime >= verdictAudioEl.duration - 3.5 &&
        !isVerdictOutcomeRevealed(c)
      ) {
        markVerdictOutcomeRevealed(c.caseId);
        render();
      }
    };
    verdictAudioEl.onended = () => {
      if (!isVerdictOutcomeRevealed(c)) {
        markVerdictOutcomeRevealed(c.caseId);
        render();
      }
    };
  }

  const btnVerdict1 = document.getElementById('btn-request-verdict');
  const btnVerdict2 = document.getElementById('btn-request-verdict-docket');
  if (btnVerdict1) btnVerdict1.onclick = requestVerdictHandler;
  if (btnVerdict2) btnVerdict2.onclick = requestVerdictHandler;

  const btnUnseal = document.getElementById('btn-unseal-truth');
  if (btnUnseal) {
    btnUnseal.onclick = async () => {
      state.waxSealCracking = true;
      audioCtrl.playUiChime('SEAL');
      render();
      await new Promise((r) => setTimeout(r, 520));
      state.loadingMessage = 'Unsealing what really happened & reviewing the trial…';
      render();
      try {
        const out = await apiClient.unsealTruthReveal(c.caseId);
        state.postVerdictReveal = out.reveal;
        state.currentCase = out.caseData;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not unseal the full case record yet', 'WARN');
      } finally {
        state.waxSealCracking = false;
        state.loadingMessage = null;
        render();
      }
    };
  }

  const btnPostNew = document.getElementById('btn-postgame-new-case');
  if (btnPostNew) {
    btnPostNew.onclick = async () => {
      state.loadingMessage = 'Preparing Next Case Brief…';
      render();
      try {
        const job = await apiClient.startNewGame({ forceGuidedTutorial: false });
        state.activeJob = job;
        state.currentCase = null;
        state.postVerdictReveal = null;
        window.location.hash = '';
        state.view = 'COMPILING';
        startJobPolling(job.jobId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not start next case', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  document.querySelectorAll<HTMLButtonElement>('[data-clarify-evidence]').forEach((btn) => {
    btn.onclick = async () => {
      const evidenceId = btn.dataset.clarifyEvidence;
      const choice = btn.dataset.clarifyChoice as 'HELD_BACK_ON_PURPOSE' | 'MISSED' | undefined;
      if (!evidenceId || !choice) return;
      btn.disabled = true;
      try {
        const r = await apiClient.submitScoringClarifications(c.caseId, { [evidenceId]: choice });
        state.currentCase = r.caseData;
        state.postVerdictReveal = r.reveal;
        showToast(
          choice === 'HELD_BACK_ON_PURPOSE'
            ? `${evidenceId} recorded as held back on purpose (no penalty). Score updated.`
            : `${evidenceId} recorded as missed. Score updated.`
        );
        render();
      } catch (err) {
        btn.disabled = false;
        showToast(err instanceof Error ? err.message : 'Could not update clarification', 'WARN');
      }
    };
  });

  // Referee Consultations & Procedural Help
  const btnTutOpt = document.getElementById('btn-toggle-tutorial-opt');
  if (btnTutOpt) {
    btnTutOpt.onclick = async () => {
      const r = await apiClient.setTutorialOptOut(c.caseId, !c.hints.tutorialOptedOut);
      state.currentCase = r.caseData;
      state.guidedPrompt = r.guidedPrompt;
      render();
    };
  }

  const formConsult = document.getElementById('form-referee-consult') as HTMLFormElement | null;
  if (formConsult) {
    formConsult.onsubmit = async (e) => {
      e.preventDefault();
      const submitter = (e as SubmitEvent).submitter as HTMLElement | null;
      const mode =
        (submitter?.dataset.consultMode as
          | 'START_NEW_TOPIC'
          | 'CLARIFY_ACTIVE_TOPIC'
          | 'GUIDED_TUTORIAL') || 'START_NEW_TOPIC';
      const q = (document.getElementById('input-consult-q') as HTMLTextAreaElement).value.trim();
      if (!q) return;

      if (mode === 'START_NEW_TOPIC' && (!c.isGuidedTutorial || c.hints.tutorialOptedOut)) {
        state.pendingConsultationQuestion = q;
        state.activeModal = 'CONFIRM_CONSULTATION';
        render();
        return;
      }

      state.loadingMessage = 'Consulting Senior Clerk Referee…';
      render();
      try {
        const out = await apiClient.consultReferee(c.caseId, {
          mode,
          confirmedSpend: false,
          question: q,
        });
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        void refreshDeveloperInspection(true);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Consultation error', 'WARN');
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const btnConfirmSpend = document.getElementById('btn-confirm-spend-consult');
  if (btnConfirmSpend && state.pendingConsultationQuestion) {
    btnConfirmSpend.onclick = async () => {
      const q = state.pendingConsultationQuestion!;
      state.activeModal = null;
      state.loadingMessage = 'Deducting 1 Consultation & analyzing disclosed files…';
      render();
      try {
        const out = await apiClient.consultReferee(c.caseId, {
          mode: 'START_NEW_TOPIC',
          confirmedSpend: true,
          question: q,
        });
        state.currentCase = out.caseData;
        state.guidedPrompt = out.guidedPrompt;
        state.pendingConsultationQuestion = undefined;
        void refreshDeveloperInspection(true);
        showToast(
          `Consultation recorded (${out.remainingConsultations} remaining).`,
          'SUCCESS'
        );
      } catch (err) {
        showToast(
          err instanceof Error ? `${err.message} (No consultation deducted)` : 'Failed',
          'WARN'
        );
      } finally {
        state.loadingMessage = null;
        render();
      }
    };
  }

  const formProc = document.getElementById('form-procedural-help') as HTMLFormElement | null;
  if (formProc) {
    formProc.onsubmit = async (e) => {
      e.preventDefault();
      const q = (document.getElementById('input-proc-q') as HTMLInputElement).value.trim();
      if (!q) return;
      const out = await apiClient.askProceduralHelp(c.caseId, q);
      state.proceduralHelpReply = out.replyText;
      render();
    };
  }
}

window.addEventListener('pagehide', () => {
  void audioCtrl.stopLiveCharacterCall();
});

window.addEventListener('hashchange', () => {
  if (!state.passcodeUnlocked) return;
  const hashMatch = window.location.hash.match(/case=([a-zA-Z0-9_-]+)/);
  if (hashMatch?.[1] && state.currentCase?.caseId !== hashMatch[1]) {
    void openCaseById(hashMatch[1]);
  }
});

void bootstrap();
