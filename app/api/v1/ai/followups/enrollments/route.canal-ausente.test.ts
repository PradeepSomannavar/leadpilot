const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.auth }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { flowGraphSchema } from "@/lib/followup/graph-schema";

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTATO = "c0000000-0000-4000-8000-000000000001";
const CONVERSA = "c0000000-0000-4000-8000-0000000000c1";
const FLUXO = "f0000000-0000-4000-8000-0000000000aa";
const VERSAO = "f0000000-0000-4000-8000-0000000000vv";
const ATENDENTE = "33333333-3333-4333-8333-333333333333";

const GRAFO = flowGraphSchema.parse({
  nodes: [
    { id: "t1", type: "trigger", label: "t1", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "e1", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
  ],
  edges: [{ id: "edge1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
});

type Linha = Record<string, unknown>;
type Resposta = { data: unknown; error: unknown };

function banco(erroDaRpc: { code: string; message: string } | null) {
  const tabelas: Record<string, Linha[]> = {
    contacts: [{ id: CONTATO, organization_id: ORG, carteira_user_id: null }],
    conversations: [{ id: CONVERSA, organization_id: ORG, contact_id: CONTATO, assigned_to_user_id: ATENDENTE }],
    followup_flow_pointers: [
      {
        id: FLUXO,
        organization_id: ORG,
        status: "active",
        active_version_id: VERSAO,
        surface: "relogio",
      },
    ],
    followup_flow_versions: [{ id: VERSAO, organization_id: ORG, graph: GRAFO }],
    ai_agent_versions: [],
    followup_enrollments: [],
  };

  return {
    rpc: async () =>
      erroDaRpc
        ? { data: null, error: erroDaRpc }
        : {
            data: {
              organization_id: ORG,
              contact_id: CONTATO,
              conversation_id: CONVERSA,
              service_revision: 1,
              demanda_id: null,
              demanda_revision: null,
              status: "open",
              demanda_fechada_em: null,
            },
            error: null,
          },
    from(tabela: string) {
      const filtros: Array<[string, unknown]> = [];
      let modo: "select" | "insert" = "select";
      let payload: Linha | undefined;
      const linhas = () => (tabelas[tabela] ?? []).filter((l) => filtros.every(([k, v]) => l[k] === v));

      const cadeia = {
        select: () => cadeia,
        insert: (obj: Linha) => {
          modo = "insert";
          payload = obj;
          return cadeia;
        },
        eq: (coluna: string, valor: unknown) => {
          filtros.push([coluna, valor]);
          return cadeia;
        },
        maybeSingle: async (): Promise<Resposta> => ({ data: linhas()[0] ?? null, error: null }),
        single: async (): Promise<Resposta> => {
          if (modo === "insert") {
            const criada = { id: "e-1", ...payload };
            (tabelas[tabela] ??= []).push(criada);
            return { data: criada, error: null };
          }
          return { data: linhas()[0] ?? null, error: null };
        },
        // O `ai_agent_versions` é lido como LISTA (o gate do follow-up agrega
        // agentes publicados), então a cadeia precisa ser `await`-ável.
        then: (ok: (v: Resposta) => unknown, falha: (e: unknown) => unknown) =>
          Promise.resolve({ data: linhas(), error: null }).then(ok, falha),
      };
      return cadeia;
    },
  };
}

let erroDaRpc: { code: string; message: string } | null = null;

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => banco(erroDaRpc) }));

function inscricao() {
  return new NextRequest("http://localhost/api/v1/ai/followups/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pointer_id: FLUXO, contact_id: CONTATO, conversation_id: CONVERSA }),
  });
}

beforeEach(() => {
  erroDaRpc = null;
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: ATENDENTE, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "manager" },
  });
});

describe("#3923 — instalação sem número conectado", () => {
  it("⭐ a RPC recusa por falta de canal: a resposta é 4xx com o envelope, nunca 500 vazio", async () => {
    erroDaRpc = { code: "P0002", message: "service_channel_not_found" };

    const resposta = await POST(inscricao());
    const corpo = await resposta.text();

    // O corpo é o que a issue mediu: um 500 do Next sem handler sai VAZIO.
    expect(corpo).not.toBe("");
    expect(resposta.status).toBe(409);

    const { error } = JSON.parse(corpo) as { error: { code: string; message: string } };
    expect(error.code).toBe("service_channel_not_found");
    expect(error.message).toMatch(/Connect a WhatsApp number before starting the follow-up\./i);
  });

  it("CONTROLE POSITIVO: com canal conectado a inscrição continua nascendo (201)", async () => {
    // `erroDaRpc` nulo = a RPC devolveu a fronteira, como numa instalação com
    // número pareado. A correção não pode tocar neste caminho.
    const resposta = await POST(inscricao());

    expect(resposta.status).toBe(201);
    const { data } = (await resposta.json()) as { data: { id: string } };
    expect(data.id).toBe("e-1");
  });
});
