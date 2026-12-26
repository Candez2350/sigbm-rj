import { z } from 'zod';
import { uuidSchema } from './primitives.js';

export const createMovementSchema = z.object({
  assetId: uuidSchema,
  movementType: z.enum(['DISTRIBUICAO_INICIAL', 'REMANEJAMENTO']),
  toUnitId: uuidSchema,
  receiverUserId: uuidSchema,
});

export const createCautelaSchema = z.object({
  assetId: uuidSchema,
  targetUserId: uuidSchema,
  exclusiveUseJustification: z.string().max(400).optional(),
  forceMajeureJustification: z.string().max(500).optional(),
  gestorApprovedException: z.boolean().default(false),
});

export const createResponsibilityTransferSchema = z.object({
  unitId: uuidSchema,
  outgoingUserId: uuidSchema,
  incomingUserId: uuidSchema,
  outgoingRole: z.enum([
    'GESTOR_BENS_MOVEIS',
    'AGENTE_BENS_MOVEIS',
    'ENCARREGADO_BENS_MOVEIS',
  ]),
  isSubstituteHandover: z.boolean().default(false),
  transferInventoryId: uuidSchema.nullable().optional(),
  reason: z.string().min(3).max(300),
});
