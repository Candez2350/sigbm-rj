import { z } from 'zod';
import {
  ACCESS_SCOPES,
  COMMISSION_PERMANENCIES,
  COMMISSION_PURPOSES,
  DECRETO_ROLES,
  EMPLOYMENT_TYPES,
  ORG_UNIT_TYPES,
} from '@sigbm/domain';

import { uuidSchema } from './primitives.js';

export * from './primitives.js';

export const tenantContextSchema = z.object({
  userId: uuidSchema,
  orgaoId: uuidSchema.nullable(),
  ugId: uuidSchema.nullable(),
  uaId: uuidSchema.nullable(),
  subunidadeId: uuidSchema.nullable(),
  accessScope: z.enum(ACCESS_SCOPES),
  role: z.enum(DECRETO_ROLES),
});

export type TenantContextDto = z.infer<typeof tenantContextSchema>;

export const createOrgUnitSchema = z.object({
  parentId: uuidSchema.nullable(),
  orgaoId: uuidSchema.nullable(),
  ugId: uuidSchema.nullable(),
  type: z.enum(ORG_UNIT_TYPES),
  codeUg: z.string().max(32).nullable().optional(),
  name: z.string().min(2).max(200),
  hasStructuredAssetSector: z.boolean().default(false),
  isRentedProperty: z.boolean().default(false),
});

export const assignRoleSchema = z.object({
  userId: uuidSchema,
  unitId: uuidSchema,
  orgaoId: uuidSchema,
  ugId: uuidSchema,
  uaId: uuidSchema.nullable().optional(),
  subunidadeId: uuidSchema.nullable().optional(),
  role: z.enum(DECRETO_ROLES),
  isSubstitute: z.boolean().default(false),
  substitutingAssignmentId: uuidSchema.nullable().optional(),
  doerjActNumber: z.string().min(2).max(80).nullable().optional(),
  doerjPublishedAt: z.string().datetime().nullable().optional(),
  validFrom: z.string().datetime(),
  validUntil: z.string().datetime().nullable().optional(),
});

export const createCommissionSchema = z.object({
  orgaoId: uuidSchema,
  ugId: uuidSchema,
  targetUnitId: uuidSchema,
  name: z.string().min(3).max(200),
  purpose: z.enum(COMMISSION_PURPOSES),
  permanency: z.enum(COMMISSION_PERMANENCIES),
  doerjActNumber: z.string().min(2).max(80),
  validFrom: z.string().datetime(),
  validUntil: z.string().datetime().nullable().optional(),
  members: z
    .array(
      z.object({
        userId: uuidSchema,
        employmentType: z.enum(EMPLOYMENT_TYPES),
        technicalQualification: z.string().max(200).nullable().optional(),
        hasExternalTechnicalJustification: z.boolean().default(false),
      }),
    )
    .min(1),
});

export const loginOidcSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
  totpCode: z.string().length(6),
});

export const stepUpAuthSchema = z.object({
  totpCode: z.string().length(6),
  purpose: z.string().min(3).max(100),
});

export const auditQuerySchema = z.object({
  entityType: z.string().optional(),
  entityId: uuidSchema.optional(),
  actorId: uuidSchema.optional(),
  action: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export * from './phase2.js';
export * from './phase3.js';
export * from './phase4.js';
export * from './phase5.js';
export * from './phase6.js';
