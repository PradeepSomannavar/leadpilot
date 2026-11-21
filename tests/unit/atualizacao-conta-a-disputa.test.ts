import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { rodadaDoBancoDaLinha, textoDaRodadaDoBanco } from "../../lib/system/update-run";

describe("o que a tela conta da rodada de banco", () => {
  it("não conta nada quando ninguém mediu", () => {
    expect(textoDaRodadaDoBanco(null)).toBeNull();
    expect(textoDaRodadaDoBanco(undefined)).toBeNull();
  });

  it("fechou de primeira: diz que foi de uma vez", () => {
    const texto = textoDaRodadaDoBanco({ disputa: false, retentativas: 0, passada: 1 });

    expect(texto).not.toBeNull();
    expect(texto).toContain("The database updated in one go, on the first pass, without contention with the live system.");
    expect(texto).not.toContain("retentativa");
  });

  it("disputa com retentativa: conta o banco ocupado e em qual passada fechou", () => {
    const texto = textoDaRodadaDoBanco({ disputa: true, retentativas: 1, passada: 2 });

    expect(texto).toContain("The database was in contention with the live system:");
    expect(texto).toContain("two passes");
    expect(texto).toContain("one retry");
  });

  it("mais de uma retentativa: conta o número certo de passadas e retentativas", () => {
    const texto = textoDaRodadaDoBanco({ disputa: true, retentativas: 2, passada: 3 });

    expect(texto).toContain("3 passes");
    expect(texto).toContain("2 retries");
  });

  it("retentativa SEM disputa é estado que ninguém produz: silêncio, não uma frase para um caso que não existe", () => {
    expect(textoDaRodadaDoBanco({ disputa: false, retentativas: 1, passada: 2 })).toBeNull();
  });

  it("número impossível vira silêncio, não mentira", () => {
    expect(textoDaRodadaDoBanco({ disputa: true, retentativas: 5, passada: 2 })).toBeNull();
    expect(textoDaRodadaDoBanco({ disputa: false, retentativas: -1, passada: 1 })).toBeNull();
    expect(textoDaRodadaDoBanco({ disputa: false, retentativas: 0, passada: 0 })).toBeNull();
    expect(textoDaRodadaDoBanco({ disputa: false, retentativas: 1.5, passada: 2 })).toBeNull();
  });
});

describe("a leitura da linha do banco não inventa o que falta", () => {
  it("linha ausente ou sem as três colunas é 'não medido'", () => {
    expect(rodadaDoBancoDaLinha(null)).toBeNull();
    expect(rodadaDoBancoDaLinha(undefined)).toBeNull();
    expect(rodadaDoBancoDaLinha({})).toBeNull();
    expect(
      rodadaDoBancoDaLinha({
        disputa_de_banco: true,
        retentativas_do_banco: null,
        passada_do_banco: null,
      }),
    ).toBeNull();
  });

  it("linha medida vira o estado que a tela conta", () => {
    expect(
      rodadaDoBancoDaLinha({
        disputa_de_banco: true,
        retentativas_do_banco: 1,
        passada_do_banco: 2,
      }),
    ).toEqual({ disputa: true, retentativas: 1, passada: 2 });
  });
});

describe("as colunas da rodada existem nos três lugares", () => {
  const colunas = ["disputa_de_banco", "retentativas_do_banco", "passada_do_banco"];
  const raiz = process.cwd();

  it("migration versionada + apêndice idempotente do baseline + tipos gerados", () => {
    const migrations = readdirSync(join(raiz, "supabase", "migrations")).filter((nome) =>
      nome.includes("_0276_"),
    );
    expect(migrations).toHaveLength(1);

    const [arquivo] = migrations;
    expect(arquivo).toBeTruthy();

    const migration = readFileSync(
      join(raiz, "supabase", "migrations", arquivo ?? ""),
      "utf8",
    );
    const baseline = readFileSync(join(raiz, "supabase", "baseline.sql"), "utf8");
    const tipos = readFileSync(join(raiz, "lib", "database.types.ts"), "utf8");

    for (const coluna of colunas) {
      expect(migration).toContain(coluna);
      expect(baseline).toContain(coluna);
      expect(tipos).toContain(coluna);
    }
  });

  it("o MANIFEST carrega a rodada como carga, não como opcional", () => {
    const manifest = readFileSync(
      join(raiz, "supabase", "migrations", "MANIFEST.md"),
      "utf8",
    );

    expect(manifest).toContain("0276");
    expect(manifest).toContain("disputa_de_banco");
  });
});

describe("o fio entre o kit e a rota fala a MESMA língua", () => {
  const raiz = process.cwd();
  const nomesDaRota = ["disputa_de_banco", "retentativas_do_banco", "passada_do_banco"];

  it("o kit imprime as três chaves com os nomes da rota, planas", () => {
    const comum = readFileSync(join(raiz, "hostgator-setup-kit", "_common.sh"), "utf8");

    for (const nome of nomesDaRota) expect(comum).toContain(nome);
    // O objeto aninhado era exatamente o que a rota descartava.
    expect(comum).not.toContain('{"disputa":');
  });

  it("o agent.sh manda o corpo PLANO — nenhum `rodada_do_banco` aninhado", () => {
    const agente = readFileSync(join(raiz, "hostgator-setup-kit", "agent.sh"), "utf8");

    expect(agente).toContain("${RODADA_DO_BANCO}");
    const corpoDoRunResult = agente.split("\n").find((l) => l.includes("run_result")) ?? "";
    expect(corpoDoRunResult).not.toContain("rodada_do_banco");
  });

  it("a rota lê exatamente esses três nomes", () => {
    const rota = readFileSync(
      join(raiz, "app", "api", "v1", "system", "agent", "route.ts"),
      "utf8",
    );

    for (const nome of nomesDaRota) expect(rota).toContain(`${nome}:`);
  });
});
