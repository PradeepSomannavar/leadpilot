import { readFileSync } from "node:fs";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  aniversarioDoAviso,
  aniversariosAlvo,
  anoDoAniversario,
  configDoAniversario,
} from "@/lib/automation/aniversario-do-contato";
import { env } from "@/lib/env";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";

const dubles = vi.hoisted(() => ({
  auditar: vi.fn(async () => undefined),
  adminAtual: { valor: null as unknown },
}));

vi.mock("@/lib/audit", () => ({ audit: dubles.auditar }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => dubles.adminAtual.valor,
}));

import { GET } from "@/app/api/v1/cron/contact-birthdays/route";

const CRON = path.join(process.cwd(), "app/api/v1/cron/contact-birthdays/route.ts");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const RULE_IN_DAY = "11111111-0000-4000-8000-000000000001";
const RULE_TEN_DAYS = "22222222-0000-4000-8000-000000000002";
const CONTACT = "dddddddd-0000-4000-8000-000000000001";


const NOVE_OF_ORG = new Date("2026-09-15T12:00:00.000Z");

type Row = Record<string, unknown>;


function valueInPath(row: Row, pathLocal: string): unknown {
  const parts = pathLocal.split("->>");
  let current: unknown = row;
  for (const part of parts) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Row)[part];
  }
  if (parts.length > 1 && typeof current === "number") return String(current);
  return current;
}


class WorldFalse {
  readonly eventos: Row[] = [];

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
        entity_kind: args.p_entity_kind,
        entity_id: args.p_entity_id,
        payload: args.p_payload,
        created_at: new Date().toISOString(),
      });
    }
    return { data: null, error: null };
  }

  linhas(table: string): Row[] {
    if (!this.tabelas[table]) this.tabelas[table] = [];
    return this.tabelas[table]!;
  }
}

class QueryFalse implements PromiseLike<{ data: Row[] | null; error: null }> {
  private filtros: Array<(l: Row) => boolean> = [];
  private teto: number | null = null;

  constructor(
    private readonly mundo: WorldFalse,
    private readonly tabela: string,
  ) {}

  select(): this {
    return this;
  }

  eq(pathLocal: string, value: unknown): this {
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

  gte(pathLocal: string, value: string): this {
    this.filtros.push((l) => String(valueInPath(l, pathLocal) ?? "") >= value);
    return this;
  }

  limit(n: number): this {
    this.teto = n;
    return this;
  }

  then<TResult>(
    onfulfilled?: ((v: { data: Row[] | null; error: null }) => TResult | PromiseLike<TResult>) | null,
  ): PromiseLike<TResult> {
    const match = this.mundo
      .linhas(this.tabela)
      .filter((l) => this.filtros.every((f) => f(l)));
    const date = this.teto === null ? match : match.slice(0, this.teto);
    return Promise.resolve({ data: date, error: null }).then(
      onfulfilled ?? ((v) => v as unknown as TResult),
    );
  }
}

function rule(id: string, triggerConfig: Row): Row {
  return {
    id,
    organization_id: ORG,
    name: "Aniversário",
    trigger_event: "contact.birthday",
    is_active: true,
    conditions: [],
    actions: [{ type: "add_tag", config: { tags: ["aniversario"] } }],
    trigger_config: triggerConfig,
  };
}


function contact(id: string, md: number): Row {
  return {
    id,
    organization_id: ORG,
    name: "Client",
    tags: [],
    birthdate: null,
    birthday_md: md,
    is_blocked: false,
    phone_number: "+5511999999999",
  };
}

function worldWith(rules: Row[], contacts: Row[] = []): WorldFalse {
  return new WorldFalse({
    automation_rules: rules,
    organizations: [{ id: ORG, timezone: "America/Sao_Paulo" }],
    contacts: contacts,
    event_log: [],
  });
}

let world: WorldFalse;

beforeEach(() => {
  dubles.auditar.mockClear();
  (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = "segredo_do_cron";
});

afterEach(() => {
  vi.useRealTimers();
});

async function scan(
  when: Date,
): Promise<{ status: number; data: Record<string, unknown> }> {
  vi.useFakeTimers();
  vi.setSystemTime(when);
  const req = new NextRequest("http://localhost/api/v1/cron/contact-birthdays", {
    headers: { authorization: "Bearer segredo_do_cron" },
  });
  const res = await GET(req);
  const body = (await res.json()) as { data: Record<string, unknown> };
  vi.useRealTimers();
  return { status: res.status, data: body.data };
}


function entityThatCronEmits(): string | null {
  const m = /p_entity_kind:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}


function triggerThatCronEmits(): string | null {
  const m = /p_event_type:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}

describe("the early warning calendar account", () => {
  it("missing configuration is worth 0 — that's what every old rule has in the bank", () => {
    expect(configDoAniversario(undefined)).toEqual({ dias_antecedencia: 0 });
    expect(configDoAniversario({})).toEqual({ dias_antecedencia: 0 });
    expect(configDoAniversario({ dias_antecedencia: 0 })).toEqual({ dias_antecedencia: 0 });
    expect(configDoAniversario({ dias_antecedencia: 10 })).toEqual({ dias_antecedencia: 10 });
  });

  it("crooked value does not turn into 0 silent: returns null", () => {
    for (const torto of [-1, 366, 1.5, "10", [], true]) {
      expect(
        configDoAniversario({ dias_antecedencia: torto }),
        `aceitou dias_antecedencia=${JSON.stringify(torto)}`,
      ).toBeNull();
    }
  });

  it("N=0 pursues the day itself; N=10, ten days before", () => {
    expect(aniversariosAlvo("2026-09-15", 0)).toEqual([915]);
    expect(aniversarioDoAviso("2026-09-05", 10)).toBe("2026-09-15");
    expect(aniversariosAlvo("2026-09-05", 10)).toEqual([915]);
  });

  it("⭐ turn of the MONTH: 10 days before 10/5 is 9/25", () => {
    expect(aniversariosAlvo("2026-09-25", 10)).toEqual([1005]);
  });

  it("⭐ New Year's Eve: 10 days before 01/05 falls on 12/26 of the previous year", () => {
    expect(aniversarioDoAviso("2026-12-26", 10)).toBe("2027-01-05");
    expect(aniversariosAlvo("2026-12-26", 10)).toEqual([105]);


    expect(anoDoAniversario("2027-01-05")).toBe(2027);
  });

  it("⭐ February 29: in a non-leap year, the 28th corresponds to the 29th, with N together", () => {


    expect(aniversariosAlvo("2026-02-18", 10)).toEqual([228, 229]);

    expect(aniversariosAlvo("2028-02-19", 10)).toEqual([229]);

    expect(aniversariosAlvo("2026-02-28", 0)).toEqual([228, 229]);
    expect(aniversariosAlvo("2028-02-28", 0)).toEqual([228]);
  });
});

describe("the birthday scan in advance", () => {
  it("the device sees the emitter (positive control)", () => {
    expect(triggerThatCronEmits()).toBe("contact.birthday");
    expect(entityThatCronEmits()).toBe(ENTIDADE_ESPERADA_POR_GATILHO["contact.birthday"]);
  });

  it("⭐ N=0 goes off ON THE DAY, at 9am local time — and only there", async () => {
    world = worldWith([rule(RULE_IN_DAY, {})], [contact(CONTACT, 915)]);
    dubles.adminAtual.valor = world;

    const answer = await scan(NOVE_OF_ORG);

    expect(answer.data.emitidos).toBe(1);
    const [emitted] = world.eventos;
    expect(emitted!.p_payload).toMatchObject({
      rule_id: RULE_IN_DAY,
      dias_antecedencia: 0,
      data_do_aniversario: "2026-09-15",
      ano_do_aniversario: 2026,
      local_date: "2026-09-15",
    });
  });

  it("N=0 outside the set time does not fire (the time remains 9am local time)", async () => {
    world = worldWith([rule(RULE_IN_DAY, {})], [contact(CONTACT, 915)]);
    dubles.adminAtual.valor = world;

    const answer = await scan(new Date("2026-09-15T13:00:00.000Z"));

    expect(answer.data.emitidos).toBe(0);
    expect(world.eventos).toHaveLength(0);
  });

  it("⭐ N=10 triggers TEN DAYS IN ADVANCE, not on the day", async () => {
    world = worldWith(
      [rule(RULE_TEN_DAYS, { dias_antecedencia: 10 })],


      [contact(CONTACT, 925), contact("dddddddd-0000-4000-8000-000000000002", 915)],
    );
    dubles.adminAtual.valor = world;

    const answer = await scan(NOVE_OF_ORG);

    expect(answer.data.emitidos).toBe(1);
    const [emitted] = world.eventos;
    expect(emitted!.p_entity_id).toBe(CONTACT);
    expect(emitted!.p_payload).toMatchObject({
      dias_antecedencia: 10,
      data_do_aniversario: "2026-09-25",
    });
  });

  it("⭐ two rounds on the same day DO NOT repeat the warning (annual lock)", async () => {
    world = worldWith(
      [rule(RULE_TEN_DAYS, { dias_antecedencia: 10 })],
      [contact(CONTACT, 925)],
    );
    dubles.adminAtual.valor = world;

    const first = await scan(NOVE_OF_ORG);
    const second = await scan(new Date("2026-09-15T12:30:00.000Z"));

    expect(first.data.emitidos).toBe(1);
    expect(
      second.data.emitidos,
      "a segunda rodada do dia reemitiu: o contato recebe dois avisos do mesmo aniversário",
    ).toBe(0);
    expect(world.eventos).toHaveLength(1);
    expect((second.data.pulados as Record<string, number>).ja_emitido).toBe(1);
  });

  it("⭐ the NEXT YEAR round will be broadcast again — the lock is for anniversary, not forever", async () => {
    world = worldWith(
      [rule(RULE_TEN_DAYS, { dias_antecedencia: 10 })],
      [contact(CONTACT, 105)],
    );
    dubles.adminAtual.valor = world;


    const first = await scan(new Date("2025-12-26T12:00:00.000Z"));

    const second = await scan(new Date("2026-12-26T12:00:00.000Z"));

    expect(first.data.emitidos).toBe(1);
    expect(second.data.emitidos).toBe(1);
    expect(
      world.eventos.map((e) => (e.p_payload as Row).ano_do_aniversario),
      "a virada de ano não pode nem duplicar nem silenciar o aniversário seguinte",
    ).toEqual([2026, 2027]);
  });

  it("⭐ two rules with different N do not agree together", async () => {
    world = worldWith(
      [rule(RULE_IN_DAY, {}), rule(RULE_TEN_DAYS, { dias_antecedencia: 10 })],
      [contact(CONTACT, 915), contact("dddddddd-0000-4000-8000-000000000002", 925)],
    );
    dubles.adminAtual.valor = world;

    await scan(NOVE_OF_ORG);



    const byRule = world.eventos.map((e) => [
      (e.p_payload as Row).rule_id,
      e.p_entity_id,
    ]);
    expect(byRule).toEqual([
      [RULE_IN_DAY, CONTACT],
      [RULE_TEN_DAYS, "dddddddd-0000-4000-8000-000000000002"],
    ]);
  });

  it("event before #3726 (without rule_id) continues to block the day", async () => {
    world = worldWith([rule(RULE_IN_DAY, {})], [contact(CONTACT, 915)]);

    world.linhas("event_log").push({
      organization_id: ORG,
      event_type: "contact.birthday",
      entity_id: CONTACT,
      payload: { local_date: "2026-09-15" },
      created_at: "2026-09-15T12:00:00.000Z",
    });
    dubles.adminAtual.valor = world;

    const answer = await scan(NOVE_OF_ORG);

    expect(
      answer.data.emitidos,
      "o deploy do meio-dia parabenizou de novo quem já tinha recebido às 9h",
    ).toBe(0);
  });

  it("crooked configuration does not knock the sisters down: it is jumped and the other wheel", async () => {
    world = worldWith(
      [
        rule("33333333-0000-4000-8000-000000000003", { dias_antecedencia: -5 }),
        rule(RULE_IN_DAY, {}),
      ],
      [contact(CONTACT, 915)],
    );
    dubles.adminAtual.valor = world;

    const answer = await scan(NOVE_OF_ORG);

    expect(answer.data.emitidos).toBe(1);
    expect((answer.data.pulados as Record<string, number>).config_invalida).toBe(1);
  });

  it("the round that issued audit; the one that did not issue, no", async () => {
    world = worldWith([rule(RULE_IN_DAY, {})], [contact(CONTACT, 915)]);
    dubles.adminAtual.valor = world;
    await scan(NOVE_OF_ORG);
    expect(dubles.auditar).toHaveBeenCalledTimes(1);

    dubles.auditar.mockClear();
    world = worldWith([rule(RULE_IN_DAY, {})], [contact(CONTACT, 401)]);
    dubles.adminAtual.valor = world;
    await scan(NOVE_OF_ORG);
    expect(dubles.auditar).not.toHaveBeenCalled();
  });
});
