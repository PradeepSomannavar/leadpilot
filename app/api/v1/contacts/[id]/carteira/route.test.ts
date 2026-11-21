import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  rpc: vi.fn(),
  audit: vi.fn(),
  contato: vi.fn(),
  /** As conversas do contato, lidas antes e depois da troca (#3732). */
  conversas: vi.fn(),
  /** A linha do tempo da conversa (`registrarTrocaDeComando`). */
  atividade: vi.fn(),
  contatoAdmin: vi.fn(),
  vinculo: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.auth }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit, isServiceRoleConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: (tabela: string) => {
      if (tabela === "contacts") return mocks.contatoAdmin();
      if (tabela === "user_organizations") return mocks.vinculo();
      return mocks.conversas();
    },
  }),
}));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: mocks.atividade,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => mocks.contato() }),
}));

import { GET, PATCH } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTATO = "c0000000-0000-4000-8000-000000000001";
const DONO = "22222222-2222-4222-8222-222222222222";
/** O Atendente que faz a pergunta do #3746: "posso mexer neste cliente?". */
const ATENDENTE = "33333333-3333-4333-8333-333333333333";
const OUTRO_ATENDENTE = "44444444-4444-4444-8444-444444444444";

/** A leitura do "antes" (audit) — encadeia os dois `.eq` como a rota escreve. */
function contatoAtual(carteira: string | null = null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { id: CONTATO, carteira_user_id: carteira }, error: null }),
  };
  return chain;
}

function contatoDoAdmin(carteira: string | null = null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { carteira_user_id: carteira }, error: null }),
  };
  return chain;
}

/** O vínculo do dono (`donoQualificado`), que o GET usa para `qualificado`. */
function vinculoQueConta() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({
      data: { role: "agent", accepted_at: "2026-01-01T00:00:00Z", revoked_at: null },
      error: null,
    }),
  };
  return chain;
}

function conversasFalsas(linhas: Array<Record<string, unknown>> = []) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve({ data: linhas, error: null }).then(ok, err);
  return chain;
}

function pedido(dono: string | null) {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTATO}/carteira`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dono_user_id: dono }),
  });
}

/** O GET da carteira — a leitura que alimenta o cartão da ficha (#2591/#3746). */
function leitura() {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTATO}/carteira`, { method: "GET" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.contato.mockReturnValue(contatoAtual());
  mocks.conversas.mockReturnValue(conversasFalsas());
  // Sem dono gravado, sem conversa atribuída a ninguém: a posse (#3746) só
  // existe para `manager`+ até o caso ligar o contrário.
  mocks.contatoAdmin.mockReturnValue(contatoDoAdmin());
  mocks.vinculo.mockReturnValue(vinculoQueConta());
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: DONO, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "manager" },
  });
});

describe("#3026 — a porta da carteira: quem não é agent+ não grava", () => {
  it("cobra a régua `agent`+ no servidor (não a da tela)", async () => {
    await PATCH(pedido(DONO), { params: Promise.resolve({ id: CONTATO }) });

    expect(mocks.auth).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "contacts" }));
  });

  it("com a autorização NEGADA devolve a recusa e não toca no banco", async () => {
    // É a recusa que o `requireRole` produz para um viewer/agent: 403 canônico.
    mocks.auth.mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Seu papel não permite esta ação.", 403),
    });

    const resposta = await PATCH(pedido(DONO), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(403);
    expect(((await resposta.json()) as { error: { code: string } }).error.code).toBe("forbidden_role");
    // Nada de gravar antes de decidir: nem a RPC, nem a auditoria.
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("com `manager`, a gravação sai pela função do banco da carteira (mesma porta da ficha)", async () => {
    const resposta = await PATCH(pedido(DONO), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fn_definir_carteira_do_cliente",
      expect.objectContaining({ p_org: ORG, p_actor: DONO, p_contact: CONTATO, p_dono: DONO }),
    );
  });
});

describe("#3732 — a carteira registra o número que mudou", () => {
  it("⭐ a conversa que trocou de número ganha a linha \"Continua pelo número de {nome}\"", async () => {
    mocks.conversas
      .mockReturnValueOnce(
        conversasFalsas([{ id: "conv-1", channel_session_id: "numero-a", assigned_to_user_name: null }]),
      )
      .mockReturnValueOnce(
        conversasFalsas([
          { id: "conv-1", channel_session_id: "numero-b", assigned_to_user_name: "Bruno Vendedor" },
        ]),
      );

    const resposta = await PATCH(pedido(DONO), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(200);
    expect(mocks.atividade).toHaveBeenCalledTimes(1);
    expect(mocks.atividade).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        contactId: CONTATO,
        tipo: "conversation_transferred",
        motivo: "Continues through Bruno Vendedor's number",
        payload: { numero_anterior: "numero-a", numero_novo: "numero-b" },
      }),
    );
  });

  it("CONTROLE: conversa que ficou no mesmo número não vira linha nenhuma", async () => {
    mocks.conversas
      .mockReturnValueOnce(
        conversasFalsas([{ id: "conv-1", channel_session_id: "numero-a", assigned_to_user_name: null }]),
      )
      .mockReturnValueOnce(
        conversasFalsas([{ id: "conv-1", channel_session_id: "numero-a", assigned_to_user_name: "Bruno Vendedor" }]),
      );

    await PATCH(pedido(DONO), { params: Promise.resolve({ id: CONTATO }) });

    expect(mocks.atividade).not.toHaveBeenCalled();
  });

  it("CONTROLE: tirar da carteira (dono nulo) não registra troca de número", async () => {
    await PATCH(pedido(null), { params: Promise.resolve({ id: CONTATO }) });

    expect(mocks.atividade).not.toHaveBeenCalled();
  });
});

describe("#3746 — a carteira do cliente que o Atendente já atende", () => {
  /** Uma sessão de Atendente, que é o caso novo da issue. */
  function comoAtendente() {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: ATENDENTE, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
  }

  it("⭐ `agent` dono da CONVERSA grava: 200 e a função do banco é chamada com ele", async () => {
    comoAtendente();
    mocks.conversas.mockReturnValue(
      conversasFalsas([
        {
          id: "conv-1",
          channel_session_id: "numero-a",
          assigned_to_user_name: null,
          assigned_to_user_id: ATENDENTE,
        },
      ]),
    );

    const resposta = await PATCH(pedido(ATENDENTE), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fn_definir_carteira_do_cliente",
      expect.objectContaining({ p_org: ORG, p_actor: ATENDENTE, p_contact: CONTATO, p_dono: ATENDENTE }),
    );
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });

  it("`agent` com o CONTATO já na carteira dele grava (a posse não vem só da conversa)", async () => {
    comoAtendente();
    mocks.contatoAdmin.mockReturnValue(contatoDoAdmin(ATENDENTE));

    const resposta = await PATCH(pedido(null), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("⭐ `agent` que NÃO é dono leva 403 `fora_da_posse` e nada muda", async () => {
    comoAtendente();
    // A conversa é de OUTRA pessoa e o contato está na carteira de outro.
    mocks.conversas.mockReturnValue(
      conversasFalsas([
        {
          id: "conv-1",
          channel_session_id: "numero-a",
          assigned_to_user_name: null,
          assigned_to_user_id: OUTRO_ATENDENTE,
        },
      ]),
    );
    mocks.contatoAdmin.mockReturnValue(contatoDoAdmin(OUTRO_ATENDENTE));

    const resposta = await PATCH(pedido(ATENDENTE), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(403);
    expect(((await resposta.json()) as { error: { code: string } }).error.code).toBe("fora_da_posse");
    // Nada de gravar antes de decidir — e nada de linha do tempo de uma troca
    // que não aconteceu.
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.atividade).not.toHaveBeenCalled();
  });

  it("⭐ doc 250 (1-B): `agent` com a CONVERSA não tira o cliente da carteira de OUTRO", async () => {
    comoAtendente();
    // A conversa é dele, mas o contato já está na carteira de um colega.
    mocks.conversas.mockReturnValue(
      conversasFalsas([
        {
          id: "conv-1",
          channel_session_id: "numero-a",
          assigned_to_user_name: null,
          assigned_to_user_id: ATENDENTE,
        },
      ]),
    );
    mocks.contatoAdmin.mockReturnValue(contatoDoAdmin(OUTRO_ATENDENTE));

    const resposta = await PATCH(pedido(ATENDENTE), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(403);
    expect(((await resposta.json()) as { error: { code: string } }).error.code).toBe(
      "carteira_permissao_negada",
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("CONTROLE: `manager` continua gravando sem posse nenhuma (anti-regressão)", async () => {
    // O `beforeEach` já monta a sessão de `manager`, e a posse está vazia.
    const resposta = await PATCH(pedido(DONO), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});

describe("#3746 — o cartão sabe se pode mudar (#pode_alterar)", () => {
  it("`agent` dono do cliente recebe `pode_alterar: true`", async () => {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: ATENDENTE, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
    mocks.contato.mockReturnValue(contatoAtual(ATENDENTE));
    mocks.conversas.mockReturnValue(
      conversasFalsas([{ id: "conv-1", assigned_to_user_id: ATENDENTE }]),
    );

    const resposta = await GET(leitura(), { params: Promise.resolve({ id: CONTATO }) });

    expect(resposta.status).toBe(200);
    expect((await resposta.json()) as { data: { pode_alterar: boolean } }).toMatchObject({
      data: { pode_alterar: true },
    });
  });

  it("`agent` de fora do cliente recebe `pode_alterar: false` (o seletor não aparece)", async () => {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: ATENDENTE, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
    mocks.contatoAdmin.mockReturnValue(contatoDoAdmin(OUTRO_ATENDENTE));

    const resposta = await GET(leitura(), { params: Promise.resolve({ id: CONTATO }) });

    expect((await resposta.json()) as { data: { pode_alterar: boolean } }).toMatchObject({
      data: { pode_alterar: false },
    });
  });

  it("CONTROLE: `manager` recebe `pode_alterar: true` sem dono e sem conversa", async () => {
    const resposta = await GET(leitura(), { params: Promise.resolve({ id: CONTATO }) });

    expect((await resposta.json()) as { data: { pode_alterar: boolean } }).toMatchObject({
      data: { pode_alterar: true },
    });
  });
});
