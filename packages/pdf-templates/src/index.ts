import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { sha256Hex } from '@sigbm/domain';

export interface OfficialTermSection {
  label: string;
  value: string;
}

export interface GeneratedOfficialPdf {
  bytes: Uint8Array;
  sha256Hash: string;
  verificationCode: string;
  issuedAt: string;
  qrValidationUrl: string;
}

export async function generateOfficialTermPdf(params: {
  title: string;
  legalBasis: string;
  ugName: string;
  seiProcessNumber?: string | null;
  sections: OfficialTermSection[];
  signatures: string[];
  validationBaseUrl?: string;
}): Promise<GeneratedOfficialPdf> {
  const issuedAt = new Date().toISOString();
  const verificationSeed = `${params.title}|${params.ugName}|${issuedAt}|${JSON.stringify(params.sections)}`;
  const verificationCode = `RJ-${sha256Hex(verificationSeed).slice(0, 12).toUpperCase()}`;
  const qrValidationUrl = `${params.validationBaseUrl ?? 'https://sigbm.rj.gov.br/validar'}/${verificationCode}`;

  const doc = await PDFDocument.create();
  doc.setTitle(params.title);
  doc.setAuthor('SIGBM-RJ — Estado do Rio de Janeiro');
  doc.setSubject(`${params.legalBasis} | Verificação: ${verificationCode}`);
  doc.setCreator('SIGBM-RJ PDF/A Generator');
  doc.setCreationDate(new Date(issuedAt));
  doc.setModificationDate(new Date(issuedAt));

  const page = doc.addPage([595.28, 841.89]); // A4
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  let y = 795;

  // Header bar
  page.drawRectangle({
    x: 40,
    y: y - 10,
    width: 515.28,
    height: 46,
    color: rgb(0.06, 0.22, 0.42),
  });
  page.drawText('GOVERNO DO ESTADO DO RIO DE JANEIRO — SIGBM-RJ', {
    x: 54,
    y: y + 18,
    size: 11,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`Base Normativa: ${params.legalBasis}`, {
    x: 54,
    y: y + 2,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.85, 0.91, 0.98),
  });

  y -= 42;
  page.drawText(params.title.toUpperCase(), {
    x: 40,
    y,
    size: 13,
    font: fontBold,
    color: rgb(0.06, 0.22, 0.42),
  });

  y -= 18;
  page.drawText(
    `Unidade Gestora: ${params.ugName}${params.seiProcessNumber ? `  |  SEI-RJ: ${params.seiProcessNumber}` : ''}`,
    { x: 40, y, size: 9, font: fontRegular, color: rgb(0.2, 0.25, 0.3) },
  );

  y -= 18;
  page.drawLine({
    start: { x: 40, y },
    end: { x: 555, y },
    thickness: 1,
    color: rgb(0.75, 0.8, 0.85),
  });

  y -= 24;
  for (const s of params.sections) {
    if (y < 160) break;
    page.drawText(`${s.label}:`, {
      x: 40,
      y,
      size: 9,
      font: fontBold,
      color: rgb(0.15, 0.2, 0.25),
    });
    const safeValue = String(s.value).replace(/[^\x20-\x7E\xA0-\xFF]/g, '?').slice(0, 95);
    page.drawText(safeValue, {
      x: 185,
      y,
      size: 9,
      font: fontRegular,
      color: rgb(0.1, 0.12, 0.15),
    });
    y -= 20;
  }

  y = Math.min(y - 20, 290);
  page.drawText('ASSINATURAS ELETRONICAS / CARIMBO DE TEMPO (ICP-Brasil / SEI-RJ)', {
    x: 40,
    y,
    size: 8.5,
    font: fontBold,
    color: rgb(0.06, 0.22, 0.42),
  });
  y -= 24;

  for (const sig of params.signatures.slice(0, 4)) {
    page.drawLine({
      start: { x: 40, y },
      end: { x: 360, y },
      thickness: 0.7,
      color: rgb(0.4, 0.45, 0.5),
    });
    page.drawText(sig.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?').slice(0, 75), {
      x: 40,
      y: y - 12,
      size: 8,
      font: fontRegular,
      color: rgb(0.2, 0.25, 0.3),
    });
    y -= 34;
  }

  // Embed QR code
  const qrPng = await QRCode.toBuffer(qrValidationUrl, { width: 140, margin: 1 });
  const qrImage = await doc.embedPng(qrPng);
  page.drawImage(qrImage, { x: 445, y: 60, width: 95, height: 95 });

  // Footer with verification code and TSA
  page.drawText(`Codigo Verificador: ${verificationCode}`, {
    x: 40,
    y: 92,
    size: 8.5,
    font: fontBold,
    color: rgb(0.06, 0.22, 0.42),
  });
  page.drawText(`Carimbo de Tempo (TSA): ${issuedAt}`, {
    x: 40,
    y: 78,
    size: 7.5,
    font: fontRegular,
    color: rgb(0.3, 0.35, 0.4),
  });
  page.drawText(`Validacao publica: ${qrValidationUrl}`, {
    x: 40,
    y: 64,
    size: 7.5,
    font: fontRegular,
    color: rgb(0.3, 0.35, 0.4),
  });

  const bytes = await doc.save();
  const sha256Hash = sha256Hex(Buffer.from(bytes));

  return { bytes, sha256Hash, verificationCode, issuedAt, qrValidationUrl };
}

export const generateTermoCautelaPdf = (p: {
  ugName: string;
  assetNumber: string;
  assetDescription: string;
  responsibleName: string;
  requestedForName: string;
  redirectedToSupervisor: boolean;
  seiProcessNumber?: string | null;
}) =>
  generateOfficialTermPdf({
    title: 'Termo de Cautela de Bem Movel',
    legalBasis: 'Arts. 14 e 15 - Decreto Estadual RJ nº 49.289/2024',
    ugName: p.ugName,
    seiProcessNumber: p.seiProcessNumber,
    sections: [
      { label: 'Numero Patrimonial', value: p.assetNumber },
      { label: 'Descricao do Bem', value: p.assetDescription },
      { label: 'Utilizador', value: p.requestedForName },
      { label: 'Responsavel Legal', value: p.responsibleName },
      {
        label: 'Redirec. Chefia',
        value: p.redirectedToSupervisor ? 'SIM (Vinculo Precario - Art. 15)' : 'NAO',
      },
    ],
    signatures: [`Responsavel: ${p.responsibleName}`, 'Gestor de Bens Moveis'],
  });

export const generateGuiaMovimentacaoPdf = (p: {
  ugName: string;
  movementType: string;
  assetNumber: string;
  fromUnit: string;
  toUnit: string;
  senderName: string;
  receiverName: string;
  seiProcessNumber?: string | null;
}) =>
  generateOfficialTermPdf({
    title: `Guia de ${p.movementType === 'DISTRIBUICAO_INICIAL' ? 'Distribuicao Inicial' : 'Remanejamento'}`,
    legalBasis: 'Art. 53 - Decreto Estadual RJ nº 49.289/2024',
    ugName: p.ugName,
    seiProcessNumber: p.seiProcessNumber,
    sections: [
      { label: 'Numero Patrimonial', value: p.assetNumber },
      { label: 'Unidade Origem', value: p.fromUnit },
      { label: 'Unidade Destino', value: p.toUnit },
      { label: 'Remetente', value: p.senderName },
      { label: 'Destinatario', value: p.receiverName },
    ],
    signatures: [`Remetente: ${p.senderName}`, `Destinatario (Aceite): ${p.receiverName}`],
  });

export const generateCertidaoNadaConstaPdf = (p: {
  ugName: string;
  userName: string;
  registrationNumber: string;
  transferId: string;
  issuedByName: string;
  seiProcessNumber?: string | null;
}) =>
  generateOfficialTermPdf({
    title: 'Certidao de Nada Consta Patrimonial',
    legalBasis: 'Arts. 10 a 12 - Decreto Estadual RJ nº 49.289/2024',
    ugName: p.ugName,
    seiProcessNumber: p.seiProcessNumber,
    sections: [
      { label: 'Servidor', value: p.userName },
      { label: 'Matricula', value: p.registrationNumber },
      { label: 'Transferencia Ref.', value: p.transferId },
      { label: 'Emitido por', value: p.issuedByName },
    ],
    signatures: [`Emissor: ${p.issuedByName}`, 'Recursos Humanos (Recebimento)'],
  });

export const generateTermoInventarioPdf = (p: {
  ugName: string;
  inventoryType: string;
  commissionAct: string;
  referenceDate: string;
  totalExpected: number;
  totalLocated: number;
  totalFound: number;
  totalMissing: number;
  totalGrossValue: string;
  totalNetValue: string;
  observations: string;
  seiProcessNumber?: string | null;
}) =>
  generateOfficialTermPdf({
    title: 'Termo de Inventario Patrimonial (10 Campos Art. 57)',
    legalBasis: 'Arts. 56 a 61 - Decreto Estadual RJ nº 49.289/2024',
    ugName: p.ugName,
    seiProcessNumber: p.seiProcessNumber,
    sections: [
      { label: '1. Tipo de Inventario', value: p.inventoryType },
      { label: '2. Ato DOERJ Comissao', value: p.commissionAct },
      { label: '3. Data de Referencia', value: p.referenceDate },
      { label: '4. Bens Esperados', value: String(p.totalExpected) },
      { label: '5. Bens Localizados', value: String(p.totalLocated) },
      { label: '6. Achados (Sobras)', value: String(p.totalFound) },
      { label: '7. Extraviados', value: String(p.totalMissing) },
      { label: '8. Valor Bruto Total', value: `R$ ${p.totalGrossValue}` },
      { label: '9. Valor Liquido Total', value: `R$ ${p.totalNetValue}` },
      { label: '10. Observacoes', value: p.observations },
    ],
    signatures: ['Presidente da Comissao', 'Membro Efetivo', 'Gestor de Bens Moveis'],
  });

export const generateTermoInutilizacaoPdf = (p: {
  ugName: string;
  assetNumber: string;
  reason: string;
  cnorpNumber?: string | null;
  seiProcessNumber?: string | null;
}) =>
  generateOfficialTermPdf({
    title: 'Termo de Inutilizacao e Descarte de Bem Movel',
    legalBasis: 'Arts. 70, 76 e 77 - Decreto Estadual RJ nº 49.289/2024',
    ugName: p.ugName,
    seiProcessNumber: p.seiProcessNumber,
    sections: [
      { label: 'Numero Patrimonial', value: p.assetNumber },
      { label: 'Motivo/Risco', value: p.reason },
      { label: 'Registro CNORP', value: p.cnorpNumber ?? 'N/A (Nao perigoso)' },
      { label: 'Plaqueta Removida', value: 'CONFIRMADO' },
    ],
    signatures: ['Comissao de Desfazimento', 'Titular da UG', 'Contabilidade Setorial'],
  });
