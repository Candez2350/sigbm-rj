import type { DecretoRole, EmploymentType } from './roles.js';

export class SodViolationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SodViolationError';
    this.code = code;
  }
}

export interface RoleAssignmentSnapshot {
  userId: string;
  unitId: string;
  ugId: string;
  role: DecretoRole;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  validFrom: Date;
  validUntil?: Date | null;
  isSubstitute?: boolean;
  substitutingAssignmentId?: string | null;
  doerjActNumber?: string | null;
}

export interface CommissionMemberInput {
  userId: string;
  employmentType: EmploymentType;
  technicalQualification?: string | null;
  hasExternalTechnicalJustification?: boolean;
}

export interface CommissionValidationInput {
  targetUnitId: string;
  doerjActNumber: string | null | undefined;
  members: CommissionMemberInput[];
  activeAssetCustodiansForTargetUnit: string[];
}

export interface OrgUnitHierarchyNode {
  id: string;
  parentId: string | null;
  type: 'SISLOG' | 'ORGAO' | 'UG' | 'UA' | 'SUBUNIDADE' | 'LOCALIDADE';
  ugId: string | null;
  hasStructuredAssetSector: boolean;
}

/**
 * Checks whether a role assignment is currently effective at referenceDate.
 */
export function isRoleAssignmentActive(
  assignment: RoleAssignmentSnapshot,
  referenceDate: Date = new Date(),
): boolean {
  if (assignment.status !== 'ACTIVE') return false;
  if (assignment.validFrom.getTime() > referenceDate.getTime()) return false;
  if (assignment.validUntil && assignment.validUntil.getTime() < referenceDate.getTime()) {
    return false;
  }
  return true;
}

/**
 * SoD Rule: GESTOR_BENS_MOVEIS and CONTABILIDADE_SETORIAL are mutually exclusive
 * within the same UG (Arts. 17 VI, 63, 67, 83, 86).
 */
export function assertGestorAccountantExclusivity(
  existingAssignments: RoleAssignmentSnapshot[],
  candidateUserId: string,
  candidateUgId: string,
  candidateRole: DecretoRole,
  referenceDate: Date = new Date(),
): void {
  const conflictingRole: DecretoRole | null =
    candidateRole === 'GESTOR_BENS_MOVEIS'
      ? 'CONTABILIDADE_SETORIAL'
      : candidateRole === 'CONTABILIDADE_SETORIAL'
        ? 'GESTOR_BENS_MOVEIS'
        : null;

  if (!conflictingRole) return;

  const conflict = existingAssignments.find(
    (a) =>
      a.userId === candidateUserId &&
      a.ugId === candidateUgId &&
      a.role === conflictingRole &&
      isRoleAssignmentActive(a, referenceDate),
  );

  if (conflict) {
    throw new SodViolationError(
      'SOD_GESTOR_CONTABILIDADE_CONFLICT',
      `Violação de SoD (Arts. 17 VI, 63, 83): o usuário não pode acumular ${candidateRole} e ${conflictingRole} na mesma UG.`,
    );
  }
}

/**
 * SoD Rule: Commission independence and minimum composition (Arts. 23, 59, 79).
 * - doerjActNumber is mandatory.
 * - At least 3 distinct members.
 * - At least 1 member with employmentType === 'EFETIVO'.
 * - Asset custodian(s) responsible for targetUnitId cannot join the commission auditing their own unit.
 */
export function validateCommissionComposition(input: CommissionValidationInput): void {
  if (!input.doerjActNumber || input.doerjActNumber.trim().length === 0) {
    throw new SodViolationError(
      'COMMISSION_DOERJ_REQUIRED',
      'A designação de Comissão exige número de ato publicado no DOERJ (Arts. 23, 59, 79).',
    );
  }

  const uniqueMemberIds = new Set(input.members.map((m) => m.userId));
  if (uniqueMemberIds.size < 3) {
    throw new SodViolationError(
      'COMMISSION_MIN_MEMBERS',
      `Comissão inválida: mínimo obrigatório de 3 membros distintos (recebido: ${uniqueMemberIds.size}).`,
    );
  }

  const hasEfetivo = input.members.some((m) => m.employmentType === 'EFETIVO');
  if (!hasEfetivo) {
    throw new SodViolationError(
      'COMMISSION_REQUIRES_EFETIVO',
      'Comissão inválida: é obrigatório ao menos 1 servidor com vínculo EFETIVO.',
    );
  }

  const custodianSet = new Set(input.activeAssetCustodiansForTargetUnit);
  const conflictedMember = input.members.find((m) => custodianSet.has(m.userId));
  if (conflictedMember) {
    throw new SodViolationError(
      'COMMISSION_CUSTODIAN_CONFLICT',
      `Violação de SoD (Arts. 23, 59, 79): o responsável patrimonial da unidade-alvo (${conflictedMember.userId}) não pode compor a Comissão que avalia/inventaria os próprios bens sob sua guarda.`,
    );
  }
}

/**
 * Transitional rule (Art. 99): While a UA or Subunidade lacks a structured asset sector
 * (hasStructuredAssetSector === false), the parent UG automatically inherits and executes
 * its operational asset management competences.
 */
export function resolveOperationalAuthorityUnit(
  unit: OrgUnitHierarchyNode,
  unitsById: Map<string, OrgUnitHierarchyNode>,
): { authorityUnitId: string; inheritedFromUg: boolean } {
  if (unit.type === 'UG' || unit.type === 'ORGAO' || unit.type === 'SISLOG') {
    return { authorityUnitId: unit.id, inheritedFromUg: false };
  }

  if (unit.hasStructuredAssetSector) {
    return { authorityUnitId: unit.id, inheritedFromUg: false };
  }

  if (unit.ugId && unitsById.has(unit.ugId)) {
    return { authorityUnitId: unit.ugId, inheritedFromUg: true };
  }

  // Walk parent chain to find enclosing UG
  let cursor = unit.parentId ? unitsById.get(unit.parentId) : undefined;
  const visited = new Set<string>([unit.id]);
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    if (cursor.type === 'UG') {
      return { authorityUnitId: cursor.id, inheritedFromUg: true };
    }
    cursor = cursor.parentId ? unitsById.get(cursor.parentId) : undefined;
  }

  return { authorityUnitId: unit.id, inheritedFromUg: false };
}
