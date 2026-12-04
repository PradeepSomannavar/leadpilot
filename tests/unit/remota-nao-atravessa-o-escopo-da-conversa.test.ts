// @vitest-environment node
import { describe, expect, it, vi } from "vitest";



vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import { carregarServidorMcpExterno } from "@/lib/mcp/servidor-externo/carregar";
import type { FerramentaRemota } from "@/lib/mcp/servidor-externo/chamada";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import type { ServidorMcpExterno } from "@/lib/mcp/servidor-externo/registro";
import { definirFerramentasRemotas } from "@/lib/mcp/tools/externo";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";
import { ehLeituraRemota } from "@/lib/mcp/servidor-externo/leitura-remota";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const CONTACT = "11111111-1111-4111-8111-111111111111";
const SERVER: ServidorMcpExterno = { endpoint: "https://erp.loja/mcp", chave: "segredo" };

const TOOLS: FerramentaRemota[] = [

  { name: "erp_consultar_pedido", somenteLeitura: true },

  { name: "erp_cancelar_pedido", somenteLeitura: true },

  { name: "erp_faturar_pedido" },
];

const BUSY = new Set<string>(["crm_search_products"]);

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
  const calls: string[] = [];
  return { chamadas: calls, cliente: { from: (table: string) => (calls.push(table), chain) } as never };
}

function context(supabase: unknown): McpContext {
  return {
    organizationId: ORG,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId: "3f7c1e50-0000-4000-8800-000000000484",
    supabase,
  } as unknown as McpContext;
}

function build(opts: {
  escolha: string;
  contato?: string;
  ferramentas?: FerramentaRemota[];
}) {
  const supabase = supabaseOfLie();
  return pickToolsFromMcp({
    supabase: supabase.cliente,
    ctx: context(supabase.cliente),
    auth,
    toolIds: [opts.escolha],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(opts.contato ? { contatoDoTurno: opts.contato } : {}),
    servidorMcpExterno: {
      servidor: SERVER,
      ferramentas: opts.ferramentas ?? TOOLS,
    },
  });
}



describe("a remote only counts as reading with BOTH halves (item 8)", () => {
  function category(name: string, reading: boolean): string {
    const [def] = definirFerramentasRemotas(
      SERVER,
      TOOLS,
      BUSY,
      [{ nome: name, leitura: reading }],
    );
    return def!.category;
  }

  it("announced `readOnlyHint: true` And marked as read → read", () => {
    expect(category("erp_consultar_pedido", true)).toBe("read");
  });

  it("declared as read but marked as WRITTEN by administrator → write", () => {
    expect(category("erp_cancelar_pedido", false)).toBe("write");
  });

  it("marked as read but WITHOUT declaring `readOnlyHint` → write", () => {
    expect(category("erp_faturar_pedido", true)).toBe("write");
  });

  it("the scope follows the category: remote writing asks for `mcp:write`", () => {
    const [reading] = definirFerramentasRemotas(SERVER, TOOLS, BUSY, [
      { nome: "erp_consultar_pedido", leitura: true },
    ]);
    const [write] = definirFerramentasRemotas(SERVER, TOOLS, BUSY, [
      { nome: "erp_cancelar_pedido", leitura: false },
    ]);
    expect(reading!.requiresScope).toBe("mcp:read");
    expect(write!.requiresScope).toBe("mcp:write");
  });
});



describe("remote classified as written is refused on the shift with contact", () => {
  it("refuses with `escrita_nao_liberada` — goes through the bridge, not outside", async () => {
    const mounted = build({ escolha: toolIdRemoto("erp_cancelar_pedido", "escrita"), contato: CONTACT });
    const tool = mounted.erp_cancelar_pedido as unknown as {
      execute: (a: unknown) => Promise<unknown>;
    };
    expect(tool).toBeDefined();

    const answer = await tool.execute({ pedido_id: "1" });
    expect(answer).toMatchObject({
      permitido: false,
      motivo: "escrita_nao_liberada",
    });
  });

  it("the same goes for the remote marked as read but not declared", async () => {
    const mounted = build({ escolha: toolIdRemoto("erp_faturar_pedido", "leitura"), contato: CONTACT });
    const tool = mounted.erp_faturar_pedido as unknown as {
      execute: (a: unknown) => Promise<unknown>;
    };
    expect(await tool.execute({ pedido_id: "1" })).toMatchObject({
      permitido: false,
      motivo: "escrita_nao_liberada",
    });
  });

  it("actual reading is NOT rejected by the writing conference (control)", async () => {


    const mounted = build({ escolha: toolIdRemoto("erp_consultar_pedido", "leitura") });
    expect(mounted.erp_consultar_pedido).toBeDefined();
    const [def] = definirFerramentasRemotas(SERVER, TOOLS, BUSY, [
      { nome: "erp_consultar_pedido", leitura: true },
    ]);
    expect(def!.category).toBe("read");
  });

  it("remote READING does not mount in turn with contact, even when it arrives assembled", () => {
    const mounted = build({ escolha: toolIdRemoto("erp_consultar_pedido", "leitura"), contato: CONTACT });
    expect(mounted.erp_consultar_pedido).toBeUndefined();
  });

  it("without contact, the same remote reading mounts (the refusal is not too general)", () => {
    const mounted = build({ escolha: toolIdRemoto("erp_consultar_pedido", "leitura") });
    expect(mounted.erp_consultar_pedido).toBeDefined();
  });

  it("only the remote classified as read carries the mark that the preview releases", () => {


    const reading = build({ escolha: toolIdRemoto("erp_consultar_pedido", "leitura") });
    const withoutHint = build({ escolha: toolIdRemoto("erp_faturar_pedido", "leitura") });
    const write = build({ escolha: toolIdRemoto("erp_consultar_pedido", "escrita") });
    expect(ehLeituraRemota(reading.erp_consultar_pedido)).toBe(true);
    expect(ehLeituraRemota(withoutHint.erp_faturar_pedido)).toBe(false);
    expect(ehLeituraRemota(write.erp_consultar_pedido)).toBe(false);
  });
});



describe("shift with contact, without the agent's option, does not load any remote server (item 8, choice (b))", () => {
  it("returns `null` without touching a bank and without opening a network", async () => {
    const supabase = supabaseOfLie();
    const mountedLocal = await carregarServidorMcpExterno(supabase.cliente, ORG, {
      contatoDoTurno: CONTACT,
    });
    expect(mountedLocal).toBeNull();
    expect(supabase.chamadas, "consultou o registro mesmo sem poder usá-lo").toEqual([]);
  });

  it("contactless shift continues to load normally", async () => {
    const supabase = supabaseOfLie();
    const mountedLocal = await carregarServidorMcpExterno(supabase.cliente, ORG, {});


    expect(supabase.chamadas).toEqual(["organizations"]);
    expect(mountedLocal).toBeNull();
  });
});
