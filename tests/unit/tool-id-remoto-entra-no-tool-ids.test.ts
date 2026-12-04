// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  usuario: null as Record<string, unknown> | null,
  org: { orgId: "0be7a70c-0000-4000-8000-000000000001", name: "Org Ativa" } as {
    orgId: string;
    name: string;
  } | null,
  montado: null as unknown,
}));



vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => state.usuario),
  resolveActiveOrg: vi.fn(async () => state.org),
  isMfaOutstanding: vi.fn(async () => false),
  isMfaOutstandingStrict: vi.fn(async () => false),
  sessionAal: vi.fn(async () => "aal2"),
}));
vi.mock("@/lib/mcp/servidor-externo/carregar", () => ({
  carregarServidorMcpExterno: vi.fn(async () => state.montado),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));


vi.mock("@/lib/supabase/server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClient: vi.fn(async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            maybeSingle: async () => ({
              data: { scope: "full", mfa_required: false },
              error: null,
            }),
          }),
        }),
      }),
    }),
  })),
}));

import { listarFerramentasMcpExternas } from "@/app/actions/settings/listarFerramentasMcpExternas";
import { versionCreateSchema } from "@/lib/ai/agents/validation";
import {
  PREFIXO_TOOL_ID_MCP_EXTERNO,
  ehToolIdRemoto,
  escolhasRemotas,
  lerToolIdRemoto,
  toolIdAceito,
  toolIdRemoto,
} from "@/lib/mcp/servidor-externo/ids";

const CATALOG = new Set(["crm_search_products", "crm_list_followups"]);

describe("the remote tool id (item 6)", () => {
  it("the prefix is stable — it is through it that the editor lists what the agent can mark", () => {
    expect(PREFIXO_TOOL_ID_MCP_EXTERNO).toBe("mcp_externo:");
    expect(toolIdRemoto("erp_achar", "leitura")).toBe("mcp_externo:leitura:erp_achar");
    expect(toolIdRemoto("erp_achar", "escrita")).toBe("mcp_externo:escrita:erp_achar");
  });

  it("the id assembles and the id disassembles, in both directions", () => {
    expect(lerToolIdRemoto("mcp_externo:leitura:erp_achar")).toEqual({
      nome: "erp_achar",
      leitura: true,
    });
    expect(lerToolIdRemoto("mcp_externo:escrita:erp_achar")).toEqual({
      nome: "erp_achar",
      leitura: false,
    });
  });

  it("compiled id is NOT read as remote (missing prefix `null`)", () => {
    expect(lerToolIdRemoto("crm_search_products")).toBeNull();
    expect(ehToolIdRemoto("crm_search_products")).toBe(false);
  });

  it("invalid form is not valid as a choice: unknown brand, name outside the protocol, surplus", () => {
    expect(lerToolIdRemoto("mcp_externo:admin:erp_achar")).toBeNull();
    expect(lerToolIdRemoto("mcp_externo:leitura:")).toBeNull();
    expect(lerToolIdRemoto("mcp_externo:leitura:tem espaço")).toBeNull();
    expect(lerToolIdRemoto("mcp_externo:leitura:erp:achar")).toBeNull();
  });

  it("the choice is deduplicated by name — two brands do not become two tools", () => {
    const choices = escolhasRemotas([
      "crm_search_products",
      "mcp_externo:leitura:erp_achar",
      "mcp_externo:escrita:erp_achar",
    ]);
    expect(choices).toEqual([{ nome: "erp_achar", leitura: true }]);
  });

  it("no choice remotes there is no choice at all — the default is EMPTY (item 7)", () => {
    expect(escolhasRemotas([])).toEqual([]);
    expect(escolhasRemotas(["crm_search_products"])).toEqual([]);
  });
});


const BASE = {
  system_prompt: "prompt de teste suficientemente longo",
  provider: "anthropic",
  model: "claude",
  credential_id: null,
  channel_session_id: null,
};

describe("the four points that validate `tool_ids` accept the remote", () => {
  it("the single predicate accepts well-formed remote E catalog, and rejects the rest", () => {
    expect(toolIdAceito("crm_search_products", CATALOG)).toBe(true);
    expect(toolIdAceito("mcp_externo:leitura:erp_achar", CATALOG)).toBe(true);
    expect(toolIdAceito("mcp_externo:leitura:tem espaço", CATALOG)).toBe(false);
    expect(toolIdAceito("id_que_nao_existe", CATALOG)).toBe(false);
  });

  it("VERSION zod does not refuse remote choice", () => {
    const version = versionCreateSchema.safeParse({
      ...BASE,
      tool_ids: ["crm_search_products", "mcp_externo:leitura:erp_achar"],
    });
    expect(version.success, JSON.stringify(version.success ? [] : version.error.issues)).toBe(true);
  });

  it("VERSION zod keeps refusing id that doesn't exist", () => {
    const version = versionCreateSchema.safeParse({
      ...BASE,
      tool_ids: ["id_que_nao_existe"],
    });
    expect(version.success).toBe(false);
    expect(version.success ? [] : version.error.issues.map((i) => i.message)).toContain(
      "tool_id_invalid",
    );
  });
});



describe("the agent editor lists what the remote server offers", () => {
  beforeEach(() => {
    state.usuario = {
      id: "11111111-1111-4111-8111-111111111111",
      is_platform_admin: true,
      support: null,
      idioma: "pt",
    };
    state.org = { orgId: "0be7a70c-0000-4000-8000-000000000001", name: "Org Ativa" };
    state.montado = {
      servidor: { endpoint: "https://erp.loja:8443/mcp/v1/pedidos", chave: "segredo" },
      ferramentas: [
        { name: "erp_consultar", description: "Consulta pedidos", somenteLeitura: true },
        { name: "erp_cancelar" },
      ],
    };
  });

  it("no session: nothing to list", async () => {
    state.usuario = null;
    expect(await listarFerramentasMcpExternas()).toEqual({ ok: false, error: "unauthenticated" });
  });

  it("Those who do not own the installation do not even receive the names of the tools", async () => {
    state.usuario = { id: "u", is_platform_admin: false, support: null, idioma: "pt" };
    expect(await listarFerramentasMcpExternas()).toEqual({ ok: false, error: "forbidden_role" });
  });

  it("no record: `sem_servidor` — empty list is not a full list", async () => {
    state.montado = null;
    expect(await listarFerramentasMcpExternas()).toEqual({ ok: false, error: "sem_servidor" });
  });

  it("returns the two ids of the DECLARED one and only the one written to the undeclared one", async () => {
    const result = await listarFerramentasMcpExternas();
    expect(result.ok).toBe(true);
    if (!result.ok) return;


    expect(result.host).toBe("erp.loja:8443");

    const [query, cancel] = result.ferramentas;
    expect(query!.ids).toEqual([
      "mcp_externo:leitura:erp_consultar",
      "mcp_externo:escrita:erp_consultar",
    ]);
    expect(query!.declaradaLeitura).toBe(true);
    expect(cancel!.ids).toEqual(["mcp_externo:escrita:erp_cancelar"]);
    expect(cancel!.declaradaLeitura).toBe(false);


    for (const option of result.ferramentas) {
      for (const id of option.ids) {
        expect(ehToolIdRemoto(id)).toBe(true);
        expect(toolIdAceito(id, CATALOG)).toBe(true);
        expect(versionCreateSchema.safeParse({ ...BASE, tool_ids: [id] }).success).toBe(true);
      }
    }
  });

  it("only the tool that the server DECLAROU offers the brand `leitura`", async () => {
    const result = await listarFerramentasMcpExternas();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.ferramentas.flatMap((f) => f.ids);


    expect(ids.filter((id) => lerToolIdRemoto(id)?.leitura)).toEqual([
      "mcp_externo:leitura:erp_consultar",
    ]);
  });
});
