// @vitest-environment node
import { describe, expect, it, vi } from "vitest";


vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { RemoteTool } from "@/lib/mcp/servidor-externo/chamada";
import {
  deselectRemoteTool,
  remoteToolMark,
  selectRemoteTool,
  removeOrphanedRemoteTools,
  orphanedRemoteTools,
} from "@/lib/mcp/servidor-externo/escolha-do-editor";
import { remoteChoices, remoteToolId } from "@/lib/mcp/servidor-externo/ids";
import type { ExternalMcpServer } from "@/lib/mcp/servidor-externo/registro";
import { defineRemoteTools } from "@/lib/mcp/tools/externo";
import {
  enablePackage,
  TOOLS_PER_AGENT_CAP,
  requiredPackageSlots,
  remainingSlots,
  type SelectableCapability,
} from "@/lib/mcp/tools/selecao-por-pacote";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const SERVER: ExternalMcpServer = { endpoint: "https://erp.loja/mcp", chave: "segredo" };


const TOOLS: RemoteTool[] = [
  { name: "buscar_carros", description: "Consulta o estoque ao vivo.", somenteLeitura: true },
  { name: "detalhes_carro", description: "Ficha de um carro.", somenteLeitura: true },
  { name: "resumo_estoque", somenteLeitura: true },
];


const CATALOG = ["crm_search_products", "crm_list_followups"];
const THREE_MARKED = TOOLS.map((f) => remoteToolId(f.name, "escrita"));

const auth = {
  organizationId: ORG,
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function supabaseOfLie() {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
  };
  return { from: () => chain } as never;
}

function context(supabase: unknown): McpContext {
  return {
    organizationId: ORG,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId: "3f7c1e50-0000-4000-8800-000000000358",
    supabase,
  } as unknown as McpContext;
}

function build(opts: { toolIds: string[]; comServidor: boolean }) {
  const supabase = supabaseOfLie();
  return pickToolsFromMcp({
    supabase: supabase,
    ctx: context(supabase),
    auth,
    toolIds: opts.toolIds,
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(opts.comServidor
      ? { servidorMcpExterno: { servidor: SERVER, ferramentas: TOOLS } }
      : {}),
  });
}

const names = (tools: Record<string, unknown>) => Object.keys(tools).sort();

describe("shift assembles the tools that the editor marked (#3586)", () => {
  it("three checked = exactly THREE more tools than the catalog", () => {
    const withoutRemotas = build({ toolIds: CATALOG, comServidor: true });
    const withRemotas = build({ toolIds: [...CATALOG, ...THREE_MARKED], comServidor: true });

    expect(Object.keys(withRemotas).length).toBe(Object.keys(withoutRemotas).length + 3);
    for (const tool of TOOLS) {
      expect(Object.keys(withRemotas)).toContain(tool.name);
    }

    for (const id of CATALOG) expect(Object.keys(withRemotas)).toContain(id);
  });

  it("unchecking ONE drops only one: two choices = two more tools", () => {
    const withoutRemotas = build({ toolIds: CATALOG, comServidor: true });
    const two = deselectRemoteTool([...CATALOG, ...THREE_MARKED], "detalhes_carro");
    const withTwo = build({ toolIds: two, comServidor: true });

    expect(Object.keys(withTwo).length).toBe(Object.keys(withoutRemotas).length + 2);
    expect(Object.keys(withTwo)).toContain("buscar_carros");
    expect(Object.keys(withTwo)).toContain("resumo_estoque");
    expect(Object.keys(withTwo)).not.toContain("detalhes_carro");
  });

  it("without a registered server, the same tool_ids does not mount any remote", () => {

    const withoutServer = build({ toolIds: [...CATALOG, ...THREE_MARKED], comServidor: false });
    const catalogOnly = build({ toolIds: CATALOG, comServidor: false });

    expect(names(withoutServer)).toEqual(names(catalogOnly));
  });

  it("ADMINISTRATOR's mark decides the category; the server only allows reading", () => {
    const choices = remoteChoices([remoteToolId("buscar_carros", "leitura")]);
    const [reading] = defineRemoteTools(SERVER, TOOLS, new Set(), choices);
    expect(reading?.category).toBe("read");


    const mentirosas: RemoteTool[] = [{ name: "buscar_carros" }];
    const [withoutDeclaration] = defineRemoteTools(
      SERVER,
      mentirosas,
      new Set(),
      choices,
    );
    expect(withoutDeclaration?.category).toBe("write");


    const [write] = defineRemoteTools(
      SERVER,
      TOOLS,
      new Set(),
      remoteChoices([remoteToolId("buscar_carros", "escrita")]),
    );
    expect(write?.category).toBe("write");
  });
});

describe("the editor's check/uncheck rule (pure function)", () => {
  const base = ["crm_search_products", remoteToolId("buscar_carros", "leitura")];

  it("marking preserves the catalog and what was already marked", () => {
    expect(selectRemoteTool(base, "detalhes_carro", "escrita")).toEqual([
      ...base,
      "mcp_externo:escrita:detalhes_carro",
    ]);
  });

  it("rebrand in the same name CHANGE the brand, without duplicating", () => {
    const after = selectRemoteTool(base, "buscar_carros", "escrita");
    expect(after).toEqual(["crm_search_products", "mcp_externo:escrita:buscar_carros"]);
    expect(remoteChoices(after)).toHaveLength(1);
  });

  it("unmarking only removes that name", () => {
    const withThree = selectRemoteTool(selectRemoteTool(base, "detalhes_carro", "escrita"), "resumo_estoque", "escrita");
    const after = deselectRemoteTool(withThree, "detalhes_carro");
    expect(remoteChoices(after).map((e) => e.nome)).toEqual(["buscar_carros", "resumo_estoque"]);
  });

  it("the tag read from tool_ids is what the box shows", () => {
    expect(remoteToolMark(base, "buscar_carros")).toBe("leitura");
    expect(remoteToolMark(base, "detalhes_carro")).toBeNull();
    expect(remoteToolMark(base, "crm_search_products")).toBeNull();
  });

  it("orphan is just what the server does NOT announce; remove leaves the rest intact", () => {
    const anunciadas = TOOLS.map((f) => f.name);
    const ids = [
      "crm_search_products",
      remoteToolId("buscar_carros", "leitura"),
      remoteToolId("carro_que_saiu_do_estoque", "leitura"),
    ];

    expect(orphanedRemoteTools(ids, anunciadas).map((o) => o.nome)).toEqual([
      "carro_que_saiu_do_estoque",
    ]);
    expect(removeOrphanedRemoteTools(ids, anunciadas)).toEqual([
      "crm_search_products",
      "mcp_externo:leitura:buscar_carros",
    ]);
  });

  it("malformed id is no choice and is not touched by uncheck", () => {
    const ids = ["mcp_externo:admin:estranho", "crm_search_products"];
    expect(deselectRemoteTool(ids, "estranho")).toEqual(ids);
    expect(orphanedRemoteTools(ids, [])).toEqual([]);
  });
});

describe("ability selector does not clear remote choice (#3586)", () => {
  const catalog: SelectableCapability[] = [
    { name: "crm_search_products", risco: "seguro", pacotes: ["atender"] },
    { name: "crm_send_whatsapp_message", risco: "critico", pacotes: ["atender"] },
  ];

  it("linking a package preserves the external server id", () => {
    const remote = remoteToolId("buscar_carros", "leitura");
    const after = enablePackage(["crm_search_products", remote], catalog, "atender");
    expect(after).toContain(remote);
    expect(after).toContain("crm_search_products");
  });

  it("the remote counts towards the ceiling in both directions: remaining spaces and space required by the package", () => {
    const nativas: SelectableCapability[] = Array.from({ length: 26 }, (_, i) => ({
      name: `nativa_${i}`,
      risco: "seguro",
      pacotes: ["organizar"],
    }));
    const cat = [...nativas, ...catalog];
    const sel = [...nativas.map((c) => c.name), remoteToolId("buscar_carros", "leitura")];

    expect(sel).toHaveLength(TOOLS_PER_AGENT_CAP);
    expect(remainingSlots(sel)).toBe(0);
    expect(requiredPackageSlots(sel, cat, "atender")).toBe(TOOLS_PER_AGENT_CAP + 2);
  });
});
