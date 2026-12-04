// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {


  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
  return {
    usuario: null as Record<string, unknown> | null,
    org: { orgId: "0be7a70c-0000-4000-8000-000000000001", name: "Org Ativa" } as {
      orgId: string;
      name: string;
    } | null,
    aal: "aal2" as string,
    plataforma: { scope: "full", mfa_required: false } as {
      scope: string;
      mfa_required: boolean;
    } | null,
    plataformaErro: null as { message: string } | null,
    linha: null as Record<string, unknown> | null,
    updates: [] as Array<Record<string, unknown>>,
    eqs: [] as Array<[string, unknown]>,
    selects: [] as string[],
    audits: [] as Array<Record<string, unknown>>,
  };
});

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => state.usuario),
  resolveActiveOrg: vi.fn(async () => state.org),
  isMfaOutstanding: vi.fn(async () => false),
  isMfaOutstandingStrict: vi.fn(async () => false),
  sessionAal: vi.fn(async () => state.aal),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (event: Record<string, unknown>) => {
    state.audits.push(event);
  }),
}));


function chain() {
  const c = {
    select: (columns?: string) => {
      if (columns) state.selects.push(columns);
      return c;
    },
    update: (payload: Record<string, unknown>) => {
      state.updates.push(payload);
      return c;
    },
    eq: (column: string, value: unknown) => {
      state.eqs.push([column, value]);
      return c;
    },
    maybeSingle: async () => ({ data: state.linha, error: null }),
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve({ error: null }).then(ok, ko),
  };
  return c;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => chain() }) }));
vi.mock("@/lib/supabase/server", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    createClient: vi.fn(async () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: async () => ({
                data: state.plataforma,
                error: state.plataformaErro,
              }),
            }),
          }),
        }),
      }),
    })),
  };
});

import { definirServidorMcpExterno } from "@/app/actions/settings/definirServidorMcpExterno";
import { decryptKey, byteaToBuffer } from "@/lib/crypto/aes_gcm";

const ORG = "0be7a70c-0000-4000-8000-000000000001";
const KEY = "segredo-do-erp-abcd";

function adminOfInstallation() {
  state.usuario = {
    id: "11111111-1111-4111-8111-111111111111",
    is_platform_admin: true,
    support: null,
    idioma: "pt",
  };
}

beforeEach(() => {
  state.usuario = { id: "11111111-1111-4111-8111-111111111111", is_platform_admin: true, support: null, idioma: "pt" };
  state.org = { orgId: ORG, name: "Org Ativa" };
  state.aal = "aal2";
  state.plataforma = { scope: "full", mfa_required: false };
  state.plataformaErro = null;
  state.linha = { settings: { conversions: { meta_page_id: "111" } } };
  state.updates = [];
  state.eqs = [];
  state.selects = [];
  state.audits = [];
});



describe("The person who registers is the owner of the installation, and the gate comes before the form (item 1)", () => {
  it("no session: unauthenticated", async () => {
    state.usuario = null;
    expect(await definirServidorMcpExterno({ endpoint: "https://erp.loja/mcp", chave: KEY })).toEqual({
      ok: false,
      error: "unauthenticated",
    });
  });

  it("anyone who is not a platform admin receives REFUSE OF PERMISSION even with the invalid form", async () => {
    state.usuario = { id: "u", is_platform_admin: false, support: null, idioma: "pt" };


    const result = await definirServidorMcpExterno({ endpoint: 123 } as never);
    expect(result).toEqual({ ok: false, error: "forbidden_role" });
    expect(state.updates).toEqual([]);
  });

  it("support session is refused by the SAME rule as extensions", async () => {
    state.usuario = { id: "u", is_platform_admin: true, support: { ativo: true }, idioma: "pt" };
    expect(await definirServidorMcpExterno({ endpoint: "https://erp.loja/mcp", chave: KEY })).toEqual({
      ok: false,
      error: "forbidden_role",
    });
  });

  it("scope that is not `full` is refused", async () => {
    state.plataforma = { scope: "leitura", mfa_required: false };
    expect(await definirServidorMcpExterno({ endpoint: "https://erp.loja/mcp", chave: KEY })).toEqual({
      ok: false,
      error: "forbidden_role",
    });
  });

  it("the platform charges `aal2` when its policy requires it", async () => {
    state.plataforma = { scope: "full", mfa_required: true };
    state.aal = "aal1";
    expect(await definirServidorMcpExterno({ endpoint: "https://erp.loja/mcp", chave: KEY })).toEqual({
      ok: false,
      error: "mfa_required",
    });
  });

  it("permission denial comes BEFORE active organization", async () => {
    state.usuario = { id: "u", is_platform_admin: false, support: null, idioma: "pt" };
    state.org = null;
    expect(await definirServidorMcpExterno({ endpoint: "https://erp.loja/mcp", chave: KEY })).toEqual({
      ok: false,
      error: "forbidden_role",
    });
  });

  it("the owner of the installation with the right form records", async () => {
    adminOfInstallation();
    const result = await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
    });
    expect(result).toEqual({ ok: true, chaveUltimos4: "abcd" });
    expect(state.updates).toHaveLength(1);
  });
});



describe("the record belongs to the ORGANIZATION of the session, never the body of the request (item 2)", () => {
  it("writes to the active organization line even with `organization_id` in the body", async () => {
    await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
      organization_id: "0be7a70c-0000-4000-8000-000000000099",
    } as never);



    const recordings = state.eqs.filter(([column]) => column === "id");
    expect(recordings.length).toBeGreaterThanOrEqual(2);
    expect(recordings.every(([, value]) => value === ORG)).toBe(true);
    expect(JSON.stringify(state.updates[0])).not.toContain("000000000099");

    expect(state.selects[0]).toContain("settings");
  });
});



describe("the key comes out of jsonb and is encrypted (item 3)", () => {
  it("the four columns receive the key; the `settings.mcp_externo` is left WITHOUT a key", async () => {
    await definirServidorMcpExterno({ endpoint: "https://erp.loja/mcp", chave: KEY });
    const payload = state.updates[0]!;

    const settings = payload.settings as { mcp_externo?: Record<string, unknown>; conversions?: unknown };
    expect(settings.mcp_externo).toEqual({ endpoint: "https://erp.loja/mcp" });
    expect(settings.conversions).toEqual({ meta_page_id: "111" });

    expect(payload.mcp_externo_chave_encrypted).toMatch(/^\\x[0-9a-f]+$/i);
    expect(payload.mcp_externo_chave_iv).toMatch(/^\\x[0-9a-f]+$/i);
    expect(payload.mcp_externo_chave_tag).toMatch(/^\\x[0-9a-f]+$/i);
    expect(payload.mcp_externo_chave_last4).toBe("abcd");


    expect(JSON.stringify(payload.settings)).not.toContain(KEY);



    const open = decryptKey({
      ciphertext: byteaToBuffer(payload.mcp_externo_chave_encrypted as string),
      iv: byteaToBuffer(payload.mcp_externo_chave_iv as string),
      tag: byteaToBuffer(payload.mcp_externo_chave_tag as string),
    });
    expect(open).toBe(KEY);
  });

  it("erasing resets the columns and the pocket, preserving the other pockets", async () => {
    await definirServidorMcpExterno({ endpoint: "", chave: "" });
    const payload = state.updates[0]!;
    expect((payload.settings as Record<string, unknown>).mcp_externo).toBeUndefined();
    expect((payload.settings as Record<string, unknown>).conversions).toEqual({ meta_page_id: "111" });
    expect(payload.mcp_externo_chave_encrypted).toBeNull();
    expect(payload.mcp_externo_chave_last4).toBeNull();
  });
});



describe("the address passes through the anti-SSRF guard already in the registration (item 4)", () => {
  it.each([
    ["metadados da nuvem", "http://169.254.169.254/mcp"],
    ["rede interna", "http://192.168.1.10/mcp"],
    ["localhost", "http://localhost:3000/mcp"],
    ["ipv6 literal", "http://[::1]/mcp"],
  ])("%s: refuses and nothing is recorded", async (label, endpoint) => {
    const result = await definirServidorMcpExterno({ endpoint, chave: KEY });
    expect(result).toEqual({ ok: false, error: "endpoint_inseguro" });
    expect(state.updates).toEqual([]);
    expect(state.audits).toEqual([]);
  });

  it("a public host is still accepted (the refusal is not too general)", async () => {
    const result = await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
    });
    expect(result.ok).toBe(true);
  });
});



describe("the address does not carry a secret for the trail (item 5)", () => {
  it("querystring is refused upon registration — `?token=` does not become eternal data", async () => {
    const result = await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp?token=super-secreto",
      chave: KEY,
    });
    expect(result).toEqual({ ok: false, error: "endpoint_inseguro" });
    expect(state.updates).toEqual([]);
  });

  it("fragment is refused in registration", async () => {
    const result = await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp#segredo",
      chave: KEY,
    });
    expect(result).toEqual({ ok: false, error: "endpoint_inseguro" });
  });

  it("built-in user:password keeps being refused", async () => {
    const result = await definirServidorMcpExterno({
      endpoint: "https://***@erp.loja/mcp",
      chave: KEY,
    });
    expect(result).toEqual({ ok: false, error: "endpoint_inseguro" });
  });

  it("audit takes ONLY the host, even with a path in the address", async () => {
    await definirServidorMcpExterno({
      endpoint: "https://erp.loja:8443/mcp/v1/pedidos",
      chave: KEY,
    });
    const trail = JSON.stringify(state.audits);
    expect(state.audits[0]!.metadata).toMatchObject({ endpoint: "erp.loja:8443", registrado: true });
    expect(trail).not.toContain("/mcp/v1/pedidos");
    expect(trail).not.toContain("https://");

    expect(trail).not.toContain(KEY);
  });
});



describe("remote writing is allowed by LISTA, and wildcards are not accepted (#4445)", () => {
  it("writes the shared connection list to jsonb, preserving the other pockets", async () => {
    const result = await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
      escritasLiberadasConexao: "criar_agendamento\nremarcar_reserva",
    });
    expect(result).toEqual({ ok: true, chaveUltimos4: "abcd" });

    const settings = state.updates[0]!.settings as Record<string, unknown>;
    expect(settings.conversions).toEqual({ meta_page_id: "111" });
    expect(settings.mcp_externo_escrita).toEqual({
      conexoes: { compartilhado: ["criar_agendamento", "remarcar_reserva"] },
    });
  });

  it("CURINGA is rejected with its own code and NOTHING is recorded", async () => {


    for (const wildcard of ["*", "all", "todos", "erp_*"]) {
      state.updates = [];
      const result = await definirServidorMcpExterno({
        endpoint: "https://erp.loja/mcp",
        chave: KEY,
        escritasLiberadasConexao: wildcard,
      });
      expect(result, `"${wildcard}" foi aceito`).toEqual({ ok: false, error: "curinga_nao_aceito" });
      expect(state.updates, `"${wildcard}" gravou alguma coisa`).toEqual([]);
    }
  });

  it("revoke is to delete the list: blank field removes the jsonb pocket", async () => {
    state.linha = {
      settings: {
        conversions: { meta_page_id: "111" },
        mcp_externo: { endpoint: "https://erp.loja/mcp" },
        mcp_externo_escrita: { organizacao: ["cancelar_reserva"], conexoes: { compartilhado: ["criar_agendamento"] } },
      },
    };
    await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
      escritasLiberadasConexao: "",
    });
    const settings = state.updates[0]!.settings as Record<string, unknown>;
    expect(settings.mcp_externo_escrita).toBeUndefined();
    expect(settings.mcp_externo).toEqual({ endpoint: "https://erp.loja/mcp" });
  });

  it("the track records the freed NAMES, never argument nor key", async () => {
    await definirServidorMcpExterno({
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
      escritasLiberadasConexao: "criar_agendamento",
    });
    expect(state.audits[0]!.metadata).toMatchObject({ escritas_liberadas_conexao: ["criar_agendamento"] });
    expect(JSON.stringify(state.audits)).not.toContain(KEY);
  });
});
