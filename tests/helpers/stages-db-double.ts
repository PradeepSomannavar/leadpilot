import { expect, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import type { EspecieDeAutor } from "@/lib/operacao/autoria";

export const ORG_ID = "22222222-2222-4222-8222-222222222222";
export const OUTRA_ORG = "33333333-3333-4333-8333-333333333333";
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

export function grafoDeFluxo({ gatilho = true, pedeIA = false }: { gatilho?: boolean; pedeIA?: boolean } = {}) {
  const pos = { x: 0, y: 0 };
  const nodes: Array<Record<string, unknown>> = [];
  if (gatilho) nodes.push({ id: "inicio", type: "trigger", label: "Start", position: pos, config: {} });
  nodes.push(
    pedeIA
      ? { id: "toque", type: "action", label: "Toque", position: pos, config: { mode: "ai_message", prompt_hint: "Retome a proposta" } }
      : { id: "toque", type: "action", label: "Toque", position: pos, config: { mode: "text", body: "Hi!" } },
  );
  nodes.push({ id: "fim", type: "end", label: "End", position: pos, config: { outcome: "converted" } });
  return { nodes, edges: [] };
}

export function etapa(over: Partial<StageRow> & { id: string; name: string }): StageRow {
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

export function negocio(id: string, stageId: string, over: Partial<LeadRow> = {}): LeadRow {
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
  /** settings do funil — é dele que `settingsDoFunil` lê (issue #1536). */
  settings?: Record<string, unknown> | null;
  slug: string;
  description: string | null;
  position: number;
  is_default: boolean;
  is_client_pipeline?: boolean;
  is_archived: boolean;
  organization_id: string;
}

export function funilRow(over: Partial<PipelineRow> & { id: string; name: string }): PipelineRow {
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

export interface Escrita {
  tipo: "update" | "insert" | "delete";
  table: string;
  /** O corpo como a rota o mandou: linha no update/insert simples, ARRAY no insert multi-linha. */
  patch: Record<string, unknown> | Record<string, unknown>[];
  filtros: Array<[string, unknown]>;
  /** Cabeçalhos da requisição (`setHeader`) — o gatilho do banco os lê em `request.headers`. */
  cabecalhos?: Record<string, string>;
}

export interface DbOpts {
  /** Org dona do pipeline — troque para simular funil de outro tenant. */
  pipelineOrg?: string;
  stages?: StageRow[];
  leads?: LeadRow[];
  /** Os funis da org. Sem isto, uma linha só (`PIPE`), que é o que as rotas de etapa precisam. */
  pipelines?: PipelineRow[];
  /** Fontes de webhook — o `default_pipeline_id` delas é FK CASCADE para o funil. */
  webhookSources?: Array<Record<string, unknown>>;
  /** Automações — `actions` é jsonb cru, sem FK para o funil. */
  automationRules?: Array<Record<string, unknown>>;
  contacts?: Array<Record<string, unknown>>;
  conversations?: Array<Record<string, unknown>>;
  /** Erro do banco na n-ésima escrita (1-based), como o PostgREST devolveria. */
  writeError?: (n: number, table: string) => { code: string; message: string } | null;
  /** Erro do banco numa LEITURA, decidido pela tabela e pelos filtros `eq` dela. */
  readError?: (table: string, filtros: Array<[string, unknown]>) => { code: string; message: string } | null;
  pointers?: Array<Record<string, unknown>>;
  /** `followup_flow_versions` — o grafo da versão ativa decide se há nó de gatilho e se o fluxo pede IA. */
  flowVersions?: Array<Record<string, unknown>>;
  /** `ai_agent_versions` — o `followup` da versão publicada diz quais fluxos o agente arma. */
  agentVersions?: Array<Record<string, unknown>>;
  maxRows?: number;
  user?: { id: string } | null;
  manifestacoes?: Linha[];
  organizationSettings?: Record<string, unknown> | null;
  conversas?: Linha[];
  tasks?: Linha[];
  attachments?: Linha[];
}

type Linha = Record<string, unknown>;

export interface Registro {
  client: {
    from: (table: string) => unknown;
    rpc: (nome: string, args: unknown) => Promise<unknown>;
    auth: { getUser: () => Promise<{ data: { user: { id: string } | null }; error: null }> };
  };
  escritas: Escrita[];
  eventos: string[];
  rpcs: Array<{ nome: string; args: unknown }>;
  leituras: string[];
  /** As tabelas DEPOIS das escritas — é aqui que se confere que os negócios andaram. */
  tabelas: {
    crm_pipelines: Linha[];
    crm_tasks: Linha[];
    crm_lead_attachments: Linha[];
    crm_stages: Linha[];
    crm_leads: Linha[];
    crm_lead_activities: Linha[];
    webhook_sources: Linha[];
    automation_rules: Linha[];
    contacts: Linha[];
    conversations: Linha[];
    followup_flow_pointers: Linha[];
    followup_flow_versions: Linha[];
    ai_agent_versions: Linha[];
    organizations: Linha[];
    ouvidoria_manifestacoes: Linha[];
  };
}

interface Clausula {
  coluna: string;
  op: "is" | "eq" | "neq";
  valor: unknown;
}

function clausulasDoOu(expressao: string): Clausula[] {
  return expressao.split(",").map((bruta) => {
    const [coluna, op, ...resto] = bruta.trim().split(".");
    if (!coluna || !op || resto.length !== 1 || (op !== "is" && op !== "eq" && op !== "neq")) {
      throw new Error(`dublê: cláusula de .or() não suportada: "${bruta}"`);
    }
    const cru = resto[0]!;
    if (op === "is" && cru !== "null") {
      throw new Error(`dublê: .is("${coluna}", ...) só é suportado com null (veio "${cru}")`);
    }
    return { coluna, op, valor: op === "is" ? null : cru };
  });
}

/** A cláusula casa a linha? `is null` inclui o `undefined` (coluna ausente é nula). */
function casa(linha: Linha, clausula: Clausula): boolean {
  const valor = linha[clausula.coluna];
  if (clausula.op === "is") return valor === null || valor === undefined;
  if (clausula.op === "eq") return valor === clausula.valor;
  return valor !== null && valor !== undefined && valor !== clausula.valor;
}

export function makeDb(opts: DbOpts = {}): Registro {
  const registro: Registro = {
    // preenchido no fim, quando `builder` e `rpc` já existem
    client: null as unknown as Registro["client"],
    escritas: [],
    eventos: [],
    rpcs: [],
    leituras: [],
    tabelas: {
      crm_pipelines: (opts.pipelines ?? [
        { id: PIPE, name: "Orders", organization_id: opts.pipelineOrg ?? ORG_ID },
      ]) as unknown as Linha[],
      crm_stages: (opts.stages ?? []) as unknown as Linha[],
      crm_tasks: (opts.tasks ?? []) as unknown as Linha[],
      crm_lead_attachments: (opts.attachments ?? []) as unknown as Linha[],
      crm_leads: (opts.leads ?? []) as unknown as Linha[],
      crm_lead_activities: [],
      webhook_sources: (opts.webhookSources ?? []) as Linha[],
      automation_rules: (opts.automationRules ?? []) as Linha[],
      contacts: (opts.contacts ?? []) as Linha[],
      conversations: [...(opts.conversations ?? []), ...(opts.conversas ?? [])] as Linha[],
      followup_flow_pointers: (opts.pointers ?? []) as Linha[],
      followup_flow_versions: (opts.flowVersions ?? []) as Linha[],
      ai_agent_versions: (opts.agentVersions ?? []) as Linha[],
      // O `settings` jsonb por organização (#3611): a leitura da ativação da
      // ouvidoria é `.from("organizations").select("settings").eq("id", org)`.
      organizations: [
        { id: ORG_ID, settings: opts.organizationSettings ?? null },
        { id: OUTRA_ORG, settings: opts.organizationSettings ?? null },
      ],
      ouvidoria_manifestacoes: (opts.manifestacoes ?? []) as Linha[],
    },
  };
  const tables = registro.tabelas as unknown as Record<string, Linha[] | undefined>;
  let nEscrita = 0;

  function builder(table: string) {
    const filtros: Array<[string, unknown]> = [];
    const intervalos: Array<{ coluna: string; op: "gte" | "lte"; valor: string }> = [];
    const exclusoes: Array<{ coluna: string; op: "is" | "eq"; valor: unknown }> = [];
    const pertinencias: Array<[string, unknown[]]> = [];
    const negacoes: Array<[string, unknown]> = [];
    const disjuncoes: Clausula[][] = [];
    let patch: Record<string, unknown> | null = null;
    let nova: Record<string, unknown> | Record<string, unknown>[] | null = null;
    let colunas: string[] | null = null;
    const ordens: Array<{ coluna: string; desc: boolean }> = [];
    let contar = false;
    let head = false;
    let apagar = false;
    const cabecalhos: Record<string, string> = {};
    let teto: number | null = null;
    let desde = 0;

    // `a->b->>c` é caminho jsonb do PostgREST: desce o objeto como o banco desceria.
    const valorDaColuna = (r: Linha, c: string): unknown =>
      c.split(/->>?/).reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Linha)[k] : undefined), r);
    const casam = () =>
      (tables[table] ?? [])
        .filter((r) => filtros.every(([c, v]) => valorDaColuna(r, c) === v))
        .filter((r) => pertinencias.every(([c, vs]) => vs.includes(r[c])))
        // `neq` em SQL exclui NULL (`NULL <> v` nao e verdadeiro) — o duble
        // segue o banco, nao o JavaScript.
        .filter((r) => negacoes.every(([c, v]) => r[c] !== null && r[c] !== undefined && r[c] !== v))
        // `.or()` é OU entre as cláusulas da MESMA chamada e E com os outros
        // filtros — a mesma combinação do PostgREST.
        .filter((r) =>
          disjuncoes.every((clausulas) => clausulas.some((clausula) => casa(r, clausula))),
        )
        // `NOT (col IS NULL)` mantém só quem tem valor; `NOT (col = v)` segue o
        // SQL e NÃO inclui o NULL (comparação com NULL não é verdadeira).
        .filter((r) =>
          exclusoes.every(({ coluna, op, valor }) => {
            const v = valorDaColuna(r, coluna);
            if (op === "is") {
              return valor === null ? v !== null && v !== undefined : v !== valor;
            }
            return v !== null && v !== undefined && v !== valor;
          }),
        )
        .filter((r) =>
          intervalos.every(({ coluna, op, valor }) => {
            const texto = typeof r[coluna] === "string" ? r[coluna] : String(r[coluna]);
            return op === "gte" ? texto >= valor : texto <= valor;
          }),
        );

    const compararColuna = (a: Linha, b: Linha, coluna: string): number => {
      const va = a[coluna];
      const vb = b[coluna];
      if (typeof va === "number" && typeof vb === "number") return va - vb;
      const sa = va === null || va === undefined ? "" : String(va);
      const sb = vb === null || vb === undefined ? "" : String(vb);
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    };

    const lidos = () => {
      let rows = [...casam()];
      if (ordens.length > 0) {
        rows.sort((a, b) => {
          for (const { coluna, desc } of ordens) {
            const d = compararColuna(a, b, coluna);
            if (d !== 0) return desc ? -d : d;
          }
          return 0;
        });
      }
      if (teto !== null) rows = rows.slice(desde, desde + teto);
      if (opts.maxRows !== undefined) rows = rows.slice(0, opts.maxRows);
      if (!colunas || colunas.length === 1 && colunas[0] === "*") return rows;
      const chaves = colunas.map((c) => /^(\w+)\(/.exec(c)?.[1] ?? c);
      return rows.map((r) => Object.fromEntries(chaves.map((c) => [c, r[c]])));
    };

    async function escreve(
      tipo: Escrita["tipo"],
      corpo: Record<string, unknown> | Record<string, unknown>[],
      aplica: () => void,
    ): Promise<{ data: unknown; error: unknown; count: number | null }> {
      const i = nEscrita++;
      registro.escritas.push({
        tipo,
        table,
        patch: corpo,
        filtros: [...filtros],
        ...(Object.keys(cabecalhos).length ? { cabecalhos: { ...cabecalhos } } : {}),
      });
      registro.eventos.push(`start:${table}:${i}`);
      // Folga real: sem ela, escritas disparadas em paralelo teriam o mesmo
      // intercalamento de um laço sequencial e o teste de ordem não mediria nada.
      await new Promise((r) => setTimeout(r, 0));
      registro.eventos.push(`end:${table}:${i}`);
      const err = opts.writeError?.(i + 1, table) ?? null;
      if (err) return { data: null, error: err, count: null };
      aplica();
      return { data: null, error: null, count: null };
    }

    async function run(): Promise<{ data: unknown; error: unknown; count: number | null }> {
      if (apagar) {
        const alvos = casam();
        const r = await escreve("delete", {}, () => {
          const restantes = (tables[table] ?? []).filter((l) => !alvos.includes(l));
          tables[table] = restantes;
          registro.tabelas[table as keyof Registro["tabelas"]] = restantes;
        });
        return r.error ? r : { ...r, data: alvos.map((l) => ({ ...l })) };
      }
      if (patch) {
        const alvos = casam();
        const r = await escreve("update", patch, () => {
          for (const linha of alvos) Object.assign(linha, patch);
        });
        return r.error ? r : { ...r, data: alvos.map((l) => ({ ...l })) };
      }
      if (nova) {
        const linhas = (Array.isArray(nova) ? nova : [nova]).map((l, k) => ({
          id: `novo-${nEscrita + 1}-${k}`,
          ...l,
          created_at: l.created_at ?? new Date().toISOString(),
        }));
        const r = await escreve("insert", nova, () => {
          (tables[table] ??= []).push(...linhas);
        });
        return r.error ? r : { ...r, data: linhas };
      }
      const erroDeLeitura = opts.readError?.(table, filtros) ?? null;
      if (erroDeLeitura) return { data: null, error: erroDeLeitura, count: null };
      registro.leituras.push(table);
      if (head) return { data: null, error: null, count: casam().length };
      if (contar) return { data: lidos(), error: null, count: casam().length };
      return { data: lidos(), error: null, count: null };
    }

    const b = {
      select: (cols?: string, o?: { count?: string; head?: boolean }) => {
        colunas = cols ? cols.split(",").map((c) => c.trim()) : null;
        if (o?.count) contar = true;
        if (o?.head) head = true;
        return b;
      },
      insert: (r: Record<string, unknown> | Record<string, unknown>[]) => {
        nova = r;
        return b;
      },
      update: (p: Record<string, unknown>) => {
        patch = p;
        return b;
      },
      delete: () => {
        apagar = true;
        return b;
      },
      setHeader: (nome: string, valor: string) => {
        cabecalhos[nome] = valor;
        return b;
      },
      eq: (c: string, v: unknown) => {
        filtros.push([c, v]);
        return b;
      },
      /** `.is(col, null)` — o único uso real no repo é "convite não revogado". */
      is: (c: string, v: unknown) => {
        filtros.push([c, v]);
        return b;
      },
      /** `.in(col, [...])` vira um filtro de pertinência, não de igualdade. */
      in: (c: string, vs: unknown[]) => {
        pertinencias.push([c, vs]);
        return b;
      },
      or: (expressao: string) => {
        disjuncoes.push(clausulasDoOu(expressao));
        return b;
      },
      neq: (c: string, v: unknown) => {
        negacoes.push([c, v]);
        return b;
      },
      /** `.not(col, "is"|"eq", v)` — a negação do `.is`/`.eq`, como no PostgREST. */
      not: (c: string, op: string, v: unknown) => {
        if (op !== "is" && op !== "eq") {
          throw new Error(`dublê: .not(${c}, "${op}", ...) não suportado`);
        }
        exclusoes.push({ coluna: c, op, valor: v });
        return b;
      },
      limit: (n: number) => {
        teto = n;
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
      /** `.range(de, ate)` — inclusivo nas duas pontas, como o PostgREST. */
      range: (de: number, ate: number) => {
        desde = de;
        teto = ate - de + 1;
        return b;
      },
      order: (col: string, o?: { ascending?: boolean }) => {
        ordens.push({ coluna: col, desc: o?.ascending === false });
        return b;
      },
      maybeSingle: async () => {
        const r = await run();
        return { data: (r.data as unknown[] | null)?.[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = await run();
        const linha = (r.data as unknown[] | null)?.[0] ?? null;
        if (!r.error && !linha) {
          return { data: null, error: { code: "PGRST116", message: "no rows" } };
        }
        return { data: linha, error: r.error };
      },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej),
    };
    return b;
  }

  const rpc = async (nome: string, args: unknown) => {
    registro.rpcs.push({ nome, args });
    return { data: null, error: null };
  };

  // A sessão do cookie (#2995): `getUser()` é a primeira coisa que a rota do
  // quadro faz, e o dublê responde a sessão declarada — ou nenhuma.
  const sessao = opts.user === undefined ? { id: USER_ID } : opts.user;
  const auth = {
    getUser: async () => ({ data: { user: sessao }, error: null }),
  };

  registro.client = { from: builder, rpc, auth } as unknown as Registro["client"];
  vi.mocked(createClient).mockResolvedValue(registro.client as never);
  return registro;
}

export function comAutoria(
  patch: Record<string, unknown>,
  quem: EspecieDeAutor = "user",
): Record<string, unknown> {
  return { ...patch, last_change_actor_kind: quem, last_change_at: expect.any(String) };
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

export function funil(): StageRow[] {
  return [
    etapa({ id: "e3", name: "Pago", slug: "pago", position: 3000, is_won: true }),
    etapa({ id: "e1", name: "New", slug: "novo", position: 1000 }),
    etapa({ id: "e4", name: "Canceled", slug: "cancelado", position: 4000, is_lost: true }),
    etapa({ id: "e2", name: "Proposal", slug: "proposta", position: 2000 }),
  ];
}
