import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import {
  ehFalhaTransitoria,
  FalhaPermanenteDeIngestao,
  FalhaTransitoriaDeIngestao,
} from "@/lib/waha/falha-transitoria";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";

type Failure = { code: string; message: string } | null;

function database(opts: { contato?: Failure; conversa?: Failure; insert?: Failure }) {
  const query = () => {
    const q = {
      eq: () => q,
      in: () => q,
      is: () => q,
      limit: () => q,
      order: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return q;
  };
  return {
    from: () => ({
      select: () => query(),
      update: () => query(),
      insert: () => ({
        select: () => ({
          maybeSingle: async () =>
            opts.insert ? { data: null, error: opts.insert } : { data: { id: "msg-1" }, error: null },
        }),
      }),
    }),
    rpc: async (fn: string) => {
      if (fn === "fn_upsert_wa_contact") {
        return opts.contato ? { data: null, error: opts.contato } : { data: "contato-1", error: null };
      }
      if (fn === "fn_upsert_wa_conversation") {
        return opts.conversa ? { data: null, error: opts.conversa } : { data: "conversa-1", error: null };
      }
      return { data: null, error: null };
    },
  };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };

const received: WahaEnvelope = {
  event: "message.any",
  session: "default",
  payload: { id: "false_5531988887777@c.us_3EB0AAA", from: "5531988887777@c.us", fromMe: false, body: "oi" },
};
const ofMobile: WahaEnvelope = {
  event: "message.any",
  session: "default",
  payload: {
    id: "true_5531988887777@c.us_3EB0BBB",
    from: "5531900000000@c.us",
    to: "5531988887777@c.us",
    fromMe: true,
    body: "respondi pelo celular",
  },
};

const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };
const NOT_NULL = { code: "23502", message: "null value in column violates not-null constraint" };

const dispatches = (admin: unknown, env: WahaEnvelope) =>
  dispatchWahaEvent(admin as never, SESSION as never, env, "req-1");

describe("Transient versus permanent rules", () => {
  it.each([
    ["57014", true],
    ["08006", true],
    ["53300", true],
    ["40001", true],
    ["PGRST000", true],
    ["PGRST002", true],
    ["", true],
    ["23502", false],
    ["22P02", false],
    ["42501", false],
    ["P0001", false],
    ["PGRST116", false],
  ])("Code %s → transient=%s", (code, expected) => {
    expect(ehFalhaTransitoria({ code, message: "x" })).toBe(expected);
  });

  it("Errors without code are transient; uncertainty requests redelivery", () => {
    expect(ehFalhaTransitoria({ message: "TypeError: fetch failed" })).toBe(true);
  });
});

describe("Ingestion throws instead of swallowing", () => {
  it("Inbound-message INSERT timeout → FalhaTransitoriaDeIngestao", async () => {
    await expect(dispatches(database({ insert: TIMEOUT }), received)).rejects.toBeInstanceOf(
      FalhaTransitoriaDeIngestao,
    );
  });

  it("Contact-upsert timeout → FalhaTransitoriaDeIngestao", async () => {
    await expect(dispatches(database({ contato: TIMEOUT }), received)).rejects.toBeInstanceOf(
      FalhaTransitoriaDeIngestao,
    );
  });

  it("PostgREST without database during conversation upsert → FalhaTransitoriaDeIngestao", async () => {
    await expect(
      dispatches(database({ conversa: { code: "PGRST000", message: "could not connect" } }), received),
    ).rejects.toBeInstanceOf(FalhaTransitoriaDeIngestao);
  });

  it("Mobile-outbound INSERT timeout → FalhaTransitoriaDeIngestao", async () => {
    await expect(dispatches(database({ insert: TIMEOUT }), ofMobile)).rejects.toBeInstanceOf(
      FalhaTransitoriaDeIngestao,
    );
  });

  it("INSERT data errors → FalhaPermanenteDeIngestao without route redelivery", async () => {
    await expect(dispatches(database({ insert: NOT_NULL }), received)).rejects.toBeInstanceOf(
      FalhaPermanenteDeIngestao,
    );
  });

  it("23505 remains deduplication without throwing", async () => {
    await expect(
      dispatches(database({ insert: { code: "23505", message: "duplicate key" } }), received),
    ).resolves.toBeUndefined();
  });

  it("Control: healthy database does not throw", async () => {
    await expect(dispatches(database({}), received)).resolves.toBeUndefined();
  });
});
