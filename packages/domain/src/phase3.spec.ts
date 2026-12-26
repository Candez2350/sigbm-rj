import { describe, expect, it } from 'vitest';
import {
  SodViolationError,
  assertDualCustody,
  assertResponsibilityTransferSod,
  resolveCautelaResponsible,
} from './index.js';

describe('Phase 3 — Custody, Cautela & Responsibility Transfer SoD', () => {
  it('blocks self-acceptance in dual custody movement (Art. 53)', () => {
    expect(() => assertDualCustody('u1', 'u1')).toThrowError(SodViolationError);
    expect(() => assertDualCustody('u1', 'u2')).not.toThrow();
  });

  it('redirects precarious employment cautela to immediate supervisor (Art. 15)', () => {
    const redirected = resolveCautelaResponsible({
      targetUserId: 'estagiario',
      targetEmploymentType: 'ESTAGIARIO',
      immediateSupervisorId: 'chefia',
    });
    expect(redirected.responsibleUserId).toBe('chefia');
    expect(redirected.redirectedToSupervisor).toBe(true);

    // Without approval, force majeure cannot bypass
    expect(() =>
      resolveCautelaResponsible({
        targetUserId: 'terceirizado',
        targetEmploymentType: 'TERCEIRIZADO',
        immediateSupervisorId: 'chefia',
        forceMajeureJustification: 'Atividade emergencial em campo documentada.',
        gestorApprovedException: false,
      }),
    ).toThrowError(/GESTOR_BENS_MOVEIS/);

    // With written justification + Gestor approval, exception applies
    const excepted = resolveCautelaResponsible({
      targetUserId: 'terceirizado',
      targetEmploymentType: 'TERCEIRIZADO',
      immediateSupervisorId: 'chefia',
      forceMajeureJustification: 'Atividade emergencial em campo documentada.',
      gestorApprovedException: true,
    });
    expect(excepted.responsibleUserId).toBe('terceirizado');
    expect(excepted.exceptionApplied).toBe(true);
  });

  it('blocks self-clearance and requires inventory for Gestor exoneration (Arts. 10-12)', () => {
    expect(() =>
      assertResponsibilityTransferSod({
        outgoingUserId: 'u1',
        incomingUserId: 'u1',
        validatorUserId: 'u3',
        outgoingRole: 'AGENTE_BENS_MOVEIS',
      }),
    ).toThrowError(/sucessor/);

    expect(() =>
      assertResponsibilityTransferSod({
        outgoingUserId: 'u1',
        incomingUserId: 'u2',
        validatorUserId: 'u1',
        outgoingRole: 'AGENTE_BENS_MOVEIS',
      }),
    ).toThrowError(/Nada Consta/);

    expect(() =>
      assertResponsibilityTransferSod({
        outgoingUserId: 'u1',
        incomingUserId: 'u2',
        validatorUserId: 'u3',
        outgoingRole: 'GESTOR_BENS_MOVEIS',
        transferInventoryId: null,
      }),
    ).toThrowError(/Inventário de Transferência/);
  });
});
