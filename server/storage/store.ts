/**
 * THE RECORD STANDS — Partitioned Durable Transactional Storage
 *
 * Isolates each security domain into its own separate namespace/directory
 * (or Firestore Enterprise collection when firebase-applet-config.json is present).
 * Provides atomic write-rename durability and per-key mutex transactions.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SERVER_CONFIG } from '../config.js';

export type StorageNamespace =
  | 'truth_vault'
  | 'persona_vault'
  | 'opposing_vault'
  | 'cases_public'
  | 'verdicts_locked'
  | 'post_verdict_reveals'
  | 'umpire_jobs'
  | 'case_fingerprints'
  | 'usage_ledger'
  | 'audit_events'
  | 'server_vault'
  | 'generated_media'
  | 'player_accounts'
  | 'player_account_links'
  | 'judge_audit_vault'
  | 'hidden_evidence_vault'
  | 'past_cases_history';

const keyLocks = new Map<string, Promise<unknown>>();

export async function withKeyLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = keyLocks.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  keyLocks.set(lockKey, chained);

  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (keyLocks.get(lockKey) === chained) {
      keyLocks.delete(lockKey);
    }
  }
}

// Optional Firestore Standard backing when FIRESTORE_DATABASE_ID or firebase-applet-config.json is present
let firestoreDb: FirebaseFirestore.Firestore | null = null;
let firestoreInitChecked = false;

async function getOptionalFirestore(): Promise<FirebaseFirestore.Firestore | null> {
  if (process.env.TRS_DISABLE_FIRESTORE === '1') return null;
  if (firestoreInitChecked) return firestoreDb;
  firestoreInitChecked = true;
  try {
    let projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || '';
    let databaseId = process.env.FIRESTORE_DATABASE_ID || '';

    const cfgPath = path.resolve('firebase-applet-config.json');
    if ((!projectId || !databaseId) && fsSync.existsSync(cfgPath)) {
      const raw = JSON.parse(fsSync.readFileSync(cfgPath, 'utf8'));
      projectId = projectId || raw?.projectId || '';
      databaseId = databaseId || raw?.firestoreDatabaseId || '';
    }
    if (!projectId || !databaseId) return null;

    const adminAppMod = await import('firebase-admin/app');
    const adminFsMod = await import('firebase-admin/firestore');
    const app =
      adminAppMod.getApps().length > 0
        ? adminAppMod.getApps()[0]!
        : adminAppMod.initializeApp({ projectId });
    firestoreDb =
      databaseId === '(default)'
        ? adminFsMod.getFirestore(app)
        : adminFsMod.getFirestore(app, databaseId);
    return firestoreDb;
  } catch {
    firestoreDb = null;
    return null;
  }
}

function sanitizeId(id: string): string {
  if (!/^[a-zA-Z0-9._:-]{1,128}$/.test(id)) {
    throw new Error(`Invalid storage record identifier: ${id}`);
  }
  return id.replace(/:/g, '__');
}

function getRecordPath(ns: StorageNamespace, id: string, baseDir?: string): string {
  const root = path.resolve(baseDir || SERVER_CONFIG.dataDir);
  return path.join(root, ns, `${sanitizeId(id)}.json`);
}

export class DomainRepository<T extends object> {
  constructor(
    private readonly namespace: StorageNamespace,
    private readonly options: { immutableOnceWritten?: boolean; baseDir?: string } = {}
  ) {}

  private lockId(id: string): string {
    return `${this.options.baseDir || SERVER_CONFIG.dataDir}:${this.namespace}:${id}`;
  }

  async get(id: string): Promise<T | null> {
    const db = this.options.baseDir ? null : await getOptionalFirestore();
    if (db) {
      const snap = await db.collection(this.namespace).doc(sanitizeId(id)).get();
      if (snap.exists) {
        return snap.data() as T;
      }
    }
    const filePath = getRecordPath(this.namespace, id, this.options.baseDir);
    try {
      const text = await fs.readFile(filePath, 'utf8');
      return JSON.parse(text) as T;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw err;
    }
  }

  async put(id: string, record: T): Promise<void> {
    await withKeyLock(this.lockId(id), async () => {
      if (this.options.immutableOnceWritten) {
        const existing = await this.get(id);
        if (existing !== null) {
          throw new Error(
            `IMMUTABILITY_VIOLATION: Record ${id} in domain ${this.namespace} is sealed and cannot be modified.`
          );
        }
      }

      const filePath = getRecordPath(this.namespace, id, this.options.baseDir);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      const serialized = JSON.stringify(record, null, 2);
      await fs.writeFile(tmpPath, serialized, 'utf8');
      await fs.rename(tmpPath, filePath);

      const db = this.options.baseDir ? null : await getOptionalFirestore();
      if (db) {
        const clean = JSON.parse(serialized) as FirebaseFirestore.DocumentData;
        if (this.options.immutableOnceWritten) {
          await db.collection(this.namespace).doc(sanitizeId(id)).create(clean);
        } else {
          await db.collection(this.namespace).doc(sanitizeId(id)).set(clean);
        }
      }
    });
  }

  async transact<R>(
    id: string,
    mutator: (current: T | null) => Promise<{ next: T; result: R }> | { next: T; result: R }
  ): Promise<R> {
    if (this.options.immutableOnceWritten) {
      throw new Error(`IMMUTABILITY_VIOLATION: Cannot mutate immutable domain ${this.namespace}`);
    }
    return withKeyLock(this.lockId(id), async () => {
      const current = await this.get(id);
      const { next, result } = await mutator(current);
      const filePath = getRecordPath(this.namespace, id, this.options.baseDir);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      const serialized = JSON.stringify(next, null, 2);
      await fs.writeFile(tmpPath, serialized, 'utf8');
      await fs.rename(tmpPath, filePath);

      const db = this.options.baseDir ? null : await getOptionalFirestore();
      if (db) {
        await db
          .collection(this.namespace)
          .doc(sanitizeId(id))
          .set(JSON.parse(serialized) as FirebaseFirestore.DocumentData);
      }
      return result;
    });
  }

  async listAll(): Promise<T[]> {
    const db = this.options.baseDir ? null : await getOptionalFirestore();
    if (db) {
      const snap = await db.collection(this.namespace).limit(200).get();
      if (!snap.empty) {
        return snap.docs.map((d) => d.data() as T);
      }
    }
    const dirPath = path.join(
      path.resolve(this.options.baseDir || SERVER_CONFIG.dataDir),
      this.namespace
    );
    try {
      const files = await fs.readdir(dirPath);
      const items: T[] = [];
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          const raw = await fs.readFile(path.join(dirPath, f), 'utf8');
          items.push(JSON.parse(raw) as T);
        } catch {
          // Ignore incomplete tmp files
        }
      }
      return items;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
      throw err;
    }
  }

  async delete(id: string): Promise<void> {
    if (this.options.immutableOnceWritten) {
      throw new Error(`IMMUTABILITY_VIOLATION: Cannot delete sealed domain ${this.namespace}`);
    }
    await withKeyLock(this.lockId(id), async () => {
      const filePath = getRecordPath(this.namespace, id, this.options.baseDir);
      await fs.unlink(filePath).catch(() => undefined);
      const db = this.options.baseDir ? null : await getOptionalFirestore();
      if (db) {
        await db.collection(this.namespace).doc(sanitizeId(id)).delete().catch(() => undefined);
      }
    });
  }
}

interface GeneratedMediaMetaDoc {
  filename: string;
  contentType: string;
  chunkCount: number;
  byteLength: number;
  createdAt: string;
}

interface GeneratedMediaChunkDoc {
  dataB64: string;
}

const mediaMetaRepo = new DomainRepository<GeneratedMediaMetaDoc>('generated_media');
const mediaChunkRepo = new DomainRepository<GeneratedMediaChunkDoc>('generated_media');
const CHUNK_BYTES = 512 * 1024; // ~683 KB base64 per doc, well under Firestore 1 MiB limit

export async function persistGeneratedMediaBlob(
  filename: string,
  contentType: string,
  buf: Buffer
): Promise<void> {
  const db = await getOptionalFirestore();
  if (!db) return; // Local filesystem already has the file when Firestore is unused
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const chunkCount = Math.ceil(buf.length / CHUNK_BYTES);
  for (let i = 0; i < chunkCount; i += 1) {
    const slice = buf.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    await mediaChunkRepo.put(`chunk_${safeName}_${i}`, {
      dataB64: slice.toString('base64'),
    });
  }
  await mediaMetaRepo.put(`meta_${safeName}`, {
    filename: safeName,
    contentType,
    chunkCount,
    byteLength: buf.length,
    createdAt: new Date().toISOString(),
  });
}

export async function rehydrateGeneratedMediaBlob(
  filename: string,
  targetDir: string
): Promise<{ filePath: string; contentType: string } | null> {
  const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const inferredContentType = safeName.endsWith('.mp3')
    ? 'audio/mpeg'
    : safeName.endsWith('.png')
      ? 'image/png'
      : safeName.endsWith('.svg')
        ? 'image/svg+xml'
        : 'application/octet-stream';

  return withKeyLock(`media_rehydrate:${safeName}`, async () => {
    await fs.mkdir(targetDir, { recursive: true });
    const filePath = path.join(targetDir, safeName);
    try {
      const existing = await fs.stat(filePath);
      if (existing.isFile() && existing.size > 256) {
        return { filePath, contentType: inferredContentType };
      }
    } catch {
      // Not yet cached on local container disk; rehydrate from Firestore below
    }

    const meta = await mediaMetaRepo.get(`meta_${safeName}`);
    if (!meta) return null;
    const parts: Buffer[] = [];
    for (let i = 0; i < meta.chunkCount; i += 1) {
      const ch = await mediaChunkRepo.get(`chunk_${safeName}_${i}`);
      if (!ch) return null;
      parts.push(Buffer.from(ch.dataB64, 'base64'));
    }
    const full = Buffer.concat(parts);
    if (full.length <= 256) return null;

    const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmpPath, full);
    await fs.rename(tmpPath, filePath);
    return { filePath, contentType: meta.contentType || inferredContentType };
  });
}


