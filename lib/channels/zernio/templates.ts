import type {
  ChannelTemplate,
  ChannelTemplateDraft,
  ChannelTemplateOps,
  ChannelTenantScope,
} from "../types";

import { resolveZernioCreds } from "./credentials";
import { createAdminClient } from "@/lib/supabase/admin";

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
    status: t.status ?? "UNKNOWN",
    category: t.category ?? null,
    components: Array.isArray(t.components) ? t.components : [],
    rejectedReason: t.rejected_reason ?? t.rejectedReason ?? null,
    parameterFormat: t.parameter_format ?? t.parameterFormat ?? null,
  };
}

function toWriting(components: unknown[]): unknown[] {
  return components.map((c) => {
    if (!c || typeof c !== "object") return c;
    const obj = c as Record<string, unknown>;
    const normalized = typeof obj.type === "string" ? { ...obj, type: obj.type.toLowerCase() } : obj;
    return Array.isArray(normalized.buttons)
      ? { ...normalized, buttons: normalized.buttons.map(buttonToWriting) }
      : normalized;
  });
}

function buttonToWriting(b: unknown): unknown {
  if (!b || typeof b !== "object") return b;
  const obj = b as Record<string, unknown>;
  return typeof obj.type === "string" ? { ...obj, type: obj.type.toLowerCase() } : obj;
}

type ScopeOfAccount = ChannelTenantScope & { sessionRef: string };

async function creds(scope: ScopeOfAccount) {
  const c = await resolveZernioCreds(createAdminClient(), {
    organizationId: scope.organizationId,
    accountId: scope.sessionRef,
  });
  if (!c) throw new Error("zernio_not_configured: no credential for this account.");
  return c;
}

async function call<T>(
  scopeLocal: ScopeOfAccount,
  path: string,
  init: { method: string; body?: unknown; query?: Record<string, string> },
): Promise<T> {
  const c = await creds(scopeLocal);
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
    const detail = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
    throw new Error(`zernio_template_failed: ${res.status} ${detail}`.trim());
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
    const j = await call<{ template?: RawTemplate; data?: RawTemplate }>(
      { organizationId, sessionRef },
      "/v1/whatsapp/templates",
      {
        method: "POST",
        body: {
          name: draft.name,
          category: draft.category,
          language: draft.language,
          components: toWriting(draft.components),
          ...(draft.parameterFormat ? { parameterFormat: draft.parameterFormat } : {}),
        },
      },
    );
    return toNeutral(j.template ?? j.data ?? (j as RawTemplate));
  },

  async update({ organizationId, sessionRef, name, language, patch }): Promise<ChannelTemplate> {
    const j = await call<{ template?: RawTemplate; data?: RawTemplate }>(
      { organizationId, sessionRef },
      `/v1/whatsapp/templates/${encodeURIComponent(name)}`,
      {
        method: "PATCH",
        body: {
          language,
          ...(patch.components ? { components: toWriting(patch.components) } : {}),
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
      { method: "DELETE", query: { language } },
    );
  },
};

export type { ChannelTemplate, ChannelTemplateDraft };
