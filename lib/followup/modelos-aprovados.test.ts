import { describe, expect, it } from "vitest";

import { modelosQueOFluxoEnvia, type LinhaDeModeloDoCanal } from "./modelos-aprovados";

function row(id: string, status: string, textLocal: string): LinhaDeModeloDoCanal {
  return {
    id,
    name: `modelo_${id}`,
    language: "es",
    status,
    parameter_format: "POSITIONAL",
    components: [
      { type: "BODY", text: textLocal },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Sí" }] },
    ],
  };
}

describe("templates flow steps can send independently", () => {
  it("⭐ offers approved templates only, excluding later-skipped templates", () => {
    const list = modelosQueOFluxoEnvia([
      row("a", "APPROVED", "Sai por R$ 169,90. ¿Te lo reservamos?"),
      row("b", "PENDING", "ainda em análise"),
      row("c", "APPROVED", "Hola {{1}}, ¿seguís interesado?"),
      row("d", "REJECTED", "recusado"),
    ]);
    expect(list.map((m) => m.id)).toEqual(["a", "c"]);
  });

  it("returns customer-facing text for content-based selection", () => {
    const [m] = modelosQueOFluxoEnvia([row("a", "APPROVED", "Sai por R$ 169,90.")]);
    expect(m).toEqual({ id: "a", name: "modelo_a", language: "es", texto: "Sai por R$ 169,90.", variaveis: [] });
  });

  it("includes text variables and surrounding text", () => {
    const [m] = modelosQueOFluxoEnvia([
      row("c", "APPROVED", "Olá {{1}}! Recebemos seu pedido de {{2}} por {{3}}."),
    ]);
    expect(m?.variaveis.map((v) => [v.chave, v.marcador, v.noCabecalho])).toEqual([
      ["1", "{{1}}", false],
      ["2", "{{2}}", false],
      ["3", "{{3}}", false],
    ]);
    expect(m?.variaveis[0]?.antes).toContain("Olá");
  });

  it("excludes nontext header-image variables unavailable to flows", () => {
    const listLocal = modelosQueOFluxoEnvia([
      {
        ...row("e", "APPROVED", "Mirá la foto"),
        components: [
          { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://x/y.jpg"] } },
          { type: "BODY", text: "Mirá la foto" },
        ],
      },
    ]);
    expect(listLocal).toEqual([]);
  });
});
