import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  moduloLigado: vi.fn(),
  configDaEspera: vi.fn(),
  inscreverNaEspera: vi.fn(),
  tabelas: [] as string[],
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "u1" }, org: { orgId: "org-1", role: "manager" } }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: mock.moduloLigado }));
vi.mock("@/lib/agenda/encaixe-supabase", () => ({
  configDaEspera: mock.configDaEspera,
  inscreverNaEspera: mock.inscreverNaEspera,
}));
const client = {
  from: (table: string) => {
    mock.tabelas.push(table);
    throw new Error(`não devia consultar ${table}`);
  },
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));

import { GET, PATCH, POST } from "./route";

const request = (body: unknown) =>
  new Request("http://teste/api/v1/agenda/lista-de-espera", { method: "POST", body: JSON.stringify(body) }) as never;

const ENROLLMENT = {
  contact_id: "3f0a1d2e-6b7c-4d8e-9f01-23456789abcd",
  event_type_id: "4f0a1d2e-6b7c-4d8e-9f01-23456789abcd",
};

beforeEach(() => {
  vi.clearAllMocks();
  mock.tabelas.length = 0;
  mock.moduloLigado.mockResolvedValue(true);
  mock.configDaEspera.mockResolvedValue({ ativa: true });
});

describe("module disabled", () => {
  it("all three endpoints return 404 without touching any tables", async () => {
    mock.moduloLigado.mockResolvedValue(false);
    for (const response of [await GET(), await PATCH(request({})), await POST(request({}))]) {
      expect(response.status).toBe(404);
    }
    expect(mock.tabelas).toEqual([]);
  });
});

describe("deadlines have no defaults", () => {
  it("enabling without all three deadlines is rejected", async () => {
    const r = await PATCH(request({ ativa: true, prazo_maximo_minutos: 60 }));
    expect(r.status).toBe(422);
    expect(mock.tabelas).toEqual([]);
  });
});

describe("enrollment", () => {
  it("does not enroll when the organization has not enabled it", async () => {
    mock.configDaEspera.mockResolvedValue(null);
    expect((await POST(request({ ...ENROLLMENT, consentimento: true }))).status).toBe(409);
  });

  it("does not enroll without consent", async () => {
    expect((await POST(request(ENROLLMENT))).status).toBe(422);
    expect((await POST(request({ ...ENROLLMENT, consentimento: false }))).status).toBe(422);
    expect(mock.inscreverNaEspera).not.toHaveBeenCalled();
  });

  it("an invalid window is rejected on write", async () => {
    const windows = [{ dia: 2, de: "09:00", ate: "12:00" }];
    expect((await POST(request({ ...ENROLLMENT, consentimento: true, janelas: windows }))).status).toBe(422);
  });
});
