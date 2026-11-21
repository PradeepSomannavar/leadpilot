import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

const gerarAbordagemDeFormulario = vi.fn();
const ensureConversation = vi.fn();
const sendMessageHandler = vi.fn();
const espacarEnvio = vi.fn();

vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: (...args: unknown[]) => gerarAbordagemDeFormulario(...args),
}));
// `SUPABASE_DB_URL` não existe na suíte unitária, e sem isto a ação sai por
// `ia_indisponivel` antes de chegar a qualquer coisa que importe.
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/start-conversation", () => ({
  ensureConversation: (...args: unknown[]) => ensureConversation(...args),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => sendMessageHandler(...args),
}));
vi.mock("@/lib/automation/throttle", () => ({
  espacarEnvio: (...args: unknown[]) => espacarEnvio(...args),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));

import { getAction } from "@/lib/automation/actions";
// Importa a ação pela porta do efeito colateral, igual `register-all.ts`.
import "@/lib/automation/actions/send-ai-message";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const NUMERO_DE_TESTE = "+5511999998888";
const EVENTO = "33333333-3333-4333-8333-333333333333";
const FRONTEIRA = {
  organization_id: ORG, contact_id: "contato-1", conversation_id: "conversa-1",
  service_revision: 1, demanda_id: null, demanda_revision: null,
  status: "open", demanda_fechada_em: null,
};

interface EscritaNoBanco {
  tabela: string;
  operacao: "select" | "update";
}

/** Como a RPC 0218 grava um canal em modo de teste. */
function canalEmTeste(numeros: string[]): Record<string, unknown> {
  return {
    transport: { keep: true },
    ai_gate: "allowlist",
    ai_gate_mode: "pre_go_live",
    ai_test_phone_numbers: numeros,
  };
}

function bancoFalso(canal: { metadata?: unknown; existe?: boolean; erro?: string; origemObsoleta?: boolean }) {
  const idas: EscritaNoBanco[] = [];
  const from = (tabela: string) => {
    let operacao: "select" | "update" = "select";
    const encadeavel: Record<string, unknown> = {};
    for (const metodo of ["select", "eq", "is", "in", "order", "limit"]) {
      encadeavel[metodo] = () => encadeavel;
    }
    encadeavel.update = () => {
      operacao = "update";
      return encadeavel;
    };
    encadeavel.maybeSingle = async () => {
      idas.push({ tabela, operacao });
      if (tabela === "conversations") return { data: { channel_session_id: CANAL }, error: null };
      if (tabela === "organizations") return { data: { settings: {} }, error: null };
      if (tabela !== "channel_sessions") return { data: { id: "contato-1" }, error: null };
      if (canal.erro) return { data: null, error: { message: canal.erro } };
      return { data: canal.existe === false ? null : { metadata: canal.metadata }, error: null };
    };
    encadeavel.single = encadeavel.maybeSingle;
    encadeavel.then = (resolve: (value: unknown) => unknown) => {
      if (tabela !== "calendar_appointments") throw new Error(`Leitura em lista não prevista: ${tabela}`);
      idas.push({ tabela, operacao });
      return Promise.resolve({ data: [], error: null }).then(resolve);
    };
    return encadeavel;
  };
  // A origem e suas guardas rodam de verdade; o dublê fornece o recibo do evento.
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    expect(args.p_org).toBe(ORG);
    if (name === "fn_service_event_origin") {
      expect(args).toEqual({ p_org: ORG, p_event: EVENTO, p_contact: "contato-1", p_session: CANAL });
      return { data: FRONTEIRA, error: null };
    }
    if (name === "fn_service_boundary") {
      expect(args.p_conversation).toBe(FRONTEIRA.conversation_id);
      return { data: { ...FRONTEIRA, service_revision: canal.origemObsoleta ? 2 : 1 }, error: null };
    }
    throw new Error(`RPC não prevista: ${name}`);
  });
  return { cliente: { from, rpc } as unknown as ActionCtx["admin"], idas, rpc };
}

function executar(
  admin: ActionCtx["admin"],
  telefone: string,
  extra: Partial<ActionCtx> = {},
): Promise<ActionResultDetail> {
  const acao = getAction("send_ai_message");
  if (!acao) throw new Error("send_ai_message não está registrada");
  const ctx: ActionCtx = {
    admin,
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Primeiro contato — formulário do site",
    event: { id: EVENTO } as ActionCtx["event"],
    requestId: "req-1",
    // Sem `lead` de propósito: com ele a ação vai ao banco buscar a captação do
    // formulário, e o que se mede aqui não depende disso.
    context: { contact: { id: "contato-1", phone_number: telefone } },
    ...extra,
  };
  return acao.execute(ctx, {
    channel_session_id: CANAL,
    agent_id: "agente-1",
    instruction: "Cumprimente e pergunte em que bairro a pessoa procura.",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  gerarAbordagemDeFormulario.mockResolvedValue({ ok: true, texto: "Oi! Em que bairro você procura?" });
  ensureConversation.mockResolvedValue("conversa-1");
  sendMessageHandler.mockResolvedValue({ id: "mensagem-1", status: "sent" });
  espacarEnvio.mockResolvedValue(undefined);
});

describe("send_ai_message em canal no modo de teste — número FORA da lista", () => {
  it("não gasta o modelo, não abre conversa e não envia", async () => {
    const { cliente, rpc } = bancoFalso({ metadata: canalEmTeste([NUMERO_DE_TESTE]) });

    const r = await executar(cliente, "+5521988887777");

    expect(r).toEqual({
      type: "send_ai_message",
      status: "skipped",
      detail: { reason: "fora_da_lista_de_teste" },
    });
    expect(gerarAbordagemDeFormulario).not.toHaveBeenCalled();
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("o contato NÃO fica elegível para a IA responder depois", async () => {
    // Sem esta metade, uma guarda que só barrasse o envio ainda deixaria o
    // rastro que faz a IA assumir o próximo inbound de um número real.
    const { cliente, idas } = bancoFalso({ metadata: canalEmTeste([NUMERO_DE_TESTE]) });

    await executar(cliente, "+5521988887777");

    expect(idas.filter((i) => i.tabela === "contacts" && i.operacao === "update")).toEqual([]);
  });
});

describe("send_ai_message — quem PODE receber continua recebendo", () => {
  it("número cadastrado passa, mesmo cadastrado com o nono dígito e gravado sem ele", async () => {
    const { cliente } = bancoFalso({ metadata: canalEmTeste([NUMERO_DE_TESTE]) });

    const r = await executar(cliente, "+551199998888");

    expect(r.status).toBe("success");
    expect(gerarAbordagemDeFormulario).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("pulo congelado pela agenda (#3813): pula sem gastar o modelo, mesmo com a agenda já livre", async () => {
    // O dublê devolve agenda VAZIA: sem a marca, este mesmo caso envia (o de cima).
    const { cliente } = bancoFalso({ metadata: { ai_gate: "open", ai_test_phone_numbers: [] } });

    const r = await executar(cliente, "+5521988887777", { puloCongeladoPelaAgenda: { appointment_id: "compromisso-1" } });

    expect(r).toEqual({
      type: "send_ai_message",
      status: "skipped",
      detail: { reason: "compromisso_na_agenda", appointment_id: "compromisso-1" },
    });
    expect(gerarAbordagemDeFormulario).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("canal aberto ao público não é barrado", async () => {
    const { cliente } = bancoFalso({ metadata: { ai_gate: "open", ai_test_phone_numbers: [] } });

    const r = await executar(cliente, "+5521988887777");

    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("allowlist LEGADO — sem `ai_gate_mode` — não vira modo de teste por engano", async () => {
    const { cliente } = bancoFalso({ metadata: { ai_gate: "allowlist" } });

    const r = await executar(cliente, "+5521988887777");

    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });
});

describe("send_ai_message — indeterminado é PARAR, nunca seguir", () => {
  it("origem do evento obsoleta barra antes do modelo e de autorizar o contato", async () => {
    const { cliente, idas } = bancoFalso({ metadata: { ai_gate: "open" }, origemObsoleta: true });
    const r = await executar(cliente, NUMERO_DE_TESTE);
    expect(r).toMatchObject({ status: "failed", error: "service_boundary_stale" });
    expect(gerarAbordagemDeFormulario).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(idas.filter((i) => i.tabela === "contacts" && i.operacao === "update")).toEqual([]);
  });

  it("banco fora do ar durante a leitura do canal: skipped, sem gastar e sem enviar", async () => {
    const { cliente } = bancoFalso({ erro: "connection terminated unexpectedly" });

    const r = await executar(cliente, NUMERO_DE_TESTE);

    expect(r.status).toBe("skipped");
    expect(r.detail?.reason).toBe("elegibilidade_indeterminada");
    expect(gerarAbordagemDeFormulario).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("canal que não existe para esta organização: skipped, sem enviar", async () => {
    // A leitura filtra por `organization_id`; canal de outro tenant volta vazio.
    // Vazio não é "sem restrição" — é não saber, e não saber não envia.
    const { cliente } = bancoFalso({ existe: false });

    const r = await executar(cliente, NUMERO_DE_TESTE);

    expect(r.status).toBe("skipped");
    expect(r.detail?.reason).toBe("elegibilidade_indeterminada");
    expect(gerarAbordagemDeFormulario).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });
});
