import { readFileSync } from "node:fs";
import path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/add-tag";
import "@/lib/automation/actions/assign-owner";
import { evaluateConditions } from "@/lib/automation/conditions";
import { buildContext } from "@/lib/automation/engine";
import type { ActionCtx } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { createAutomationRuleSchema, ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";

import {
  historicoDeDemonstracao,
  REGRA_ORCAMENTO,
  type MundoDaExecucao,
  REGRA_VIP,
  regrasDeDemonstracao,
  type RegraDeDemonstracao,
} from "../../scripts/lib/automacoes-de-demonstracao";

const ORG = "87500000-0000-4000-8000-000000000001";
const MANAGER = "87500000-0000-4000-8000-000000000002";
const CONTACT = "87500000-0000-4000-8000-000000000003";
const LEAD = "87500000-0000-4000-8000-000000000004";
const PIPELINE = "87500000-0000-4000-8000-000000000005";
const STAGE = "87500000-0000-4000-8000-000000000006";

const WITH_PIPELINE = regrasDeDemonstracao({ pipelineId: PIPELINE, stageId: STAGE, managerId: MANAGER });

function rule(name: string): RegraDeDemonstracao {
  const r = WITH_PIPELINE.find((x) => x.name === name);
  if (!r) throw new Error(`regra "${name}" sumiu das regras de demonstração`);
  return r;
}

function database(rows: Record<string, Record<string, unknown> | null>): SupabaseClient {
  const table = (name: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "update", "eq", "neq", "in", "is", "order", "limit"]) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: rows[name] ?? null, error: null });
    chain.then = (resolves: (v: { error: null }) => unknown) => resolves({ error: null });
    return chain;
  };
  return { from: table } as unknown as SupabaseClient;
}


function eventOfMessage(body: string): EventRow {
  return {
    id: "87500000-1111-4000-8000-000000000001",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: ENTIDADE_ESPERADA_POR_GATILHO["message.received"],
    entity_id: "87500000-1111-4000-8000-000000000002",
    payload: { contact_id: CONTACT, direction: "inbound", type: "text", body_preview: body },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

function eventOfLeadCreated(): EventRow {
  return {
    id: "87500000-1111-4000-8000-000000000003",
    organization_id: ORG,
    event_type: "lead.created",
    entity_kind: ENTIDADE_ESPERADA_POR_GATILHO["lead.created"],
    entity_id: LEAD,
    payload: { lead_id: LEAD },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

const CONTACT_ROW = { id: CONTACT, organization_id: ORG, name: "Contact", tags: [] };

function worldInDatabase(world: MundoDaExecucao): SupabaseClient {
  const rows: Record<string, Record<string, unknown> | null> = {
    crm_leads: world.lead ? { id: LEAD, organization_id: ORG, contact_id: null, tags: world.lead.tags } : null,
    contacts: CONTACT_ROW,
    user_organizations: world.gerenteNaOrganizacao ? { user_id: MANAGER, role: "manager" } : null,
  };
  const write = { error: world.escritaFalhou ? { message: world.escritaFalhou } : null };
  const table = (name: string) => {
    let escrevendo = false;
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "is", "order", "limit"]) chain[m] = () => chain;
    chain.update = () => {
      escrevendo = true;
      return chain;
    };
    chain.maybeSingle = async () => ({ data: rows[name] ?? null, error: null });
    chain.then = (resolves: (v: unknown) => unknown) => resolves(escrevendo ? write : { error: null });
    return chain;
  };


  const rpc = async (fn: string, args: Record<string, unknown>) => {
    if (fn !== "fn_lead_adicionar_etiquetas" && fn !== "fn_contato_adicionar_etiquetas") return { error: null };
    if (world.escritaFalhou) return { data: null, error: { message: world.escritaFalhou } };
    const row = rows[fn === "fn_lead_adicionar_etiquetas" ? "crm_leads" : "contacts"];
    if (!row) return { data: null, error: null };
    const before = (row.tags as string[] | undefined) ?? [];
    const added = [...new Set(args.p_etiquetas as string[])].filter((t) => !before.includes(t));
    return { data: { tags: [...before, ...added], adicionadas: added }, error: null };
  };
  return { from: table, rpc } as unknown as SupabaseClient;
}

describe("demo rules", () => {
  it("all go through the API's createAutomationRuleSchema — with and without the Vivo CRM funnel", () => {
    const withoutPipeline = regrasDeDemonstracao({ pipelineId: null, stageId: null, managerId: MANAGER });
    expect(withoutPipeline.length, "sem funil a regra de aniversário sai").toBe(WITH_PIPELINE.length - 1);
    for (const r of WITH_PIPELINE) {
      const v = createAutomationRuleSchema.safeParse(r);
      expect(v.success ? null : JSON.stringify(v.error.issues), `"${r.name}"`).toBeNull();
    }
  });

  it("the budget rule field is a key that the message trigger ISSUES", () => {


    const baseline = readFileSync(path.join(process.cwd(), "supabase/baseline.sql"), "utf8");
    const emissor = /FUNCTION "public"\."fn_emit_message_event"\(\)[\s\S]*?\$\$;/.exec(baseline)?.[0] ?? "";
    expect(emissor, "fn_emit_message_event não encontrada no baseline").toContain("'message.received'");
    const field = rule(REGRA_ORCAMENTO).conditions[0]!.field;
    expect(field.startsWith("event."), "condição de mensagem lê o payload, que mora em `event`").toBe(true);
    expect(emissor).toContain(`'${field.slice("event.".length)}'`);
  });

  it("the CASA budget rule with the message that requests a budget, and only with it", async () => {
    const admin = database({ contacts: CONTACT_ROW });
    const ask = await buildContext(admin, eventOfMessage("Oi! Queria um orçamento do pacote completo"));
    const notAsk = await buildContext(admin, eventOfMessage("Bom dia, tudo bem?"));

    expect(evaluateConditions(rule(REGRA_ORCAMENTO).conditions, ask)).toBe(true);
    expect(evaluateConditions(rule(REGRA_ORCAMENTO).conditions, notAsk)).toBe(false);

    expect(evaluateConditions([{ field: "direction", op: "eq" as const, value: "inbound" }], ask)).toBe(false);
  });

  it("the VIP rule matches the lead that is born with the tag, and not the others", async () => {
    const vip = await buildContext(
      database({ crm_leads: { id: LEAD, organization_id: ORG, contact_id: null, tags: ["vip"] } }),
      eventOfLeadCreated(),
    );
    const common = await buildContext(
      database({ crm_leads: { id: LEAD, organization_id: ORG, contact_id: null, tags: ["novo"] } }),
      eventOfLeadCreated(),
    );
    expect(evaluateConditions(rule(REGRA_VIP).conditions, vip)).toBe(true);
    expect(evaluateConditions(rule(REGRA_VIP).conditions, common)).toBe(false);
  });

  it("assign_owner works in the VIP rule trigger — and, since #3974, also in the business WITH message trigger", async () => {
    const executor = getAction("assign_owner");
    expect(executor, "assign_owner não registrado").toBeDefined();
    const config = rule(REGRA_VIP).actions.find((a) => a.type === "assign_owner")!.config;
    const admin = database({
      crm_leads: { id: LEAD, organization_id: ORG, contact_id: null, tags: ["vip"] },
      contacts: CONTACT_ROW,
      user_organizations: { user_id: MANAGER, role: "manager" },
    });

    const ctxWith = (adminOfCase: SupabaseClient) => async (event: EventRow): Promise<ActionCtx> => ({
      admin: adminOfCase,
      serviceBoundaries: new Map(),
      organizationId: ORG,
      ruleId: "regra",
      ruleName: REGRA_VIP,
      event: event,
      context: await buildContext(adminOfCase, event),
      requestId: event.id,
    });

    expect((await executor!.execute(await ctxWith(admin)(eventOfLeadCreated()), config)).status).toBe("success");

    const adminWithDeal = database({
      contacts: CONTACT_ROW,
      crm_leads: { id: LEAD, organization_id: ORG, contact_id: CONTACT, status: "open", tags: [] },
      user_organizations: { user_id: MANAGER, role: "manager" },
    });
    expect(
      (await executor!.execute(await ctxWith(adminWithDeal)(eventOfMessage("orçamento")), config)).status,
    ).toBe("success");



    const adminWithoutDeal = database({ contacts: CONTACT_ROW, user_organizations: { user_id: MANAGER, role: "manager" } });
    expect(
      await executor!.execute(await ctxWith(adminWithoutDeal)(eventOfMessage("orçamento")), config),
    ).toMatchObject({ status: "skipped", detail: { reason: "missing_input" } });
  });
});

describe("demo history", () => {
  const history = historicoDeDemonstracao(MANAGER);

  it("brings the three outcomes of the Activity tab", () => {
    expect(new Set(history.map((h) => h.status))).toEqual(new Set(["success", "partial", "failed"]));
  });

  it("each execution describes THE ACTIONS OF ITS rule: one per action, in order, and only of the rule that always exists", () => {
    const withoutPipeline = regrasDeDemonstracao({ pipelineId: null, stageId: null, managerId: MANAGER });
    for (const h of history) {
      const owner = withoutPipeline.find((r) => r.name === h.regra);
      expect(owner, `a execução aponta para "${h.regra}", que não existe sem o funil`).toBeDefined();
      expect(h.actions_result.map((a) => a.type), `"${h.regra}" (${h.status})`).toEqual(
        owner!.actions.map((a) => a.type),
      );
    }
  });

  it("the execution status is what the engine would aggregate from the results of the actions", () => {
    for (const h of history) {
      const notFeitas = h.actions_result.filter((a) => a.status === "failed" || a.status === "skipped").length;
      const expected = notFeitas === 0 ? "success" : notFeitas === h.actions_result.length ? "failed" : "partial";
      expect(h.status, `execução de "${h.regra}"`).toBe(expected);
    }
  });

  it("each execution is POSSIBLE: the rule matches its world, and real actions return what it records", async () => {
    for (const h of history) {
      const owner = rule(h.regra);
      const event =
        owner.trigger_event === "lead.created"
          ? eventOfLeadCreated()
          : owner.trigger_event === "message.received"
            ? eventOfMessage(h.mundo.mensagem ?? "")
            : null;
      if (!event) throw new Error(`gatilho "${owner.trigger_event}" sem evento de teste`);

      const admin = worldInDatabase(h.mundo);
      const context = await buildContext(admin, event);
      expect(
        evaluateConditions(owner.conditions, context),
        `"${h.regra}" (${h.status}): a condição não casa no mundo desta execução — o motor nem a executaria`,
      ).toBe(true);

      const results = [];
      for (const action of owner.actions) {
        const executor = getAction(action.type);
        expect(executor, `${action.type} não registrado`).toBeDefined();
        results.push(
          await executor!.execute(
            {
              admin,
              serviceBoundaries: new Map(),
              organizationId: ORG,
              ruleId: "regra",
              ruleName: owner.name,
              event: event,
              context,
              requestId: event.id,
            },
            action.config,
          ),
        );
      }
      expect(results, `"${h.regra}" (${h.status}): o motor gravaria outra coisa neste mundo`).toEqual(
        h.actions_result,
      );
    }
  });

  it("every error code or reason is one that the actual action returns", () => {
    for (const h of history) {
      for (const a of h.actions_result) {
        const code = a.error ?? (a.detail?.reason as string | undefined);
        if (code === undefined) continue;


        if (code === h.mundo.escritaFalhou) continue;
        const source = readFileSync(
          path.join(process.cwd(), "lib/automation/actions", `${a.type.replaceAll("_", "-")}.ts`),
          "utf8",
        );
        expect(source, `${a.type} nunca devolve "${code}"`).toContain(`"${code}"`);
      }
    }
  });
});
