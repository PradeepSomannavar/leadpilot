import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveZernioCreds } from "@/lib/channels/zernio/credentials";
import { PIN_REFETCH_EVENT } from "@/lib/channels/zernio/localizacao";
import {
  GIVE_UP_AFTER_MS,
  INITIAL_WAIT_MS,
  INTERVAL_MS,
  pinRetryHandler,
  handlePinRefetch,
} from "@/lib/channels/zernio/pino-reintento.handler";
import { getRegisteredHandlers, type EventRow } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";

vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels/zernio/credentials")>()),
  resolveZernioCreds: vi.fn(),
}));

const ORG = "11111111-1111-1111-1111-111111111111";
const CREATED = Date.parse("2026-09-29T13:03:01Z");

const event = (payload: Record<string, unknown> = {}): EventRow => ({
  id: "evt",
  organization_id: ORG,
  event_type: "message.location_retry_requested",
  entity_kind: "message",
  entity_id: "msg-1",
  payload: { message_id: "msg-1", account_id: "acc_1", provider_conversation_id: "conv-z", external_id: "wamid.PINO", ...payload },
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date(CREATED).toISOString(),
});

function adminFalse(options: { tipo?: string; chaveDeMapas?: boolean } = {}) {
  const updates: { payload: Record<string, unknown>; filtros: [string, string, unknown][] }[] = [];
  const admin = {
    updates,
    rpc: vi.fn(async (name: string) => ({ data: name === "fn_decrypt_oauth" ? "CHAVE" : null, error: null })),
    from(table: string) {
      const filters: [string, string, unknown][] = [];
      let payload: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Record<string, unknown>) => {
          payload = p;
          return q;
        },
        eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), q),
        neq: (c: string, v: unknown) => (filters.push(["neq", c, v]), q),
        maybeSingle: async () => {
          if (table === "messages")
            return { data: { id: "msg-1", type: options.tipo ?? "text", metadata: { sentiment_score: 0.5 } }, error: null };
          if (table === "map_provider_credentials") return { data: options.chaveDeMapas ? { api_key_encrypted: "\\xabc" } : null, error: null };
          if (table === "organizations") return { data: { locale: "es" }, error: null };
          return { data: null, error: null };
        },
        then: (ok: (r: unknown) => unknown) => {
          if (payload) updates.push({ payload, filtros: filters });
          return ok({ data: null, error: null });
        },
      };
      return q;
    },
  };
  return admin;
}

const listingWithPin = () =>
  new Response(
    JSON.stringify({ status: "success", messages: [{ id: "wamid.PINO", metadata: { location: { latitude: -23.5613991, longitude: -46.6565323 } } }] }),
    { status: 200 },
  );

beforeEach(() => {
  vi.mocked(resolveZernioCreds).mockResolvedValue({ accountId: "acc_1", apiKey: "k", baseUrl: "https://z.test/api", source: "session" });
});
afterEach(() => vi.restoreAllMocks());

describe("the new pin search", () => {
  it("consumes the event that ingestion emits", () => {
    expect(pinRetryHandler.events).toEqual(["message.location_retry_requested"]);
  });



  it("in a suspended company, jump — you can call Google", () => {
    expect(pinRetryHandler.naOrgParada).toBe("pula");
  });

  it("the bus records the consumer of the order", () => {
    ensureHandlersRegistered();
    const consumidores = getRegisteredHandlers().filter((h) => h.events.includes(PIN_REFETCH_EVENT));
    expect(consumidores.map((h) => h.key)).toEqual([pinRetryHandler.key]);
  });

  it("wait a moment before the first attempt — without touching the bank or the API", async () => {
    const admin = adminFalse();
    const f = vi.spyOn(globalThis, "fetch");
    const r = await handlePinRefetch(event(), { admin: admin as never, agora: () => CREATED + 1_000 });
    expect(r).toMatchObject({ status: "retry", retry_at: new Date(CREATED + INITIAL_WAIT_MS).toISOString() });
    expect(f).not.toHaveBeenCalled();
    expect(admin.updates).toHaveLength(0);
  });

  it("⭐ first attempt arrives before agent's turn (default 8s debounce)", () => {
    expect(INITIAL_WAIT_MS).toBeGreaterThan(0);
    expect(INITIAL_WAIT_MS).toBeLessThan(8_000);
  });

  it("⭐ retrieves the pin: location type, body with the link, old metadata preserved — and only if it is not already location", async () => {
    const admin = adminFalse();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(listingWithPin());
    const r = await handlePinRefetch(event(), { admin: admin as never, agora: () => CREATED + INITIAL_WAIT_MS });
    expect(r.status).toBe("ok");
    expect(admin.updates).toHaveLength(1);
    const [u] = admin.updates;
    expect(u!.payload).toEqual({
      type: "location",
      body: "📍 https://maps.google.com/?q=-23.5613991,-46.6565323",
      metadata: { sentiment_score: 0.5, location: { latitude: -23.5613991, longitude: -46.6565323 } },
    });
    expect(u!.filtros).toContainEqual(["eq", "organization_id", ORG]);
    expect(u!.filtros).toContainEqual(["neq", "type", "location"]);
  });

  it("with the Maps key, the recovered pin also gains the approximate address", async () => {
    const admin = adminFalse({ chaveDeMapas: true });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).includes("maps.googleapis.com")
        ? new Response(
            JSON.stringify({
              status: "OK",
              results: [
                {
                  address_components: [
                    { long_name: "Avenida Paulista", types: ["route"] },
                    { long_name: "São Paulo", types: ["administrative_area_level_2"] },
                    { long_name: "São Paulo", types: ["administrative_area_level_1"] },
                  ],
                },
              ],
            }),
            { status: 200 },
          )
        : listingWithPin(),
    );
    await handlePinRefetch(event(), { admin: admin as never, agora: () => CREATED + INITIAL_WAIT_MS });
    expect(admin.updates[0]!.payload.body).toBe(
      "📍 Avenida Paulista, São Paulo (aprox.) — https://maps.google.com/?q=-23.5613991,-46.6565323",
    );
  });

  it("pin that already has coordinates is not rewritten", async () => {
    const admin = adminFalse({ tipo: "location" });
    const f = vi.spyOn(globalThis, "fetch");
    const r = await handlePinRefetch(event(), { admin: admin as never, agora: () => CREATED + INITIAL_WAIT_MS });
    expect(r).toMatchObject({ status: "skipped", detail: "ja_tem_coordenadas" });
    expect(f).not.toHaveBeenCalled();
    expect(admin.updates).toHaveLength(0);
  });

  it("API down: try again in 2 minutes; at 15, he gave up without becoming an incident", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    const now = CREATED + 3 * 60_000;
    const r = await handlePinRefetch(event(), { admin: adminFalse() as never, agora: () => now });
    expect(r).toMatchObject({ status: "retry", retry_at: new Date(now + INTERVAL_MS).toISOString() });

    const afternoon = await handlePinRefetch(event(), { admin: adminFalse() as never, agora: () => CREATED + GIVE_UP_AFTER_MS });
    expect(afternoon).toMatchObject({ status: "skipped", detail: "desistiu_api_fora" });
  });

  it("the API still has no coordinates (or it wasn't a pin): try again, and give up after 15 minutes", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ status: "success", messages: [] }), { status: 200 }));
    const r = await handlePinRefetch(event(), { admin: adminFalse() as never, agora: () => CREATED + INITIAL_WAIT_MS });
    expect(r.status).toBe("retry");
    const afternoon = await handlePinRefetch(event(), { admin: adminFalse() as never, agora: () => CREATED + GIVE_UP_AFTER_MS });
    expect(afternoon).toMatchObject({ status: "skipped", detail: "sem_coordenadas" });
  });

  it("incomplete payload doesn't try anything", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    const r = await handlePinRefetch(event({ external_id: null }), { admin: adminFalse() as never, agora: () => CREATED + INITIAL_WAIT_MS });
    expect(r).toMatchObject({ status: "skipped", detail: "payload_incompleto" });
    expect(f).not.toHaveBeenCalled();
  });
});
