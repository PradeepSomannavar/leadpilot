import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({ role: vi.fn(), support: vi.fn(), audit: vi.fn(), client: vi.fn(), admin: vi.fn(), modulo: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: deps.modulo }));

import { POST } from "./route";

const authenticateAs = (locale: "pt-BR" | "es") =>
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: locale },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "manager" },
  });

const importFlow = async (file: unknown) =>
  POST(
    await pedidoComTamanho("http://localhost/api/v1/ai/followup-flows/import", {
      method: "POST",
      body: JSON.stringify({ file }),
      headers: { "content-type": "application/json" },
    }),
  );

const FILE_WITHOUT_GRAPH = { format: "followup_flow", version: 1, flow: { name: "X" } };

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
});

describe("POST /followup-flows/import — problems in the importer's language", () => {
  it.each([
    ["pt-BR", 'flow.graph: Entrada inválida: esperava um objeto, recebeu um valor "undefined"'],
    ["es", "flow.graph: Entrada inválida: se esperaba objeto, recibido indefinido"],
  ] as const)("%s", async (locale, line) => {
    authenticateAs(locale);
    const res = await importFlow(FILE_WITHOUT_GRAPH);
    expect(res.status).toBe(422);
    const payload = (await res.json()) as { error: { code: string; details: { problemas: string[] } } };
    expect(payload.error.code).toBe("invalid_flow_file");
    expect(payload.error.details.problemas).toEqual([line]);
    expect(deps.client).not.toHaveBeenCalled();
    expect(deps.admin).not.toHaveBeenCalled();
  });
});

describe("POST /followup-flows/import — the request body also reads in the importer's language", () => {
  it.each([
    ["pt-BR", "name: Entrada inválida: esperava um texto, recebeu um número"],
    ["es", "name: Entrada inválida: se esperaba texto, recibido número"],
  ] as const)("%s", async (locale, line) => {
    authenticateAs(locale);
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/ai/followup-flows/import", {
        method: "POST",
        body: JSON.stringify({ file: FILE_WITHOUT_GRAPH, name: 5 }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(422);
    const payload = (await res.json()) as { error: { code: string; details: { problemas: string[] } } };
    expect(payload.error.code).toBe("validation_failed");
    expect(payload.error.details.problemas).toEqual([line]);
  });
});
