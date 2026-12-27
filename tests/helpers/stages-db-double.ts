import { expect, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import type { AuthorKind } from "@/lib/operations/authorship";

export const ORG_ID = "22222222-2222-4222-8222-222222222222";
export const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const PIPE = "44444444-4444-4444-8444-444444444444";

export interface StageRow {
  id: string;
  name: string;
  slug: string;
  position: number;
  is_won: boolean;
  is_lost: boolean;
  is_archived: boolean;
  agent_stage_hint: string | null;
  pipeline_id: string;
  organization_id: string;
  expected_duration_hours: number | null;
  win_probability?: number | null;
  avisar_na_central?: boolean;
}

export function flowGraph({ gatilho: trigger = true, pedeIA: askIA = false }: { gatilho?: boolean; pedeIA?: boolean } = {}) {
  const post = { x: 0, y: 0 };
  const nodes: Array<Record<string, unknown>> = [];
  if (trigger) nodes.push({ id: "inicio", type: "trigger", label: "Start", position: post, config: {} });
  nodes.push(
    askIA
      ? { id: "toque", type: "action", label: "Toque", position: post, config: { mode: "ai_message", prompt_hint: "Retome a proposta" } }
      : { id: "toque", type: "action", label: "Toque", position: post, config: { mode: "text", body: "Hi!" } },
  );
  nodes.push({ id: "fim", type: "end", label: "End", position: post, config: { outcome: "converted" } });
  return { nodes, edges: [] };
}

export function stage(over: Partial<StageRow> & { id: string; name: string }): StageRow {
  return {
    slug: over.id,
    position: 1,
    is_won: false,
    is_lost: false,
    is_archived: false,
    agent_stage_hint: null,
    pipeline_id: PIPE,
    organization_id: ORG_ID,
    expected_duration_hours: null,
    ...over,
  };
}

export interface LeadRow {
  id: string;
  stage_id: string;
  pipeline_id: string;
  organization_id: string;
  contact_id: string | null;
  stage_changed_at?: string | null;
  created_at?: string;
  status?: "open" | "won" | "lost" | "archived";
  closed_at?: string | null;
  position_in_stage?: number;
  last_activity_at?: string | null;
  updated_at?: string | null;
  title?: string;
  value_cents?: number;
  currency?: string;
  custom_fields?: Record<string, unknown> | null;
  owner_kind?: "user" | "ai" | null;
  owner_user_id?: string | null;
  owner_agent_id?: string | null;
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  tags?: string[];
}

export function deal(id: string, stageId: string, over: Partial<LeadRow> = {}): LeadRow {
  return {
    id,
    stage_id: stageId,
    pipeline_id: PIPE,
    organization_id: ORG_ID,
    contact_id: null,
    ...over,
  };
}

export interface PipelineRow {
  id: string;
  name: string;
  settings?: Record<string, unknown> | null;
  slug: string;
  description: string | null;
  position: number;
  is_default: boolean;
  is_client_pipeline?: boolean;
  is_archived: boolean;
  organization_id: string;
}

export function pipelineRow(over: Partial<PipelineRow> & { id: string; name: string }): PipelineRow {
  return {
    slug: over.id,
    description: null,
    position: 1000,
    is_default: false,
    is_archived: false,
    organization_id: ORG_ID,
    ...over,
  };
}

export interface Write {
  tipo: "update" | "insert" | "delete";
  table: string;
  patch: Record<string, unknown> | Record<string, unknown>[];
  filtros: Array<[string, unknown]>;
  cabecalhos?: Record<string, string>;
}

export interface DbOpts {
  pipelineOrg?: string;
  stages?: StageRow[];
  leads?: LeadRow[];
  pipelines?: PipelineRow[];
  webhookSources?: Array<Record<string, unknown>>;
  automationRules?: Array<Record<string, unknown>>;
  contacts?: Array<Record<string, unknown>>;
  conversations?: Array<Record<string, unknown>>;
  writeError?: (n: number, table: string) => { code: string; message: string } | null;
  readError?: (table: string, filters: Array<[string, unknown]>) => { code: string; message: string } | null;
  pointers?: Array<Record<string, unknown>>;
  flowVersions?: Array<Record<string, unknown>>;
  agentVersions?: Array<Record<string, unknown>>;
  maxRows?: number;
  user?: { id: string } | null;
  manifestacoes?: Row[];
  organizationSettings?: Record<string, unknown> | null;
  conversas?: Row[];
  tasks?: Row[];
  attachments?: Row[];
}

type Row = Record<string, unknown>;

interface StageRecord {
  client: {
    from: (table: string) => unknown;
    rpc: (name: string, args: unknown) => Promise<unknown>;
    auth: { getUser: () => Promise<{ data: { user: { id: string } | null }; error: null }> };
  };
  escritas: Write[];
  eventos: string[];
  rpcs: Array<{ nome: string; args: unknown }>;
  leituras: string[];
  tabelas: {
    crm_pipelines: Row[];
    crm_tasks: Row[];
    crm_lead_attachments: Row[];
    crm_stages: Row[];
    crm_leads: Row[];
    crm_lead_activities: Row[];
    webhook_sources: Row[];
    automation_rules: Row[];
    contacts: Row[];
    conversations: Row[];
    followup_flow_pointers: Row[];
    followup_flow_versions: Row[];
    ai_agent_versions: Row[];
    organizations: Row[];
    ouvidoria_manifestacoes: Row[];
  };
}

export type { StageRecord as Record };

interface Clause {
  coluna: string;
  op: "is" | "eq" | "neq";
  valor: unknown;
}

function clausulasOfOu(expression: string): Clause[] {
  return expression.split(",").map((bruta) => {
    const [column, op, ...rest] = bruta.trim().split(".");
    if (!column || !op || rest.length !== 1 || (op !== "is" && op !== "eq" && op !== "neq")) {
      throw new Error(`dublê: cláusula de .or() não suportada: "${bruta}"`);
    }
    const raw = rest[0]!;
    if (op === "is" && raw !== "null") {
      throw new Error(`dublê: .is("${column}", ...) só é suportado com null (veio "${raw}")`);
    }
    return { coluna: column, op, valor: op === "is" ? null : raw };
  });
}

function home(row: Row, clause: Clause): boolean {
  const value = row[clause.coluna];
  if (clause.op === "is") return value === null || value === undefined;
  if (clause.op === "eq") return value === clause.valor;
  return value !== null && value !== undefined && value !== clause.valor;
}

export function makeDb(opts: DbOpts = {}): StageRecord {
  const record: StageRecord = {
    client: null as unknown as StageRecord["client"],
    escritas: [],
    eventos: [],
    rpcs: [],
    leituras: [],
    tabelas: {
      crm_pipelines: (opts.pipelines ?? [
        { id: PIPE, name: "Orders", organization_id: opts.pipelineOrg ?? ORG_ID },
      ]) as unknown as Row[],
      crm_stages: (opts.stages ?? []) as unknown as Row[],
      crm_tasks: (opts.tasks ?? []) as unknown as Row[],
      crm_lead_attachments: (opts.attachments ?? []) as unknown as Row[],
      crm_leads: (opts.leads ?? []) as unknown as Row[],
      crm_lead_activities: [],
      webhook_sources: (opts.webhookSources ?? []) as Row[],
      automation_rules: (opts.automationRules ?? []) as Row[],
      contacts: (opts.contacts ?? []) as Row[],
      conversations: [...(opts.conversations ?? []), ...(opts.conversas ?? [])] as Row[],
      followup_flow_pointers: (opts.pointers ?? []) as Row[],
      followup_flow_versions: (opts.flowVersions ?? []) as Row[],
      ai_agent_versions: (opts.agentVersions ?? []) as Row[],
      organizations: [
        { id: ORG_ID, settings: opts.organizationSettings ?? null },
        { id: OTHER_ORG, settings: opts.organizationSettings ?? null },
      ],
      ouvidoria_manifestacoes: (opts.manifestacoes ?? []) as Row[],
    },
  };
  const tables = record.tabelas as unknown as Record<string, Row[] | undefined>;
  let nWrite = 0;

  function builder(table: string) {
    const filters: Array<[string, unknown]> = [];
    const intervalos: Array<{ coluna: string; op: "gte" | "lte"; valor: string }> = [];
    const exclusions: Array<{ coluna: string; op: "is" | "eq"; valor: unknown }> = [];
    const pertinencias: Array<[string, unknown[]]> = [];
    const negations: Array<[string, unknown]> = [];
    const disjunctions: Clause[][] = [];
    let patch: Record<string, unknown> | null = null;
    let newValue: Record<string, unknown> | Record<string, unknown>[] | null = null;
    let columns: string[] | null = null;
    const orders: Array<{ coluna: string; desc: boolean }> = [];
    let count = false;
    let head = false;
    let clear = false;
    const headers: Record<string, string> = {};
    let ceiling: number | null = null;
    let since = 0;

    const valueOfColumn = (r: Row, c: string): unknown =>
      c.split(/->>?/).reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Row)[k] : undefined), r);
    const match = () =>
      (tables[table] ?? [])
        .filter((r) => filters.every(([c, v]) => valueOfColumn(r, c) === v))
        .filter((r) => pertinencias.every(([c, vs]) => vs.includes(r[c])))


        .filter((r) => negations.every(([c, v]) => r[c] !== null && r[c] !== undefined && r[c] !== v))


        .filter((r) =>
          disjunctions.every((clausulas) => clausulas.some((clause) => home(r, clause))),
        )


        .filter((r) =>
          exclusions.every(({ coluna: column, op, valor: value }) => {
            const v = valueOfColumn(r, column);
            if (op === "is") {
              return value === null ? v !== null && v !== undefined : v !== value;
            }
            return v !== null && v !== undefined && v !== value;
          }),
        )
        .filter((r) =>
          intervalos.every(({ coluna: column, op, valor: value }) => {
            const text = typeof r[column] === "string" ? r[column] : String(r[column]);
            return op === "gte" ? text >= value : text <= value;
          }),
        );

    const compareColumn = (a: Row, b: Row, column: string): number => {
      const va = a[column];
      const vb = b[column];
      if (typeof va === "number" && typeof vb === "number") return va - vb;
      const sa = va === null || va === undefined ? "" : String(va);
      const sb = vb === null || vb === undefined ? "" : String(vb);
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    };

    const read = () => {
      let rows = [...match()];
      if (orders.length > 0) {
        rows.sort((a, b) => {
          for (const { coluna: column, desc } of orders) {
            const d = compareColumn(a, b, column);
            if (d !== 0) return desc ? -d : d;
          }
          return 0;
        });
      }
      if (ceiling !== null) rows = rows.slice(since, since + ceiling);
      if (opts.maxRows !== undefined) rows = rows.slice(0, opts.maxRows);
      if (!columns || columns.length === 1 && columns[0] === "*") return rows;
      const keys = columns.map((c) => /^(\w+)\(/.exec(c)?.[1] ?? c);
      return rows.map((r) => Object.fromEntries(keys.map((c) => [c, r[c]])));
    };

    async function writes(
      type: Write["tipo"],
      body: Record<string, unknown> | Record<string, unknown>[],
      applies: () => void,
    ): Promise<{ data: unknown; error: unknown; count: number | null }> {
      const i = nWrite++;
      record.escritas.push({
        tipo: type,
        table,
        patch: body,
        filtros: [...filters],
        ...(Object.keys(headers).length ? { cabecalhos: { ...headers } } : {}),
      });
      record.eventos.push(`start:${table}:${i}`);
      await new Promise((r) => setTimeout(r, 0));
      record.eventos.push(`end:${table}:${i}`);
      const err = opts.writeError?.(i + 1, table) ?? null;
      if (err) return { data: null, error: err, count: null };
      applies();
      return { data: null, error: null, count: null };
    }

    async function run(): Promise<{ data: unknown; error: unknown; count: number | null }> {
      if (clear) {
        const alvos = match();
        const r = await writes("delete", {}, () => {
          const restantes = (tables[table] ?? []).filter((l) => !alvos.includes(l));
          tables[table] = restantes;
          record.tabelas[table as keyof StageRecord["tabelas"]] = restantes;
        });
        return r.error ? r : { ...r, data: alvos.map((l) => ({ ...l })) };
      }
      if (patch) {
        const alvos = match();
        const r = await writes("update", patch, () => {
          for (const row of alvos) Object.assign(row, patch);
        });
        return r.error ? r : { ...r, data: alvos.map((l) => ({ ...l })) };
      }
      if (newValue) {
        const rowsLocal = (Array.isArray(newValue) ? newValue : [newValue]).map((l, k) => ({
          id: `novo-${nWrite + 1}-${k}`,
          ...l,
          created_at: l.created_at ?? new Date().toISOString(),
        }));
        const r = await writes("insert", newValue, () => {
          (tables[table] ??= []).push(...rowsLocal);
        });
        return r.error ? r : { ...r, data: rowsLocal };
      }
      const errorOfReading = opts.readError?.(table, filters) ?? null;
      if (errorOfReading) return { data: null, error: errorOfReading, count: null };
      record.leituras.push(table);
      if (head) return { data: null, error: null, count: match().length };
      if (count) return { data: read(), error: null, count: match().length };
      return { data: read(), error: null, count: null };
    }

    const b = {
      select: (cols?: string, o?: { count?: string; head?: boolean }) => {
        columns = cols ? cols.split(",").map((c) => c.trim()) : null;
        if (o?.count) count = true;
        if (o?.head) head = true;
        return b;
      },
      insert: (r: Record<string, unknown> | Record<string, unknown>[]) => {
        newValue = r;
        return b;
      },
      update: (p: Record<string, unknown>) => {
        patch = p;
        return b;
      },
      delete: () => {
        clear = true;
        return b;
      },
      setHeader: (name: string, value: string) => {
        headers[name] = value;
        return b;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return b;
      },
      is: (c: string, v: unknown) => {
        filters.push([c, v]);
        return b;
      },
      in: (c: string, vs: unknown[]) => {
        pertinencias.push([c, vs]);
        return b;
      },
      or: (expression: string) => {
        disjunctions.push(clausulasOfOu(expression));
        return b;
      },
      neq: (c: string, v: unknown) => {
        negations.push([c, v]);
        return b;
      },
      not: (c: string, op: string, v: unknown) => {
        if (op !== "is" && op !== "eq") {
          throw new Error(`dublê: .not(${c}, "${op}", ...) não suportado`);
        }
        exclusions.push({ coluna: c, op, valor: v });
        return b;
      },
      limit: (n: number) => {
        ceiling = n;
        return b;
      },
      gte: (c: string, v: string) => {
        intervalos.push({ coluna: c, op: "gte", valor: v });
        return b;
      },
      lte: (c: string, v: string) => {
        intervalos.push({ coluna: c, op: "lte", valor: v });
        return b;
      },
      range: (ofValue: number, until: number) => {
        since = ofValue;
        ceiling = until - ofValue + 1;
        return b;
      },
      order: (col: string, o?: { ascending?: boolean }) => {
        orders.push({ coluna: col, desc: o?.ascending === false });
        return b;
      },
      maybeSingle: async () => {
        const r = await run();
        return { data: (r.data as unknown[] | null)?.[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = await run();
        const row = (r.data as unknown[] | null)?.[0] ?? null;
        if (!r.error && !row) {
          return { data: null, error: { code: "PGRST116", message: "no rows" } };
        }
        return { data: row, error: r.error };
      },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej),
    };
    return b;
  }

  const rpc = async (name: string, args: unknown) => {
    record.rpcs.push({ nome: name, args });
    return { data: null, error: null };
  };

  const session = opts.user === undefined ? { id: USER_ID } : opts.user;
  const auth = {
    getUser: async () => ({ data: { user: session }, error: null }),
  };

  record.client = { from: builder, rpc, auth } as unknown as StageRecord["client"];
  vi.mocked(createClient).mockResolvedValue(record.client as never);
  return record;
}

export function withAttribution(
  patch: Record<string, unknown>,
  who: AuthorKind = "user",
): Record<string, unknown> {
  return { ...patch, last_change_actor_kind: who, last_change_at: expect.any(String) };
}

export function authOk(role: "manager" | "admin" = "manager"): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role },
  });
}

export function pipeline(): StageRow[] {
  return [
    stage({ id: "e3", name: "Pago", slug: "pago", position: 3000, is_won: true }),
    stage({ id: "e1", name: "New", slug: "novo", position: 1000 }),
    stage({ id: "e4", name: "Canceled", slug: "cancelado", position: 4000, is_lost: true }),
    stage({ id: "e2", name: "Proposal", slug: "proposta", position: 2000 }),
  ];
}
