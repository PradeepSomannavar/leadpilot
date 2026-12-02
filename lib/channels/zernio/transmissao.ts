import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ErroDaTransmissao,
  digitosDoTelefone,
  type DestinatarioDaTransmissao,
  type EscopoDaTransmissao,
  type EstadoDaTransmissao,
  type OpsDeTransmissao,
} from "../transmissao-tipos";
import { resolveZernioCreds, type ZernioCredentials } from "./credentials";

const PHONES_BY_CALL = 5_000;

const STATES: ReadonlySet<string> = new Set(["draft", "scheduled", "sending", "completed", "failed", "cancelled"]);
const STATUS_OF_RECIPIENT: ReadonlySet<string> = new Set(["pending", "sent", "delivered", "read", "failed"]);

type Raw = Record<string, unknown>;

function text(v: unknown): string | null {
  if (typeof v === "string" && v.trim() !== "") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function stateOf(v: unknown): EstadoDaTransmissao {
  const s = text(v);
  if (s && STATES.has(s)) return s as EstadoDaTransmissao;
  throw new ErroDaTransmissao(502, "estado_desconhecido", `unknown broadcast state: ${s ?? "vazio"}`);
}

export function destinatarioDoParceiro(r: Raw): DestinatarioDaTransmissao | null {
  const phone = digitosDoTelefone(text(r.platformIdentifier));
  const status = text(r.status);
  if (!phone || !status || !STATUS_OF_RECIPIENT.has(status)) return null;
  return {
    telefone: phone,
    status: status as DestinatarioDaTransmissao["status"],
    idDaMensagem: text(r.messageId),
    codigoDoErro: text(r.errorCode),
    erro: text(r.errorExplanation) ?? text(r.error),
    enviadoEm: text(r.sentAt),
    entregueEm: text(r.deliveredAt),
    lidoEm: text(r.readAt),
  };
}

export async function transmissaoDoParceiro(
  admin: SupabaseClient,
  scope: EscopoDaTransmissao,
): Promise<OpsDeTransmissao | null> {
  const { data } = await admin
    .from("channel_sessions")
    .select("zernio_account_id")
    .eq("organization_id", scope.organizationId)
    .eq("id", scope.channelSessionId)
    .maybeSingle();
  const accountId = (data as { zernio_account_id?: string | null } | null)?.zernio_account_id ?? null;
  if (!accountId) return null;

  let credentials: ZernioCredentials | null = null;
  let profileOfAccount: string | null = null;
  async function creds(): Promise<ZernioCredentials> {
    credentials ??= await resolveZernioCreds(admin, { organizationId: scope.organizationId, accountId: accountId! });
    if (!credentials) throw new ErroDaTransmissao(401, "sem_credencial", "the connection has no provider credential");
    return credentials;
  }

  async function call<T extends Raw>(
    methodLocal: "GET" | "POST" | "DELETE",
    path: string,
    bodyLocal?: unknown,
    query?: Record<string, string>,
  ): Promise<T> {
    const c = await creds();
    const url = new URL(`${c.baseUrl}${path}`);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    const res = await fetch(url, {
      method: methodLocal,
      headers: {
        Authorization: `Bearer ${c.apiKey}`,
        ...(bodyLocal !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(bodyLocal !== undefined ? { body: JSON.stringify(bodyLocal) } : {}),
    });
    const json = (await res.json().catch(() => null)) as (Raw & { error?: unknown; code?: unknown }) | null;
    if (!res.ok || json?.success === false) {
      const codeLocal = text(json?.code) ?? `http_${res.status}`;
      const detail = text(json?.error) ?? res.statusText;
      throw new ErroDaTransmissao(res.status, codeLocal, `${res.status} ${detail}`.trim());
    }
    return (json ?? {}) as T;
  }

  async function profile(): Promise<string> {
    if (profileOfAccount) return profileOfAccount;
    const j = await call<{ accounts?: Raw[] }>("GET", "/v1/accounts");
    const account = (j.accounts ?? []).find((a) => a._id === accountId || a.id === accountId);
    const p = account?.profileId;
    const id = typeof p === "string" ? p : text((p as Raw | null | undefined)?._id) ?? text((p as Raw | null | undefined)?.id);
    if (!id) throw new ErroDaTransmissao(404, "sem_perfil", "the provider account has no profile for the broadcast");
    profileOfAccount = id;
    return id;
  }

  return {
    async criar({ nome: nameLocal, modelo: templateLocal }) {
      const template: Raw = { name: templateLocal.name, language: templateLocal.language };
      if (templateLocal.components.length > 0) template.components = templateLocal.components;
      if (templateLocal.valoresDoCorpo.length > 0) {
        template.variableMapping = Object.fromEntries(
          templateLocal.valoresDoCorpo.map((value, i) => [String(i + 1), { field: "custom", customValue: value }]),
        );
      }
      const j = await call<{ broadcast?: Raw }>("POST", "/v1/broadcasts", {
        profileId: await profile(),
        accountId,
        platform: "whatsapp",
        name: nameLocal.slice(0, 200),
        template,
      });
      const id = text(j.broadcast?.id);
      if (!id) throw new ErroDaTransmissao(502, "sem_id", "the provider didn't return the broadcast id");
      return { id };
    },

    async adicionar(id, phonesLocal) {
      let addedItems = 0;
      let skippedItems = 0;
      for (let i = 0; i < phonesLocal.length; i += PHONES_BY_CALL) {
        const batch = phonesLocal.slice(i, i + PHONES_BY_CALL).map((t) => `+${digitosDoTelefone(t)}`);
        const j = await call<{ added?: unknown; skipped?: unknown }>(
          "POST",
          `/v1/broadcasts/${encodeURIComponent(id)}/recipients`,
          { phones: batch },
        );
        addedItems += Number(j.added ?? 0) || 0;
        skippedItems += Number(j.skipped ?? 0) || 0;
      }
      return { adicionados: addedItems, pulados: skippedItems };
    },

    async enviar(id) {
      const j = await call<{ status?: unknown }>("POST", `/v1/broadcasts/${encodeURIComponent(id)}/send`);
      return { estado: stateOf(j.status) };
    },

    async ler(id) {
      const j = await call<{ broadcast?: Raw; status?: unknown }>("GET", `/v1/broadcasts/${encodeURIComponent(id)}`);
      return { estado: stateOf(j.broadcast?.status ?? j.status) };
    },

    async destinatarios(id, { pular: skipLocal, quantos: howMany }) {
      const j = await call<{ recipients?: Raw[]; pagination?: Raw }>(
        "GET",
        `/v1/broadcasts/${encodeURIComponent(id)}/recipients`,
        undefined,
        { limit: String(howMany), skip: String(skipLocal) },
      );
      const rawItems = j.recipients;
      if (!Array.isArray(rawItems) || typeof j.pagination?.hasMore !== "boolean") {
        throw new ErroDaTransmissao(502, "relatorio_inesperado", "the recipients report came in an unexpected format");
      }
      return {
        itens: rawItems.map(destinatarioDoParceiro).filter((d): d is DestinatarioDaTransmissao => d !== null),
        temMais: j.pagination?.hasMore === true && rawItems.length > 0,
        lidos: rawItems.length,
        total: typeof j.pagination.total === "number" ? j.pagination.total : null,
      };
    },

    async cancelar(id) {
      try {
        await call("POST", `/v1/broadcasts/${encodeURIComponent(id)}/cancel`);
      } catch (err) {
        if (err instanceof ErroDaTransmissao && err.status === 400) return;
        throw err;
      }
    },

    async descartar(id) {
      try {
        await call("DELETE", `/v1/broadcasts/${encodeURIComponent(id)}`);
        return true;
      } catch (err) {
        if (err instanceof ErroDaTransmissao) {
          if (err.status === 404) return true;
          if (err.status === 400 || err.status === 409) return false;
        }
        throw err;
      }
    },
  };
}
