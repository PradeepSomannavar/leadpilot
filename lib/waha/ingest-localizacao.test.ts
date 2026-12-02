import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import {
  bodyOf,
  dispatchWahaEvent,
  localizacaoDoPayload,
  resolveMessageType,
  type WahaEnvelope,
  type WahaPayload,
} from "@/lib/waha/ingest";

interface RowMessage {
  id: string;
  organization_id: string;
  conversation_id?: string | null;
  external_id: string | null;
  direction?: string;
  body?: string | null;
  sent_via?: string;
  status?: string;
  metadata?: Record<string, unknown>;
  reply_to_message_id?: string | null;
  [k: string]: unknown;
}

interface Double {
  admin: unknown;
  messages: RowMessage[];
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
}

function databaseOfLie(preexistingItems: Array<Partial<RowMessage>> = []): Double {
  const messages: RowMessage[] = preexistingItems.map((m, i) => ({
    id: `pre-${i + 1}`,
    organization_id: "org-1",
    external_id: null,
    ...m,
  }));
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

  const query = (nameLocal: string) => {
    const filters: Array<[string, unknown]> = [];
    const differentItems: Array<[string, unknown]> = [];
    let suffix: string | null = null;
    let externalItems: string[] | null = null;

    const match = () => {
      if (nameLocal !== "messages") return [];
      return messages.filter(
        (m) =>
          filters.every(([c, v]) => (Array.isArray(v) ? v.includes(m[c]) : (m[c] ?? null) === v)) &&
          differentItems.every(([c, v]) => m[c] !== v) &&
          (externalItems === null || (m.external_id !== null && externalItems.includes(m.external_id))) &&
          (suffix === null || (typeof m.external_id === "string" && m.external_id.endsWith(suffix))),
      );
    };

    const q = {
      eq(column: string, value: unknown) {
        filters.push([column, value]);
        return q;
      },
      in(columnLocal: string, values: string[]) {
        if (columnLocal === "external_id") externalItems = values;
        else filters.push([columnLocal, values]);
        return q;
      },
      is(columnLocal2: string, valueLocal: unknown) {
        filters.push([columnLocal2, valueLocal]);
        return q;
      },
      neq(columnLocal3: string, valueLocal2: unknown) {
        differentItems.push([columnLocal3, valueLocal2]);
        return q;
      },
      like(columnLocal4: string, defaultLocal: string) {
        if (columnLocal4 === "external_id" && defaultLocal.startsWith("%\\_")) suffix = "_" + defaultLocal.slice(3);
        return q;
      },
      gte() {
        return q;
      },
      order() {
        return q;
      },
      limit() {
        return q;
      },
      then(ok: (v: unknown) => unknown) {
        return Promise.resolve(ok({ data: match(), error: null }));
      },
      async maybeSingle() {
        return { data: match()[0] ?? null, error: null };
      },
    };
    return q;
  };

  const table = (nameLocal2: string) => ({
    select: () => query(nameLocal2),
    insert: (row: Record<string, unknown>) => ({
      select: () => ({
        async maybeSingle() {
          if (nameLocal2 !== "messages") return { data: { id: "x" }, error: null };
          const external = row.external_id as string | null;
          const collides =
            external !== null &&
            messages.some((m) => m.organization_id === row.organization_id && m.external_id === external);
          if (collides) {
            return {
              data: null,
              error: { code: "23505", message: 'duplicate key value violates "messages_org_external_id_unique"' },
            };
          }
          const newLocal = { id: `msg-${messages.length + 1}`, ...row } as RowMessage;
          messages.push(newLocal);
          return { data: { id: newLocal.id }, error: null };
        },
      }),
    }),
    update: () => {
      const chainable: { error: null; eq: () => typeof chainable; in: () => typeof chainable } = {
        error: null,
        eq: () => chainable,
        in: () => chainable,
      };
      return chainable;
    },
  });

  const admin = {
    from: (nameLocal3: string) => table(nameLocal3),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };

  return { admin, messages, rpcs };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message.any", session: "default", payload };
}

const CHAT = "5511900000111@c.us";
const PIN = { latitude: -23.55, longitude: -46.63, live: false, name: "Padaria Central", address: "Rua das Flores, 100" };

describe("Location pins work in both directions", () => {
  it("Customer location becomes location with link and metadata.location", async () => {
    const { admin, messages } = databaseOfLie();
    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ id: `false_${CHAT}_3EB0PINO0000000000000001`, from: CHAT, fromMe: false, body: "", location: PIN, timestamp: 1_760_000_000 }),
      "req-1",
    );
    const rowLocal = messages.find((m) => m.direction === "inbound");
    expect(rowLocal, "o pino do cliente foi descartado").toBeDefined();
    expect(rowLocal!.type).toBe("location");
    expect(rowLocal!.body).toBe("📍 Padaria Central — Rua das Flores, 100 — https://maps.google.com/?q=-23.55,-46.63");
    expect(rowLocal!.metadata?.location).toEqual({
      latitude: -23.55,
      longitude: -46.63,
      nome: "Padaria Central",
      endereco: "Rua das Flores, 100",
    });
  });

  it("Owner mobile location becomes outbound location", async () => {
    const { admin, messages } = databaseOfLie();
    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ id: `true_${CHAT}_3EB0PINO0000000000000002`, from: CHAT, to: CHAT, fromMe: true, body: "", location: { latitude: -23.5, longitude: -46.6 }, timestamp: 1_760_000_100 }),
      "req-1",
    );
    const rowLocal2 = messages.find((m) => m.direction === "outbound");
    expect(rowLocal2, "o pino do celular foi descartado").toBeDefined();
    expect(rowLocal2!.type).toBe("location");
    expect(rowLocal2!.sent_via).toBe("external_device");
    expect(rowLocal2!.body).toBe("📍 https://maps.google.com/?q=-23.5,-46.6");
    expect(rowLocal2!.metadata?.location).toEqual({ latitude: -23.5, longitude: -46.6 });
  });
});

describe("Read location pin", () => {
  it("Accepts NOWEB _data.message.locationMessage", () => {
    const p: WahaPayload = {
      id: "x",
      body: "",
      _data: { message: { locationMessage: { degreesLatitude: -23.5, degreesLongitude: -46.6, name: "Casa" } } },
    };
    expect(localizacaoDoPayload(p)).toEqual({ latitude: -23.5, longitude: -46.6, nome: "Casa" });
    expect(resolveMessageType(p)).toBe("location");
  });

  it("WEBJS location body is a thumbnail; stored body describes the pin instead", () => {
    expect(bodyOf({ id: "x", type: "location", body: "/9j/4AAQSkZJRgABAQ…", location: { latitude: 1, longitude: 2 } })).toBe(
      "📍 https://maps.google.com/?q=1,2",
    );
  });

  it("Out-of-Earth coordinates or (0,0) are not pins and ordinary messages remain unchanged", async () => {
    expect(localizacaoDoPayload({ id: "x", location: { latitude: 120, longitude: 10 } })).toBeNull();
    expect(localizacaoDoPayload({ id: "x", location: { latitude: 0, longitude: 0 } })).toBeNull();
    const common: WahaPayload = { id: "x", body: "oi", location: null };
    expect(resolveMessageType(common)).toBe("text");
    expect(bodyOf(common)).toBe("oi");

    const { admin, messages } = databaseOfLie();
    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ id: `true_${CHAT}_3EB0PINO0000000000000003`, from: CHAT, to: CHAT, fromMe: true, body: "", location: { latitude: 0, longitude: 0 } }),
      "req-1",
    );
    expect(messages).toHaveLength(0);
  });
});
