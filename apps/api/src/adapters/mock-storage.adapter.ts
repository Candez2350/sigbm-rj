import { Injectable } from '@nestjs/common';
import { sha256Hex } from '@sigbm/domain';
import type { AntivirusPort, StoragePort, StoredObject } from '../ports/storage.port.js';

@Injectable()
export class MockStorageAdapter implements StoragePort {
  private readonly store = new Map<string, { buffer: Buffer; mimeType: string }>();

  async putObject(key: string, buffer: Buffer, mimeType: string): Promise<StoredObject> {
    this.store.set(key, { buffer, mimeType });
    return {
      objectKey: key,
      sha256Hash: sha256Hex(buffer),
      sizeBytes: buffer.length,
      mimeType,
    };
  }

  async getPresignedUrl(key: string, ttlSeconds: number = 300): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `http://localhost:9000/sigbm-docs/${encodeURIComponent(key)}?expires=${exp}&sig=mock`;
  }
}

@Injectable()
export class MockClamAvAdapter implements AntivirusPort {
  async scanBuffer(buffer: Buffer): Promise<{ clean: boolean; signature?: string }> {
    // EICAR standard antivirus test string detection
    const content = buffer.toString('ascii');
    if (content.includes('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')) {
      return { clean: false, signature: 'Eicar-Test-Signature' };
    }
    return { clean: true };
  }
}
