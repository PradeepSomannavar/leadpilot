import { createAdminClient } from "@/lib/supabase/admin";

import { hashContract } from "./contract-hash";
import { graphBaseUrl } from "./graph-base";
import { normalizeRejectedReason as rejectedReason } from "./webhook";

export const META_TEMPLATE_STATUS = [
  "APPROVED",
  "PENDING",
  "REJECTED",
  "PAUSED",
  "DISABLED",
  "IN_APPEAL",
  "PENDING_DELETION",
] as const;

export type MetaTemplateStatus = (typeof META_TEMPLATE_STATUS)[number];

export const TEMPLATE_STATUS_DISABLED: MetaTemplateStatus = "DISABLED";

export interface MetaTemplateRow {
  organization_id: string;
  waba_id: string;
  name: string;
  language: string;
  status: string;
  category: string | null;
  rejected_reason: string | null;
  quality_score: string | null;
  components: unknown;
  contract_hash: string;
  parameter_format: string;
}

export interface LocalTemplate {
  name: string;
  language: string;
  status: string;
  contract_hash: string;
}

export interface TemplateKey {
  name: string;
  language: string;
}

export interface SyncCounts {
  inserted: number;
  updated: number;
  unchanged: number;
  disabled: number;
}

export interface SyncPlan {
  disable: TemplateKey[];
  counts: SyncCounts;
}

interface GraphTemplate {
  name?: unknown;
  language?: unknown;
  status?: unknown;
  category?: unknown;
  rejected_reason?: unknown;
  quality_score?: unknown;
  parameter_format?: unknown;
  components?: unknown;
}

const key = (t: TemplateKey): string => `${t.name} ${t.language}`;

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function qualityScore(v: unknown): string | null {
  if (typeof v === "string") return str(v);
  if (v && typeof v === "object" && "score" in v) return str((v as { score: unknown }).score);
  return null;
}


export function templatesToRows(
  payload: unknown,
  organizationId: string,
  wabaId: string,
): MetaTemplateRow[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new Error(
      `templatesToRows: Graph API response without \`data\` — ${JSON.stringify(payload)?.slice(0, 200)}`,
    );
  }

  return data.map((raw: GraphTemplate) => {
    const name = str(raw.name);
    const language = str(raw.language);
    if (!name || !language) {
      throw new Error(
        `templatesToRows: template without name/language — the mirror's key is the (name, language) pair`,
      );
    }
    const parameterFormat = raw.parameter_format === "NAMED" ? "NAMED" : "POSITIONAL";
    const components = raw.components ?? [];

    return {
      organization_id: organizationId,
      waba_id: wabaId,
      name,
      language,
      status: str(raw.status) ?? "",
      category: str(raw.category),
      rejected_reason: rejectedReason(raw.rejected_reason),
      quality_score: qualityScore(raw.quality_score),
      components,
      contract_hash: hashContract(components, parameterFormat),
      parameter_format: parameterFormat,
    };
  });
}

export function planSync(rows: MetaTemplateRow[], existing: LocalTemplate[]): SyncPlan {
  const remote = new Map(rows.map((r) => [key(r), r]));
  const local = new Map(existing.map((e) => [key(e), e]));

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  for (const r of rows) {
    const before = local.get(key(r));
    if (!before) inserted += 1;
    else if (before.contract_hash !== r.contract_hash || before.status !== r.status) updated += 1;
    else unchanged += 1;
  }

  const disable =
    rows.length === 0
      ? []
      : existing
          .filter((e) => !remote.has(key(e)) && e.status !== TEMPLATE_STATUS_DISABLED)
          .map((e) => ({ name: e.name, language: e.language }));

  return { disable, counts: { inserted, updated, unchanged, disabled: disable.length } };
}

export interface SyncInput {
  organizationId: string;
  wabaId: string;
  token: string;
  graphVersion: string;
}

const FIELDS =
  "name,language,status,category,parameter_format,rejected_reason,quality_score,components";

async function fetchAllTemplates(input: SyncInput): Promise<unknown[]> {
  const base = `${graphBaseUrl(input.graphVersion)}/${input.wabaId}/message_templates?limit=100&fields=${FIELDS}`;
  const out: unknown[] = [];
  let after: string | null = null;

  for (let page = 0; page < 50; page += 1) {
    const url: string = after ? `${base}&after=${encodeURIComponent(after)}` : base;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${input.token}` } });
    const body: unknown = await res.json();
    if (!res.ok) {
      throw new Error(
        `syncTemplates: Graph API respondeu ${res.status} — ${JSON.stringify(body)?.slice(0, 300)}`,
      );
    }
    const paging = (body as { paging?: { next?: string; cursors?: { after?: string } } }).paging;
    out.push(...templatesToRows(body, input.organizationId, input.wabaId));
    if (!paging?.next || !paging.cursors?.after) return out;
    after = paging.cursors.after;
  }
  return out;
}

export async function syncTemplates(input: SyncInput): Promise<SyncCounts> {
  const rows = (await fetchAllTemplates(input)) as MetaTemplateRow[];
  const db = createAdminClient();

  const { data: existing, error: readError } = await db
    .from("meta_templates")
    .select("name, language, status, contract_hash")
    .eq("organization_id", input.organizationId)
    .eq("waba_id", input.wabaId);
  if (readError) throw new Error(`syncTemplates: reading the mirror failed — ${readError.message}`);

  const plan = planSync(rows, (existing ?? []) as LocalTemplate[]);
  const now = new Date().toISOString();

  if (rows.length > 0) {
    const { error } = await db
      .from("meta_templates")
      .upsert(
        rows.map((r) => ({ ...r, synced_at: now, updated_at: now })),
        { onConflict: "organization_id,waba_id,name,language" },
      );
    if (error) throw new Error(`syncTemplates: upsert falhou — ${error.message}`);
  }

  for (const target of plan.disable) {
    const { error } = await db
      .from("meta_templates")
      .update({ status: TEMPLATE_STATUS_DISABLED, synced_at: now, updated_at: now })
      .eq("organization_id", input.organizationId)
      .eq("waba_id", input.wabaId)
      .eq("name", target.name)
      .eq("language", target.language);
    if (error) throw new Error(`syncTemplates: DISABLED marking failed — ${error.message}`);
  }

  return plan.counts;
}
