/**
 * THE RECORD STANDS — Mobile-First Audio, Live Voice, TalkingAvatar & Ambience Engine
 *
 * - Captures Android/Desktop microphone with echoCancellation + noiseSuppression
 *   and converts cleanly to 24 kHz 16-bit mono PCM chunks for `gpt-live-1.1`.
 * - Plays 24 kHz PCM16 voice chunks gaplessly when in Audio-Only / Portrait Fallback mode,
 *   with instant buffer flush on barge-in interruption.
 * - Integrates `@talkingavatar/sdk/live` (`LiveAvatarView`) inline `832x468` WebRTC video
 *   without forcing fullscreen or blocking the evidence drawer.
 * - Provides `MediaRecorder` + browser SpeechRecognition preview for spoken Opening/Closing
 *   monologues transcribed verbatim via `/api/transcribe` (`gpt-4o-transcribe`).
 * - Synthesizes subtle procedural Chambers/Courtroom room tone that auto-ducks during speech
 *   and obeys individual Voice, Ambience, and Quiet Mode controls.
 */

import { LiveAvatarView } from '@talkingavatar/sdk/live';
import {
  getSavedEngineMode,
  getSavedPasscode,
  getSavedSessionToken,
} from './api-client.js';

export interface AudioMixSettings {
  quietMode: boolean;
  voiceVolume: number; // 0..1
  ambienceVolume: number; // 0..1
  sfxVolume: number; // 0..1 (separate SFX volume, #7 / #21)
  sfxMuted: boolean; // separate SFX mute toggle (#7 / #21)
  uiCuesEnabled: boolean;
}

export type CourtroomSfxKind =
  | 'OBJECTION'
  | 'RULING'
  | 'EXHIBIT'
  | 'PAGE_TURN'
  | 'WAX_SEAL';

const SFX_STORAGE_KEY = 'trs_sfx_settings_v1';

function loadSavedSfxSettings(): { sfxVolume: number; sfxMuted: boolean } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { sfxVolume: 0.62, sfxMuted: false };
    }
    const raw = window.localStorage.getItem(SFX_STORAGE_KEY);
    if (!raw) return { sfxVolume: 0.62, sfxMuted: false };
    const parsed = JSON.parse(raw) as { sfxVolume?: unknown; sfxMuted?: unknown };
    const vol =
      typeof parsed.sfxVolume === 'number' && Number.isFinite(parsed.sfxVolume)
        ? Math.max(0, Math.min(1, parsed.sfxVolume))
        : 0.62;
    return { sfxVolume: vol, sfxMuted: Boolean(parsed.sfxMuted) };
  } catch {
    return { sfxVolume: 0.62, sfxMuted: false };
  }
}

function saveSfxSettings(sfxVolume: number, sfxMuted: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        SFX_STORAGE_KEY,
        JSON.stringify({ sfxVolume: Number(sfxVolume.toFixed(2)), sfxMuted })
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

function floatTo24kPcm16Base64(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 24000;
  let samples: Float32Array;
  if (inputSampleRate === targetRate) {
    samples = input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const outLength = Math.max(1, Math.floor(input.length / ratio));
    samples = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const srcIdx = i * ratio;
      const i0 = Math.floor(srcIdx);
      const i1 = Math.min(input.length - 1, i0 + 1);
      const frac = srcIdx - i0;
      samples[i] = input[i0]! * (1 - frac) + input[i1]! * frac;
    }
  }

  const pcm16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(b64: string): Float32Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(new ArrayBuffer(int16.length * 4));
  for (let i = 0; i < int16.length; i++) {
    out[i] = int16[i]! / 32768;
  }
  return out;
}

function downsampleFloatTo16kInt16(input: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000;
  if (inputSampleRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]!));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / targetRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    const sample = input[i0]! * (1 - frac) + input[i1]! * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function encodeInt16BlocksToWavBase64(blocks: Int16Array[], sampleRate = 16000): string {
  let totalSamples = 0;
  for (const b of blocks) totalSamples += b.length;
  const dataByteLen = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buf);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLen, true);

  let byteOffset = 44;
  for (const b of blocks) {
    for (let i = 0; i < b.length; i++) {
      view.setInt16(byteOffset, b[i]!, true);
      byteOffset += 2;
    }
  }

  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export class CourtAudioAndAvatarController {
  private audioCtx: AudioContext | null = null;
  private voiceGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceSource: AudioBufferSourceNode | null = null;

  private ws: WebSocket | null = null;
  private wsPingTimer: ReturnType<typeof setInterval> | null = null;
  private avatarConnectWatchdog: ReturnType<typeof setTimeout> | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micZeroGain: GainNode | null = null;
  private avatarView: LiveAvatarView | null = null;
  private activeAvatarContainerEl: HTMLElement | null = null;
  private activeStatusCallback: ((state: string, detail?: string) => void) | null = null;
  private activeLevelCallback: ((level: number) => void) | null = null;

  private sfxGain: GainNode | null = null;
  private retiringLoopTimer: ReturnType<typeof setInterval> | null = null;
  private retiringMurmurNode: AudioBufferSourceNode | null = null;
  private retiringMurmurGain: GainNode | null = null;

  private scheduledPlayTime = 0;
  private activePlaybackNodes: AudioBufferSourceNode[] = [];
  private reportedPlaybackActive = false;
  private clipQueueToken = 0;

  private initialSfx = loadSavedSfxSettings();

  public mix: AudioMixSettings = {
    quietMode: false,
    voiceVolume: 0.95,
    ambienceVolume: 0.16,
    sfxVolume: this.initialSfx.sfxVolume,
    sfxMuted: this.initialSfx.sfxMuted,
    uiCuesEnabled: true,
  };

  public micMuted = false;
  public pushToTalkMode = false;
  public pushToTalkHeld = false;
  public liveCallOpen = false;
  public avatarVideoEnabled = true;

  public ensureAudioUnlocked(): AudioContext {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new Ctx();
      this.voiceGain = this.audioCtx.createGain();
      this.voiceGain.gain.value = this.mix.quietMode ? 0 : this.mix.voiceVolume;
      this.voiceGain.connect(this.audioCtx.destination);

      this.ambienceGain = this.audioCtx.createGain();
      this.ambienceGain.gain.value = 0;
      this.ambienceGain.connect(this.audioCtx.destination);

      this.sfxGain = this.audioCtx.createGain();
      this.sfxGain.gain.value = this.mix.sfxMuted ? 0 : this.mix.sfxVolume;
      this.sfxGain.connect(this.audioCtx.destination);
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  public updateMix(patch: Partial<AudioMixSettings>): void {
    this.mix = { ...this.mix, ...patch };
    if (patch.sfxVolume !== undefined || patch.sfxMuted !== undefined) {
      saveSfxSettings(this.mix.sfxVolume, this.mix.sfxMuted);
    }
    if (this.voiceGain && this.audioCtx) {
      this.voiceGain.gain.setTargetAtTime(
        this.mix.quietMode ? 0 : this.mix.voiceVolume,
        this.audioCtx.currentTime,
        0.05
      );
    }
    if (this.ambienceGain && this.audioCtx) {
      const target =
        this.mix.quietMode || this.liveCallOpen ? 0.015 : this.mix.ambienceVolume;
      this.ambienceGain.gain.setTargetAtTime(
        this.mix.quietMode ? 0 : target,
        this.audioCtx.currentTime,
        0.2
      );
    }
    if (this.sfxGain && this.audioCtx) {
      const targetSfx = this.mix.sfxMuted ? 0 : this.mix.sfxVolume;
      this.sfxGain.gain.setTargetAtTime(targetSfx, this.audioCtx.currentTime, 0.04);
      if (this.mix.sfxMuted || this.mix.sfxVolume <= 0) {
        this.stopRetiringDeliberationSfx();
      }
    }
  }

  /**
   * Section A (#7): True whenever any recorded voice clip, live duplex witness reply,
   * or embedded `<audio>` element is speaking — guarantees sound effects NEVER play over speech!
   */
  public isAnySpeechCurrentlyActive(): boolean {
    if (
      this.isClipPlaying ||
      this.reportedPlaybackActive ||
      this.activePlaybackNodes.length > 0
    ) {
      return true;
    }
    if (typeof document !== 'undefined') {
      const els = document.querySelectorAll('audio');
      for (let i = 0; i < els.length; i += 1) {
        const a = els[i]!;
        if (!a.paused && !a.ended && a.currentTime > 0) {
          return true;
        }
      }
    }
    return false;
  }

  private canPlaySfxNow(): boolean {
    return (
      !this.mix.sfxMuted &&
      this.mix.sfxVolume > 0.005 &&
      !this.isAnySpeechCurrentlyActive()
    );
  }

  private createFilteredNoiseBurst(
    ctx: AudioContext,
    startTime: number,
    durationSec: number,
    filterType: BiquadFilterType,
    freqHz: number,
    q: number,
    peakGain: number
  ): void {
    if (!this.sfxGain) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      ch[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.setValueAtTime(freqHz, startTime);
    filt.Q.setValueAtTime(q, startTime);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, durationSec * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxGain);
    src.start(startTime);
    src.stop(startTime + durationSec + 0.01);
  }

  private createWoodImpulse(
    ctx: AudioContext,
    startTime: number,
    bodyHz: number,
    durationSec: number,
    peakGain: number
  ): void {
    if (!this.sfxGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(bodyHz * 1.45, startTime);
    osc.frequency.exponentialRampToValueAtTime(bodyHz, startTime + 0.045);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.01);

    // Subtle oak grain transient
    this.createFilteredNoiseBurst(ctx, startTime, Math.min(0.045, durationSec * 0.5), 'bandpass', bodyHz * 3.1, 2.4, peakGain * 0.55);
  }

  /**
   * Section A (#7): Authentic English Courtroom Foley (NO gavel — English judges never use gavels!).
   */
  public playCourtroomSfx(kind: CourtroomSfxKind): void {
    if (!this.canPlaySfxNow()) return;
    try {
      const ctx = this.ensureAudioUnlocked();
      const now = ctx.currentTime;

      switch (kind) {
        case 'OBJECTION': {
          // Brisk counsel silk gown & leather brief lift + palm on oak bar
          this.createFilteredNoiseBurst(ctx, now, 0.16, 'bandpass', 1150, 1.4, 0.11);
          this.createWoodImpulse(ctx, now + 0.03, 148, 0.14, 0.14);
          break;
        }
        case 'RULING': {
          // Dignified judicial fountain-pen ledger tap & oak bench settle (NEVER a gavel!)
          this.createWoodImpulse(ctx, now, 210, 0.11, 0.11);
          this.createFilteredNoiseBurst(ctx, now + 0.05, 0.14, 'highpass', 1800, 0.9, 0.045);
          break;
        }
        case 'EXHIBIT': {
          // Crisp archival sheaf sliding onto witness lectern
          this.createFilteredNoiseBurst(ctx, now, 0.22, 'bandpass', 1650, 1.1, 0.095);
          this.createWoodImpulse(ctx, now + 0.09, 175, 0.1, 0.07);
          break;
        }
        case 'PAGE_TURN': {
          // Soft vellum page turn
          this.createFilteredNoiseBurst(ctx, now, 0.19, 'bandpass', 2400, 1.3, 0.075);
          break;
        }
        case 'WAX_SEAL': {
          // Brittle crimson sealing-wax crack into two halves + parchment release
          this.createFilteredNoiseBurst(ctx, now, 0.038, 'highpass', 2900, 1.8, 0.19);
          this.createWoodImpulse(ctx, now + 0.012, 420, 0.06, 0.12);
          this.createFilteredNoiseBurst(ctx, now + 0.065, 0.045, 'bandpass', 2200, 2.2, 0.13);
          this.createFilteredNoiseBurst(ctx, now + 0.13, 0.24, 'bandpass', 1350, 0.9, 0.07);
          break;
        }
      }
    } catch {
      // ignore if audio context locked
    }
  }

  /**
   * Section A (#7): Judge Retiring loading sequence:
   * Usher "All rise", benches/chairs scraping back, oak door closing, then slow brass pendulum clock + low corridor murmur.
   */
  public startJudgeRetiringSfx(): void {
    this.stopRetiringDeliberationSfx();
    if (!this.canPlaySfxNow()) return;
    try {
      const ctx = this.ensureAudioUnlocked();
      const now = ctx.currentTime;

      // 1. Court Usher "All rise" call (British English voice if Web Speech synthesis is present & idle)
      if (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        !window.speechSynthesis.speaking
      ) {
        try {
          const usher = new SpeechSynthesisUtterance('All rise.');
          usher.lang = 'en-GB';
          usher.rate = 0.88;
          usher.pitch = 0.86;
          usher.volume = Math.max(0.15, Math.min(0.85, this.mix.sfxVolume));
          const voices = window.speechSynthesis.getVoices();
          const gbVoice = voices.find((v) => /en[-_]GB/i.test(v.lang));
          if (gbVoice) usher.voice = gbVoice;
          window.speechSynthesis.speak(usher);
        } catch {
          // ignore if Web Speech synthesis unsupported
        }
      }

      // 2. Wooden courtroom chairs & counsel benches scraping back as court rises (0.30s .. 1.15s)
      for (const offset of [0.32, 0.48, 0.67, 0.86]) {
        this.createFilteredNoiseBurst(ctx, now + offset, 0.28, 'bandpass', 420 + offset * 140, 2.6, 0.085);
        this.createWoodImpulse(ctx, now + offset + 0.04, 118, 0.16, 0.08);
      }

      // 3. Heavy panelled oak retiring-room door closing + brass latch (1.42s)
      this.createWoodImpulse(ctx, now + 1.42, 78, 0.32, 0.22);
      this.createFilteredNoiseBurst(ctx, now + 1.56, 0.045, 'highpass', 2400, 2.0, 0.09);

      // 4. Low distant courtroom murmur loop while awaiting judgment
      if (this.sfxGain) {
        const dur = 3;
        const mBuf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const data = mBuf.getChannelData(0);
        let prev = 0;
        for (let i = 0; i < data.length; i += 1) {
          const w = Math.random() * 2 - 1;
          prev = (prev + 0.03 * w) / 1.03;
          data[i] = prev * (0.65 + 0.35 * Math.sin((i / ctx.sampleRate) * Math.PI * 1.4));
        }
        const mSrc = ctx.createBufferSource();
        mSrc.buffer = mBuf;
        mSrc.loop = true;
        const mFilt = ctx.createBiquadFilter();
        mFilt.type = 'bandpass';
        mFilt.frequency.value = 285;
        mFilt.Q.value = 0.9;
        const mGain = ctx.createGain();
        mGain.gain.setValueAtTime(0.0001, now + 1.6);
        mGain.gain.linearRampToValueAtTime(0.085, now + 2.4);
        mSrc.connect(mFilt);
        mFilt.connect(mGain);
        mGain.connect(this.sfxGain);
        mSrc.start(now + 1.6);
        this.retiringMurmurNode = mSrc;
        this.retiringMurmurGain = mGain;
      }

      // 5. Slow brass Assize pendulum clock tick-tock (every 1.15s, stops immediately if speech starts)
      let isTick = true;
      this.retiringLoopTimer = setInterval(() => {
        if (!this.canPlaySfxNow()) {
          this.stopRetiringDeliberationSfx();
          return;
        }
        const t = ctx.currentTime;
        this.createWoodImpulse(ctx, t, isTick ? 620 : 495, 0.055, 0.065);
        isTick = !isTick;
      }, 1150);
    } catch {
      // ignore if audio locked
    }
  }

  public stopRetiringDeliberationSfx(): void {
    if (this.retiringLoopTimer) {
      clearInterval(this.retiringLoopTimer);
      this.retiringLoopTimer = null;
    }
    if (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      window.speechSynthesis.speaking
    ) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (this.retiringMurmurGain && this.audioCtx) {
      try {
        this.retiringMurmurGain.gain.setTargetAtTime(0.0001, this.audioCtx.currentTime, 0.03);
      } catch {
        // ignore
      }
    }
    if (this.retiringMurmurNode) {
      const node = this.retiringMurmurNode;
      this.retiringMurmurNode = null;
      this.retiringMurmurGain = null;
      setTimeout(() => {
        try {
          node.stop();
          node.disconnect();
        } catch {
          // ignore
        }
      }, 90);
    }
  }

  /**
   * Section A (#7): Judge Returning cue — three crisp oak knocks, then courtroom hush,
   * completing BEFORE judicial speech begins so SFX never overlaps speech.
   */
  public async playJudgeReturningSfx(): Promise<void> {
    this.stopRetiringDeliberationSfx();
    if (!this.canPlaySfxNow()) return;
    try {
      const ctx = this.ensureAudioUnlocked();
      const now = ctx.currentTime;
      // Three deliberate knocks on the Judge's oak chamber door
      this.createWoodImpulse(ctx, now + 0.04, 165, 0.13, 0.21);
      this.createWoodImpulse(ctx, now + 0.34, 168, 0.13, 0.22);
      this.createWoodImpulse(ctx, now + 0.64, 162, 0.15, 0.24);
      // Soft courtroom hush breath settling before His/Her Lordship speaks
      this.createFilteredNoiseBurst(ctx, now + 0.78, 0.34, 'lowpass', 520, 0.7, 0.055);
      await new Promise((r) => setTimeout(r, 1180));
    } catch {
      // ignore
    }
  }

  public playUiChime(kind: 'SEAL' | 'RULING' | 'READY'): void {
    if (kind === 'SEAL') {
      this.playCourtroomSfx('WAX_SEAL');
      return;
    }
    if (kind === 'RULING') {
      this.playCourtroomSfx('RULING');
      return;
    }
    if (!this.canPlaySfxNow() || !this.mix.uiCuesEnabled) return;
    try {
      const ctx = this.ensureAudioUnlocked();
      this.createCourtBelllessReadyTap(ctx);
    } catch {
      // ignore if audio locked
    }
  }

  private createCourtBelllessReadyTap(ctx: AudioContext): void {
    this.createWoodImpulse(ctx, ctx.currentTime, 260, 0.09, 0.075);
  }

  public activeClipUrl: string | null = null;
  public activeClipLabel: string | null = null;
  public isClipPlaying = false;
  private activeClipNode: AudioBufferSourceNode | null = null;
  private activeClipFallbackAudio: HTMLAudioElement | null = null;

  public startSubtleAmbience(): void {
    if (this.ambienceSource || this.mix.quietMode) return;
    try {
      const ctx = this.ensureAudioUnlocked();
      const durationSec = 4;
      const buf = ctx.createBuffer(1, ctx.sampleRate * durationSec, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.018 * white) / 1.018;
        data[i] = lastOut * 0.25;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;
      src.connect(filter);
      filter.connect(this.ambienceGain!);
      src.start();
      this.ambienceSource = src;
      this.updateMix({});
    } catch {
      // ignore if audio context locked
    }
  }

  public stopRecordedClip(onStateChange?: () => void): void {
    this.clipQueueToken += 1;
    if (this.activeClipNode) {
      try {
        this.activeClipNode.onended = null;
        this.activeClipNode.stop();
      } catch {
        // ignore
      }
      this.activeClipNode = null;
    }
    if (this.activeClipFallbackAudio) {
      try {
        this.activeClipFallbackAudio.onended = null;
        this.activeClipFallbackAudio.pause();
        this.activeClipFallbackAudio.removeAttribute('src');
        this.activeClipFallbackAudio.load();
      } catch {
        // ignore
      }
      this.activeClipFallbackAudio = null;
    }
    const wasPlaying = this.isClipPlaying;
    this.isClipPlaying = false;
    this.activeClipUrl = null;
    this.activeClipLabel = null;
    if (this.activePlaybackNodes.length === 0) {
      this.notifyServerPlaybackState(false);
    }
    if (wasPlaying && onStateChange) {
      onStateChange();
    }
  }

  /**
   * Plays a sequence of recorded courtroom MP3 clips (e.g. Crown Question -> Witness Answer)
   * back-to-back cleanly; tapping `Skip Audio` (`stopRecordedClip`) cancels immediately.
   */
  public async playClipQueue(
    clips: Array<{ url: string; speakerName?: string; label?: string }>,
    opts?: {
      onStateChange?: () => void;
      bypassQuietMode?: boolean;
      onClipChange?: (label: string | null) => void;
    }
  ): Promise<void> {
    this.stopRecordedClip();
    if ((this.mix.quietMode && !opts?.bypassQuietMode) || clips.length === 0) {
      opts?.onClipChange?.(null);
      opts?.onStateChange?.();
      return;
    }
    const myToken = this.clipQueueToken;
    for (let i = 0; i < clips.length; i += 1) {
      if (this.clipQueueToken !== myToken) return;
      const item = clips[i]!;
      if (!item.url) continue;
      this.activeClipLabel = item.speakerName || item.label || null;
      opts?.onClipChange?.(this.activeClipLabel);
      await this.playSingleClipAndWait(item.url, myToken, opts?.onStateChange);
      if (this.clipQueueToken !== myToken) return;
      if (i < clips.length - 1) {
        await new Promise((r) => setTimeout(r, 220));
      }
    }
    if (this.clipQueueToken === myToken) {
      this.isClipPlaying = false;
      this.activeClipUrl = null;
      this.activeClipLabel = null;
      if (this.activePlaybackNodes.length === 0) {
        this.notifyServerPlaybackState(false);
      }
      opts?.onClipChange?.(null);
      opts?.onStateChange?.();
    }
  }

  private async playSingleClipAndWait(
    url: string,
    expectedToken: number,
    onStateChange?: () => void
  ): Promise<boolean> {
    const ctx = this.ensureAudioUnlocked();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // continue
      }
    }
    if (this.clipQueueToken !== expectedToken) return false;

    this.stopRetiringDeliberationSfx();
    this.activeClipUrl = url;
    this.isClipPlaying = true;
    this.notifyServerPlaybackState(true);
    onStateChange?.();

    try {
      const resp = await fetch(url, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const rawBuf = await resp.arrayBuffer();
      if (rawBuf.byteLength < 512) throw new Error('Empty audio clip');
      if (this.clipQueueToken !== expectedToken) return false;

      const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
      if (this.clipQueueToken !== expectedToken) return false;

      return await new Promise<boolean>((resolve) => {
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        const clipGain = ctx.createGain();
        clipGain.gain.value = Math.max(0.85, this.mix.voiceVolume);
        src.connect(clipGain);
        clipGain.connect(ctx.destination);
        this.activeClipNode = src;
        src.onended = () => {
          if (this.activeClipNode === src) {
            this.activeClipNode = null;
          }
          resolve(true);
        };
        src.start(0);
      });
    } catch {
      return await new Promise<boolean>((resolve) => {
        if (this.clipQueueToken !== expectedToken) {
          resolve(false);
          return;
        }
        try {
          const el = new Audio(url);
          el.preload = 'auto';
          el.volume = Math.max(0.85, this.mix.voiceVolume);
          this.activeClipFallbackAudio = el;
          el.onended = () => {
            if (this.activeClipFallbackAudio === el) this.activeClipFallbackAudio = null;
            resolve(true);
          };
          el.onerror = () => {
            if (this.activeClipFallbackAudio === el) this.activeClipFallbackAudio = null;
            resolve(false);
          };
          void el.play().catch(() => {
            if (this.activeClipFallbackAudio === el) this.activeClipFallbackAudio = null;
            resolve(false);
          });
        } catch {
          resolve(false);
        }
      });
    }
  }

  /**
   * Plays a recorded MP3/WAV clip via the unlocked Web Audio `AudioContext`
   * without activating the microphone, triggering STT, generating a model reply, or advancing proceedings.
   */
  public async playRecordedClipUrl(
    url: string,
    opts?: { onStateChange?: () => void; bypassQuietMode?: boolean; label?: string }
  ): Promise<boolean> {
    this.stopRecordedClip();
    if (this.mix.quietMode && !opts?.bypassQuietMode) {
      return false;
    }

    const myToken = this.clipQueueToken;
    this.activeClipLabel = opts?.label || null;
    const ok = await this.playSingleClipAndWait(url, myToken, opts?.onStateChange);
    if (this.clipQueueToken === myToken) {
      this.isClipPlaying = false;
      this.activeClipUrl = null;
      this.activeClipLabel = null;
      if (this.activePlaybackNodes.length === 0) {
        this.notifyServerPlaybackState(false);
      }
      opts?.onStateChange?.();
    }
    return ok;
  }

  private notifyServerPlaybackState(playing: boolean): void {
    if (this.reportedPlaybackActive === playing) return;
    this.reportedPlaybackActive = playing;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'playback_active', playing }));
      } catch {
        // ignore
      }
    }
  }

  public flushPlaybackQueue(): void {
    for (const node of this.activePlaybackNodes) {
      try {
        node.onended = null;
        node.stop();
      } catch {
        // ignore
      }
    }
    this.activePlaybackNodes = [];
    this.notifyServerPlaybackState(false);
    if (this.audioCtx) {
      this.scheduledPlayTime = this.audioCtx.currentTime;
    }
  }

  private playPcm24kChunk(b64: string, onLevel?: (rms: number) => void): void {
    if (this.mix.quietMode) return;
    this.stopRetiringDeliberationSfx();
    const ctx = this.ensureAudioUnlocked();
    const samples = base64Pcm16ToFloat32(b64);
    if (samples.length === 0) return;

    if (onLevel) {
      let sum = 0;
      for (let i = 0; i < samples.length; i += 8) sum += samples[i]! * samples[i]!;
      onLevel(Math.min(1, Math.sqrt(sum / Math.max(1, samples.length / 8)) * 4));
    }

    const audioBuf = ctx.createBuffer(1, samples.length, 24000);
    audioBuf.copyToChannel(samples, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.voiceGain!);

    const now = ctx.currentTime;
    if (this.activePlaybackNodes.length === 0 || this.scheduledPlayTime < now) {
      this.scheduledPlayTime = now + 0.09;
    }
    src.start(this.scheduledPlayTime);
    this.scheduledPlayTime += audioBuf.duration;

    this.activePlaybackNodes.push(src);
    this.notifyServerPlaybackState(true);
    src.onended = () => {
      const idx = this.activePlaybackNodes.indexOf(src);
      if (idx >= 0) this.activePlaybackNodes.splice(idx, 1);
      if (this.activePlaybackNodes.length === 0) {
        this.notifyServerPlaybackState(false);
        if (onLevel) onLevel(0);
      }
    };
  }

  /**
   * Starts a live two-way Fish Live 3 / `gpt-live-1.1` + `TalkingAvatar` call with a specific character.
   */
  public async startLiveCharacterCall(params: {
    caseId: string;
    characterId: string;
    enableVideo: boolean;
    avatarContainerEl: HTMLElement | null;
    getAvatarContainerEl?: () => HTMLElement | null;
    onStatus: (state: string, detail?: string) => void;
    onTranscriptDelta: (ev: {
      speaker: 'PLAYER' | 'CHARACTER';
      speakerName?: string;
      characterId?: string;
      cumulative: string;
    }) => void;
    onAvatarVideoState: (state: 'CONNECTING' | 'LIVE' | 'MUTED' | 'FALLBACK', reason?: string) => void;
    onObjectionRuled: (info: {
      raisedBy: string;
      ground: string;
      argument: string;
      ruling: 'SUSTAINED' | 'OVERRULED';
      explanation: string;
    }) => void;
    onExhibitShown?: (ev: {
      characterId?: string;
      evidenceId: string;
      title: string;
      documentDate?: string;
    }) => void;
    onCaseSynced: () => void;
    onVoiceLevel: (level: number) => void;
    onLatencyMeasured: (kind: 'AUDIO' | 'AVATAR', ms: number) => void;
  }): Promise<void> {
    await this.stopLiveCharacterCall();
    this.stopRecordedClip();
    const ctx = this.ensureAudioUnlocked();

    this.activeStatusCallback = params.onStatus;
    this.activeLevelCallback = params.onVoiceLevel;
    params.onStatus('REQUESTING_MIC', 'Requesting microphone permission…');
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });

    this.avatarVideoEnabled = params.enableVideo;
    this.activeAvatarContainerEl = params.getAvatarContainerEl?.() || params.avatarContainerEl;
    this.liveCallOpen = true;
    this.reportedPlaybackActive = false;
    this.updateMix({});

    if (!params.enableVideo) {
      params.onAvatarVideoState('FALLBACK', 'Portrait + Live Voice (Video off)');
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const selectedEngine = getSavedEngineMode();
    const q = new URLSearchParams({
      caseId: params.caseId,
      characterId: params.characterId,
      video: params.enableVideo ? '1' : '0',
      engine: selectedEngine,
    });
    const tok = getSavedSessionToken();
    if (tok) q.set('session', tok);
    const pc = getSavedPasscode();
    if (pc) q.set('passcode', pc);

    const wsUrl = `${proto}//${window.location.host}/ws/voice?${q.toString()}`;
    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      if (this.wsPingTimer) clearInterval(this.wsPingTimer);
      this.wsPingTimer = setInterval(() => {
        if (this.ws === socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ type: 'client_ping', ts: Date.now() }));
          } catch {
            // ignore
          }
        }
      }, 20_000);
      params.onStatus(
        'CONNECTING_MODEL',
        'Connecting live courtroom voice…'
      );
    };

    socket.onmessage = (ev) => {
      if (this.ws !== socket) return;
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        const type = String(msg.type || '');

        if (type === 'voice_ready') {
          this.attachMicStreaming(ctx, socket, params.onVoiceLevel);
          params.onStatus(
            'LISTENING',
            this.pushToTalkMode
              ? 'Hold "Push to Speak" when asking a question'
              : 'Listening — live two-way voice active'
          );
        } else if (type === 'avatar_ready') {
          const endpoint = String(msg.endpoint || '');
          if (endpoint && this.avatarVideoEnabled) {
            params.onAvatarVideoState('CONNECTING', 'Connecting live witness video…');
            const liveMountEl =
              params.getAvatarContainerEl?.() ||
              document.getElementById('talking-avatar-mount') ||
              params.avatarContainerEl;
            if (!liveMountEl) {
              params.onAvatarVideoState(
                'FALLBACK',
                'Portrait + Live Voice (Video viewport collapsed)'
              );
              return;
            }
            this.activeAvatarContainerEl = liveMountEl;
            liveMountEl.innerHTML = '';

            if (this.avatarConnectWatchdog) clearTimeout(this.avatarConnectWatchdog);
            this.avatarConnectWatchdog = setTimeout(() => {
              this.avatarConnectWatchdog = null;
              if (this.ws !== socket) return;
              if (this.avatarView) {
                try {
                  this.avatarView.disconnect();
                } catch {
                  // ignore
                }
                this.avatarView = null;
              }
              params.onAvatarVideoState(
                'FALLBACK',
                'Live face video timed out on this network — using Portrait + Live Voice'
              );
            }, 12_000);

            this.avatarView = new LiveAvatarView({
              container: liveMountEl,
              endpoint: async (body) => {
                const headers: Record<string, string> = { 'Content-Type': 'application/json' };
                if (tok) headers['X-Court-Session'] = tok;
                if (pc) headers['X-Court-Passcode'] = pc;
                const r = await fetch(endpoint, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify(body),
                });
                if (!r.ok) throw new Error(`Avatar signaling HTTP ${r.status}`);
                return await r.json();
              },
              onStatus: (st) => {
                if (this.ws !== socket) return;
                if (st === 'live') {
                  if (this.avatarConnectWatchdog) {
                    clearTimeout(this.avatarConnectWatchdog);
                    this.avatarConnectWatchdog = null;
                  }
                  this.notifyServerPlaybackState(false);
                  if (socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'avatar_view_connected' }));
                  }
                  params.onAvatarVideoState('LIVE');
                } else if (st === 'muted') {
                  if (this.avatarConnectWatchdog) {
                    clearTimeout(this.avatarConnectWatchdog);
                    this.avatarConnectWatchdog = null;
                  }
                  params.onAvatarVideoState('MUTED', 'Tap Unmute Video Sound');
                } else if (st === 'closed') {
                  if (this.avatarConnectWatchdog) {
                    clearTimeout(this.avatarConnectWatchdog);
                    this.avatarConnectWatchdog = null;
                  }
                  params.onAvatarVideoState(
                    'FALLBACK',
                    'Portrait + Live Voice (Avatar video closed)'
                  );
                }
              },
              onError: (err) => {
                if (this.ws !== socket) return;
                if (this.avatarConnectWatchdog) {
                  clearTimeout(this.avatarConnectWatchdog);
                  this.avatarConnectWatchdog = null;
                }
                params.onAvatarVideoState(
                  'FALLBACK',
                  err instanceof Error
                    ? `Portrait + Live Voice (${err.message})`
                    : 'Portrait + Live Voice'
                );
              },
            });
            if (typeof msg.startupLatencyMs === 'number') {
              params.onLatencyMeasured('AVATAR', msg.startupLatencyMs);
            }
            this.avatarView.connect();
          }
        } else if (type === 'avatar_fallback') {
          if (this.avatarConnectWatchdog) {
            clearTimeout(this.avatarConnectWatchdog);
            this.avatarConnectWatchdog = null;
          }
          if (this.avatarView) {
            try {
              this.avatarView.disconnect();
            } catch {
              // ignore
            }
            this.avatarView = null;
          }
          params.onAvatarVideoState(
            'FALLBACK',
            String(msg.reason || 'Portrait + Live Voice')
          );
        } else if (type === 'audio_delta' && typeof msg.pcm24kBase64 === 'string') {
          if (typeof msg.latencyFromInputMs === 'number' && msg.latencyFromInputMs < 15_000) {
            params.onLatencyMeasured('AUDIO', msg.latencyFromInputMs);
          }
          this.playPcm24kChunk(msg.pcm24kBase64, params.onVoiceLevel);
        } else if (type === 'avatar_speech_started') {
          this.notifyServerPlaybackState(true);
          if (typeof msg.latencyFromInputMs === 'number' && msg.latencyFromInputMs < 15_000) {
            params.onLatencyMeasured('AVATAR', msg.latencyFromInputMs);
          }
          params.onStatus('CHARACTER_SPEAKING', 'Witness speaking…');
        } else if (type === 'avatar_speech_ended') {
          this.notifyServerPlaybackState(false);
          params.onStatus('LISTENING', 'Listening…');
        } else if (type === 'flush_audio') {
          this.flushPlaybackQueue();
        } else if (type === 'transcript_delta') {
          params.onTranscriptDelta({
            speaker: msg.speaker === 'PLAYER' ? 'PLAYER' : 'CHARACTER',
            speakerName: typeof msg.speakerName === 'string' ? msg.speakerName : undefined,
            characterId:
              typeof msg.characterId === 'string' ? msg.characterId : params.characterId,
            cumulative: String(msg.cumulative || ''),
          });
        } else if (type === 'exhibit_shown_to_witness') {
          params.onExhibitShown?.({
            characterId:
              typeof msg.characterId === 'string' ? msg.characterId : params.characterId,
            evidenceId: String(msg.evidenceId || ''),
            title: String(msg.title || ''),
            documentDate: typeof msg.documentDate === 'string' ? msg.documentDate : undefined,
          });
        } else if (type === 'court_objection_ruled') {
          this.playCourtroomSfx('RULING');
          params.onObjectionRuled({
            raisedBy: String(msg.raisedBy || 'Opposing Counsel'),
            ground: String(msg.ground || ''),
            argument: String(msg.argument || ''),
            ruling: msg.ruling === 'SUSTAINED' ? 'SUSTAINED' : 'OVERRULED',
            explanation: String(msg.explanation || ''),
          });
        } else if (type === 'case_state_synced') {
          params.onCaseSynced();
        } else if (type === 'status_notice') {
          params.onStatus('LISTENING', String(msg.message || 'Listening…'));
        } else if (type === 'error') {
          params.onStatus('ERROR', String(msg.message || 'Voice error'));
        } else if (type === 'session_closed') {
          void this.stopLiveCharacterCall();
          params.onStatus('IDLE', 'Call ended');
        }
      } catch {
        // ignore parse errors
      }
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.cleanupMicAndAvatarOnly();
      this.liveCallOpen = false;
      this.updateMix({});
      params.onStatus('IDLE', 'Call ended');
    };
  }

  private attachMicStreaming(
    ctx: AudioContext,
    socket: WebSocket,
    onLevel: (level: number) => void
  ): void {
    if (!this.micStream) return;
    this.micSource = ctx.createMediaStreamSource(this.micStream);
    this.micProcessor = ctx.createScriptProcessor(2048, 1, 1);

    this.micProcessor.onaudioprocess = (e) => {
      if (!this.liveCallOpen || socket.readyState !== WebSocket.OPEN) return;
      // Section A (#5) & Item #43: Gate mic transmission while any saved clip is replaying so
      // loudspeaker replay NEVER triggers speech recognition or generates a model response!
      const shouldTransmit =
        !this.micMuted && !this.isClipPlaying && (!this.pushToTalkMode || this.pushToTalkHeld);
      if (!shouldTransmit) {
        onLevel(0);
        return;
      }
      const input = e.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < input.length; i += 8) sum += input[i]! * input[i]!;
      onLevel(Math.min(1, Math.sqrt(sum / (input.length / 8)) * 5));

      const b64 = floatTo24kPcm16Base64(input, ctx.sampleRate);
      socket.send(JSON.stringify({ type: 'audio_chunk', pcm24kBase64: b64 }));
    };

    const zeroGain = ctx.createGain();
    zeroGain.gain.value = 0;
    this.micZeroGain = zeroGain;
    this.micSource.connect(this.micProcessor);
    this.micProcessor.connect(zeroGain);
    zeroGain.connect(ctx.destination);
  }

  public unmuteAvatarIfBlocked(): void {
    if (this.avatarView) {
      try {
        this.avatarView.unmute();
      } catch {
        // ignore
      }
    }
  }

  public toggleAvatarVideoMidCall(enabled: boolean): void {
    this.avatarVideoEnabled = enabled;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'set_avatar_video', enabled }));
    }
    if (!enabled) {
      if (this.avatarConnectWatchdog) {
        clearTimeout(this.avatarConnectWatchdog);
        this.avatarConnectWatchdog = null;
      }
      if (this.avatarView) {
        try {
          this.avatarView.disconnect();
        } catch {
          // ignore
        }
        this.avatarView = null;
      }
    }
  }

  public showExhibitOnLiveCall(evidenceId: string): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'show_exhibit', evidenceId }));
      return true;
    }
    return false;
  }

  public interruptWitness(): void {
    this.flushPlaybackQueue();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'interrupt' }));
    }
  }

  private cleanupMicAndAvatarOnly(): void {
    this.flushPlaybackQueue();
    if (this.wsPingTimer) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
    if (this.avatarConnectWatchdog) {
      clearTimeout(this.avatarConnectWatchdog);
      this.avatarConnectWatchdog = null;
    }
    if (this.avatarView) {
      try {
        this.avatarView.disconnect();
      } catch {
        // ignore
      }
      this.avatarView = null;
    }
    if (this.activeAvatarContainerEl) {
      this.activeAvatarContainerEl.innerHTML = '';
      this.activeAvatarContainerEl = null;
    }
    if (this.micZeroGain) {
      try {
        this.micZeroGain.disconnect();
      } catch {
        // ignore
      }
      this.micZeroGain = null;
    }
    if (this.micProcessor) {
      try {
        this.micProcessor.onaudioprocess = null;
        this.micProcessor.disconnect();
      } catch {
        // ignore
      }
      this.micProcessor = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
      this.micStream = null;
    }
  }

  public async stopLiveCharacterCall(): Promise<void> {
    const statusCb = this.activeStatusCallback;
    const levelCb = this.activeLevelCallback;
    this.activeStatusCallback = null;
    this.activeLevelCallback = null;

    this.cleanupMicAndAvatarOnly();
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        if (s.readyState === WebSocket.OPEN) {
          s.send(JSON.stringify({ type: 'end_call' }));
        }
        s.close();
      } catch {
        // ignore
      }
    }
    this.liveCallOpen = false;
    this.reportedPlaybackActive = false;
    this.updateMix({});
    levelCb?.(0);
    statusCb?.('IDLE', 'Microphone and live voice session closed.');
  }

  /**
   * Monologue Recorder for Spoken Opening & Final Closing Arguments:
   * - Captures 16 kHz mono PCM16 via Web Audio and automatically seals natural-pause-aligned
   *   ~45–55s RIFF WAV chunks (`audioChunks`) so 5+ minute speeches never drop sentences.
   * - Also runs `MediaRecorder` fallback and continuous `en-GB` browser SpeechRecognition preview.
   */
  public async startMonologueRecording(onInterimText: (txt: string) => void): Promise<{
    stopAndCollect: () => Promise<{
      base64: string;
      mimeType: string;
      interimText: string;
      audioChunks?: Array<{ audioBase64: string; mimeType: string }>;
    }>;
  }> {
    const ctx = this.ensureAudioUnlocked();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    // Pause-aligned 16 kHz mono WAV chunking for multi-minute speeches (Fix #3)
    const sealedWavChunks: Array<{ audioBase64: string; mimeType: string }> = [];
    let currentPcmBlocks: Int16Array[] = [];
    let currentPcmSampleCount = 0;
    let consecutiveQuietFrames = 0;
    let isActivelyRecording = true;

    let pcmSource: MediaStreamAudioSourceNode | null = null;
    let pcmProcessor: ScriptProcessorNode | null = null;
    let pcmZeroGain: GainNode | null = null;

    const sealOpenPcmChunk = () => {
      if (currentPcmSampleCount < 2400) {
        currentPcmBlocks = [];
        currentPcmSampleCount = 0;
        consecutiveQuietFrames = 0;
        return;
      }
      const wavB64 = encodeInt16BlocksToWavBase64(currentPcmBlocks, 16000);
      sealedWavChunks.push({ audioBase64: wavB64, mimeType: 'audio/wav' });
      currentPcmBlocks = [];
      currentPcmSampleCount = 0;
      consecutiveQuietFrames = 0;
    };

    try {
      pcmSource = ctx.createMediaStreamSource(stream);
      pcmProcessor = ctx.createScriptProcessor(4096, 1, 1);
      pcmZeroGain = ctx.createGain();
      pcmZeroGain.gain.value = 0;

      pcmProcessor.onaudioprocess = (ev) => {
        if (!isActivelyRecording) return;
        const floatIn = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < floatIn.length; i += 4) {
          sumSq += floatIn[i]! * floatIn[i]!;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, floatIn.length / 4));
        if (rms < 0.015) {
          consecutiveQuietFrames += 1;
        } else {
          consecutiveQuietFrames = 0;
        }

        const block16k = downsampleFloatTo16kInt16(floatIn, ctx.sampleRate);
        currentPcmBlocks.push(block16k);
        currentPcmSampleCount += block16k.length;

        const openDurationSec = currentPcmSampleCount / 16000;
        // Seal right inside a natural breath pause once >= 42s, or force-seal at 56s
        if ((openDurationSec >= 42 && consecutiveQuietFrames >= 2) || openDurationSec >= 56) {
          sealOpenPcmChunk();
        }
      };

      pcmSource.connect(pcmProcessor);
      pcmProcessor.connect(pcmZeroGain);
      pcmZeroGain.connect(ctx.destination);
    } catch {
      // Fallback cleanly to MediaRecorder if ScriptProcessor is unavailable
    }

    // Optional browser SpeechRecognition live preview while speaking (auto-restarts across 5-minute speeches)
    let accumulatedPreviewPrefix = '';
    let latestSessionText = '';
    let interimText = '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let rec: any = null;
    if (SpeechRec) {
      try {
        rec = new SpeechRec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-GB';
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rec.onresult = (event: any) => {
          let built = '';
          for (let i = 0; i < event.results.length; i++) {
            built += event.results[i][0].transcript + ' ';
          }
          latestSessionText = built.trim();
          interimText = [accumulatedPreviewPrefix, latestSessionText].filter(Boolean).join(' ').trim();
          onInterimText(interimText);
        };
        rec.onend = () => {
          if (!isActivelyRecording) return;
          if (latestSessionText) {
            accumulatedPreviewPrefix = [accumulatedPreviewPrefix, latestSessionText]
              .filter(Boolean)
              .join(' ')
              .trim();
            latestSessionText = '';
          }
          try {
            rec.start();
          } catch {
            // ignore
          }
        };
        rec.start();
      } catch {
        rec = null;
      }
    }

    recorder.start(250);

    return {
      stopAndCollect: () =>
        new Promise((resolve) => {
          isActivelyRecording = false;
          if (pcmProcessor) {
            try {
              pcmProcessor.onaudioprocess = null;
              pcmProcessor.disconnect();
            } catch {
              // ignore
            }
          }
          if (pcmSource) {
            try {
              pcmSource.disconnect();
            } catch {
              // ignore
            }
          }
          if (pcmZeroGain) {
            try {
              pcmZeroGain.disconnect();
            } catch {
              // ignore
            }
          }
          sealOpenPcmChunk();

          if (rec) {
            try {
              rec.onend = null;
              rec.stop();
            } catch {
              // ignore
            }
          }
          recorder.onstop = async () => {
            for (const t of stream.getTracks()) t.stop();
            if (sealedWavChunks.length > 0) {
              resolve({
                base64: sealedWavChunks[0]!.audioBase64,
                mimeType: 'audio/wav',
                interimText,
                audioChunks: sealedWavChunks,
              });
              return;
            }
            const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            const arrBuf = await blob.arrayBuffer();
            const bytes = new Uint8Array(arrBuf);
            let bin = '';
            const step = 0x8000;
            for (let i = 0; i < bytes.length; i += step) {
              bin += String.fromCharCode(...bytes.subarray(i, i + step));
            }
            resolve({
              base64: btoa(bin),
              mimeType: blob.type || 'audio/webm',
              interimText,
            });
          };
          recorder.stop();
        }),
    };
  }
}
