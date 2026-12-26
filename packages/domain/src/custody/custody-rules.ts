import { isPrecariousEmployment, type EmploymentType } from '../governance/roles.js';
import { SodViolationError } from '../governance/sod-rules.js';

/**
 * Dual Custody Rule (Art. 53):
 * Sender and receiver of a Distribution/Relocation guide must be distinct users.
 */
export function assertDualCustody(senderUserId: string, receiverUserId: string): void {
  if (senderUserId === receiverUserId) {
    throw new SodViolationError(
      'SOD_SELF_ACCEPT_MOVEMENT',
      'Violação de SoD (Art. 53): é proibido ao mesmo servidor assinar como remetente e destinatário da Guia de Movimentação/Remanejamento.',
    );
  }
}

export interface CautelaAssigneeCheckInput {
  targetUserId: string;
  targetEmploymentType: EmploymentType;
  immediateSupervisorId: string | null;
  forceMajeureJustification?: string | null;
  gestorApprovedException?: boolean;
}

export interface CautelaAssigneeResolution {
  responsibleUserId: string;
  redirectedToSupervisor: boolean;
  exceptionApplied: boolean;
  reason: string;
}

/**
 * Termo de Cautela Precarious Employment Rule (Art. 15):
 * ESTAGIARIO, TERCEIRIZADO and TEMPORARIO cannot sign a Termo de Cautela directly.
 * Responsibility is automatically redirected to immediateSupervisorId unless a documented
 * force-majeure exception is formally approved by GESTOR_BENS_MOVEIS.
 */
export function resolveCautelaResponsible(
  input: CautelaAssigneeCheckInput,
): CautelaAssigneeResolution {
  if (!isPrecariousEmployment(input.targetEmploymentType)) {
    return {
      responsibleUserId: input.targetUserId,
      redirectedToSupervisor: false,
      exceptionApplied: false,
      reason: 'Vínculo elegível para assinatura direta do Termo de Cautela (Art. 15).',
    };
  }

  const hasWrittenJustification = Boolean(
    input.forceMajeureJustification && input.forceMajeureJustification.trim().length >= 10,
  );

  if (hasWrittenJustification && input.gestorApprovedException) {
    return {
      responsibleUserId: input.targetUserId,
      redirectedToSupervisor: false,
      exceptionApplied: true,
      reason:
        'Exceção de força maior justificada por escrito e aprovada formalmente pelo Gestor de Bens Móveis (Art. 15).',
    };
  }

  if (input.forceMajeureJustification && !input.gestorApprovedException) {
    throw new SodViolationError(
      'CAUTELA_EXCEPTION_REQUIRES_GESTOR_APPROVAL',
      'Exceção de força maior para vínculo precário exige aprovação formal do GESTOR_BENS_MOVEIS (Art. 15).',
    );
  }

  if (!input.immediateSupervisorId) {
    throw new SodViolationError(
      'CAUTELA_PRECARIOUS_BLOCKED',
      `Bloqueio legal (Art. 15): vínculo ${input.targetEmploymentType} não pode assinar Termo de Cautela diretamente e não possui chefia imediata cadastrada.`,
    );
  }

  return {
    responsibleUserId: input.immediateSupervisorId,
    redirectedToSupervisor: true,
    exceptionApplied: false,
    reason: `Vínculo precário (${input.targetEmploymentType}): responsabilidade redirecionada automaticamente à chefia imediata (Art. 15).`,
  };
}

/**
 * Responsibility Transfer & Clearance Certificate (Arts. 10-12):
 * Outgoing custodian cannot sign as incoming custodian or issue their own Nada Consta.
 */
export function assertResponsibilityTransferSod(params: {
  outgoingUserId: string;
  incomingUserId: string;
  validatorUserId: string;
  outgoingRole: 'GESTOR_BENS_MOVEIS' | 'AGENTE_BENS_MOVEIS' | 'ENCARREGADO_BENS_MOVEIS';
  transferInventoryId?: string | null;
}): void {
  if (params.outgoingUserId === params.incomingUserId) {
    throw new SodViolationError(
      'SOD_TRANSFER_SAME_USER',
      'Violação de SoD (Arts. 10-12): o cedente em desligamento não pode ser o sucessor do Termo de Transferência.',
    );
  }

  if (params.outgoingUserId === params.validatorUserId) {
    throw new SodViolationError(
      'SOD_SELF_CLEARANCE',
      'Violação de SoD (Arts. 10-12): o servidor em desligamento não pode validar/emitir sua própria Certidão de Nada Consta.',
    );
  }

  if (params.outgoingRole === 'GESTOR_BENS_MOVEIS' && !params.transferInventoryId) {
    throw new SodViolationError(
      'GESTOR_TRANSFER_INVENTORY_REQUIRED',
      'A exoneração de Gestor de Bens Móveis exige Inventário de Transferência prévio (Art. 12).',
    );
  }
}
