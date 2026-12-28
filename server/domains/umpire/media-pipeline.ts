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
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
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
 * Never logs keys. Caches static announcements (like the Umpire greeting) by hash
 * across both local disk and Firestore!
 */
export async function synthesizeSpokenClip(params: {
  caseId?: string;
  jobId?: string;
  text: string;
  voiceRole: 'UMPIRE_CLERK' | 'PRESIDING_JUDGE' | 'OPPOSING_COUNSEL' | 'AUDIO_EXHIBIT' | 'WITNESS';
  fishVoiceReferenceId?: string;
  cacheKey?: string;
  skipExternalForUnitTest?: boolean;
}): Promise<{ publicUrl?: string; providerUsed?: 'fish' | 'openai' }> {
  const spokenText = params.text
    .replace(/\*[^*\n]{1,280}\*/g, ' ')
    .replace(/\*/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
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
        return { publicUrl: `/generated-assets/${deterministicName}`, providerUsed: 'fish' };
      }
      const rehydrated = await rehydrateGeneratedMediaBlob(deterministicName, outDir);
      if (rehydrated) {
        return { publicUrl: `/generated-assets/${deterministicName}`, providerUsed: 'fish' };
      }
    } catch {
      // Proceed to fresh synthesis below
    }
  }

  // 1. Primary: Fish Audio S3-Pro Neural TTS via official FishAudioClient
  const fishKey = getProviderKey('FISH_API_KEY');
  if (fishKey) {
    const startMs = Date.now();
    try {
      // Verified Fish Audio Live 3 / S3-Pro English preset voice reference IDs
      const fishVoiceByRole: Record<typeof params.voiceRole, string> = {
        UMPIRE_CLERK: '283c705d24334216964ff9ec67c6b987', // Ethan (measured Chief Clerk)
        PRESIDING_JUDGE: 'c4e84d4cd97b4153bcd78560460f1c61', // Patricia (judicial gravitas)
        OPPOSING_COUNSEL: 'b905eff67d954eb7bbe0754e6e62b3ea', // Marco (courtroom advocate)
        AUDIO_EXHIBIT: 'a47bfeff3bc1493cb92a04c8fe4eb762', // Owen (recorded exhibit voice)
        WITNESS: '1c8ce946e6c847e6a3b32a88cce2a1e4', // Clara (default witness if unspecified)
      };

      const fishClient = new FishAudioClient({
        apiKey: fishKey,
        timeoutInSeconds: 35,
        maxRetries: 1,
      });
      const stream = await fishClient.textToSpeech.convert(
        {
          text: spokenText.slice(0, 3800),
          reference_id: params.fishVoiceReferenceId || fishVoiceByRole[params.voiceRole],
          format: 'mp3',
          mp3_bitrate: 128,
        },
        SERVER_CONFIG.models.fishTtsModel
      );
      const buf = Buffer.from(await new Response(stream).arrayBuffer());
      if (isValidMp3Buffer(buf)) {
        await writeBufferAtomically(fullPath, buf);
        await persistGeneratedMediaBlob(deterministicName, 'audio/mpeg', buf);
        await recordProviderUsage({
          caseId: params.caseId,
          jobId: params.jobId,
          provider: 'fish',
          operation: `tts_${params.voiceRole.toLowerCase()}`,
          model: SERVER_CONFIG.models.fishTtsModel,
          mediaCount: 1,
          estimatedCostUsd: Number(((spokenText.length / 1_000_000) * 15).toFixed(5)),
          latencyMs: Date.now() - startMs,
        });
        return { publicUrl: `/generated-assets/${deterministicName}`, providerUsed: 'fish' };
      }
    } catch (err) {
      console.warn(
        '[MediaPipeline] Fish Audio s3-pro TTS fallback triggered:',
        err instanceof Error ? err.message : 'error'
      );
    }
  }

  // 2. Backup: OpenAI TTS (`tts-1-hd`)
  const openAiKey = getProviderKey('OPENAI_API_KEY');
  if (openAiKey) {
    const startMs = Date.now();
    try {
      const client = new OpenAI({ apiKey: openAiKey, timeout: 45_000 });
      const voiceMap: Record<typeof params.voiceRole, 'onyx' | 'nova' | 'echo' | 'fable' | 'shimmer'> = {
        UMPIRE_CLERK: 'fable',
        PRESIDING_JUDGE: 'nova',
        OPPOSING_COUNSEL: 'onyx',
        AUDIO_EXHIBIT: 'echo',
        WITNESS: 'shimmer',
      };
      const mp3 = await client.audio.speech.create({
        model: 'tts-1-hd',
        voice: voiceMap[params.voiceRole],
        input: spokenText.slice(0, 3800),
      });
      const buf = Buffer.from(await mp3.arrayBuffer());
      if (isValidMp3Buffer(buf)) {
        await writeBufferAtomically(fullPath, buf);
        await persistGeneratedMediaBlob(deterministicName, 'audio/mpeg', buf);
        await recordProviderUsage({
          caseId: params.caseId,
          jobId: params.jobId,
          provider: 'openai',
          operation: `tts_backup_${params.voiceRole.toLowerCase()}`,
          model: 'tts-1-hd',
          mediaCount: 1,
          estimatedCostUsd: Number(((params.text.length / 1000) * 0.03).toFixed(5)),
          latencyMs: Date.now() - startMs,
        });
        return { publicUrl: `/generated-assets/${deterministicName}`, providerUsed: 'openai' };
      }
    } catch {
      // Non-fatal; written transcript remains available
    }
  }

  return {};
}

