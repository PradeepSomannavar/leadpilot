import { execFileSync } from "node:child_process";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CATALOGO_DA_INSTALACAO, chavesEditaveis } from "@/lib/instalacao/catalogo";

const ROOT = path.resolve(__dirname, "..", "..");


const CAN_READ_ENVIRONMENT = ["lib/env.ts", "lib/instalacao/config.ts"];

function grep(pattern: string, scope: string[]): string[] {
  try {
    const output = execFileSync(
      "grep",
      ["-rlnE", "--include=*.ts", "--include=*.tsx", "-e", pattern, ...scope],
      { cwd: ROOT, encoding: "utf8" },
    );
    return output.split("\n").filter(Boolean);
  } catch {


    return [];
  }
}

const SCOPE = ["lib", "app", "components", "workers", "hooks"];

describe("the probe sees (positive control)", () => {
  it("finds an environment reading that is known to exist", () => {


    expect(grep("env\\.NODE_ENV", SCOPE).length).toBeGreaterThan(0);

    expect(grep("createAdminClient\\(\\s*\\)", SCOPE).length).toBeGreaterThan(0);
  });
});

describe("every key that the panel says edit is read by the resolver", () => {
  const editable = chavesEditaveis();

  it("the catalog has at least one editable key", () => {
    expect(editable.length).toBeGreaterThan(0);
  });

  it.each(editable.map((c) => c.chave))(
    "%s has reader by valorDaInstalacao()",
    (key) => {
      const leitores = grep(`valorDaInstalacao\\(\\s*"${key}"`, SCOPE);
      expect(
        leitores,
        `"${key}" está marcada como editável no catálogo, mas nenhum arquivo de ` +
          `produção a lê por valorDaInstalacao("${key}"). Ou troque o call site, ` +
          `ou marque a chave como "diagnostico" — campo que aceita e ignora é pior ` +
          `que campo ausente.`,
      ).not.toEqual([]);
    },
  );

  it.each(editable.map((c) => c.chave))(
    "%s is no longer read directly from the environment outside of authorized modules",
    (key) => {
      const diretos = grep(`env\\.${key}\\b`, SCOPE).filter(
        (file) => !CAN_READ_ENVIRONMENT.includes(file) && !file.endsWith(".test.ts"),
      );
      expect(
        diretos,
        `"${key}" ainda é lida direto do ambiente em: ${diretos.join(", ")}. ` +
          `Enquanto essa leitura existir, ela vence a do banco e o campo da tela ` +
          `não muda nada.`,
      ).toEqual([]);
    },
  );
});

describe("the catalog is consistent with itself", () => {
  it("every diagnostic key explains why it can't be edited", () => {
    const withoutReason = CATALOGO_DA_INSTALACAO.filter(
      (c) => c.controle === "diagnostico" && (!c.motivo || !c.comoTrocar),
    ).map((c) => c.chave);
    expect(
      withoutReason,
      `estas chaves aparecem como não-editáveis sem dizer o porquê nem como trocar: ` +
        `${withoutReason.join(", ")}. A tela mostra esse texto para a pessoa.`,
    ).toEqual([]);
  });

  it("there is no repeated key", () => {
    const keys = CATALOGO_DA_INSTALACAO.map((c) => c.chave);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
