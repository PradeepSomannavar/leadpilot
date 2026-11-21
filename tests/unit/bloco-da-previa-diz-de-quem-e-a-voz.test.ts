import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { blocoDoModoDePrevia } from "@/lib/agent-engine/agent/inbound-turn";

const RAIZ = process.cwd();
const INBOUND = path.join(RAIZ, "lib/agent-engine/agent/inbound-turn.ts");

/** O bloco do sandbox tal como estava ANTES do #3757 — a régua do "não mudou". */
const SANDBOX_ANTES =
  "PREVIEW MODE: propose the reply with send_message. Operations are separate proposals; never say you executed a proposal. No real send happens.";

describe("bloco do modo de prévia — assisted fala como o atendente", () => {
  it("⛔ o assisted NÃO recebe o bloco de MODO PRÉVIA (é o defeito do #3757)", () => {
    expect(blocoDoModoDePrevia("assisted")).not.toContain("PREVIEW MODE:");
  });

  it("o assisted recebe o bloco de MODO ASSISTIDO, dizendo de quem é a voz", () => {
    const bloco = blocoDoModoDePrevia("assisted");
    expect(bloco).toMatch(/^ASSISTED MODE:/);
    expect(bloco).toContain("DRAFT");
    expect(bloco).toContain("human agent will review and send");
    expect(bloco).toContain("on their behalf");
    expect(bloco).toContain("Write in the first person");
  });

  it("o assisted proíbe falar como IA e proíbe propor passar o atendimento", () => {
    const bloco = blocoDoModoDePrevia("assisted");
    expect(bloco).toContain("Don't speak as an assistant or as an AI");
    expect(bloco).toContain("don't say you'll notify, call or transfer to someone");
    expect(bloco).toContain("don't propose handing off the conversation");
  });

  it("a garantia de que NADA é enviado sobrevive à separação", () => {
    // O bloco novo não pode ter perdido o "nenhum envio real acontece" — é o que
    // impede o rascunho de virar promessa de envio ao cliente.
    expect(blocoDoModoDePrevia("assisted")).toContain("No real send happens.");
    expect(blocoDoModoDePrevia("assisted")).toContain("Operations are separate proposals; never say you executed a proposal.");
  });
});

describe("bloco do modo de prévia — sandbox é o controle (não muda)", () => {
  it("o sandbox recebe o bloco de antes, byte a byte", () => {
    expect(blocoDoModoDePrevia("sandbox")).toBe(SANDBOX_ANTES);
  });

  it("o sandbox não fala do atendente humano — ele é o teste do próprio agente", () => {
    const bloco = blocoDoModoDePrevia("sandbox");
    expect(bloco).not.toContain("ASSISTED MODE:");
    expect(bloco).not.toContain("human agent");
    expect(bloco).not.toContain("first person");
  });

  it("os dois blocos são DIFERENTES — controle negativo da função", () => {
    // Uma função que devolvesse o mesmo bloco para os dois kinds passaria pelos
    // casos acima que só olham um lado. Este caso é o que a impede.
    expect(blocoDoModoDePrevia("assisted")).not.toBe(blocoDoModoDePrevia("sandbox"));
  });
});

describe("o call site do turno entrega o bloco do TIPO da prévia", () => {
  const fonte = fs.readFileSync(INBOUND, "utf8");

  it("o `system` recebe `blocoDoModoDePrevia(preview.kind)`, não um literal fixo", () => {
    expect(fonte).toContain("if (preview) blocosResidentes.push(blocoDoModoDePrevia(preview.kind));");
  });

  it("o literal de MODO PRÉVIA existe UMA vez — dentro do mapa, e não no call site", () => {
    const ocorrencias = fonte.split("'PREVIEW MODE:").length - 1;
    expect(ocorrencias).toBe(1);
    expect(fonte).not.toMatch(/blocosResidentes\.push\(\s*['"]PREVIEW MODE:/);
  });
});
