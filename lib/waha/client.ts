/** Minimal WAHA REST client used during onboarding (and elsewhere). */
import { z } from "zod";
import { describeWahaServer, type WahaServerCapabilities } from "@/lib/channels/waha-server";

import { logger } from "@/lib/logger";
import { wahaPayloadSchema, type WahaPayload } from "@/lib/waha/envelope";
import { classificarFalhaDeAlcance, explicarFalhaDeAlcance } from "@/lib/net/alcance";
import { TETO_DE_MIDIA_MS } from "@/lib/waha/teto-de-midia";

/** AS CONVERSAS QUE O CRM NÃO ATENDE, E POR ISSO NÃO PRECISA RECEBER. */
export const CONVERSAS_IGNORADAS = {
  /** Os "estados" que os contatos publicam. Sozinhos eram 69% do arquivo. */
  status: true,
  /** Listas de difusão. */
  broadcast: true,
  /** Canais / newsletters. */
  channels: true,
  /** Ver o parágrafo acima: o CRM já os descarta na entrada. */
  groups: true,
} as const;

/** O ACERVO DO NÚMERO — o histórico que existe ANTES da vinculação. */
export const ACERVO_DO_HISTORICO = {
  /** Liga o acervo: sem isto o canal não guarda nem entrega o que já passou. */
  enabled: true,
  /** Baixa o histórico anterior à vinculação, não só o que vier depois. */
  fullSync: true,
} as const;

/** O que a CONEXÃO pede ao canal na criação/reconfiguração da sessão. */
export interface OpcoesDeAcervo {
  /** Guarda (`true`) ou desliga (`false`) o acervo; ausente = não mexe. */
  guardarHistorico?: boolean;
}

/** O `store` que a sessão TEM hoje — `null` = a engine está no default (desligado). */
function storeDaSessao(config: Record<string, unknown> | null | undefined) {
  const noweb = config?.noweb;
  if (!noweb || typeof noweb !== "object" || Array.isArray(noweb)) return null;
  const store = (noweb as Record<string, unknown>).store;
  if (!store || typeof store !== "object" || Array.isArray(store)) return null;
  return store as { enabled?: unknown; fullSync?: unknown };
}

/** A sessão já está do jeito que a conexão PEDIU? */
function acervoEstaConferido(config: Record<string, unknown> | null | undefined, guardar: boolean | undefined): boolean {
  if (guardar === undefined) return true;
  const ligado = storeDaSessao(config)?.enabled === true;
  return guardar ? ligado : !ligado;
}

/** Grava (ou desliga) o acervo na config que vai no PUT, sem tocar no resto do `noweb`. */
function aplicarAcervoNaConfig(config: Record<string, unknown>, guardar: boolean | undefined): void {
  if (acervoEstaConferido(config, guardar)) return;
  const atual = config.noweb;
  const noweb = atual && typeof atual === "object" && !Array.isArray(atual)
    ? { ...(atual as Record<string, unknown>) }
    : {};
  noweb.store = guardar ? ACERVO_DO_HISTORICO : { enabled: false, fullSync: false };
  config.noweb = noweb;
}

/** As chaves do filtro que o CRM IMPÕE. `groups` fica de fora de propósito: */
export const CHAVES_DO_FILTRO_FIXAS = Object.fromEntries(
  Object.entries(CONVERSAS_IGNORADAS).filter(([k]) => k !== "groups"),
) as Omit<typeof CONVERSAS_IGNORADAS, "groups">;

/** Teto de relógio das chamadas ao WAHA. */
export const TETO_PADRAO_MS = 15_000;

// O teto de mídia mora em `./teto-de-midia`, sem dependência de servidor: o
// navegador espera o envio de mídia por ele (`hooks/inbox/useSendMessage.ts`).
export { TETO_DE_MIDIA_MS };

/** O ERRO DIZ O STATUS. NUNCA O CORPO QUE O WAHA DEVOLVEU. */
export interface WahaClientOpts {
  /** Sobrescreve o teto padrão. Existe para o teste; produção usa o default. */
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

/**
 * Um contato do aparelho, como o `GET /api/contacts/all` devolve (doc do WAHA,
 * seção "Get all contacts").
 */
export interface ContatoDoAparelho {
  id: string;
  name: string | null;
  pushname: string | null;
  /** `true` = está salvo na agenda do aparelho. */
  isMyContact: boolean | null;
  /** `true` = o número tem WhatsApp. `false` = salvo na agenda, mas sem WhatsApp. */
  isWAContact: boolean | null;
  /** `true` = é o próprio número do operador. */
  isMe: boolean | null;
}

/** Tolerante aos extras que o WAHA acrescenta; só o que usamos é tipado. */
const contatoDoAparelhoSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  pushname: z.string().nullish(),
  pushName: z.string().nullish(),
  isMyContact: z.boolean().nullish(),
  isWAContact: z.boolean().nullish(),
  isMe: z.boolean().nullish(),
}).passthrough();


/** Mantém o prefixo/status que checkHealth e os callers já classificam. */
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

  /** `fetch` com teto, e com erro que DIZ que foi o relógio. */
  private async fetchComTeto(
    url: string | URL,
    init: RequestInit,
    tetoMs?: number,
  ): Promise<Response> {
    const teto = tetoMs ?? this.tetoMs;
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(teto) });
    } catch (e) {
      const nome = e instanceof Error ? e.name : "";
      if (nome === "TimeoutError" || nome === "AbortError") {
        throw new Error(`waha_timeout: WAHA didn't respond within ${teto}ms (${url})`);
      }
      throw e;
    }
  }

  /** server/version é diagnóstico, nunca uma licença inventada pelo cliente. */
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
    // O endpoint exato é a pós-condição de ausência; 404 de proxy/HTML não é.
    const body: unknown = await res.json().catch(() => null);
    if (res.status === 404 && knownSessionConflict(body, 404, operation, name)) return null;
    if (!res.ok) throw new WahaSessionError(operation, res.status);
    const parsed = sessionSnapshotSchema.safeParse(body);
    if (!parsed.success || parsed.data.name !== name) throw new WahaSessionError(operation, status);
    return parsed.data;
  }

  /** Leitura de identidade exata para sincronização local, incluindo ausência estruturada. */
  async getVerifiedSession(name: string): Promise<WahaSessionSnapshot | null> {
    return this.sessionAfter(name, "start", 502);
  }

  private async compatibleSession(session: WahaSessionSnapshot): Promise<boolean> {
    if (!session.config) return false;
    const engine = typeof session.engine === "string" ? session.engine : session.engine?.engine;
    const actualEngine = engine ?? (await this.getServerVersion()).engine;
    // O contrato de criação atual é NOWEB. Engine desconhecido não é licença:
    // a operação já foi tentada, mas não podemos confirmar uma sessão incompatível.
    if (actualEngine !== "NOWEB") return false;
    const ignore = session.config.ignore;
    if (ignore === undefined) return true; // sessão legada; convergência preserva webhooks
    if (!ignore || typeof ignore !== "object" || Array.isArray(ignore)) return false;
    return Object.entries(CHAVES_DO_FILTRO_FIXAS).every(([key, value]) =>
      !(key in ignore) || (ignore as Record<string, unknown>)[key] === value);
  }

  /** Porta granular para a futura reserva: created nunca significa ownership. */
  async createSession(name: string, opcoes: OpcoesDeAcervo = {}): Promise<{ created: boolean; session: WahaSessionSnapshot }> {
    // O acervo vai JUNTO com o filtro, mas SÓ quando a conexão pediu (opção
    // desligada por padrão — decisão do mantenedor na issue #999).
    const config: Record<string, unknown> = { ignore: CONVERSAS_IGNORADAS };
    if (opcoes.guardarHistorico) config.noweb = { store: ACERVO_DO_HISTORICO };
    const res = await this.fetchComTeto(`${this.baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ name, start: false, config }),
    });
    if (!res.ok && !knownSessionConflict(await res.json().catch(() => null), res.status, "create", name)) {
      throw new WahaSessionError("create", res.status);
    }
    // 404 não é conflito de create, mesmo que use envelope reconhecido.
    if (!res.ok && res.status !== 422) throw new WahaSessionError("create", res.status);
    const session = await this.sessionAfter(name, "create", res.status);
    if (!session || !(await this.compatibleSession(session))) throw new WahaSessionError("create", res.status);
    return { created: res.ok, session };
  }

  /** Compatível com os callers: cria se necessário e inicia, confirmando GET. */
  async startSession(name: string, opcoes: OpcoesDeAcervo = {}): Promise<{ qr?: string; status: string }> {
    const creation = await this.createSession(name, opcoes);
    const ignore = creation.session.config?.ignore;
    const filtersCurrent = ignore && typeof ignore === "object" && Object.entries(CHAVES_DO_FILTRO_FIXAS)
      .every(([key, value]) => (ignore as Record<string, unknown>)[key] === value);
    // Sessão que JÁ existe: `POST /api/sessions` responde 422 e a config não é
    // aplicada nesse caminho.
    const acervoFalta = !acervoEstaConferido(creation.session.config, opcoes.guardarHistorico);
    if (!creation.created && (!filtersCurrent || acervoFalta)) await this.convergirConfigDaSessao(name, opcoes);
    return this.startExistingSession(name);
  }

  /** Não cria nem remove: a futura operação de reserva mantém seu próprio recibo. */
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
    // Ausência confirmada satisfaz parar/deslogar também, sem recriar transporte.
    if (!session) return;
    if (operation === "stop" && session.status === "STOPPED") return;
    // Logout mantém config; quando ativo reinicia sem autenticação. WORKING ou
    // me preenchido não provam descarte de credenciais.
    if (operation === "logout" && ["STOPPED", "STARTING", "SCAN_QR_CODE"].includes(session.status) && session.me === null) return;
    throw new WahaSessionError(operation, res.status);
  }

  async stopSession(name: string): Promise<void> {
    return this.finishSession(name, "stop");
  }

  async logoutSession(name: string): Promise<void> {
    return this.finishSession(name, "logout");
  }

  /** Põe a config de uma sessão que já existe no estado que queremos. */
  async convergirConfigDaSessao(name: string, opcoes: OpcoesDeAcervo = {}): Promise<boolean> {
    const url = `${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`;
    try {
      const atual = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } });
      if (!atual.ok) {
        logger.warn("[waha] não li a config da sessão; não vou reescrevê-la", {
          status: atual.status,
        });
        return false;
      }
      const parsed = sessionSnapshotSchema.safeParse(await atual.json().catch(() => null));
      if (!parsed.success || parsed.data.name !== name) {
        logger.warn("[waha] a sessão respondeu sem identidade correta; não vou reescrevê-la", {});
        return false;
      }
      const sessao = parsed.data;
      if (!sessao.config) return false;

      // Checa só o ENGINE aqui, não `compatibleSession()` inteiro:
      const engine = typeof sessao.engine === "string" ? sessao.engine : sessao.engine?.engine;
      const actualEngine = engine ?? (await this.getServerVersion()).engine;
      if (actualEngine !== "NOWEB") {
        logger.warn("[waha] engine incompatível; não vou reescrever o filtro da sessão", {});
        return false;
      }

      // `groups` NÃO entra no que este método impõe: desde a funcionalidade de
      // grupos na inbox, quem decide `groups` é `definirRecebimentoDeGrupos`. …
      const ignoreAtual = (typeof sessao.config.ignore === "object" && sessao.config.ignore !== null
        ? sessao.config.ignore
        : {}) as Record<string, unknown>;
      const groupsAtual = typeof ignoreAtual.groups === "boolean" ? ignoreAtual.groups : CONVERSAS_IGNORADAS.groups;
      // Já está como queremos: não reiniciar a sessão à toa. Este caminho roda
      // em TODA reconexão, e um restart desnecessário por rodada seria pior que …
      const guardarHistorico = opcoes.guardarHistorico;
      const filtroConferido = Object.entries(CHAVES_DO_FILTRO_FIXAS).every(([k, v]) => ignoreAtual[k] === v);
      // O acervo entra na MESMA régua do filtro: sem isto, quem ligou a opção em
      // um número já pareado nunca teria o PUT (o filtro já estava certo), e …
      if (filtroConferido && acervoEstaConferido(sessao.config, guardarHistorico)) return true;
      const config: Record<string, unknown> = { ...sessao.config, ignore: { ...CHAVES_DO_FILTRO_FIXAS, groups: groupsAtual } };
      aplicarAcervoNaConfig(config, guardarHistorico);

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
      // Rede fora aqui não é assunto de quem só quer iniciar a sessão — a
      // convergência é oportunista e a sessão sobe do mesmo jeito.
      logger.warn("[waha] não consegui falar com o WAHA para convergir a config", {
        erro: err instanceof Error ? err.message : "unknown",
      });
      return false;
    }
  }

  /**
   * Grupos em que o número está. Medido no WAHA real (Task 0,
   * `.superpowers/sdd/2026-09-23-grupos-na-inbox/task-0-report.md`) …
   */
  async listarGrupos(session: string): Promise<Array<{ chatId: string; subject: string | null }>> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/${encodeURIComponent(session)}/groups`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_groups_${res.status}`);
    const bruto = (await res.json().catch(() => null)) as unknown;
    const lista = Array.isArray(bruto) ? bruto : bruto && typeof bruto === "object" ? Object.values(bruto) : [];
    const grupos: Array<{ chatId: string; subject: string | null }> = [];
    for (const item of lista) {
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
      grupos.push({ chatId, subject });
    }
    return grupos;
  }

  /**
   * Conversas do acervo, paginadas por offset. Medido no WAHA real (2026.7.2,
   * NOWEB):
   */
  async listarConversas(
    session: string,
    opts: { limit: number; offset: number },
  ): Promise<Array<{ chatId: string; ultimaEm: number | null }>> {
    const { conversas } = await this.paginaDeConversas(session, opts);
    return conversas.map(({ chatId, ultimaEm }) => ({ chatId, ultimaEm }));
  }

  /**
   * A mesma página de `listarConversas`, com o que o paginador precisa para
   * não confundir "acabou" com "a página só tinha grupo":
   */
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
    const bruto = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(bruto)) throw new Error("waha_chats_invalido");
    const conversas: Array<{ chatId: string; ultimaEm: number | null; posicao: number }> = [];
    bruto.forEach((item, i) => {
      if (!item || typeof item !== "object") return;
      const o = item as Record<string, unknown>;
      const id = o.id;
      const chatId =
        typeof id === "string" ? id
        : id && typeof id === "object" && typeof (id as Record<string, unknown>)._serialized === "string"
          ? ((id as Record<string, unknown>)._serialized as string)
          : null;
      if (!chatId || chatId.endsWith("@g.us") || chatId === "status@broadcast") return;
      const ultima = o.conversationTimestamp ?? (o.lastMessage as Record<string, unknown> | null | undefined)?.timestamp;
      conversas.push({ chatId, ultimaEm: typeof ultima === "number" ? ultima : null, posicao: opts.offset + i });
    });
    return { conversas, lidas: bruto.length };
  }

  /**
   * Mensagens de uma conversa, SEM mídia, do mais antigo para o mais novo.
   * Medido no 2026.7.2:
   */
  async listarMensagens(
    session: string,
    chatId: string,
    opts: { limit: number; offset: number; desde: number },
  ): Promise<WahaPayload[]> {
    return (await this.paginaDeMensagens(session, chatId, opts)).mensagens;
  }

  /**
   * A mesma página de `listarMensagens`, com `lidas` = quantos itens o canal
   * devolveu ANTES do schema e do filtro local.
   */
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
    const bruto = (await res.json().catch(() => null)) as unknown;
    // 200 que não é lista NÃO é conversa vazia: o paginador a daria por terminada.
    if (!Array.isArray(bruto)) throw new Error("waha_messages_invalido");
    const mensagens: WahaPayload[] = [];
    for (const item of bruto) {
      const p = wahaPayloadSchema.safeParse(item);
      if (!p.success) continue;
      if (typeof p.data.timestamp !== "number" || p.data.timestamp < opts.desde) continue;
      mensagens.push(p.data);
    }
    return { mensagens, lidas: bruto.length };
  }

  /**
   * Pede a mídia de UMA mensagem. `erro: true` quando o WhatsApp não guarda
   * mais o arquivo (`media.error` na resposta); `url:
   */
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
    let texto: string;
    try {
      texto = await res.text();
    } catch (e) {
      const nome = e instanceof Error ? e.name : "";
      if (nome === "TimeoutError" || nome === "AbortError") {
        throw new Error(`waha_timeout: WAHA didn't finish responding within ${opts.tetoMs ?? this.tetoMs}ms (media)`);
      }
      throw e;
    }
    let bruto: Record<string, unknown> | null = null;
    try {
      bruto = JSON.parse(texto) as Record<string, unknown> | null;
    } catch {
      bruto = null;
    }
    const media = bruto && typeof bruto.media === "object" ? (bruto.media as Record<string, unknown> | null) : null;
    if (!media) return { url: null, erro: false };
    if (media.error) return { url: null, erro: true };
    return { url: typeof media.url === "string" && media.url ? media.url : null, erro: false };
  }

  /**
   * Liga ou desliga o recebimento de grupos NESTA sessão. Só devolve `true` quando o GET
   * seguinte confirma a troca:
   */
  async definirRecebimentoDeGrupos(name: string, receber: boolean): Promise<boolean> {
    const url = `${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`;
    const ler = async () => {
      const r = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } });
      if (!r.ok) return null;
      const p = sessionSnapshotSchema.safeParse(await r.json().catch(() => null));
      return p.success && p.data.name === name ? p.data : null;
    };
    const atual = await ler();
    if (!atual?.config) return false;
    // IDEMPOTENTE: já está como pedido → confirma sem PUT. O PUT reinicia a
    // sessão (vai a STARTING), e este método é chamado em TODO "ligar grupo" e …
    const ignoreAtual = typeof atual.config.ignore === "object" && atual.config.ignore
      ? (atual.config.ignore as Record<string, unknown>)
      : null;
    if (ignoreAtual && ignoreAtual.groups === !receber) return true;
    const ignore = {
      ...((typeof atual.config.ignore === "object" && atual.config.ignore) || {}),
      ...CHAVES_DO_FILTRO_FIXAS,
      groups: !receber,
    };
    const put = await this.fetchComTeto(url, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ name, config: { ...atual.config, ignore } }),
    });
    if (!put.ok) return false;
    // Teto de ~10s no total, em passos de 2s: bounded, e curto o bastante para
    // não prender a rota que chama isto.
    const TETO_DE_ESPERA_MS = 10_000;
    const PASSO_MS = 2_000;
    const inicio = Date.now();
    let depois = await ler();
    while (depois?.status === "STARTING" && Date.now() - inicio < TETO_DE_ESPERA_MS) {
      await new Promise((r) => setTimeout(r, PASSO_MS));
      depois = await ler();
    }
    const g = depois?.config && typeof depois.config.ignore === "object" && depois.config.ignore
      ? (depois.config.ignore as Record<string, unknown>).groups
      : undefined;
    return g === !receber;
  }

  /** Remoção só converge depois de GET da identidade exata confirmar ausência. */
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

  /** URL da foto de perfil do contato, ou null. */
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

  /** O nome salvo na agenda do aparelho, e o apelido do perfil. */
  async getContact(
    session: string,
    contactId: string,
    tetoMs = 2_500,
  ): Promise<{ name: string | null; pushname: string | null; shortName: string | null } | null> {
    try {
      const url = new URL(`${this.baseUrl}/api/contacts`);
      url.searchParams.set("session", session);
      url.searchParams.set("contactId", contactId);
      const res = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } }, tetoMs);
      if (!res.ok) return null;
      const body = (await res.json()) as {
        name?: unknown;
        pushname?: unknown;
        shortName?: unknown;
      };
      const texto = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
      return { name: texto(body.name), pushname: texto(body.pushname), shortName: texto(body.shortName) };
    } catch {
      return null;
    }
  }

  /** O telefone por trás de um id opaco (`<lid>@lid`), quando o canal souber. */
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
      // `595981402525@c.us` → `+595981402525`. O sufixo é endereçamento do
      // canal, não parte do número, e guardá-lo faria a tela mostrar lixo.
      const pn = body.pn;
      if (!pn) return null;
      const digitos = String(pn).split("@")[0]?.replace(/\D/g, "") ?? "";
      return digitos.length >= 8 ? `+${digitos}` : null;
    } catch (err) {
      if (opts.falhaLanca) throw err;
      return null;
    }
  }

  /** `replyTo` = citar uma mensagem, como o "responder em cima" do WhatsApp. */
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
      // Só entra quando existe: mandar `reply_to: null` é pedir para citar
      // "nada", e a API não tem por que ser gentil com isso.
      body: JSON.stringify({ session, chatId, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
    return res.json();
  }

  /** O visto azul: marca como lida a conversa (`Send Seen` da API do WAHA). */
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

  /** O id completo identifica a mensagem no WAHA; o id curto do sendText não basta. */
  async editMessage(session: string, chatId: string, messageId: string, text: string): Promise<void> {
    const path = `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`;
    const res = await this.fetchComTeto(`${this.baseUrl}${path}`, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  /** A API WAHA recebe o id completo, sem chatId separado. */
  async sendReaction(session: string, messageId: string, reaction: string): Promise<void> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/reaction`, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ session, messageId, reaction }),
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  /** Sem `forMe`: para mensagem enviada, WAHA revoga para todos. */
  async deleteMessage(session: string, chatId: string, messageId: string): Promise<void> {
    const path = `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`;
    const res = await this.fetchComTeto(`${this.baseUrl}${path}`, {
      method: "DELETE",
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_${res.status}`);
  }

  /** O "digitando…" (e o "gravando…") no aparelho do cliente. */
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

  /**
   * Confere se o número existe no WhatsApp e devolve o chatId canônico.
   * Obrigatório antes de vcard em BR — o nono dígito do CRM nem sempre bate com o wa_id.
   */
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

  /** Uma página da AGENDA do aparelho pareado (`GET /api/contacts/all`) — issue #2736. */
  async listarAgendaDoAparelho(
    session: string,
    pagina: { limit: number; offset: number },
  ): Promise<ContatoDoAparelho[]> {
    const url = new URL(`${this.baseUrl}/api/contacts/all`);
    url.searchParams.set("session", session);
    url.searchParams.set("limit", String(pagina.limit));
    url.searchParams.set("offset", String(pagina.offset));
    url.searchParams.set("sortBy", "id");
    url.searchParams.set("sortOrder", "asc");
    const res = await this.fetchComTeto(url, {
      headers: { "X-Api-Key": this.apiKey, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`waha_contacts_all_${res.status}`);
    const bruto: unknown = await res.json().catch(() => null);
    if (!Array.isArray(bruto)) return [];
    const contatos: ContatoDoAparelho[] = [];
    for (const item of bruto) {
      const parsed = contatoDoAparelhoSchema.safeParse(item);
      if (!parsed.success) continue;
      const c = parsed.data;
      contatos.push({
        id: c.id,
        name: c.name?.trim() || null,
        // O doc do WAHA escreve `pushname` minúsculo; builds antigos devolvem
        // `pushName`.
        pushname: (c.pushname ?? c.pushName)?.trim() || null,
        isMyContact: c.isMyContact ?? null,
        isWAContact: c.isWAContact ?? null,
        isMe: c.isMe ?? null,
      });
    }
    return contatos;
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
    // Teto MAIOR aqui: `media-send.ts` manda `convert: true` em vídeo e áudio, e
    // o WAHA roda ffmpeg e baixa a URL do Storage antes de responder.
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

  /** Publica uma imagem no STATUS do número (#3397): `POST /api/{session}/status/image`. */
  async sendStatusImage(
    session: string,
    imagem: { mimetype: string; data: string; caption?: string; contacts?: string[] },
  ): Promise<unknown> {
    const res = await this.fetchComTeto(
      `${this.baseUrl}/api/${encodeURIComponent(session)}/status/image`,
      {
        method: "POST",
        headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          file: { mimetype: imagem.mimetype, filename: "status", data: imagem.data },
          ...(imagem.caption ? { caption: imagem.caption } : {}),
          // Lista vazia NÃO vai no corpo: no provedor ela e a ausência são a
          // mesma coisa, e mandar `contacts:
          ...(imagem.contacts?.length ? { contacts: imagem.contacts } : {}),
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

/** Traduz erros crus do WAHA numa mensagem que aponta ONDE mexer. */
export function wahaFriendlyError(erro: unknown): string {
  const falha = classificarFalhaDeAlcance(erro);
  if (falha !== "indeterminada") {
    return explicarFalhaDeAlcance(falha, "o WhatsApp (WAHA)");
  }
  const msg = erro instanceof Error ? erro.message : String(erro ?? "unknown");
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
