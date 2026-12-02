import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ERROS_DA_ENTREGA_DE_AVISO,
  FRASE_DO_ERRO_DO_AVISO,
} from "@/lib/escalacao/vocabulario-do-aviso";

const ROOT = join(process.cwd(), "supabase");
const MIGRATIONS = join(ROOT, "migrations");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");


const CODE = "destino_da_propria_organizacao";


const CONSTRAINT = "entregas_de_aviso_de_caso_erro_codigo_check";

function literalsOfCheck(text: string): string[] {
  const i = text.lastIndexOf(CONSTRAINT);
  expect(i, `a constraint ${CONSTRAINT} sumiu do artefato`).toBeGreaterThan(-1);

  const opens = text.indexOf("check (", i);
  expect(opens, "nenhum `check (` depois do nome da constraint").toBeGreaterThan(-1);
  const closes = text.indexOf("));", opens);
  expect(closes, "o `check (` não fecha").toBeGreaterThan(-1);
  const body = text.slice(opens, closes);

  return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
}


const inChain = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((file) => ({ arquivo: file, texto: readFileSync(join(MIGRATIONS, file), "utf8") }))
  .filter((x) => x.texto.includes(CONSTRAINT));

describe("the shipping refusal code, in closed vocabulary", () => {
  it("the probe is alive — the constraint exists in the chain and in the baseline", () => {
    expect(inChain.length, "nenhuma migration nomeia a constraint").toBeGreaterThan(0);
    expect(BASELINE, "a constraint sumiu do baseline").toContain(CONSTRAINT);
  });

  it("is in the TypeScript tuple", () => {
    expect(ERROS_DA_ENTREGA_DE_AVISO).toContain(CODE);
  });


  it("BOTH schema artifacts accept the code — and say the SAME thing", () => {
    const ofChain = literalsOfCheck(inChain.at(-1)!.texto);
    const ofBaseline = literalsOfCheck(BASELINE);

    expect(
      ofChain,
      "a migration nova não acrescentou o código ao CHECK: o UPDATE do motor estouraria 23514",
    ).toContain(CODE);
    expect(
      ofBaseline,
      "o baseline ficou para trás: quem instala numa VPS não receberia o código novo",
    ).toContain(CODE);

    expect(ofBaseline, "cadeia e baseline listam o vocabulário em ordens diferentes").toEqual(
      ofChain,
    );
  });

  it("the vocabulary of TYPE is exactly that of CHECK — none over, none missing", () => {
    const ofChain = literalsOfCheck(inChain.at(-1)!.texto);
    expect([...ERROS_DA_ENTREGA_DE_AVISO].sort()).toEqual([...ofChain].sort());
  });
});

describe("refusal is not silence — the record of the outcome", () => {
  it("the engine condemns delivery with this code, and not with a generic one", () => {
    const engine = readFileSync(
      join(process.cwd(), "lib", "escalacao", "aviso-ao-suporte.ts"),
      "utf8",
    );
    const i = engine.indexOf("destinoEhDaPropriaOrganizacao(orgId, ");
    expect(
      i,
      "o motor deixou de conferir o destino antes de enviar — o laço volta a ser possível",
    ).toBeGreaterThan(-1);


    const branch = engine.slice(i, i + 700);
    expect(branch, "a recusa da guarda não usa o código próprio").toContain(
      `"${CODE}"`,
    );
    expect(branch, "a recusa chama \`condena\` — sem isso não há linha, nem Central").toContain(
      "condena(",
    );
  });
});
