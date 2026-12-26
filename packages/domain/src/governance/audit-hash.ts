import { sha256Hex } from '../shared/crypto.js';

export const GENESIS_AUDIT_HASH = '0'.repeat(64);

export interface AuditHashPayload {
  id: string;
  actorId: string;
  roleAtTime: string;
  unitId: string | null;
  orgaoId: string | null;
  ugId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson: unknown;
  afterJson: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  seiReference: string | null;
  createdAt: string;
}

export interface AuditChainEntry extends AuditHashPayload {
  prevHash: string;
  entryHash: string;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  return `{${sortedKeys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeAuditEntryHash(prevHash: string, payload: AuditHashPayload): string {
  const canonical = stableStringify({
    id: payload.id,
    actorId: payload.actorId,
    roleAtTime: payload.roleAtTime,
    unitId: payload.unitId,
    orgaoId: payload.orgaoId,
    ugId: payload.ugId,
    action: payload.action,
    entityType: payload.entityType,
    entityId: payload.entityId,
    beforeJson: payload.beforeJson ?? null,
    afterJson: payload.afterJson ?? null,
    ipAddress: payload.ipAddress ?? null,
    userAgent: payload.userAgent ?? null,
    seiReference: payload.seiReference ?? null,
    createdAt: payload.createdAt,
  });
  return sha256Hex(`${prevHash}||${canonical}`);
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtIndex?: number;
  brokenEntryId?: string;
  reason?: string;
}

export function verifyAuditChain(entries: AuditChainEntry[]): AuditChainVerificationResult {
  let expectedPrev = GENESIS_AUDIT_HASH;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;

    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenAtIndex: i,
        brokenEntryId: entry.id,
        reason: `prev_hash divergente no índice ${i}: esperado ${expectedPrev}, encontrado ${entry.prevHash}`,
      };
    }

    const recomputed = computeAuditEntryHash(entry.prevHash, entry);
    if (entry.entryHash !== recomputed) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenAtIndex: i,
        brokenEntryId: entry.id,
        reason: `entry_hash adulterado no índice ${i}: esperado ${recomputed}, encontrado ${entry.entryHash}`,
      };
    }

    expectedPrev = entry.entryHash;
  }

  return { valid: true, checkedCount: entries.length };
}
