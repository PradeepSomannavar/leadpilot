import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: vi.fn(async () => false) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import * as setores from "@/app/api/v1/attendants/sectors/route";
import * as setor from "@/app/api/v1/attendants/sectors/[id]/route";
import * as vinculo from "@/app/api/v1/attendants/sector/[user_id]/route";
import * as filaDaConversa from "@/app/api/v1/conversations/[id]/sector/route";

const ID = "44444444-4444-4444-8444-444444444444";
const req = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/v1/attendants/sectors", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sectors module off: routes do not exist", () => {
  const cases: Array<[string, () => Promise<Response>]> = [
    ["GET /sectors", () => setores.GET(req("GET"))],
    ["POST /sectors", () => setores.POST(req("POST", { name: "Suporte" }))],
    ["PATCH /sectors/[id]", () => setor.PATCH(req("PATCH", { name: "X" }), { params: Promise.resolve({ id: ID }) })],
    ["DELETE /sectors/[id]", () => setor.DELETE(req("DELETE"), { params: Promise.resolve({ id: ID }) })],
    ["PUT /sector/[user_id]", () => vinculo.PUT(req("PUT", { sector_ids: [ID] }), { params: Promise.resolve({ user_id: ID }) })],


    [
      "PUT /conversations/[id]/sector",
      () => filaDaConversa.PUT(req("PUT", { sector_id: ID }), { params: Promise.resolve({ id: ID }) }),
    ],
    [
      "GET /conversations/[id]/sector",
      () => filaDaConversa.GET(req("GET"), { params: Promise.resolve({ id: ID }) }),
    ],
  ];

  for (const [name, call] of cases) {
    it(`${name} → 404, without authorizing or reading the bank`, async () => {
      const response = await call();
      expect(response.status).toBe(404);
      expect(isModuleEnabled).toHaveBeenCalledWith(expect.anything(), "setores");
      expect(requireRole).not.toHaveBeenCalled();
      expect(createClient).not.toHaveBeenCalled();
    });
  }
});

describe("sectors module off: Team does not show the tab", () => {


  const page = readFileSync("app/app/team/page.tsx", "utf8");

  it("the page reads the module and only draws the tab when turned on", () => {
    expect(page).toContain('isModuleEnabled(createAdminClient(), "setores")');
    expect(page).toMatch(/setoresLigado \? \(\s*<TabsTrigger value="sectors">/);
    expect(page).toMatch(/setoresLigado \? \(\s*<TabsContent value="sectors"/);
  });

  it("the Service tab receives the same key", () => {
    expect(page).toContain("setoresLigado={setoresLigado}");
  });
});
