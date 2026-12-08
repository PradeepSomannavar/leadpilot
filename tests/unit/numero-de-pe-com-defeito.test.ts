import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "00000000-0000-4000-8000-000000000297";

const zernioCreds = vi.fn(async () => ({
  accountId: "conta-1",
  apiKey: "chave",
  baseUrl: "https://z.example",
  source: "session" as const,
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) as never }));
vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveZernioCreds: (...a: unknown[]) => zernioCreds(...(a as [])),
}));

import {
  CANNOT_RECEIVE_DETAIL,
  RESTRICTED_SEND_PREFIX,
  connectionNotice,
  numberDefect,
  reasonToWrite,
  synchronizeConnectionHealth,
} from "@/lib/channels/health";

function respondeWith(body: unknown) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    statusText: "",
    json: async () => body,
  })) as unknown as typeof fetch;
}

const fetchOriginal = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

async function health() {
  const { zernioAdapter } = await import("@/lib/channels/adapters/zernio");
  return zernioAdapter.checkHealth!({ organizationId: ORG, sessionRef: "conta-1" });
}


const MEASUREMENT = {
  status: "healthy",
  messagingRestriction: null,
  issues: [],
  platformConnection: {
    status: "connected",
    phoneStatus: "CONNECTED",
    metaError: null,
    inboundWebhookSubscribed: true,
    checkedAt: "2026-10-27T03:12:00.000Z",
  },
};

describe("the probe reads both fields", () => {
  it("control: the whole number, in measured form, remains standing and without defect", async () => {
    globalThis.fetch = respondeWith(MEASUREMENT);
    expect(await health()).toEqual({ reachable: true, status: "WORKING", detail: null });
  });

  it("⭐ sends but DOES NOT receive: continues WORKING, with the defect in the detail", async () => {
    globalThis.fetch = respondeWith({
      ...MEASUREMENT,
      status: "warning",
      issues: ["inbound webhook not subscribed"],
      platformConnection: { ...MEASUREMENT.platformConnection, inboundWebhookSubscribed: false },
    });
    expect(await health()).toEqual({ reachable: true, status: "WORKING", detail: CANNOT_RECEIVE_DETAIL });
  });

  it("`null` is 'the Meta did not inform' — it is not evidence, it does not become a defect", async () => {
    globalThis.fetch = respondeWith({
      ...MEASUREMENT,
      platformConnection: { ...MEASUREMENT.platformConnection, inboundWebhookSubscribed: null },
    });
    const r = await health();
    expect(r.detail).toBeNull();
    expect(r.defeitosSemMedida, "`null` não pode contar como recebimento medido").toEqual(["nao_recebe"]);
  });

  it("missing constraint key is not clean constraint; `null` is", async () => {
    const { messagingRestriction: out, ...withoutKey } = MEASUREMENT;
    globalThis.fetch = respondeWith(withoutKey);
    expect((await health()).defeitosSemMedida).toEqual(["envio_restrito"]);
  });

  it("illegible body measures nothing", async () => {
    globalThis.fetch = vi.fn(async () => new Response("<html>", { status: 200 })) as never;
    expect((await health()).defeitosSemMedida).toEqual(["nao_recebe", "envio_restrito"]);
  });

  it.each([131042, 131031, 368])(
    "⭐ shipping restricted by the platform (%s): continues WORKING, with the code in detail",
    async (code) => {
      globalThis.fetch = respondeWith({
        ...MEASUREMENT,
        messagingRestriction: { code, subcode: null, message: "texto livre da plataforma", firstSeenAt: "x", lastSeenAt: "y" },
      });
      const r = await health();
      expect(r).toEqual({ reachable: true, status: "WORKING", detail: `${RESTRICTED_SEND_PREFIX}${code}` });
      expect(r.detail, "a mensagem crua da plataforma não entra no detalhe").not.toContain("texto livre");
    },
  );

  it("both at once: not receiving it comes sooner — that’s what no one sees when it’s sent", async () => {
    globalThis.fetch = respondeWith({
      ...MEASUREMENT,
      messagingRestriction: { code: 131042 },
      platformConnection: { ...MEASUREMENT.platformConnection, inboundWebhookSubscribed: false },
    });
    expect((await health()).detail).toBe(CANNOT_RECEIVE_DETAIL);
  });

  it("constraint without `platformConnection` is also read", async () => {
    globalThis.fetch = respondeWith({ status: "warning", messagingRestriction: { code: 368 } });
    expect(await health()).toEqual({ reachable: true, status: "WORKING", detail: `${RESTRICTED_SEND_PREFIX}368` });
  });

  it("the fallen link remains FAILED — the defect does not mask the fall", async () => {
    globalThis.fetch = respondeWith({
      status: "error",
      messagingRestriction: { code: 131042 },
      platformConnection: { status: "disconnected", metaError: { code: 100, subcode: 33 }, inboundWebhookSubscribed: false },
    });
    expect(await health()).toMatchObject({ status: "FAILED", detail: "meta_100_33" });
  });
});

const NOT_RECEIVES = { reachable: true, status: "WORKING", detail: CANNOT_RECEIVE_DETAIL };
const RESTRICTED = { reachable: true, status: "WORKING", detail: `${RESTRICTED_SEND_PREFIX}131042` };
const WHOLE = { reachable: true, status: "WORKING", detail: null };

const WITHOUT_MEASUREMENT = { ...WHOLE, defeitosSemMedida: ["nao_recebe" as const] };

describe("the vocabulary of the defect", () => {
  it("the defect vocabulary is closed: code out of format becomes `desconhecido`", () => {
    expect(numberDefect(`${RESTRICTED_SEND_PREFIX}131042`)).toEqual({ tipo: "envio_restrito", codigo: "131042" });
    expect(numberDefect(`${RESTRICTED_SEND_PREFIX}<script>`)).toEqual({ tipo: "envio_restrito", codigo: "desconhecido" });
    expect(numberDefect("connection_repair_required")).toBeNull();
    expect(numberDefect(null)).toBeNull();
  });
});

describe("the notice in the Central", () => {
  it("⭐ does not receive: critical, number, with WHAT connection in the title", () => {
    const a = connectionNotice(NOT_RECEIVES, "Loja Centro");
    expect(a).toMatchObject({ kind: "channel_number_alert", severity: "critical", episodio: "NAO_RECEBE" });
    expect(a?.title).toBe('The number "Loja Centro" is not receiving messages');
    expect(a?.body).toContain("Reconnect the number in Connections.");
  });


  it("restricted shipping: why the code, and why the warning closes by itself", () => {
    const a = connectionNotice(RESTRICTED, "Sales");
    expect(a).toMatchObject({ kind: "channel_number_alert", severity: "critical", episodio: "ENVIO_RESTRITO_131042" });
    expect(a?.title).toBe('Meta restricted sending from the number "Sales"');
    expect(a?.body).toContain("Meta refused messages because of a payment or eligibility issue with the WhatsApp Business account (code 131042).");
    expect(a?.body).toContain("This notice closes on its own once a message is delivered again.");
    expect(connectionNotice({ ...RESTRICTED, detail: `${RESTRICTED_SEND_PREFIX}368` }, "Sales")?.body).toContain("policy");
    expect(connectionNotice({ ...RESTRICTED, detail: `${RESTRICTED_SEND_PREFIX}999` }, "Sales")?.body).toContain("code 999");
  });

  it("control: the whole number does not warn anything", () => {
    expect(connectionNotice(WHOLE, "Sales")).toBeNull();
  });
});

interface Op {
  tabela: string;
  op: string;
  payload?: unknown;
}
const ops: Op[] = [];
let escalado: string | null = null;

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  ops.push({ tabela: table, op, payload });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(tLocal, prop) {
        if (prop === "maybeSingle") return async () => ({ data: { escalated_status: escalado }, error: null });
        if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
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
    upsert: (p: unknown) => chain(t, "upsert", p),
  }),
} as never;

const session = { id: "sess-1", organization_id: ORG, status: "WORKING" };

describe("once per episode, and closes when the probe comes back clear", () => {
  beforeEach(() => {
    ops.length = 0;
    escalado = null;
  });


  it("the next round, with the same defect, does not repeat", async () => {
    escalado = "NAO_RECEBE";
    expect(await synchronizeConnectionHealth(admin, session, NOT_RECEIVES, "Sales")).toBe("ja_avisado");
    expect(ops.some((o) => o.op === "insert")).toBe(false);
  });

  it("⭐ the probe comes back clean: the warning is resolved", async () => {
    escalado = "ENVIO_RESTRITO_131042";
    expect(await synchronizeConnectionHealth(admin, session, WHOLE, "Sales")).toBe("resolvido");
    expect(ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update")?.payload).toMatchObject({ status: "resolved" });
  });

  it("⭐ the probe did not report receipt: the critic of those who do not receive it remains open", async () => {
    escalado = "NAO_RECEBE";
    const open = { ...session, status_reason: CANNOT_RECEIVE_DETAIL };
    expect(await synchronizeConnectionHealth(admin, open, WITHOUT_MEASUREMENT, "Sales")).toBe("sem_mudanca");
    expect(ops.some((o) => o.op === "update" || o.op === "upsert"), "fechou sem medir").toBe(false);
  });

  it("a hiccup of the probe in the middle doesn't change that: the recorded motif is the one who says what remains open", async () => {
    escalado = "UNREACHABLE";
    const open = { ...session, status_reason: CANNOT_RECEIVE_DETAIL };
    expect(await synchronizeConnectionHealth(admin, open, WITHOUT_MEASUREMENT, "Sales")).toBe("sem_mudanca");
  });

  it("not reporting receipt does not impose the restriction, which was a clean measure", async () => {
    escalado = "ENVIO_RESTRITO_131042";
    const open = { ...session, status_reason: `${RESTRICTED_SEND_PREFIX}131042` };
    expect(await synchronizeConnectionHealth(admin, open, WITHOUT_MEASUREMENT, "Sales")).toBe("resolvido");
  });
});

describe("why the Connections screen shows (`status_reason`)", () => {
  it("⭐ records foot number defect", () => {
    expect(reasonToWrite(NOT_RECEIVES, null)).toBe(CANNOT_RECEIVE_DETAIL);
    expect(reasonToWrite(RESTRICTED, CANNOT_RECEIVE_DETAIL)).toBe(`${RESTRICTED_SEND_PREFIX}131042`);
  });

  it("does not re-record the same motif each round", () => {
    expect(reasonToWrite(NOT_RECEIVES, CANNOT_RECEIVE_DETAIL)).toBeUndefined();
  });

  it("⭐ cleans the defect that it recorded itself when the probe comes back clean", () => {
    expect(reasonToWrite(WHOLE, CANNOT_RECEIVE_DETAIL)).toBeNull();
  });

  it("⭐ without measures, the reason remains: the card does not return to «Connected» due to lack of information", () => {
    expect(reasonToWrite(WITHOUT_MEASUREMENT, CANNOT_RECEIVE_DETAIL)).toBeUndefined();

    expect(reasonToWrite(WITHOUT_MEASUREMENT, `${RESTRICTED_SEND_PREFIX}131042`)).toBeNull();
  });

  it("does not touch on the reason for another owner, not even when it was not possible to ask or the number dropped", () => {
    expect(reasonToWrite(WHOLE, "connection_repair_required")).toBeUndefined();
    expect(reasonToWrite(WHOLE, null)).toBeUndefined();
    expect(reasonToWrite({ reachable: false, status: null, detail: "ECONNRESET" }, CANNOT_RECEIVE_DETAIL)).toBeUndefined();
    expect(reasonToWrite({ reachable: true, status: "FAILED", detail: null }, CANNOT_RECEIVE_DETAIL)).toBeUndefined();
  });




});
