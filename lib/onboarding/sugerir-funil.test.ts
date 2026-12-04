import { describe, expect, it, vi } from "vitest";

import {
  escolherPacotePorTexto,
  extrairJson,
  pedidoDeSugestao,
  sugerirFunil,
  type Gerar,
} from "@/lib/onboarding/sugerir-funil";
import { PACOTE_PADRAO } from "@/lib/onboarding/pacotes-de-funil";

const CTX = { nome: "Clínica Bem Viver", oQueFaz: "Atendimento odontológico" };

const BOM = JSON.stringify({
  nome: "Appointments",
  etapas: [
    { nome: "New contact", passo: "new" },
    { nome: "Already replied", passo: "contacted" },
    { nome: "Entendendo o caso", passo: "qualifying" },
    { nome: "Consulta marcada", passo: "won" },
    { nome: "Won't book", passo: "lost" },
  ],
});

const respond = (text: string): Gerar => vi.fn(async () => text);

describe("escolher the pacote by the that the dono escreveu", () => {
  it("reconhece the ramo pelas palavras that ele usaria", () => {
    expect(escolherPacotePorTexto("Consultório odontológico").id).toBe("clinica");
    expect(escolherPacotePorTexto("Sou corretor de imóveis").id).toBe("imobiliaria");
    expect(escolherPacotePorTexto("Agência de arquitetura").id).toBe("servicos");
    expect(escolherPacotePorTexto("Curso online de inglês").id).toBe("curso");
    expect(escolherPacotePorTexto("Loja de roupas").id).toBe("loja");
  });

  it("cai in the genérico when nãthe reconhece — NEVER in nada", () => {
    expect(escolherPacotePorTexto("xyzzy").id).toBe(PACOTE_PADRAO.id);
    expect(escolherPacotePorTexto("").id).toBe(PACOTE_PADRAO.id);
  });

  it("nãthe if importa with acento nem caixa", () => {

    expect(escolherPacotePorTexto("CLINICA DE ESTETICA").id).toBe("clinica");
    expect(escolherPacotePorTexto("clinica").id).toBe("clinica");
  });
});

describe("the pedido", () => {
  it("leva the exemplo of the ramo, nãthe the descriçãthe of the formato in prosa", () => {

    const { prompt } = pedidoDeSugestao(CTX, escolherPacotePorTexto("clínica"));
    expect(prompt).toContain("Appointment booked");
    expect(prompt).toContain("Clínica Bem Viver");
    expect(prompt).toContain("Atendimento odontológico");
  });

  it("manda nãthe copiar the exemplo", () => {


    const { prompt } = pedidoDeSugestao(CTX, escolherPacotePorTexto("clínica"));
    expect(prompt).toMatch(/Format example \(it's from another business — don't copy the names, adapt them to "/i);
  });

  it("proíbe explicitamente the língua of manual of vendas", () => {
    const { system } = pedidoDeSugestao(CTX, PACOTE_PADRAO);
    expect(system).toMatch(/MQL/);
  });
});

describe("achar the JSON in the meio of the resposta", () => {
  it("aceita the objeto limpo", () => {
    expect(extrairJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("aceita cercado of crases and of prosa", () => {

    expect(extrairJson('Claro! Aqui está:\n```json\n{"a":1}\n```\nEspero ter ajudado.')).toEqual({
      a: 1,
    });
  });

  it("returns null when nãthe há objeto none", () => {
    expect(extrairJson("Desculpe, não posso ajudar com isso.")).toBeNull();
    expect(extrairJson("")).toBeNull();
    expect(extrairJson("{quebrado")).toBeNull();
  });
});

describe("sugerir", () => {
  it("usa the proposta of the IA when ela serve", async () => {
    const s = await sugerirFunil(CTX, respond(BOM));
    expect(s.origem).toBe("ia");
    expect(s.origem === "ia" && s.proposta.nome).toBe("Appointments");
  });

  it("cai in the pacote of the RAMO when the model nãthe responde JSON", async () => {


    const s = await sugerirFunil(CTX, respond("Desculpe, não entendi."));
    expect(s.origem).toBe("pacote");
    expect(s.origem === "pacote" && s.pacote.id).toBe("clinica");
    expect(s.origem === "pacote" && s.porque).toBeTruthy();
  });

  it("cai in the pacote when the IA returns the quadro without where fechar negócio", async () => {
    const withoutWon = JSON.stringify({
      nome: "Coisas",
      etapas: [
        { nome: "A", passo: "new" },
        { nome: "B", passo: "contacted" },
        { nome: "C", passo: "qualifying" },
        { nome: "D", passo: "lost" },
      ],
    });
    const s = await sugerirFunil(CTX, respond(withoutWon));
    expect(s.origem).toBe("pacote");
    expect(s.origem === "pacote" && s.porque).toMatch(/Closed/i);
  });

  it("the chave without saldo vira pacote + reason, NEVER the tela quebrada", async () => {

    // que nunca gerou um token.
    const s = await sugerirFunil(CTX, async () => {
      throw new Error("insufficient_quota");
    });
    expect(s.origem).toBe("pacote");
    expect(s.origem === "pacote" && s.porque).toContain("insufficient_quota");
  });

  it("none desfecho returns quadro vazio", async () => {


    const responses = ["", "não", "{}", '{"etapas":[]}', BOM];
    for (const r of responses) {
      const s = await sugerirFunil(CTX, respond(r));
      const stages = s.origem === "ia" ? s.proposta.etapas : s.pacote.proposta.etapas;
      expect(stages.length, `resposta ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(4);
    }
  });
});
