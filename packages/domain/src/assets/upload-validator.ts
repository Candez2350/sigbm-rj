export type AllowedUploadMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

/**
 * Validates file signature (magic bytes) and size against allow-list (PDF, JPEG, PNG, WebP).
 */
export function validateUploadMagicBytes(
  buffer: Buffer,
  declaredMime: string,
  maxBytes: number = MAX_UPLOAD_BYTES,
): { valid: boolean; detectedMime: AllowedUploadMime | null; reason?: string } {
  if (buffer.length === 0) {
    return { valid: false, detectedMime: null, reason: 'Arquivo vazio.' };
  }
  if (buffer.length > maxBytes) {
    return {
      valid: false,
      detectedMime: null,
      reason: `Arquivo excede o limite máximo permitido (${maxBytes} bytes).`,
    };
  }

  let detected: AllowedUploadMime | null = null;
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    detected = 'application/pdf';
  } else if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    detected = 'image/jpeg';
  } else if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detected = 'image/png';
  } else if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    detected = 'image/webp';
  }

  if (!detected) {
    return {
      valid: false,
      detectedMime: null,
      reason: 'Assinatura de arquivo (magic bytes) não permitida. Aceitos: PDF, JPEG, PNG, WebP.',
    };
  }

  if (declaredMime && declaredMime !== detected) {
    return {
      valid: false,
      detectedMime: detected,
      reason: `MIME declarado (${declaredMime}) diverge da assinatura real (${detected}).`,
    };
  }

  return { valid: true, detectedMime: detected };
}
