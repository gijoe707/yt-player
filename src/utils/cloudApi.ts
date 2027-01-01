import { type CurriculumNode, parseAppData } from '../types/curriculum';

export interface Account {
  id: string;
  role: 'owner' | 'customer';
  premium_status: 'none' | 'active' | 'revoked';
  /** When premium ends (ms); null when it has no end date or is not active. */
  expiresAt?: number | null;
  /** A subscription will charge again unless cancelled. */
  renews?: boolean;
}

export interface Device {
  id: number;
  label: string;
  createdAt: number;
  lastUsedAt: number;
  current: boolean;
}

export interface CloudInfo {
  enabled: boolean;
  account: Account | null;
  ownFiles: boolean;
  payments: boolean;
  /** Per month. Null when there are no payments or the price cannot be read just now. */
  pricePaise: number | null;
}

export interface CloudCopy {
  version: number;
  nodes: CurriculumNode[] | null;
}

export class ApiError extends Error {
  /** 0 when the server could not be reached. */
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      keepalive,
      // The server refuses writes that are not JSON, even empty ones.
      ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server');
  }
  const data = await res.json().catch(() => null);
  // A proxy's error page is not an answer from our server.
  if (!data) throw new ApiError(res.ok ? 0 : res.status, 'The server did not answer properly');
  if (!res.ok) throw new ApiError(res.status, data.error || `Failed (${res.status})`, data);
  return data;
}

const toCopy = (r: { version: number; data: unknown }): CloudCopy => ({
  version: r.version,
  nodes: r.data ? parseAppData(r.data).nodes : null,
});

export const api = {
  info: () => call<CloudInfo>('GET', '/account'),
  createPasskey: () => call<Account & { passkey: string }>('POST', '/auth/create-passkey'),
  login: (passkey: string) => call<Account>('POST', '/auth/login', { passkey }),
  logout: () => call('POST', '/auth/logout'),
  rotate: () => call<{ passkey: string }>('POST', '/auth/rotate'),
  deleteAccount: () => call<{ message: string }>('DELETE', '/account'),
  createSubscription: () => call<{ subscription_id: string; key_id: string }>('POST', '/billing/create-subscription'),
  cancelSubscription: () => call<Account>('POST', '/billing/cancel'),
  devices: () => call<Device[]>('GET', '/auth/devices'),
  removeDevice: (id: number) => call('DELETE', `/auth/devices/${id}`),
  verifyPayment: (details: unknown) => call<Account>('POST', '/billing/verify', details),

  async load(): Promise<CloudCopy> {
    return toCopy(await call('GET', '/curriculum'));
  },
  /** Resolves with the new version, or with the server's copy when it has changed meanwhile. */
  async save(nodes: string, baseVersion: number): Promise<{ version: number } | { conflict: CloudCopy }> {
    const body = { baseVersion, data: { version: 1, nodes: JSON.parse(nodes) } };
    try {
      // keepalive lets a save outlive the page, but browsers cap it at 64 KB.
      return await call<{ version: number }>('PUT', '/curriculum', body, new Blob([nodes]).size < 60_000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return { conflict: toCopy(e.body as { version: number; data: unknown }) };
      throw e;
    }
  },
};
