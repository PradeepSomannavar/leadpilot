import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  BLOCO_DA_RESPOSTA_FALADA,
  blocoDaRespostaFalada,
  type VozResolvidaDoTurno,
} from "@/lib/agent-engine/agent/voz-do-turno";

const VOICE: VozResolvidaDoTurno = { apiKey: "sk", voiceId: "v1", formato: "ogg_opus" };

describe("the spoken response block", () => {
  it("only enters when the shift is about to speak", () => {
    expect(blocoDaRespostaFalada(null)).toBeNull();
    expect(blocoDaRespostaFalada(VOICE)).toBe(BLOCO_DA_RESPOSTA_FALADA);
  });

  it("asks what makes a voice note good to listen to — short, an idea, without a list or acronym", () => {
    const b = BLOCO_DA_RESPOSTA_FALADA;
    expect(b).toContain("NOTA DE VOZ");
    expect(b).toContain("20 segundos");
    expect(b).toMatch(/uma ideia por vez/i);
    expect(b).toMatch(/sem listas/i);
    expect(b).toMatch(/siglas/i);

    expect(b).toContain("no idioma da conversa");
  });
});

describe("in the turn, the voice is resolved before `system` — and the block enters it", () => {
  const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

  it("solve the voice → assemble the block → add the `system`, in that order", () => {
    const resolve = source.indexOf("await resolverVozDoTurno({");
    const block = source.indexOf("blocoDaRespostaFalada(vozParaEsteTurno)");
    const junta = source.indexOf("const system = blocosResidentes.join(");
    expect(resolve).toBeGreaterThan(-1);
    expect(block).toBeGreaterThan(resolve);
    expect(junta).toBeGreaterThan(block);

    expect(source.split("const system = blocosResidentes.join(").length).toBe(2);
  });

  it("the block goes to the `system` blocks, it is not only calculated", () => {
    expect(source).toMatch(/const blocoDaVoz = blocoDaRespostaFalada\(vozParaEsteTurno\);\s*if \(blocoDaVoz\) blocosResidentes\.push\(blocoDaVoz\);/);
  });
});
