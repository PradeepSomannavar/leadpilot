import { beforeEach, describe, expect, it, vi } from "vitest";



const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  AI_GATEWAY_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_BASE_URL: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/health", () => ({ synchronizeConnectionHealth: vi.fn(async () => {}) }));

import { audit } from "@/lib/audit";
import { dispatchWahaEvent } from "@/lib/waha/ingest";

const ORG = "org-1";
const SESSION = { id: "sess-1", organization_id: ORG, is_warmup_complete: true, warmup_started_at: null };

interface Row {
  id: string;
  organization_id: string;
  conversation_id: string;
  external_id: string;
  direction: "inbound" | "outbound";
  body: string | null;
  edited_at: string | null;
  revoked_at: string | null;
}

function rowLocal(
  id: string,
  external_id: string,
  body: string,
  direction: "inbound" | "outbound" = "inbound",
): Row {
  return {
    id,
    organization_id: ORG,
    conversation_id: "conv-1",
    external_id,
    direction,
    body,
    edited_at: null,
    revoked_at: null,
  };
}

function makeAdmin(rows: Row[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const from = (name: string): any => {
    let op: "select" | "update" | "insert" | "delete" = "select";
    let payload: Record<string, unknown> | null = null;
    const filters: Array<[string, unknown]> = [];
    const home = (row: Row) =>
      filters.every(([k, v]) =>
        Array.isArray(v)
          ? (v as unknown[]).includes((row as unknown as Record<string, unknown>)[k])
          : (row as unknown as Record<string, unknown>)[k] === v,
      );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      update: (p: Record<string, unknown>) => {
        op = "update";
        payload = p;
        return chain;
      },
      insert: () => {
        op = "insert";
        return chain;
      },
      delete: () => {
        op = "delete";
        return chain;
      },
      eq: (k: string, v: unknown) => {
        filters.push([k, v]);
        return chain;
      },
      in: (k: string, v: unknown) => {
        filters.push([k, v]);
        return chain;
      },

      is: (k: string, v: unknown) => {
        filters.push([k, v]);
        return chain;
      },
      lte: (k: string, v: unknown) => {
        filters.push([k, v]);
        return chain;
      },
      limit: () => chain,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),

      then: (response: (v: unknown) => unknown) => {
        const atingidas = op === "update" && name === "messages" && payload ? rows.filter(home) : [];
        for (const row of atingidas) Object.assign(row, payload);
        return Promise.resolve({ data: op === "update" ? atingidas : null, error: null }).then(response);
      },
    };
    return chain;
  };
  return { from, rpc: () => Promise.resolve({ data: null, error: null }) } as never;
}

const receivedEdited = (chat: string, bare: string, bodyLocal: string) => ({
  event: "message.edited",
  payload: {
    id: `false_${chat}_${bare}`,
    from: chat,
    fromMe: false,
    editedMessageId: bare,
    body: bodyLocal,
    type: "text",
  },
});

const receivedDeleted = (chat: string, bare: string) => ({
  event: "message.revoked",
  payload: {
    after: { id: `false_${chat}_3EB0PROTOCOLO`, from: chat, fromMe: false },
    before: null,
    revokedMessageId: bare,
  },
});


const receivedDeletedFlat = (chat: string, bare: string) => ({
  event: "message.revoked",
  payload: {
    id: `false_${chat}_${bare}`,
    from: chat,
    fromMe: false,
    revokedMessageId: bare,
    type: "revoked",
  },
});

const sentEdited = (chat: string, bare: string, bodyLocal: string) => ({
  event: "message.edited",
  payload: {
    id: `true_${chat}_${bare}`,
    from: chat,
    fromMe: true,
    editedMessageId: bare,
    body: bodyLocal,
    type: "text",
  },
});


const sentDeleted = (chat: string, bare: string) => ({
  event: "message.revoked",
  payload: {
    after: { id: `true_${chat}_3EB0PROTOCOLO`, from: chat, fromMe: true },
    before: null,
    revokedMessageId: bare,
  },
});

const CHAT = "5511999999999@lid";
const CHAT_B = "5521888888888@lid";

beforeEach(() => vi.clearAllMocks());

describe("Editing and deleting RECEIVED messages arrives in the CRM", () => {
  it("editing writes the new text and stamps `edited_at` on the received line", async () => {
    const rows = [rowLocal("m1", `false_${CHAT}_3EB0RECEBIDA`, "preço antigo")];
    await dispatchWahaEvent(
      makeAdmin(rows),
      SESSION,
      receivedEdited(CHAT, "3EB0RECEBIDA", "preço novo: 300"),
      "req-1",
    );
    expect(rows[0]!.body).toBe("preço novo: 300");
    expect(rows[0]!.edited_at).not.toBeNull();
  });

  it("erase for everyone stamps `revoked_at` and does NOT clean the body", async () => {
    const rows = [rowLocal("m1", `false_${CHAT}_3EB0RECEBIDA`, "texto combinado")];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, receivedDeleted(CHAT, "3EB0RECEBIDA"), "req-2");
    expect(rows[0]!.revoked_at).not.toBeNull();


    expect(rows[0]!.body).toBe("texto combinado");
  });

  it("the revocation that arrives through the channel leaves TRACK — and never the body", async () => {
    const rows = [rowLocal("m1", `false_${CHAT}_3EB0RECEBIDA`, "texto combinado")];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, receivedDeleted(CHAT, "3EB0RECEBIDA"), "req-7");

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "message.revoked_in_channel",
        organizationId: ORG,
        resourceType: "message",
        resourceId: "m1",
        requestId: "req-7",
        metadata: expect.objectContaining({
          conversation_id: "conv-1",
          direction: "inbound",
          conteudo_preservado: true,
        }),
      }),
    );


    expect(JSON.stringify(vi.mocked(audit).mock.calls)).not.toContain("texto combinado");
  });

  it("deleting someone else's conversation ID leaves no trail — there was no event", async () => {
    const rows = [rowLocal("m-a", `false_${CHAT}_3EB0X`, "fica como está")];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, receivedDeleted(CHAT_B, "3EB0X"), "req-8");
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("echo of a deletion made by the TELA does not record the track or re-stamp the time", async () => {
    const stampOfScreen = "2026-10-22T10:00:00.000Z";
    const rows = [{ ...rowLocal("m-env", "3EB0ENVIADA", "valor errado", "outbound"), revoked_at: stampOfScreen }];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, sentDeleted(CHAT, "3EB0ENVIADA"), "req-9");
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
    expect(rows[0]!.revoked_at).toBe(stampOfScreen);
  });

  it("erasing via the APP (the number itself) records ONE track, and re-delivery does not duplicate", async () => {
    const rows = [rowLocal("m-env", "3EB0ENVIADA", "valor errado", "outbound")];
    const admin = makeAdmin(rows);
    await dispatchWahaEvent(admin, SESSION, sentDeleted(CHAT, "3EB0ENVIADA"), "req-10");
    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "message.revoked_in_channel",
        resourceId: "m-env",
        metadata: expect.objectContaining({ direction: "outbound" }),
      }),
    );

    await dispatchWahaEvent(admin, SESSION, sentDeleted(CHAT, "3EB0ENVIADA"), "req-10b");
    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
  });

  it("flat erase (chat at the top) also stamps `revoked_at`", async () => {
    const rows = [rowLocal("m1", `false_${CHAT}_3EB0RECEBIDA`, "texto combinado")];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, receivedDeletedFlat(CHAT, "3EB0RECEBIDA"), "req-2b");
    expect(rows[0]!.revoked_at).not.toBeNull();
  });
});

describe("editing the SENT message continues to work", () => {
  it("matches the shipping line (bare) without depending on the compound", async () => {
    const rows = [rowLocal("m-env", "3EB0ENVIADA", "valor errado")];
    await dispatchWahaEvent(
      makeAdmin(rows),
      SESSION,
      sentEdited("5511999999999@c.us", "3EB0ENVIADA", "valor certo"),
      "req-3",
    );
    expect(rows[0]!.body).toBe("valor certo");
    expect(rows[0]!.edited_at).not.toBeNull();
  });
});

describe("marriage REQUIRES chat — ambiguous id between conversations", () => {
  it("the same tail in ANOTHER conversation is NOT played", async () => {


    const rows = [
      rowLocal("m-a", `false_${CHAT}_3EB0AMBIG`, "texto da conversa A"),
      rowLocal("m-b", `false_${CHAT_B}_3EB0AMBIG`, "texto da conversa B"),
    ];
    await dispatchWahaEvent(
      makeAdmin(rows),
      SESSION,
      receivedEdited(CHAT_B, "3EB0AMBIG", "só a B mudou"),
      "req-4",
    );
    expect(rows.find((r) => r.id === "m-b")!.body).toBe("só a B mudou");
    expect(rows.find((r) => r.id === "m-b")!.edited_at).not.toBeNull();

    expect(rows.find((r) => r.id === "m-a")!.body).toBe("texto da conversa A");
    expect(rows.find((r) => r.id === "m-a")!.edited_at).toBeNull();
  });

  it("Deleting someone else's conversation ID doesn't affect anything", async () => {
    const rows = [rowLocal("m-a", `false_${CHAT}_3EB0X`, "fica como está")];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, receivedDeleted(CHAT_B, "3EB0X"), "req-5");
    expect(rows[0]!.revoked_at).toBeNull();
  });

  it("unknown id does not invent a line or change anything", async () => {
    const rows = [rowLocal("m-a", `false_${CHAT}_3EB0OUTRO`, "intocada")];
    await dispatchWahaEvent(makeAdmin(rows), SESSION, receivedEdited(CHAT, "3EB0FANTASMA", "x"), "req-6");
    expect(rows[0]!.body).toBe("intocada");
    expect(rows[0]!.edited_at).toBeNull();
  });
});
