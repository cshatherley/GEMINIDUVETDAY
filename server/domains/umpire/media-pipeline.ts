/**
 * THE RECORD STANDS — Original Media Synthesis Pipeline
 *
 * Generates case-specific photographic exhibits & character fallback portraits
 * via OpenAI `gpt-image-2.6-flare`, and synthesizes distinct spoken audio
 * (Umpire greeting, recorded audio exhibits, spoken speeches/judgments)
 * via Fish Audio (`api.fish.audio`) with OpenAI `tts-1-hd` backup.
 *
 * All filenames use opaque content-addressed hashes (`asset_<12hex>.png` /
 * `audio_<12hex>.mp3`) so asset URLs NEVER leak spoilers or secret labels.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FishAudioClient } from 'fish-audio';
import OpenAI from 'openai';
import {
  buildSilentMp3FramesBuffer,
  extractCleanMpegFrames,
  isSpeechSegmentAudioComplete,
  rewordCourtroomHomographs,
  splitJudgmentReasonsAndFinalVerdict,
  splitTextIntoSpeechSegments,
  stripAllStageDirections,
  unwrapJudgmentMarkdownPreservingAllWords,
} from '../../../src/shared/completion-utils.js';
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import {
  assertWithinDailySpendLimit,
  recordProviderUsage,
} from '../../security/session-auth.js';
import { persistGeneratedMediaBlob, rehydrateGeneratedMediaBlob } from '../../storage/store.js';
import {
  isTextCriticalDocumentaryExhibit,
  renderProgrammaticDocumentarySvg,
  type AuthoritativeDocumentarySource,
} from './documentary-renderer.js';

function opaqueHash(seed: string): string {
  return crypto
    .createHash('sha256')
    .update(`${seed}:${crypto.randomBytes(6).toString('hex')}`)
    .digest('hex')
    .slice(0, 14);
}

async function writeBufferAtomically(targetPath: string, data: Buffer | string): Promise<void> {
  const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  if (typeof data === 'string') {
    await fs.writeFile(tmpPath, data, 'utf8');
  } else {
    await fs.writeFile(tmpPath, data);
  }
  await fs.rename(tmpPath, targetPath);
}

function isValidMp3Buffer(buf: Buffer): boolean {
  if (buf.length < 1024) return false;
  const hasId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33; // "ID3"
  const hasMpegFrameSync = buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0;
  return hasId3 || hasMpegFrameSync;
}

/**
 * Generates a crisp archival SVG forensic diagram fallback if external image
 * generation is disabled in fast unit tests or encounters an upstream outage.
 */
function buildArchivalDiagramSvg(title: string, caption: string, exhibitCode: string): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const lines = caption.match(/.{1,62}(\s|$)/g) || [caption];
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 640" width="960" height="640">
  <defs>
    <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f2eadc"/>
      <stop offset="100%" stop-color="#e3d6c1"/>
    </linearGradient>
  </defs>
  <rect width="960" height="640" fill="url(#paper)"/>
  <rect x="28" y="28" width="904" height="584" fill="none" stroke="#3a2e25" stroke-width="2"/>
  <rect x="40" y="40" width="880" height="560" fill="none" stroke="#8c6d3f" stroke-width="1" stroke-dasharray="6 4"/>
  <text x="68" y="88" font-family="Georgia, serif" font-size="18" fill="#6b2024" letter-spacing="2">HIGH COURT OF ASSIZE — NEW ALBION FORENSIC EXHIBITPLATE</text>
  <text x="68" y="126" font-family="monospace" font-size="24" font-weight="bold" fill="#1e1813">${esc(exhibitCode)} · ${esc(title.slice(0, 52))}</text>
  <line x1="68" y1="146" x2="892" y2="146" stroke="#3a2e25" stroke-width="1.5"/>
  <rect x="68" y="172" width="824" height="290" fill="#ebe1cf" stroke="#5b4a3c" stroke-width="1.2"/>
  <line x1="68" y1="317" x2="892" y2="317" stroke="#bda98e" stroke-width="1" stroke-dasharray="4 4"/>
  <line x1="480" y1="172" x2="480" y2="462" stroke="#bda98e" stroke-width="1" stroke-dasharray="4 4"/>
  <circle cx="320" cy="285" r="48" fill="none" stroke="#6b2024" stroke-width="2"/>
  <circle cx="630" cy="340" r="64" fill="none" stroke="#2c5548" stroke-width="2"/>
  <line x1="368" y1="295" x2="566" y2="330" stroke="#3a2e25" stroke-width="2"/>
  <text x="295" y="290" font-family="monospace" font-size="14" fill="#6b2024">DATUM A</text>
  <text x="598" y="345" font-family="monospace" font-size="14" fill="#2c5548">DATUM B</text>
  ${lines
    .slice(0, 4)
    .map(
      (line, idx) =>
        `<text x="68" y="${502 + idx * 24}" font-family="monospace" font-size="15" fill="#2b221b">${esc(line.trim())}</text>`
    )
    .join('\n  ')}
</svg>`;
}

export async function generateScopedVisualAsset(params: {
  caseId?: string;
  jobId?: string;
  exhibitCode: string;
  title: string;
  scopedFactualVisualPrompt: string;
  documentarySource?: AuthoritativeDocumentarySource;
  aspect?: '1024x1024' | '1536x1024' | '1024x1536';
  skipExternalForUnitTest?: boolean;
}): Promise<{
  publicUrl: string;
  generatedLive: boolean;
  renderedProgrammatically?: boolean;
}> {
  const outDir = path.resolve(SERVER_CONFIG.generatedAssetsDir);
  await fs.mkdir(outDir, { recursive: true });

  // M13 Item 10 (New Cases Only): Text-critical documentary exhibits (receipts, bills,
  // signing books, registers, ledgers, schedules, certificates) are rendered programmatically
  // from authoritative structured dossier text so names, figures, dates, and times match 100%.
  if (
    params.documentarySource &&
    isTextCriticalDocumentaryExhibit(params.documentarySource)
  ) {
    const filename = `asset_${opaqueHash(params.exhibitCode)}.svg`;
    const { svg } = renderProgrammaticDocumentarySvg(params.documentarySource);
    await writeBufferAtomically(path.join(outDir, filename), svg);
    await persistGeneratedMediaBlob(filename, 'image/svg+xml', Buffer.from(svg, 'utf8'));
    return {
      publicUrl: `/generated-assets/${filename}`,
      generatedLive: false,
      renderedProgrammatically: true,
    };
  }

  const openAiKey = getProviderKey('OPENAI_API_KEY');
  if (!params.skipExternalForUnitTest && openAiKey) {
    await assertWithinDailySpendLimit();
    const startMs = Date.now();
    try {
      const client = new OpenAI({ apiKey: openAiKey, timeout: 90_000, maxRetries: 1 });
      const safePrompt = [
        `Serious cinematic British courtroom drama archival evidence photograph / editorial plate.`,
        `Fictional setting: New Albion, contemporary heritage aesthetic, natural overcast / tungsten lighting, realistic documentary texture, no text watermarks, no cartoon elements.`,
        `CRITICAL CONTINUITY GUARD: Do NOT invent or render arbitrary calendar dates, years, clock digits, or printed receipt numbers unless those exact digits are stated below; keep small paper print slightly out-of-focus archival ink so no contradictory date is introduced.`,
        `Depict ONLY these strictly verified visual facts without adding unmentioned people:`,
        params.scopedFactualVisualPrompt,
      ].join(' ');

      const resp = await client.images.generate({
        model: SERVER_CONFIG.models.imageModel,
        prompt: safePrompt,
        n: 1,
        size: params.aspect || '1024x1024',
      });

      const first = resp.data?.[0];
      let imgBuffer: Buffer | null = null;
      if (first?.b64_json) {
        imgBuffer = Buffer.from(first.b64_json, 'base64');
      } else if (first?.url) {
        const dl = await fetch(first.url);
        if (dl.ok) {
          imgBuffer = Buffer.from(await dl.arrayBuffer());
        }
      }

      if (imgBuffer && imgBuffer.length > 256) {
        const filename = `asset_${opaqueHash(params.exhibitCode)}.png`;
        await writeBufferAtomically(path.join(outDir, filename), imgBuffer);
        await persistGeneratedMediaBlob(filename, 'image/png', imgBuffer);
        await recordProviderUsage({
          caseId: params.caseId,
          jobId: params.jobId,
          provider: 'openai',
          operation: 'generate_visual_exhibit',
          model: SERVER_CONFIG.models.imageModel,
          mediaCount: 1,
          estimatedCostUsd: 0.04,
          latencyMs: Date.now() - startMs,
        });
        return { publicUrl: `/generated-assets/${filename}`, generatedLive: true };
      }
    } catch (err) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'openai',
        operation: 'generate_visual_exhibit_failed',
        model: SERVER_CONFIG.models.imageModel,
        mediaCount: 0,
        estimatedCostUsd: 0,
        latencyMs: Date.now() - startMs,
      }).catch(() => undefined);
      console.warn(
        '[MediaPipeline] Image generation fallback triggered:',
        err instanceof Error ? err.message : 'error'
      );
    }
  }

  const filename = `asset_${opaqueHash(params.exhibitCode)}.svg`;
  const svg = buildArchivalDiagramSvg(
    params.title,
    params.scopedFactualVisualPrompt,
    params.exhibitCode
  );
  await writeBufferAtomically(path.join(outDir, filename), svg);
  await persistGeneratedMediaBlob(filename, 'image/svg+xml', Buffer.from(svg, 'utf8'));
  return { publicUrl: `/generated-assets/${filename}`, generatedLive: false };
}

/**
 * Synthesizes distinct spoken audio via Fish Audio `s3-pro` (`FishAudioClient`)
 * with clean fallback to OpenAI `tts-1-hd` if Fish Audio rejects or times out.
 *
 * Section A (#1, #2, #4, #6) & Item #40 (Completion Integrity):
 * - ZERO character truncation limit.
 * - Uses Fish `s3-pro` at `mp3_bitrate: 192`, `latency: 'normal'` (highest audio quality),
 *   `normalize: true`, `language: 'en'`, and British voice fallbacks.
 * - For `PRESIDING_JUDGE` verdicts, delivers all reasons first, stitches a genuine ~1.4s silent
 *   MPEG frame pause, and pronounces the final verdict line last.
 * - Records every paid call (including failed calls) against the usage ledger.
 */
export async function synthesizeSpokenClip(params: {
  caseId?: string;
  jobId?: string;
  text: string;
  voiceRole: 'UMPIRE_CLERK' | 'PRESIDING_JUDGE' | 'OPPOSING_COUNSEL' | 'AUDIO_EXHIBIT' | 'WITNESS';
  fishVoiceReferenceId?: string;
  cacheKey?: string;
  skipExternalForUnitTest?: boolean;
  requireCompleteAudio?: boolean;
}): Promise<{
  publicUrl?: string;
  providerUsed?: 'fish' | 'openai';
  segmentCount?: number;
  totalDurationSec?: number;
  reasonsEndSec?: number;
}> {
  const isJudicialSpeech = params.voiceRole === 'PRESIDING_JUDGE';
  const spokenText = isJudicialSpeech
    ? unwrapJudgmentMarkdownPreservingAllWords(params.text)
    : rewordCourtroomHomographs(stripAllStageDirections(params.text));
  if (params.skipExternalForUnitTest || !spokenText) {
    return {};
  }

  const outDir = path.resolve(SERVER_CONFIG.generatedAssetsDir);
  await fs.mkdir(outDir, { recursive: true });

  const deterministicName = params.cacheKey
    ? `audio_${crypto.createHash('sha256').update(params.cacheKey).digest('hex').slice(0, 14)}.mp3`
    : `audio_${opaqueHash(params.voiceRole)}.mp3`;
  const fullPath = path.join(outDir, deterministicName);

  if (params.cacheKey) {
    try {
      if (fsSync.existsSync(fullPath) && fsSync.statSync(fullPath).size > 1024) {
        const cachedBuf = await fs.readFile(fullPath);
        const parsed = extractCleanMpegFrames(cachedBuf);
        if (
          isSpeechSegmentAudioComplete({
            segmentText: spokenText,
            durationSec: parsed.durationSec,
            byteLength: cachedBuf.length,
          })
        ) {
          return {
            publicUrl: `/generated-assets/${deterministicName}`,
            providerUsed: 'fish',
            totalDurationSec: Number(parsed.durationSec.toFixed(2)),
          };
        }
      }
      const rehydrated = await rehydrateGeneratedMediaBlob(deterministicName, outDir);
      if (rehydrated) {
        const rehydratedBuf = await fs.readFile(fullPath);
        const parsed = extractCleanMpegFrames(rehydratedBuf);
        if (
          isSpeechSegmentAudioComplete({
            segmentText: spokenText,
            durationSec: parsed.durationSec,
            byteLength: rehydratedBuf.length,
          })
        ) {
          return {
            publicUrl: `/generated-assets/${deterministicName}`,
            providerUsed: 'fish',
            totalDurationSec: Number(parsed.durationSec.toFixed(2)),
          };
        }
      }
    } catch {
      // Proceed to fresh synthesis below
    }
  }

  // Section A (#6): When synthesizing a full judicial verdict, split reasons from final verdict line
  // so we insert a suspenseful ~1.4s pause right before the final verdict pronouncement!
  const tailHasVerdict =
    isJudicialSpeech &&
    spokenText.length > 260 &&
    /\bverdict\b[\s:—-]*(?:not\s+guilty|guilty)\b/i.test(spokenText.slice(-300));
  let segments: string[];
  let insertVerdictPauseBeforeIndex = -1;

  if (tailHasVerdict) {
    const inferredOutcome: 'GUILTY' | 'NOT_GUILTY' = /\bnot\s+guilty\b/i.test(
      spokenText.slice(-300)
    )
      ? 'NOT_GUILTY'
      : 'GUILTY';
    const split = splitJudgmentReasonsAndFinalVerdict(spokenText, inferredOutcome);
    const reasonSegs = splitTextIntoSpeechSegments(split.reasonsText, 1450, {
      preserveAllWords: true,
    });
    const verdictSegs = splitTextIntoSpeechSegments(split.finalVerdictLine, 1450, {
      preserveAllWords: true,
    });
    if (reasonSegs.length > 0 && verdictSegs.length > 0) {
      insertVerdictPauseBeforeIndex = reasonSegs.length;
      segments = [...reasonSegs, ...verdictSegs];
    } else {
      segments = splitTextIntoSpeechSegments(spokenText, 1450, { preserveAllWords: true });
    }
  } else {
    segments = splitTextIntoSpeechSegments(spokenText, 1450, {
      preserveAllWords: isJudicialSpeech,
    });
  }

  if (segments.length === 0) {
    return {};
  }

  const fishKey = getProviderKey('FISH_API_KEY');
  const openAiKey = getProviderKey('OPENAI_API_KEY');

  if (!fishKey && !openAiKey) {
    return {};
  }

  await assertWithinDailySpendLimit();

  // Verified British default voices when no explicit cast fishVoiceReferenceId was passed
  const fishVoiceByRole: Record<typeof params.voiceRole, string> = {
    UMPIRE_CLERK: '9a3a69c63dbc4774ac41b03945229dc8', // Alistair (Standard British Clerk)
    PRESIDING_JUDGE: 'fbc1029c018041d4b17f2c1e57222dff', // Richard (British Assize Bench)
    OPPOSING_COUNSEL: '0efe38923c0b445ab09382e851ae1e30', // Sophia (Southern British Counsel)
    AUDIO_EXHIBIT: '08b4100b4c3747fe84ed8b57d26a95ba', // James (Manchester British)
    WITNESS: '705690224f264386b87fb598083ab022', // Megan (London Estuary British)
  };
  const openAiVoiceMap: Record<typeof params.voiceRole, 'onyx' | 'nova' | 'echo' | 'fable' | 'shimmer'> = {
    UMPIRE_CLERK: 'fable',
    PRESIDING_JUDGE: 'fable',
    OPPOSING_COUNSEL: 'onyx',
    AUDIO_EXHIBIT: 'echo',
    WITNESS: 'shimmer',
  };

  const fishClient = fishKey
    ? new FishAudioClient({
        apiKey: fishKey,
        timeoutInSeconds: 45,
        maxRetries: 1,
      })
    : null;
  const openAiClient = openAiKey ? new OpenAI({ apiKey: openAiKey, timeout: 55_000 }) : null;

  let failedFishAttempts = 0;
  let failedOpenAiAttempts = 0;

  const synthesizeValidatedSegment = async (
    segmentText: string,
    segIdx: number
  ): Promise<{
    rawMp3: Buffer;
    cleanFrames: Buffer;
    durationSec: number;
    provider: 'fish' | 'openai';
    latencyMs: number;
  }> => {
    let lastError = 'No TTS provider completed segment';

    if (fishClient) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const segStart = Date.now();
        try {
          const stream = await fishClient.textToSpeech.convert(
            {
              text: segmentText,
              reference_id: params.fishVoiceReferenceId || fishVoiceByRole[params.voiceRole],
              format: 'mp3',
              mp3_bitrate: 192,
              latency: 'normal',
              normalize: true,
              language: 'en',
              prosody: {
                speed: isJudicialSpeech ? 0.97 : 0.99,
                normalize_loudness: true,
              },
            },
            SERVER_CONFIG.models.fishTtsModel
          );
          const buf = Buffer.from(await new Response(stream).arrayBuffer());
          const extracted = extractCleanMpegFrames(buf);
          if (
            isValidMp3Buffer(buf) &&
            extracted.frameCount > 0 &&
            isSpeechSegmentAudioComplete({
              segmentText,
              durationSec: extracted.durationSec,
              byteLength: buf.length,
            })
          ) {
            return {
              rawMp3: buf,
              cleanFrames: extracted.frames,
              durationSec: extracted.durationSec,
              provider: 'fish',
              latencyMs: Date.now() - segStart,
            };
          }
          failedFishAttempts += 1;
          lastError = `Fish segment ${segIdx + 1}/${segments.length} incomplete (${extracted.durationSec.toFixed(2)}s, ${buf.length}B)`;
        } catch (err) {
          failedFishAttempts += 1;
          lastError = err instanceof Error ? err.message : 'Fish segment error';
        }
      }
      console.warn(
        `[MediaPipeline] Fish s3-pro segment ${segIdx + 1}/${segments.length} fallback triggered: ${lastError}`
      );
    }

    if (openAiClient) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const segStart = Date.now();
        try {
          const mp3 = await openAiClient.audio.speech.create({
            model: 'tts-1-hd',
            voice: openAiVoiceMap[params.voiceRole],
            input: segmentText,
          });
          const buf = Buffer.from(await mp3.arrayBuffer());
          const extracted = extractCleanMpegFrames(buf);
          if (
            isValidMp3Buffer(buf) &&
            extracted.frameCount > 0 &&
            isSpeechSegmentAudioComplete({
              segmentText,
              durationSec: extracted.durationSec,
              byteLength: buf.length,
            })
          ) {
            return {
              rawMp3: buf,
              cleanFrames: extracted.frames,
              durationSec: extracted.durationSec,
              provider: 'openai',
              latencyMs: Date.now() - segStart,
            };
          }
          failedOpenAiAttempts += 1;
          lastError = `OpenAI TTS segment ${segIdx + 1}/${segments.length} incomplete (${extracted.durationSec.toFixed(2)}s, ${buf.length}B)`;
        } catch (err) {
          failedOpenAiAttempts += 1;
          lastError = err instanceof Error ? err.message : 'OpenAI TTS segment error';
        }
      }
    }

    throw new Error(
      `INCOMPLETE_AUDIO_SEGMENT_${segIdx + 1}_OF_${segments.length}: ${lastError}`
    );
  };

  try {
    const completedSegments: Array<{
      rawMp3: Buffer;
      cleanFrames: Buffer;
      durationSec: number;
      provider: 'fish' | 'openai';
      latencyMs: number;
      charLen: number;
    }> = [];

    for (let i = 0; i < segments.length; i += 1) {
      const segText = segments[i]!;
      const res = await synthesizeValidatedSegment(segText, i);
      completedSegments.push({ ...res, charLen: segText.length });
    }

    let finalMp3Buf: Buffer;
    let totalDurationSec = completedSegments.reduce((acc, s) => acc + s.durationSec, 0);
    let reasonsEndSec: number | undefined;

    if (
      insertVerdictPauseBeforeIndex > 0 &&
      insertVerdictPauseBeforeIndex < completedSegments.length
    ) {
      const prePause = completedSegments.slice(0, insertVerdictPauseBeforeIndex);
      const postPause = completedSegments.slice(insertVerdictPauseBeforeIndex);
      const pause = buildSilentMp3FramesBuffer(
        1.4,
        prePause[prePause.length - 1]?.cleanFrames
      );
      reasonsEndSec = Number(
        (prePause.reduce((acc, s) => acc + s.durationSec, 0) + pause.durationSec).toFixed(2)
      );
      totalDurationSec += pause.durationSec;
      finalMp3Buf = Buffer.concat([
        ...prePause.map((s) => s.cleanFrames),
        pause.frames,
        ...postPause.map((s) => s.cleanFrames),
      ]);
    } else {
      finalMp3Buf =
        completedSegments.length === 1
          ? completedSegments[0]!.rawMp3
          : Buffer.concat(completedSegments.map((s) => s.cleanFrames));
    }

    if (
      !isValidMp3Buffer(finalMp3Buf) ||
      !isSpeechSegmentAudioComplete({
        segmentText: spokenText,
        durationSec: totalDurationSec,
        byteLength: finalMp3Buf.length,
      })
    ) {
      throw new Error(
        `INCOMPLETE_STITCHED_AUDIO: duration ${totalDurationSec.toFixed(2)}s for ${spokenText.length} chars`
      );
    }

    await writeBufferAtomically(fullPath, finalMp3Buf);
    await persistGeneratedMediaBlob(deterministicName, 'audio/mpeg', finalMp3Buf);

    const fishChars = completedSegments
      .filter((s) => s.provider === 'fish')
      .reduce((a, s) => a + s.charLen, 0);
    const openAiChars = completedSegments
      .filter((s) => s.provider === 'openai')
      .reduce((a, s) => a + s.charLen, 0);
    const totalLatencyMs = completedSegments.reduce((a, s) => a + s.latencyMs, 0);

    if (fishChars > 0) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'fish',
        operation: `tts_${params.voiceRole.toLowerCase()}`,
        model: SERVER_CONFIG.models.fishTtsModel,
        mediaCount: completedSegments.filter((s) => s.provider === 'fish').length,
        durationSec: Math.round(totalDurationSec),
        estimatedCostUsd: Number(((fishChars / 1_000_000) * 15).toFixed(5)),
        latencyMs: totalLatencyMs,
      });
    } else if (failedFishAttempts > 0) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'fish',
        operation: `tts_${params.voiceRole.toLowerCase()}_failed`,
        model: SERVER_CONFIG.models.fishTtsModel,
        mediaCount: 0,
        durationSec: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
      }).catch(() => undefined);
    }
    if (openAiChars > 0) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'openai',
        operation: `tts_backup_${params.voiceRole.toLowerCase()}`,
        model: 'tts-1-hd',
        mediaCount: completedSegments.filter((s) => s.provider === 'openai').length,
        durationSec: Math.round(totalDurationSec),
        estimatedCostUsd: Number(((openAiChars / 1000) * 0.03).toFixed(5)),
        latencyMs: totalLatencyMs,
      });
    } else if (failedOpenAiAttempts > 0) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'openai',
        operation: `tts_backup_${params.voiceRole.toLowerCase()}_failed`,
        model: 'tts-1-hd',
        mediaCount: 0,
        durationSec: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
      }).catch(() => undefined);
    }

    const dominantProvider: 'fish' | 'openai' = fishChars >= openAiChars ? 'fish' : 'openai';
    return {
      publicUrl: `/generated-assets/${deterministicName}`,
      providerUsed: dominantProvider,
      segmentCount: completedSegments.length,
      totalDurationSec: Number(totalDurationSec.toFixed(2)),
      ...(reasonsEndSec !== undefined ? { reasonsEndSec } : {}),
    };
  } catch (err) {
    if (failedFishAttempts > 0) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'fish',
        operation: `tts_${params.voiceRole.toLowerCase()}_failed`,
        model: SERVER_CONFIG.models.fishTtsModel,
        mediaCount: 0,
        durationSec: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
      }).catch(() => undefined);
    }
    if (failedOpenAiAttempts > 0) {
      await recordProviderUsage({
        caseId: params.caseId,
        jobId: params.jobId,
        provider: 'openai',
        operation: `tts_backup_${params.voiceRole.toLowerCase()}_failed`,
        model: 'tts-1-hd',
        mediaCount: 0,
        durationSec: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
      }).catch(() => undefined);
    }
    console.warn(
      '[MediaPipeline] Full spoken clip synthesis failed completion integrity:',
      err instanceof Error ? err.message : 'error'
    );
    if (params.requireCompleteAudio) {
      throw err;
    }
    return {};
  }
}


