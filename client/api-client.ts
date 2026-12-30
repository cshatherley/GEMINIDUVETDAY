/**
 * THE RECORD STANDS — Typed Same-Origin REST Client
 *
 * Persists issued X-Court-Session token for mobile tab recovery and forwards
 * optional Chambers Passcode without ever storing case secrets in localStorage.
 */

import type {
  AdvocateRole,
  LegalRuleSummary,
  ObjectionGround,
  ProceduralStage,
} from '../src/shared/rules.js';
import type {
  CaseHistoryEntryPublic,
  CasePublic,
  PlayerAccountSummaryPublic,
  PostVerdictRevealPublic,
  SpeechChunkGapWarning,
  SpeechMishearingSuggestion,
  ThinkingProvider,
  UmpireJobStatusPublic,
  VerdictLockedPublic,
  VoiceReasoningEngine,
} from '../src/shared/types.js';

import type {
  AdminRuntimeSettingsPublic,
  DeveloperCaseInspectionBundle,
  DetailedUsageTelemetry,
} from '../src/shared/dev-types.js';

const SESSION_TOKEN_KEY = 'trs_session_token_v1';
const PASSCODE_SESSION_KEY = 'trs_passcode_v1';
const ENGINE_MODE_KEY = 'trs_engine_mode_v1';
const DEV_TOKEN_SESSION_KEY = 'trs_dev_token_v1';

export function getSavedDevToken(): string {
  try {
    return sessionStorage.getItem(DEV_TOKEN_SESSION_KEY) || '';
  } catch {
    return '';
  }
}

export function setSavedDevToken(token: string): void {
  try {
    if (token) {
      sessionStorage.setItem(DEV_TOKEN_SESSION_KEY, token);
    } else {
      sessionStorage.removeItem(DEV_TOKEN_SESSION_KEY);
    }
  } catch {
    // ignore
  }
}

export function hasExplicitSavedEngineMode(): boolean {
  try {
    const v = localStorage.getItem(ENGINE_MODE_KEY);
    return v === 'FISH_CLAUDE' || v === 'OPENAI_LIVE';
  } catch {
    return false;
  }
}

export function getSavedEngineMode(): VoiceReasoningEngine {
  try {
    const v = localStorage.getItem(ENGINE_MODE_KEY);
    if (v === 'OPENAI_LIVE' || v === 'FISH_CLAUDE') return v;
  } catch {
    // ignore
  }
  return 'FISH_CLAUDE';
}

export function setSavedEngineMode(mode: VoiceReasoningEngine): void {
  try {
    localStorage.setItem(ENGINE_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function getSavedSessionToken(): string {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY) || localStorage.getItem(SESSION_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setSavedSessionToken(token: string): void {
  try {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    localStorage.setItem(SESSION_TOKEN_KEY, token);
  } catch {
    // ignore private browsing quota errors
  }
}

export function getSavedPasscode(): string {
  try {
    return sessionStorage.getItem(PASSCODE_SESSION_KEY) || '';
  } catch {
    return '';
  }
}

export function setSavedPasscode(code: string): void {
  try {
    sessionStorage.setItem(PASSCODE_SESSION_KEY, code);
  } catch {
    // ignore
  }
}

export class ApiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ApiHttpError';
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const tok = getSavedSessionToken();
  if (tok) headers.set('X-Court-Session', tok);
  const pc = getSavedPasscode();
  if (pc) headers.set('X-Court-Passcode', pc);
  const devTok = getSavedDevToken();
  if (devTok) headers.set('X-Court-Dev-Token', devTok);
  headers.set('X-Court-Engine', getSavedEngineMode());

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  const issued = res.headers.get('X-Court-Session-Issued');
  if (issued) {
    setSavedSessionToken(issued);
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiHttpError(
      res.status,
      String(data.error || 'HTTP_ERROR'),
      String(data.message || `Request failed (${res.status})`)
    );
  }
  return data as T;
}

export interface GuidedPromptInfo {
  stepTitle: string;
  guidanceText: string;
  suggestedNextAction: string;
}

export interface VaultRotationStatusPublic {
  lastUpdatedAt: string | null;
  rotatedProviders: Record<string, string>;
  spendBaselineStartedAt: string | null;
}

export interface SessionUsageSummaryPublic {
  totalEstimatedCostUsd: number;
  callCount: number;
  baselineStartedAt?: string | null;
  sinceBaselineCostUsd?: number;
  sinceBaselineCallCount?: number;
  byProvider: Record<string, { calls: number; costUsd: number }>;
}

export const apiClient = {
  getHealth() {
    return requestJson<{
      ok: boolean;
      title: string;
      jurisdiction: string;
      passcodeRequired: boolean;
      defaultEngine?: VoiceReasoningEngine;
      providers: Record<string, { configured: boolean; pinnedModel?: string; notes?: string }>;
    }>('/api/health');
  },

  getSession() {
    return requestJson<{
      playerId: string;
      authMode: string;
      account?: PlayerAccountSummaryPublic;
      developerAuthorized?: boolean;
      defaultEngine?: VoiceReasoningEngine;
      providers: Record<string, { configured: boolean; pinnedModel?: string; notes?: string }>;
      vaultStatus?: VaultRotationStatusPublic;
      rules: LegalRuleSummary[];
      activeJob: UmpireJobStatusPublic | null;
      history: CaseHistoryEntryPublic[];
      usage: SessionUsageSummaryPublic;
    }>('/api/session');
  },

  signInCounselAccount(params: {
    handle: string;
    passphrase: string;
    adoptCurrentBrowserCases?: boolean;
  }) {
    return requestJson<{
      ok: boolean;
      createdNew: boolean;
      sessionToken: string;
      account: PlayerAccountSummaryPublic;
      activeJob: UmpireJobStatusPublic | null;
      history: CaseHistoryEntryPublic[];
    }>('/api/account/signin', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  signOutCounselAccount() {
    return requestJson<{
      ok: boolean;
      sessionToken: string;
      account: PlayerAccountSummaryPublic;
      activeJob: UmpireJobStatusPublic | null;
      history: CaseHistoryEntryPublic[];
    }>('/api/account/signout', {
      method: 'POST',
    });
  },

  recoverCaseByReference(referenceCode: string) {
    return requestJson<{
      ok: boolean;
      caseReferenceCode: string;
      caseData: CasePublic;
      history: CaseHistoryEntryPublic[];
      guidedPrompt: GuidedPromptInfo | null;
    }>('/api/cases/recover-by-reference', {
      method: 'POST',
      body: JSON.stringify({ referenceCode }),
    });
  },

  configureVault(params: {
    envText?: string;
    resetSpendBaseline?: boolean;
    verifyKeys?: boolean;
    keys?: {
      FISH_API_KEY?: string;
      OPENAI_API_KEY?: string;
      ANTHROPIC_API_KEY?: string;
      TALKINGAVATAR_API_KEY?: string;
      QWEN_API_KEY?: string;
      DEVELOPER_ACCESS_CODE?: string;
    };
  }) {
    return requestJson<{
      ok: boolean;
      updatedProviders: string[];
      verificationResults?: Record<string, { ok: boolean; detail: string }>;
      vaultStatus?: VaultRotationStatusPublic;
      usage?: SessionUsageSummaryPublic;
      providers: Record<string, { configured: boolean; pinnedModel?: string; notes?: string }>;
    }>('/api/vault/configure', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  resetUsageBaseline() {
    return requestJson<{
      ok: boolean;
      baselineStartedAt: string;
      usage: SessionUsageSummaryPublic;
      vaultStatus: VaultRotationStatusPublic;
    }>('/api/vault/reset-usage-baseline', {
      method: 'POST',
    });
  },

  unlockDeveloperMode(developerAccessCode: string) {
    return requestJson<{
      ok: boolean;
      developerAuthorized: boolean;
      devSessionToken: string;
    }>('/api/dev/unlock', {
      method: 'POST',
      body: JSON.stringify({ developerAccessCode }),
    });
  },

  lockDeveloperMode() {
    return requestJson<{ ok: boolean; developerAuthorized: boolean }>('/api/dev/lock', {
      method: 'POST',
    });
  },

  inspectCaseAsDeveloper(caseId: string) {
    return requestJson<{ inspection: DeveloperCaseInspectionBundle }>(
      `/api/dev/cases/${encodeURIComponent(caseId)}/inspect`
    );
  },

  getDeveloperUsage(caseId?: string) {
    const q = caseId ? `?caseId=${encodeURIComponent(caseId)}` : '';
    return requestJson<{ usageTelemetry: DetailedUsageTelemetry }>(`/api/dev/usage${q}`);
  },

  getAdminSettings() {
    return requestJson<{ adminSettings: AdminRuntimeSettingsPublic }>('/api/dev/admin-settings');
  },

  saveAdminSettings(params: {
    defaultThinkingProvider?: ThinkingProvider;
    dailySpendLimitUsd?: number;
  }) {
    return requestJson<{ ok: boolean; adminSettings: AdminRuntimeSettingsPublic }>(
      '/api/dev/admin-settings',
      {
        method: 'POST',
        body: JSON.stringify(params),
      }
    );
  },

  startNewGame(params?: {
    requestedRole?: AdvocateRole;
    difficulty?: CasePublic['difficulty'];
    crimeCategory?: CasePublic['crimeCategory'];
    forceGuidedTutorial?: boolean;
  }) {
    return requestJson<UmpireJobStatusPublic>('/api/umpire/new-game', {
      method: 'POST',
      body: JSON.stringify(params || {}),
    });
  },

  getJobStatus(jobId: string) {
    return requestJson<UmpireJobStatusPublic>(`/api/umpire/jobs/${encodeURIComponent(jobId)}`);
  },

  cancelJob(jobId: string) {
    return requestJson<UmpireJobStatusPublic>(
      `/api/umpire/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' }
    );
  },

  retryJob(jobId: string) {
    return requestJson<UmpireJobStatusPublic>(
      `/api/umpire/jobs/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST' }
    );
  },

  createReplay(caseId: string, switchRoleTo?: AdvocateRole) {
    return requestJson<CasePublic>(`/api/cases/${encodeURIComponent(caseId)}/replay`, {
      method: 'POST',
      body: JSON.stringify({ switchRoleTo }),
    });
  },

  getCase(caseId: string) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}`
    );
  },

  markRead(caseId: string, evidenceId: string) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/dossier/${encodeURIComponent(evidenceId)}/read`,
      { method: 'POST' }
    );
  },

  toggleBookmark(caseId: string, evidenceId: string) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/dossier/${encodeURIComponent(evidenceId)}/bookmark`,
      { method: 'POST' }
    );
  },

  saveNotebook(caseId: string, patch: Partial<CasePublic['notebook']>) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/notebook`,
      { method: 'PUT', body: JSON.stringify(patch) }
    );
  },

  setTutorialOptOut(caseId: string, optOut: boolean) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/tutorial-preference`,
      { method: 'POST', body: JSON.stringify({ optOut }) }
    );
  },

  consultReferee(
    caseId: string,
    params: {
      mode: 'START_NEW_TOPIC' | 'CLARIFY_ACTIVE_TOPIC' | 'GUIDED_TUTORIAL';
      confirmedSpend: boolean;
      question: string;
    }
  ) {
    return requestJson<{
      replyText: string;
      remainingConsultations: number;
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/consult`, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  precheckClerkRequest(caseId: string, query: string) {
    return requestJson<{
      matchedLead?: CasePublic['investigativeLeads'] extends Array<infer T> ? T : never;
      didYouMeanPrompt?: string;
      askAgainForFree: boolean;
      canProceedDirectly: boolean;
      neutralMessage: string;
    }>(`/api/cases/${encodeURIComponent(caseId)}/clerk-request/precheck`, {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  },

  submitClerkRequest(
    caseId: string,
    params: { leadId?: string; somethingElseQuery?: string; playerReason: string }
  ) {
    return requestJson<{
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
      refunded: boolean;
      requestRecord: NonNullable<CasePublic['clerkRequests']>[number];
    }>(`/api/cases/${encodeURIComponent(caseId)}/clerk-request`, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  raisePointOfOrder(caseId: string, submission: string) {
    return requestJson<{
      rulingText: string;
      raisedUtteranceId: string;
      ruledUtteranceId: string;
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/point-of-order`, {
      method: 'POST',
      body: JSON.stringify({ submission }),
    });
  },

  askProceduralHelp(caseId: string, question: string) {
    return requestJson<{ replyText: string }>(
      `/api/cases/${encodeURIComponent(caseId)}/procedural-help`,
      { method: 'POST', body: JSON.stringify({ question }) }
    );
  },

  advanceStage(caseId: string, targetStage: ProceduralStage, opts?: { skipTts?: boolean }) {
    return requestJson<{
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
      audioSynthesisWarning?: string;
    }>(`/api/cases/${encodeURIComponent(caseId)}/stage`, {
      method: 'POST',
      body: JSON.stringify({ targetStage, skipTts: Boolean(opts?.skipTts) }),
    });
  },

  submitOpening(
    caseId: string,
    transcript: string,
    opts?: { skipTts?: boolean; originalSttText?: string }
  ) {
    return requestJson<{
      caseData: CasePublic;
      playerUtteranceId: string;
      guidedPrompt: GuidedPromptInfo | null;
      audioSynthesisWarning?: string;
    }>(`/api/cases/${encodeURIComponent(caseId)}/opening`, {
      method: 'POST',
      body: JSON.stringify({
        transcript,
        skipTts: Boolean(opts?.skipTts),
        ...(opts?.originalSttText ? { originalSttText: opts.originalSttText } : {}),
      }),
    });
  },

  callWitness(caseId: string, characterId: string) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/call-witness`,
      { method: 'POST', body: JSON.stringify({ characterId }) }
    );
  },

  opponentTrialStep(
    caseId: string,
    opts?: { skipTts?: boolean; advancePastOpening?: boolean }
  ) {
    return requestJson<{
      caseData: CasePublic;
      stepType:
        | 'CROWN_OPENING_PRESENTED'
        | 'WITNESS_CALLED_AND_QUESTIONED'
        | 'EXAMINATION_QUESTION_AND_ANSWER'
        | 'EXAMINATION_PHASE_CONCLUDED'
        | 'OPPONENT_CASE_RESTED';
      audioClips: Array<{ speakerName: string; role: string; url: string }>;
      opponentQuestionUtteranceId?: string;
      witnessAnswerUtteranceId?: string;
      tenderedEvidenceId?: string;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/opponent-trial-step`, {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    });
  },

  concludeExamPhase(caseId: string, confirmed: boolean) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/conclude-exam-phase`,
      {
        method: 'POST',
        body: JSON.stringify({ confirmed }),
      }
    );
  },

  restCase(
    caseId: string,
    opts: { confirmed: boolean; confirmZeroWitnesses?: boolean; skipTts?: boolean }
  ) {
    return requestJson<{ caseData: CasePublic; guidedPrompt: GuidedPromptInfo | null }>(
      `/api/cases/${encodeURIComponent(caseId)}/rest-case`,
      {
        method: 'POST',
        body: JSON.stringify(opts),
      }
    );
  },

  showExhibitInCourt(
    caseId: string,
    params: { characterId: string; evidenceId: string }
  ) {
    return requestJson<{
      caseData: CasePublic;
      shownEvidenceId: string;
      shownExhibitTitle: string;
      shownToWitnessName: string;
    }>(`/api/cases/${encodeURIComponent(caseId)}/show-exhibit-court`, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  triggerOpponentCross(caseId: string) {
    return requestJson<{
      caseData: CasePublic;
      audioClips?: Array<{ speakerName: string; role: string; url: string }>;
      opponentQuestionUtteranceId?: string;
      witnessAnswerUtteranceId?: string;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/opponent-cross`, {
      method: 'POST',
    });
  },

  raiseObjection(
    caseId: string,
    params: {
      ground: ObjectionGround;
      argument: string;
      targetUtteranceId?: string;
      targetEvidenceId?: string;
    }
  ) {
    return requestJson<{
      ruling: { ruling: 'SUSTAINED' | 'OVERRULED'; explanation: string };
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/object`, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  tenderExhibit(
    caseId: string,
    evidenceId: string,
    foundationArgument: string,
    alsoShowToActiveWitness?: boolean
  ) {
    return requestJson<{
      exhibit: CasePublic['dossier'][number];
      challengedByOpponent: { ground: string; argument: string } | null;
      shownToActiveWitness?: boolean;
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/tender-exhibit`, {
      method: 'POST',
      body: JSON.stringify({ evidenceId, foundationArgument, alsoShowToActiveWitness }),
    });
  },

  askTextFallback(
    caseId: string,
    params: { characterId: string; questionText: string; shownEvidenceId?: string }
  ) {
    return requestJson<{
      replyText: string;
      objectionRuling?: {
        raisedBy: string;
        ground: string;
        argument: string;
        ruling: 'SUSTAINED' | 'OVERRULED';
        explanation: string;
      };
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
    }>(`/api/cases/${encodeURIComponent(caseId)}/ask-text`, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  transcribeAudio(
    audioBase64: string,
    mimeType: string,
    caseId?: string,
    audioChunks?: Array<{ audioBase64: string; mimeType: string }>
  ) {
    return requestJson<{
      text: string;
      rawOriginalText?: string;
      suggestions?: SpeechMishearingSuggestion[];
      chunkWarnings?: SpeechChunkGapWarning[];
      chunkCount?: number;
      totalDurationSec?: number;
      keytermsUsedCount?: number;
    }>('/api/transcribe', {
      method: 'POST',
      body: JSON.stringify({ audioBase64, mimeType, caseId, audioChunks }),
    });
  },

  submitClosing(
    caseId: string,
    transcript: string,
    opts?: { skipTts?: boolean; originalSttText?: string }
  ) {
    return requestJson<{
      playerClosingUtteranceId: string;
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
      audioSynthesisWarning?: string;
    }>(`/api/cases/${encodeURIComponent(caseId)}/closing`, {
      method: 'POST',
      body: JSON.stringify({
        transcript,
        ...(opts?.skipTts !== undefined ? { skipTts: Boolean(opts.skipTts) } : {}),
        ...(opts?.originalSttText ? { originalSttText: opts.originalSttText } : {}),
      }),
    });
  },

  correctTranscriptTypo(caseId: string, utteranceId: string, correctedText: string) {
    return requestJson<{ caseData: CasePublic }>(
      `/api/cases/${encodeURIComponent(caseId)}/transcript/${encodeURIComponent(utteranceId)}`,
      { method: 'PATCH', body: JSON.stringify({ correctedText }) }
    );
  },

  requestVerdict(caseId: string) {
    return requestJson<{
      verdict: VerdictLockedPublic;
      caseData: CasePublic;
      guidedPrompt: GuidedPromptInfo | null;
      audioSynthesisWarning?: string;
    }>(`/api/cases/${encodeURIComponent(caseId)}/verdict`, {
      method: 'POST',
    });
  },

  retrySpeechAudio(
    caseId: string,
    target: 'VERDICT' | 'OPPONENT_CLOSING' | 'OPPONENT_OPENING'
  ) {
    return requestJson<{
      ok: boolean;
      target: 'VERDICT' | 'OPPONENT_CLOSING' | 'OPPONENT_OPENING';
      audioUrl?: string;
      audioSynthesisWarning?: string;
      verdict?: VerdictLockedPublic;
      caseData: CasePublic;
    }>(`/api/cases/${encodeURIComponent(caseId)}/retry-speech-audio`, {
      method: 'POST',
      body: JSON.stringify({ target }),
    });
  },

  unsealTruthReveal(caseId: string) {
    return requestJson<{
      reveal: PostVerdictRevealPublic;
      caseData: CasePublic;
    }>(`/api/cases/${encodeURIComponent(caseId)}/reveal`);
  },

  submitScoringClarifications(
    caseId: string,
    clarifications: Record<string, 'HELD_BACK_ON_PURPOSE' | 'MISSED'>
  ) {
    return requestJson<{
      reveal: PostVerdictRevealPublic;
      caseData: CasePublic;
    }>(`/api/cases/${encodeURIComponent(caseId)}/scoring-clarifications`, {
      method: 'POST',
      body: JSON.stringify({ clarifications }),
    });
  },
};
