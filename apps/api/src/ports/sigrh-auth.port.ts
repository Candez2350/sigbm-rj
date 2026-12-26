import type { EmploymentType } from '@sigbm/domain';

export interface SigrhUserProfile {
  id: string;
  email: string;
  fullName: string;
  registrationNumber: string;
  employmentType: EmploymentType;
  immediateSupervisorId: string | null;
  orgaoId: string;
  ugId: string;
  uaId: string | null;
  subunidadeId: string | null;
  mfaSecret: string;
}

export interface OffboardingWebhookEvent {
  userId: string;
  effectiveDate: Date;
  reason: 'EXONERACAO' | 'APOSENTADORIA' | 'DESLIGAMENTO' | 'REMOCAO';
  seiReference?: string;
}

/**
 * Hexagonal Port for SIGRH / Gov.br SSO & HR integration.
 */
export interface SigrhAuthPort {
  authenticateOidc(email: string, password: string): Promise<SigrhUserProfile | null>;
  verifyTotp(secret: string, code: string): boolean;
  generateTotp(secret: string, timestampMs?: number): string;
  registerOffboardingHandler(handler: (event: OffboardingWebhookEvent) => Promise<void>): void;
  simulateOffboardingWebhook(event: OffboardingWebhookEvent): Promise<void>;
}

export const SIGRH_AUTH_PORT = Symbol('SIGRH_AUTH_PORT');
