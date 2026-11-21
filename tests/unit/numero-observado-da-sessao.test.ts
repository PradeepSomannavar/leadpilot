import { describe, expect, it } from "vitest";

import { numeroObservadoDaSessao } from "@/lib/channels/numero-observado";

const LIA = "551148633324";
const ANTIGO = "553198966398";

describe("qual número o transporte está mesmo atendendo", () => {
  it("corrige o número quando o aparelho muda — o defeito medido", () => {
    expect(
      numeroObservadoDaSessao({
        jid: `${LIA}@c.us`,
        statusAoVivo: "WORKING",
        gravado: ANTIGO,
      }),
    ).toBe(LIA);
  });

  it("preenche quando ainda não havia nada — o caso que já funcionava", () => {
    expect(
      numeroObservadoDaSessao({ jid: `${LIA}@c.us`, statusAoVivo: "WORKING", gravado: null }),
    ).toBe(LIA);
  });

  it("FORA de WORKING não grava: o `me` é o do último pareamento que vingou", () => {
    for (const status of ["FAILED", "STOPPED", "STARTING", "SCAN_QR_CODE"]) {
      expect(
        numeroObservadoDaSessao({ jid: `${ANTIGO}@c.us`, statusAoVivo: status, gravado: LIA }),
      ).toBe(LIA);
    }
  });

  it("status ausente também não grava — sem observação não há o que afirmar", () => {
    expect(
      numeroObservadoDaSessao({ jid: `${ANTIGO}@c.us`, statusAoVivo: null, gravado: LIA }),
    ).toBe(LIA);
  });

  it("sem jid mantém o que está gravado", () => {
    expect(
      numeroObservadoDaSessao({ jid: null, statusAoVivo: "WORKING", gravado: LIA }),
    ).toBe(LIA);
  });

  it("jid sem parte local não APAGA o número que a tela já mostrava", () => {
    expect(
      numeroObservadoDaSessao({ jid: "@c.us", statusAoVivo: "WORKING", gravado: LIA }),
    ).toBe(LIA);
  });

  it("aceita o status em minúsculas — o vocabulário vem do transporte", () => {
    expect(
      numeroObservadoDaSessao({ jid: `${LIA}@c.us`, statusAoVivo: "working", gravado: ANTIGO }),
    ).toBe(LIA);
  });
});

describe("o call site — guardar a função não basta se a rota não a usa", () => {
  it("a rota de saúde da conexão chama a função, e não grava o jid na mão", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("app/api/v1/channel-sessions/[id]/route.ts", "utf-8");
    expect(fonte).toContain("numeroObservadoDaSessao({");
    // A forma antiga, que é o defeito: preencher só quando está vazio.
    expect(fonte).not.toMatch(/if\s*\(jid\s*&&\s*!phoneNumber\)/);
  });
});
