import { describe, expect, it } from "vitest";

import {
  avisoDaMensagemDoNumeroOficial,
  avisoDeEventoMorto,
  DETALHE_TECNICO,
  IA_QUE_NAO_RESPONDEU,
  MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO,
} from "@/lib/event-log/aviso-de-evento-morto";


const IDENTIFIER_TECHNICAL = /\b[a-z][a-z0-9]*(?:[._][a-z0-9]+)+\b/;


const ENGLISH_OF_INFRA = /violates|foreign key|constraint|insert or update|duplicate key|null value|fetch failed|does not exist|timeout|ECONNREFUSED/i;

const CASES = [
  {
    nome: "genérico (mídia)",
    evento: { eventType: "media.persist_requested", tentativas: 5, motivo: "media_persist_v1: fetch failed" },
  },
  {
    nome: "despacho da IA",
    evento: {
      eventType: "ai_agent.dispatch_requested",
      tentativas: 5,
      motivo:
        'insert or update on table "job_queue" violates foreign key constraint "job_queue_contact_id_fkey"',
      efeito: IA_QUE_NAO_RESPONDEU,
    },
  },
];

function parts(bodyLocal: string): { leitura: string; detalhe: string } {
  const i = bodyLocal.indexOf(DETALHE_TECNICO);
  return { leitura: i < 0 ? bodyLocal : bodyLocal.slice(0, i), detalhe: i < 0 ? "" : bodyLocal.slice(i) };
}

describe("dead event warning, for those who read the Central", () => {
  it("the instrument recognizes the technical text (control)", () => {

    expect('O evento "media.persist_requested" falhou').toMatch(IDENTIFIER_TECHNICAL);
    expect("media_persist_v1: fetch failed").toMatch(IDENTIFIER_TECHNICAL);
    expect('insert or update on table "job_queue" violates foreign key').toMatch(ENGLISH_OF_INFRA);
    expect("Um cliente escreveu e a IA não respondeu. Abra o Inbox.").not.toMatch(IDENTIFIER_TECHNICAL);
  });

  for (const { nome: name, evento: event } of CASES) {
    it(`${name}: body starts with no event name or infrastructure English`, () => {
      const { body } = avisoDeEventoMorto(event);
      const { leitura: reading } = parts(body);

      expect(reading.trim().length, "o corpo começa direto no detalhe técnico").toBeGreaterThan(40);
      expect(reading, "nome técnico antes do rótulo").not.toMatch(IDENTIFIER_TECHNICAL);
      expect(reading, "inglês de infraestrutura antes do rótulo").not.toMatch(ENGLISH_OF_INFRA);

      expect(reading).toMatch(/once the cause is fixed, mark it as resolved to be notified again\./);
    });

    it(`${name}: the technical detail is still there, whole and at the end`, () => {
      const { body } = avisoDeEventoMorto(event);
      const { detalhe } = parts(body);

      expect(body.split(DETALHE_TECNICO).length - 1, "o rótulo aparece uma vez").toBe(1);
      expect(detalhe).toContain(event.eventType);
      expect(detalhe).toContain(event.motivo);
      expect(detalhe).toContain(`${event.tentativas} tentativas`);
      expect(body.endsWith(event.motivo), "algo veio depois do detalhe técnico").toBe(true);
    });
  }

  it("the unanswered message does not state a request to leave that she may not have made", () => {


    const { body } = avisoDaMensagemDoNumeroOficial(
      { eventType: "zernio.message", tentativas: 1, motivo: "passou da janela" },
      MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO,
    );

    expect(body).not.toMatch(/sair da lista|respeitado/i);
    expect(body).toMatch(/The AI won't reply to this message and no deal comes from it:/);
  });

  it.each([
    [0, "no attempt"],
    [1, "1 tentativa"],
    [2, "2 tentativas"],
  ])("the technical detail agrees with the count: %i", (tentativas, expected) => {
    const { body } = avisoDeEventoMorto({ eventType: "media.persist_requested", tentativas, motivo: "x" });

    expect(body).toContain(`media.persist_requested, ${expected}; motivo: x`);
  });
});
