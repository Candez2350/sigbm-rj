import { Injectable } from '@nestjs/common';
import { generateUuidV7 } from '@sigbm/domain';
import type { SeiDestinationUnit, SeiProcess, SeiRjPort } from '../ports/sei-rj.port.js';

@Injectable()
export class MockSeiRjAdapter implements SeiRjPort {
  private readonly processes = new Map<string, SeiProcess>();
  private counter = 1;

  async createProcess(subject: string, ugCode: string): Promise<SeiProcess> {
    const year = new Date().getUTCFullYear();
    const num = String(this.counter++).padStart(6, '0');
    const seiProcessNumber = `SEI-${ugCode}/${num}/${year}`;
    const process: SeiProcess = {
      seiProcessNumber,
      subject,
      createdAt: new Date().toISOString(),
      documents: [],
      dispatchedTo: [],
    };
    this.processes.set(seiProcessNumber, process);
    return process;
  }

  async attachDocument(
    seiProcessNumber: string,
    title: string,
    _pdfBytes: Uint8Array,
    sha256Hash: string,
  ): Promise<{ documentId: string; signed: boolean }> {
    const proc = this.processes.get(seiProcessNumber);
    const documentId = generateUuidV7();
    const doc = {
      documentId,
      title,
      sha256Hash,
      signed: true,
      attachedAt: new Date().toISOString(),
    };
    if (proc) {
      proc.documents.push(doc);
    }
    return { documentId, signed: true };
  }

  async getSignatureStatus(
    seiProcessNumber: string,
    documentId: string,
  ): Promise<'SIGNED' | 'PENDING'> {
    const proc = this.processes.get(seiProcessNumber);
    const doc = proc?.documents.find((d) => d.documentId === documentId);
    return doc?.signed ? 'SIGNED' : 'PENDING';
  }

  async dispatchProcess(
    seiProcessNumber: string,
    destination: SeiDestinationUnit,
    notes?: string,
  ): Promise<void> {
    const proc = this.processes.get(seiProcessNumber);
    if (proc) {
      proc.dispatchedTo.push({
        destination,
        dispatchedAt: new Date().toISOString(),
        ...(notes ? { notes } : {}),
      });
    }
  }

  async getProcess(seiProcessNumber: string): Promise<SeiProcess | null> {
    return this.processes.get(seiProcessNumber) ?? null;
  }
}
