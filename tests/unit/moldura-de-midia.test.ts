import { describe, expect, it } from "vitest";

import {
  frameMediaBody,
  falaDoClienteSemMoldura,
  MARCADOR_IMAGEM_NAO_VISTA,
} from "@/lib/agent-engine/edge/crm/moldura-de-midia";
import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";

const INSTRUCAO = "NUNCA responda";

describe("falaDoClienteSemMoldura", () => {
  it("áudio: fica a transcrição, que é a fala do cliente", () => {
    const corpo = frameMediaBody("audio", null, "Eu fui eliminado no concurso");
    expect(falaDoClienteSemMoldura(corpo)).toBe("[audio] Eu fui eliminado no concurso");
  });

  it("áudio com transcrição de várias linhas: nada se perde", () => {
    const corpo = frameMediaBody("audio", null, "primeira parte\nsegunda parte");
    expect(falaDoClienteSemMoldura(corpo)).toBe("[audio] primeira parte\nsegunda parte");
  });

  it("imagem: fica a legenda do cliente, não a descrição feita pela IA", () => {
    const corpo = frameMediaBody("image", "segue o print", "Captura de tela de um edital com a nota 6,5");
    expect(falaDoClienteSemMoldura(corpo)).toBe("[image] segue o print");
  });

  it("documento sem legenda: só o rótulo", () => {
    const corpo = frameMediaBody("document", null, "Texto extraído do PDF: nome, CPF, endereço");
    expect(falaDoClienteSemMoldura(corpo)).toBe("[document]");
  });

  it("moldura cortada ao meio pelo orçamento de contexto: rótulo, nunca a instrução", () => {
    const corpo = frameMediaBody("audio", null, "Eu fui eliminado no concurso");
    const cortado = corpo.slice(0, Math.floor(corpo.length / 3));
    const fala = falaDoClienteSemMoldura(cortado);
    expect(fala).toBe("[audio]");
    expect(fala).not.toContain(INSTRUCAO);
  });

  it("foto para o agente que não vê imagens: o rótulo é [image], com a legenda dele", () => {
    // O motor escreve a legenda depois do marcador (`corpoDaMensagem`, get-lead-context.ts).
    expect(falaDoClienteSemMoldura(`${MARCADOR_IMAGEM_NAO_VISTA}\nCustomer's caption: x`)).toBe("[image] x");
    expect(falaDoClienteSemMoldura(MARCADOR_IMAGEM_NAO_VISTA)).toBe("[image]");
  });

  it("texto que não é mídia passa intacto, inclusive o que fala de mídia", () => {
    expect(falaDoClienteSemMoldura("quero falar com uma pessoa")).toBe("quero falar com uma pessoa");
    expect(falaDoClienteSemMoldura("Content: the audio didn't open")).toBe("Content: the audio didn't open");
  });
});

describe("cartão da passagem com áudio como última mensagem", () => {
  const briefing = montarBriefingDaPassagem({
    checkpoint: null,
    pendentesDoCliente: [frameMediaBody("audio", null, "Eu fui eliminado no concurso")],
    motivo: { codigo: "critical_stage", texto: "Triagem concluída" },
  });

  it("'Últimas palavras do cliente' mostra a transcrição, sem a instrução ao modelo", () => {
    expect(briefing.notes).toBe("[audio] Eu fui eliminado no concurso");
  });

  it("o resumo que vai para a Central também não leva a instrução", () => {
    expect(briefing.body).toContain('"[audio] Eu fui eliminado no concurso"');
    expect(briefing.body).not.toContain(INSTRUCAO);
    expect(briefing.body).not.toContain("[Customer media:");
  });
});
