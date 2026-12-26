export type SeiDestinationUnit = 'CONTABILIDADE' | 'ASJUR' | 'CORREGEDORIA' | 'RH' | 'GOVERNADOR';

export interface SeiProcess {
  seiProcessNumber: string;
  subject: string;
  createdAt: string;
  documents: Array<{
    documentId: string;
    title: string;
    sha256Hash: string;
    signed: boolean;
    attachedAt: string;
  }>;
  dispatchedTo: Array<{
    destination: SeiDestinationUnit;
    dispatchedAt: string;
    notes?: string;
  }>;
}

/**
 * Hexagonal Port for SEI-RJ (Sistema Eletrônico de Informações do Estado do RJ).
 */
export interface SeiRjPort {
  createProcess(subject: string, ugCode: string): Promise<SeiProcess>;
  attachDocument(
    seiProcessNumber: string,
    title: string,
    pdfBytes: Uint8Array,
    sha256Hash: string,
  ): Promise<{ documentId: string; signed: boolean }>;
  getSignatureStatus(seiProcessNumber: string, documentId: string): Promise<'SIGNED' | 'PENDING'>;
  dispatchProcess(
    seiProcessNumber: string,
    destination: SeiDestinationUnit,
    notes?: string,
  ): Promise<void>;
  getProcess(seiProcessNumber: string): Promise<SeiProcess | null>;
}

export const SEI_RJ_PORT = Symbol('SEI_RJ_PORT');
