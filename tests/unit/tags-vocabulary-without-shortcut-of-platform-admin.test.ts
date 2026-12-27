import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "00000000-0000-4000-8000-0000000000e5";

const state = vi.hoisted(() => ({ papelNoBanco: "viewer", papelDaMembresia: "viewer" }));
const rpc = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
const redirecionar = vi.hoisted(() =>
  vi.fn((destination: string) => {
    throw new Error(`REDIRECT:${destination}`);
  }),
);


const PLATFORM_ADMIN = {
  id: "u-platform-admin",
  email: "pa@example.com",
  is_platform_admin: true,
  support: null,
  idioma: "pt-BR",
};

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => PLATFORM_ADMIN,
  requireAuth: async () => PLATFORM_ADMIN,
  resolveActiveOrg: async () => ({ orgId: ORG, name: "Org", role: state.papelDaMembresia }),
  activeOrganizationWithoutGate: async () => ({ orgId: ORG, name: "Org", role: state.papelDaMembresia, org_status: "active" }),
  isMfaOutstanding: async () => false,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("next/navigation", () => ({ redirect: redirecionar, useRouter: () => ({ refresh: vi.fn() }) }));

import { GET, POST } from "@/app/api/v1/tags/vocabulario/route";
import TagsPage from "@/app/app/settings/tags/page";


const WITHOUT_SEARCH = { searchParams: Promise.resolve({}) };


const calls = () => rpc.mock.calls.map((c) => c[0] as string);

function postar(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/v1/tags/vocabulario", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

beforeEach(() => {
  state.papelNoBanco = "viewer";
  state.papelDaMembresia = "viewer";
  redirecionar.mockClear();
  from.mockReset();
  from.mockImplementation(() => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = () => Promise.resolve({ data: { settings: {} }, error: null });
    return chain;
  });
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "fn_user_role_in_org") return { data: state.papelNoBanco, error: null };
    if (fn === "fn_vocabulario_de_tags") return { data: [], error: null };
    if (fn === "fn_vocabulario_de_tags_pagina") return { data: { items: [], total: 0 }, error: null };
    if (fn === "fn_vocabulario_de_tags_operar") return { data: { contatos: 0 }, error: null };
    return { data: null, error: { message: `rpc inesperada: ${fn}` } };
  });
});

describe("platform admin without manager role IN THIS organization", () => {
  it("⭐ GET route refuses with 403 before reading vocabulary", async () => {
    const answer = await GET(new NextRequest("http://localhost/api/v1/tags/vocabulario"));
    expect(answer.status).toBe(403);
    expect(calls()).not.toContain("fn_vocabulario_de_tags");
  });

  it("⭐ POST the route refuses with 403 before calling the operation", async () => {
    const answer = await postar({ acao: "renomear", tag: "vip", destino: "cliente-vip" });
    expect(answer.status).toBe(403);
    expect(calls()).not.toContain("fn_vocabulario_de_tags_operar");
  });

  it("⭐ the page sends to /403 instead of offering the three buttons", async () => {
    await expect(TagsPage(WITHOUT_SEARCH)).rejects.toThrow("REDIRECT:/403");
    expect(calls()).not.toContain("fn_vocabulario_de_tags");
    expect(calls()).not.toContain("fn_vocabulario_de_tags_pagina");
  });
});

describe("CONTROL: with the role of manager the door opens — otherwise the cases above would mean a broken route", () => {
  beforeEach(() => {
    state.papelNoBanco = "manager";
    state.papelDaMembresia = "manager";
  });

  it("GET returns 200 and reads the vocabulary", async () => {
    const answer = await GET(new NextRequest("http://localhost/api/v1/tags/vocabulario"));
    expect(answer.status, await answer.clone().text()).toBe(200);
    expect(calls()).toContain("fn_vocabulario_de_tags");
  });

  it("POST returns 200 and calls the operation", async () => {
    const answer = await postar({ acao: "renomear", tag: "vip", destino: "cliente-vip" });
    expect(answer.status, await answer.clone().text()).toBe(200);
    expect(calls()).toContain("fn_vocabulario_de_tags_operar");
  });

  it.each([
    ["obra123-renomeada", "OBRA123-RENOMEADA"],
    ["Prospecting", "prospecção"],
  ])("POST only renames the box from %s to %s without slashing before the RPC", async (tag, destination) => {
    const answer = await postar({ acao: "renomear", tag, destino: destination });
    expect(answer.status, await answer.clone().text()).toBe(200);
    const operations = rpc.mock.calls.filter(([fn]) => fn === "fn_vocabulario_de_tags_operar");
    expect(operations).toEqual([["fn_vocabulario_de_tags_operar", {
      p_org: ORG, p_acao: "renomear", p_tag: tag, p_destino: destination, p_cor: null,
    }]]);
  });

  it.each([
    { acao: "renomear", tag: " vip ", destino: "vip" },
    { acao: "renomear", tag: " ", destino: "VIP" },
    { acao: "apagar", tag: "vip" },
    { acao: "definir_cor", tag: "vip", cor: "#zzzzzz" },
  ])("POST preserves the refusal of the invalid body %j without calling the operation", async (body) => {
    const answer = await postar(body);
    expect(answer.status, await answer.clone().text()).toBe(422);
    expect(calls()).not.toContain("fn_vocabulario_de_tags_operar");
  });

  it("the page reads the vocabulary without redirecting", async () => {
    await TagsPage(WITHOUT_SEARCH);
    expect(redirecionar).not.toHaveBeenCalled();
    expect(calls()).toContain("fn_vocabulario_de_tags_pagina");
  });
});
