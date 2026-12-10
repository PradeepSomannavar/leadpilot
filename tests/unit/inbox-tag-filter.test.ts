import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listConversationsHandler = vi.fn(async () => ({
  conversations: [],
  cursor: null,
  has_more: false,
}));

vi.mock("@/app/api/v1/conversations/_handler", () => ({ listConversationsHandler }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } }, error: null }) },
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  loadAuthUser: async () => ({ id: "u-1" }),
  activeOrganizationWithoutGate: async () => ({ orgId: "org-1", role: "agent", org_status: "active" }),
}));


async function queryReceivedWith(qs: string): Promise<Record<string, unknown>> {
  const { GET } = await import("@/app/api/v1/conversations/route");
  await GET(new NextRequest(`http://x/api/v1/conversations${qs}`));
  const call = listConversationsHandler.mock.calls.at(-1);
  if (!call) throw new Error("o handler não foi chamado — a rota morreu antes");
  return (call as unknown[])[2] as Record<string, unknown>;
}

describe("GET /api/v1/conversations — o `tag` da query string chega ao handler", () => {
  beforeEach(() => listConversationsHandler.mockClear());

  it("with `?tag=vip`, the handler receives the list `['vip']`", async () => {
    expect((await queryReceivedWith("?tag=vip")).tag).toEqual(["vip"]);
  });

  it("with `?tag=vip&tag=orçamento`, BOTH arrive — the second is not lost", async () => {
    expect((await queryReceivedWith("?tag=vip&tag=orçamento")).tag).toEqual([
      "vip",
      "orçamento",
    ]);
  });

  it("`?tag=vip&modo=ou` arrives with the mode — AND/OR cannot be read only on the screen", async () => {
    const q = await queryReceivedWith("?tag=vip&tag=orçamento&modo=ou");
    expect([q.tag, q.modo]).toEqual([["vip", "orçamento"], "ou"]);
  });

  it("without `tag` in the URL, the handler receives `tag: undefined`", async () => {
    expect((await queryReceivedWith("")).tag).toBeUndefined();
  });

  it("positive control: `?status=open` keeps coming", async () => {
    expect((await queryReceivedWith("?status=open")).status).toEqual(["open"]);
  });

  it("the PLURAL form arrives in one piece — `?status=open,pending`", async () => {
    expect((await queryReceivedWith("?status=open,pending")).status).toEqual([
      "open",
      "pending",
    ]);
  });

  it("the two live together — `?status=open&tag=vip`", async () => {
    const q = await queryReceivedWith("?status=open&tag=vip");
    expect([q.status, q.tag]).toEqual([["open"], ["vip"]]);
  });
});
