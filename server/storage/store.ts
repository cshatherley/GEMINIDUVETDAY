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
  | 'server_vault';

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

// Optional Firestore Enterprise backing when firebase-applet-config.json exists
let firestoreDb: FirebaseFirestore.Firestore | null = null;
let firestoreInitChecked = false;

async function getOptionalFirestore(): Promise<FirebaseFirestore.Firestore | null> {
  if (firestoreInitChecked) return firestoreDb;
  firestoreInitChecked = true;
  try {
    const cfgPath = path.resolve('firebase-applet-config.json');
    if (!fsSync.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fsSync.readFileSync(cfgPath, 'utf8'));
    if (!raw?.projectId || !raw?.firestoreDatabaseId) return null;

    const adminAppMod = await import('firebase-admin/app');
    const adminFsMod = await import('firebase-admin/firestore');
    const app =
      adminAppMod.getApps().length > 0
        ? adminAppMod.getApps()[0]!
        : adminAppMod.initializeApp({ projectId: raw.projectId });
    firestoreDb = adminFsMod.getFirestore(app, raw.firestoreDatabaseId);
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
