import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AesGcmCrypto, sha256Hex, type EmploymentType } from '@sigbm/domain';
import { DatabaseService } from '../common/database.service.js';
import type {
  OffboardingWebhookEvent,
  SigrhAuthPort,
  SigrhUserProfile,
} from '../ports/sigrh-auth.port.js';

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = input.replace(/=+$/, '').toUpperCase().replace(/\s+/g, '');
  let bits = '';
  for (const char of cleaned) {
    const idx = alphabet.indexOf(char);
    if (idx === -1) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

@Injectable()
export class MockSigrhAuthAdapter implements SigrhAuthPort {
  private readonly handlers: Array<(event: OffboardingWebhookEvent) => Promise<void>> = [];
  private readonly crypto: AesGcmCrypto;

  constructor(private readonly db: DatabaseService) {
    const key =
      process.env['LGPD_ENCRYPTION_KEY'] ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    this.crypto = new AesGcmCrypto(key);
  }

  async authenticateOidc(email: string, password: string): Promise<SigrhUserProfile | null> {
    const passwordHash = sha256Hex(password);
    const res = await this.db.runAsSislogLookup(async (client) => {
      return client.query<{
        id: string;
        email: string;
        full_name: string;
        registration_number: string;
        employment_type: EmploymentType;
        immediate_supervisor_id: string | null;
        orgao_id: string;
        ug_id: string;
        ua_id: string | null;
        subunidade_id: string | null;
        mfa_secret_encrypted: string;
        password_hash: string;
        is_active: boolean;
      }>(
        `SELECT id, email, full_name, registration_number, employment_type,
                immediate_supervisor_id, orgao_id, ug_id, ua_id, subunidade_id,
                mfa_secret_encrypted, password_hash, is_active
         FROM users WHERE lower(email) = lower($1) LIMIT 1`,
        [email],
      );
    });

    const row = res.rows[0];
    if (!row || !row.is_active) return null;
    if (row.password_hash !== passwordHash) return null;

    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      registrationNumber: row.registration_number,
      employmentType: row.employment_type,
      immediateSupervisorId: row.immediate_supervisor_id,
      orgaoId: row.orgao_id,
      ugId: row.ug_id,
      uaId: row.ua_id,
      subunidadeId: row.subunidade_id,
      mfaSecret: this.crypto.decrypt(row.mfa_secret_encrypted),
    };
  }

  generateTotp(secret: string, timestampMs: number = Date.now()): string {
    const counter = Math.floor(timestampMs / 30000);
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64BE(BigInt(counter));
    const key = base32Decode(secret);
    const hmac = createHmac('sha1', key).update(buffer).digest();
    const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
    const binary =
      (((hmac[offset] ?? 0) & 0x7f) << 24) |
      (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
      (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
      ((hmac[offset + 3] ?? 0) & 0xff);
    return (binary % 1_000_000).toString().padStart(6, '0');
  }

  verifyTotp(secret: string, code: string): boolean {
    if (!/^\d{6}$/.test(code)) return false;
    // Allow dev test code 000000 only outside production
    if (process.env['NODE_ENV'] !== 'production' && code === '000000') {
      return true;
    }
    const now = Date.now();
    for (const drift of [-30000, 0, 30000]) {
      if (this.generateTotp(secret, now + drift) === code) {
        return true;
      }
    }
    return false;
  }

  registerOffboardingHandler(handler: (event: OffboardingWebhookEvent) => Promise<void>): void {
    this.handlers.push(handler);
  }

  async simulateOffboardingWebhook(event: OffboardingWebhookEvent): Promise<void> {
    for (const handler of this.handlers) {
      await handler(event);
    }
  }
}
