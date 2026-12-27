import type { Logger } from '../obs/logger';

export class EgressBlockedError extends Error {
  override readonly name = 'egress_blocked';
  readonly host: string;
  constructor(host: string) {
    super(`egress blocked: destination '${host}' outside the allowlist — fail closed (F4-03)`);
    this.host = host;
  }
}


export function hostOf(target: string | URL): string | null {
  try {
    return new URL(target).host.toLowerCase();
  } catch {
    return null;
  }
}


export function buildAllowlist(entries: ReadonlyArray<string | undefined>): ReadonlySet<string> {
  const hosts = new Set<string>();
  for (const entry of entries) {
    if (!entry) continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const host = hostOf(trimmed) ?? (/^[a-z0-9.:-]+$/i.test(trimmed) ? trimmed.toLowerCase() : null);
    if (host) hosts.add(host);
  }
  return hosts;
}


export function parseExtraHosts(csv: string | undefined): string[] {
  if (!csv) return [];
  return csv
    .split(',')
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
}

export interface AllowlistedFetchDeps {
  allowlist: ReadonlySet<string>;
  log?: Logger;

  fetchImpl?: typeof fetch;
}

export async function allowlistedFetch(
  input: string | URL,
  init: RequestInit | undefined,
  deps: AllowlistedFetchDeps,
): Promise<Response> {
  const host = hostOf(input);
  if (host === null || !deps.allowlist.has(host)) {
    deps.log?.warn('egress bloqueado: tentativa de saída fora da allowlist', {
      event: 'egress_blocked',
      host: host ?? 'unparseable',
    });
    throw new EgressBlockedError(host ?? 'unparseable');
  }
  const res = await (deps.fetchImpl ?? fetch)(input, { ...init, redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    const redirectHost = location !== null ? hostOf(new URL(location, input).toString()) : null;
    if (redirectHost === null || !deps.allowlist.has(redirectHost)) {
      deps.log?.warn('egress bloqueado: redirect para fora da allowlist', {
        event: 'egress_blocked',
        host: redirectHost ?? 'unparseable',
      });
      throw new EgressBlockedError(redirectHost ?? 'unparseable');
    }
  }
  return res;
}
