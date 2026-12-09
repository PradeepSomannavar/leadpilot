import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  admin: vi.fn(),
  modulo: vi.fn(),
  rate: vi.fn(),
  host: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: deps.modulo }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.rate }));
vi.mock("@/lib/external-db/guardas", () => ({ validateDatabaseHost: deps.host }));
vi.mock("@/lib/external-db/credenciais", () => ({
  encryptPassword: () => ({ password_encrypted: "\\x01", password_iv: "\\x02", password_tag: "\\x03" }),
}));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";

const selected: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  selected.length = 0;
  deps.modulo.mockResolvedValue(true);
  deps.support.mockResolvedValue(null);
  deps.rate.mockResolvedValue({ allowed: true });
  deps.host.mockResolvedValue({ ok: true, enderecos: ["10.0.0.5"] });
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  });
});

describe("POST /api/v1/external-db/connections", () => {
  it("a NEW connection starts with sources in list mode (the assistant sees nothing until the administrator marks them)", async () => {
    let inserido: Record<string, unknown> | undefined;
    deps.admin.mockReturnValue({
      from: () => ({
        insert: (payload: Record<string, unknown>) => {
          inserido = payload;
          return {
            select: (columns: string) => {
              selected.push(columns);
              return { single: async () => ({ data: { id: "c-1", ...payload }, error: null }) };
            },
          };
        },
      }),
    });

    const res = await POST(
      new NextRequest("http://localhost/api/v1/external-db/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "Outro CRM",
          host: "10.0.0.5",
          database_name: "app",
          username: "leitor",
          password: "segredo",
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(inserido?.source_mode).toBe("list");
    const event = deps.audit.mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(event.metadata.source_mode).toBe("list");
  });

  it("the write comes back from the BASE TABLE: the insert's select doesn't ask for the computed sources_count column", async () => {
    deps.admin.mockReturnValue({
      from: () => ({
        insert: (payload: Record<string, unknown>) => ({
          select: (columns: string) => {
            selected.push(columns);
            return { single: async () => ({ data: { id: "c-1", ...payload }, error: null }) };
          },
        }),
      }),
    });

    const res = await POST(
      new NextRequest("http://localhost/api/v1/external-db/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "Outro CRM",
          host: "10.0.0.5",
          database_name: "app",
          username: "leitor",
          password: "segredo",
        }),
      }),
    );

    expect(res.status).toBe(201);
    // Without this, asking for sources_count on the base table broke with 42703 and the route returned 500.
    expect(selected.join(",")).not.toContain("sources_count");
    expect(selected.join(",")).toContain("id");
    expect(selected.join(",")).toContain("source_mode");
    expect(selected.join(",")).toContain("db_type");
  });

  it("the body does NOT choose the mode: a source_mode sent by the client is refused by the strict contract", async () => {
    deps.admin.mockReturnValue({ from: () => ({}) });
    const res = await POST(
      new NextRequest("http://localhost/api/v1/external-db/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "x",
          host: "10.0.0.5",
          database_name: "app",
          username: "u",
          password: "p",
          source_mode: "all",
        }),
      }),
    );
    expect(res.status).toBe(422);
  });

  it("creating without db_type writes postgres in the insert and in the audit", async () => {
    let inserido: Record<string, unknown> | undefined;
    deps.admin.mockReturnValue({
      from: () => ({
        insert: (payload: Record<string, unknown>) => {
          inserido = payload;
          return { select: () => ({ single: async () => ({ data: { id: "c-1", ...payload }, error: null }) }) };
        },
      }),
    });

    const res = await POST(
      new NextRequest("http://localhost/api/v1/external-db/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "Outro CRM",
          host: "10.0.0.5",
          database_name: "app",
          username: "leitor",
          password: "segredo",
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(inserido?.db_type).toBe("postgres");
    const event = deps.audit.mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(event.metadata.db_type).toBe("postgres");
  });

  it("creating with db_type mysql and no port writes mysql and port 3306 in the insert and answers 201; the audit carries mysql", async () => {
    let inserido: Record<string, unknown> | undefined;
    deps.admin.mockReturnValue({
      from: () => ({
        insert: (payload: Record<string, unknown>) => {
          inserido = payload;
          return { select: () => ({ single: async () => ({ data: { id: "c-1", ...payload }, error: null }) }) };
        },
      }),
    });
    const res = await POST(
      new NextRequest("http://localhost/api/v1/external-db/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "WP",
          host: "10.0.0.5",
          database_name: "wp",
          username: "leitor",
          password: "segredo",
          db_type: "mysql",
        }),
      }),
    );
    expect(res.status).toBe(201);
    expect(inserido?.db_type).toBe("mysql");
    expect(inserido?.port).toBe(3306);
    const event = deps.audit.mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(event.metadata.db_type).toBe("mysql");
  });
});
