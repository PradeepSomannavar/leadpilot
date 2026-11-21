import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { decidirSeEnfileiraOperador } from "@/lib/agent-engine/agent/inbound-turn";

describe("decidirSeEnfileiraOperador", () => {
  it("sem agente publicado não enfileira — não há config de papel para ler", () => {
    expect(
      decidirSeEnfileiraOperador({ temAgentePublicado: false, papelLigado: false }),
    ).toEqual({ enfileira: false, porque: "sem_agente" });
  });

  it("ORDEM: sem agente vence papel ligado — a config lida seria de outro agente", () => {
    expect(
      decidirSeEnfileiraOperador({ temAgentePublicado: false, papelLigado: true }),
    ).toEqual({ enfileira: false, porque: "sem_agente" });
  });

  it("agente publicado com o papel desligado não enfileira, e diz por quê", () => {
    expect(
      decidirSeEnfileiraOperador({ temAgentePublicado: true, papelLigado: false }),
    ).toEqual({ enfileira: false, porque: "papel_desligado" });
  });

  it("papel ligado enfileira — guarda de vacuidade da suíte", () => {
    // Sem este caso, uma função que NUNCA enfileira passaria em todos os outros e
    // desligaria o papel para quem o ligou.
    expect(
      decidirSeEnfileiraOperador({ temAgentePublicado: true, papelLigado: true }),
    ).toEqual({ enfileira: true, porque: "ligado" });
  });
});

describe("o chamador honra a decisão", () => {
  const fonte = readFileSync(
    path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );

  it("o enfileiramento do Operador está DENTRO da decisão", () => {
    const i = fonte.indexOf("kind: 'operator_turn',");
    // Controle positivo: se o enqueue mudou de forma, este caso para de medir o
    // que diz medir — e avisa, em vez de passar vazio.
    expect(i, "não achei o enfileiramento do Operador — ENSINE ESTE TESTE").toBeGreaterThan(0);

    const antes = fonte.slice(Math.max(0, i - 700), i);
    expect(
      antes.includes("decidirSeEnfileiraOperador("),
      "o turno voltou a enfileirar sem consultar a decisão: com o papel desligado " +
        "(o default de toda instalação) volta a gastar um job, um slot de concorrência " +
        "e a vaga do lead no claim para escrever uma linha de log.",
    ).toBe(true);
    expect(antes.includes("disparo.enfileira")).toBe(true);
  });
});
