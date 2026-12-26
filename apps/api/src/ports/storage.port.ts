export interface StoredObject {
  objectKey: string;
  sha256Hash: string;
  sizeBytes: number;
  mimeType: string;
}

export interface StoragePort {
  putObject(key: string, buffer: Buffer, mimeType: string): Promise<StoredObject>;
  getPresignedUrl(key: string, ttlSeconds?: number): Promise<string>;
}

export interface AntivirusPort {
  scanBuffer(buffer: Buffer): Promise<{ clean: boolean; signature?: string }>;
}

export const STORAGE_PORT = Symbol('STORAGE_PORT');
export const ANTIVIRUS_PORT = Symbol('ANTIVIRUS_PORT');
