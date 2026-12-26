import { z } from 'zod';
import { uuidSchema } from './primitives.js';

export const runDepreciationSchema = z.object({
  year: z.number().int().min(2024).max(2100),
  month: z.number().int().min(1).max(12),
});

export const valuationAdjustmentSchema = z.object({
  assetId: uuidSchema,
  adjustmentType: z.enum(['REAVALIACAO', 'IMPAIRMENT']),
  commissionId: uuidSchema,
  amountDelta: z.string(),
  justification: z.string().min(5).max(1000),
  seiProcessNumber: z.string().max(80).optional(),
});

export const partReplacementSchema = z.object({
  assetId: uuidSchema,
  increasesLifeOrCapacity: z.boolean(),
  newPartCost: z.string(),
  replacedPartNbv: z.string(),
  justification: z.string().min(5).max(500),
});

export const closeAccountingMonthSchema = z.object({
  year: z.number().int().min(2024).max(2100),
  month: z.number().int().min(1).max(12),
});
