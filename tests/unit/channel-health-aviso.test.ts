import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import {
  REJECTED_CREDENTIAL_DETAIL,
  NOTICE_STATUSES,
  connectionNotice,
  resolveRemovedConnectionHealth,
  synchronizeConnectionHealth,
} from "@/lib/channels/health";

const live = { reachable: true, status: "WORKING", detail: null };

describe("when to notify", () => {
  it("WORKING does not warn anything — it is the normal state", () => {
    expect(connectionNotice(live, "Sales")).toBeNull();
  });

  it("STARTING does not warn - otherwise the system screams at every restart", () => {


    expect(connectionNotice({ reachable: true, status: "STARTING", detail: null }, "V")).toBeNull();
  });

  it("SCAN_QR_CODE asks for the QR, and says WHICH connection is down", () => {

    const a = connectionNotice({ reachable: true, status: "SCAN_QR_CODE", detail: null }, "Sales");
    expect(a?.kind).toBe("qr_rescan");
    expect(a?.severity).toBe("critical");
    expect(a?.title).toContain("Sales");
    expect(a?.title).toMatch(/QR/);
  });

  it("FAILED and STOPPED are critical — nothing goes in or out", () => {
    for (const s of ["FAILED", "STOPPED"]) {
      const a = connectionNotice({ reachable: true, status: s, detail: null }, "Sales");
      expect(a?.severity, s).toBe("critical");
      expect(a?.kind, s).toBe("channel_number_alert");
      expect(a?.title, s).toContain("Sales");
    }
  });

  it("STOPPED joins the list — stopped and broken feel the same", () => {
    expect([...NOTICE_STATUSES]).toContain("STOPPED");
  });

  it("I couldn't ask NO it becomes 'fell' - the action is different", () => {


    const a = connectionNotice({ reachable: false, status: null, detail: "ECONNREFUSED" }, "Sales");
    expect(a?.severity).toBe("warn");
    expect(a?.title).not.toMatch(/QR/);
    expect(a?.body).toBe("ECONNREFUSED");
    expect(a?.episodio).toBe("UNREACHABLE");
  });

  it("REFUSED credential is critical, and says that the QR does not resolve", () => {
    const a = connectionNotice(
      { reachable: false, status: null, detail: REJECTED_CREDENTIAL_DETAIL },
      "Sales",
    );
    expect(a?.severity).toBe("critical");
    expect(a?.episodio).toBe("CREDENCIAL_RECUSADA");
    expect(a?.title).toContain("Sales");
    expect(a?.body).toMatch(/Scanning the QR won't fix it:/i);
    const oscillation = connectionNotice(
      { reachable: false, status: null, detail: "ECONNREFUSED" },
      "Sales",
    );
    expect(a?.episodio).not.toBe(oscillation?.episodio);
  });

  it("unknown status does not become a warning — the vocabulary is from transport", () => {
    expect(connectionNotice({ reachable: true, status: "ALGO_NOVO", detail: null }, "V")).toBeNull();
  });
});

interface Op {
  tabela: string;
  op: string;
  payload?: unknown;
  filtros: [string, unknown][];
}
const ops: Op[] = [];
let escalado: string | null = null;
let open: string[] = [];

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const filters: [string, unknown][] = [];
  ops.push({ tabela: table, op, payload, filtros: filters });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(tLocal, prop) {
        if (prop === "maybeSingle")
          return async () => ({ data: { escalated_status: escalado }, error: null });
        if (prop === "then")
          return (ok: (v: unknown) => unknown) =>
            ok({ data: open.map((id) => ({ id })), error: null });
        return (...args: unknown[]) => {
          if (prop === "eq") filters.push([String(args[0]), args[1]]);
          return proxy;
        };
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
    upsert: (p: unknown) => chain(t, "upsert", p),
  }),
} as never;

const session = { id: "sess-1", organization_id: "org-1", status: "FAILED" };
const fell = { reachable: true, status: "FAILED", detail: null };

beforeEach(() => {
  ops.length = 0;
  escalado = null;
  open = [];
});

describe("warn once, and close when you return", () => {
  it("open the warning when it falls", async () => {
    expect(await synchronizeConnectionHealth(admin, session, fell, "Sales")).toBe("avisado");
    const ins = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "insert");
    expect(ins?.payload).toMatchObject({ kind: "channel_number_alert", severity: "critical" });
  });

  it("mark the notice with the SESSION — without it, you won’t be able to close the deal later", async () => {
    await synchronizeConnectionHealth(admin, session, fell, "Sales");
    const ins = ops.find((o) => o.op === "insert");
    expect(ins?.payload).toMatchObject({ ref_kind: "channel_session", ref_id: "sess-1" });
  });

  it("DO NOT repeat in the same episode — 12 warnings per hour make the Center useless", async () => {
    escalado = "FAILED";
    expect(await synchronizeConnectionHealth(admin, session, fell, "Sales")).toBe("ja_avisado");
    expect(ops.some((o) => o.op === "insert")).toBe(false);
  });

  it("but let me know again if the episode CHANGES — what to do has changed", async () => {

    escalado = "SCAN_QR_CODE";
    expect(await synchronizeConnectionHealth(admin, session, fell, "Sales")).toBe("avisado");
  });

  it("closes the warning when the connection returns", async () => {
    escalado = "FAILED";
    expect(await synchronizeConnectionHealth(admin, session, live, "Sales")).toBe("resolvido");
    const up = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(up?.payload).toMatchObject({ status: "resolved" });
  });

  it("close ONLY this connection — the other may remain down", async () => {


    escalado = "FAILED";
    await synchronizeConnectionHealth(admin, session, live, "Sales");
    const up = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(Object.fromEntries(up!.filtros)).toMatchObject({ ref_id: "sess-1", status: "open" });
  });

  it("returns to normal without an open episode does nothing", async () => {
    expect(await synchronizeConnectionHealth(admin, session, live, "Sales")).toBe("sem_mudanca");
    expect(ops.some((o) => o.op === "insert" || o.op === "update")).toBe(false);
  });

  it("record the episode via UPSERT — the health line may not exist yet", async () => {


    await synchronizeConnectionHealth(admin, session, fell, "Sales");
    const g = ops.find((o) => o.tabela === "channel_session_health" && o.op === "upsert");
    expect(g, "não gravou o episódio por upsert").toBeTruthy();
    expect(g?.payload).toMatchObject({ escalated_status: "FAILED" });
  });

  it("and clears the episode when resolved — otherwise I would never report it again", async () => {
    escalado = "FAILED";
    await synchronizeConnectionHealth(admin, session, live, "Sales");
    const g = ops.find((o) => o.tabela === "channel_session_health" && o.op === "upsert");
    expect(g?.payload).toMatchObject({ escalated_status: null });
  });
});

describe("the links that disappear without noise", () => {
  it("the status webhook REALLY NOTICES — it's not the text, it's the effect", async () => {
    const { dispatchWahaEvent } = await import("@/lib/waha/ingest");
    ops.length = 0;
    escalado = null;

    await dispatchWahaEvent(
      admin,
      { id: "sess-1", organization_id: "org-1", is_warmup_complete: null, warmup_started_at: null },
      { event: "session.status", payload: { status: "FAILED" } },
      "req-1",
    );

    const notice = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "insert");
    expect(notice, "a queda chegou pelo webhook e ninguém foi avisado").toBeTruthy();
    expect(notice?.payload).toMatchObject({ kind: "channel_number_alert", ref_id: "sess-1" });
  });

  it("the lookout QUESTIONS — he is the only one who sees the dead transport", () => {


    const cron = readFileSync("app/api/v1/cron/channel-health/route.ts", "utf8");
    expect(cron).toMatch(
      /await adapter\.checkHealth\(\{[\s\S]{0,120}?\bsessionRef\b[\s\S]{0,40}?\}\)/,
    );


    expect(cron).toMatch(/checkHealth\(\{[\s\S]{0,120}?organizationId: s\.organization_id/);
    expect(cron).toMatch(/await synchronizeConnectionHealth\(/);
  });

  it("the watchman is SCHEDULED — route without cron never runs", () => {


    const compose = readFileSync("docker/scheduler/entrypoint.sh", "utf8");


    expect(compose, "o cron não foi agendado no scheduler").toMatch(
      /cron\/channel-health\s/,
    );
  });

  it("the screen does not display the channel selection by hand", () => {
    const layout = readFileSync("app/app/layout.tsx", "utf8");
    expect(layout, "tela montando o select de canais à mão").not.toMatch(
      /from\(\s*["'`]channel_sessions/,
    );
  });

  it("the watchman doesn’t ask WHO the channel is — he passes through the sea", () => {


    const cron = readFileSync("app/api/v1/cron/channel-health/route.ts", "utf8");
    expect(cron).not.toMatch(/"waha"|'waha'|meta_cloud|zernio/);
  });
});

describe("the removed connection closes the episode itself (#1023)", () => {
  it("⭐ open notice → resolved, and the health line episode returns to null", async () => {
    open = ["i1"];
    escalado = "PUSH:FAILED";

    expect(await resolveRemovedConnectionHealth(admin, session)).toBe("resolvido");

    const item = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(item?.payload).toMatchObject({ status: "resolved" });

    const health = ops.find((o) => o.tabela === "channel_session_health" && o.op === "update");
    expect(health?.payload).toMatchObject({ escalated_status: null });
  });

  it("close ONLY this connection — the other may remain down", async () => {
    open = ["i1"];
    await resolveRemovedConnectionHealth(admin, session);
    const item = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(Object.fromEntries(item!.filtros)).toMatchObject({
      ref_id: "sess-1",
      ref_kind: "channel_session",
      status: "open",
      organization_id: "org-1",
    });
  });

  it("⭐ no open notice and no episode → NO writing", async () => {
    open = [];
    escalado = null;

    expect(await resolveRemovedConnectionHealth(admin, session)).toBe("sem_mudanca");
    expect(ops.some((o) => o.op !== "select")).toBe(false);
  });

  it("DOES NOT create a health line — when deleted, it was already dropped along with the session", async () => {
    open = ["i1"];
    escalado = "FAILED";

    await resolveRemovedConnectionHealth(admin, session);
    expect(ops.some((o) => o.tabela === "channel_session_health" && o.op === "upsert")).toBe(false);
    expect(ops.some((o) => o.tabela === "channel_session_health" && o.op === "update")).toBe(true);
  });
});
