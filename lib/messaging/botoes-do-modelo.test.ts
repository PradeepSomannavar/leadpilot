import { describe, expect, it } from "vitest";

import { templateButtons, TEMPLATE_BUTTONS_KEY, readTemplateButtons } from "./botoes-do-modelo";

describe("os botões de um modelo", () => {
  it("lê os textos do componente BUTTONS, na ordem, em maiúscula ou minúscula", () => {
    const uppercase = [
      { type: "BODY", text: "Olá" },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes" }, { type: "URL", text: "Ver pedido", url: "https://x" }] },
    ];
    expect(templateButtons(uppercase)).toEqual(["Yes", "Ver pedido"]);
    const lowercase = [{ type: "buttons", buttons: [{ type: "quick_reply", text: " Não " }] }];
    expect(templateButtons(lowercase)).toEqual(["Não"]);
  });

  it("sem BUTTONS, forma estranha ou texto vazio: nada", () => {
    expect(templateButtons([{ type: "BODY", text: "Olá" }])).toEqual([]);
    expect(templateButtons(null)).toEqual([]);
    expect(templateButtons([{ type: "BUTTONS", buttons: "x" }])).toEqual([]);
    expect(templateButtons([{ type: "BUTTONS", buttons: [{ text: "" }, null, { text: 3 }] }])).toEqual([]);
  });

  it("a mensagem guarda na chave combinada, e a leitura nunca lança", () => {
    expect(TEMPLATE_BUTTONS_KEY).toBe("template_buttons");
    expect(readTemplateButtons({ template_buttons: ["A", "B"] })).toEqual(["A", "B"]);
    expect(readTemplateButtons({ template_buttons: "A" })).toEqual([]);
    expect(readTemplateButtons(null)).toEqual([]);
    expect(readTemplateButtons({ template_buttons: Array.from({ length: 12 }, (_, i) => `b${i}`) })).toHaveLength(10);
  });
});
