import { beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: log.warn, info: vi.fn(), error: vi.fn() } }));

import { savePartnerSession } from "@/lib/channels/connect";
import { TEMPLATES_RETAINED_NOTICE, TEMPLATES_REMOVED_NOTICE } from "@/lib/channels/other-account-templates";

interface Call {
  tabela: string;
  op: "delete" | "update" | "insert";
  filtros: Array<[string, string, unknown]>;
  linha?: Record<string, unknown>;
  opcoes?: unknown;
}

let calls: Call[] = [];
let errorOfCleanup: { message: string } | null = null;
let cleanupLanca = false;
let errorOfRecording: { message: string } | null = null;
let deleted = 0;
let noticeAlreadyOpen = false;
let centralLanca = false;

function adminDouble() {
  return {
    from(table: string) {
      const record = (op: Call["op"], extra: Partial<Call> = {}) => {
        const c: Call = { tabela: table, op, filtros: [], ...extra };
        calls.push(c);
        const result = () => {
          if (table === "meta_templates" && cleanupLanca) throw new Error("rede caiu");
          if (table === "agent_inbox_items" && centralLanca) throw new Error("central fora");
          if (table === "meta_templates") {
            return { error: errorOfCleanup, count: errorOfCleanup ? null : deleted };
          }
          return { error: table === "channel_sessions" ? errorOfRecording : null };
        };
        const chain: Record<string, unknown> = {};

        chain.select = () => chain;
        chain.single = async () => ({ data: { id: "sessao-nova" }, error: null });
        for (const m of ["eq", "neq"]) {
          chain[m] = (column: string, value: unknown) => {
            c.filtros.push([m, column, value]);
            return chain;
          };
        }
        chain.then = (ok: (r: unknown) => unknown, failure: (e: unknown) => unknown) => {
          try {
            return Promise.resolve(result()).then(ok, failure);
          } catch (e) {
            return Promise.reject(e).then(ok, failure);
          }
        };
        return chain;
      };
      return {
        delete: (options?: unknown) => record("delete", { opcoes: options }),
        update: (row: Record<string, unknown>) => record("update", { linha: row }),
        insert: (row: Record<string, unknown>) => record("insert", { linha: row }),

        select: () => {
          const reading: Record<string, unknown> = {
            eq: () => reading,
            limit: () => reading,
            maybeSingle: async () => ({ data: noticeAlreadyOpen ? { id: "aviso-1" } : null, error: null }),
          };
          return reading;
        },
      };
    },
  } as never;
}

const BASE = {
  organizationId: "org-1",
  accountId: "conta-nova",
  credencial: { tipo: "propria" as const, apiKeyEncrypted: "\\xcifrado" },
  webhookPathToken: "tok",
  webhookSecretEncrypted: "\\xsegredo",
  phoneNumber: "+5511900000000",
  displayName: "Support",
};

beforeEach(() => {
  calls = [];
  errorOfCleanup = null;
  cleanupLanca = false;
  errorOfRecording = null;
  deleted = 0;
  noticeAlreadyOpen = false;
  centralLanca = false;
  log.warn.mockClear();
});

const opsOf = (table: string) =>
  calls.filter((c) => c.tabela === table).map((c) => c.op);
const noticesInserted = () =>
  calls.filter((c) => c.tabela === "agent_inbox_items" && c.op === "insert").map((c) => c.linha);

describe("connect: models follow the account, not the connection line", () => {
  it("⭐ repointing the existing connection deletes, AFTER recording, only the models from ANOTHER account of this connection", async () => {
    const r = await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });

    expect(r).toEqual({ error: null, id: "sessao-1" });
    expect(calls.slice(0, 2).map((c) => `${c.op}:${c.tabela}`)).toEqual([
      "update:channel_sessions",
      "delete:meta_templates",
    ]);
    expect(calls[1]?.filtros).toEqual([
      ["eq", "organization_id", "org-1"],
      ["eq", "channel_session_id", "sessao-1"],
      ["neq", "waba_id", "conta-nova"],
    ]);
  });

  it("Refused exchange (account already linked to another connection, plan limit) does not delete anything: the connection stayed where it was", async () => {
    errorOfRecording = { message: "duplicate key value" };
    const r = await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });

    expect(r).toEqual({ error: "duplicate key value", id: null });
    expect(calls.map((c) => `${c.op}:${c.tabela}`)).toEqual(["update:channel_sessions"]);
  });

  it("new connection (without previous line) does not delete anything — there is no template for another account to remove", async () => {
    const r = await savePartnerSession(adminDouble(), { ...BASE, existingId: null });
    expect(r).toEqual({ error: null, id: "sessao-nova" });
    expect(calls.map((c) => `${c.op}:${c.tabela}`)).toEqual(["insert:channel_sessions"]);
  });

  it("It also applies to connecting via the installation account (one click)", async () => {
    await savePartnerSession(adminDouble(), {
      ...BASE,
      credencial: { tipo: "instalacao", profileId: "perfil-1" },
      existingId: "sessao-1",
    });
    expect(calls[1]?.filtros).toContainEqual(["neq", "waba_id", "conta-nova"]);
  });

  it("the cleanup that fails (error returned or thrown) does not prevent the connection — it stays in the log", async () => {
    errorOfCleanup = { message: "permission denied" };
    const returned = await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });
    expect(returned.error).toBeNull();

    errorOfCleanup = null;
    cleanupLanca = true;
    const lancado = await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });
    expect(lancado.error).toBeNull();

    expect(calls.filter((c) => c.op === "update")).toHaveLength(2);
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it("⭐ cleaning that DELETED lines opens a notice in the Central, with the count, at the time of the change", async () => {
    deleted = 3;
    await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });

    expect(calls.find((c) => c.op === "delete")?.opcoes).toEqual({ count: "exact" });
    const notices = noticesInserted();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      organization_id: "org-1",
      kind: "channel_template_review",
      severity: "warn",
      title: TEMPLATES_REMOVED_NOTICE,
    });
    expect(notices[0]?.body).toContain("3 templates from the previous account left");
    expect(notices[0]?.body).toContain("Sync the current account's templates and choose again in the team notification, the Calendar reminder and the follow-up steps.");
  });

  it("reconnecting to the same account (zero deleted lines) does not generate any warning", async () => {
    deleted = 0;
    await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });
    expect(noticesInserted()).toEqual([]);
  });

  it("with the notice still open, the second exchange does not open another one: it is ONE item", async () => {
    deleted = 2;
    noticeAlreadyOpen = true;
    await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });
    expect(noticesInserted()).toEqual([]);
  });

  it("⭐ failed cleaning also notifies you in the Central: it doesn’t just stay in the log", async () => {

    // tests/invariants/modelo-de-outra-conta-e-o-servico-da-agenda.test.ts.
    errorOfCleanup = { message: "service_configuration_invalid" };
    const r = await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });

    expect(r.error).toBeNull();
    const notices = noticesInserted();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ title: TEMPLATES_RETAINED_NOTICE, severity: "warn" });
    expect(notices[0]?.body).toContain("If there's an active Calendar service without hours or without a valid professional, fix it first:");
  });

  it("the cleanup that passed closes the failure warning for that organization", async () => {
    await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });

    const closing = calls.find((c) => c.tabela === "agent_inbox_items" && c.op === "update");
    expect(closing?.linha).toMatchObject({ status: "resolved" });
    expect(closing?.filtros).toEqual([
      ["eq", "organization_id", "org-1"],
      ["eq", "kind", "channel_template_review"],
      ["eq", "title", TEMPLATES_RETAINED_NOTICE],
      ["eq", "status", "open"],
    ]);
  });

  it("the failed cleaning does not close any warning", async () => {
    errorOfCleanup = { message: "service_configuration_invalid" };
    await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });
    expect(opsOf("agent_inbox_items")).toEqual(["insert"]);
  });

  it("Central down after cleaning does not become a cleaning failure warning or disconnects the connection", async () => {
    deleted = 2;
    centralLanca = true;
    const r = await savePartnerSession(adminDouble(), { ...BASE, existingId: "sessao-1" });

    expect(r).toEqual({ error: null, id: "sessao-1" });
    expect(noticesInserted().filter((a) => a?.title === TEMPLATES_RETAINED_NOTICE)).toEqual([]);
    expect(log.warn).toHaveBeenCalled();
  });
});
