import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: (v: unknown) => Buffer.from(String(v)),
  decryptKey: vi.fn(() => "senha-decifrada"),
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { decryptKey } from "@/lib/crypto/aes_gcm";

import { carregarConexao } from "./credenciais";

const ROW = {
  id: "conn-1",
  organization_id: "org-1",
  db_type: "postgres",
  label: "Meu Postgres",
  host: "db.exemplo.com",
  port: 5432,
  database_name: "outro_crm",
  username: "leitor",
  password_encrypted: "\\xaa",
  password_iv: "\\xbb",
  password_tag: "\\xcc",
  ssl_mode: "require",
  enabled: true,
  max_rows: 800,
  max_filters: 40,
  max_response_bytes: 120000,
  source_mode: "all",
  sources: [],
  updated_at: "2026-09-11T00:00:00.000Z",
};


function adminFake(result: { data: unknown; error: unknown }) {
  const eq: Array<[string, unknown]> = [];
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      eq.push([column, value]);
      return builder;
    },
    maybeSingle: async () => result,
  };
  const admin = { from: () => builder } as unknown as SupabaseClient;
  return { admin, eq };
}

describe("carregarConexao", () => {
  beforeEach(() => {
    vi.mocked(decryptKey).mockReset();
    vi.mocked(decryptKey).mockReturnValue("senha-decifrada");
  });

  it("ALWAYS filters organization_id and id, the #236 lesson", async () => {
    const { admin, eq } = adminFake({ data: ROW, error: null });
    await carregarConexao(admin, "org-1", "conn-1");
    expect(eq).toEqual([
      ["organization_id", "org-1"],
      ["id", "conn-1"],
    ]);
  });

  it("returns decrypted connection; updated_at versions the pool", async () => {
    const { admin } = adminFake({ data: ROW, error: null });
    await expect(carregarConexao(admin, "org-1", "conn-1")).resolves.toEqual({
      ok: true,
      conexao: {
        id: "conn-1",
        organizationId: "org-1",
        dbType: "postgres",
        label: "Meu Postgres",
        host: "db.exemplo.com",
        port: 5432,
        database: "outro_crm",
        username: "leitor",
        password: "senha-decifrada",
        sslMode: "require",
        maxRows: 800,
        maxFilters: 40,
        maxResponseBytes: 120000,
        chaveDoCliente: null,
        sourceMode: "all",
        fontes: [],
        versao: "2026-09-11T00:00:00.000Z",
      },
    });
  });

  it("reads engine from row: mysql db_type returns mysql dbType", async () => {
    const { admin } = adminFake({ data: { ...ROW, db_type: "mysql" }, error: null });
    const r = await carregarConexao(admin, "org-1", "conn-1");
    expect(r.ok && r.conexao.dbType).toBe("mysql");
  });

  it("customer-identifying column requires its type", async () => {
    const withValue = adminFake({
      data: { ...ROW, customer_key_column: "telefone", customer_key_kind: "phone" },
      error: null,
    });
    const r = await carregarConexao(withValue.admin, "org-1", "conn-1");
    expect(r.ok && r.conexao.chaveDoCliente).toEqual({ coluna: "telefone", tipo: "phone" });

    const half = adminFake({ data: { ...ROW, customer_key_column: "telefone" }, error: null });
    const r2 = await carregarConexao(half.admin, "org-1", "conn-1");
    expect(r2.ok && r2.conexao.chaveDoCliente).toBeNull();
  });

  it("nonexistent connection", async () => {
    const { admin } = adminFake({ data: null, error: null });
    await expect(carregarConexao(admin, "org-1", "x")).resolves.toEqual({
      ok: false,
      motivo: "nao_encontrada",
    });
  });

  it("disabled connections never open pools", async () => {
    const { admin } = adminFake({ data: { ...ROW, enabled: false }, error: null });
    await expect(carregarConexao(admin, "org-1", "x")).resolves.toEqual({
      ok: false,
      motivo: "desativada",
    });
  });

  it("read errors become banco without leaking driver details", async () => {
    const { admin } = adminFake({ data: null, error: { message: "detalhe interno" } });
    await expect(carregarConexao(admin, "org-1", "x")).resolves.toEqual({
      ok: false,
      motivo: "banco",
    });
  });

  it("decrypt failures without AI_CRED_AES_KEY become cifra_indisponivel", async () => {
    vi.mocked(decryptKey).mockImplementationOnce(() => {
      throw new Error("sem chave");
    });
    const { admin } = adminFake({ data: ROW, error: null });
    await expect(carregarConexao(admin, "org-1", "x")).resolves.toEqual({
      ok: false,
      motivo: "cifra_indisponivel",
    });
  });

  describe("allowed sources", () => {
    const SOURCE = { schema: "public", tabela: "clientes", colunas: ["id", "nome"], descricao: "Quem compra" };

    it("list mode with a valid list returns it", async () => {
      const { admin } = adminFake({ data: { ...ROW, source_mode: "list", sources: [SOURCE] }, error: null });
      const r = await carregarConexao(admin, "org-1", "conn-1");
      expect(r.ok && r.conexao.sourceMode).toBe("list");
      expect(r.ok && r.conexao.fontes).toEqual([SOURCE]);
    });

    it("all mode ignores stored list; lists apply only in list mode", async () => {
      const { admin } = adminFake({ data: { ...ROW, source_mode: "all", sources: [SOURCE] }, error: null });
      const r = await carregarConexao(admin, "org-1", "conn-1");
      expect(r.ok && r.conexao.fontes).toEqual([]);
    });

    it("corrupted database lists fail CLOSED with no visible sources, never open everything", async () => {
      const { admin } = adminFake({ data: { ...ROW, source_mode: "list", sources: "lixo" }, error: null });
      const r = await carregarConexao(admin, "org-1", "conn-1");
      expect(r.ok && r.conexao.sourceMode).toBe("list");
      expect(r.ok && r.conexao.fontes).toEqual([]);
    });

    it("unknown source_mode safely defaults to list", async () => {
      const { admin } = adminFake({ data: { ...ROW, source_mode: "talvez", sources: [] }, error: null });
      const r = await carregarConexao(admin, "org-1", "conn-1");
      expect(r.ok && r.conexao.sourceMode).toBe("list");
    });
  });
});
