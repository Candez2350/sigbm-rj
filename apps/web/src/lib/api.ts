export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '/api/v1';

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
  { label: 'Agente UA SEPLAG', email: 'agente.seplag@rj.gov.br', role: 'AGENTE_BENS_MOVEIS' },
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

export function getStepUpUntil(): number {
  if (typeof window === 'undefined') return 0;
  const raw = window.localStorage.getItem('sigbm_stepup_until');
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export async function loginDemoProfile(email: string): Promise<{ token: string; user: SessionUser }> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password: 'Sigbm@2026', totpCode: '000000' }),
  });
  if (!res.ok) {
    throw new Error(await parseApiError(res));
  }
  const data = (await res.json()) as { accessToken: string; user: SessionUser };
  window.localStorage.setItem('sigbm_token', data.accessToken);
  window.localStorage.setItem('sigbm_user', JSON.stringify(data.user));
  window.localStorage.removeItem('sigbm_stepup_until');
  return { token: data.accessToken, user: data.user };
}

export async function activateStepUp(purpose: string): Promise<{ stepUpUntil: string }> {
  const token = getStoredToken();
  const res = await fetch(`${API_URL}/auth/step-up`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ totpCode: '000000', purpose }),
  });
  if (!res.ok) {
    throw new Error(await parseApiError(res));
  }
  const data = (await res.json()) as { accessToken: string; stepUpUntil: string };
  window.localStorage.setItem('sigbm_token', data.accessToken);
  window.localStorage.setItem('sigbm_stepup_until', data.stepUpUntil);
  return { stepUpUntil: data.stepUpUntil };
}

export function logoutDemo(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem('sigbm_token');
  window.localStorage.removeItem('sigbm_user');
  window.localStorage.removeItem('sigbm_stepup_until');
}

async function parseApiError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const json = JSON.parse(text) as { message?: string | string[]; code?: string };
    const msg = Array.isArray(json.message) ? json.message.join('; ') : json.message;
    if (msg && json.code) return `[${json.code}] ${msg}`;
    if (msg) return msg;
  } catch {
    // keep raw text
  }
  return `HTTP ${res.status}: ${text || res.statusText}`;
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
    throw new Error(await parseApiError(res));
  }
  return (await res.json()) as T;
}
