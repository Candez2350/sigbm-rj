import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sigbm/domain';
import {
  generateCertidaoNadaConstaPdf,
  generateTermoCautelaPdf,
  generateTermoInventarioPdf,
} from './index.js';

describe('@sigbm/pdf-templates', () => {
  it('generates verifiable PDF/A documents with SHA-256 hash and QR verification code', async () => {
    const cautela = await generateTermoCautelaPdf({
      ugName: 'UG SEPLAG Sede',
      assetNumber: 'UG-120100-000001',
      assetDescription: 'Notebook Corporativo',
      responsibleName: 'Diego Encarregado',
      requestedForName: 'Maria Estagiaria',
      redirectedToSupervisor: true,
      seiProcessNumber: 'SEI-120100/000001/2026',
    });

    expect(cautela.bytes.length).toBeGreaterThan(1000);
    expect(Buffer.from(cautela.bytes).subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(cautela.sha256Hash).toBe(sha256Hex(Buffer.from(cautela.bytes)));
    expect(cautela.verificationCode).toMatch(/^RJ-[0-9A-F]{12}$/);

    const nadaConsta = await generateCertidaoNadaConstaPdf({
      ugName: 'UG SEPLAG Sede',
      userName: 'Beatriz Agente',
      registrationNumber: 'MAT-1004',
      transferId: '01950000-0000-7000-8000-000000000099',
      issuedByName: 'Ana Gestora',
    });
    expect(nadaConsta.bytes.length).toBeGreaterThan(1000);

    const inv = await generateTermoInventarioPdf({
      ugName: 'UG SEPLAG Sede',
      inventoryType: 'ANUAL',
      commissionAct: 'DOERJ-2026-016',
      referenceDate: '2026-12-31',
      totalExpected: 100,
      totalLocated: 98,
      totalFound: 2,
      totalMissing: 2,
      totalGrossValue: '500000.00',
      totalNetValue: '350000.00',
      observations: 'Inventario anual consolidado.',
    });
    expect(inv.bytes.length).toBeGreaterThan(1000);
  });
});
