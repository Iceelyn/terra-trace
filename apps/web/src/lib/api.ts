import { getSession } from './session';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export class OfflineError extends Error {
  constructor() {
    super('offline');
  }
}

/** Demo helper: force-offline toggle so stakeholders can see sync without devtools. */
export function isForcedOffline(): boolean {
  return localStorage.getItem('tt.forceOffline') === '1';
}
export function setForcedOffline(v: boolean): void {
  if (v) localStorage.setItem('tt.forceOffline', '1');
  else localStorage.removeItem('tt.forceOffline');
  window.dispatchEvent(new Event('tt-connectivity'));
}
export function isOffline(): boolean {
  return isForcedOffline() || !navigator.onLine;
}

interface FetchOpts {
  method?: string;
  body?: unknown;
  rawBody?: Blob;
  contentType?: string;
  /** cache the successful response under this key and fall back to it offline */
  cacheKey?: string;
  auth?: boolean;
}

export async function api<T>(path: string, opts: FetchOpts = {}): Promise<T> {
  const cached = opts.cacheKey ? localStorage.getItem(`tt.cache.${opts.cacheKey}`) : null;
  if (isForcedOffline()) {
    if (cached) return JSON.parse(cached) as T;
    throw new OfflineError();
  }
  const headers: Record<string, string> = {};
  if (opts.auth !== false) {
    const session = getSession();
    if (session) headers.authorization = `Bearer ${session.token}`;
  }
  let body: BodyInit | undefined;
  if (opts.rawBody) {
    body = opts.rawBody;
    headers['content-type'] = opts.contentType ?? 'application/octet-stream';
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(path, { method: opts.method ?? 'GET', headers, body });
  } catch (err) {
    if (cached) return JSON.parse(cached) as T;
    throw new OfflineError();
  }
  if (!res.ok) {
    let code = 'error';
    let message = res.statusText;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      code = data.error ?? code;
      message = data.message ?? message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, code, message);
  }
  const data = (await res.json()) as T;
  if (opts.cacheKey) localStorage.setItem(`tt.cache.${opts.cacheKey}`, JSON.stringify(data));
  return data;
}
