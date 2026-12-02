

import { createHash } from "node:crypto";


export const TTL_CURTO_MS = 30_000;


const MAX_ENTRIES = 2_000;

/** Margem para não servir uma sessão cujo token está a ponto de expirar: */
const EXPIRATION_MARGIN_MS = 5_000;

interface Input {
  valor: unknown;

  expiraEm: number;
}


interface ShortCacheState {
  entradas: Map<string, Input>;

  porEtiqueta: Map<string, Set<string>>;

  etiquetasPorChave: Map<string, Set<string>>;

  geracao: number;
}

declare global {
  var __cacheCurtoDaAutorizacao: ShortCacheState | undefined;
}

const state: ShortCacheState = (globalThis.__cacheCurtoDaAutorizacao ??= {
  entradas: new Map(),
  porEtiqueta: new Map(),
  etiquetasPorChave: new Map(),
  geracao: 0,
});
const { entradas: entries, porEtiqueta: byTag, etiquetasPorChave: tagsByKey } = state;

const clock = () => Date.now();



export function etiquetaDeUsuario(userId: string): string {
  return `usuario:${userId}`;
}

export function etiquetaDeOrg(orgId: string): string {
  return `org:${orgId}`;
}

export function etiquetaDeSessao(sessionKey: string): string {
  return `sessao:${sessionKey}`;
}


export function tamanhoDoCacheCurto(): number {
  return entries.size;
}

/**
 * Derruba tudo o que foi calculado para esta pessoa: permissões, papel em
 * qualquer organização e contexto de acompanhamento.
 */
export function invalidarUsuario(...ids: string[]): void {
  for (const id of ids) forgetTag(etiquetaDeUsuario(id));
}


export function invalidarOrg(...ids: string[]): void {
  for (const id of ids) forgetTag(etiquetaDeOrg(id));
}

/** Derruba o que foi validado para ESTA sessão (saída, fim de acompanhamento). */
export function invalidarSessao(sessionKey: string): void {
  forgetTag(etiquetaDeSessao(sessionKey));
}

/** Derruba qualquer chave exata (o `sessao:<hash>` é o caso de uso). */
export function invalidarChave(key: string): void {
  state.geracao += 1;
  try {
    forgetKey(key);
  } catch {


    esquecerTudo();
  }
}


export function esquecerTudo(): void {
  state.geracao += 1;
  entries.clear();
  byTag.clear();
  tagsByKey.clear();
}

function forgetKey(key: string): void {
  const input = entries.get(key);
  if (!input) return;
  entries.delete(key);
  for (const tag of tagsFrom(key)) disableTag(tag, key);
}

function forgetTag(tag: string): void {
  state.geracao += 1;
  const keys = byTag.get(tag);
  if (!keys) return;


  for (const key of [...keys]) forgetKey(key);
}


function tagsFrom(key: string): string[] {
  return [...(tagsByKey.get(key) ?? [])];
}

function disableTag(tag: string, key: string): void {
  const keys = byTag.get(tag);
  if (!keys) return;
  keys.delete(key);
  if (keys.size === 0) byTag.delete(tag);
  const mine = tagsByKey.get(key);
  if (!mine) return;
  mine.delete(tag);
  if (mine.size === 0) tagsByKey.delete(key);
}

function clearExpired(now: number): void {
  for (const [key, input] of entries) {
    if (input.expiraEm <= now) forgetKey(key);
  }
}

function makeRoom(now: number): void {
  if (entries.size < MAX_ENTRIES) return;
  clearExpired(now);


  while (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    forgetKey(oldest);
  }
}


function read(key: string, now: number): { valor: unknown } | undefined {
  const input = entries.get(key);
  if (!input) return undefined;
  if (input.expiraEm <= now) {
    forgetKey(key);
    return undefined;
  }
  return { valor: input.valor };
}

function save(
  key: string,
  value: unknown,
  tags: string[],
  expiresAt: number,
  now: number,
): void {
  if (expiresAt <= now) return;
  makeRoom(now);
  forgetKey(key);
  entries.set(key, { valor: value, expiraEm: expiresAt });
  const set = new Set(tags.filter((e) => e.length > 0));
  tagsByKey.set(key, set);
  for (const tag of set) {
    const keys = byTag.get(tag) ?? new Set<string>();
    keys.add(key);
    byTag.set(tag, keys);
  }
}

/** Cópia defensiva: quem lê o snapshot não pode alterar o que está guardado. */
function copyItem<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {


    throw new Error("cache_curto_sem_clone");
  }
}

export interface OpcoesDoCacheCurto<T> {

  chave: string;

  etiquetas?: string[];

  etiquetasDoValor?: (value: T) => string[];

  ttlMs?: number;

  ate?: number;
  /**
   * Só guarda quando isto devolver `true`. É a costura que permite cachear um
   * resultado NEGATIVO ("não é platform admin") e nunca o positivo, cuja …
   */
  guardar?: (value: T) => boolean;

  carregar: () => Promise<T>;
}


export async function comCacheCurto<T>({
  chave: key,
  etiquetas: tags = [],
  etiquetasDoValor: valueTags,
  ttlMs = TTL_CURTO_MS,
  ate: until,
  guardar: storeItem,
  carregar: load,
}: OpcoesDoCacheCurto<T>): Promise<T> {
  const now = clock();
  const expiresAt = Math.min(now + ttlMs, until ?? Number.POSITIVE_INFINITY) - (until ? EXPIRATION_MARGIN_MS : 0);


  if (ttlMs > 0 && expiresAt > now) {
    try {
      const finding = read(key, now);
      if (finding) return copyItem(finding.valor as T);
    } catch {

      try {
        esquecerTudo();
      } catch {
        /* nada a fazer — o TTL cobre */
      }
    }
  }



  const loadGeneration = state.geracao;
  const value = await load();

  if (ttlMs > 0 && expiresAt > now && state.geracao === loadGeneration && (!storeItem || storeItem(value))) {
    try {
      const all = [...tags, ...(valueTags?.(value) ?? [])];
      save(key, copyItem(value), all, expiresAt, now);
    } catch {
      // Guardar falhou: a resposta desta requisição já está correta; a próxima
      // simplesmente não reaproveita. Nada a declarar.
    }
  }

  return value;
}



/** `sb-<ref>-auth`, `sb-<ref>-auth.0`, `sb-<ref>-auth-token`… */
const SESSION_COOKIE = /^sb-[A-Za-z0-9._-]*auth(-token)?(\.\d+)?$/;


const BASE64_PREFIX = "base64-";

export interface SessaoDosCookies {
  /** Hash estável do valor dos cookies: muda quando o token é rotacionado. */
  chave: string;

  expiraEm: number | null;
}

/**
 * Identifica a sessão pelos cookies, SEM falar com o GoTrue e SEM confiar neles
 * para autorizar nada.
 */
export function sessaoDosCookies(
  cookies: { name: string; value: string }[],
): SessaoDosCookies | null {
  try {
    const pieces = cookies
      .filter((c) => SESSION_COOKIE.test(c.name) && !c.name.includes("code-verifier"))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (pieces.length === 0) return null;


    const raw = pieces.map((c) => c.value).join("");
    if (!raw) return null;

    const key = createHash("sha256")
      .update(pieces.map((c) => `${c.name}=${c.value}`).join("\n"))
      .digest("hex")
      .slice(0, 32);

    const session = decodeSession(raw);
    // Valor que não decodifica não é "sessão sem expiração": é cookie que este
    // processo não sabe ler (formato novo do `@supabase/ssr`, escrita parcial …
    if (!session) return null;

    return { chave: key, expiraEm: jwtExpirationInstant(session) };
  } catch {
    return null;
  }
}

interface CookieSession {
  access_token?: string;
  expires_at?: number;
}


function decodeSession(raw: string): CookieSession | null {
  try {
    const text = raw.startsWith(BASE64_PREFIX)
      ? Buffer.from(raw.slice(BASE64_PREFIX.length), "base64url").toString("utf8")
      : raw;
    const session = JSON.parse(text) as unknown;
    if (!session || typeof session !== "object") return null;
    return session as CookieSession;
  } catch {
    return null;
  }
}

function jwtExpirationInstant(session: CookieSession): number | null {
  try {
    const token = session.access_token;
    if (typeof token === "string") {
      const parts = token.split(".");
      if (parts.length === 3 && parts[1]) {
        const load = JSON.parse(
          Buffer.from(parts[1], "base64url").toString("utf8"),
        ) as { exp?: number };
        if (typeof load.exp === "number") return load.exp * 1000;
      }
    }
    if (typeof session.expires_at === "number") return session.expires_at * 1000;
    return null;
  } catch {
    return null;
  }
}
