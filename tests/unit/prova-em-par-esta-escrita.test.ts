import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** A lei. É dela que os guias descendem; ninguém a reescreve por aqui. */
const LEI = "docs/doctrine/prova-em-par.md";

const GUIAS_DE_ACEITE = [
  ".agents/skills/deskcomm-contribuir/SKILL.md",
  ".agents/skills/deskcomm-contribuir/references/pre-voo.md",
  // Espelho do Claude Code: o mesmo texto, lido por outro CLI.
  ".claude/skills/deskcomm-contribuir/SKILL.md",
  ".claude/skills/deskcomm-contribuir/references/pre-voo.md",
] as const;

function ler(caminho: string): string {
  return readFileSync(join(RAIZ, caminho), "utf8");
}

/** O texto cru que produziu a regra — é ele que a regra manda medir nos dois lados. */
const CASO = "quero 2 iphone 15";

function corrido(caminho: string): string {
  return ler(caminho).replaceAll("**", "").replace(/\s+/g, " ");
}

describe("a prova em par continua escrita (#489)", () => {
  it("a lei existe e carrega o caso que a produziu", () => {
    const lei = ler(LEI);
    expect(lei, `${LEI}: a lei sumiu do disco`).toContain(CASO);
    // A lei é a emenda do DoD 12, não a substituição dele: sem a frase que
    // proíbe a troca, ela vira doutrina de que a tela deixou de valer.
    expect(lei, `${LEI}: a emenda precisa dizer que NÃO substitui a prova pela tela`).toMatch(
      /não substitui a (prova pela )?tela/i,
    );
  });

  it.each(GUIAS_DE_ACEITE)("%s pede o PAR, com o caso que o produziu", (guia) => {
    const texto = corrido(guia);

    expect(texto, `${guia}: falta a regra do par como unidade`).toMatch(
      /par (é a unidade|vai em par|em par|junto)|the pair is the unit/i,
    );

    // O caso que a produziu. Sem ele a emenda continua verdadeira e deixa de
    // ser conferível: o próximo que discordar do texto não tem contra o quê.
    expect(texto, `${guia}: a regra não carrega o caso que a produziu`).toContain(CASO);

    // "mesmo texto cru" é o que separa o par de "rodei o caso duas vezes com
    // entradas diferentes" — que mede duas coisas e não compara nada.
    expect(texto, `${guia}: o par tem de ser medido com o mesmo texto de entrada`).toMatch(
      /mesmo texto (cru|de entrada)|same raw (input|text)/i,
    );

    // E o critério: as duas concordam, senão o que se mediu foi o modelo.
    expect(texto, `${guia}: falta a regra de que só conta quando as duas concordam`).toMatch(
      /concorda|discord|(?:both|they) agree|they disagree/i,
    );
  });

  it.each(GUIAS_DE_ACEITE)("%s aponta para a lei por um caminho que existe", (guia) => {
    const texto = ler(guia);
    const link = texto.match(/\]\((\.\.?\/[^)#\s]*prova-em-par\.md)\)/)?.[1];
    expect(link, `${guia}: nenhum link relativo para a lei — a emenda vira folclore`).toBeDefined();

    const alvo = join(RAIZ, join(guia, ".."), link!);
    expect(existsSync(alvo), `${guia} → ${link}: o link aponta para arquivo que não existe`).toBe(
      true,
    );
  });

  it("o item 12 do DoD no CLAUDE.md aponta para a emenda", () => {
    // A lei diz ser "emenda ao item 12". Se o item 12 não souber dela, quem lê
    // a doutrina pela porta principal nunca chega à regra do par.
    const claude = ler("CLAUDE.md");
    const item12 = claude.match(/^12\. \*\*Se tocou UI[^\n]*/m)?.[0];
    expect(item12, "CLAUDE.md: o item 12 do DoD sumiu ou mudou de forma").toBeDefined();
    expect(item12, "CLAUDE.md: o item 12 do DoD não cita a emenda da prova em par").toContain(LEI);
  });
});
