import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Db } from "@/lib/db";
import type { EventRow } from "@/lib/event-log/dispatcher";

const dubles = vi.hoisted(() => ({
  auditar: vi.fn(async () => undefined),
  adminAtual: { valor: null as unknown },
  protecao: vi.fn(async () => new Map<string, { adiar: boolean }>()),
}));

vi.mock("@/lib/audit", () => ({ audit: dubles.auditar }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => dubles.adminAtual.valor }));


vi.mock("@/lib/calendar/protection-followup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/calendar/protection-followup")>()),
  calendarProtectionSupabase: dubles.protecao,
}));

vi.mock("@/lib/notifications/web_push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/web_push")>()),
  sendPushToUser: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  applicationPort: () => portWorld(dubles.adminAtual.valor as WorldFalse),
}));

import "@/lib/automation/actions/register-all";
import { GET as varrerDataDoFunil } from "@/app/api/v1/cron/lead-date-field-due/route";
import { GET as varrerTempo } from "@/app/api/v1/cron/lead-time-triggers/route";
import { runAutomationForEvent } from "@/lib/automation/engine";
import { GATILHO_DE_DATA_DO_FUNIL } from "@/lib/automation/gatilho-de-data-do-funil";
import { GATILHO_ETAPA_PARADA, GATILHO_SILENCIO } from "@/lib/automation/gatilhos-de-tempo";
import { env } from "@/lib/env";

type Row = Record<string, unknown>;

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const RULE = "11111111-0000-4000-8000-000000000001";
const PIPELINE = "ffffffff-0000-4000-8000-00000000000f";
const STAGE = "55555555-0000-4000-8000-000000000005";
const OWNER = "99999999-0000-4000-8000-000000000009";
const FIELD = "data_do_casamento";

const NOVE_OF_ORG = new Date("2026-02-12T12:00:00Z");


function idOf(prefix: string, n: number): string {
  return `${prefix}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}


function valueInPath(row: Row, path: string): unknown {
  let current: unknown = row;
  for (const part of path.split("->>")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Row)[part];
  }
  return current;
}

function escaparRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class WorldFalse {
  readonly eventos: Row[] = [];
  readonly consultas: Array<{ tabela: string; caminho: string; valor: unknown }> = [];
  private proximo = 0;

  constructor(readonly tabelas: Record<string, Row[]>) {}

  from(table: string): QueryFalse {
    return new QueryFalse(this, table);
  }

  async rpc(name: string, args: Row): Promise<{ data: null; error: null }> {
    if (name === "emit_event") {
      this.eventos.push(args);
      this.linhas("event_log").push({
        organization_id: args.p_organization_id,
        event_type: args.p_event_type,
        entity_id: args.p_entity_id,
        payload: args.p_payload,
      });
    }
    return { data: null, error: null };
  }

  linhas(table: string): Row[] {
    if (!this.tabelas[table]) this.tabelas[table] = [];
    return this.tabelas[table]!;
  }

  novoId(): string {
    this.proximo += 1;
    return `00000000-0000-4000-8000-${this.proximo.toString(16).padStart(12, "0")}`;
  }
}

class QueryFalse implements PromiseLike<{ data: Row[] | null; error: null }> {
  private filtros: Array<(l: Row) => boolean> = [];
  private teto: number | null = null;
  private acao: "select" | "insert" | "update" = "select";
  private dados: Row | null = null;

  constructor(
    private readonly mundo: WorldFalse,
    private readonly tabela: string,
  ) {}

  select(): this {
    return this;
  }

  insert(dataLocal: Row): this {
    this.acao = "insert";
    this.dados = dataLocal;
    return this;
  }

  update(dataLocal: Row): this {
    this.acao = "update";
    this.dados = dataLocal;
    return this;
  }

  eq(path: string, value: unknown): this {
    this.mundo.consultas.push({ tabela: this.tabela, caminho: path, valor: value });
    this.filtros.push((l) => valueInPath(l, path) === value);
    return this;
  }

  in(path: string, values: readonly unknown[]): this {
    this.filtros.push((l) => values.includes(valueInPath(l, path)));
    return this;
  }

  not(path: string, op: string, value: unknown): this {
    this.filtros.push((l) => (op === "is" && value === null ? valueInPath(l, path) != null : true));
    return this;
  }


  gt(path: string, value: unknown): this {
    this.filtros.push((l) => String(valueInPath(l, path)) > String(value));
    return this;
  }


  lte(path: string, value: unknown): this {
    this.filtros.push((l) => {
      const current = valueInPath(l, path);
      return typeof current === "string" && typeof value === "string" && current <= value;
    });
    return this;
  }

  or(expression: string): this {
    const termos = expression
      .split(",")
      .map((t) => /^([\w>-]+)\.(eq|like|ilike)\.(.*)$/.exec(t.trim()))
      .filter((m): m is RegExpExecArray => m !== null);
    this.filtros.push((l) =>
      termos.some((m) => {
        const value = valueInPath(l, m[1]!);
        if (typeof value !== "string") return false;
        if (m[2] === "eq") return value === m[3];
        const pattern = `^${m[3]!.split("*").map(escaparRegex).join(".*")}$`;
        return new RegExp(pattern).test(value);
      }),
    );
    return this;
  }

  order(): this {
    return this;
  }

  limit(n: number): this {
    this.teto = n;
    return this;
  }

  async maybeSingle(): Promise<{ data: Row | null; error: null }> {
    const { data } = await this.executar();
    return { data: data?.[0] ?? null, error: null };
  }

  then<TResult>(
    onfulfilled?: ((v: { data: Row[] | null; error: null }) => TResult | PromiseLike<TResult>) | null,
  ): PromiseLike<TResult> {
    return this.executar().then(onfulfilled ?? ((v) => v as unknown as TResult));
  }

  private async executar(): Promise<{ data: Row[] | null; error: null }> {
    const rows = this.mundo.linhas(this.tabela);
    if (this.acao === "insert") {
      const newValue = { id: this.mundo.novoId(), ...this.dados };
      rows.push(newValue);
      return { data: [newValue], error: null };
    }
    const match = rows.filter((l) => this.filtros.every((f) => f(l)));
    if (this.acao === "update") for (const row of match) Object.assign(row, this.dados);
    return { data: this.teto === null ? match : match.slice(0, this.teto), error: null };
  }
}

let world: WorldFalse;

function portWorld(m: WorldFalse): Db {
  async function run(sql: string, parameters: readonly unknown[]): Promise<Row[]> {
    if (/^\s*insert into/i.test(sql)) {
      const table = /insert into\s+(\w+)/i.exec(sql)![1]!;
      const columns = /\(([\s\S]*?)\)\s*values/i
        .exec(sql)![1]!
        .split(",")
        .map((c) => c.trim());
      const row: Row = {};
      columns.forEach((column, i) => {
        row[column] = parameters[i] ?? null;
      });
      if (table === "crm_tasks") row.id = m.novoId();
      m.linhas(table).push(row);
      return [row];
    }

    const table = /from\s+(\w+)/i.exec(sql)![1]!;
    const [id, organization] = parameters;
    const found = m
      .linhas(table)
      .filter((l) => l.id === id)
      .filter((l) => organization === undefined || l.organization_id === organization);
    return found.slice(0, 1);
  }

  return {
    query: <T>(sql: string, parameters: readonly unknown[] = []) =>
      run(sql, parameters) as Promise<T[]>,
    async queryOne(sql, parameters = []) {
      const [row] = await run(sql, parameters);
      return (row ?? null) as never;
    },
  };
}

function ruleOf(
  trigger_event: string,
  trigger_config: Row,
  over: Row = {},
): Row {
  return {
    id: RULE,
    organization_id: ORG,
    name: "Lembrete do ateliê",
    trigger_event,
    is_active: true,
    conditions: [],
    actions: [{ type: "create_task", config: { titulo: "Ligar para {{contact.name}}", vence_em_dias: 1, atribuir_a: "dono_do_lead", prioridade: "high" } }],
    trigger_config,
    run_count: 0,
    ...over,
  };
}

function leadSilencioso(n: number, nowMs: number, over: Row = {}): Row {
  const nascido = new Date(nowMs - 10 * 86_400_000 - n * 1000).toISOString();
  return {
    id: idOf("cccccccc", n),
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: STAGE,
    status: "open",
    title: `Negócio ${n}`,
    tags: [],
    contact_id: idOf("dddddddd", n),
    owner_user_id: OWNER,
    created_at: nascido,
    stage_changed_at: nascido,
    custom_fields: {},
    ...over,
  };
}

function contactOf(n: number): Row {
  return { id: idOf("dddddddd", n), organization_id: ORG, name: `Cliente ${n}`, display_name: null };
}

function eventsDoCron(type: string): Row[] {
  return world.eventos.filter((e) => e.p_event_type === type);
}

function eventHowRow(emitted: Row): EventRow {
  return {
    id: "eeeeeeee-0000-4000-8000-00000000000e",
    organization_id: emitted.p_organization_id,
    event_type: emitted.p_event_type,
    entity_kind: emitted.p_entity_kind,
    entity_id: emitted.p_entity_id,
    payload: emitted.p_payload,
    metadata: emitted.p_metadata,
  } as unknown as EventRow;
}

async function runRoute(
  route: (req: NextRequest) => Promise<Response>,
  path: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const req = new NextRequest(`http://localhost${path}`, {
    headers: { authorization: "Bearer segredo_do_cron" },
  });
  const response = await route(req);
  const body = (await response.json()) as { data: Record<string, unknown> };
  return { status: response.status, data: body.data ?? {} };
}

const scanSilence = () =>
  runRoute(varrerTempo, "/api/v1/cron/lead-time-triggers");


async function scanData(when: Date): Promise<{ status: number; data: Record<string, unknown> }> {
  vi.useFakeTimers();
  vi.setSystemTime(when);
  try {
    return await runRoute(varrerDataDoFunil, "/api/v1/cron/lead-date-field-due");
  } finally {
    vi.useRealTimers();
  }
}

beforeEach(() => {
  vi.restoreAllMocks();
  dubles.auditar.mockClear();
  dubles.protecao.mockReset();
  dubles.protecao.mockResolvedValue(new Map());
  (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = "segredo_do_cron";
  world = new WorldFalse({
    automation_rules: [ruleOf(GATILHO_SILENCIO, { dias: 7, direcao: "qualquer", pipeline_id: null, proteger_pela_agenda: false })],
    organizations: [{ id: ORG, timezone: "America/Sao_Paulo" }],
    crm_leads: [],
    contacts: [],
    conversations: [],
    calendar_appointments: [],
    event_log: [],
  });
  dubles.adminAtual.valor = world;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the 200 window of triggers per time (item 1)", () => {
  it("⭐ silence: the 201st business receives the event even with the oldest 200 already issued", async () => {
    const now = Date.now();
    const leads = Array.from({ length: 201 }, (_, i) => leadSilencioso(i + 1, now));
    world.linhas("crm_leads").push(...leads);
    for (const lead of leads.slice(0, 200)) {
      world.linhas("event_log").push({
        organization_id: ORG,
        event_type: GATILHO_SILENCIO,
        entity_id: lead.id,
        payload: { rule_id: RULE, ancora: lead.created_at },
      });
    }

    const answer = await scanSilence();

    expect(
      eventsDoCron(GATILHO_SILENCIO).map((e) => e.p_entity_id),
      "os 200 mais antigos (já emitidos) ocuparam a janela inteira e o mais novo ficou de fora — sem cursor, a varredura só enxerga os 200 primeiros",
    ).toEqual([leads[200]!.id]);
    expect(answer.status).toBe(200);
    expect(answer.data.emitidos).toBe(1);
  });

  it("⭐ stop stage: the same cut, on the other trigger in the pair", async () => {
    world.linhas("automation_rules").length = 0;
    world.linhas("automation_rules").push(
      ruleOf(GATILHO_ETAPA_PARADA, { dias: 7, pipeline_id: null, stage_id: null, proteger_pela_agenda: false }),
    );
    const now = Date.now();
    const leads = Array.from({ length: 201 }, (_, i) => leadSilencioso(i + 1, now));
    world.linhas("crm_leads").push(...leads);
    for (const lead of leads.slice(0, 200)) {
      world.linhas("event_log").push({
        organization_id: ORG,
        event_type: GATILHO_ETAPA_PARADA,
        entity_id: lead.id,
        payload: { rule_id: RULE, ancora: lead.stage_changed_at },
      });
    }

    const answer = await scanSilence();

    expect(
      eventsDoCron(GATILHO_ETAPA_PARADA).map((e) => e.p_entity_id),
      "a etapa parada tem o mesmo `limit` sem cursor: o card parado há mais tempo no fim da fila nunca sai",
    ).toEqual([leads[200]!.id]);
    expect(answer.data.emitidos).toBe(1);
  });

  it("control: without any locks, the entire set is examined in a single round", async () => {
    const now = Date.now();
    const leads = Array.from({ length: 205 }, (_, i) => leadSilencioso(i + 1, now));
    world.linhas("crm_leads").push(...leads);

    const answer = await scanSilence();

    expect(eventsDoCron(GATILHO_SILENCIO)).toHaveLength(205);
    expect(answer.data.examinados).toBe(205);
  });
});

describe("#1540 acceptance criteria at route level (item 4)", () => {
  it("⭐ (a) ONE task per silent episode — and the task goes into the lead’s timeline", async () => {
    const now = Date.now();
    const lead = leadSilencioso(1, now);
    world.linhas("crm_leads").push(lead);
    world.linhas("contacts").push(contactOf(1));

    await scanSilence();
    const [emitted] = eventsDoCron(GATILHO_SILENCIO);
    expect(emitted, "a varredura não emitiu o evento que a regra pediu").toBeDefined();

    await runAutomationForEvent(dubles.adminAtual.valor as SupabaseClient, eventHowRow(emitted!));


    await scanSilence();
    expect(
      eventsDoCron(GATILHO_SILENCIO),
      "a segunda rodada emitiu de novo: sem a âncora na chave, a mesma regra criaria tarefa a cada hora",
    ).toHaveLength(1);

    expect(
      world.linhas("crm_tasks").map((t) => t.title),
      "uma tarefa por episódio de silêncio — nem zero (o lembrete some), nem duas (vira ruído que ensina o time a ignorar)",
    ).toEqual(["Ligar para Cliente 1"]);

    expect(
      world.linhas("crm_lead_activities").map((a) => ({
        type: a.type,
        actor_kind: a.actor_kind,
        lead_id: a.lead_id,
      })),
      "a tarefa automática não aparece na linha do tempo do lead (item 3): o card do negócio ficaria parado sem sinal de que o sistema marcou um retorno",
    ).toEqual([{ type: "task_created", actor_kind: "system", lead_id: lead.id }]);
  });

  it("(b) the connected calendar blocks the reminder", async () => {
    const lead = leadSilencioso(1, Date.now());
    world.linhas("crm_leads").push(lead);
    world.linhas("automation_rules").length = 0;
    world.linhas("automation_rules").push(
      ruleOf(GATILHO_SILENCIO, { dias: 7, direcao: "qualquer", pipeline_id: null, proteger_pela_agenda: true }),
    );
    dubles.protecao.mockResolvedValue(new Map([[lead.contact_id as string, { adiar: true }]]));

    const answer = await scanSilence();

    expect(
      eventsDoCron(GATILHO_SILENCIO),
      "o negócio tem compromisso marcado e mesmo assim o lembrete saiu — `proteger_pela_agenda` é opt-in e estava ligado",
    ).toEqual([]);
    expect(answer.data.emitidos).toBe(0);
    expect(answer.data.pulados).toMatchObject({ agenda: 1 });
  });

  it("(c) `date_field_due` resets when date changes", async () => {
    world.linhas("automation_rules").length = 0;
    world.linhas("automation_rules").push(
      ruleOf(GATILHO_DE_DATA_DO_FUNIL, { pipeline_id: PIPELINE, campo: FIELD, dias: 240 }),
    );
    const lead = leadSilencioso(1, Date.now(), { custom_fields: { [FIELD]: "2026-10-10" } });
    world.linhas("crm_leads").push(lead);

    await scanData(NOVE_OF_ORG);
    expect(eventsDoCron(GATILHO_DE_DATA_DO_FUNIL)).toHaveLength(1);


    (lead.custom_fields as Row)[FIELD] = "2026-10-11";
    const second = await scanData(new Date("2026-02-13T12:00:00Z"));

    expect(
      eventsDoCron(GATILHO_DE_DATA_DO_FUNIL).map((e) => (e.p_payload as Row).valor),
      "a data mudou e o aviso não rearma: a trava antiga (regra+negócio) era para sempre, e a cobrança remarcada nunca saía",
    ).toEqual(["2026-10-10", "2026-10-11"]);
    expect(second.data.emitidos).toBe(1);
  });

  it("(c) `date_field_due` DOES NOT rearm in legacy event_log, written without `valor`", async () => {
    world.linhas("automation_rules").length = 0;
    world.linhas("automation_rules").push(
      ruleOf(GATILHO_DE_DATA_DO_FUNIL, { pipeline_id: PIPELINE, campo: FIELD, dias: 240 }),
    );
    const lead = leadSilencioso(1, Date.now(), { custom_fields: { [FIELD]: "2026-10-11" } });
    world.linhas("crm_leads").push(lead);


    world.linhas("event_log").push({
      organization_id: ORG,
      event_type: GATILHO_DE_DATA_DO_FUNIL,
      entity_id: lead.id,
      payload: { rule_id: RULE, local_date: "2026-02-13" },
    });

    const answer = await scanData(new Date("2026-02-13T12:00:00Z"));

    expect(
      eventsDoCron(GATILHO_DE_DATA_DO_FUNIL),
      "a trava antiga sem `valor` foi deserdida e o aviso saiu de novo para quem já tinha sido avisado",
    ).toEqual([]);
    expect(answer.data.emitidos).toBe(0);
  });
});
