import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

/**
 * Resolves a 32-byte encryption key from a 64-char hex string or SHA-256 derivation.
 */
function normalizeKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  return createHash('sha256').update(rawKey, 'utf8').digest();
}

export class AesGcmCrypto {
  private readonly key: Buffer;

  constructor(hexOrPassphrase: string) {
    if (!hexOrPassphrase || hexOrPassphrase.trim().length < 16) {
      throw new Error('LGPD_ENCRYPTION_KEY inválida (mínimo 16 caracteres).');
    }
    this.key = normalizeKey(hexOrPassphrase);
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(ciphertext: string): string {
    const parts = ciphertext.split(':');
    if (parts.length !== 3) {
      throw new Error('Formato de dado criptografado inválido.');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64 ?? '', 'base64');
    const authTag = Buffer.from(tagB64 ?? '', 'base64');
    const data = Buffer.from(dataB64 ?? '', 'base64');

    const decipher = createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}

/**
 * Masks CPF according to LGPD data minimization principles: ***.456.789-**
 */
export function maskCpf(cpf: string): string {
  const digits = cpf.replace(/\D/g, '');
  if (digits.length !== 11) {
    return '***.***.***-**';
  }
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}
