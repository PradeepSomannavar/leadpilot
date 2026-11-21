// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { baseDoStorage } from "@/lib/branding/logo";

const FONTE = readFileSync("lib/branding/logo.ts", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");

describe("a base do Storage vem de runtime, nunca do build", () => {
  it("não há acesso ESTÁTICO a process.env.NEXT_PUBLIC_*", () => {
    // É este acesso, e só ele, que o Next dobra em constante.
    const estaticos = [...FONTE.matchAll(/process\.env\.NEXT_PUBLIC_[A-Z_]+/g)].map((m) => m[0]);
    expect(estaticos, "o Next vai assar isto com o valor do build").toEqual([]);
  });

  it("no servidor, devolve o valor que o process.env tem AGORA", () => {
    const antes = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://o-supabase-do-cliente.supabase.co";
    try {
      expect(baseDoStorage()).toBe("https://o-supabase-do-cliente.supabase.co");
    } finally {
      if (antes === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = antes;
    }
  });

  it("o navegador continua lendo o env injetado por requisição", () => {
    // A metade do cliente nunca esteve quebrada, e o conserto do servidor não
    // pode tê-la custado: no browser não existe `process.env`.
    expect(FONTE).toMatch(/window\.__PUBLIC_ENV__/);
  });

  it("a URL pública é montada a partir da base recebida, não de uma constante", () => {
    // Se alguém voltar a embutir um domínio aqui, o defeito volta por outro
    // caminho — com o gate acima verde.
    expect(FONTE, "domínio literal no código").not.toMatch(/https:\/\/[a-z0-9-]+\.supabase\.co/);
  });
});
