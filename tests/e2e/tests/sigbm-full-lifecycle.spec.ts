import { test, expect, type APIRequestContext } from '@playwright/test';
import { SEED_IDS, createAdminPool } from '@sigbm/database';

const API = process.env['API_BASE_URL'] ?? 'http://localhost:3001/api/v1';

async function login(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.post(`${API}/auth/login`, {
    data: { email, password: 'Sigbm@2026', totpCode: '000000' },
  });
  expect(res.ok(), `login failed for ${email}: ${res.status()}`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return body.accessToken;
}

async function stepUp(request: APIRequestContext, token: string, purpose: string): Promise<string> {
  const res = await request.post(`${API}/auth/step-up`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { totpCode: '000000', purpose },
  });
  expect(res.ok(), `step-up failed: ${res.status()}`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return body.accessToken;
}

test('Fluxo completo Decreto 49.289/2024: Ingresso -> Incorporação -> Custódia -> Cautela -> Inventário -> Depreciação -> Desfazimento -> Vitrine 30d -> Baixa Definitiva + Auditoria CGE', async ({
  request,
}) => {
  const adminPool = createAdminPool();
  try {
    const gestorToken = await stepUp(
      request,
      await login(request, 'gestor.seplag@rj.gov.br'),
      'E2E Gestor',
    );
    const titularToken = await stepUp(
      request,
      await login(request, 'titular.seplag@rj.gov.br'),
      'E2E Titular',
    );
    const contadorToken = await stepUp(
      request,
      await login(request, 'contador.seplag@rj.gov.br'),
      'E2E Contador',
    );
    const agenteToken = await login(request, 'agente.seplag@rj.gov.br');
    const auditorToken = await login(request, 'auditor.cge@rj.gov.br');
    const sesGestorToken = await login(request, 'gestor.ses@rj.gov.br');

    // 1. Create valid commission (3 distinct members, >= 1 EFETIVO, DOERJ act)
    const commRes = await request.post(`${API}/commissions`, {
      headers: { Authorization: `Bearer ${titularToken}` },
      data: {
        orgaoId: SEED_IDS.ORGAO_SEPLAG,
        ugId: SEED_IDS.UG_SEPLAG_Sede,
        targetUnitId: SEED_IDS.UA_SEPLAG_PROPRIA,
        name: 'Comissão E2E Permanente',
        purpose: 'DESFAZIMENTO',
        permanency: 'TEMPORARIA',
        doerjActNumber: `DOERJ-E2E-${Date.now().toString().slice(-5)}`,
        validFrom: '2026-01-01T00:00:00.000Z',
        members: [
          { userId: SEED_IDS.USER_COMISSAO_1, employmentType: 'EFETIVO' },
          { userId: SEED_IDS.USER_COMISSAO_2, employmentType: 'COMISSIONADO' },
          { userId: SEED_IDS.USER_COMISSAO_3, employmentType: 'EFETIVO' },
        ],
      },
    });
    expect(commRes.ok()).toBeTruthy();
    const commission = (await commRes.json()) as { id: string };

    // 2. Ingresso -> Triage -> Inspection -> Acceptance -> Incorporation
    const entryRes = await request.post(`${API}/asset-entries`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        modality: 'COMPRA',
        complexity: 'ALTA',
        description: 'Workstation E2E Alta Complexidade',
        categoryName: 'Equipamento TIC',
        seiProcessNumber: 'SEI-120100/E2E/2026',
      },
    });
    expect(entryRes.ok()).toBeTruthy();
    const entry = (await entryRes.json()) as { id: string };

    // Negative SoD check: receiver cannot self-inspect ALTA complexity (Art. 37)
    const selfInspect = await request.post(`${API}/asset-entries/${entry.id}/inspect`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: { approved: true },
    });
    expect(selfInspect.status()).toBe(400);

    // Distinct inspector succeeds
    const inspectOk = await request.post(`${API}/asset-entries/${entry.id}/inspect`, {
      headers: { Authorization: `Bearer ${agenteToken}` },
      data: { approved: true },
    });
    expect(inspectOk.ok()).toBeTruthy();

    const acceptOk = await request.post(`${API}/asset-entries/${entry.id}/accept`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect(acceptOk.ok()).toBeTruthy();

    const incRes = await request.post(`${API}/assets/incorporate`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        entryId: entry.id,
        currentUnitId: SEED_IDS.UA_SEPLAG_PROPRIA,
        description: 'Workstation E2E Incorporada',
        purchasePrice: '12000.00',
        directSetupCosts: '500.00',
        usefulLifeMonths: 60,
        residualValue: '500.00',
        availableForUseAt: '2026-01-01',
      },
    });
    expect(incRes.ok()).toBeTruthy();
    const asset = (await incRes.json()) as { id: string; patrimonialNumber: string };
    expect(asset.patrimonialNumber).toMatch(/^UG-120100-\d{6}$/);

    // 3. Distribution (dual custody Art. 53)
    const selfMove = await request.post(`${API}/movements`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        assetId: asset.id,
        movementType: 'DISTRIBUICAO_INICIAL',
        toUnitId: SEED_IDS.SUB_SEPLAG_TIC,
        receiverUserId: SEED_IDS.USER_GESTOR_SEPLAG,
      },
    });
    expect(selfMove.status()).toBe(400);

    const moveRes = await request.post(`${API}/movements`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        assetId: asset.id,
        movementType: 'DISTRIBUICAO_INICIAL',
        toUnitId: SEED_IDS.SUB_SEPLAG_TIC,
        receiverUserId: SEED_IDS.USER_AGENTE_SEPLAG,
      },
    });
    expect(moveRes.ok()).toBeTruthy();
    const movement = (await moveRes.json()) as { id: string };

    const acceptMove = await request.post(`${API}/movements/${movement.id}/accept`, {
      headers: { Authorization: `Bearer ${agenteToken}` },
    });
    expect(acceptMove.ok()).toBeTruthy();

    // 4. Termo de Cautela for ESTAGIARIO -> redirects automatically to supervisor (Art. 15)
    const cautelaRes = await request.post(`${API}/cautelas`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: { assetId: asset.id, targetUserId: SEED_IDS.USER_ESTAGIARIO },
    });
    expect(cautelaRes.ok()).toBeTruthy();
    const cautela = (await cautelaRes.json()) as { redirectedToSupervisor: boolean; responsibleUserId: string };
    expect(cautela.redirectedToSupervisor).toBe(true);
    expect(cautela.responsibleUserId).toBe(SEED_IDS.USER_ENCARREGADO_SEPLAG);

    // 5. Inventory open + offline sync (idempotent replay) + close
    const invRes = await request.post(`${API}/inventories`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        targetUnitId: SEED_IDS.UA_SEPLAG_PROPRIA,
        commissionId: commission.id,
        inventoryType: 'EVENTUAL',
        fiscalYear: 2026,
      },
    });
    expect(invRes.ok()).toBeTruthy();
    const inv = (await invRes.json()) as { id: string };

    const mutId = `e2e-mut-${Date.now()}`;
    const sync1 = await request.post(`${API}/inventories/${inv.id}/sync`, {
      headers: { Authorization: `Bearer ${agenteToken}` },
      data: {
        items: [
          {
            clientMutationId: mutId,
            assetId: asset.id,
            patrimonialNumberScanned: asset.patrimonialNumber,
            unitId: SEED_IDS.SUB_SEPLAG_TIC,
            findingStatus: 'LOCALIZADO',
            conservationState: 'BOM',
            functionalCondition: 'EM_USO',
          },
        ],
      },
    });
    expect(sync1.ok()).toBeTruthy();

    const sync2 = await request.post(`${API}/inventories/${inv.id}/sync`, {
      headers: { Authorization: `Bearer ${agenteToken}` },
      data: {
        items: [
          {
            clientMutationId: mutId,
            assetId: asset.id,
            patrimonialNumberScanned: asset.patrimonialNumber,
            unitId: SEED_IDS.SUB_SEPLAG_TIC,
            findingStatus: 'LOCALIZADO',
          },
        ],
      },
    });
    expect((await sync2.json()).duplicateCount).toBe(1);

    const closeInv = await request.post(`${API}/inventories/${inv.id}/close`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: { observations: 'Inventário E2E encerrado com conformidade Art. 57.' },
    });
    expect(closeInv.ok()).toBeTruthy();

    // 6. Accounting: Gestor CANNOT run depreciation (SoD), Contador CAN
    const gestorDepr = await request.post(`${API}/accounting/depreciation-runs`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: { year: 2026, month: 6 },
    });
    expect(gestorDepr.status()).toBe(403);

    const randYear = 2090 + Math.floor(Math.random() * 10);
    const randMonth = (Math.floor(Math.random() * 12) % 12) + 1;
    const deprOk = await request.post(`${API}/accounting/depreciation-runs`, {
      headers: { Authorization: `Bearer ${contadorToken}` },
      data: { year: randYear, month: randMonth },
    });
    expect(deprOk.ok()).toBeTruthy();

    // 7. Disposal 4-signature workflow + Showcase 30d lock
    const dispRes = await request.post(`${API}/disposals`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: { assetId: asset.id, destination: 'VENDA_LEILAO' },
    });
    expect(dispRes.ok()).toBeTruthy();
    const disposal = (await dispRes.json()) as { id: string };

    const laudRes = await request.post(`${API}/disposals/${disposal.id}/laudo`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        commissionId: commission.id,
        estimatedMarketValue: '4000.00',
        recoveryQuote: '1500.00', // 37.5% <= 50% => RECUPERAVEL
      },
    });
    expect((await laudRes.json()).inservibleSubtype).toBe('RECUPERAVEL');

    const authRes = await request.post(`${API}/disposals/${disposal.id}/authorize`, {
      headers: { Authorization: `Bearer ${titularToken}` },
    });
    expect(authRes.ok()).toBeTruthy();

    const transRes = await request.post(`${API}/disposals/${disposal.id}/transitory-writeoff`, {
      headers: { Authorization: `Bearer ${contadorToken}` },
    });
    expect(transRes.ok()).toBeTruthy();

    const pubRes = await request.post(`${API}/disposals/${disposal.id}/publish-showcase`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect(pubRes.ok()).toBeTruthy();
    const pub = (await pubRes.json()) as { listingId: string };

    // Cross-tenant SES can view the showcase listing
    const sesShowcase = await request.get(`${API}/showcase`, {
      headers: { Authorization: `Bearer ${sesGestorToken}` },
    });
    expect(sesShowcase.ok()).toBeTruthy();
    const list = (await sesShowcase.json()) as Array<{ id: string }>;
    expect(list.some((i) => i.id === pub.listingId)).toBe(true);

    // Negative check: definitive write-off MUST be blocked before 30 days elapsed
    const earlyWriteoff = await request.post(`${API}/disposals/${disposal.id}/definitive-writeoff`, {
      headers: { Authorization: `Bearer ${contadorToken}` },
      data: { referenceYear: 2026 },
    });
    expect(earlyWriteoff.status()).toBe(400);

    // Simulate 31 calendar days elapsed on showcase listing
    await adminPool.query(
      `UPDATE disposal_processes SET showcase_published_at = now() - interval '31 days' WHERE id = $1`,
      [disposal.id],
    );

    // Now definitive write-off succeeds!
    const finalWriteoff = await request.post(`${API}/disposals/${disposal.id}/definitive-writeoff`, {
      headers: { Authorization: `Bearer ${contadorToken}` },
      data: { referenceYear: 2026 },
    });
    expect(finalWriteoff.ok()).toBeTruthy();
    expect((await finalWriteoff.json()).status).toBe('BAIXADO_DEFINITIVO');

    // 8. CGE/TCE Auditor verifies intact SHA-256 audit hash chain
    const verifyRes = await request.get(`${API}/audit-logs/verify`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    expect(verifyRes.ok()).toBeTruthy();
    const verify = (await verifyRes.json()) as { valid: boolean; checkedCount: number };
    expect(verify.valid).toBe(true);
    expect(verify.checkedCount).toBeGreaterThan(10);
  } finally {
    await adminPool.end();
  }
});

test('Reversão automática após 12 meses na conta transitória (Art. 83 §2º)', async ({ request }) => {
  const adminPool = createAdminPool();
  try {
    const gestorToken = await stepUp(
      request,
      await login(request, 'gestor.seplag@rj.gov.br'),
      'E2E 12m reversal',
    );
    const titularToken = await stepUp(
      request,
      await login(request, 'titular.seplag@rj.gov.br'),
      'E2E 12m reversal auth',
    );
    const contadorToken = await stepUp(
      request,
      await login(request, 'contador.seplag@rj.gov.br'),
      'E2E 12m reversal acct',
    );

    const incRes = await request.post(`${API}/assets/incorporate`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: {
        currentUnitId: SEED_IDS.UA_SEPLAG_PROPRIA,
        description: 'Bem Teste Reversão 12 Meses',
        purchasePrice: '3000.00',
        usefulLifeMonths: 60,
        residualValue: '300.00',
      },
    });
    expect(incRes.ok()).toBeTruthy();
    const asset = (await incRes.json()) as { id: string };

    const dispRes = await request.post(`${API}/disposals`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
      data: { assetId: asset.id, destination: 'VENDA_LEILAO' },
    });
    const disposal = (await dispRes.json()) as { id: string };

    await request.post(`${API}/disposals/${disposal.id}/authorize`, {
      headers: { Authorization: `Bearer ${titularToken}` },
    });
    await request.post(`${API}/disposals/${disposal.id}/transitory-writeoff`, {
      headers: { Authorization: `Bearer ${contadorToken}` },
    });

    await adminPool.query(
      `UPDATE disposal_processes SET transitory_account_at = now() - interval '13 months' WHERE id = $1`,
      [disposal.id],
    );

    const revRes = await request.post(`${API}/disposals/run-12m-reversal`, {
      headers: { Authorization: `Bearer ${contadorToken}` },
    });
    expect(revRes.ok()).toBeTruthy();
    expect((await revRes.json()).reversedCount).toBeGreaterThanOrEqual(1);

    const assetAfter = await request.get(`${API}/assets/${asset.id}`, {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect((await assetAfter.json()).status).toBe('REAVALIACAO_OBRIGATORIA');
  } finally {
    await adminPool.end();
  }
});

test('UI Web routes render cleanly without errors', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('SIGBM-RJ')).toBeVisible();
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Painel Executivo' })).toBeVisible();
  await page.goto('/inventario/coletor');
  await expect(page.getByRole('heading', { name: 'Coletor Físico Offline (PWA)' })).toBeVisible();
  await page.goto('/auditoria');
  await expect(page.getByRole('button', { name: 'Verificar Cadeia SHA-256' })).toBeVisible();
});
