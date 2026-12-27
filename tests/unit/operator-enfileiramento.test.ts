import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { decideWhetherToQueueOperator } from "@/lib/agent-engine/agent/inbound-turn";

describe("decideWhetherToQueueOperator", () => {
  it("no published agent does not queue — no role config to read", () => {
    expect(
      decideWhetherToQueueOperator({ temAgentePublicado: false, papelLigado: false }),
    ).toEqual({ enfileira: false, porque: "sem_agente" });
  });

  it("ORDER: no agent wins linked role — the config read would be from another agent", () => {
    expect(
      decideWhetherToQueueOperator({ temAgentePublicado: false, papelLigado: true }),
    ).toEqual({ enfileira: false, porque: "sem_agente" });
  });

  it("published agent with the role turned off does not queue, and says why", () => {
    expect(
      decideWhetherToQueueOperator({ temAgentePublicado: true, papelLigado: false }),
    ).toEqual({ enfileira: false, porque: "papel_desligado" });
  });

  it("paper on line — suite vacuum guard", () => {


    expect(
      decideWhetherToQueueOperator({ temAgentePublicado: true, papelLigado: true }),
    ).toEqual({ enfileira: true, porque: "ligado" });
  });
});

describe("the caller honors the decision", () => {
  const source = readFileSync(
    path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );

  it("Operator queuing is IN the decision", () => {
    const i = source.indexOf("kind: 'operator_turn',");


    expect(i, "não achei o enfileiramento do Operador — ENSINE ESTE TESTE").toBeGreaterThan(0);

    const before = source.slice(Math.max(0, i - 700), i);
    expect(
      before.includes("decideWhetherToQueueOperator("),
      "o turno voltou a enfileirar sem consultar a decisão: com o papel desligado " +
        "(o default de toda instalação) volta a gastar um job, um slot de concorrência " +
        "e a vaga do lead no claim para escrever uma linha de log.",
    ).toBe(true);
    expect(before.includes("disparo.enfileira")).toBe(true);
  });
});
