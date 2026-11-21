import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";


import { DICA_DO_RELATORIO, dicaDoRelatorio } from "./dica-do-relatorio-de-dados";

const BR = { lei: "LGPD", rotuloNomeLegal: "Legal name" };
const PT = { lei: "RGPD", rotuloNomeLegal: "Corporate name" };

/** A frase que a tela escrevia em duro até este PR — a régua do Brasil. */
const LITERAL_ANTIGO =
  'The LGPD report delivered to the client shows your company\'s LEGAL NAME, not the name above — it\'s the legal name that\'s liable for the data. Check the "Legal name" field in Settings → Organization.';

describe("a dica do relatório fala a língua do país", () => {
  it("⭐ no Brasil o texto não muda um byte", () => {
    expect(dicaDoRelatorio((texto) => texto, BR)).toBe(LITERAL_ANTIGO);
  });

  it("⭐ em Portugal a dica nomeia a Denominação social e o RGPD", () => {
    const texto = dicaDoRelatorio((texto) => texto, PT);

    expect(texto).toContain("RGPD");
    expect(texto).toContain("Corporate name");
    expect(texto).toContain('"Corporate name"');
    expect(texto, "a dica ainda fala de LGPD para uma organização portuguesa").not.toContain("LGPD");
    expect(texto, "a dica ainda manda conferir Razão social").not.toContain("Legal name");
    expect(texto, "sobrou placeholder na frase").not.toContain("{");
  });

  it("o lugar do campo é o mesmo nos dois países (par de vacuidade)", () => {
    const normalizar = (texto: string) =>
      texto
        .replace("LGPD", "L").replace("RGPD", "L")
        .replace("LEGAL NAME", "X").replace("CORPORATE NAME", "X")
        .replace('"Legal name"', "Y").replace('"Corporate name"', "Y");
    expect(normalizar(dicaDoRelatorio((texto) => texto, BR))).toBe(
      normalizar(dicaDoRelatorio((texto) => texto, PT)),
    );
  });
});

describe("a chave do dicionário é o template, e o espanhol o cobra", () => {
  it("translates the template and field label before substituting placeholders", () => {
    const chamadas: string[] = [];
    const texto = dicaDoRelatorio((chave) => {
      chamadas.push(chave);
      return chave === "Legal name" ? "Registered name" : chave;
    }, BR);
    expect(chamadas).toEqual(["Legal name", DICA_DO_RELATORIO]);
    expect(texto).toContain("REGISTERED NAME");
    expect(texto).toContain('"Registered name"');
    expect(texto).not.toContain("{");
  });
});

describe("no Brasil, fora do português, o texto é o da main", () => {

  it("em inglês (catálogo em construção), byte a byte a frase de antes do #2503", () => {
    const catalogo = JSON.parse(
      readFileSync(path.join(process.cwd(), "lib/i18n/traducoes/en.json"), "utf8"),
    ) as Record<string, string>;
    const en = (texto: string) => catalogo[texto] ?? texto;
    expect(dicaDoRelatorio(en, BR)).toBe(
      'The LGPD report delivered to the client shows your company\'s LEGAL NAME, not the name above — it\'s the legal name that\'s liable for the data. Check the "Legal name" field in Settings → Organization.',
    );
  });
});

describe("o call site usa a dica com o vocabulário do país", () => {
  const FORM = readFileSync(
    path.join(process.cwd(), "app/app/settings/marca/_form.tsx"),
    "utf8",
  );
  const PAGINA = readFileSync(
    path.join(process.cwd(), "app/app/settings/marca/page.tsx"),
    "utf8",
  );

  it("o formulário renderiza `dicaDoRelatorio(t, vocabulario)` e não guarda a frase", () => {
    expect(FORM).toContain("dicaDoRelatorio(t, vocabulario)");
    expect(FORM, "a frase literal voltou para a tela").not.toContain(LITERAL_ANTIGO);
  });

  it("a página lê `country` da organização e resolve o perfil do país", () => {
    expect(PAGINA).toContain("perfilDoPais(");
    expect(PAGINA, "a página não lê a coluna do país").toMatch(/select\("settings, country"\)/);
    expect(PAGINA).toContain("vocabulario={{");
  });
});
