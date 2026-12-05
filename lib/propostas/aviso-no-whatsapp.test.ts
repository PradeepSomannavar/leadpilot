// lib/propostas/aviso-no-whatsapp.test.ts
import { describe, expect, it, vi } from "vitest";

import type { NoticeContextData } from "@/lib/escalacao/membros-do-aviso";

import { aplicaAvisoDeProposta, montarAvisoDeProposta, type AvisoDePropostaDeps } from "./aviso-no-whatsapp";

const NOW = new Date("2026-09-26T12:00:00.000Z");

function event(over: Record<string, unknown> = {}) {
  return {
    id: "e1",
    organization_id: "org-1",
    event_type: "proposal.ready_for_review",
    entity_kind: "proposal",
    entity_id: "prop-1",
    payload: { proposal_id: "prop-1", lead_id: "lead-1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: "2026-09-26T11:59:00.000Z",
    ...over,
  } as never;
}

function deps(over: Partial<{
  preferencia: boolean;
  config: unknown;
  proposta: unknown;
  avisoAberto: boolean;
  canal: unknown;
  urlPublica: string;
  origem: "worker" | "request";
  pacing: unknown;
  enviaFalha: boolean;
  /** Os números (só dígitos) que são conexão ATIVA da organização. */
  conectados: string[];
  mundo: NoticeContextData;
}> = {}) {
  const sends = vi.fn(async () => {
    if (over.enviaFalha) throw new Error("recusado");
    return { externalId: "ext-1" };
  });
  const audit = vi.fn();
  const recordSending = vi.fn(async () => undefined);
  const destinationIsOfOwnOrganization = vi.fn(async (_org: string, phone: string) =>
    (over.conectados ?? []).includes(phone.replace(/\D/g, "")),
  );
  const d: AvisoDePropostaDeps = {
    db: {
      preferencia: async () => over.preferencia ?? true,
      carregaConfig: async () =>
        (over.config === undefined
          ? { organization_id: "org-1", channel_session_id: "canal-1", telefone_destino: "+5511999990000", destino_jid: null, ligado: true }
          : over.config) as never,
      carregaProposta: async () =>
        (over.proposta === undefined ? { titulo: "Site catálogo", status: "rascunho", contact_id: "c-1" } : over.proposta) as never,
      avisoAberto: async () => over.avisoAberto ?? true,
      nomeDoContato: async () => "Maria Silva",
      carregaCanal: async () =>
        (over.canal === undefined ? { id: "canal-1", status: "WORKING", archived_at: null, aceitaMensagemLivre: true } : over.canal) as never,
      destinoEhDaPropriaOrganizacao: destinationIsOfOwnOrganization,
      ...(over.mundo ? { carregaMundoDoAviso: async () => over.mundo as NoticeContextData } : {}),
      registraJidDoAviso: async () => undefined,
      marcaDaOrganizacao: async () => ({ nome: "Acme", idioma: "en" as const }),
    },
    transporte: {
      configurado: async () => true,
      resolveDestino: async () => "5511999990000@c.us",
      envia: sends,
    },
    pacing: {
      decide: async () => (over.pacing ?? { liberado: true }) as never,
      registraEnvio: recordSending,
    },
    clock: () => NOW,
    urlPublica: over.urlPublica ?? "https://crm.exemplo.com.br",
    origemDoDreno: () => over.origem ?? "worker",
    audita: audit,
  };
  return { d, envia: sends, audita: audit, registraEnvio: recordSending, destinoEhDaPropriaOrganizacao: destinationIsOfOwnOrganization };
}

describe("montarAvisoDeProposta", () => {
  it("marca, título, first name and link", () => {
    const text = montarAvisoDeProposta({ marca: "Acme", idioma: "en", titulo: "Site catálogo", cliente: "Maria Silva", link: "https://x/app/proposals/p" });
    expect(text).toContain("Acme");
    expect(text).toContain("Site catálogo");
    expect(text).toContain("Maria");
    expect(text).not.toContain("Silva");
    expect(text).toContain("https://x/app/proposals/p");
  });
});

describe("aplicaAvisoDeProposta", () => {
  it("caminho feliz: envia to the número of the equipe, conta in the pacing and audita with destino mascarado", async () => {
    const { d, envia: sends, audita: audit, registraEnvio: recordSending } = deps();
    const r = await aplicaAvisoDeProposta(d, event());
    expect(r.status).toBe("ok");
    expect(sends).toHaveBeenCalledWith("org-1", expect.anything(), "5511999990000@c.us", expect.stringContaining("/app/proposals/prop-1"));
    expect(recordSending).toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "proposal.aviso_whatsapp_enviado", metadata: expect.objectContaining({ destino_mascarado: "••••0000" }) }),
    );
  });

  it("organizaçãthe without Aviso in the WhatsApp configurado: pula without rede", async () => {
    const { d, envia: sends } = deps({ config: null });
    expect(await aplicaAvisoDeProposta(d, event())).toMatchObject({ status: "skipped", detail: "sem_configuracao" });
    expect(sends).not.toHaveBeenCalled();
  });

  it("aviso configurado mas disabled: pula", async () => {
    const { d } = deps({ config: { organization_id: "org-1", channel_session_id: "canal-1", telefone_destino: "+55", destino_jid: null, ligado: false } });
    expect((await aplicaAvisoDeProposta(d, event())).detail).toBe("sem_configuracao");
  });

  it("chave desligada in Configurações › Propostas: pula", async () => {
    const { d, envia: sends } = deps({ preferencia: false });
    expect((await aplicaAvisoDeProposta(d, event())).detail).toBe("desligado_em_propostas");
    expect(sends).not.toHaveBeenCalled();
  });

  it("proposta that saiu of rascunho: nãthe envia", async () => {
    const { d, envia: sends } = deps({ proposta: { titulo: "x", status: "enviada", contact_id: null } });
    expect((await aplicaAvisoDeProposta(d, event())).detail).toBe("proposta_fora_de_rascunho");
    expect(sends).not.toHaveBeenCalled();
  });

  it("aviso of the Central já resolvido: nãthe envia", async () => {
    const { d, envia: sends } = deps({ avisoAberto: false });
    expect((await aplicaAvisoDeProposta(d, event())).detail).toBe("aviso_ja_resolvido");
    expect(sends).not.toHaveBeenCalled();
  });

  it("evento with more of 30 minutos: nãthe envia", async () => {
    const { d, envia: sends } = deps();
    const r = await aplicaAvisoDeProposta(d, event({ created_at: "2026-09-26T11:00:00.000Z" }));
    expect(r.detail).toBe("evento_velho");
    expect(sends).not.toHaveBeenCalled();
  });

  it("dreno dentro of requisiçãthe: adia without tocar the rede", async () => {
    const { d, envia: sends } = deps({ origem: "request" });
    expect((await aplicaAvisoDeProposta(d, event())).status).toBe("retry");
    expect(sends).not.toHaveBeenCalled();
  });

  it("channel desconectado: tenta of novo; in the 6ª tentativa desiste and audita the failure", async () => {
    const channel = { id: "canal-1", status: "STOPPED", archived_at: null, aceitaMensagemLivre: true };
    const first = deps({ canal: channel });
    expect((await aplicaAvisoDeProposta(first.d, event())).status).toBe("retry");
    const last = deps({ canal: channel });
    const r = await aplicaAvisoDeProposta(last.d, event({ attempts: 5 }));
    expect(r).toMatchObject({ status: "skipped", detail: "canal_desconectado" });
    expect(last.audita).toHaveBeenCalledWith(expect.objectContaining({ action: "proposal.aviso_whatsapp_falhou" }));
  });

  it("channel PAUSADO by the operador: nãthe envia, nãthe tenta of novo and audita the failure (#2318)", async () => {
    const channel = { id: "canal-1", status: "WORKING", archived_at: null, aceitaMensagemLivre: true, desativado: true };
    const { d, envia: sends, audita: audit } = deps({ canal: channel });
    expect(await aplicaAvisoDeProposta(d, event())).toMatchObject({ status: "skipped", detail: "canal_desativado" });
    expect(sends).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "proposal.aviso_whatsapp_falhou" }));
  });

  it("espaçamento anti-bloqueio: tenta of novo when the pacing libera", async () => {
    const releasesAt = new Date("2026-09-26T12:00:07.000Z");
    const { d, envia: sends } = deps({ pacing: { liberado: false, motivo: "espacamento", liberaEm: releasesAt } });
    expect(await aplicaAvisoDeProposta(d, event())).toMatchObject({ status: "retry", retry_at: releasesAt.toISOString() });
    expect(sends).not.toHaveBeenCalled();
  });

  it("envio recusado: tenta of novo; in the 3ª desiste and audita", async () => {
    expect((await aplicaAvisoDeProposta(deps({ enviaFalha: true }).d, event())).status).toBe("retry");
    const last = deps({ enviaFalha: true });
    expect((await aplicaAvisoDeProposta(last.d, event({ attempts: 2 }))).status).toBe("skipped");
    expect(last.audita).toHaveBeenCalledWith(expect.objectContaining({ action: "proposal.aviso_whatsapp_falhou" }));
  });

  it("the WhatsApp of the responsável é the número conectado of the organizaçãthe: nãthe envia and audita (#3803)", async () => {
    const SALESPERSON = "11111111-1111-4111-8111-111111111111";
    const { d, envia: sends, audita: audit, destinoEhDaPropriaOrganizacao: destinationIsOfOwnOrganization } = deps({
      config: {
        organization_id: "org-1",
        channel_session_id: "canal-1",
        telefone_destino: "+5511999990000",
        destino_jid: null,
        ligado: true,
        destino_modo: "responsavel",
      },
      mundo: {
        conversa: { assigned_to_user_id: SALESPERSON, assignee_kind: "human" },
        negocio: null,
        contato: null,
        whatsapps: new Map([[SALESPERSON, "+5531988887777"]]),
      },
      conectados: ["5531988887777"],
    });
    expect(await aplicaAvisoDeProposta(d, event())).toMatchObject({
      status: "skipped",
      detail: "destino_da_propria_organizacao",
    });

    expect(destinationIsOfOwnOrganization).toHaveBeenCalledWith("org-1", "+5531988887777");
    expect(sends).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "proposal.aviso_whatsapp_falhou",
        metadata: expect.objectContaining({ codigo: "destino_da_propria_organizacao" }),
      }),
    );
  });

  it("the número fixo virou conexãthe ativa after of configurado: também nãthe envia", async () => {
    const { d, envia: sends } = deps({ conectados: ["5511999990000"] });
    expect((await aplicaAvisoDeProposta(d, event())).detail).toBe("destino_da_propria_organizacao");
    expect(sends).not.toHaveBeenCalled();
  });

  it("instalaçãthe without endereçthe público: nãthe envia link that nãthe abre", async () => {
    const { d, envia: sends } = deps({ urlPublica: "http://localhost:3000" });
    expect((await aplicaAvisoDeProposta(d, event())).detail).toBe("sem_endereco_publico");
    expect(sends).not.toHaveBeenCalled();
  });
});
