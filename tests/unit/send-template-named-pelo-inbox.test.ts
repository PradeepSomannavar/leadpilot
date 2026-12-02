import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/channels/meta/credentials", () => ({ resolveMetaCreds: vi.fn() }));

import { resolveMetaCreds } from "@/lib/channels/meta/credentials";
import { sendTemplateForSession } from "@/lib/channels/meta/send-template-for-session";

const COMPONENTS_NAMED = [
  { type: "HEADER", format: "TEXT", text: "Olá {{primeiro_nome}}" },
  { type: "BODY", text: "Seu pedido {{pedido_id}} saiu." },
];

function rowMirror(parameter_format: string) {
  return {
    name: "pedido_saiu",
    language: "pt_BR",
    status: "APPROVED",
    contract_hash: "h",
    parameter_format,
    components: COMPONENTS_NAMED,
  };
}


function dbWith(row: unknown) {
  const columnsRequests: string[] = [];
  const db = {
    from: () => {
      const q = {
        select: (cols: string) => {
          columnsRequests.push(cols);
          return q;
        },
        eq: () => q,
        maybeSingle: async () => ({ data: row, error: null }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { db, colunasPedidas: columnsRequests };
}

const SEND = {
  organizationId: "org-1",
  sessionRef: "PN",
  to: "5531999998888",
  name: "pedido_saiu",
  language: "pt_BR",
  values: { "header:primeiro_nome": "João", pedido_id: "DESK-001" },
  channelSessionId: "sess-1",
};

function stubFetchWithId(id: string) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify({ messages: [{ id }] }), { status: 200 }));
}

function bodySent(fetchSpy: ReturnType<typeof stubFetchWithId>) {
  const [, init] = fetchSpy.mock.calls.at(-1)!;
  return JSON.parse(init?.body as string) as {
    template: { components: { type: string; parameters: unknown[] }[] };
  };
}

beforeEach(() => {
  vi.mocked(resolveMetaCreds).mockReset();
  vi.mocked(resolveMetaCreds).mockResolvedValue({
    phoneNumberId: "PN",
    token: "tok",
    graphVersion: "v22.0",
    source: "session",
  });
});
afterEach(() => vi.restoreAllMocks());

describe("template NAMED via Inbox and API path (#2659)", () => {
  it("reads parameter_format from the mirror — without it the contract becomes POSITIONAL", async () => {
    stubFetchWithId("wamid.N");
    const { db, colunasPedidas: columnsRequests } = dbWith(rowMirror("NAMED"));
    await sendTemplateForSession(db, SEND);
    expect(columnsRequests.join(" ")).toContain("parameter_format");
  });

  it("each textual parameter that goes out to the Meta carries parameter_name", async () => {
    const fetchSpy = stubFetchWithId("wamid.N");
    const { db } = dbWith(rowMirror("NAMED"));

    expect(await sendTemplateForSession(db, SEND)).toBe("wamid.N");

    expect(bodySent(fetchSpy).template.components).toEqual([
      {
        type: "header",
        parameters: [{ type: "text", parameter_name: "primeiro_nome", text: "João" }],
      },
      {
        type: "body",
        parameters: [{ type: "text", parameter_name: "pedido_id", text: "DESK-001" }],
      },
    ]);
  });

  it("POSITIONAL mirror continues without parameter_name in payload", async () => {
    const fetchSpy = stubFetchWithId("wamid.P");
    const { db } = dbWith(rowMirror("POSITIONAL"));

    await sendTemplateForSession(db, SEND);


    expect(bodySent(fetchSpy).template.components).toEqual([
      { type: "header", parameters: [{ type: "text", text: "João" }] },
      { type: "body", parameters: [{ type: "text", text: "DESK-001" }] },
    ]);
  });
});
