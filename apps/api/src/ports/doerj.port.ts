export interface DoerjPublication {
  actNumber: string;
  publishedAt: string;
  summary: string;
  verified: boolean;
}

/**
 * Hexagonal Port for DOERJ (Diário Oficial do Estado do Rio de Janeiro) act verification.
 */
export interface DoerjPort {
  verifyPublication(actNumber: string): Promise<DoerjPublication>;
  registerPublication(actNumber: string, summary: string, publishedAt?: Date): Promise<DoerjPublication>;
}

export const DOERJ_PORT = Symbol('DOERJ_PORT');
