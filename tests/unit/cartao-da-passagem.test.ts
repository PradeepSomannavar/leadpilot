import { describe, expect, it } from "vitest";

import {
  montarCartoesDaPassagem,
  type PassagemDaConversa,
  type QuemOlha,
} from "@/lib/escalacao/cartao-da-passagem";
import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";
import {
  FRASE_DO_MOTIVO,
  FRASE_DO_MOTIVO_DO_AVISO,
  MOTIVO_PERCEBIDO_PELO_JEV,
  MOTIVOS_DA_PASSAGEM,
  PISO_DO_BRIEFING,
} from "@/lib/escalacao/passagem";
import { ROTULO_DE_ANONIMIZADO } from "@/lib/escalacao/texto-do-aviso";

const NOW = "2026-09-18T12:00:00.000Z";

function handoff(over: Partial<PassagemDaConversa> = {}): PassagemDaConversa {
  return {
    id: "p1",
    origem: "pedido_explicito",
    motivo_codigo: "requested_human",
    title: "15% de desconto no plano anual",
    body: "Cliente de 200 unidades, comparando com concorrente.",
    notes: "então me passa pra uma pessoa",
    content: null,
    tentativas: [
      { o_que: "Buscou a política de desconto", desfecho: "só vai a 10%" },
      { o_que: "Ofereceu 10% + 2 meses", desfecho: "recusado" },
    ],
    cliente_avisado: true,
    aviso_motivo_codigo: null,
    caso_id: null,
    criado_em: NOW,
    reconhecido_em: null,
    reconhecido_por: null,
    reconhecido_por_nome: null,
    ...over,
  };
}

const NOBODY_SERVES: QuemOlha = { usuarioId: "u-eu", donoId: null, donoNome: null };

describe("ticket card — the status of the episode", () => {
  it("EMPTY CONTROL: empty list returns empty list, not a blank card", () => {


    expect(montarCartoesDaPassagem([], NOBODY_SERVES)).toEqual([]);
  });

  it("unrecognized passage is OPEN, highlighted, with the invitation to take", () => {
    const c = montarCartoesDaPassagem([handoff()], NOBODY_SERVES)[0]!;
    expect(c.estado).toBe("aberta");
    expect(c.recolhido).toBe(false);
    expect(c.acao.tipo).toBe("assumir_e_responder");
  });

  it("ticket with owner is RECOGNIZED, without invitation, and names who took over", () => {
    const c = montarCartoesDaPassagem(
      [
        handoff({
          reconhecido_em: NOW,
          reconhecido_por: "u-joana",
          reconhecido_por_nome: "Joana",
        }),
      ],
      { usuarioId: "u-eu", donoId: "u-joana", donoNome: "Joana" },
    )[0]!;
    expect(c.estado).toBe("reconhecida");
    expect(c.assumidaPor).toBe("Joana");
    expect(c.acao.tipo).toBe("nenhuma");
  });

  it("recognized WITHOUT owner is returned to automatic — the episode closed and no one took over", () => {
    const c = montarCartoesDaPassagem(
      [handoff({ reconhecido_em: NOW, reconhecido_por: null })],
      NOBODY_SERVES,
    )[0]!;
    expect(c.estado).toBe("devolvida");
    expect(c.assumidaPor).toBeNull();
    expect(c.acao.tipo).toBe("nenhuma");
  });
});

describe("ticket card — what it shows", () => {
  it("the reason is in PORTUGUESE, and the bank code does not appear anywhere", () => {
    const c = montarCartoesDaPassagem([handoff({ motivo_codigo: "low_sentiment" })], NOBODY_SERVES)[0]!;
    expect(c.motivo).toBe(FRASE_DO_MOTIVO.low_sentiment);
    expect(JSON.stringify(c)).not.toContain("low_sentiment");
  });

  it("the summary that is PISO disappears — orphaned header is noise", () => {
    const c = montarCartoesDaPassagem([handoff({ body: PISO_DO_BRIEFING })], NOBODY_SERVES)[0]!;
    expect(c.resumo).toBeNull();
    expect(c.semContexto).toBe(true);
  });

  it("real summary remains, and `semContexto` is false", () => {
    const c = montarCartoesDaPassagem([handoff()], NOBODY_SERVES)[0]!;
    expect(c.resumo).toBe("Cliente de 200 unidades, comparando com concorrente.");
    expect(c.semContexto).toBe(false);
  });

  it("the customer's speech and what he wants arrive separately — one is a quote, the other is the AI's conclusion", () => {
    const c = montarCartoesDaPassagem([handoff()], NOBODY_SERVES)[0]!;
    expect(c.falaDoCliente).toBe("então me passa pra uma pessoa");
    expect(c.clienteQuer).toBe("15% de desconto no plano anual");
  });

  it("blank text becomes `null`, never empty string", () => {

    const c = montarCartoesDaPassagem(
      [handoff({ title: "   ", notes: "", content: "\n" })],
      NOBODY_SERVES,
    )[0]!;
    expect(c.clienteQuer).toBeNull();
    expect(c.falaDoCliente).toBeNull();
    expect(c.textoDeQuemPassou).toBeNull();
  });

  it("the attempts become a list, in the order in which the AI declared them", () => {
    const c = montarCartoesDaPassagem([handoff()], NOBODY_SERVES)[0]!;
    expect(c.tentativas.map((t) => t.o_que)).toEqual([
      "Buscou a política de desconto",
      "Ofereceu 10% + 2 meses",
    ]);
  });

  it("attempt outside the schema is DISCARDED, and the rest of the card survives", () => {
    const c = montarCartoesDaPassagem(
      [handoff({ tentativas: [{ o_que: "válida" }, { nada: "disso" }] as never })],
      NOBODY_SERVES,
    )[0]!;
    expect(c.tentativas.map((t) => t.o_que)).toEqual(["válida"]);
    expect(c.motivo).toBe(FRASE_DO_MOTIVO.requested_human);
  });
});

describe("ticket card — irritation perceived by Jev (D11)", () => {
  it("the highlighted reason says it was Jev, based on the summary that the briefing recorded", () => {
    const body = montarBriefingDaPassagem({
      checkpoint: null,
      motivo: { codigo: "low_sentiment", percebidoPeloJev: true },
    }).body;
    const c = montarCartoesDaPassagem([handoff({ motivo_codigo: "low_sentiment", body })], NOBODY_SERVES)[0]!;
    expect(c.motivo).toBe(FRASE_DO_MOTIVO.low_sentiment);
    expect(c.percebidoPeloJev).toBe(true);
  });

  it("control: the same irritation measured by AI as always does not earn the mark", () => {
    const body = montarBriefingDaPassagem({ checkpoint: null, motivo: { codigo: "low_sentiment" } }).body;
    const c = montarCartoesDaPassagem([handoff({ motivo_codigo: "low_sentiment", body })], NOBODY_SERVES)[0]!;
    expect(c.percebidoPeloJev).toBe(false);
  });

  it("anonymized contact: not even the brand survives", () => {
    const c = montarCartoesDaPassagem(
      [handoff({ motivo_codigo: "low_sentiment", body: `${ROTULO_DE_ANONIMIZADO} ${MOTIVO_PERCEBIDO_PELO_JEV}` })],
      NOBODY_SERVES,
    )[0]!;
    expect(c.percebidoPeloJev).toBe(false);
  });
});

describe("ticket card — does the customer know that someone is coming?", () => {
  it("warned: the line states, and there is no reason to explain", () => {
    const c = montarCartoesDaPassagem([handoff({ cliente_avisado: true })], NOBODY_SERVES)[0]!;
    expect(c.aviso).toEqual({ avisado: true, frase: null });
  });

  it("NOT warned: the line says why, in Portuguese", () => {
    const c = montarCartoesDaPassagem(
      [handoff({ cliente_avisado: false, aviso_motivo_codigo: "na_fila_canal_fora" })],
      NOBODY_SERVES,
    )[0]!;
    expect(c.aviso).toEqual({
      avisado: false,
      frase: FRASE_DO_MOTIVO_DO_AVISO.na_fila_canal_fora,
    });
  });

  it("no one TRIED to warn is different from tried and failed — and the screen says nothing", () => {


    const c = montarCartoesDaPassagem([handoff({ cliente_avisado: null })], NOBODY_SERVES)[0]!;
    expect(c.aviso).toBeNull();
  });
});

describe("pass card — likely opt-out", () => {
  const optOut = handoff({ motivo_codigo: "suspected_optout", origem: "opt_out_provavel" });

  it("the title changes, and does NOT invite you to respond", () => {
    const c = montarCartoesDaPassagem([optOut], NOBODY_SERVES)[0]!;
    expect(c.optOut).toBe(true);
    expect(c.acao.tipo).toBe("abrir_contato");
    expect(c.titulo).not.toBe(montarCartoesDaPassagem([handoff()], NOBODY_SERVES)[0]!.titulo);
  });

  it("not even with the ownerless conversation does the invitation to respond come back", () => {
    for (const who of [
      NOBODY_SERVES,
      { usuarioId: "u-eu", donoId: "u-eu", donoNome: "Me" },
      { usuarioId: "u-eu", donoId: "u-outro", donoNome: "Other" },
    ] satisfies QuemOlha[]) {
      expect(montarCartoesDaPassagem([optOut], who)[0]!.acao.tipo).not.toBe("assumir_e_responder");
    }
  });
});

describe("ticket card - who is already attending", () => {
  it("the conversation is MINE: nothing to invite, the card is just context", () => {
    const c = montarCartoesDaPassagem([handoff()], {
      usuarioId: "u-eu",
      donoId: "u-eu",
      donoNome: "Me",
    })[0]!;
    expect(c.acao.tipo).toBe("nenhuma");
  });

  it("the conversation is from ANOTHER person: the card says who is answering, instead of remaining silent", () => {
    const c = montarCartoesDaPassagem([handoff()], {
      usuarioId: "u-eu",
      donoId: "u-joana",
      donoNome: "Joana",
    })[0]!;
    expect(c.acao).toEqual({ tipo: "avisa_quem_atende", donoNome: "Joana" });
  });

  it("owner with no name resolved continues saying that THERE IS an owner", () => {


    const c = montarCartoesDaPassagem([handoff()], {
      usuarioId: "u-eu",
      donoId: "u-joana",
      donoNome: null,
    })[0]!;
    expect(c.acao).toEqual({ tipo: "avisa_quem_atende", donoNome: null });
  });
});

describe("ticket card — multiple tickets in the same conversation", () => {
  const three = [
    handoff({ id: "p1", criado_em: "2026-09-16T10:00:00.000Z", reconhecido_em: "2026-09-16T11:00:00.000Z", reconhecido_por: "u-joana" }),
    handoff({ id: "p2", criado_em: "2026-09-17T10:00:00.000Z", reconhecido_em: "2026-09-17T11:00:00.000Z", reconhecido_por: null }),
    handoff({ id: "p3", criado_em: "2026-09-18T10:00:00.000Z" }),
  ];

  it("the most recent one remains open; the previous ones are collected", () => {
    const cards = montarCartoesDaPassagem(three, NOBODY_SERVES);
    expect(cards.map((c) => c.recolhido)).toEqual([true, true, false]);
  });

  it("the order is chronological, even if the route returns out of order", () => {


    const cards = montarCartoesDaPassagem([three[2]!, three[0]!, three[1]!], NOBODY_SERVES);
    expect(cards.map((c) => c.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("only the last one invites you to come forward — three invitations in the same conversation are one invitation", () => {
    const cards = montarCartoesDaPassagem(
      [handoff({ id: "a", criado_em: "2026-09-17T10:00:00.000Z" }), handoff({ id: "b" })],
      NOBODY_SERVES,
    );
    expect(cards.map((c) => c.acao.tipo)).toEqual(["nenhuma", "assumir_e_responder"]);
  });
});

describe("ticket card — the Spanish of the texts that the screen receives by VARIABLE", () => {
  it("features both titles in English for all reasons", () => {
    const titles = new Set(
      MOTIVOS_DA_PASSAGEM.flatMap((reason) =>
        montarCartoesDaPassagem([handoff({ motivo_codigo: reason })], NOBODY_SERVES).map((c) => c.titulo),
      ),
    );
    expect(titles).toEqual(new Set([
      "Why the AI handed this to you",
      "The client may have asked to stop receiving messages",
    ]));
  });
});

describe("ticket card — anonymized contact", () => {
  const anonymous = handoff({
    body: "Cliente Anonimizado #0b1f7a2e",
    title: null,
    notes: null,
    content: null,
    tentativas: [],
  });

  it("the card becomes the label and nothing more", () => {
    const c = montarCartoesDaPassagem([anonymous], NOBODY_SERVES)[0]!;
    expect(c.anonimizada).toBe(true);
    expect(c.resumo).toBeNull();
    expect(c.falaDoCliente).toBeNull();
    expect(c.tentativas).toEqual([]);
    expect(c.aviso).toBeNull();
    expect(c.acao.tipo).toBe("nenhuma");
  });

  it("even with leftover text from a partial waterfall, the card does not display it", () => {
    const c = montarCartoesDaPassagem(
      [{ ...anonymous, notes: "sobra de um clone antigo", title: "sobra" }],
      NOBODY_SERVES,
    )[0]!;
    expect(c.falaDoCliente).toBeNull();
    expect(c.clienteQuer).toBeNull();
  });
});
