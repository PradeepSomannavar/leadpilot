import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { comSaida, palavraDeSaida, rodapeDeSaida } from "@/lib/prospecting/rodape-de-saida";
import { ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";

const ROOT = path.resolve(__dirname, "../..");

describe("the cold approach offers a way out", () => {
  it("the footer appears in every approach message, glued to the template text", () => {
    const body = comSaida("Oi! Vi a padaria de vocês no mapa.", "pt-BR");
    expect(body).toContain("Oi! Vi a padaria de vocês no mapa.");
    expect(body).toContain("PARAR");
  });

  it("does not duplicate when the text already ends with the footer", () => {
    const one = comSaida("Bom dia.", "pt-BR");
    expect(comSaida(one, "pt-BR")).toBe(one);
  });

  it("follows the installation language — and doesn’t invent a language that doesn’t exist", () => {
    expect(rodapeDeSaida("es-AR")).toContain("BAJA");
    expect(rodapeDeSaida("en-US")).toContain("STOP");


    expect(rodapeDeSaida("de-DE")).toContain("PARAR");
    expect(rodapeDeSaida(null)).toContain("PARAR");
  });
});

describe("and the offered exit actually works (the return)", () => {
  it("responding to the word in the footer is recognized as an exit request", () => {
    for (const locale of ["pt-BR", "es-AR", "en-US"]) {
      const word = palavraDeSaida(locale);
      expect(
        ehPedidoDeOptOut(word),
        `o rodapé de ${locale} promete responder "${word}", e o detector tem de reconhecer isso`,
      ).toBe(true);

      expect(ehPedidoDeOptOut(word.toLowerCase())).toBe(true);
      expect(ehPedidoDeOptOut(` ${word.toLowerCase()}.`)).toBe(true);
    }
  });

  it("the promise is checked against the detector at runtime, not by convention", () => {


    const source = fs.readFileSync(
      path.join(ROOT, "lib/prospecting/rodape-de-saida.ts"),
      "utf8",
    );
    expect(source).toContain("PALAVRAS_DE_OPT_OUT");
    expect(source).toMatch(/throw new Error/);
  });
});

describe("the submission path uses the footer — not the raw template text", () => {
  it("the worker sends the 1st bubble with `comSaida(...)`, not `generated.texto`", () => {
    const worker = fs.readFileSync(path.join(ROOT, "lib/prospecting/worker.ts"), "utf8");
    expect(worker).toMatch(/splitForSend\(\s*generated\.texto/);
    expect(
      worker,
      "o envio precisa mandar comSaida(...) na primeira bolha, e só quando exit_offer === \"first_message\"",
    ).toMatch(/cfg\.exit_offer\s*===\s*"first_message"\)\s*baloes\[0\]\s*=\s*comSaida\(/);
    expect(worker).toMatch(/body:\s*baloes\[i\]/);
    expect(
      worker.includes("body: generated.texto"),
      "o envio voltou a mandar o texto do modelo sem a saída",
    ).toBe(false);
    expect(
      worker.includes("body: corpo"),
      "o envio voltou a mandar o corpo inteiro, ignorando o fatiamento",
    ).toBe(false);
    expect(
      worker.includes("body: comSaida"),
      "o envio voltou a montar o rodapé no corpo inteiro (a saída como última bolha)",
    ).toBe(false);
  });
});
