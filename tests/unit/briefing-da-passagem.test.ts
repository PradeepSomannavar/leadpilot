import { describe, expect, it } from "vitest";

import { buildHandoffSummary } from "@/lib/agent-engine/agent/human-handoff";
import type { DeclaracaoDoTurno } from "@/lib/agent-engine/agent/declaracao";
import {
  PISO_DO_BRIEFING,
  montarBriefingDaPassagem,
  type EntradaDoBriefing,
} from "@/lib/escalacao/briefing-da-passagem";
import { corpoCurtoDoAviso, MARCA_DO_JEV } from "@/lib/escalacao/passagem";
import { traduzir } from "@/lib/i18n/dicionario";

const DECLARACAO: DeclaracaoDoTurno = {
  intencoes: [{ o_que: "quer remarcar para a semana que vem", evidencia: "não vou poder terça" }],
  promessas: [{ o_que: "confirmar o novo horário", prazo: "2026-08-07T14:00:00Z" }],
  nada_a_declarar: false,
};

const CHECKPOINT = {
  commitments: ["enviar orçamento"],
  objections: ["achou caro"],
  next_action: "ligar amanhã",
  rolling_summary: "conversa em andamento",
  declaracao: DECLARACAO,
};

/** A entrada mínima: nenhum campo preenchido. */
const VAZIA: EntradaDoBriefing = { checkpoint: null };

describe("montarBriefingDaPassagem — o texto que quem assume vai ler", () => {
  it("a ordem dos blocos é a declarada: motivo, pedido, tentativas, fala do cliente, checkpoint", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: CHECKPOINT,
      motivo: { codigo: "requested_human" },
      declaradoPeloModelo: {
        cliente_quer: "quer falar com alguém sobre a cobrança duplicada",
        tentativas: [{ o_que: "expliquei a cobrança", desfecho: "não aceitou" }],
      },
      pendentesDoCliente: ["isso está errado, quero falar com uma pessoa"],
    });

    const pos = (t: string): number => {
      const i = b.body.indexOf(t);
      expect(i, `bloco ausente do briefing: ${t}`).toBeGreaterThan(-1);
      return i;
    };

    // A ordem não é gosto: quem assume lê de cima para baixo e a primeira linha
    // decide se ele responde ou encaminha. O motivo vem antes de tudo.
    expect(pos("Why the AI handed it over:")).toBeLessThan(pos("What the customer wants"));
    expect(pos("What the customer wants")).toBeLessThan(pos("What the AI already tried:"));
    expect(pos("What the AI already tried:")).toBeLessThan(pos("their own words"));
    expect(pos("their own words")).toBeLessThan(pos("Commitments:"));
    expect(pos("quer remarcar")).toBeLessThan(pos("Commitments:"));
  });

  it("o motivo aparece como FRASE em português, nunca como código do banco", () => {
    const b = montarBriefingDaPassagem({ checkpoint: null, motivo: { codigo: "low_sentiment" } });
    expect(b.body).toContain("Why the AI handed it over:");
    // O código cru na tela de quem atende é o identificador do banco no rosto de
    // quem opera — e `low_sentiment` não diz nada a ninguém.
    expect(b.body).not.toContain("low_sentiment");
  });

  it("as tentativas viram lista NUMERADA, com o desfecho colado", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: {
        tentativas: [
          { o_que: "mandei a segunda via", desfecho: "o link não abriu" },
          { o_que: "ofereci pagar no cartão" },
        ],
      },
    });
    expect(b.body).toContain("1) mandei a segunda via — o link não abriu");
    // A segunda não tem desfecho: sai inteira e SEM travessão órfão, pela mesma
    // razão que `(até null)` não pode aparecer na promessa sem prazo.
    expect(b.body).toContain("2) ofereci pagar no cartão");
    expect(b.body).not.toContain("2) ofereci pagar no cartão —");
    expect(b.tentativas).toHaveLength(2);
  });

  it("sem tentativas, o cabeçalho NÃO é impresso — nada de seção órfã", () => {
    const b = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    expect(b.body).not.toContain("What the AI already tried:");
    expect(b.tentativas).toEqual([]);
  });

  it("a palavra do cliente sai LITERAL, entre aspas e rotulada", () => {
    // O caso que a sabotagem prevista tem de derrubar: trocar a citação pela
    // paráfrase do modelo. As duas frases abaixo são diferentes de propósito.
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: { cliente_quer: "o cliente quer cancelar o plano" },
      pendentesDoCliente: ["cancela essa porcaria agora", "já pedi isso semana passada"],
    });
    expect(b.body).toContain('"cancela essa porcaria agora"');
    expect(b.body).toContain('"já pedi isso semana passada"');
    expect(b.body).toContain("The customer's latest messages (their own words):");
    // E a paráfrase da IA continua lá, com o rótulo DELA — o que se separa é a
    // autoria, não o conteúdo.
    expect(b.body).toContain("o cliente quer cancelar o plano");
    expect(b.body).toMatch(/What the customer wants \(according to the AI — check it\):/u);
  });

  it("`notes` guarda a fala do cliente, NUNCA o que a IA entendeu", () => {
    // A coluna `notes` é a citação; `title` é a leitura da IA. Trocar uma pela
    // outra faz a tela mostrar como palavra do cliente algo que ele não disse.
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: { cliente_quer: "o cliente quer cancelar o plano" },
      pendentesDoCliente: ["cancela essa porcaria agora"],
    });
    expect(b.notes).toBe("cancela essa porcaria agora");
    expect(b.title).toBe("o cliente quer cancelar o plano");
  });

  it("sem fala pendente, `notes` é null e o bloco não aparece", () => {
    const b = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    expect(b.notes).toBeNull();
    expect(b.body).not.toContain("their own words");
  });

  it("o `title` não repete o que a declaração já diz, e cai para ela quando o modelo cala", () => {
    const b = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    expect(b.title).toBe("quer remarcar para a semana que vem");
    expect(b.body.match(/quer remarcar para a semana que vem/gu)).toHaveLength(1);
  });

  it("veio de um caso: título, bloqueio e a razão de quem escalou entram no fim", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      motivo: { codigo: "caso_escalado" },
      caso: {
        titulo: "Desconto acima da política",
        summary: "O cliente pede 20%",
        blocker: "A política permite 10%",
        razaoHumana: "não consigo aprovar isso sozinho",
      },
    });
    expect(b.body).toContain("Case: Desconto acima da política");
    expect(b.body).toContain("O cliente pede 20%");
    expect(b.body).toContain("Blocker: A política permite 10%");
    expect(b.body).toContain("The person who escalated wrote:");
    expect(b.body).toContain("não consigo aprovar isso sozinho");
    // O texto de quem escalou é livre e vai para a coluna `content` — é dado, e
    // por isso não é o `title` nem o `notes`.
    expect(b.content).toBe("não consigo aprovar isso sozinho");
  });

  it("`content` tem precedência declarada: o texto de quem passou vence o do caso", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      motivo: { codigo: "caso_escalado", texto: "o cliente ficou bravo comigo" },
      caso: { titulo: "T", summary: "S", blocker: "B", razaoHumana: "razão do caso" },
    });
    expect(b.content).toBe("o cliente ficou bravo comigo");
    // E os dois textos aparecem no corpo, cada um com o SEU rótulo: o que se
    // separa é a autoria.
    expect(b.body).toContain("o cliente ficou bravo comigo");
    expect(b.body).toContain("razão do caso");
  });

  it("entrada toda vazia devolve o PISO, nunca string vazia", () => {
    const b = montarBriefingDaPassagem(VAZIA);
    expect(b.body).toBe(PISO_DO_BRIEFING);
    expect(b.body.length).toBeGreaterThan(0);
    expect(b.title).toBeNull();
    expect(b.notes).toBeNull();
    expect(b.content).toBeNull();
    expect(b.tentativas).toEqual([]);
  });

  it("tentativa sem texto é descartada — lista vazia não vira cabeçalho órfão", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: { tentativas: [{ o_que: "   " }, { o_que: "", desfecho: "x" }] },
    });
    expect(b.tentativas).toEqual([]);
    expect(b.body).not.toContain("What the AI already tried:");
    expect(b.body).toBe(PISO_DO_BRIEFING);
  });

  it("a função é PURA: a mesma entrada devolve o mesmo texto, e a entrada não é mutada", () => {
    const entrada: EntradaDoBriefing = {
      checkpoint: CHECKPOINT,
      motivo: { codigo: "requested_human" },
      pendentesDoCliente: ["oi"],
    };
    const congelado = JSON.stringify(entrada);
    const a = montarBriefingDaPassagem(entrada);
    const b = montarBriefingDaPassagem(entrada);
    expect(a).toEqual(b);
    expect(JSON.stringify(entrada), "a montagem mexeu na entrada").toBe(congelado);
  });
});

describe("buildHandoffSummary — o adaptador não muda o caminho que já existia", () => {
  it("com só o checkpoint, o texto não ganha nenhum bloco novo", () => {
    const resumo = buildHandoffSummary(CHECKPOINT);
    expect(resumo).toContain("conversa em andamento");
    expect(resumo).toContain("Commitments: enviar orçamento");
    expect(resumo).not.toContain("Why the AI handed it over:");
    expect(resumo).not.toContain("their own words");
    expect(resumo).not.toContain("What the AI already tried:");
  });

  it("sem checkpoint, devolve o mesmo piso de sempre", () => {
    expect(buildHandoffSummary(null)).toBe(PISO_DO_BRIEFING);
    expect(PISO_DO_BRIEFING).toContain("No running summary yet (recent conversation) — open the conversation in the CRM for the full context.");
  });

  it("o adaptador é a MESMA montagem — não há um segundo formato escondido", () => {
    expect(buildHandoffSummary(CHECKPOINT)).toBe(
      montarBriefingDaPassagem({ checkpoint: CHECKPOINT }).body,
    );
  });
});

describe("D11 — a equipe sabe quando foi o Jev que percebeu a irritação", () => {
  const comJev = { codigo: "low_sentiment" as const, percebidoPeloJev: true };

  it("o resumo da passagem e o aviso da Central ganham a marca", () => {
    expect(montarBriefingDaPassagem({ checkpoint: null, motivo: comJev }).body).toContain(
      `The client showed irritation in the conversation ${MARCA_DO_JEV}`,
    );
    expect(corpoCurtoDoAviso({ motivoCodigo: "low_sentiment", percebidoPeloJev: true }, (t) => t)).toContain(
      `The client showed irritation in the conversation ${MARCA_DO_JEV}`,
    );
  });

  it("sem o Jev, a frase fica exatamente como era (controle)", () => {
    const b = montarBriefingDaPassagem({ checkpoint: null, motivo: { codigo: "low_sentiment" } });
    expect(b.body).not.toContain("Jev");
    expect(corpoCurtoDoAviso({ motivoCodigo: "low_sentiment" }, (t) => t)).not.toContain("Jev");
  });

});

describe("campos coletados — o dado determinístico que um fluxo recolheu", () => {
  it("sem campos: o corpo é BYTE A BYTE o de antes (o caminho legado não muda)", () => {
    const sem = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    const comVazio = montarBriefingDaPassagem({
      checkpoint: CHECKPOINT,
      motivo: { codigo: "requested_human" },
      camposColetados: {},
    });
    expect(comVazio.body).toBe(sem.body);
  });

  it("com campos: rótulo de verificação, um campo por linha, e o bloco vem ANTES do checkpoint", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: CHECKPOINT,
      camposColetados: { nome: "Maria", exame: "Hemograma" },
    });
    expect(b.body).toContain("Data collected automatically (check before using):");
    expect(b.body).toContain("• nome: Maria");
    expect(b.body).toContain("• exame: Hemograma");
    expect(b.body).toContain("Accumulated context");
    expect(b.body.indexOf("Data collected automatically")).toBeLessThan(b.body.indexOf("Accumulated context"));
  });

  it("sem título de outro lugar, os rótulos dos campos identificam o cartão na lista", () => {
    const b = montarBriefingDaPassagem({ checkpoint: null, camposColetados: { nome: "Maria", exame: "Hemograma" } });
    expect(b.title).toBe("Collected data: nome, exame");
  });

  it("campo em branco é descartado; valor aparado no teto (o cartão não vira página)", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      camposColetados: { "  ": "x", vazio: "   ", ok: "  valor  " },
    });
    expect(b.body).toContain("• ok: valor");
    expect(b.body).not.toContain("vazio");
    const grande = montarBriefingDaPassagem({ checkpoint: null, camposColetados: { k: "x".repeat(1000) } });
    expect((grande.body.split("• k: ")[1] ?? "").length).toBe(400);
  });

  it("mais de 12 campos: só os 12 primeiros entram", () => {
    const campos: Record<string, string> = {};
    for (let i = 0; i < 15; i++) campos[`c${i}`] = "v";
    const b = montarBriefingDaPassagem({ checkpoint: null, camposColetados: campos });
    expect(b.body).toContain("• c11: v");
    expect(b.body).not.toContain("• c12: v");
  });
});
