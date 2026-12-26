/**
 * Complete catalog of the 14 statutory roles from Decreto Estadual RJ nº 49.289/2024.
 */
export const DECRETO_ROLES = [
  'ORGAO_CENTRAL_SISLOG',
  'GOVERNADOR',
  'TITULAR_UG',
  'GESTOR_BENS_MOVEIS',
  'AGENTE_BENS_MOVEIS',
  'ENCARREGADO_BENS_MOVEIS',
  'SUBSTITUTO_EVENTUAL',
  'MEMBRO_COMISSAO',
  'CONTABILIDADE_SETORIAL',
  'ASSESSORIA_JURIDICA',
  'CORREGEDORIA_SETORIAL',
  'RECURSOS_HUMANOS',
  'USUARIO',
  'AUDITOR_CONTROLE',
] as const;

export type DecretoRole = (typeof DECRETO_ROLES)[number];

export const ACCESS_SCOPES = [
  'SISLOG_ADMIN',
  'GLOBAL_READ',
  'ORGAO',
  'UG',
  'UA',
  'SUBUNIDADE',
  'USER',
] as const;

export type AccessScope = (typeof ACCESS_SCOPES)[number];

export const EMPLOYMENT_TYPES = [
  'EFETIVO',
  'COMISSIONADO',
  'TEMPORARIO',
  'TERCEIRIZADO',
  'ESTAGIARIO',
] as const;

export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const PRECARIOUS_EMPLOYMENT_TYPES: readonly EmploymentType[] = [
  'TEMPORARIO',
  'TERCEIRIZADO',
  'ESTAGIARIO',
];

export const ORG_UNIT_TYPES = [
  'SISLOG',
  'ORGAO',
  'UG',
  'UA',
  'SUBUNIDADE',
  'LOCALIDADE',
] as const;

export type OrgUnitType = (typeof ORG_UNIT_TYPES)[number];

export const COMMISSION_PURPOSES = ['INVENTARIO', 'DESFAZIMENTO', 'AVALIACAO'] as const;
export type CommissionPurpose = (typeof COMMISSION_PURPOSES)[number];

export const COMMISSION_PERMANENCIES = ['PERMANENTE', 'TEMPORARIA'] as const;
export type CommissionPermanency = (typeof COMMISSION_PERMANENCIES)[number];

export function isPrecariousEmployment(employmentType: EmploymentType): boolean {
  return PRECARIOUS_EMPLOYMENT_TYPES.includes(employmentType);
}
