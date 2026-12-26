export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRole: string;
  accessScope: string;
  orgaoId: string;
  ugId: string;
}

export const DEMO_PROFILES = [
  { label: 'Gestor SEPLAG', email: 'gestor.seplag@rj.gov.br', role: 'GESTOR_BENS_MOVEIS' },
  { label: 'Titular UG SEPLAG', email: 'titular.seplag@rj.gov.br', role: 'TITULAR_UG' },
  { label: 'Contabilidade SEPLAG', email: 'contador.seplag@rj.gov.br', role: 'CONTABILIDADE_SETORIAL' },
  { label: 'Governador ERJ', email: 'governador@rj.gov.br', role: 'GOVERNADOR' },
  { label: 'Órgão Central Sislog', email: 'sislog@rj.gov.br', role: 'ORGAO_CENTRAL_SISLOG' },
  { label: 'Auditor CGE/TCE-RJ', email: 'auditor.cge@rj.gov.br', role: 'AUDITOR_CONTROLE' },
  { label: 'Gestor SES (Outra UG)', email: 'gestor.ses@rj.gov.br', role: 'GESTOR_BENS_MOVEIS' },
] as const;

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem('sigbm_token');
}

export function getStoredUser(): SessionUser | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem('sigbm_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

export async function loginDemoProfile(email: string): Promise<{ token: string; user: SessionUser }> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password: 'Sigbm@2026', totpCode: '000000' }),
  });
  if (!res.ok) {
    throw new Error(`Falha ao autenticar (${res.status})`);
  }
  const data = (await res.json()) as { accessToken: string; user: SessionUser };
  window.localStorage.setItem('sigbm_token', data.accessToken);
  window.localStorage.setItem('sigbm_user', JSON.stringify(data.user));
  return { token: data.accessToken, user: data.user };
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`HTTP ${res.status}: ${errBody}`);
  }
  return (await res.json()) as T;
}
