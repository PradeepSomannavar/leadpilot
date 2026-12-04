import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import {
  atualizarEspelhoDoTemplate,
  avisoDoEvento,
  registrarAviso,
} from "@/lib/channels/zernio/avisos";

const template = (status: string, reason: string | null = null) => ({
  event: "whatsapp.template.status_updated",
  template: { name: "cuenta_activa", status, ...(reason ? { reason } : {}) },
});

describe("model review", () => {
  it("failed is CRITICAL — the campaign that depended on him will not come to fruition", () => {
    const a = avisoDoEvento(template("REJECTED", "Conteúdo promocional em modelo utility"));
    expect(a?.severity).toBe("critical");
    expect(a?.title).toContain("cuenta_activa");
    expect(a?.title).toContain("REJECTED");
    expect(a?.body).toContain("promocional");
  });

  it("approved is INFO — good news doesn’t interrupt anyone", () => {
    expect(avisoDoEvento(template("APPROVED"))?.severity).toBe("info");
  });

  it("paused, asks for attention without stopping everything", () => {
    expect(avisoDoEvento(template("PAUSED"))?.severity).toBe("warn");
  });

  it("state that the platform invents then becomes warn, it does not explode", () => {

    expect(avisoDoEvento(template("ALGO_NOVO"))?.severity).toBe("warn");
  });

  it('"NONE" doesn\'t become a reason — it\'s like she says "no reason"', () => {

    expect(avisoDoEvento(template("APPROVED", "NONE"))?.body).toBeNull();
  });
});

describe("number status", () => {
  const ev = (event: string, reason?: string) => avisoDoEvento({ event, ...(reason ? { reason } : {}) });

  it("suspended is critical and says it CANNOT be sent", () => {
    const a = ev("whatsapp.number.suspended", "falta de pagamento");
    expect(a?.severity).toBe("critical");
    expect(a?.title).toContain("SUSPENDED");
    expect(a?.body).toBe("falta de pagamento");
  });

  it("released (terminal) and refused are also critical", () => {
    expect(ev("whatsapp.number.released")?.severity).toBe("critical");
    expect(ev("whatsapp.number.declined")?.severity).toBe("critical");
  });

  it("disconnected account is critical — the entire channel stops working", () => {
    expect(ev("account.disconnected")?.severity).toBe("critical");
  });

  it("Required verification calls for action, not catastrophe", () => {
    expect(ev("whatsapp.number.verification_required")?.severity).toBe("warn");
    expect(ev("whatsapp.number.action_required")?.severity).toBe("warn");
  });

  it("activated and reactivated are info", () => {
    expect(ev("whatsapp.number.activated")?.severity).toBe("info");
    expect(ev("whatsapp.number.reactivated")?.severity).toBe("info");
  });

  it("message event does NOT become a warning — there is another way", () => {
    expect(avisoDoEvento({ event: "message.received" })).toBeNull();
    expect(avisoDoEvento(null)).toBeNull();
  });
});

const ops: { tabela: string; op: string; payload?: unknown }[] = [];
let alreadyOpen: unknown = null;
let rowsAffected: unknown[] = [{ id: "t1" }];

const eqCalls: { tabela: string; campo: string; valor: unknown }[] = [];

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  ops.push({ tabela: table, op, payload });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(tLocal, prop) {
        if (prop === "maybeSingle") return async () => ({ data: alreadyOpen, error: null });
        if (prop === "then")
          return (ok: (v: unknown) => unknown) => ok({ data: rowsAffected, error: null });
        if (prop === "eq")
          return (field: string, value: unknown) => {
            eqCalls.push({ tabela: table, campo: field, valor: value });
            return proxy;
          };
        return () => proxy;
      },
    },
  ) as Record<string, unknown>;
  return proxy;
}

const admin = {
  from: (t: string) => ({
    select: () => chain(t, "select"),
    insert: (p: unknown) => chain(t, "insert", p),
    update: (p: unknown) => chain(t, "update", p),
  }),
} as never;

beforeEach(() => {
  ops.length = 0;
  eqCalls.length = 0;
  alreadyOpen = null;
  rowsAffected = [{ id: "t1" }];
});

describe("warning recording", () => {
  const notice = { kind: "channel_number_alert" as const, severity: "critical" as const, title: "Número SUSPENSO", body: null };

  it("records when it's new", async () => {
    expect(await registrarAviso(admin, "org", notice)).toBe("criado");
    const ins = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "insert");
    expect(ins?.payload).toMatchObject({ kind: "channel_number_alert", severity: "critical" });
  });

  it("DO NOT repeat what is already open — a noisy Central is a Central that no one reads", async () => {


    alreadyOpen = { id: "existente" };
    expect(await registrarAviso(admin, "org", notice)).toBe("ja_aberto");
    expect(ops.some((o) => o.op === "insert")).toBe(false);
  });
});

describe("model local mirror", () => {
  it("updates the state — seeing the old state after the warning is worse than not warning", async () => {
    const ok = await atualizarEspelhoDoTemplate(admin, "org", template("REJECTED", "motivo"));
    expect(ok).toBe(true);
    const up = ops.find((o) => o.tabela === "meta_templates" && o.op === "update");
    expect(up?.payload).toMatchObject({ status: "REJECTED", rejected_reason: "motivo" });
  });

  it("filters by channel_session_id when provided, avoiding changing homonymous connection", async () => {
    const ok = await atualizarEspelhoDoTemplate(
      admin,
      "org",
      template("REJECTED", "motivo"),
      "sessao-zernio-123",
    );
    expect(ok).toBe(true);
    const eqSession = eqCalls.find(
      (c) => c.tabela === "meta_templates" && c.campo === "channel_session_id",
    );
    expect(eqSession).toBeDefined();
    expect(eqSession?.valor).toBe("sessao-zernio-123");
  });

  it("filters by language when the event contains language", async () => {
    const evWithIdioma = {
      event: "whatsapp.template.status_updated",
      template: { name: "cuenta_activa", status: "APPROVED", language: "pt_BR" },
    };
    const ok = await atualizarEspelhoDoTemplate(admin, "org", evWithIdioma, "sessao-1");
    expect(ok).toBe(true);
    const eqLang = eqCalls.find(
      (c) => c.tabela === "meta_templates" && c.campo === "language",
    );
    expect(eqLang).toBeDefined();
    expect(eqLang?.valor).toBe("pt_BR");
  });

  it("model not yet mirrored returns false, without inventing line", async () => {


    rowsAffected = [];
    expect(await atualizarEspelhoDoTemplate(admin, "org", template("APPROVED"))).toBe(false);
    expect(ops.some((o) => o.op === "insert")).toBe(false);
  });

  it("non-model event does not touch the table", async () => {
    expect(await atualizarEspelhoDoTemplate(admin, "org", { event: "message.received" })).toBe(false);
    expect(ops).toHaveLength(0);
  });
});

describe("the link that disappears without noise", () => {
  it("the seam calls the warning And the mirror — one without the other is half a solution", () => {
    const source = readFileSync("lib/channels/inbound.ts", "utf8");
    expect(source, "não registra o aviso").toMatch(/await registrarAviso\(/);
    expect(source, "não atualiza o espelho do modelo").toMatch(
      /await atualizarEspelhoDoTemplate\(/,
    );
    expect(source, "não passa a sessão para atualizarEspelhoDoTemplate").toMatch(
      /await atualizarEspelhoDoTemplate\(\s*admin,\s*input\.session\.organization_id,\s*payload,\s*input\.session\.id,?\s*\)/,
    );
  });

  it("warning goes out BEFORE ingestion — review event is not a message", () => {
    const source = readFileSync("lib/channels/inbound.ts", "utf8");
    expect(source.indexOf("avisoDoEvento")).toBeLessThan(source.indexOf("ingestZernioInbound(admin"));
  });
});
