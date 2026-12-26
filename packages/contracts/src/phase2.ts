import { z } from 'zod';
import {
  CONSERVATION_STATES,
  IDENTIFICATION_METHODS,
  INGRESS_MODALITIES,
} from '@sigbm/domain';
import { uuidSchema } from './primitives.js';

export const createAssetEntrySchema = z.object({
  modality: z.enum(INGRESS_MODALITIES),
  complexity: z.enum(['BAIXA', 'MEDIA', 'ALTA']).default('BAIXA'),
  description: z.string().min(3).max(500),
  categoryName: z.string().max(120).nullable().optional(),
  seiProcessNumber: z.string().max(80).nullable().optional(),
  invoiceNumber: z.string().max(80).nullable().optional(),
  acquiredByUnitId: uuidSchema.nullable().optional(),
  hasGracePeriod: z.boolean().default(false),
  gracePeriodStartDate: z.string().optional(),
  gracePeriodEndDate: z.string().optional(),
  costSheetDocId: uuidSchema.nullable().optional(),
  warrantyExpiresAt: z.string().optional(),
});

export const triageEntrySchema = z.object({
  isNewAcquisition: z.boolean().default(true),
  alreadyIncorporated: z.boolean().default(false),
  consumptionCriteria: z.object({
    durabilityAtMostTwoYears: z.boolean(),
    fragility: z.boolean(),
    perishability: z.boolean(),
    incorporability: z.boolean(),
    transformability: z.boolean(),
  }),
  purchasePrice: z.string().default('0.00'),
  nonRecoverableTaxes: z.string().default('0.00'),
  discounts: z.string().default('0.00'),
  directSetupCosts: z.string().default('0.00'),
  dismantlingObligationCost: z.string().default('0.00'),
  isRelevantToUg: z.boolean().default(true),
  lowValueGestorSeiValidation: z.string().nullable().optional(),
  isComponentIncorporatedInBuilding: z.boolean().default(false),
  quantity: z.number().int().min(1).default(1),
});

export const inspectEntrySchema = z.object({
  commissionId: uuidSchema.nullable().optional(),
  approved: z.boolean(),
  notes: z.string().max(1000).optional(),
});

export const incorporateAssetSchema = z.object({
  entryId: uuidSchema.nullable().optional(),
  currentUnitId: uuidSchema,
  physicalLocationId: uuidSchema.nullable().optional(),
  description: z.string().min(3).max(500),
  identificationMethod: z.enum(IDENTIFICATION_METHODS).default('ETIQUETA_QRCODE'),
  isCulturalAsset: z.boolean().default(false),
  isLivestock: z.boolean().default(false),
  isExclusiveUse: z.boolean().default(false),
  isArtWork: z.boolean().default(false),
  isHazardousWaste: z.boolean().default(false),
  requiresInutilizationTerm: z.boolean().default(false),
  measurements: z.string().max(100).optional(),
  color: z.string().max(60).optional(),
  material: z.string().max(80).optional(),
  brand: z.string().max(80).optional(),
  model: z.string().max(80).optional(),
  serialNumber: z.string().max(100).optional(),
  expenseNature: z.string().max(60).optional(),
  accountingAccount: z.string().max(60).optional(),
  purchasePrice: z.string(),
  nonRecoverableTaxes: z.string().default('0.00'),
  discounts: z.string().default('0.00'),
  directSetupCosts: z.string().default('0.00'),
  dismantlingObligationCost: z.string().default('0.00'),
  usefulLifeMonths: z.number().int().min(1).max(600).default(120),
  residualValue: z.string().default('0.00'),
  acquiredAt: z.string().optional(),
  availableForUseAt: z.string().optional(),
  conservationState: z.enum(CONSERVATION_STATES).default('EXCELENTE'),
});
