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
import OpenAI from 'openai';
import { SERVER_CONFIG, getProviderKey } from '../../config.js';
import { recordProviderUsage } from '../../security/session-auth.js';
import { persistGeneratedMediaBlob } from '../../storage/store.js';

function opaqueHash(seed: string): string {
  return crypto
    .createHash('sha256')
    .update(`${seed}:${crypto.randomBytes(6).toString('hex')}`)
    .digest('hex')
    .slice(0, 14);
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
  aspect?: '1024x1024' | '1536x1024' | '1024x1536';
  skipExternalForUnitTest?: boolean;
}): Promise<{ publicUrl: string; generatedLive: boolean }> {
  const outDir = path.resolve(SERVER_CONFIG.generatedAssetsDir);
  await fs.mkdir(outDir, { recursive: true });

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
        await fs.writeFile(path.join(outDir, filename), imgBuffer);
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
  await fs.writeFile(path.join(outDir, filename), svg, 'utf8');
  await persistGeneratedMediaBlob(filename, 'image/svg+xml', Buffer.from(svg, 'utf8'));
  return { publicUrl: `/generated-assets/${filename}`, generatedLive: false };
}

/**
 * Synthesizes distinct spoken audio via Fish Audio (`api.fish.audio/v1/tts`)
 * with clean fallback to OpenAI `tts-1-hd` if Fish Audio rejects or times out.
 * Never logs keys. Caches static announcements (like the Umpire greeting) by hash!
 */
export async function synthesizeSpokenClip(params: {
  caseId?: string;
  jobId?: string;
  text: string;
  voiceRole: 'UMPIRE_CLERK' | 'PRESIDING_JUDGE' | 'OPPOSING_COUNSEL' | 'AUDIO_EXHIBIT';
  cacheKey?: string;
  skipExternalForUnitTest?: boolean;
}): Promise<{ publicUrl?: string; providerUsed?: 'fish' | 'openai' }> {
  if (params.skipExternalForUnitTest || !params.text.trim()) {
    return {};
  }

  const outDir = path.resolve(SERVER_CONFIG.generatedAssetsDir);
  await fs.mkdir(outDir, { recursive: true });

  const deterministicName = params.cacheKey
    ? `audio_${crypto.createHash('sha256').update(params.cacheKey).digest('hex').slice(0, 14)}.mp3`
    : `audio_${opaqueHash(params.voiceRole)}.mp3`;
  const fullPath = path.join(outDir, deterministicName);

  if (params.cacheKey && fsSync.existsSync(fullPath)) {
    return { publicUrl: `/generated-assets/${deterministicName}`, providerUsed: 'fish' };
  }

  // 1. Primary: Fish Audio Neural TTS
  const fishKey = getProviderKey('FISH_API_KEY');
  if (fishKey) {
    const startMs = Date.now();
    try {
      // Verified Fish Audio English voice references from M0 probe
      const fishVoiceByRole: Record<typeof params.voiceRole, string | undefined> = {
        UMPIRE_CLERK: '536d3a5e000945adb7038665781a4aca', // Ethan (measured clerk)
        PRESIDING_JUDGE: '933563129e564b19a115bedd57b7406a', // Sarah (judicial gravitas)
        OPPOSING_COUNSEL: '802e3bc2b27e49c2995d23ef70e6ac89', // Energetic advocate
        AUDIO_EXHIBIT: '536d3a5e000945adb7038665781a4aca',
      };

      const res = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fishKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: params.text.slice(0, 3800),
          reference_id: fishVoiceByRole[params.voiceRole],
          format: 'mp3',
          mp3_bitrate: 128,
        }),
      });

      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 256) {
          await fs.writeFile(fullPath, buf);
          await persistGeneratedMediaBlob(deterministicName, 'audio/mpeg', buf);
          await recordProviderUsage({
            caseId: params.caseId,
            jobId: params.jobId,
            provider: 'fish',
            operation: `tts_${params.voiceRole.toLowerCase()}`,
            model: 'fish-tts-v1',
            mediaCount: 1,
            estimatedCostUsd: Number(((params.text.length / 1000) * 0.015).toFixed(5)),
            latencyMs: Date.now() - startMs,
          });
          return { publicUrl: `/generated-assets/${deterministicName}`, providerUsed: 'fish' };
        }
      }
    } catch {
      // Fall through to OpenAI TTS backup
    }
  }

  // 2. Backup: OpenAI TTS (`tts-1-hd`)
  const openAiKey = getProviderKey('OPENAI_API_KEY');
  if (openAiKey) {
    const startMs = Date.now();
    try {
      const client = new OpenAI({ apiKey: openAiKey, timeout: 45_000 });
      const voiceMap: Record<typeof params.voiceRole, 'onyx' | 'nova' | 'echo' | 'fable'> = {
        UMPIRE_CLERK: 'fable',
        PRESIDING_JUDGE: 'nova',
        OPPOSING_COUNSEL: 'onyx',
        AUDIO_EXHIBIT: 'echo',
      };
      const mp3 = await client.audio.speech.create({
        model: 'tts-1-hd',
        voice: voiceMap[params.voiceRole],
        input: params.text.slice(0, 3800),
      });
      const buf = Buffer.from(await mp3.arrayBuffer());
      if (buf.length > 256) {
        await fs.writeFile(fullPath, buf);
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
