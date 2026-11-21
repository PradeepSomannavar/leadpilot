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
  mfaEmDivida: vi.fn(async () => false),
  loadAuthUser: async () => ({ id: "u-1" }),
  orgAtivaSemPortao: async () => ({ orgId: "org-1", role: "agent", org_status: "active" }),
}));

/** A query que o handler recebeu na última chamada. */
async function queryRecebidaCom(qs: string): Promise<Record<string, unknown>> {
  const { GET } = await import("@/app/api/v1/conversations/route");
  await GET(new NextRequest(`http://x/api/v1/conversations${qs}`));
  const chamada = listConversationsHandler.mock.calls.at(-1);
  if (!chamada) throw new Error("o handler não foi chamado — a rota morreu antes");
  return (chamada as unknown[])[2] as Record<string, unknown>;
}

describe("GET /api/v1/conversations — o `tag` da query string chega ao handler", () => {
  beforeEach(() => listConversationsHandler.mockClear());

  it("com `?tag=vip`, o handler recebe a lista `['vip']`", async () => {
    expect((await queryRecebidaCom("?tag=vip")).tag).toEqual(["vip"]);
  });

  it("com `?tag=vip&tag=orçamento`, as DUAS chegam — a segunda não se perde", async () => {
    expect((await queryRecebidaCom("?tag=vip&tag=orçamento")).tag).toEqual([
      "vip",
      "orçamento",
    ]);
  });

  it("`?tag=vip&modo=ou` chega com o modo — E/OU não pode ser lido só na tela", async () => {
    const q = await queryRecebidaCom("?tag=vip&tag=orçamento&modo=ou");
    expect([q.tag, q.modo]).toEqual([["vip", "orçamento"], "ou"]);
  });

  it("sem `tag` na URL, o handler recebe `tag: undefined`", async () => {
    expect((await queryRecebidaCom("")).tag).toBeUndefined();
  });

  it("controle positivo: `?status=open` continua chegando", async () => {
    expect((await queryRecebidaCom("?status=open")).status).toEqual(["open"]);
  });

  it("a forma PLURAL chega inteira — `?status=open,pending`", async () => {
    expect((await queryRecebidaCom("?status=open,pending")).status).toEqual([
      "open",
      "pending",
    ]);
  });

  it("os dois juntos convivem — `?status=open&tag=vip`", async () => {
    const q = await queryRecebidaCom("?status=open&tag=vip");
    expect([q.status, q.tag]).toEqual([["open"], ["vip"]]);
  });
});
