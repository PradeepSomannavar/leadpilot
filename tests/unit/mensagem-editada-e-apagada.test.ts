import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { parseZernioEdicao } from "@/lib/channels/zernio/webhook";
import { aplicarEdicaoZernio } from "@/lib/channels/zernio/ingest";

const zEvent = (event: string, extra: Record<string, unknown> = {}) => ({
  event,
  message: { platform: "whatsapp", platformMessageId: "wamid.ABC", ...extra },
});

describe("event reading (Zernio)", () => {
  it("recognizes edition and brings the new body", () => {
    const e = parseZernioEdicao(zEvent("message.edited", { content: "preço novo: 300" }));
    expect(e).toMatchObject({ externalId: "wamid.ABC", tipo: "edited", body: "preço novo: 300" });
  });

  it("recognizes erasure — that there is no body to bring", () => {
    const e = parseZernioEdicao(zEvent("message.deleted"));
    expect(e).toMatchObject({ externalId: "wamid.ABC", tipo: "deleted" });
  });

  it("new message DOES NOT enter here — there is another way", () => {

    expect(parseZernioEdicao(zEvent("message.received"))).toBeNull();
    expect(parseZernioEdicao(null)).toBeNull();
  });

  it("editing from another platform is ignored", () => {

    expect(
      parseZernioEdicao({
        event: "message.edited",
        message: { platform: "instagram", platformMessageId: "x" },
      }),
    ).toBeNull();
  });

  it("without message id there is nothing to fix", () => {
    expect(parseZernioEdicao({ event: "message.edited", message: { platform: "whatsapp" } })).toBeNull();
  });
});

const ops: { tabela: string; op: string; payload?: unknown; filtros: [string, unknown][] }[] = [];
let affected: unknown[] = [{ id: "m1" }];

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const filters: [string, unknown][] = [];
  ops.push({ tabela: table, op, payload, filtros: filters });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(tLocal, prop) {
        if (prop === "then")
          return (ok: (v: unknown) => unknown) => ok({ data: affected, error: null });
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
    update: (p: unknown) => chain(t, "update", p),
    insert: (p: unknown) => chain(t, "insert", p),
    delete: () => chain(t, "delete"),
  }),
} as never;

beforeEach(() => {
  ops.length = 0;
  affected = [{ id: "m1" }];
});

describe("apply to the line that already exists", () => {
  it("edition overwrites the body and stamps when", async () => {
    const r = await aplicarEdicaoZernio(admin, "org", {
      externalId: "wamid.ABC",
      tipo: "edited",
      body: "preço novo: 300",
    });
    expect(r).toBe("aplicado");
    const up = ops.find((o) => o.op === "update");
    expect(up?.payload).toMatchObject({ body: "preço novo: 300" });
    expect(up?.payload).toHaveProperty("edited_at");
  });

  it("erase DOES NOT erase the line — stamp `revoked_at`", async () => {


    await aplicarEdicaoZernio(admin, "org", { externalId: "wamid.ABC", tipo: "deleted", body: null });
    expect(ops.some((o) => o.op === "delete")).toBe(false);
    const up = ops.find((o) => o.op === "update");
    expect(up?.payload).toHaveProperty("revoked_at");


    expect(up?.payload).not.toHaveProperty("body");
  });

  it("edition without new body does not RESET the text", async () => {

    await aplicarEdicaoZernio(admin, "org", { externalId: "wamid.ABC", tipo: "edited", body: null });
    const up = ops.find((o) => o.op === "update");
    expect(up?.payload).not.toHaveProperty("body");
    expect(up?.payload).toHaveProperty("edited_at");
  });

  it("house by organization AND by external id — never just by id", async () => {


    await aplicarEdicaoZernio(admin, "org", { externalId: "wamid.ABC", tipo: "deleted", body: null });
    const f = Object.fromEntries(ops.find((o) => o.op === "update")!.filtros);
    expect(f).toMatchObject({ organization_id: "org", external_id: "wamid.ABC" });
  });

  it("unknown message returns `sem_alvo`, without inventing line", async () => {
    affected = [];
    expect(
      await aplicarEdicaoZernio(admin, "org", { externalId: "nao-existe", tipo: "edited", body: "x" }),
    ).toBe("sem_alvo");
    expect(ops.some((o) => o.op === "insert")).toBe(false);
  });
});

describe("the links that disappear without noise", () => {
  it("seam applies the edit BEFORE ingestion", () => {


    const source = readFileSync("lib/channels/inbound.ts", "utf8");
    expect(source).toMatch(/await aplicarEdicaoZernio\(/);
    expect(source.indexOf("parseZernioEdicao")).toBeLessThan(source.indexOf("ingestZernioInbound(admin"));
  });

  it("WAHA matches by ORIGINAL message, not by event ID", () => {
    const source = readFileSync("lib/waha/ingest.ts", "utf8");
    expect(source).toMatch(/p\.editedMessageId/);
    expect(source).toMatch(/p\.revokedMessageId/);
    expect(source).toMatch(/eventType === "message\.edited"/);
    expect(source).toMatch(/eventType === "message\.revoked"/);
  });

  it("the channel via QR SUBSCRIBE to both events — without this nothing arrives", () => {
    for (const file of ["docker-compose.prod.yml", "docker-compose.yml"]) {
      const compose = readFileSync(file, "utf8");
      const row = compose.split("\n").find((l) => l.includes("WHATSAPP_HOOK_EVENTS")) ?? "";
      expect(row, `${file} não assina message.edited`).toContain("message.edited");
      expect(row, `${file} não assina message.revoked`).toContain("message.revoked");
    }
  });

  it("new columns arrive on the screen — without them the bubble never knows", () => {


    const source = readFileSync("app/api/v1/messages/_handler.ts", "utf8");
    expect(source).toMatch(/edited_at, revoked_at/);
  });

  it("the bubble SAYS that it was edited, and consults the ruler of the deleted text", () => {
    const source = readFileSync("components/inbox/MessageBubble.tsx", "utf8");
    expect(source).toMatch(/revoked_at/);
    expect(source).toMatch(/edited/);


    expect(source).toMatch(/textoDaApagadaApareceNaInbox/);
    const rule = readFileSync("lib/messaging/apagada.ts", "utf8");
    expect(rule).toMatch(/This message was deleted by the contact/);
  });
});
