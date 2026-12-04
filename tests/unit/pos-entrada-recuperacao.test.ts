import { beforeEach, describe, expect, it, vi } from "vitest";

const sp = vi.hoisted(() => ({
  audit: vi.fn(async () => {}),
  garantirLead: vi.fn(async () => ({ criado: true, leadId: "lead-1" }) as never),
  encerraDemanda: vi.fn(async () => ({}) as never),
  reatividade: vi.fn(async () => ({ matched: false, reacted: 0 }) as never),
  textoNosFollowups: vi.fn(async () => {}),
  respostaCampanha: vi.fn(async () => ({ atribuiu: false, optOut: 0 }) as never),
  marcarConversa: vi.fn(async () => {}),
  pessoal: vi.fn(async () => ({ pessoal: false, erro: null }) as never),
  desativados: vi.fn(async () => [] as string[]),
  numeroInterno: vi.fn(async () => false),
  warn: vi.fn(),

  ultimaDaConversa: null as string | null,

  tabelas: [] as string[],
  rpcs: [] as string[],
}));

vi.mock("@/lib/audit", () => ({ audit: sp.audit }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: sp.warn, error: vi.fn() } }));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: vi.fn(async () => {}),
  drenarEventosDoInbound: vi.fn(async () => {}),
  acelerarPipelineDeEventos: vi.fn(async () => {}),
  kickLocalPipeline: vi.fn(async () => {}),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({ garantirLeadDaConversa: sp.garantirLead }));
vi.mock("@/lib/leads/encerramento", () => ({ encerraDemanda: sp.encerraDemanda }));
vi.mock("@/lib/followup/reactivity", () => ({
  applyReactivityEvent: sp.reatividade,
  createSupabaseReactivityClient: () => ({}),
}));
vi.mock("@/lib/followup/aplicar-inbound", () => ({
  aplicarTextoNosFollowups: sp.textoNosFollowups,
  textoDoPayloadInbound: (p: Record<string, unknown> | null | undefined) =>
    typeof p?.body_preview === "string" ? p.body_preview : "",
}));
vi.mock("@/lib/campanhas/resposta", () => ({ aplicarRespostaNaCampanha: sp.respostaCampanha }));
vi.mock("@/lib/channels/marcar-conversa", () => ({ marcarConversaComMensagem: sp.marcarConversa }));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: sp.desativados }));
vi.mock("@/lib/contacts/contato-pessoal", () => ({ lerPessoalDoContato: sp.pessoal }));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({ ehContatoDoNumeroInterno: sp.numeroInterno }));

import { aplicarEfeitosDaRecuperacao, type EntradaDaRecuperacao } from "@/lib/channels/pos-entrada";

const ORG = "org-1";
const SESSION = "sess-1";
const SENT = "2026-10-25T10:00:00.000Z";


function chain(data: unknown = null): unknown {
  const p: unknown = new Proxy(function () {}, {
    get(t, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: data, error: null }).then(ok);
      return () => p;
    },
    apply() {
      return p;
    },
  });
  return p;
}

const admin = {
  from(table: string) {
    sp.tabelas.push(table);
    if (table === "conversations" && sp.ultimaDaConversa) return chain({ last_message_at: sp.ultimaDaConversa });
    return chain();
  },
  rpc(fn: string) {
    sp.rpcs.push(fn);
    return chain();
  },
};

function entry(extra: Partial<EntradaDaRecuperacao> = {}): EntradaDaRecuperacao {
  return {
    organizationId: ORG,
    contactId: "ct-1",
    conversationId: "cv-1",
    messageId: null,
    channelSessionId: SESSION,
    texto: "oi",
    nomeDoContato: null,
    requestId: "recuperacao:imp-1:false_X_A1",
    origem: "historico_queda",
    enviadaEm: SENT,
    previa: "oi",
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  sp.ultimaDaConversa = null;
  sp.tabelas.length = 0;
  sp.rpcs.length = 0;
  sp.desativados.mockResolvedValue([]);
  sp.pessoal.mockResolvedValue({ pessoal: false, erro: null } as never);
  sp.numeroInterno.mockResolvedValue(false);
});

describe("aplicarEfeitosDaRecuperacao (Spec 32 §3)", () => {
  it("normal case: reactivity wheel, follow-up text, campaign response and conversation stamp, with the REAL time", async () => {
    await aplicarEfeitosDaRecuperacao(admin as never, entry());

    expect(sp.reatividade).toHaveBeenCalledTimes(1);
    expect(sp.reatividade).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Function),
      expect.objectContaining({
        event_type: "message.received",
        organization_id: ORG,
        created_at: SENT,
        payload: expect.objectContaining({ contact_id: "ct-1", sent_at: SENT, direction: "inbound" }),
      }),

      { semAcordar: true },
    );

    expect(sp.textoNosFollowups).not.toHaveBeenCalled();
    expect(sp.respostaCampanha).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: ORG, contactId: "ct-1", recebidoEm: new Date(SENT) }),
    );
    expect(sp.marcarConversa).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ conversationId: "cv-1", direction: "inbound", preview: "oi", at: SENT }),
    );
  });

  it("conversation that already has a NEWER message (it arrived live after the return): the stamp does not go back in time", async () => {
    sp.ultimaDaConversa = "2026-10-26T09:00:00.000Z";
    await aplicarEfeitosDaRecuperacao(admin as never, entry());

    expect(sp.marcarConversa).not.toHaveBeenCalled();

  });

  it("conversation whose last message is OLDER than the one retrieved: the stamp moves forward", async () => {
    sp.ultimaDaConversa = "2026-10-24T09:00:00.000Z";
    await aplicarEfeitosDaRecuperacao(admin as never, entry());

    expect(sp.marcarConversa).toHaveBeenCalledTimes(1);
  });

  it("never dispatches the agent, never opens a demand, never writes to the event_log", async () => {
    await aplicarEfeitosDaRecuperacao(admin as never, entry());

    expect(sp.rpcs).not.toContain("emit_event");
    expect(sp.rpcs.some((f) => f.includes("dispatch"))).toBe(false);
    expect(sp.tabelas).not.toContain("event_log");
    expect(sp.garantirLead).not.toHaveBeenCalled();
    expect(sp.encerraDemanda).not.toHaveBeenCalled();

  });

  it("channel paused: no effect", async () => {
    sp.desativados.mockResolvedValue([SESSION]);
    await aplicarEfeitosDaRecuperacao(admin as never, entry({ texto: "PARE" }));

    expect(sp.reatividade).not.toHaveBeenCalled();
    expect(sp.textoNosFollowups).not.toHaveBeenCalled();
    expect(sp.respostaCampanha).not.toHaveBeenCalled();
    expect(sp.marcarConversa).not.toHaveBeenCalled();
    expect(sp.audit).not.toHaveBeenCalled();

  });

  it("personal contact: no effect of follow-up, campaign or conversation", async () => {
    sp.pessoal.mockResolvedValue({ pessoal: true, erro: null } as never);
    await aplicarEfeitosDaRecuperacao(admin as never, entry());

    expect(sp.reatividade).not.toHaveBeenCalled();
    expect(sp.textoNosFollowups).not.toHaveBeenCalled();
    expect(sp.respostaCampanha).not.toHaveBeenCalled();
    expect(sp.marcarConversa).not.toHaveBeenCalled();

  });

  it("a failed effect does not prevent subsequent ones, and does not cast", async () => {
    sp.reatividade.mockRejectedValueOnce(new Error("reatividade caiu") as never);
    await expect(aplicarEfeitosDaRecuperacao(admin as never, entry())).resolves.toBeUndefined();


    expect(sp.respostaCampanha).toHaveBeenCalledTimes(1);
    expect(sp.marcarConversa).toHaveBeenCalledTimes(1);
    expect(sp.warn).toHaveBeenCalledWith(expect.stringContaining("follow-up"), expect.anything());

  });

  it("internal number of warnings: nothing happens", async () => {
    sp.numeroInterno.mockResolvedValue(true);
    await aplicarEfeitosDaRecuperacao(admin as never, entry());
    expect(sp.reatividade).not.toHaveBeenCalled();
    expect(sp.marcarConversa).not.toHaveBeenCalled();
  });
});
