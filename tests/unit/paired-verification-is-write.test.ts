import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const LEI = "docs/doctrine/paired-verification.md";

const GUIDES_OF_ACCEPT = [
  ".agents/skills/deskcomm-contribute/SKILL.md",
  ".agents/skills/deskcomm-contribute/references/pre-voo.md",

  ".claude/skills/deskcomm-contribute/SKILL.md",
  ".claude/skills/deskcomm-contribute/references/pre-voo.md",
] as const;

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}


const CASE = "quero 2 iphone 15";

function corrido(path: string): string {
  return read(path).replaceAll("**", "").replace(/\s+/g, " ");
}

describe("the paired proof remains written (#489)", () => {
  it("the law exists and carries the case that produced it", () => {
    const lei = read(LEI);
    expect(lei, `${LEI}: a lei sumiu do disco`).toContain(CASE);


    expect(lei, `${LEI}: a emenda precisa dizer que NÃO substitui a prova pela tela`).toMatch(
      /não substitui a (prova pela )?tela/i,
    );
  });

  it.each(GUIDES_OF_ACCEPT)("%s asks for the PAR, with the case that produced it", (guide) => {
    const text = corrido(guide);

    expect(text, `${guide}: falta a regra do par como unidade`).toMatch(
      /par (é a unidade|vai em par|em par|junto)|the pair is the unit/i,
    );



    expect(text, `${guide}: a regra não carrega o caso que a produziu`).toContain(CASE);



    expect(text, `${guide}: o par tem de ser medido com o mesmo texto de entrada`).toMatch(
      /mesmo texto (cru|de entrada)|same raw (input|text)/i,
    );


    expect(text, `${guide}: falta a regra de que só conta quando as duas concordam`).toMatch(
      /concorda|discord|(?:both|they) agree|they disagree/i,
    );
  });

  it.each(GUIDES_OF_ACCEPT)("%s points to the law along a path that exists", (guide) => {
    const text = read(guide);
    const link = text.match(/\]\((\.\.?\/[^)#\s]*paired-verification\.md)\)/)?.[1];
    expect(link, `${guide}: nenhum link relativo para a lei — a emenda vira folclore`).toBeDefined();

    const target = join(ROOT, join(guide, ".."), link!);
    expect(existsSync(target), `${guide} → ${link}: o link aponta para arquivo que não existe`).toBe(
      true,
    );
  });

  it("DoD item 12 on CLAUDE.md points to the amendment", () => {


    const claude = read("CLAUDE.md");
    const item12 = claude.match(/^12\. \*\*Se tocou UI[^\n]*/m)?.[0];
    expect(item12, "CLAUDE.md: o item 12 do DoD sumiu ou mudou de forma").toBeDefined();
    expect(item12, "CLAUDE.md: o item 12 do DoD não cita a emenda da prova em par").toContain(LEI);
  });
});
