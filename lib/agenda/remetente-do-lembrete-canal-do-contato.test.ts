import { describe, expect, it } from "vitest";

import {
  PROVIDERS_DE_MENSAGEM,
  PROVIDERS_DE_TELEFONE,
  transportaMensagem,
} from "@/lib/channels/capabilities";

import { canalAceitaTextoLivreAgora } from "@/lib/channels/janela";

import { decidirRemetenteDoLembrete, type CanalDoLembrete } from "./remetente-do-lembrete";

const agora = new Date("2026-10-29T12:00:00Z");
const ha10min = new Date("2026-10-29T11:50:00Z").toISOString();

const PROVIDERS_QUE_ALCANCAM_O_APARELHO: readonly string[] = PROVIDERS_DE_TELEFONE;

/** O canal do destino por TELEFONE: o endereço do contato é um número. */
const PROVIDER_DE_APARELHO = PROVIDERS_DE_TELEFONE[0] as string;

/** O canal SOCIAL: entrega mensagem, mas o endereço de lá não é um telefone. */
const PROVIDER_SOCIAL = PROVIDERS_DE_MENSAGEM.find(
  (p) => !PROVIDERS_QUE_ALCANCAM_O_APARELHO.includes(p),
) as string;

function canal(id: string, provider: string): CanalDoLembrete {
  return {
    id,
    provider,
    status: "WORKING",
    archived_at: null,
    metadata: null,
    lastInboundAt: ha10min,
  };
}

const doTelefone = canal("c-telefone", PROVIDER_DE_APARELHO);
const social = canal("c-social", PROVIDER_SOCIAL);

describe("lembrete escolhe o canal do contato (#2594)", () => {
  it("a matriz oferece um canal de telefone e um social, os dois elegíveis (guarda do cenário)", () => {
    expect(PROVIDERS_QUE_ALCANCAM_O_APARELHO).toContain(doTelefone.provider);
    expect(PROVIDERS_QUE_ALCANCAM_O_APARELHO).not.toContain(social.provider);
    expect(transportaMensagem(doTelefone.provider)).toBe(true);
    expect(transportaMensagem(social.provider)).toBe(true);
  });

  it("com telefone, escolhe o canal de telefone (WhatsApp) mesmo com social elegível", () => {
    const r = decidirRemetenteDoLembrete([social, doTelefone], null, agora, "5541999999999");
    expect(r.canal?.id).toBe("c-telefone");
    expect(r.motivo).toBeNull();
  });

  it("sem telefone, escolhe o canal social", () => {
    const r = decidirRemetenteDoLembrete([doTelefone, social], null, agora, null);
    expect(r.canal?.id).toBe("c-social");
  });

  it("sem a informação do telefone, mantém o comportamento anterior (ambíguo)", () => {
    const r = decidirRemetenteDoLembrete([doTelefone, social], null, agora);
    expect(r.canal).toBeNull();
    expect(r.motivo).toBe("remetente_ambiguo");
  });

  it("o vínculo indicado continua sendo autoridade sobre a preferência", () => {
    const r = decidirRemetenteDoLembrete([social, doTelefone], "c-social", agora, "5541999999999");
    expect(r.canal?.id).toBe("c-social");
  });

  it("a preferência só desempata ELEGÍVEIS: canal de telefone fora da janela não cala o social que pode", () => {
    const restrito = (PROVIDERS_DE_TELEFONE as readonly string[]).find(
      (p) => !canalAceitaTextoLivreAgora(p, null, agora),
    ) as string;
    expect(restrito).toBeTruthy();
    const fechado = { ...canal("c-telefone", restrito), lastInboundAt: null };
    const r = decidirRemetenteDoLembrete([fechado, social], null, agora, "5541999999999");
    expect(r.canal?.id).toBe("c-social");
  });

  it("canal de telefone desligado não cala o social elegível", () => {
    const desligado = { ...doTelefone, metadata: { disabled: true } };
    const r = decidirRemetenteDoLembrete([desligado, social], null, agora, "5541999999999");
    expect(r.canal?.id).toBe("c-social");
  });
});
