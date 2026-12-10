import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
}));

import { dispatchWahaEvent } from "@/lib/waha/ingest";
import { CONTACT_DELETED_MESSAGE_PREVIEW } from "@/lib/messaging/withheld-text";

const CONVERSATION = "conv-1";
const SESSION = { id: "sessao-1", organization_id: "org-1" };

type Call = {
  tabela: string;
  payload: Record<string, unknown>;
  filtros: Array<[string, unknown]>;
};

const calls = vi.hoisted(() => ({ lista: [] as Call[] }));

function reset() {
  calls.lista.length = 0;
}

function adminOfLie(direction: "inbound" | "outbound", sentAt: string) {
  const chain = (table: string) => {
    const record: Call = { tabela: table, payload: {}, filtros: [] };
    const q: Record<string, unknown> = {
      eq: (col: string, val: unknown) => {
        record.filtros.push([col, val]);
        return q;
      },
      in: () => q,
      is: () => q,
      lte: (col: string, val: unknown) => {
        record.filtros.push([col, val]);
        return q;
      },
      select: async () => ({
        data: [
          {
            id: "msg-1",
            conversation_id: CONVERSATION,
            direction,
            external_id: "ABC123",
            sent_at: sentAt,
          },
        ],
        error: null,
      }),
      then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(ok, failure),
    };
    return { update: (payload: Record<string, unknown>) => { record.payload = payload; calls.lista.push(record); return q; } };
  };

  return { from: (tableLocal: string) => chain(tableLocal) };
}

const SENT_AT = "2026-11-10T12:00:00.000Z";

function eventDeletion() {
  return {
    event: "message.revoked",
    payload: { revokedMessageId: "3EB0ABC123", from: "5511999999999@c.us" },
  };
}

beforeEach(() => {
  reset();
});

describe("Contact deletion rewrites conversation preview", () => {
  it("Preview becomes the marker only when the deleted message is LAST", async () => {
    await dispatchWahaEvent(
      adminOfLie("inbound", SENT_AT) as never,
      SESSION as never,
      eventDeletion() as never,
      "req-1",
    );

    const updateLocal = calls.lista.find((c) => c.tabela === "conversations");
    expect(updateLocal, "a prévia da conversa não foi atualizada no apagamento").toBeDefined();
    expect(updateLocal!.payload).toEqual({ last_message_preview: CONTACT_DELETED_MESSAGE_PREVIEW });
    expect(updateLocal!.filtros).toContainEqual(["id", CONVERSATION]);
    expect(updateLocal!.filtros).toContainEqual(["organization_id", "org-1"]);
    expect(updateLocal!.filtros).toContainEqual(["last_message_at", SENT_AT]);
  });

  it("Marker contains no deleted text; it is fixed wording", async () => {
    await dispatchWahaEvent(
      adminOfLie("inbound", SENT_AT) as never,
      SESSION as never,
      eventDeletion() as never,
      "req-1",
    );

    const value = String(
      calls.lista.find((c) => c.tabela === "conversations")?.payload.last_message_preview,
    );
    expect(value).not.toMatch(/3EB0ABC123/);
    expect(value.toLowerCase()).toContain("deleted by the contact");
  });
});

describe("ATTENDANT-deleted messages do not change previews", () => {
  it("Their text remains team-visible so the list keeps showing it", async () => {
    await dispatchWahaEvent(
      adminOfLie("outbound", SENT_AT) as never,
      SESSION as never,
      eventDeletion() as never,
      "req-1",
    );

    expect(calls.lista.some((c) => c.tabela === "conversations")).toBe(false);
  });
});
