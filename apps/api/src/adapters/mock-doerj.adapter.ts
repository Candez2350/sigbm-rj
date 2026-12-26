import { Injectable } from '@nestjs/common';
import type { DoerjPort, DoerjPublication } from '../ports/doerj.port.js';

@Injectable()
export class MockDoerjAdapter implements DoerjPort {
  private readonly publications = new Map<string, DoerjPublication>();

  async verifyPublication(actNumber: string): Promise<DoerjPublication> {
    const normalized = actNumber.trim().toUpperCase();
    const existing = this.publications.get(normalized);
    if (existing) return existing;

    const validFormat = /^[A-Z0-9-_/]{4,80}$/.test(normalized);
    return {
      actNumber: normalized,
      publishedAt: new Date().toISOString(),
      summary: `Publicação mock validada (${normalized})`,
      verified: validFormat,
    };
  }

  async registerPublication(
    actNumber: string,
    summary: string,
    publishedAt: Date = new Date(),
  ): Promise<DoerjPublication> {
    const normalized = actNumber.trim().toUpperCase();
    const record: DoerjPublication = {
      actNumber: normalized,
      publishedAt: publishedAt.toISOString(),
      summary,
      verified: true,
    };
    this.publications.set(normalized, record);
    return record;
  }
}
