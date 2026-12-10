import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

const h = vi.hoisted(() => ({ status: "suspended" as string }));

vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect(${destination}) numa rota de API`);
  },
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async (): Promise<AuthUser> =>
    ({ id: "u-1", email: "a@b.c", idioma: "pt-BR", organizations: [] }) as unknown as AuthUser,
  activeOrganizationWithoutGate: async (): Promise<ActiveOrg> => ({
    orgId: "org-1",
    name: "Org",
    role: "admin",
    org_status: h.status,
  }),
  isMfaOutstanding: async () => false,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } }, error: null }) },
  }),
}));

const ROUTES: Array<[string, () => Promise<Response>]> = [
  ["conversations", async () => (await import("@/app/api/v1/conversations/route")).GET(
    new Request("http://x/api/v1/conversations") as never)],
  ["channel-sessions", async () => (await import("@/app/api/v1/channel-sessions/route")).GET()],
  ["mcp/tools", async () => (await import("@/app/api/v1/mcp/tools/route")).GET(
    new Request("http://x/api/v1/mcp/tools") as never)],
  ["voice/sessions/status", async () => (await import("@/app/api/v1/voice/sessions/status/route")).GET()],
];

beforeEach(() => {
  h.status = "suspended";
});

describe("API route with company suspended", () => {
  it.each(ROUTES)("%s → 403 org_suspended em JSON", async (name, call) => {
    const response = await call();
    expect(response.status).toBe(403);
    expect(response.headers.get("location")).toBeNull();
    const body = await response.json();
    expect(body.error.code).toBe("org_suspended");
  });

  it("CONTROL — operating company passes the gate (not the 403 suspension)", async () => {
    h.status = "active";
    const response = await ROUTES[3]![1]().catch((e: unknown) => e);


    if (response instanceof Response) {
      expect(response.status).not.toBe(403);
    } else {
      expect(String(response)).not.toMatch(/org_suspended|redirect/);
    }
  });
});
