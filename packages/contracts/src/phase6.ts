import { z } from 'zod';
import { DISPOSAL_DESTINATIONS } from '@sigbm/domain';
import { uuidSchema } from './primitives.js';

export const initiateDisposalSchema = z.object({
  assetId: uuidSchema,
  destination: z.enum(DISPOSAL_DESTINATIONS),
  isEmergencyArt87: z.boolean().default(false),
  seiProcessNumber: z.string().max(80).optional(),
  recipientIsPublicEntity: z.boolean().optional(),
});

export const laudDisposalSchema = z.object({
  commissionId: uuidSchema,
  estimatedMarketValue: z.string(),
  recoveryQuote: z.string(),
  asjurOpinionDocId: uuidSchema.nullable().optional(),
  electionLegalOpinionDocId: uuidSchema.nullable().optional(),
});

export const definitiveWriteoffSchema = z.object({
  usefulPartsRemoved: z.boolean().default(true),
  patrimonialTagRemoved: z.boolean().default(true),
  cnorpNumber: z.string().max(100).nullable().optional(),
  inutilizationTermSigned: z.boolean().default(false),
  referenceYear: z.number().int().min(2024).max(2100).default(2026),
});

export const expressShowcaseInterestSchema = z.object({
  notes: z.string().min(3).max(400),
});

export const createExternalTransferSchema = z.object({
  assetId: uuidSchema,
  destinationOrgaoId: uuidSchema,
  destinationUgId: uuidSchema,
});

export const createCessionSchema = z.object({
  assetId: uuidSchema,
  granteeName: z.string().min(3).max(200),
  durationMonths: z.number().int().min(1).max(600),
  startDate: z.string(),
});

export const createUsagePermissionSchema = z.object({
  assetId: uuidSchema,
  permitteeName: z.string().min(3).max(200),
  purpose: z.string().min(5).max(500),
});

export const createPrivateAssetSchema = z.object({
  ownerName: z.string().min(3).max(200),
  ownerCpf: z.string().min(11).max(14),
  description: z.string().min(3).max(400),
});

export const exitPrivateAssetSchema = z.object({
  ownerConsent: z.boolean(),
  assetManagerAuthorization: z.boolean(),
});
