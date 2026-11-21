import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  BLOCO_DA_RESPOSTA_FALADA,
  blocoDaRespostaFalada,
  type VozResolvidaDoTurno,
} from "@/lib/agent-engine/agent/voz-do-turno";

const VOZ: VozResolvidaDoTurno = { apiKey: "sk", voiceId: "v1", formato: "ogg_opus" };

describe("o bloco da resposta falada", () => {
  it("só entra quando o turno vai falar", () => {
    expect(blocoDaRespostaFalada(null)).toBeNull();
    expect(blocoDaRespostaFalada(VOZ)).toBe(BLOCO_DA_RESPOSTA_FALADA);
  });

  it("pede o que faz uma nota de voz boa de ouvir — curta, uma ideia, sem lista nem sigla", () => {
    const b = BLOCO_DA_RESPOSTA_FALADA;
    expect(b).toContain("NOTA DE VOZ");
    expect(b).toContain("20 segundos");
    expect(b).toMatch(/uma ideia por vez/i);
    expect(b).toMatch(/sem listas/i);
    expect(b).toMatch(/siglas/i);
    // No idioma da CONVERSA — o bloco é instrução, não o idioma da resposta.
    expect(b).toContain("no idioma da conversa");
  });
});

describe("no turno, a voz é resolvida antes do `system` — e o bloco entra nele", () => {
  const fonte = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

  it("resolve a voz → monta o bloco → junta o `system`, nessa ordem", () => {
    const resolve = fonte.indexOf("await resolverVozDoTurno({");
    const bloco = fonte.indexOf("blocoDaRespostaFalada(vozParaEsteTurno)");
    const junta = fonte.indexOf("const system = blocosResidentes.join(");
    expect(resolve).toBeGreaterThan(-1);
    expect(bloco).toBeGreaterThan(resolve);
    expect(junta).toBeGreaterThan(bloco);
    // Um `system` só: um segundo, montado antes, voltaria a não ter o bloco.
    expect(fonte.split("const system = blocosResidentes.join(").length).toBe(2);
  });

  it("o bloco vai para os blocos do `system`, não só é calculado", () => {
    expect(fonte).toMatch(/const blocoDaVoz = blocoDaRespostaFalada\(vozParaEsteTurno\);\s*if \(blocoDaVoz\) blocosResidentes\.push\(blocoDaVoz\);/);
  });
});
