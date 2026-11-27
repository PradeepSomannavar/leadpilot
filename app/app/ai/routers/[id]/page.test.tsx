import { describe, expect, it, vi } from "vitest";

const { requireAuthMock, resolveActiveOrgMock, createClientMock, canaisMock: channelsMock } = vi.hoisted(() => ({
  requireAuthMock: vi.fn(),
  resolveActiveOrgMock: vi.fn(),
  createClientMock: vi.fn(),
  canaisMock: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: requireAuthMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/ai/classifier-models", () => ({ listClassifierModels: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/channels/selectable", () => ({ listSelectableChannels: channelsMock }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("./_client", () => ({ RouterEditorClient: () => null }));

import RouterEditorPage from "./page";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ROUTER_ID = "55555555-5555-4555-8555-555555555555";

const CHANNELS_FIXTURE = [
  { id: "s2", display_name: "Do outro roteador", phone_number: null, status: "WORKING", provider: "evolution" },
  { id: "s3", display_name: "Livre", phone_number: null, status: "WORKING", provider: "evolution" },
];

function fakeClient(selects: Record<string, string>) {
  return {
    from(table: string) {
      let columns = "";
      const q = {
        select(c: string) {
          columns = c;
          selects[table] = c;
          return q;
        },
        eq: () => q,
        is: () => q,
        order: () => Promise.resolve(data(table, columns)),
        maybeSingle: () => Promise.resolve(data(table, columns)),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(data(table, columns)).then(resolve),
      };
      return q;
    },
  };
}

function data(table: string, columns: string): { data: unknown; error: null } {
  if (table === "ai_routers") {
    if (columns.trim() === "channel_session_id") {
  // Number s2 already belongs to another router.
      return { data: [{ channel_session_id: "s2" }], error: null };
    }
    return {
      data: {
        id: ROUTER_ID,
        name: "Router",
        channel_session_id: "s1",
        is_active: true,
        config: {},
        fallback_agent_id: null,
      },
      error: null,
    };
  }
  return { data: [], error: null };
}

describe("router editor server-side SELECT (#2415)", () => {
  it("selects members with pipeline_id and stage_id", async () => {
    requireAuthMock.mockResolvedValue({ is_platform_admin: true, support: false });
    resolveActiveOrgMock.mockResolvedValue({ orgId: ORG_ID, role: "admin" });
    channelsMock.mockResolvedValue(CHANNELS_FIXTURE);

    const selects: Record<string, string> = {};
    createClientMock.mockReturnValue(fakeClient(selects));

    const el = await RouterEditorPage({ params: Promise.resolve({ id: ROUTER_ID }) });
    expect(el).toBeTruthy();
    expect(selects.ai_router_members).toContain("pipeline_id");
    expect(selects.ai_router_members).toContain("stage_id");
  });
});

describe("#4340 — SSR provides eligible destinations when changing the number", () => {
  it("offers only active numbers WITHOUT routers, excluding the old and already-routed numbers", async () => {
    requireAuthMock.mockResolvedValue({ is_platform_admin: true, support: false });
    resolveActiveOrgMock.mockResolvedValue({ orgId: ORG_ID, role: "admin" });
    channelsMock.mockResolvedValue(CHANNELS_FIXTURE);
    createClientMock.mockReturnValue(fakeClient({}));

    const el = await RouterEditorPage({ params: Promise.resolve({ id: ROUTER_ID }) });

  // Inspect the created element, not a render: page.tsx is a server component.
    const props = (el as { props: { children: { props: Record<string, unknown> } } }).props.children
      .props;
    expect(props.numeroRemovido, "s1 não está entre os oferecíveis").toBe(true);
    expect(props.numerosLivres).toEqual([{ id: "s3", rotulo: "Livre" }]);
  });
});
