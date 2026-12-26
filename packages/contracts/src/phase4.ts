import { z } from 'zod';
import {
  CONSERVATION_STATES,
  FUNCTIONAL_CONDITIONS,
  INCIDENT_TYPES,
  INVENTORY_TYPES,
} from '@sigbm/domain';
import { uuidSchema } from './primitives.js';

export const openInventorySchema = z.object({
  targetUnitId: uuidSchema,
  commissionId: uuidSchema,
  inventoryType: z.enum(INVENTORY_TYPES),
  referenceDate: z.string().optional(),
  fiscalYear: z.number().int().min(2024).max(2100).default(2026),
});

export const offlineSyncItemSchema = z.object({
  clientMutationId: z.string().min(4).max(120),
  assetId: uuidSchema.nullable().optional(),
  patrimonialNumberScanned: z.string().max(80).nullable().optional(),
  unitId: uuidSchema,
  findingStatus: z.enum(['LOCALIZADO', 'ACHADO', 'EXTRAVIADO']),
  conservationState: z.enum(CONSERVATION_STATES).optional(),
  functionalCondition: z.enum(FUNCTIONAL_CONDITIONS).optional(),
  justification: z.string().max(500).optional(),
  photoBase64: z.string().max(2_000_000).optional(),
  collectedAt: z.string().optional(),
});

export const syncInventorySchema = z.object({
  items: z.array(offlineSyncItemSchema).min(1).max(500),
});

export const closeInventorySchema = z.object({
  observations: z.string().min(3).max(1000),
  thirdPartyReportRef: z.string().max(200).optional(),
});

export const createIncidentSchema = z.object({
  assetId: uuidSchema,
  incidentType: z.enum(INCIDENT_TYPES),
  description: z.string().min(5).max(1000),
  policeReportNumber: z.string().max(100).optional(),
  veterinaryReportDocId: uuidSchema.nullable().optional(),
});

export const recoverAssetSchema = z.object({
  description: z.string().min(3).max(500).optional(),
});
