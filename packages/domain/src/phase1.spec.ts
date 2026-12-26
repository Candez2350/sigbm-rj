import { describe, expect, it } from 'vitest';
import {
  GENESIS_AUDIT_HASH,
  Money,
  CalendarDeadlineService,
  AesGcmCrypto,
  maskCpf,
  generateUuidV7,
  isUuidV7,
  computeAuditEntryHash,
  verifyAuditChain,
  assertGestorAccountantExclusivity,
  validateCommissionComposition,
  resolveOperationalAuthorityUnit,
  SodViolationError,
  type OrgUnitHierarchyNode,
  type RoleAssignmentSnapshot,
} from './index.js';

describe('UUIDv7', () => {
  it('generates valid RFC 9562 UUIDv7 values that are time-ordered', () => {
    const a = generateUuidV7(1700000000000);
    const b = generateUuidV7(1700000001000);
    expect(isUuidV7(a)).toBe(true);
    expect(isUuidV7(b)).toBe(true);
    expect(b > a).toBe(true);
  });
});

describe('Money', () => {
  it('performs exact decimal arithmetic using integer cents', () => {
    const a = Money.fromDecimal('100.10');
    const b = Money.fromDecimal('200.20');
    expect(a.add(b).toDecimalString()).toBe('300.30');
    expect(b.subtract(a).toDecimalString()).toBe('100.10');
    expect(Money.fromDecimal('100.00').multiplyRatio(1, 3).toDecimalString()).toBe('33.33');
    expect(Money.fromDecimal('100.00').multiplyRatio(2, 3).toDecimalString()).toBe('66.67');
  });
});

describe('CalendarDeadlineService (Art. 97)', () => {
  it('calculates calendar days across weekends and leap years', () => {
    const start = new Date('2024-02-20T12:00:00Z');
    const plus10 = CalendarDeadlineService.addCalendarDays(start, 10);
    expect(plus10.toISOString().slice(0, 10)).toBe('2024-03-01');
  });

  it('clamps calendar months on Jan 31 + 1 month', () => {
    const jan31 = new Date('2025-01-31T00:00:00Z');
    const feb = CalendarDeadlineService.addCalendarMonths(jan31, 1);
    expect(feb.toISOString().slice(0, 10)).toBe('2025-02-28');
    const jan31Leap = new Date('2024-01-31T00:00:00Z');
    expect(CalendarDeadlineService.addCalendarMonths(jan31Leap, 1).toISOString().slice(0, 10)).toBe(
      '2024-02-29',
    );
  });

  it('classifies D-15, D-5, D-1, VENCIDO and OK alert levels', () => {
    const ref = new Date('2026-06-01T00:00:00Z');
    expect(CalendarDeadlineService.classifyAlertLevel(new Date('2026-06-20T00:00:00Z'), ref)).toBe('OK');
    expect(CalendarDeadlineService.classifyAlertLevel(new Date('2026-06-16T00:00:00Z'), ref)).toBe('D-15');
    expect(CalendarDeadlineService.classifyAlertLevel(new Date('2026-06-06T00:00:00Z'), ref)).toBe('D-5');
    expect(CalendarDeadlineService.classifyAlertLevel(new Date('2026-06-02T00:00:00Z'), ref)).toBe('D-1');
    expect(CalendarDeadlineService.classifyAlertLevel(new Date('2026-05-31T00:00:00Z'), ref)).toBe(
      'VENCIDO',
    );
  });
});

describe('LGPD Crypto', () => {
  it('encrypts/decrypts with AES-256-GCM and masks CPF', () => {
    const crypto = new AesGcmCrypto(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );
    const enc = crypto.encrypt('12345678901');
    expect(enc).not.toContain('12345678901');
    expect(crypto.decrypt(enc)).toBe('12345678901');
    expect(maskCpf('123.456.789-01')).toBe('***.456.789-**');
  });
});

describe('Audit hash chain', () => {
  it('verifies intact chain and detects tampering', () => {
    const e1Payload = {
      id: generateUuidV7(),
      actorId: generateUuidV7(),
      roleAtTime: 'GESTOR_BENS_MOVEIS',
      unitId: generateUuidV7(),
      orgaoId: generateUuidV7(),
      ugId: generateUuidV7(),
      action: 'CREATE',
      entityType: 'assets',
      entityId: generateUuidV7(),
      beforeJson: null,
      afterJson: { status: 'INGRESSO_RECEBIDO' },
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
      seiReference: 'SEI-001',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const e1 = {
      ...e1Payload,
      prevHash: GENESIS_AUDIT_HASH,
      entryHash: computeAuditEntryHash(GENESIS_AUDIT_HASH, e1Payload),
    };

    const e2Payload = {
      ...e1Payload,
      id: generateUuidV7(),
      action: 'UPDATE',
      afterJson: { status: 'INCORPORADO_ARMAZENADO' },
    };
    const e2 = {
      ...e2Payload,
      prevHash: e1.entryHash,
      entryHash: computeAuditEntryHash(e1.entryHash, e2Payload),
    };

    expect(verifyAuditChain([e1, e2]).valid).toBe(true);

    const tampered = [e1, { ...e2, afterJson: { status: 'BAIXADO_DEFINITIVO' } }];
    expect(verifyAuditChain(tampered).valid).toBe(false);
    expect(verifyAuditChain(tampered).brokenAtIndex).toBe(1);
  });
});

describe('SoD Rules', () => {
  const ugId = generateUuidV7();
  const userId = generateUuidV7();

  it('blocks GESTOR_BENS_MOVEIS + CONTABILIDADE_SETORIAL in same UG', () => {
    const existing: RoleAssignmentSnapshot[] = [
      {
        userId,
        unitId: ugId,
        ugId,
        role: 'GESTOR_BENS_MOVEIS',
        status: 'ACTIVE',
        validFrom: new Date('2026-01-01T00:00:00Z'),
      },
    ];
    expect(() =>
      assertGestorAccountantExclusivity(
        existing,
        userId,
        ugId,
        'CONTABILIDADE_SETORIAL',
        new Date('2026-06-01T00:00:00Z'),
      ),
    ).toThrowError(SodViolationError);

    // Allowed in a different UG
    expect(() =>
      assertGestorAccountantExclusivity(
        existing,
        userId,
        generateUuidV7(),
        'CONTABILIDADE_SETORIAL',
        new Date('2026-06-01T00:00:00Z'),
      ),
    ).not.toThrow();
  });

  it('enforces commission composition and custodian independence (Arts. 23, 59, 79)', () => {
    const u1 = generateUuidV7();
    const u2 = generateUuidV7();
    const u3 = generateUuidV7();
    const custodian = generateUuidV7();

    // Valid
    expect(() =>
      validateCommissionComposition({
        targetUnitId: ugId,
        doerjActNumber: 'DOERJ-2026-123',
        members: [
          { userId: u1, employmentType: 'EFETIVO' },
          { userId: u2, employmentType: 'COMISSIONADO' },
          { userId: u3, employmentType: 'COMISSIONADO' },
        ],
        activeAssetCustodiansForTargetUnit: [custodian],
      }),
    ).not.toThrow();

    // Missing DOERJ
    expect(() =>
      validateCommissionComposition({
        targetUnitId: ugId,
        doerjActNumber: '',
        members: [
          { userId: u1, employmentType: 'EFETIVO' },
          { userId: u2, employmentType: 'COMISSIONADO' },
          { userId: u3, employmentType: 'COMISSIONADO' },
        ],
        activeAssetCustodiansForTargetUnit: [],
      }),
    ).toThrowError(/DOERJ/);

    // Fewer than 3 members
    expect(() =>
      validateCommissionComposition({
        targetUnitId: ugId,
        doerjActNumber: 'DOERJ-1',
        members: [
          { userId: u1, employmentType: 'EFETIVO' },
          { userId: u2, employmentType: 'COMISSIONADO' },
        ],
        activeAssetCustodiansForTargetUnit: [],
      }),
    ).toThrowError(/mínimo obrigatório de 3/);

    // No EFETIVO member
    expect(() =>
      validateCommissionComposition({
        targetUnitId: ugId,
        doerjActNumber: 'DOERJ-1',
        members: [
          { userId: u1, employmentType: 'COMISSIONADO' },
          { userId: u2, employmentType: 'TEMPORARIO' },
          { userId: u3, employmentType: 'TERCEIRIZADO' },
        ],
        activeAssetCustodiansForTargetUnit: [],
      }),
    ).toThrowError(/EFETIVO/);

    // Target unit custodian in commission
    expect(() =>
      validateCommissionComposition({
        targetUnitId: ugId,
        doerjActNumber: 'DOERJ-1',
        members: [
          { userId: u1, employmentType: 'EFETIVO' },
          { userId: u2, employmentType: 'COMISSIONADO' },
          { userId: custodian, employmentType: 'EFETIVO' },
        ],
        activeAssetCustodiansForTargetUnit: [custodian],
      }),
    ).toThrowError(/responsável patrimonial/);
  });

  it('applies Art. 99 transitional UG inheritance when UA lacks structured sector', () => {
    const ug: OrgUnitHierarchyNode = {
      id: ugId,
      parentId: null,
      type: 'UG',
      ugId,
      hasStructuredAssetSector: true,
    };
    const uaUnstructured: OrgUnitHierarchyNode = {
      id: generateUuidV7(),
      parentId: ugId,
      type: 'UA',
      ugId,
      hasStructuredAssetSector: false,
    };
    const uaStructured: OrgUnitHierarchyNode = {
      id: generateUuidV7(),
      parentId: ugId,
      type: 'UA',
      ugId,
      hasStructuredAssetSector: true,
    };

    const map = new Map<string, OrgUnitHierarchyNode>([
      [ug.id, ug],
      [uaUnstructured.id, uaUnstructured],
      [uaStructured.id, uaStructured],
    ]);

    expect(resolveOperationalAuthorityUnit(uaUnstructured, map)).toEqual({
      authorityUnitId: ug.id,
      inheritedFromUg: true,
    });
    expect(resolveOperationalAuthorityUnit(uaStructured, map)).toEqual({
      authorityUnitId: uaStructured.id,
      inheritedFromUg: false,
    });
  });
});
