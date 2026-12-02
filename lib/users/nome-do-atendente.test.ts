import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  servico: true,
  vinculos: [] as Array<{ organization_id: string; user_id: string; revoked_at: string | null }>,
  erroVinculos: null as { message: string } | null,
  nomes: {} as Record<string, string | null | undefined>,
  emails: {} as Record<string, string>,
  consultas: [] as Array<{ tabela: string; eq: Record<string, unknown>; in: unknown[] }>,
  chamadasRpc: [] as Array<{ funcao: string; org: string; ids: string[] }>,
  erroRpc: null as { message: string } | null,
  getUserById: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => m.servico }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.createAdminClient }));

import { comNomeDoAtendente } from "./com-nome-do-atendente";
import { nomesDosAtendentes } from "./nome-do-atendente";

const ORG = "org-a";
const OTHER_ORG = "org-b";

type Link = { organization_id: string; user_id: string; revoked_at: string | null };

function customerOfService() {
  return {
    from(table: string) {
      const query = { tabela: table, eq: {} as Record<string, unknown>, in: [] as unknown[] };
      m.consultas.push(query);
      let columns: Array<keyof Link> = ["organization_id", "user_id", "revoked_at"];
      const filters: Array<(v: Link) => boolean> = [];
      const q = {
        select: (cols: string) => {
          columns = cols.split(",").map((c) => c.trim() as keyof Link);
          return q;
        },
        eq: (col: keyof Link, val: unknown) => {
          query.eq[col] = val;
          filters.push((v) => v[col] === val);
          return q;
        },
        in: (col: keyof Link, vs: unknown[]) => {
          query.in = vs;
          filters.push((v) => vs.includes(v[col]));
          return q;
        },
        is: (col: keyof Link, val: null) => {
          filters.push((v) => v[col] === val);
          return q;
        },
        then<R>(resolve: (r: { data: unknown; error: unknown }) => R) {
          if (m.erroVinculos) return Promise.resolve({ data: null, error: m.erroVinculos }).then(resolve);
          const data = m.vinculos
            .filter((v) => filters.every((f) => f(v)))
            .map((v) => Object.fromEntries(columns.map((c) => [c, v[c]])));
          return Promise.resolve({ data, error: null }).then(resolve);
        },
      };
      return q;
    },
    rpc(functionName: string, args: { p_org: string; p_ids: string[] }) {
  m.chamadasRpc.push({ funcao: functionName, org: args.p_org, ids: args.p_ids });
      if (m.erroRpc) return Promise.resolve({ data: null, error: m.erroRpc });
      const ids = [...new Set(args.p_ids)];
      const data = ids
        .filter((id) => m.vinculos.some((v) => v.organization_id === args.p_org && v.user_id === id))
        .map((id) => ({ user_id: id, full_name: m.nomes[id] ?? null, email: m.emails[id] ?? null }));
      return Promise.resolve({ data, error: null });
    },
    auth: {
      admin: {
        getUserById: m.getUserById,
      },
    },
  };
}

beforeEach(() => {
  m.servico = true;
  m.erroVinculos = null;
  m.erroRpc = null;
  m.consultas = [];
  m.chamadasRpc = [];
  m.nomes = { "u-ana": "Ana", "u-bia": "Bia", "u-caio": "Caio" };
  m.emails = { "u-ana": "ana@acme.test", "u-bia": "bia@acme.test", "u-caio": "caio@outra.test" };
  m.vinculos = [
    { organization_id: ORG, user_id: "u-ana", revoked_at: null },
    { organization_id: ORG, user_id: "u-bia", revoked_at: "2026-10-01T00:00:00Z" },
    { organization_id: OTHER_ORG, user_id: "u-caio", revoked_at: null },
  ];
  m.getUserById.mockReset();
  m.getUserById.mockImplementation(async (id: string) => ({
    data: { user: { user_metadata: { full_name: m.nomes[id] } } },
    error: null,
  }));
  m.createAdminClient.mockReset();
  m.createAdminClient.mockImplementation(customerOfService);
});

describe("Attendant names — only organization members gain names", () => {
  it("Members and former members gain names; other-organization IDs do not", async () => {
    const names = await nomesDosAtendentes(ORG, ["u-ana", "u-bia", "u-caio"]);
    expect(names.get("u-ana")).toBe("Ana");
    expect(names.get("u-bia")).toBe("Bia");
    expect(names.get("u-caio") ?? null).toBeNull();
  });

  it("⭐ ZERO GoTrue HTTP calls: ONE database query supplies names", async () => {
    await nomesDosAtendentes(ORG, ["u-ana", "u-bia", "u-caio"]);

    expect(m.getUserById).not.toHaveBeenCalled();
    expect(m.chamadasRpc).toEqual([
    { funcao: "fn_nomes_dos_membros", org: ORG, ids: ["u-ana", "u-bia", "u-caio"] },
    ]);
    expect(m.consultas).toEqual([]);
  });

  it("Preserves the old map: missing full_name and external IDs remain nameless", async () => {
    const namesLocal = await nomesDosAtendentes(ORG, ["u-ana", "u-bia", "u-caio", "u-sem-nome"]);
    expect([...namesLocal]).toEqual([
      ["u-ana", "Ana"],
      ["u-bia", "Bia"],
      ["u-caio", null],
      ["u-sem-nome", null],
    ]);
    expect(m.getUserById).not.toHaveBeenCalled();
  });

  it("Repeated IDs do not duplicate rows or calls", async () => {
    const namesLocal2 = await nomesDosAtendentes(ORG, ["u-ana", "u-ana", null, "u-caio", undefined]);
    expect(namesLocal2.size).toBe(2);
    expect(m.chamadasRpc).toEqual([{ funcao: "fn_nomes_dos_membros", org: ORG, ids: ["u-ana", "u-caio"] }]);
    expect(m.getUserById).not.toHaveBeenCalled();
  });

  it("Failed reads name nobody, preserve map keys and never throw", async () => {
    m.erroRpc = { message: "fora do ar" };
    const namesLocal3 = await nomesDosAtendentes(ORG, ["u-ana"]);
    expect(namesLocal3.size).toBe(1);
    expect(namesLocal3.get("u-ana") ?? null).toBeNull();
    expect(m.getUserById).not.toHaveBeenCalled();
  });

  it("Without service role, never opens a service client", async () => {
    m.servico = false;
    const namesLocal4 = await nomesDosAtendentes(ORG, ["u-ana"]);
    expect(namesLocal4.size).toBe(0);
    expect(m.createAdminClient).not.toHaveBeenCalled();
    expect(m.getUserById).not.toHaveBeenCalled();
  });
});

describe("Attendant name on conversation follows the same rules", () => {
  it("Stored conversation names appear only for organization members and former members", async () => {
    const conversations = await comNomeDoAtendente(ORG, [
      { assigned_to_user_id: "u-ana", assigned_to_user_name: "Ana" },
      { assigned_to_user_id: "u-bia", assigned_to_user_name: "Bia" },
      { assigned_to_user_id: "u-caio", assigned_to_user_name: "Caio" },
      { assigned_to_user_id: null, assigned_to_user_name: "Caio" },
    ]);
    expect(conversations.map((c) => c.assigned_to_user_name)).toEqual(["Ana", "Bia", null, null]);
    expect(m.getUserById).not.toHaveBeenCalled();
  });

  it("Unreadable membership leaves every row nameless", async () => {
    m.erroVinculos = { message: "fora do ar" };
    const conversationsLocal = await comNomeDoAtendente(ORG, [{ assigned_to_user_id: "u-ana", assigned_to_user_name: "Ana" }]);
    expect(conversationsLocal.map((c) => c.assigned_to_user_name)).toEqual([null]);
    expect(m.getUserById).not.toHaveBeenCalled();
  });
});
