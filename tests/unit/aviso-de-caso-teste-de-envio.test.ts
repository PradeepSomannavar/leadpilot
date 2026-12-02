import { describe, expect, it, vi } from "vitest";

import {
  enviarAvisoDeTeste,
  type DepsDoAvisoDeTeste,
} from "@/lib/escalacao/aviso-de-teste";
import type { CanalDoAviso } from "@/lib/escalacao/aviso-ao-suporte";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const PHONE = "+5531998966398";
const NOW = new Date("2026-09-18T12:00:00.000Z");

const channelSaudavel: CanalDoAviso = {
  id: CHANNEL,
  status: "WORKING",
  archived_at: null,
  aceitaMensagemLivre: true,
};

function deps(patch: Partial<DepsDoAvisoDeTeste> = {}) {
  const sent: Array<{ to: string; body: string }> = [];
  const ledger: Array<{ canal: string; quando: Date }> = [];
  const base: DepsDoAvisoDeTeste = {
    db: {
      carregaCanal: vi.fn(async () => channelSaudavel),
      marcaDaOrganizacao: vi.fn(async () => ({ nome: "Acme", idioma: "en" as const })),
      destinoEhDaPropriaOrganizacao: vi.fn(async () => false),
    },
    transporte: {
      configurado: vi.fn(async () => true),
      resolveDestino: vi.fn(async (org, channel, tel: string) => `${tel.slice(1)}@c.us`),
      envia: vi.fn(async (org, channel, to: string, body: string) => {
        sent.push({ to, body });
        return { externalId: "wamid.TESTE" };
      }),
    },
    pacing: {
      decide: vi.fn(async () => ({ liberado: true as const })),
      registraEnvio: vi.fn(async (org: string, channelLocal: string, when: Date) => {
        ledger.push({ canal: channelLocal, quando: when });
      }),
    },
    clock: () => NOW,
    urlPublica: "https://crm.exemplo.com.br",
    ...patch,
  };
  return { deps: base, enviados: sent, ledger };
}

const entry = { organizationId: ORG, channelSessionId: CHANNEL, telefone: PHONE };

describe("the happy path", () => {
  it("send the message and return the destination MASKED", async () => {
    const { deps: d, enviados: sent } = deps();
    const r = await enviarAvisoDeTeste(d, entry);

    expect(r.enviado).toBe(true);
    if (!r.enviado) return;
    expect(r.destinoMascarado).toBe("••••6398");


    expect(JSON.stringify(r)).not.toContain("998966398");
    expect(sent).toHaveLength(1);
  });

  it("the text says it is a test, says what will actually arrive, and takes the link", async () => {
    const { deps: d, enviados: sent } = deps();
    await enviarAvisoDeTeste(d, entry);
    const bodyLocal = sent[0]!.body;

    expect(bodyLocal).toContain("Acme");
    expect(bodyLocal).toContain("https://crm.exemplo.com.br/app/ai/cases");


    expect(bodyLocal).toContain("Replying here doesn't reach the client — open the link to reply.");

    expect(bodyLocal).not.toContain("new case waiting for you");
  });

  it("with the WhatsApp response turned on, the test teaches the command in the case warning", async () => {
    const { deps: d, enviados: sent } = deps();
    await enviarAvisoDeTeste(d, { ...entry, respostaWhatsappHabilitada: true });
    const bodyLocal = sent[0]!.body;

    expect(bodyLocal).toContain("To guide the AI, reply to a case alert with RESPONDER or PERGUNTAR, the case ID and your message.");
    expect(bodyLocal).toContain("Replying to this test message reaches no one.");
    expect(bodyLocal).not.toContain("Responder aqui não chega ao cliente");
  });

  it("the test PAYS the message in the ledger — the number spent a", async () => {
    const { deps: d, ledger } = deps();
    await enviarAvisoDeTeste(d, entry);
    expect(ledger).toEqual([{ canal: CHANNEL, quando: NOW }]);
  });

  it("does not write to the delivery log — the `db` it receives only has THREE readings", async () => {
    const { deps: d } = deps();
    expect(Object.keys(d.db).sort()).toEqual([
      "carregaCanal",
      "destinoEhDaPropriaOrganizacao",
      "marcaDaOrganizacao",
    ]);
    const r = await enviarAvisoDeTeste(d, entry);
    expect(r.enviado).toBe(true);
  });
});

describe("refusals, each with its own code", () => {
  it("channel removed or archived", async () => {
    const withoutChannel = deps({
      db: {
        carregaCanal: vi.fn(async () => null),
        marcaDaOrganizacao: vi.fn(),
        destinoEhDaPropriaOrganizacao: vi.fn(),
      },
    } as Partial<DepsDoAvisoDeTeste>);
    await expect(enviarAvisoDeTeste(withoutChannel.deps, entry)).resolves.toMatchObject({
      enviado: false,
      codigo: "canal_arquivado",
    });
  });

  it("channel that does not send free text", async () => {
    const d = deps({
      db: {
        carregaCanal: vi.fn(async () => ({ ...channelSaudavel, aceitaMensagemLivre: false })),
        marcaDaOrganizacao: vi.fn(),
        destinoEhDaPropriaOrganizacao: vi.fn(),
      },
    } as Partial<DepsDoAvisoDeTeste>);
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      codigo: "canal_nao_aceita_aviso_livre",
    });
  });

  it("channel that only sends model, WITH the model saved: the test comes out inside the model (9094)", async () => {
    const template = { id: "m-1", name: "aviso_da_equipe", language: "pt_BR", chave: "1", corpo: "Aviso: {{1}}" };
    const loadsTemplateOfNotice = vi.fn(async () => ({ ok: true as const, modelo: template }));
    const options: unknown[] = [];
    const d = deps({
      db: {
        carregaCanal: vi.fn(async () => ({ ...channelSaudavel, aceitaMensagemLivre: false })),
        marcaDaOrganizacao: vi.fn(async () => ({ nome: "Acme", idioma: "en" as const })),
        destinoEhDaPropriaOrganizacao: vi.fn(async () => false),
        carregaModeloDoAviso: loadsTemplateOfNotice,
      },
    } as Partial<DepsDoAvisoDeTeste>);
    d.deps.transporte.envia = vi.fn(async (org, channel, toLocal, bodyLocal1, op) => {
      options.push(op);
      return { externalId: "modelo.TESTE" };
    });
    const r = await enviarAvisoDeTeste(d.deps, { ...entry, modeloId: "m-1" });
    expect(r.enviado).toBe(true);
    expect(loadsTemplateOfNotice).toHaveBeenCalledWith(ORG, CHANNEL, "m-1");
    expect(options).toEqual([{ modelo: template }]);
  });

  it("channel that only sends models, with a model that is NO longer useful: refuses, without sending", async () => {
    const d = deps({
      db: {
        carregaCanal: vi.fn(async () => ({ ...channelSaudavel, aceitaMensagemLivre: false })),
        marcaDaOrganizacao: vi.fn(),
        destinoEhDaPropriaOrganizacao: vi.fn(),
        carregaModeloDoAviso: vi.fn(async () => ({ ok: false as const, motivo: "nao_aprovado" as const })),
      },
    } as Partial<DepsDoAvisoDeTeste>);
    await expect(enviarAvisoDeTeste(d.deps, { ...entry, modeloId: "m-1" })).resolves.toMatchObject({
      codigo: "canal_nao_aceita_aviso_livre",
    });
    expect(d.enviados).toHaveLength(0);
  });

  it("channel PAUSED by the operator: the test also does not exit through it (#2318)", async () => {
    const d = deps({
      db: {
        carregaCanal: vi.fn(async () => ({ ...channelSaudavel, desativado: true })),
        marcaDaOrganizacao: vi.fn(),
        destinoEhDaPropriaOrganizacao: vi.fn(),
      },
    } as Partial<DepsDoAvisoDeTeste>);
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      enviado: false,
      codigo: "canal_desativado",
    });
    expect(d.enviados).toHaveLength(0);
  });

  it("channel off the air — and the test does NOT wait 24 hours like the real warning", async () => {
    const d = deps({
      db: {
        carregaCanal: vi.fn(async () => ({ ...channelSaudavel, status: "STOPPED" })),
        marcaDaOrganizacao: vi.fn(),
        destinoEhDaPropriaOrganizacao: vi.fn(),
      },
    } as Partial<DepsDoAvisoDeTeste>);
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      codigo: "canal_desconectado",
    });
  });

  it("no public address — the test link wouldn't open anything", async () => {
    const d = deps({ urlPublica: "http://localhost:3000" });
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      codigo: "sem_endereco_publico",
    });
  });

  it("off-air transportation", async () => {
    const d = deps();
    d.deps.transporte.configurado = vi.fn(async () => false);
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      codigo: "transporte_ausente",
    });
  });

  it("daily heating ceiling — the OWN code, with the instant it releases", async () => {
    const releases = new Date("2026-09-19T03:00:00.000Z");
    const d = deps();
    d.deps.pacing.decide = vi.fn(async () => ({
      liberado: false as const,
      motivo: "teto_diario" as const,
      liberaEm: releases,
    }));
    const r = await enviarAvisoDeTeste(d.deps, entry);
    expect(r).toMatchObject({ enviado: false, codigo: "teto_diario_do_numero" });
    expect(r.enviado === false && r.liberaEm).toBe(releases.toISOString());
  });

  it("spacing between messages — proper reason, because it is not a fault", async () => {
    const releases = new Date(NOW.getTime() + 1200);
    const d = deps();
    d.deps.pacing.decide = vi.fn(async () => ({
      liberado: false as const,
      motivo: "espacamento" as const,
      liberaEm: releases,
    }));
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      enviado: false,
      codigo: "espacamento",
    });
  });

  it("destination that has returned to the number of an ACTIVE connection from the organization itself — does not send", async () => {


    const d = deps();
    d.deps.db.destinoEhDaPropriaOrganizacao = vi.fn(async () => true);
    const r = await enviarAvisoDeTeste(d.deps, entry);
    expect(r).toEqual({ enviado: false, codigo: "destino_da_propria_organizacao" });
    expect(d.deps.db.destinoEhDaPropriaOrganizacao).toHaveBeenCalledWith(ORG, PHONE);
    expect(d.deps.transporte.envia).not.toHaveBeenCalled();
    expect(d.enviados).toEqual([]);
    expect(d.ledger).toEqual([]);
  });

  it("destination reading failed — `indeterminado`, never a throw or a blind send", async () => {
    const d = deps();
    d.deps.db.destinoEhDaPropriaOrganizacao = vi.fn(async () => {
      throw new Error("connection reset");
    });
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toEqual({
      enviado: false,
      codigo: "indeterminado",
    });
    expect(d.enviados).toEqual([]);
  });

  it("destination that the channel does not know how to address", async () => {
    const d = deps();
    d.deps.transporte.resolveDestino = vi.fn(async () => null);
    await expect(enviarAvisoDeTeste(d.deps, entry)).resolves.toMatchObject({
      codigo: "destino_invalido",
    });
  });

  it("shipping refused — the cause becomes a short detail, never a loose throw", async () => {
    const d = deps();
    d.deps.transporte.envia = vi.fn(async () => {
      throw new Error("422 number not on whatsapp");
    });
    const r = await enviarAvisoDeTeste(d.deps, entry);
    expect(r).toMatchObject({ enviado: false, codigo: "falha_no_envio" });
    expect(r.enviado === false && r.detalhe).toContain("422");
  });

  it("no refusal uses up the ledger — only what LEFT is counted", async () => {
    const d = deps();
    d.deps.transporte.envia = vi.fn(async () => {
      throw new Error("recusado");
    });
    await enviarAvisoDeTeste(d.deps, entry);
    expect(d.ledger).toEqual([]);
  });
});

describe("the test never sleeps", () => {
  it("does not call `setTimeout` in any outcome", async () => {
    const espiao = vi.spyOn(globalThis, "setTimeout");
    const d = deps();
    d.deps.pacing.decide = vi.fn(async () => ({
      liberado: false as const,
      motivo: "espacamento" as const,
      liberaEm: new Date(NOW.getTime() + 1200),
    }));
    await enviarAvisoDeTeste(d.deps, entry);
    expect(espiao).not.toHaveBeenCalled();
    espiao.mockRestore();
  });
});
