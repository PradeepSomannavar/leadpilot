/**
 * Gestão das definições aprovadas pelo canal intermediado — criar, editar,
 * apagar, listar.
 */
import type {
  ChannelTemplate,
  ChannelTemplateDraft,
  ChannelTemplateOps,
  ChannelTenantScope,
} from "../types";

import { resolveZernioCreds } from "./credentials";
import { createAdminClient } from "@/lib/supabase/admin";

/** A forma que a API devolve, traduzida para o vocabulário neutro. */
interface RawTemplate {
  name?: string;
  language?: string;
  status?: string;
  category?: string | null;
  components?: unknown[];
  rejected_reason?: string | null;
  rejectedReason?: string | null;
  parameter_format?: string | null;
  parameterFormat?: string | null;
}

function toNeutral(t: RawTemplate): ChannelTemplate {
  return {
    name: t.name ?? "",
    language: t.language ?? "",
    // Vocabulário ABERTO: a plataforma cria estado novo sem avisar, e um
    // `as const` aqui viraria erro de runtime no dia em que ela inventar um.
    status: t.status ?? "UNKNOWN",
    category: t.category ?? null,
    components: Array.isArray(t.components) ? t.components : [],
    rejectedReason: t.rejected_reason ?? t.rejectedReason ?? null,
    parameterFormat: t.parameter_format ?? t.parameterFormat ?? null,
  };
}

/**
 * A assimetria medida na API: ela DEVOLVE `type` em maiúscula (`"BODY"`) e só
 * ACEITA em minúscula na escrita —
 */
function paraEscrita(components: unknown[]): unknown[] {
  return components.map((c) => {
    if (!c || typeof c !== "object") return c;
    const obj = c as Record<string, unknown>;
    const normalizado = typeof obj.type === "string" ? { ...obj, type: obj.type.toLowerCase() } : obj;
    // O botão tem o MESMO discriminador, um nível abaixo: `QUICK_REPLY` volta
    // `400 Invalid discriminator value.
    return Array.isArray(normalizado.buttons)
      ? { ...normalizado, buttons: normalizado.buttons.map(botaoParaEscrita) }
      : normalizado;
  });
}

function botaoParaEscrita(b: unknown): unknown {
  if (!b || typeof b !== "object") return b;
  const obj = b as Record<string, unknown>;
  return typeof obj.type === "string" ? { ...obj, type: obj.type.toLowerCase() } : obj;
}

/** Organização + conta: as DUAS pontas que identificam uma sessão (issue #236). */
type EscopoDaConta = ChannelTenantScope & { sessionRef: string };

/**
 * A conta é buscada DENTRO da organização: `zernio_account_id` é identificador
 * do provider e não é único por si só — ver o cabeçalho de `./credentials` …
 */
async function creds(escopo: EscopoDaConta) {
  const c = await resolveZernioCreds(createAdminClient(), {
    organizationId: escopo.organizationId,
    accountId: escopo.sessionRef,
  });
  if (!c) throw new Error("zernio_not_configured: no credential for this account.");
  return c;
}

/** Chamada autenticada, com o erro da plataforma preservado. */
async function call<T>(
  escopo: EscopoDaConta,
  path: string,
  init: { method: string; body?: unknown; query?: Record<string, string> },
): Promise<T> {
  const c = await creds(escopo);
  const qs = new URLSearchParams({ accountId: c.accountId, ...(init.query ?? {}) });
  const res = await fetch(`${c.baseUrl}${path}?${qs}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${c.apiKey}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.body ? { body: JSON.stringify({ accountId: c.accountId, ...init.body }) } : {}),
  });

  const json = (await res.json().catch(() => null)) as
    | (Record<string, unknown> & { error?: string; code?: string; success?: boolean })
    | null;

  if (!res.ok || json?.success === false) {
    const detalhe = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
    throw new Error(`zernio_template_failed: ${res.status} ${detalhe}`.trim());
  }
  return json as T;
}

export const zernioTemplateOps: ChannelTemplateOps = {
  async list({ organizationId, sessionRef }): Promise<ChannelTemplate[]> {
    const j = await call<{ templates?: RawTemplate[] }>(
      { organizationId, sessionRef },
      "/v1/whatsapp/templates",
      { method: "GET" },
    );
    return (j.templates ?? []).map(toNeutral);
  },

  async create({ organizationId, sessionRef, draft }): Promise<ChannelTemplate> {
    // O nome é validado pela plataforma (`^[a-z][a-z0-9_]*$`) e a recusa vem
    // com código. Não duplicamos a regra aqui:
    const j = await call<{ template?: RawTemplate; data?: RawTemplate }>(
      { organizationId, sessionRef },
      "/v1/whatsapp/templates",
      {
        method: "POST",
        body: {
          name: draft.name,
          category: draft.category,
          language: draft.language,
          components: paraEscrita(draft.components),
          ...(draft.parameterFormat ? { parameterFormat: draft.parameterFormat } : {}),
        },
      },
    );
    return toNeutral(j.template ?? j.data ?? (j as RawTemplate));
  },

  /**
   * Medido na plataforma: um template recém-criado está `PENDING` e **não pode
   * ser editado** —
   */
  async update({ organizationId, sessionRef, name, language, patch }): Promise<ChannelTemplate> {
    const j = await call<{ template?: RawTemplate; data?: RawTemplate }>(
      { organizationId, sessionRef },
      `/v1/whatsapp/templates/${encodeURIComponent(name)}`,
      {
        method: "PATCH",
        body: {
          // Sempre, não só quando há variantes: o provedor exige com variantes e
          // aceita sem — mandar sempre é o único caminho que nunca edita a …
          language,
          ...(patch.components ? { components: paraEscrita(patch.components) } : {}),
          ...(patch.category ? { category: patch.category } : {}),
        },
      },
    );
    return toNeutral(j.template ?? j.data ?? (j as RawTemplate));
  },

  async remove({ organizationId, sessionRef, name, language }): Promise<void> {
    await call<unknown>(
      { organizationId, sessionRef },
      `/v1/whatsapp/templates/${encodeURIComponent(name)}`,
      // `language` SEMPRE vai: desde 28/08, DELETE por nome sem idioma apaga
      // TODAS as variantes — e a assinatura agora obriga o chamador a escolher.
      { method: "DELETE", query: { language } },
    );
  },
};

export type { ChannelTemplate, ChannelTemplateDraft };
