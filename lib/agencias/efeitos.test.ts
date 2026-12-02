import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ path: "/api/v1/contacts", status: "active", agency: true }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(state.path ? { "x-pathname": state.path } : {}),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "ator",
    support: {
      organization_id: "cliente",
      agency_id: state.agency ? "agencia" : undefined,
      status: state.status,
      access_mode: "full",
    },
  }),
}));
import { requireSupportWrite } from "@/lib/impersonate/support";
beforeEach(() => {
  state.path = "/api/v1/contacts";
  state.status = "active";
  state.agency = true;
});
it.each([
  "/api/v1/team/invite",
    "/api/v1/%74eam/invite",
    "/api/v1/settings%2Fapi-tokens",
    "/api/v1//admin/platform-admins",
  "/api/v1/team/pessoa/reactivate",
  "/api/v1/settings/api-tokens",
  "/api/v1/admin/platform-admins",
  "",
])("delegation rejects permanent grants or paths without a trusted origin: %s", async (path) => {
  state.path = path;
  expect((await requireSupportWrite())?.status).toBe(403);
});
it("allows normal CRM operations with valid delegation", async () => {
  expect(await requireSupportWrite()).toBeNull();
});
it("denies normal operations after revocation", async () => {
  state.status = "revoked";
  expect((await requireSupportWrite())?.status).toBe(403);
});
it("retains the original global support guard", async () => {
  state.agency = false;
  state.path = "/api/v1/team/invite";
  expect(await requireSupportWrite()).toBeNull();
});
