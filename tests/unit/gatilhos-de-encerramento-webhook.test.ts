// @vitest-environment node
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  audit: vi.fn(),
  criarClientAdmin: vi.fn(),
}));

vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => deps.criarClientAdmin() }));


vi.mock("@/lib/automation/outbound-url", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertSafeOutboundUrl: () => undefined,
}));
vi.mock("@/lib/automation/outbound-ip", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertDestinoResolvidoSeguro: async () => undefined,
}));

import { runAutomationForEvent, buildContext } from "@/lib/automation/engine";
import { automationRulesHandler } from "@/lib/automation/engine.handler";
import { ENTIDADE_ESPERADA_POR_GATILHO, TRIGGER_EVENTS } from "@/lib/schemas/webhooks";
import { TRIGGER_LABELS } from "@/app/app/webhooks/_components/labels";
import { idDaEntrega } from "@/lib/automation/actions/call-webhook";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD_ID = "55555555-5555-4555-8555-555555555555";
const CONTACT_ID = "66666666-6666-4666-8666-666666666666";
const ANA = "99999999-0000-4000-8000-000000000001";
const BETO = "99999999-0000-4000-8000-000000000002";
const RULE_GAIN = "77777777-7777-4777-8777-777777777701";
const RULE_ASSIGNMENT = "77777777-7777-4777-8777-777777777702";
const RULE_ASSIGNMENT_OPTIN = "77777777-7777-4777-8777-777777777703";


const TRIGGERS_NEW = ["lead.won", "lead.lost", "lead.reopened", "lead.assigned"] as const;

type Row = Record<string, unknown>;

function databaseFalse(tables: Record<string, Row[]>): SupabaseClient {
  const customer = {
    from(table: string) {
      const filters: Array<(l: Row) => boolean> = [];
      let inserida: Row | null = null;
      const rows = (): Row[] =>
        inserida
          ? [inserida]
          : (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
      const query = {
        select: () => query,
        order: () => query,
        update: () => query,
        eq: (column: string, value: unknown) => {
          filters.push((l) => l[column] === value);
          return query;
        },
        in: (column: string, values: unknown[]) => {
          filters.push((l) => values.includes(l[column]));
          return query;
        },
        insert: (payload: Row) => {
          inserida = { id: randomUUID(), ...payload };
          (tables[table] ??= []).push(inserida);
          return query;
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve({ data: rows(), error: null }).then(ok, error),
      };
      return query;
    },
    rpc: (functionValue: string, args: { p_org: string; p_ids: string[] }) => {
      if (functionValue !== "fn_nomes_dos_membros") {
        return Promise.resolve({ data: null, error: { message: "rpc inesperado" } });
      }
      const ofOrg = (tables.user_organizations ?? [])
        .filter((v) => v.organization_id === args.p_org)
        .map((v) => String(v.user_id));
      return Promise.resolve({
        data: args.p_ids
          .filter((id) => ofOrg.includes(id))
          .map((id) => ({
            user_id: id,
            full_name: id === ANA ? "Ana Souza" : "Beto Lima",
            email: `${id.slice(0, 4)}@estudio.test`,
          })),
        error: null,
      });
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              id,
              email: `${id.slice(0, 4)}@estudio.test`,
              user_metadata: { full_name: id === ANA ? "Ana Souza" : "Beto Lima" },
            },
          },
          error: null,
        }),
      },
    },
  };
  return customer as unknown as SupabaseClient;
}


function leadRow(extra: Row = {}): Row {
  return {
    id: LEAD_ID,
    organization_id: ORG,
    contact_id: CONTACT_ID,
    title: "Pedido #42",
    status: "won",
    pipeline_id: "pipe-1",
    stage_id: "stage-won",
    value_cents: 50_000,
    currency: "BRL",
    tags: ["vip"],
    custom_fields: {},
    won_reason: null,
    lost_reason: null,
    closed_at: "2026-10-03T12:00:00.000Z",
    source: "whatsapp",
    created_at: "2026-10-01T09:00:00.000Z",
    owner_user_id: ANA,
    owner_agent_id: null,
    owner_kind: "user",
    organization_secret: "nao-pode-sair",
    ...extra,
  };
}

function event(eventType: string, payload: Row, id: string, kind = "lead"): EventRow {
  return {
    id,
    organization_id: ORG,
    event_type: eventType,
    entity_kind: kind,
    entity_id: LEAD_ID,
    payload,
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: "2026-10-03T12:00:00.000Z",
  };
}

type Body = {
  event: string;
  delivery_id: string;
  happened_at: string;
  data: Record<string, unknown>;
};

const corpos: Body[] = [];
const headers: Array<Record<string, string | string[] | undefined>> = [];
let url = "";
let closeReceptor: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  const server = createServer((req, response) => {
    const pieces: Buffer[] = [];
    req.on("data", (c: Buffer) => pieces.push(c));
    req.on("end", () => {
      headers.push(req.headers);
      corpos.push(JSON.parse(Buffer.concat(pieces).toString("utf8")) as Body);
      response.writeHead(200);
      response.end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  url = `http://127.0.0.1:${port}/hook`;
  closeReceptor = () => new Promise((resolve) => server.close(() => resolve()));
});

afterAll(async () => {
  await closeReceptor();
});

beforeEach(() => {
  corpos.length = 0;
  headers.length = 0;
});


function scenario(ruleExtra: Row[] = []): { banco: SupabaseClient; tabelas: Record<string, Row[]> } {
  const actionsGain = [{ type: "call_webhook", config: { url } }];
  const tables: Record<string, Row[]> = {
    automation_rules: [
      {
        id: RULE_GAIN,
        organization_id: ORG,
        trigger_event: "lead.won",
        is_active: true,
        name: "Avisa o faturamento quando ganhar",
        conditions: [],
        actions: actionsGain,
      },
      {
        id: RULE_ASSIGNMENT,
        organization_id: ORG,
        trigger_event: "lead.assigned",
        is_active: true,
        name: "Avisa a troca de responsável",
        conditions: [],
        actions: [{ type: "call_webhook", config: { url } }],
      },
      {
        id: RULE_ASSIGNMENT_OPTIN,
        organization_id: ORG,
        trigger_event: "lead.assigned",
        is_active: true,
        name: "Avisa a troca com o responsável identificado",
        conditions: [],
        actions: [{ type: "call_webhook", config: { url, include_owner: true } }],
      },
      ...ruleExtra,
    ],
    crm_leads: [leadRow()],
    contacts: [
      {
        id: CONTACT_ID,
        organization_id: ORG,
        name: "Fulano da Silva",
        display_name: "Fulano",
        email: "fulano@example.com",
        phone_number: "+5511999990000",
        tags: ["lead"],
        created_at: "2026-10-01T09:00:00.000Z",
      },
    ],
    automation_rule_runs: [],
    user_organizations: [ANA, BETO].map((user_id) => ({ user_id, organization_id: ORG })),
  };
  const database = databaseFalse(tables);
  deps.criarClientAdmin.mockReturnValue(database);
  return { banco: database, tabelas: tables };
}

describe("closure, reopening and change of person responsible triggers (#1528)", () => {

  it("drag and button: the SAME event, the SAME body from end to end", async () => {
    const { banco: database, tabelas: tables } = scenario();
    const actions = tables.automation_rules![0]!.actions as Array<{ type: string; config: Row }>;


    await runAutomationForEvent(database, event("lead.won", { lead_id: LEAD_ID, value_cents: 50_000 }, "evt-arrasto"));
    await runAutomationForEvent(database, event("lead.won", { lead_id: LEAD_ID, value_cents: 50_000 }, "evt-botao"));

    expect(corpos, "a regra lead.won não rodou nos dois caminhos").toHaveLength(2);
    expect(corpos[0]!.event).toBe("lead.won");
    expect(corpos[1]!.event).toBe("lead.won");
    expect(corpos[0]!.data).toEqual(corpos[1]!.data);


    const lead = corpos[0]!.data.lead as Row;
    expect(lead.value_cents).toBe(50_000);
    expect(lead.currency).toBe("BRL");
    expect(lead.closed_at).toBe("2026-10-03T12:00:00.000Z");
    expect(corpos[0]!.data.lead_id).toBe(LEAD_ID);

    expect(JSON.stringify(corpos[0]!.data)).not.toContain("nao-pode-sair");


    expect(corpos[0]!.delivery_id).toBe(idDaEntrega("evt-arrasto", RULE_GAIN, 0, actions));
    expect(corpos[1]!.delivery_id).toBe(idDaEntrega("evt-botao", RULE_GAIN, 0, actions));
    expect(corpos[0]!.delivery_id).not.toBe(corpos[1]!.delivery_id);

    const runs = tables.automation_rule_runs!;
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => r.status === "success")).toBe(true);
  });

  it("loss: the same body in both paths, with lost_reason in the lead", async () => {
    const { banco: database, tabelas: tables } = scenario([
      {
        id: "77777777-7777-4777-8777-777777777704",
        organization_id: ORG,
        trigger_event: "lead.lost",
        is_active: true,
        name: "Avisa a perda",
        conditions: [],
        actions: [{ type: "call_webhook", config: { url } }],
      },
    ]);
    const loss = { lead_id: LEAD_ID, lost_reason: "Price" };
    tables.crm_leads![0] = leadRow({ status: "lost", lost_reason: "Price" });
    await runAutomationForEvent(database, event("lead.lost", loss, "evt-perda-arrasto"));
    await runAutomationForEvent(database, event("lead.lost", loss, "evt-perda-botao"));

    expect(corpos).toHaveLength(2);
    expect(corpos[0]!.data).toEqual(corpos[1]!.data);
    expect(corpos[0]!.data.lost_reason).toBe("Price");
    expect((corpos[0]!.data.lead as Row).lost_reason).toBe("Price");
    expect((corpos[0]!.data.lead as Row).closed_at).toBe("2026-10-03T12:00:00.000Z");
  });

  it("reopening: a closed lead that returns to the open stage triggers", async () => {
    const { banco: database, tabelas: tables } = scenario([
      {
        id: "77777777-7777-4777-8777-777777777705",
        organization_id: ORG,
        trigger_event: "lead.reopened",
        is_active: true,
        name: "Avisa a reabertura",
        conditions: [],
        actions: [{ type: "call_webhook", config: { url } }],
      },
    ]);

    tables.crm_leads![0] = leadRow({ status: "open", closed_at: null });

    await runAutomationForEvent(database, event("lead.reopened", { lead_id: LEAD_ID }, "evt-reabertura"));

    expect(corpos).toHaveLength(1);
    expect(corpos[0]!.event).toBe("lead.reopened");
    expect((corpos[0]!.data.lead as Row).status).toBe("open");
  });

  it("switch of responsible: fires WITHOUT internal UUID in raw body", async () => {
    const { banco: database, tabelas: tables } = scenario();
    const assignment = {
      lead_id: LEAD_ID,
      from_user_id: ANA,
      to_user_id: BETO,
      from_agent_id: null,
      to_agent_id: null,
      owner_kind: "user",
    };

    tables.crm_leads![0] = leadRow({ owner_user_id: BETO });

    await runAutomationForEvent(database, event("lead.assigned", assignment, "evt-atribuicao"));


    expect(corpos).toHaveLength(2);
    const withoutOptIn = corpos.find((c) => c.delivery_id === idDaEntrega("evt-atribuicao", RULE_ASSIGNMENT, 0, [{ type: "call_webhook", config: { url } }]));
    const withOptIn = corpos.find(
      (c) =>
        c.delivery_id ===
        idDaEntrega("evt-atribuicao", RULE_ASSIGNMENT_OPTIN, 0, [
          { type: "call_webhook", config: { url, include_owner: true } },
        ]),
    );
    expect(withoutOptIn, "a regra sem opt-in não entregou").toBeDefined();
    expect(withOptIn, "a regra com opt-in não entregou").toBeDefined();

    const raw = JSON.stringify(withoutOptIn!.data);
    expect(raw).not.toContain(ANA);
    expect(raw).not.toContain(BETO);
    expect(raw).not.toContain("from_user_id");
    expect(raw).not.toContain("to_user_id");
    expect(withoutOptIn!.data).not.toHaveProperty("owner");

    expect(withoutOptIn!.data.lead_id).toBe(LEAD_ID);
    expect(withoutOptIn!.data.owner_kind).toBe("user");



    expect(withOptIn!.data.owner).toEqual({ kind: "user", id: BETO, name: "Beto Lima" });
  });

  it("the same reprocessed event delivers the SAME id (receiver deduplicates)", async () => {
    const { banco: database } = scenario();
    const row = event("lead.won", { lead_id: LEAD_ID, value_cents: 50_000 }, "evt-reprocessado");

    await runAutomationForEvent(database, row);
    await runAutomationForEvent(database, row);

    expect(corpos).toHaveLength(2);
    expect(corpos[0]!.delivery_id).toBe(corpos[1]!.delivery_id);

    expect(corpos[0]!.happened_at).toBe(corpos[1]!.happened_at);
  });

  it("buildContext hydrates the lead and contact from the bank trigger line", async () => {
    const { banco: database } = scenario();
    const context = await buildContext(database, event("lead.won", { lead_id: LEAD_ID }, "evt-contexto"));

    expect((context.lead as Row).id).toBe(LEAD_ID);
    expect((context.contact as Row).id).toBe(CONTACT_ID);
    expect(context.event).toEqual({ lead_id: LEAD_ID });
  });

  it("guard keeps refusing legacy lead.stage_changed with entity_kind='lead'", async () => {
    const { banco: database, tabelas: tables } = scenario([
      {
        id: "77777777-7777-4777-8777-777777777706",
        organization_id: ORG,
        trigger_event: "lead.stage_changed",
        is_active: true,
        name: "Avisa mudança de etapa",
        conditions: [],
        actions: [{ type: "call_webhook", config: { url } }],
      },
    ]);

    const result = await runAutomationForEvent(
      database,
      event("lead.stage_changed", { lead_id: LEAD_ID, status: "won" }, "evt-legado", "lead"),
    );

    expect(result.status).toBe("skipped");
    expect(result.detail).toBe("entity_kind_mismatch");
    expect(corpos).toHaveLength(0);
    expect(tables.automation_rule_runs).toHaveLength(0);
  });
});

describe("the bank trigger: the single source of the four triggers", () => {
  const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const EMISSAO = "perform public.emit_event(";


  function bodyTrigger(): string {
    const definitions = [
      ...BASELINE.matchAll(
        /create or replace function public\.fn_emit_event_on_lead_change\(\)[\s\S]*?as \$\$([\s\S]*?)\$\$/g,
      ),
    ];
    const last = definitions.at(-1)?.[1];
    if (!last) throw new Error("não encontrei fn_emit_event_on_lead_change na baseline.sql");
    return last;
  }

  it("only issues when the fact HAS CHANGED — without change, there is no event and there is no delivery", () => {
    const body = bodyTrigger();

    expect(body).toContain("if tg_op = 'INSERT' then");

    expect(body).toContain("if new.status is distinct from old.status then");
    expect(body).toContain("if new.owner_user_id is distinct from old.owner_user_id");
    expect(body.indexOf(EMISSAO)).toBeGreaterThan(body.indexOf("is distinct from"));
  });

  it("emits all four, with payload that is a pure function of the line (idempotent)", () => {
    const body = bodyTrigger();
    expect(body.split(EMISSAO)).toHaveLength(5);
    expect(body).toContain("'lead.won'");
    expect(body).toContain("'lead.lost'");
    expect(body).toContain("'lead.reopened'");
    expect(body).toContain("'lead.assigned'");


    expect(body).toContain("'lead_id', new.id, 'value_cents', new.value_cents");
    expect(body).toContain("'lead_id', new.id, 'lost_reason', new.lost_reason");
    expect(body).toContain("'owner_kind', new.owner_kind");
  });
});
