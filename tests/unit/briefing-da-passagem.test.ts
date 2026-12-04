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

const DECLARATION: DeclaracaoDoTurno = {
  intencoes: [{ o_que: "quer remarcar para a semana que vem", evidencia: "não vou poder terça" }],
  promessas: [{ o_que: "confirmar o novo horário", prazo: "2026-08-07T14:00:00Z" }],
  nada_a_declarar: false,
};

const CHECKPOINT = {
  commitments: ["enviar orçamento"],
  objections: ["achou caro"],
  next_action: "ligar amanhã",
  rolling_summary: "conversa em andamento",
  declaracao: DECLARATION,
};


const EMPTY: EntradaDoBriefing = { checkpoint: null };

describe("assembleBriefingDaPassagem — the text that whoever assumes will read", () => {
  it("the order of the blocks is as declared: reason, request, attempts, customer speech, checkpoint", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: CHECKPOINT,
      motivo: { codigo: "requested_human" },
      declaradoPeloModelo: {
        cliente_quer: "quer falar com alguém sobre a cobrança duplicada",
        tentativas: [{ o_que: "expliquei a cobrança", desfecho: "não aceitou" }],
      },
      pendentesDoCliente: ["isso está errado, quero falar com uma pessoa"],
    });

    const post = (t: string): number => {
      const i = b.body.indexOf(t);
      expect(i, `bloco ausente do briefing: ${t}`).toBeGreaterThan(-1);
      return i;
    };



    expect(post("Why the AI handed it over:")).toBeLessThan(post("What the customer wants"));
    expect(post("What the customer wants")).toBeLessThan(post("What the AI already tried:"));
    expect(post("What the AI already tried:")).toBeLessThan(post("their own words"));
    expect(post("their own words")).toBeLessThan(post("Commitments:"));
    expect(post("quer remarcar")).toBeLessThan(post("Commitments:"));
  });

  it("the reason appears as a PHRASE in Portuguese, never as a bank code", () => {
    const b = montarBriefingDaPassagem({ checkpoint: null, motivo: { codigo: "low_sentiment" } });
    expect(b.body).toContain("Why the AI handed it over:");


    expect(b.body).not.toContain("low_sentiment");
  });

  it("the attempts become a NUMBERED list, with the outcome glued", () => {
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


    expect(b.body).toContain("2) ofereci pagar no cartão");
    expect(b.body).not.toContain("2) ofereci pagar no cartão —");
    expect(b.tentativas).toHaveLength(2);
  });

  it("no attempts, header is NOT printed — no orphan section", () => {
    const b = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    expect(b.body).not.toContain("What the AI already tried:");
    expect(b.tentativas).toEqual([]);
  });

  it("the customer's word comes out LITERAL, in quotation marks and labeled", () => {


    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: { cliente_quer: "o cliente quer cancelar o plano" },
      pendentesDoCliente: ["cancela essa porcaria agora", "já pedi isso semana passada"],
    });
    expect(b.body).toContain('"cancela essa porcaria agora"');
    expect(b.body).toContain('"já pedi isso semana passada"');
    expect(b.body).toContain("The customer's latest messages (their own words):");


    expect(b.body).toContain("o cliente quer cancelar o plano");
    expect(b.body).toMatch(/What the customer wants \(according to the AI — check it\):/u);
  });

  it("`notes` keeps the customer's speech, NEVER what the AI understood", () => {


    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: { cliente_quer: "o cliente quer cancelar o plano" },
      pendentesDoCliente: ["cancela essa porcaria agora"],
    });
    expect(b.notes).toBe("cancela essa porcaria agora");
    expect(b.title).toBe("o cliente quer cancelar o plano");
  });

  it("no pending speech, `notes` is null and the block does not appear", () => {
    const b = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    expect(b.notes).toBeNull();
    expect(b.body).not.toContain("their own words");
  });

  it("`title` does not repeat what the statement already says, and falls back to it when the model is silent", () => {
    const b = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    expect(b.title).toBe("quer remarcar para a semana que vem");
    expect(b.body.match(/quer remarcar para a semana que vem/gu)).toHaveLength(1);
  });

  it("came from a case: title, block and the reason for who climbed come at the end", () => {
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


    expect(b.content).toBe("não consigo aprovar isso sozinho");
  });

  it("`content` has declared precedence: the text of the person who passed wins the text of the case", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      motivo: { codigo: "caso_escalado", texto: "o cliente ficou bravo comigo" },
      caso: { titulo: "T", summary: "S", blocker: "B", razaoHumana: "razão do caso" },
    });
    expect(b.content).toBe("o cliente ficou bravo comigo");


    expect(b.body).toContain("o cliente ficou bravo comigo");
    expect(b.body).toContain("razão do caso");
  });

  it("all empty input returns PISO, never empty string", () => {
    const b = montarBriefingDaPassagem(EMPTY);
    expect(b.body).toBe(PISO_DO_BRIEFING);
    expect(b.body.length).toBeGreaterThan(0);
    expect(b.title).toBeNull();
    expect(b.notes).toBeNull();
    expect(b.content).toBeNull();
    expect(b.tentativas).toEqual([]);
  });

  it("attempt without text is discarded — empty list does not become an orphan header", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      declaradoPeloModelo: { tentativas: [{ o_que: "   " }, { o_que: "", desfecho: "x" }] },
    });
    expect(b.tentativas).toEqual([]);
    expect(b.body).not.toContain("What the AI already tried:");
    expect(b.body).toBe(PISO_DO_BRIEFING);
  });

  it("the function is PURE: the same input returns the same text, and the input is not mutated", () => {
    const entry: EntradaDoBriefing = {
      checkpoint: CHECKPOINT,
      motivo: { codigo: "requested_human" },
      pendentesDoCliente: ["oi"],
    };
    const frozen = JSON.stringify(entry);
    const a = montarBriefingDaPassagem(entry);
    const b = montarBriefingDaPassagem(entry);
    expect(a).toEqual(b);
    expect(JSON.stringify(entry), "a montagem mexeu na entrada").toBe(frozen);
  });
});

describe("buildHandoffSummary — the adapter does not change the path that already existed", () => {
  it("with just the checkpoint, the text does not gain any new blocks", () => {
    const summary = buildHandoffSummary(CHECKPOINT);
    expect(summary).toContain("conversa em andamento");
    expect(summary).toContain("Commitments: enviar orçamento");
    expect(summary).not.toContain("Why the AI handed it over:");
    expect(summary).not.toContain("their own words");
    expect(summary).not.toContain("What the AI already tried:");
  });

  it("without checkpoint, returns the same floor as always", () => {
    expect(buildHandoffSummary(null)).toBe(PISO_DO_BRIEFING);
    expect(PISO_DO_BRIEFING).toContain("No running summary yet (recent conversation) — open the conversation in the CRM for the full context.");
  });

  it("the adapter is the SAME assembly — there is no hidden second format", () => {
    expect(buildHandoffSummary(CHECKPOINT)).toBe(
      montarBriefingDaPassagem({ checkpoint: CHECKPOINT }).body,
    );
  });
});

describe("D11 — the team knows when Jev noticed the irritation", () => {
  const withJev = { codigo: "low_sentiment" as const, percebidoPeloJev: true };

  it("the ticket summary and the Central notice receive the mark", () => {
    expect(montarBriefingDaPassagem({ checkpoint: null, motivo: withJev }).body).toContain(
      `The client showed irritation in the conversation ${MARCA_DO_JEV}`,
    );
    expect(corpoCurtoDoAviso({ motivoCodigo: "low_sentiment", percebidoPeloJev: true }, (t) => t)).toContain(
      `The client showed irritation in the conversation ${MARCA_DO_JEV}`,
    );
  });

  it("Without Jev, the sentence remains exactly as it was (control)", () => {
    const b = montarBriefingDaPassagem({ checkpoint: null, motivo: { codigo: "low_sentiment" } });
    expect(b.body).not.toContain("Jev");
    expect(corpoCurtoDoAviso({ motivoCodigo: "low_sentiment" }, (t) => t)).not.toContain("Jev");
  });

});

describe("collected fields — the deterministic data that a flow has collected", () => {
  it("no fields: body is BYTE A BYTE as before (legacy path doesn't change)", () => {
    const without = montarBriefingDaPassagem({ checkpoint: CHECKPOINT, motivo: { codigo: "requested_human" } });
    const withEmpty = montarBriefingDaPassagem({
      checkpoint: CHECKPOINT,
      motivo: { codigo: "requested_human" },
      camposColetados: {},
    });
    expect(withEmpty.body).toBe(without.body);
  });

  it("with fields: check label, one field per line, and the block comes BEFORE the checkpoint", () => {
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

  it("untitled from elsewhere, field labels identify the card in the list", () => {
    const b = montarBriefingDaPassagem({ checkpoint: null, camposColetados: { nome: "Maria", exame: "Hemograma" } });
    expect(b.title).toBe("Collected data: nome, exame");
  });

  it("blank field is discarded; value trimmed in the ceiling (the card does not turn into a page)", () => {
    const b = montarBriefingDaPassagem({
      checkpoint: null,
      camposColetados: { "  ": "x", vazio: "   ", ok: "  valor  " },
    });
    expect(b.body).toContain("• ok: valor");
    expect(b.body).not.toContain("vazio");
    const large = montarBriefingDaPassagem({ checkpoint: null, camposColetados: { k: "x".repeat(1000) } });
    expect((large.body.split("• k: ")[1] ?? "").length).toBe(400);
  });

  it("more than 12 fields: only the first 12 enter", () => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < 15; i++) fields[`c${i}`] = "v";
    const b = montarBriefingDaPassagem({ checkpoint: null, camposColetados: fields });
    expect(b.body).toContain("• c11: v");
    expect(b.body).not.toContain("• c12: v");
  });
});
