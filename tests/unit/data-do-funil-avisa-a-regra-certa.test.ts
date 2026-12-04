import { readFileSync } from "node:fs";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";

const CRON = path.join(process.cwd(), "app/api/v1/cron/lead-date-field-due/route.ts");


const dubles = vi.hoisted(() => ({
  auditar: vi.fn(async () => undefined),
  adminAtual: { valor: null as unknown },
}));

vi.mock("@/lib/audit", () => ({ audit: dubles.auditar }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => dubles.adminAtual.valor,
}));



import "@/lib/automation/actions/register-all";
import { runAutomationForEvent } from "@/lib/automation/engine";
import {
  GATILHO_DE_DATA_DO_FUNIL,
  chaveDeDisparo,
} from "@/lib/automation/gatilho-de-data-do-funil";
import { env } from "@/lib/env";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";

import { GET } from "@/app/api/v1/cron/lead-date-field-due/route";

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_WITHOUT_RULE = "bbbbbbbb-0000-4000-8000-00000000000b";
const PIPELINE = "ffffffff-0000-4000-8000-00000000000f";
const RULE_240 = "11111111-0000-4000-8000-000000000001";
const RULE_60 = "22222222-0000-4000-8000-000000000002";
const LEAD_ATELIE = "dddddddd-0000-4000-8000-000000000001";

const FIELD = "data_do_casamento";
const MATCHING = "2026-10-10";

const NOVE_OF_ORG = new Date("2026-02-12T12:00:00Z");
const TEN_OF_ORG = new Date("2026-02-12T13:00:00Z");

type Row = Record<string, unknown>;


function valueInPath(row: Row, pathLocal: string): unknown {
  let current: unknown = row;
  for (const part of pathLocal.split("->>")) {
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
  readonly escritas: Array<{ tabela: string; acao: string; dados: Row }> = [];
  private proximo = 0;

  constructor(readonly tabelas: Record<string, Row[]>) {}

  from(table: string): QueryFalse {
    return new QueryFalse(this, table);
  }

  async rpc(name: string, args: Row): Promise<{ data: null; error: null }> {
    if (name === "emit_event") this.eventos.push(args);
    return { data: null, error: null };
  }

  linhas(table: string): Row[] {
    if (!this.tabelas[table]) this.tabelas[table] = [];
    return this.tabelas[table]!;
  }

  novoId(): string {
    this.proximo += 1;
    return `00000000-0000-4000-8000-0000000000${String(this.proximo).padStart(2, "0")}`;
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

  eq(pathLocal: string, value: unknown): this {
    this.mundo.consultas.push({ tabela: this.tabela, caminho: pathLocal, valor: value });
    this.filtros.push((l) => valueInPath(l, pathLocal) === value);
    return this;
  }

  in(pathLocal: string, values: readonly unknown[]): this {
    this.filtros.push((l) => values.includes(valueInPath(l, pathLocal)));
    return this;
  }

  not(pathLocal: string, op: string, value: unknown): this {
    this.filtros.push((l) =>
      op === "is" && value === null ? valueInPath(l, pathLocal) != null : true,
    );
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
      this.mundo.escritas.push({ tabela: this.tabela, acao: "insert", dados: newValue });
      return { data: [newValue], error: null };
    }
    const match = rows.filter((l) => this.filtros.every((f) => f(l)));
    if (this.acao === "update") {
      for (const row of match) Object.assign(row, this.dados);
      this.mundo.escritas.push({ tabela: this.tabela, acao: "update", dados: this.dados ?? {} });
    }
    return { data: this.teto === null ? match : match.slice(0, this.teto), error: null };
  }
}


function emitidosByCron(world: WorldFalse): Row[] {
  return world.eventos.filter((e) => e.p_event_type === GATILHO_DE_DATA_DO_FUNIL);
}

function rulePipeline(over: Row = {}): Row {
  return {
    id: RULE_240,
    organization_id: ORG,
    name: "Começar o vestido",
    trigger_event: GATILHO_DE_DATA_DO_FUNIL,
    is_active: true,
    conditions: [],
    actions: [{ type: "add_tag", config: { tags: ["ateliê"] } }],
    trigger_config: { pipeline_id: PIPELINE, campo: FIELD, dias: 240 },
    run_count: 0,
    ...over,
  };
}

function leadPipeline(id: string, valueOfData: string, over: Row = {}): Row {
  return {
    id,
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: "55555555-0000-4000-8000-000000000005",
    status: "open",
    title: "Casamento da Marina",
    tags: [],
    contact_id: null,
    custom_fields: { [FIELD]: valueOfData },
    ...over,
  };
}

interface WorldOfTest extends Record<string, Row[]> {
  automation_rules: Row[];
  organizations: Row[];
  crm_leads: Row[];
  event_log: Row[];
}

function worldWith(over: Partial<WorldOfTest> = {}): WorldFalse {
  const base: WorldOfTest = {
    automation_rules: [rulePipeline()],
    organizations: [
      { id: ORG, timezone: "America/Sao_Paulo" },
      { id: ORG_WITHOUT_RULE, timezone: "America/Sao_Paulo" },
    ],
    crm_leads: [leadPipeline(LEAD_ATELIE, MATCHING)],
    event_log: [],
    ...over,
  };
  return new WorldFalse(base);
}

let world: WorldFalse;

beforeEach(() => {
  vi.restoreAllMocks();
  dubles.auditar.mockClear();
  (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = "segredo_do_cron";
  world = worldWith();
  dubles.adminAtual.valor = world;
});

afterEach(() => {
  vi.useRealTimers();
});


async function scan(
  when: Date = NOVE_OF_ORG,
): Promise<{ status: number; data: Record<string, unknown> }> {
  vi.useFakeTimers();
  vi.setSystemTime(when);
  const req = new NextRequest("http://localhost/api/v1/cron/lead-date-field-due", {
    headers: { authorization: "Bearer segredo_do_cron" },
  });
  const response = await GET(req);
  const body = (await response.json()) as { data: Record<string, unknown> };
  vi.useRealTimers();
  return { status: response.status, data: body.data };
}


function entityThatCronEmits(): string | null {
  const m = /p_entity_kind:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}

function eventDoCron(emitted: Row): EventRow {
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

describe("the funnel date scan", () => {
  it("the device sees the world (positive control)", () => {


    expect(world.linhas("automation_rules")).toHaveLength(1);
    expect(world.linhas("crm_leads")).toHaveLength(1);
    expect(entityThatCronEmits()).not.toBeNull();
  });

  it("⭐ issues ONCE to the business that matches the day, and nothing to the neighbor", async () => {
    world.linhas("crm_leads").push(
      leadPipeline("dddddddd-0000-4000-8000-000000000002", "2026-10-11"),
    );

    const answer = await scan();
    const emitidos = emitidosByCron(world);

    expect(
      emitidos.map((e) => e.p_entity_id),
      "a varredura emitiu para quem não casa com o dia (240 dias antes de 10/10/2026 é 12/02/2026)",
    ).toEqual([LEAD_ATELIE]);
    expect(answer.data.emitidos).toBe(1);
  });

  it("⭐ the event takes the ENTITY of the record, the screen trigger and the RULE that applies", async () => {
    await scan();
    const [emitted] = emitidosByCron(world);

    expect(
      triggerDoEmissor(),
      "a rota emite um event_type que não é o gatilho registrado",
    ).toBe(GATILHO_DE_DATA_DO_FUNIL);
    expect(
      emitted!.p_entity_kind,
      "o motor compara a entidade do evento com ENTIDADE_ESPERADA_POR_GATILHO e descarta o evento calado quando divergem",
    ).toBe(ENTIDADE_ESPERADA_POR_GATILHO[GATILHO_DE_DATA_DO_FUNIL]);
    expect(emitted!.p_entity_kind).toBe("crm_lead");
    expect(
      (emitted!.p_payload as Row).rule_id,
      "o evento não diz para qual regra ele vale: as regras irmãs do mesmo gatilho rodariam todas",
    ).toBe(RULE_240);
    expect(emitted!.p_organization_id).toBe(ORG);
  });

  it("⭐ anyone who has already triggered this rule will not trigger it again — and the neighbor who didn't trigger it will trigger it", async () => {
    const LEAD_NEW = "dddddddd-0000-4000-8000-000000000003";
    world.linhas("crm_leads").push(leadPipeline(LEAD_NEW, MATCHING));
    world.linhas("event_log").push({
      organization_id: ORG,
      event_type: GATILHO_DE_DATA_DO_FUNIL,
      entity_id: LEAD_ATELIE,
      payload: { rule_id: RULE_240, local_date: "2026-02-12" },
    });

    await scan();

    expect(
      emitidosByCron(world).map((e) => e.p_entity_id),
      "a marca de já disparado não é consultada: a cobrança sai de novo a cada rodada horária",
    ).toEqual([LEAD_NEW]);
  });

  it("⭐ the same date written in Brazilian style (import/CSV) also matches", async () => {
    world.linhas("crm_leads").push(
      leadPipeline("dddddddd-0000-4000-8000-000000000004", "10/10/2026"),
    );

    await scan();

    expect(
      emitidosByCron(world).map((e) => e.p_entity_id),
      "a data que entrou à brasileira não casa: a regra existe, o operador espera, e nada acontece",
    ).toEqual([LEAD_ATELIE, "dddddddd-0000-4000-8000-000000000004"]);
  });

  it("the scan only acts at ORGANIZATION time — 09:00 in São Paulo, not in UTC", async () => {
    const answer = await scan(TEN_OF_ORG);

    expect(emitidosByCron(world)).toEqual([]);
    expect(answer.status).toBe(200);
  });

  it("rule with crooked configuration is skipped, and does not drop the sisters' sweep", async () => {
    world.linhas("automation_rules").unshift(
      rulePipeline({
        id: RULE_60,
        trigger_config: { pipeline_id: PIPELINE, campo: FIELD, dias: "240" },
      }),
    );

    const answer = await scan();

    expect(emitidosByCron(world).map((e) => e.p_entity_id)).toEqual([LEAD_ATELIE]);
    expect(answer.data.pulados).toEqual({ config_invalida: 1 });
  });

  it("without this trigger's active rule, no funnels are scanned", async () => {
    world.linhas("automation_rules").length = 0;

    await scan();

    expect(
      world.consultas.filter((c) => c.tabela === "crm_leads"),
      "instalação que não pediu a automação foi varrida: evento sem consumer é linha no event_log de quem não usa",
    ).toEqual([]);
  });

  it("only the organization that owns the rule is swept", async () => {
    await scan();

    const varridas = new Set(
      world.consultas
        .filter((c) => c.tabela === "crm_leads" && c.caminho === "organization_id")
        .map((c) => c.valor),
    );
    expect([...varridas]).toEqual([ORG]);
  });

  it("the scan only reads BUSINESS: the date in a contact field (#2791) never triggers", async () => {
    const CONTACT = "cccccccc-0000-4000-8000-00000000000c";
    world.linhas("crm_leads").length = 0;
    world.linhas("crm_leads").push(
      leadPipeline(LEAD_ATELIE, MATCHING, { contact_id: CONTACT, custom_fields: {} }),
    );
    world.linhas("contacts").push({
      id: CONTACT,
      organization_id: ORG,
      custom_fields: { [FIELD]: MATCHING },
    });

    const answer = await scan();

    expect(emitidosByCron(world)).toEqual([]);
    expect(answer.data.emitidos).toBe(0);
    expect(world.consultas.filter((c) => c.tabela === "contacts")).toEqual([]);
  });

  it("no cron secret, doesn't scan anything", async () => {
    const req = new NextRequest("http://localhost/api/v1/cron/lead-date-field-due");
    const response = await GET(req);

    expect(response.status).toBe(403);
    expect(emitidosByCron(world)).toEqual([]);
  });
});

function triggerDoEmissor(): string | null {
  const source = readFileSync(CRON, "utf8");

  const literal = /p_event_type:\s*"([^"]+)"/.exec(source);
  if (literal !== null) return literal[1]!;

  const referencia = /p_event_type:\s*([A-Za-z_$][\w$]*)/.exec(source);
  if (referencia === null) return null;
  if (referencia[1] !== "GATILHO_DE_DATA_DO_FUNIL") return null;

  const mod = new RegExp(
    'import\\s*\\{([^}]*)\\}\\s*from\\s*"@/lib/automation/gatilho-de-data-do-funil"',
  ).exec(source);
  const imported = (mod?.[1] ?? "")
    .split(",")
    .map((name) => name.trim().split(/\s+as\s+/).pop()!)
    .filter(Boolean);

  return imported.includes("GATILHO_DE_DATA_DO_FUNIL")
    ? GATILHO_DE_DATA_DO_FUNIL
    : null;
}

describe("the engine respects the driven event", () => {
  it("⭐ with `rule_id` in the payload, only the pointed rule runs", async () => {

    world.linhas("automation_rules").push(
      rulePipeline({
        id: RULE_60,
        name: "Confirmar a entrega",
        trigger_config: { pipeline_id: PIPELINE, campo: FIELD, dias: -60 },
      }),
    );

    await scan();
    const [emitted] = emitidosByCron(world);
    expect(emitted).toBeDefined();

    const outcome = await runAutomationForEvent(
      dubles.adminAtual.valor as SupabaseClient,
      eventDoCron(emitted!),
    );

    const corridas = world.linhas("automation_rule_runs");
    expect(
      corridas.map((r) => r.rule_id),
      "o evento acordou as duas regras irmãs: a confirmação de entrega saiu junto com o aviso de 240 dias",
    ).toEqual([RULE_240]);
    expect(outcome.status).toBe("ok");
  });

  it("control: without `rule_id`, the same event wakes up both (the mark is not emptiness)", async () => {
    world.linhas("automation_rules").push(
      rulePipeline({
        id: RULE_60,
        name: "Confirmar a entrega",
        trigger_config: { pipeline_id: PIPELINE, campo: FIELD, dias: -60 },
      }),
    );

    await scan();
    const [emitted] = emitidosByCron(world);
    const withoutRule = { ...eventDoCron(emitted!) };
    withoutRule.payload = { local_date: "2026-02-12" };

    await runAutomationForEvent(dubles.adminAtual.valor as SupabaseClient, withoutRule);

    expect(
      world.linhas("automation_rule_runs").map((r) => r.rule_id).sort(),
      "o recorte por `rule_id` não é o que separa as regras — então o caso acima passa por outro motivo",
    ).toEqual([RULE_240, RULE_60].sort());
  });

  it("the key to the lock is rule+lead, not just the lead", () => {
    expect(chaveDeDisparo(RULE_240, LEAD_ATELIE)).toBe(`${RULE_240}:${LEAD_ATELIE}`);
  });
});
