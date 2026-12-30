/**
 * THE RECORD STANDS — Sealed Truth Vault Repository
 *
 * HARD ARCHITECTURAL SECURITY BOUNDARY:
 * 1. Once sealed during Umpire compilation, a CanonicalTruthPrivate record is immutable.
 * 2. Every read after compilation MUST prove that VerdictLocked has been committed
 *    in the independent `verdicts_locked` repository, OR be invoked with an explicit
 *    internal compilation validation capability BEFORE the case enters gameplay.
 * 3. Never imported by `server/domains/judge/`, `server/domains/referee/`,
 *    `server/domains/opposition/`, or any public case/dossier endpoint.
 */

import type { SavedJudgeDeliberationInputAudit } from '../../../src/shared/dev-types.js';
import type { VerdictLockedPublic } from '../../../src/shared/types.js';
import { DomainRepository } from '../../storage/store.js';
import {
  CanonicalTruthPrivateSchema,
  HiddenEvidenceVaultSchema,
  computeCanonicalTruthHash,
  type CanonicalTruthPrivate,
  type HiddenEvidenceVault,
  type OpposingCounselPrivateBrief,
  type PersonaScopedKnowledge,
} from './schema.js';

export class SecurityIsolationViolationError extends Error {
  public readonly statusCode = 403;
  constructor(message: string) {
    super(`SECURITY_ISOLATION_VIOLATION: ${message}`);
    this.name = 'SecurityIsolationViolationError';
  }
}

export function createTruthVaultRepositories(baseDir?: string) {
  const truthRepo = new DomainRepository<CanonicalTruthPrivate>('truth_vault', {
    immutableOnceWritten: true,
    baseDir,
  });
  const personaRepo = new DomainRepository<PersonaScopedKnowledge>('persona_vault', {
    baseDir,
  });
  const opposingRepo = new DomainRepository<OpposingCounselPrivateBrief>('opposing_vault', {
    baseDir,
  });
  const lockedVerdictRepo = new DomainRepository<VerdictLockedPublic>('verdicts_locked', {
    immutableOnceWritten: true,
    baseDir,
  });
  const judgeAuditRepo = new DomainRepository<SavedJudgeDeliberationInputAudit>(
    'judge_audit_vault',
    {
      baseDir,
    }
  );
  const hiddenEvidenceRepo = new DomainRepository<HiddenEvidenceVault>('hidden_evidence_vault', {
    baseDir,
  });

  return {
    /**
     * Seal and freeze the canonical truth ledger during Umpire compilation.
     * Recomputes and verifies the SHA-256 hash before writing once-and-forever.
     */
    async sealCanonicalTruth(
      input: Omit<CanonicalTruthPrivate, 'truthHash' | 'sealedAt'>
    ): Promise<CanonicalTruthPrivate> {
      const truthHash = computeCanonicalTruthHash(input);
      const existing = await truthRepo.get(input.caseId);
      if (existing && existing.truthHash === truthHash) {
        return existing;
      }
      const full: CanonicalTruthPrivate = CanonicalTruthPrivateSchema.parse({
        ...input,
        truthHash,
        sealedAt: new Date().toISOString(),
      });
      await truthRepo.put(full.caseId, full);
      return full;
    },

    /**
     * Verify integrity of the frozen truth hash without leaking any contents.
     */
    async verifyTruthHashIntegrity(
      caseId: string,
      expectedHash?: string
    ): Promise<{ intact: boolean; truthHash: string }> {
      const rec = await truthRepo.get(caseId);
      if (!rec) {
        throw new Error(`No sealed truth vault entry exists for case ${caseId}`);
      }
      const { truthHash, sealedAt: _sealedAt, ...rest } = rec;
      const recomputed = computeCanonicalTruthHash(rest);
      const intact =
        recomputed === truthHash && (!expectedHash || expectedHash === truthHash);
      return { intact, truthHash };
    },

    /**
     * Unseal canonical truth ONLY after verifying in `verdicts_locked` that
     * the Judge's independent verdict is already committed and immutably locked!
     */
    async readTruthAfterVerdictLock(caseId: string): Promise<{
      truth: CanonicalTruthPrivate;
      lockedVerdict: VerdictLockedPublic;
    }> {
      const lockedVerdict = await lockedVerdictRepo.get(caseId);
      if (!lockedVerdict || lockedVerdict.immutableLock !== true) {
        throw new SecurityIsolationViolationError(
          `Truth Vault for case ${caseId} is SEALED. Verdict must be committed and locked before truth reveal is accessible.`
        );
      }
      const truth = await truthRepo.get(caseId);
      if (!truth) {
        throw new Error(`Truth Vault record missing for case ${caseId}`);
      }
      const { truthHash, sealedAt: _sealedAt, ...rest } = truth;
      if (computeCanonicalTruthHash(rest) !== truthHash) {
        throw new SecurityIsolationViolationError(
          `Truth hash mismatch detected on case ${caseId}; ledger integrity check failed.`
        );
      }
      return { truth, lockedVerdict };
    },

    /**
     * Read-only Developer Debug Mode access to the original immutable CanonicalTruthPrivate.
     * Requires an explicit `verifiedDeveloperMode: true` capability checked by `requireDeveloperSession`.
     * Verifies SHA-256 hash integrity on every read and returns a deep-frozen clone so
     * Developer Mode can NEVER mutate the sealed truth or leak into gameplay services.
     */
    async readSealedTruthForDeveloperAudit(
      caseId: string,
      capability: { verifiedDeveloperMode: true }
    ): Promise<CanonicalTruthPrivate> {
      if (!capability || capability.verifiedDeveloperMode !== true) {
        throw new SecurityIsolationViolationError(
          `Developer Debug Mode capability required to inspect sealed truth for case ${caseId} prior to verdict lock.`
        );
      }
      const truth = await truthRepo.get(caseId);
      if (!truth) {
        throw new Error(`Truth Vault record missing for case ${caseId}`);
      }
      const { truthHash, sealedAt: _sealedAt, ...rest } = truth;
      if (computeCanonicalTruthHash(rest) !== truthHash) {
        throw new SecurityIsolationViolationError(
          `Truth hash mismatch detected on case ${caseId}; sealed ledger integrity check failed.`
        );
      }
      return Object.freeze(structuredClone(truth));
    },

    /**
     * Save or load strictly scoped single-character knowledge (`caseId:characterId`).
     * A character session can ONLY query its own `characterId` key.
     */
    async savePersonaKnowledge(persona: PersonaScopedKnowledge): Promise<void> {
      await personaRepo.put(`${persona.caseId}:${persona.characterId}`, persona);
    },

    async getSinglePersonaKnowledge(
      caseId: string,
      characterId: string
    ): Promise<PersonaScopedKnowledge | null> {
      return personaRepo.get(`${caseId}:${characterId}`);
    },

    async updatePersonaDynamicState(
      caseId: string,
      characterId: string,
      updater: (
        state: PersonaScopedKnowledge['dynamicState']
      ) => PersonaScopedKnowledge['dynamicState']
    ): Promise<PersonaScopedKnowledge> {
      return personaRepo.transact(`${caseId}:${characterId}`, (curr) => {
        if (!curr) {
          throw new Error(`Persona ${characterId} not found in case ${caseId}`);
        }
        const next: PersonaScopedKnowledge = {
          ...curr,
          dynamicState: updater(curr.dynamicState),
        };
        return { next, result: next };
      });
    },

    /**
     * Opposing counsel brief — isolated from Truth Vault and Player Notebook.
     */
    async saveOpposingBrief(brief: OpposingCounselPrivateBrief): Promise<void> {
      await opposingRepo.put(brief.caseId, brief);
    },

    async getOpposingBrief(caseId: string): Promise<OpposingCounselPrivateBrief | null> {
      return opposingRepo.get(caseId);
    },

    /**
     * Item #42: Persist and retrieve a developer-only audit snapshot of the exact verified
     * `JudgeSessionInput`, system prompt, and user payload supplied to the Blind Judge.
     */
    async saveDeveloperJudgeDeliberationInput(
      audit: SavedJudgeDeliberationInputAudit
    ): Promise<void> {
      await judgeAuditRepo.put(audit.caseId, audit);
    },

    async readDeveloperJudgeDeliberationInput(
      caseId: string,
      capability: { verifiedDeveloperMode: true }
    ): Promise<SavedJudgeDeliberationInputAudit | null> {
      if (!capability || capability.verifiedDeveloperMode !== true) {
        throw new SecurityIsolationViolationError(
          `Developer Debug Mode capability required to inspect saved Judge deliberation payload for case ${caseId}.`
        );
      }
      const saved = await judgeAuditRepo.get(caseId);
      return saved ? Object.freeze(structuredClone(saved)) : null;
    },

    /**
     * Section B: Server-only Hidden Evidence Vault (MATERIAL, INCIDENTAL, UNAVAILABLE).
     * Never imported by Judge or Opposing Counsel modules.
     */
    async saveHiddenEvidenceVault(vault: HiddenEvidenceVault): Promise<HiddenEvidenceVault> {
      const parsed = HiddenEvidenceVaultSchema.parse(vault);
      await hiddenEvidenceRepo.put(parsed.caseId, parsed);
      return parsed;
    },

    async getHiddenEvidenceVault(caseId: string): Promise<HiddenEvidenceVault | null> {
      return hiddenEvidenceRepo.get(caseId);
    },

    async updateHiddenEvidenceVault(
      caseId: string,
      updater: (vault: HiddenEvidenceVault) => HiddenEvidenceVault
    ): Promise<HiddenEvidenceVault> {
      return hiddenEvidenceRepo.transact(caseId, (curr) => {
        if (!curr) {
          throw new Error(`Hidden Evidence Vault not found for case ${caseId}`);
        }
        const next = HiddenEvidenceVaultSchema.parse({
          ...updater(curr),
          updatedAt: new Date().toISOString(),
        });
        return { next, result: next };
      });
    },

    /**
     * Internal Referee capability: read frozen sealed truth ONLY to check consistency
     * when writing an on-demand INCIDENTAL document/witness (B16). Never exposed to player,
     * Opposing Counsel, or Blind Judge.
     */
    async readSealedTruthForRefereeConsistencyCheck(
      caseId: string,
      capability: { internalRefereeConsistencyCheck: true }
    ): Promise<CanonicalTruthPrivate | null> {
      if (!capability || capability.internalRefereeConsistencyCheck !== true) {
        throw new SecurityIsolationViolationError(
          `Internal Referee capability required for consistency check on case ${caseId}.`
        );
      }
      const truth = await truthRepo.get(caseId);
      return truth ? Object.freeze(structuredClone(truth)) : null;
    },

    /**
     * Locked verdicts repository — write-once immutable.
     */
    lockedVerdictRepo,
  };
}

export const defaultTruthVault = createTruthVaultRepositories();
