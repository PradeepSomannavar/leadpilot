import type {
  ChannelTemplate,
  ChannelTemplateDraft,
  ChannelTemplateOps,
  ChannelTenantScope,
} from "./types";

interface RawTemplate {
  id?: string;
  name?: string;
  language?: string;
  status?: string;
  category?: string | null;
  components?: unknown[];
  rejected_reason?: string | null;
  parameter_format?: string | null;
  error?: { message?: string; code?: number | string; type?: string };
}

export interface CredencialDosModelos {
  wabaId: string;
  token: string;
}

type Scope = ChannelTenantScope & { sessionRef: string };

export class ErroDeModelosDaGraph extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly codigo: string | null,
  ) {
    super(message);
    this.name = "ErroDeModelosDaGraph";
  }
}

export interface FonteDosModelos {
  base: () => string;
  credencial: (scope: Scope) => Promise<CredencialDosModelos>;
  rotulo: string;
}

const FIELDS_OF_LIST =
  "name,language,status,category,parameter_format,rejected_reason,quality_score,components";

function toNeutral(t: RawTemplate | null): ChannelTemplate {
  const componentsLocal = t?.components;
  return {
    name: t?.name ?? "",
    language: t?.language ?? "",
    status: t?.status ?? "UNKNOWN",
    category: t?.category ?? null,
    components: Array.isArray(componentsLocal) ? componentsLocal : [],
    rejectedReason: t?.rejected_reason ?? null,
    parameterFormat: t?.parameter_format ?? null,
  };
}

async function readJson(res: Response): Promise<RawTemplate | null> {
  return (await res.json().catch(() => null)) as RawTemplate | null;
}

function errorOfGraph(
  label: string,
  res: Response,
  json: RawTemplate | null,
  action: string,
): ErroDeModelosDaGraph {
  const codeLocal2 = json?.error?.code === undefined || json?.error?.code === null ? null : String(json.error.code);
  return new ErroDeModelosDaGraph(
    `${label}_${action}: ${res.status} ${json?.error?.message ?? ""}`.trim(),
    res.status,
    codeLocal2,
  );
}

export function operacoesDeModelos(source: FonteDosModelos): ChannelTemplateOps {
  const { base, credencial: credential, rotulo: labelLocal } = source;

  function sameSource(url: string, baseOfSource: string): boolean {
    try {
      return new URL(url).origin === new URL(baseOfSource).origin;
    } catch {
      return false;
    }
  }

  async function scanTemplates(
    c: CredencialDosModelos,
    fields: string,
    inEach: (t: RawTemplate) => boolean,
    nameLocal?: string,
  ): Promise<void> {
    const baseOfSourceLocal = base();
    const filter = nameLocal ? `&name=${encodeURIComponent(nameLocal)}` : "";
    let url: string | null = `${baseOfSourceLocal}/${encodeURIComponent(c.wabaId)}/message_templates?limit=100&fields=${fields}${filter}`;

    for (let page = 0; page < 50 && url; page += 1) {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${c.token}` } });
      const json = (await res.json().catch(() => null)) as
        | (RawTemplate & { data?: RawTemplate[]; paging?: { next?: string } })
        | null;
      if (!res.ok || json?.error) throw errorOfGraph(labelLocal, res, json, "failed");
      for (const t of json?.data ?? []) {
        if (!inEach(t)) return;
      }
      const nextLocal = json?.paging?.next;
      url = nextLocal && nextLocal !== url && sameSource(nextLocal, baseOfSourceLocal) ? nextLocal : null;
    }
  }

  async function idOfVariant(
    c: CredencialDosModelos,
    name: string,
    language: string,
  ): Promise<string> {
    const matches: string[] = [];
    await scanTemplates(
      c,
      "id,name,language",
      (t) => {
        if (t.id && t.name === name && t.language === language) {
          matches.push(t.id);
          return false;
        }
        return true;
      },
      name,
    );
    const id = matches[0];
    if (!id) {
      throw new ErroDeModelosDaGraph(
        `${labelLocal}_variante_ausente: ${name} (${language}) isn't on this account.`,
        null,
        null,
      );
    }
    return id;
  }

  async function post(
    c: CredencialDosModelos,
    path: string,
    body: Record<string, unknown>,
  ): Promise<ChannelTemplate> {
    const baseOfSourceLocal2 = base();
    const url = `${baseOfSourceLocal2}${path}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await readJson(res);
    if (!res.ok || json?.error) throw errorOfGraph(labelLocal, res, json, "failed");
    return toNeutral(json);
  }

  return {
    async list({ organizationId, sessionRef }): Promise<ChannelTemplate[]> {
      const c = await credential({ organizationId, sessionRef });
      const all: ChannelTemplate[] = [];
      await scanTemplates(c, FIELDS_OF_LIST, (t) => {
        all.push(toNeutral(t));
        return true;
      });
      return all;
    },

    async create({ organizationId, sessionRef, draft }): Promise<ChannelTemplate> {
      const c = await credential({ organizationId, sessionRef });
      return post(c, `/${encodeURIComponent(c.wabaId)}/message_templates`, {
        name: draft.name,
        language: draft.language,
        category: draft.category,
        components: draft.components,
        ...(draft.parameterFormat ? { parameter_format: draft.parameterFormat } : {}),
      });
    },

    async update({ organizationId, sessionRef, name, language, patch }): Promise<ChannelTemplate> {
      const c = await credential({ organizationId, sessionRef });
      const id = await idOfVariant(c, name, language);
      const edited = await post(c, `/${encodeURIComponent(id)}`, {
        ...(patch.category ? { category: patch.category } : {}),
        ...(patch.components ? { components: patch.components } : {}),
      });
      return { ...edited, language };
    },

    async remove({ organizationId, sessionRef, name, language }): Promise<void> {
      const c = await credential({ organizationId, sessionRef });
      const id = await idOfVariant(c, name, language);
      const baseOfSourceLocal3 = base();
      const url = `${baseOfSourceLocal3}/${encodeURIComponent(c.wabaId)}/message_templates?name=${encodeURIComponent(name)}&hsm_id=${encodeURIComponent(id)}`;
      const res = await fetch(url, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${c.token}` },
      });
      if (!res.ok) throw errorOfGraph(labelLocal, res, await readJson(res), "failed");
    },
  };
}

export function erroDePermissaoDeGestao(err: unknown): boolean {
  if (err instanceof ErroDeModelosDaGraph) {
    if (err.status === 403) return true;
    if (err.codigo === "200" || err.codigo === "10") return true;
  }
  const text = err instanceof Error ? err.message : "";
  return /whatsapp_business_management|permissions error/i.test(text);
}

export type { ChannelTemplate, ChannelTemplateDraft };
