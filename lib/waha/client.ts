/** Minimal WAHA REST client used during onboarding (and elsewhere). */
import { z } from "zod";
import { describeWahaServer, type WahaServerCapabilities } from "@/lib/channels/waha-server";

import { logger } from "@/lib/logger";
import { wahaPayloadSchema, type WahaPayload } from "@/lib/waha/envelope";
import { classifyReachabilityFailure, explainReachabilityFailure } from "@/lib/net/alcance";
import { TETO_DE_MIDIA_MS } from "@/lib/waha/teto-de-midia";

export const CONVERSAS_IGNORADAS = {
  status: true,
  broadcast: true,
  channels: true,
  groups: true,
} as const;

export const ACERVO_DO_HISTORICO = {
  enabled: true,
  fullSync: true,
} as const;

export interface OpcoesDeAcervo {
  guardarHistorico?: boolean;
}

function storeOfSession(config: Record<string, unknown> | null | undefined) {
  const noweb = config?.noweb;
  if (!noweb || typeof noweb !== "object" || Array.isArray(noweb)) return null;
  const store = (noweb as Record<string, unknown>).store;
  if (!store || typeof store !== "object" || Array.isArray(store)) return null;
  return store as { enabled?: unknown; fullSync?: unknown };
}

function archiveThisChecked(config: Record<string, unknown> | null | undefined, storeLocal: boolean | undefined): boolean {
  if (storeLocal === undefined) return true;
  const enabledLocal = storeOfSession(config)?.enabled === true;
  return storeLocal ? enabledLocal : !enabledLocal;
}

function applyArchiveInConfig(config: Record<string, unknown>, storeLocal2: boolean | undefined): void {
  if (archiveThisChecked(config, storeLocal2)) return;
  const current = config.noweb;
  const noweb = current && typeof current === "object" && !Array.isArray(current)
    ? { ...(current as Record<string, unknown>) }
    : {};
  noweb.store = storeLocal2 ? ACERVO_DO_HISTORICO : { enabled: false, fullSync: false };
  config.noweb = noweb;
}

export const CHAVES_DO_FILTRO_FIXAS = Object.fromEntries(
  Object.entries(CONVERSAS_IGNORADAS).filter(([k]) => k !== "groups"),
) as Omit<typeof CONVERSAS_IGNORADAS, "groups">;

export const TETO_PADRAO_MS = 15_000;

export { TETO_DE_MIDIA_MS };

export interface WahaClientOpts {
  tetoMs?: number;
}

const sessionSnapshotSchema = z.object({
  name: z.string(),
  status: z.string(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
  engine: z.union([z.string(), z.object({ engine: z.string().optional() })]).optional(),
  me: z.record(z.string(), z.unknown()).nullable().optional(),
  qr: z.string().optional(),
}).passthrough();

export type WahaSessionSnapshot = z.infer<typeof sessionSnapshotSchema>;
type SessionOperation = "create" | "start" | "stop" | "logout" | "delete";

export interface ContatoDoAparelho {
  id: string;
  name: string | null;
  pushname: string | null;
  isMyContact: boolean | null;
  isWAContact: boolean | null;
  isMe: boolean | null;
}

const contactOfDeviceSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  pushname: z.string().nullish(),
  pushName: z.string().nullish(),
  isMyContact: z.boolean().nullish(),
  isWAContact: z.boolean().nullish(),
  isMe: z.boolean().nullish(),
}).passthrough();


export class WahaSessionError extends Error {
  constructor(
    public readonly operation: SessionOperation,
    public readonly httpStatus: number,
  ) {
    super(`waha_${operation}_${httpStatus}`);
    this.name = "WahaSessionError";
  }
}

const errorEnvelope = z.object({ statusCode: z.number(), error: z.string(), message: z.string() });

/** Envelopes exatos observados/upstream; não há allowlist genérica de 409. */
function knownSessionConflict(body: unknown, status: number, operation: SessionOperation, name: string): boolean {
  const parsed = errorEnvelope.safeParse(body);
  if (!parsed.success || parsed.data.statusCode !== status) return false;
  const value = parsed.data;
  if (status === 404) return value.error === "Not Found" && value.message === "Session not found";
  if (status !== 422 || value.error !== "Unprocessable Entity") return false;
  if (operation === "create") return value.message === `Session '${name}' already exists. Use PUT to update it.`;
  if (operation === "start") return value.message === `Session '${name}' is already started.`;
  return false;
}

export class WahaClient {
  private readonly tetoMs: number;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    opts: WahaClientOpts = {},
  ) {
    this.tetoMs = opts.tetoMs ?? TETO_PADRAO_MS;
  }

  private async fetchComTeto(
    url: string | URL,
    init: RequestInit,
    limitMs?: number,
  ): Promise<Response> {
    const limitLocal = limitMs ?? this.tetoMs;
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(limitLocal) });
    } catch (e) {
      const nameLocal = e instanceof Error ? e.name : "";
      if (nameLocal === "TimeoutError" || nameLocal === "AbortError") {
        throw new Error(`waha_timeout: WAHA didn't respond within ${limitLocal}ms (${url})`);
      }
      throw e;
    }
  }

  async getServerVersion(): Promise<WahaServerCapabilities> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/server/version`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_version_${res.status}`);
    return describeWahaServer(await res.json().catch(() => null));
  }

  private async sessionAfter(name: string, operation: SessionOperation, status: number): Promise<WahaSessionSnapshot | null> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    const body: unknown = await res.json().catch(() => null);
    if (res.status === 404 && knownSessionConflict(body, 404, operation, name)) return null;
    if (!res.ok) throw new WahaSessionError(operation, res.status);
    const parsed = sessionSnapshotSchema.safeParse(body);
    if (!parsed.success || parsed.data.name !== name) throw new WahaSessionError(operation, status);
    return parsed.data;
  }

  async getVerifiedSession(name: string): Promise<WahaSessionSnapshot | null> {
    return this.sessionAfter(name, "start", 502);
  }

  private async compatibleSession(session: WahaSessionSnapshot): Promise<boolean> {
    if (!session.config) return false;
    const engine = typeof session.engine === "string" ? session.engine : session.engine?.engine;
    const actualEngine = engine ?? (await this.getServerVersion()).engine;
    if (actualEngine !== "NOWEB") return false;
    const ignore = session.config.ignore;
    if (ignore === undefined) return true;
    if (!ignore || typeof ignore !== "object" || Array.isArray(ignore)) return false;
    return Object.entries(CHAVES_DO_FILTRO_FIXAS).every(([key, value]) =>
      !(key in ignore) || (ignore as Record<string, unknown>)[key] === value);
  }

  async createSession(name: string, options: OpcoesDeAcervo = {}): Promise<{ created: boolean; session: WahaSessionSnapshot }> {
    const config: Record<string, unknown> = { ignore: CONVERSAS_IGNORADAS };
    if (options.guardarHistorico) config.noweb = { store: ACERVO_DO_HISTORICO };
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ name, start: false, config }),
    });
    if (!res.ok && !knownSessionConflict(await res.json().catch(() => null), res.status, "create", name)) {
      throw new WahaSessionError("create", res.status);
    }
    if (!res.ok && res.status !== 422) throw new WahaSessionError("create", res.status);
    const session = await this.sessionAfter(name, "create", res.status);
    if (!session || !(await this.compatibleSession(session))) throw new WahaSessionError("create", res.status);
    return { created: res.ok, session };
  }

  async startSession(name: string, optionsLocal: OpcoesDeAcervo = {}): Promise<{ qr?: string; status: string }> {
    const creation = await this.createSession(name, optionsLocal);
    const ignore = creation.session.config?.ignore;
    const filtersCurrent = ignore && typeof ignore === "object" && Object.entries(CHAVES_DO_FILTRO_FIXAS)
      .every(([key, value]) => (ignore as Record<string, unknown>)[key] === value);
    const archiveMissing = !archiveThisChecked(creation.session.config, optionsLocal.guardarHistorico);
    if (!creation.created && (!filtersCurrent || archiveMissing)) await this.convergirConfigDaSessao(name, optionsLocal);
    return this.startExistingSession(name);
  }

  async startExistingSession(name: string): Promise<WahaSessionSnapshot> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sessions/${encodeURIComponent(name)}/start`, {
      method: "POST",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok && !(res.status === 422 && knownSessionConflict(await res.json().catch(() => null), res.status, "start", name))) {
      throw new WahaSessionError("start", res.status);
    }
    const session = await this.sessionAfter(name, "start", res.status);
    if (!session || !["STARTING", "SCAN_QR_CODE", "WORKING"].includes(session.status) || !(await this.compatibleSession(session))) {
      throw new WahaSessionError("start", res.status);
    }
    return session;
  }

  private async finishSession(name: string, operation: "stop" | "logout" | "delete"): Promise<void> {
    const path = `/api/sessions/${encodeURIComponent(name)}${operation === "delete" ? "" : `/${operation}`}`;
    const res = await this.fetchComTeto(`${this.baseUrl}${path}`, {
      method: operation === "delete" ? "DELETE" : "POST",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      ...(operation === "delete" ? {} : { body: JSON.stringify({}) }),
    });
    if (!res.ok && !(res.status === 404 && knownSessionConflict(await res.json().catch(() => null), res.status, operation, name))) {
      throw new WahaSessionError(operation, res.status);
    }
    const session = await this.sessionAfter(name, operation, res.status);
    if (!session) return;
    if (operation === "stop" && session.status === "STOPPED") return;
    if (operation === "logout" && ["STOPPED", "STARTING", "SCAN_QR_CODE"].includes(session.status) && session.me === null) return;
    throw new WahaSessionError(operation, res.status);
  }

  async stopSession(name: string): Promise<void> {
    return this.finishSession(name, "stop");
  }

  async logoutSession(name: string): Promise<void> {
    return this.finishSession(name, "logout");
  }

  async convergirConfigDaSessao(name: string, optionsLocal2: OpcoesDeAcervo = {}): Promise<boolean> {
    const url = `${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`;
    try {
      const currentLocal = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } });
      if (!currentLocal.ok) {
        logger.warn("[waha] não li a config da sessão; não vou reescrevê-la", {
          status: currentLocal.status,
        });
        return false;
      }
      const parsed = sessionSnapshotSchema.safeParse(await currentLocal.json().catch(() => null));
      if (!parsed.success || parsed.data.name !== name) {
        logger.warn("[waha] a sessão respondeu sem identidade correta; não vou reescrevê-la", {});
        return false;
      }
      const sessionLocal = parsed.data;
      if (!sessionLocal.config) return false;

      const engine = typeof sessionLocal.engine === "string" ? sessionLocal.engine : sessionLocal.engine?.engine;
      const actualEngine = engine ?? (await this.getServerVersion()).engine;
      if (actualEngine !== "NOWEB") {
        logger.warn("[waha] engine incompatível; não vou reescrever o filtro da sessão", {});
        return false;
      }

      const ignoreCurrent = (typeof sessionLocal.config.ignore === "object" && sessionLocal.config.ignore !== null
        ? sessionLocal.config.ignore
        : {}) as Record<string, unknown>;
      const groupsCurrent = typeof ignoreCurrent.groups === "boolean" ? ignoreCurrent.groups : CONVERSAS_IGNORADAS.groups;
      const storeHistory = optionsLocal2.guardarHistorico;
      const filterChecked = Object.entries(CHAVES_DO_FILTRO_FIXAS).every(([k, v]) => ignoreCurrent[k] === v);
      if (filterChecked && archiveThisChecked(sessionLocal.config, storeHistory)) return true;
      const config: Record<string, unknown> = { ...sessionLocal.config, ignore: { ...CHAVES_DO_FILTRO_FIXAS, groups: groupsCurrent } };
      applyArchiveInConfig(config, storeHistory);

      const res = await this.fetchComTeto(url, {
        method: "PUT",
        headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ name, config }),
      });
      if (!res.ok) {
        logger.warn("[waha] não consegui convergir a config da sessão", { status: res.status });
        return false;
      }
      return true;
    } catch (err) {
      logger.warn("[waha] não consegui falar com o WAHA para convergir a config", {
        erro: err instanceof Error ? err.message : "unknown",
      });
      return false;
    }
  }

  async listarGrupos(session: string): Promise<Array<{ chatId: string; subject: string | null }>> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/${encodeURIComponent(session)}/groups`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_groups_${res.status}`);
    const raw = (await res.json().catch(() => null)) as unknown;
    const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
    const groupsLocal: Array<{ chatId: string; subject: string | null }> = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const id = o.id;
      const chatId =
        typeof id === "string" ? id
        : id && typeof id === "object" && typeof (id as Record<string, unknown>)._serialized === "string"
          ? ((id as Record<string, unknown>)._serialized as string)
          : typeof o.JID === "string" ? (o.JID as string) : null;
      if (!chatId || !chatId.endsWith("@g.us")) continue;
      const subject = typeof o.subject === "string" ? o.subject : typeof o.name === "string" ? o.name : null;
      groupsLocal.push({ chatId, subject });
    }
    return groupsLocal;
  }

  async listarConversas(
    session: string,
    opts: { limit: number; offset: number },
  ): Promise<Array<{ chatId: string; ultimaEm: number | null }>> {
    const { conversas: conversations } = await this.paginaDeConversas(session, opts);
    return conversations.map(({ chatId, ultimaEm: lastIn }) => ({ chatId, ultimaEm: lastIn }));
  }

  async paginaDeConversas(
    session: string,
    opts: { limit: number; offset: number },
  ): Promise<{ conversas: Array<{ chatId: string; ultimaEm: number | null; posicao: number }>; lidas: number }> {
    const qs = new URLSearchParams({
      limit: String(opts.limit),
      offset: String(opts.offset),
      sortBy: "id",
      sortOrder: "asc",
    });
    const res = await this.fetchComTeto(`${this.baseUrl}/api/${encodeURIComponent(session)}/chats?${qs}`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_chats_${res.status}`);
    const rawLocal = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(rawLocal)) throw new Error("waha_chats_invalido");
    const conversationsLocal: Array<{ chatId: string; ultimaEm: number | null; posicao: number }> = [];
    rawLocal.forEach((item, i) => {
      if (!item || typeof item !== "object") return;
      const o = item as Record<string, unknown>;
      const id = o.id;
      const chatId =
        typeof id === "string" ? id
        : id && typeof id === "object" && typeof (id as Record<string, unknown>)._serialized === "string"
          ? ((id as Record<string, unknown>)._serialized as string)
          : null;
      if (!chatId || chatId.endsWith("@g.us") || chatId === "status@broadcast") return;
      const last = o.conversationTimestamp ?? (o.lastMessage as Record<string, unknown> | null | undefined)?.timestamp;
      conversationsLocal.push({ chatId, ultimaEm: typeof last === "number" ? last : null, posicao: opts.offset + i });
    });
    return { conversas: conversationsLocal, lidas: rawLocal.length };
  }

  async listarMensagens(
    session: string,
    chatId: string,
    opts: { limit: number; offset: number; desde: number },
  ): Promise<WahaPayload[]> {
    return (await this.paginaDeMensagens(session, chatId, opts)).mensagens;
  }

  async paginaDeMensagens(
    session: string,
    chatId: string,
    opts: { limit: number; offset: number; desde: number },
  ): Promise<{ mensagens: WahaPayload[]; lidas: number }> {
    const qs = new URLSearchParams({
      limit: String(opts.limit),
      offset: String(opts.offset),
      downloadMedia: "false",
      sortBy: "timestamp",
      sortOrder: "asc",
      "filter.timestamp.gte": String(opts.desde),
    });
    const res = await this.fetchComTeto(
      `${this.baseUrl}/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages?${qs}`,
      { headers: { "X-Api-Key": this.apiKey } },
    );
    if (!res.ok) throw new Error(`waha_messages_${res.status}`);
    const rawLocal2 = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(rawLocal2)) throw new Error("waha_messages_invalido");
    const messages: WahaPayload[] = [];
    for (const item of rawLocal2) {
      const p = wahaPayloadSchema.safeParse(item);
      if (!p.success) continue;
      if (typeof p.data.timestamp !== "number" || p.data.timestamp < opts.desde) continue;
      messages.push(p.data);
    }
    return { mensagens: messages, lidas: rawLocal2.length };
  }

  async baixarMidiaDaMensagem(
    session: string,
    chatId: string,
    messageId: string,
    opts: { tetoMs?: number } = {},
  ): Promise<{ url: string | null; erro: boolean }> {
    const res = await this.fetchComTeto(
      `${this.baseUrl}/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}?downloadMedia=true`,
      { headers: { "X-Api-Key": this.apiKey } },
      opts.tetoMs,
    );
    if (!res.ok) throw new Error(`waha_media_${res.status}`);
    let text: string;
    try {
      text = await res.text();
    } catch (e) {
      const nameLocal2 = e instanceof Error ? e.name : "";
      if (nameLocal2 === "TimeoutError" || nameLocal2 === "AbortError") {
        throw new Error(`waha_timeout: WAHA didn't finish responding within ${opts.tetoMs ?? this.tetoMs}ms (media)`);
      }
      throw e;
    }
    let rawLocal3: Record<string, unknown> | null = null;
    try {
      rawLocal3 = JSON.parse(text) as Record<string, unknown> | null;
    } catch {
      rawLocal3 = null;
    }
    const media = rawLocal3 && typeof rawLocal3.media === "object" ? (rawLocal3.media as Record<string, unknown> | null) : null;
    if (!media) return { url: null, erro: false };
    if (media.error) return { url: null, erro: true };
    return { url: typeof media.url === "string" && media.url ? media.url : null, erro: false };
  }

  async definirRecebimentoDeGrupos(name: string, receive: boolean): Promise<boolean> {
    const url = `${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`;
    const read = async () => {
      const r = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } });
      if (!r.ok) return null;
      const p = sessionSnapshotSchema.safeParse(await r.json().catch(() => null));
      return p.success && p.data.name === name ? p.data : null;
    };
    const currentLocal2 = await read();
    if (!currentLocal2?.config) return false;
    const ignoreCurrentLocal = typeof currentLocal2.config.ignore === "object" && currentLocal2.config.ignore
      ? (currentLocal2.config.ignore as Record<string, unknown>)
      : null;
    if (ignoreCurrentLocal && ignoreCurrentLocal.groups === !receive) return true;
    const ignore = {
      ...((typeof currentLocal2.config.ignore === "object" && currentLocal2.config.ignore) || {}),
      ...CHAVES_DO_FILTRO_FIXAS,
      groups: !receive,
    };
    const put = await this.fetchComTeto(url, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ name, config: { ...currentLocal2.config, ignore } }),
    });
    if (!put.ok) return false;
    const LIMIT_OF_WAIT_MS = 10_000;
    const STEP_MS = 2_000;
    const startLocal = Date.now();
    let after = await read();
    while (after?.status === "STARTING" && Date.now() - startLocal < LIMIT_OF_WAIT_MS) {
      await new Promise((r) => setTimeout(r, STEP_MS));
      after = await read();
    }
    const g = after?.config && typeof after.config.ignore === "object" && after.config.ignore
      ? (after.config.ignore as Record<string, unknown>).groups
      : undefined;
    return g === !receive;
  }

  async deleteSession(name: string): Promise<void> {
    return this.finishSession(name, "delete");
  }

  async getSessionQr(name: string): Promise<{ qr?: string; status: string }> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
    return (await res.json()) as { qr?: string; status: string };
  }

  async getProfilePictureUrl(session: string, chatId: string): Promise<string | null> {
    try {
      const res = await this.fetchComTeto(
        `${this.baseUrl}/api/contacts/profile-picture` +
          `?session=${encodeURIComponent(session)}&contactId=${encodeURIComponent(chatId)}`,
        { headers: { "X-Api-Key": this.apiKey } },
      );
      if (!res.ok) return null;
      const body = (await res.json()) as { profilePictureURL?: string | null };
      return body.profilePictureURL ?? null;
    } catch {
      return null;
    }
  }

  async getContact(
    session: string,
    contactId: string,
    limitMsLocal = 2_500,
  ): Promise<{ name: string | null; pushname: string | null; shortName: string | null } | null> {
    try {
      const url = new URL(`${this.baseUrl}/api/contacts`);
      url.searchParams.set("session", session);
      url.searchParams.set("contactId", contactId);
      const res = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } }, limitMsLocal);
      if (!res.ok) return null;
      const body = (await res.json()) as {
        name?: unknown;
        pushname?: unknown;
        shortName?: unknown;
      };
      const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
      return { name: text(body.name), pushname: text(body.pushname), shortName: text(body.shortName) };
    } catch {
      return null;
    }
  }

  async resolvePhoneForLid(
    session: string,
    lid: string,
    opts: { falhaLanca?: boolean } = {},
  ): Promise<string | null> {
    try {
      const res = await this.fetchComTeto(
        `${this.baseUrl}/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(lid)}`,
        { headers: { "X-Api-Key": this.apiKey } },
      );
      if (res.status >= 500 && opts.falhaLanca) throw new Error(`waha_lid_${res.status}`);
      if (!res.ok) return null;
      const body = (await res.json()) as { pn?: string | null };
      const pn = body.pn;
      if (!pn) return null;
      const digits = String(pn).split("@")[0]?.replace(/\D/g, "") ?? "";
      return digits.length >= 8 ? `+${digits}` : null;
    } catch (err) {
      if (opts.falhaLanca) throw err;
      return null;
    }
  }

  async sendMessage(
    session: string,
    chatId: string,
    text: string,
    replyTo?: string | null,
  ): Promise<unknown> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sendText`, {
      method: "POST",
      headers: {
        "X-Api-Key": this.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ session, chatId, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
    return res.json();
  }

  async sendSeen(session: string, chatId: string): Promise<void> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sendSeen`, {
      method: "POST",
      headers: {
        "X-Api-Key": this.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ session, chatId }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  async editMessage(session: string, chatId: string, messageId: string, text: string): Promise<void> {
    const path = `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`;
    const res = await this.fetchComTeto(`${this.baseUrl}${path}`, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  async sendReaction(session: string, messageId: string, reaction: string): Promise<void> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/reaction`, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ session, messageId, reaction }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  async deleteMessage(session: string, chatId: string, messageId: string): Promise<void> {
    const path = `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`;
    const res = await this.fetchComTeto(`${this.baseUrl}${path}`, {
      method: "DELETE",
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  async setPresence(
    session: string,
    chatId: string,
    presence: "typing" | "recording" | "paused",
  ): Promise<void> {
    const res = await this.fetchComTeto(
      `${this.baseUrl}/api/${encodeURIComponent(session)}/presence`,
      {
        method: "POST",
        headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, presence }),
      },
    );
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  async checkContactExists(
    session: string,
    phoneDigits: string,
  ): Promise<{ numberExists: boolean; chatId?: string | null; pn?: string | null }> {
    const url = new URL(`${this.baseUrl}/api/contacts/check-exists`);
    url.searchParams.set("session", session);
    url.searchParams.set("phone", phoneDigits.replace(/\D/g, ""));
    const res = await this.fetchComTeto(url, {
      headers: { "X-Api-Key": this.apiKey, Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`waha_${res.status}`);
    }
    return res.json() as Promise<{ numberExists: boolean; chatId?: string | null; pn?: string | null }>;
  }

  async listarAgendaDoAparelho(
    session: string,
    page: { limit: number; offset: number },
  ): Promise<ContatoDoAparelho[]> {
    const url = new URL(`${this.baseUrl}/api/contacts/all`);
    url.searchParams.set("session", session);
    url.searchParams.set("limit", String(page.limit));
    url.searchParams.set("offset", String(page.offset));
    url.searchParams.set("sortBy", "id");
    url.searchParams.set("sortOrder", "asc");
    const res = await this.fetchComTeto(url, {
      headers: { "X-Api-Key": this.apiKey, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`waha_contacts_all_${res.status}`);
    const rawLocal4: unknown = await res.json().catch(() => null);
    if (!Array.isArray(rawLocal4)) return [];
    const contactsLocal: ContatoDoAparelho[] = [];
    for (const item of rawLocal4) {
      const parsed = contactOfDeviceSchema.safeParse(item);
      if (!parsed.success) continue;
      const c = parsed.data;
      contactsLocal.push({
        id: c.id,
        name: c.name?.trim() || null,
        pushname: (c.pushname ?? c.pushName)?.trim() || null,
        isMyContact: c.isMyContact ?? null,
        isWAContact: c.isWAContact ?? null,
        isMe: c.isMe ?? null,
      });
    }
    return contactsLocal;
  }

  async sendContactVcard(
    session: string,
    chatId: string,
    contacts: Array<{
      fullName: string;
      phoneNumber: string;
      whatsappId: string;
      vcard: string;
    }>,
  ): Promise<unknown> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sendContactVcard`, {
      method: "POST",
      headers: {
        "X-Api-Key": this.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ session, chatId, contacts }),
    });
    if (!res.ok) {
      throw new Error(`waha_${res.status}`);
    }
    return res.json();
  }

  async sendMedia(
    session: string,
    chatId: string,
    plan: { endpoint: string; payload: Record<string, unknown> },
  ): Promise<unknown> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/${plan.endpoint}`, {
      method: "POST",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ session, chatId, ...plan.payload }),
    }, TETO_DE_MIDIA_MS);
    if (!res.ok) {
      throw new Error(`waha_${res.status}`);
    }
    return res.json();
  }

  async sendStatusImage(
    session: string,
    image: { mimetype: string; data: string; caption?: string; contacts?: string[] },
  ): Promise<unknown> {
    const res = await this.fetchComTeto(
      `${this.baseUrl}/api/${encodeURIComponent(session)}/status/image`,
      {
        method: "POST",
        headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          file: { mimetype: image.mimetype, filename: "status", data: image.data },
          ...(image.caption ? { caption: image.caption } : {}),
          ...(image.contacts?.length ? { contacts: image.contacts } : {}),
        }),
      },
      TETO_DE_MIDIA_MS,
    );
    if (!res.ok) {
      throw new Error(`waha_status_${res.status}`);
    }
    return res.json();
  }
}

export function wahaFriendlyError(errorLocal: unknown): string {
  const failure = classifyReachabilityFailure(errorLocal);
  if (failure !== "indeterminada") {
    return explainReachabilityFailure(failure, "o WhatsApp (WAHA)");
  }
  const msg = errorLocal instanceof Error ? errorLocal.message : String(errorLocal ?? "unknown");
  return `Failure communicating with WhatsApp (WAHA): ${msg}`;
}

/**
 * Returns a configured client or null. Null means the WAHA Docker isn't up
 * or the env is using the dev placeholder;
 */
export function getWahaClient(): WahaClient | null {
  const url = process.env.WAHA_API_BASE_URL;
  const key = process.env.WAHA_API_KEY;
  if (!url || !key || key === "dev_plaintext_change_me") return null;
  return new WahaClient(url, key);
}
