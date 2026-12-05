import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoEmMemoria, type BancoEmMemoria } from "@/lib/mcp/servidor-externo/do-agente/banco-em-memoria.test-helper";
import type { Tables } from "@/lib/database.types";
import type * as Oauth from "@/lib/mcp/servidor-externo/do-agente/oauth";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const AGENT = "a9e1c111-0000-4000-8000-000000000001";
const SERVER = "5e5e5e5e-0000-4000-8000-000000000001";
const ID_NEW = "5e5e5e5e-0000-4000-8000-0000000000aa";
const OLD = "https://mcp-antigo.example.com/mcp";

let database: BancoEmMemoria;

const revocations: Array<{ servidorEndpoint: string; noBanco: unknown }> = [];
const records: Array<{ redirectUri: string; nomeDoCliente: string }> = [];

const ORGANIZATION: Pick<Tables<"organizations">, "id" | "display_name" | "legal_name"> = {
  id: ORG,
  display_name: "Clínica Sorriso",
  legal_name: "Sorriso Odontologia Ltda",
};

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "u1", support: null }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: "admin" }),
}));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: async () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => database.cliente }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: async () => ({ nome: "Branding" }) }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/mcp/servidor-externo/do-agente/revogacao", () => ({
  revogarAcessosDoServidor: async (db: unknown, server: { endpoint: string }) => {
    revocations.push({ servidorEndpoint: server.endpoint, noBanco: database.tabelas.ai_agent_mcp_servers![0]!.endpoint });
    return 1;
  },
}));
vi.mock("@/lib/mcp/servidor-externo/do-agente/oauth", async (original) => ({
  ...(await original<typeof Oauth>()),
  descobrir: async (endpoint: string) => {
    const o = new URL(endpoint).origin;
    return {
      recurso: endpoint,
      emissor: o,
      authorization_endpoint: `${o}/authorize`,
      token_endpoint: `${o}/token`,
      registration_endpoint: `${o}/register`,
      revocation_endpoint: `${o}/revoke`,
      escopos_suportados: [],
      metodosDeAutenticacaoNoToken: ["none"],
    };
  },
  registrarCliente: async (url: string, entry: { redirectUri: string; nomeDoCliente: string }) => {
    records.push({ redirectUri: entry.redirectUri, nomeDoCliente: entry.nomeDoCliente });
    return "cliente-novo";
  },
}));

import { salvarServidorMcpDoAgente } from "@/app/actions/agents/servidoresMcpDoAgente";

function entry(p: Partial<{ nome: string; endpoint: string; modo: string; oauthClientId: string }> = {}) {
  return { nome: "Casa", endpoint: OLD, modo: "oauth_por_contato", ...p };
}

beforeEach(() => {
  revocations.length = 0;
  records.length = 0;
  const o = new URL(OLD).origin;
  database = bancoEmMemoria({
    ai_agents: [{ id: AGENT, organization_id: ORG }],
    organizations: [{ ...ORGANIZATION }],
    ai_agent_mcp_servers: [
      {
        id: SERVER,
        organization_id: ORG,
        agent_id: AGENT,
        nome: "Casa",
        slug: "casa",
        endpoint: OLD,
        modo_autenticacao: "oauth_por_contato",
        oauth_client_id: "cliente-antigo",
        oauth_metadados: {
          recurso: OLD,
          emissor: o,
          authorization_endpoint: `${o}/authorize`,
          token_endpoint: `${o}/token`,
          revocation_endpoint: `${o}/revoke`,
          cliente_dinamico: false,
          descoberto_em: new Date().toISOString(),
        },
        escopos_pedidos: [],
        escrita_delegada: false,
        retencao_apos_encerramento_horas: 0,
        ativo: true,
      },
    ],
  });
});

describe("editing the origin of the tokens revokes access with the old configuration, before recording", () => {
  it("new address: revokes with the OLD address, still registered in the bank", async () => {
    const r = await salvarServidorMcpDoAgente(AGENT, SERVER, entry({ endpoint: "https://mcp-novo.example.com/mcp" }));
    expect(r.ok).toBe(true);
    expect(revocations).toEqual([{ servidorEndpoint: OLD, noBanco: OLD }]);
    expect(database.tabelas.ai_agent_mcp_servers![0]!.endpoint).toBe("https://mcp-novo.example.com/mcp");
  });

  it("new client_id or exiting OAuth mode also revokes", async () => {
    await salvarServidorMcpDoAgente(AGENT, SERVER, entry({ oauthClientId: "outro-cliente" }));
    expect(revocations).toHaveLength(1);
    database.tabelas.ai_agent_mcp_servers![0]!.oauth_client_id = "cliente-antigo";
    await salvarServidorMcpDoAgente(AGENT, SERVER, entry({ modo: "nenhuma" }));
    expect(revocations).toHaveLength(2);
  });

  it("control: changing just the name does not revoke anything", async () => {
    const r = await salvarServidorMcpDoAgente(AGENT, SERVER, entry({ nome: "Casa Nova", oauthClientId: "cliente-antigo" }));
    expect(r.ok).toBe(true);
    expect(revocations).toEqual([]);
  });
});

describe("new server: DCR records the return address of THIS server", () => {
  it("with the id reserved by the screen, which becomes the server id", async () => {
    const r = await salvarServidorMcpDoAgente(AGENT, null, entry({ nome: "Other", endpoint: "https://mcp-novo.example.com/mcp" }), ID_NEW);
    expect(r.ok && r.data.id).toBe(ID_NEW);
    expect(records).toEqual([
      {
        redirectUri: expect.stringMatching(new RegExp(`/api/v1/mcp-oauth/callback/${ID_NEW}$`)),
      nomeDoCliente: "Branding — Clínica Sorriso",
      },
    ]);
    expect(r.ok && r.data.redirectUri).toBe(records[0]!.redirectUri);
  });
});
