import fs from "node:fs";
import path from "node:path";

import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { motivoDoBloqueioDaEntrega } from "@/lib/agent-engine/agent/meet-delivery";
import { runBeforeSend, type RunBeforeSendArgs } from "@/lib/agent-engine/guardrails/before-send";
import { motivoDoAviso, textoDoAviso } from "@/lib/escalacao/aviso-ao-lead";
import { motivoCodigoDoTexto } from "@/lib/escalacao/passagem";
import { retentionCopy, type RetentionContext } from "@/lib/inbox/retention-copy";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORG = "00000000-0000-4000-8000-000000000001";
const LEAD = "00000000-0000-4000-8000-000000000002";

const CTX_OF_COPY: RetentionContext = {
  window_start_hour: 8,
  window_end_hour: 18,
  allow_sunday: false,
  timezone: "America/Sao_Paulo",
};

function customerWithTravas(travas: { stopped: boolean; stop_por_handoff: boolean; contato_interno?: boolean }): pg.PoolClient {
  return {
    query: vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (s.includes("stop_por_handoff")) return { rows: [travas], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  } as unknown as pg.PoolClient;
}

function poolTest(customer: pg.PoolClient): pg.Pool {
  return {
    connect: vi.fn(async () => customer),
    query: vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (s.includes("insert into before_send_traces")) return { rows: [{ id: "trace-1" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as pg.Pool;
}


function shift(travas: { stopped: boolean; stop_por_handoff: boolean; contato_interno?: boolean }, extras: Partial<RunBeforeSendArgs> = {}) {
  const customer = customerWithTravas(travas);
  const pool = poolTest(customer);
  const send = vi.fn(async () => ({ kind: "sent" as const, idempotencyKey: "k", messageId: "m" }));
  const args: RunBeforeSendArgs = {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: ORG,
    leadId: LEAD,
    jobId: "00000000-0000-4000-8000-000000000003",
    channelSessionId: "00000000-0000-4000-8000-000000000004",
    body: "Oi! Segue o que você pediu.",
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date("2026-10-22T12:00:00.000Z"),
    rng: () => 0,
    sleep: async () => {},
    send,
    ...extras,
  };
  return { args, send, cliente: customer };
}

describe("#3310 · 1+2 — the gate separates the pass to the team from the actual opt-out", () => {
  it("force_human alone vetoes it as `atendimento_com_humano`, and sending does not happen", async () => {
    const { args, send } = shift({ stopped: true, stop_por_handoff: true });

    const r = await runBeforeSend(args);

    expect(r.status).toBe("vetoed");
    expect(r.status === "vetoed" && r.code).toBe("atendimento_com_humano");

    expect(send).not.toHaveBeenCalled();
  });

  it("the `atendimento_com_humano` copy is the handoff copy, never the opt-out copy", async () => {
    const copy = retentionCopy("atendimento_com_humano", CTX_OF_COPY);

    expect(copy.kind).toBe("handoff");
    expect(copy.title).toBe("Reply paused: the conversation is with the team");
    expect(copy.description).toContain("Automatic support is paused because the conversation was handed to the team.");
    expect(copy.description).toContain("Return to automatic");

    expect(copy.description).not.toMatch(/pediu para não receber/i);
    expect(copy.description).not.toMatch(/opt-out/i);
  });

  it("is_blocked vetoes as `contato_bloqueado` and the copy is bit by bit the one from today", async () => {
    const { args, send } = shift({ stopped: true, stop_por_handoff: false });

    const r = await runBeforeSend(args);

    expect(r.status).toBe("vetoed");
    expect(r.status === "vetoed" && r.code).toBe("contato_bloqueado");
    expect(send).not.toHaveBeenCalled();

    expect(retentionCopy("contato_bloqueado", CTX_OF_COPY)).toEqual({
      kind: "compliance",
      title: "Reply blocked for compliance",
      description: "The contact asked not to receive messages (opt-out). Nothing will be sent to them.",
    });
  });

  it("opt-out AND handoff together: opt-out wins (the lock that Return to automatic does not undo)", async () => {


    const { args } = shift({ stopped: true, stop_por_handoff: false });

    const r = await runBeforeSend(args);

    expect(r.status === "vetoed" && r.code).toBe("contato_bloqueado");
  });

  it("internal tag (#2353) And handoff together: wins `contato_interno` (Returning to automatic does not undo it)", async () => {
    const { args, send } = shift({ stopped: true, stop_por_handoff: true, contato_interno: true });

    const r = await runBeforeSend(args);

    expect(r.status === "vetoed" && r.code).toBe("contato_interno");
    expect(send).not.toHaveBeenCalled();
  });

  it("`optedOutThisTurn` (opt-out already read in turn) follows `contato_bloqueado`", async () => {
    const { args } = shift({ stopped: true, stop_por_handoff: true }, { optedOutThisTurn: true });

    const r = await runBeforeSend(args);

    expect(r.status === "vetoed" && r.code).toBe("contato_bloqueado");
  });

  it("the bank reading separates the locks: `force_human` alone marks the handoff", () => {
    const src = withoutComments(source("lib", "agent-engine", "guardrails", "before-send.ts"));


    expect(src).toMatch(/is_blocked or force_human or is_personal or ai_opt_out or i\.contato_interno\) as stopped/);

    expect(src).toMatch(
      /force_human and not \(is_blocked or is_personal or ai_opt_out\)\) as stop_por_handoff/,
    );
  });
});

describe("#3310 · 3 — the human request only exists when the customer requested", () => {
  it("`requested_human` keeps turning `pediu_humano`", () => {
    expect(motivoDoAviso("requested_human")).toBe("pediu_humano");
  });

  it("agent casting falls in `outro`, in the title and opening", () => {
    expect(motivoDoAviso("low_confidence")).toBe("outro");
    expect(motivoDoAviso("critical_stage")).toBe("outro");


    const doOther = textoDoAviso("outro", { total: 1, disponiveis: 1, nomes: [] } as never, LEAD);
    const doOrder = textoDoAviso("pediu_humano", { total: 1, disponiveis: 1, nomes: [] } as never, LEAD);
    expect(doOther).not.toBe(doOrder);
    expect(doOther).not.toMatch(/Sem problema\. Acabei de acionar uma pessoa do time/);
  });

  it("free text (reason that it is not code) does NOT become a customer request", () => {
    expect(motivoCodigoDoTexto("não consegui achar a reserva do cliente")).toBe("low_confidence");
    expect(motivoCodigoDoTexto(null)).toBe("low_confidence");
    expect(motivoCodigoDoTexto("  ")).toBe("low_confidence");
    expect(motivoCodigoDoTexto("low_confidence")).toBe("low_confidence");

    expect(motivoCodigoDoTexto("requested_human")).toBe("requested_human");
  });

  it("the default of MCP's `reason` and native tool's `motivo_codigo` doesn't lie", () => {
    const mcp = withoutComments(source("lib", "mcp", "tools", "handoff.ts"));
    expect(mcp).not.toMatch(/default\(["']requested_human["']\)/);
    expect(mcp).toMatch(/reason: z\.string\(\)[\s\S]{0,120}\.optional\(\)/);

    const doAgent = mcp.match(/function motivoDoAgenteExterno[\s\S]*?\n\}/)?.[0] ?? "";
    expect(doAgent).toContain('"low_confidence"');
    expect(doAgent).not.toContain('"requested_human"');

    const native = withoutComments(source("lib", "agent-engine", "agent", "human-handoff.ts"));
    expect(native).not.toMatch(/motivo_codigo\s*\?\?\s*['"]requested_human['"]/);
    expect(native).toMatch(/motivo_codigo\s*\?\?\s*['"]low_confidence['"]/);
  });
});

describe("#3310 · delivery of the agenda — the reason for blocking is one that the bank accepts", () => {
  const lists = [
    ...source("supabase", "baseline.sql").matchAll(
      /if reason not in \(([^)]*)\) then raise exception 'meet_reason_invalid'/g,
    ),
  ];
  const accepted = (lists.at(-1)?.[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, ""));

  it("control: the bank list has been read", () => {
    expect(accepted).toContain("opt_out");
  });

  it("the handoff pause becomes `blocked:force_human`, never `opt_out`", () => {
    expect(motivoDoBloqueioDaEntrega("atendimento_com_humano")).toBe("force_human");
    expect(motivoDoBloqueioDaEntrega("contato_bloqueado")).toBe("opt_out");
  });

  it.each(["atendimento_com_humano", "contato_bloqueado", "lgpd_sem_base", "messaging_window_closed", "outro_veto"])(
    "the reason %s is on the bank list",
    (code) => {
      expect(accepted).toContain(motivoDoBloqueioDaEntrega(code));
    },
  );
});
