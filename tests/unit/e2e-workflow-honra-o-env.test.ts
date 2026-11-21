import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const RAIZ = path.resolve(__dirname, "../..");

const workflow = fs.readFileSync(path.join(RAIZ, ".github/workflows/e2e.yml"), "utf8");
const config = fs.readFileSync(path.join(RAIZ, "playwright.config.ts"), "utf8");
const packageJson = JSON.parse(fs.readFileSync(path.join(RAIZ, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

const COMANDOS: string[] = workflow
  .split("\n")
  .filter((l) => !l.trim().startsWith("#"))
  .map((l) => l.trim());

/** Índice do primeiro comando que casa, ou -1. */
function primeiroIndice(padrao: RegExp): number {
  return COMANDOS.findIndex((l) => padrao.test(l));
}

const GERA_ENV = /pnpm (e2e:env|exec .*gerar-env-e2e)|bash scripts\/gerar-env-e2e\.sh/;
const CONSOME_ENV = /pnpm (test:e2e|e2e:build)|playwright test/;

describe("o workflow do e2e honra o contrato de ambiente que a suíte exige", () => {
  it("a suíte de fato exige o .env.e2e (guarda de vacuidade)", () => {
    expect(config).toMatch(/\.env\.e2e/);
    expect(config, "a exigência tem de FALHAR, não avisar").toMatch(/throw new Error/);
  });

  it("o script que gera o arquivo existe e está no package.json", () => {
    expect(packageJson.scripts["e2e:env"]).toBeTruthy();
    expect(fs.existsSync(path.join(RAIZ, "scripts/gerar-env-e2e.sh"))).toBe(true);
  });

  it("algum passo do workflow gera o .env.e2e ANTES de qualquer passo que o consuma", () => {
    const gera = primeiroIndice(GERA_ENV);
    const consome = primeiroIndice(CONSOME_ENV);

    // Sem consumidor nenhum o caso seria vácuo: nada a ordenar.
    expect(consome, "nenhum passo do workflow roda a suíte — o padrão envelheceu").toBeGreaterThan(
      -1,
    );
    expect(
      gera,
      "nenhum passo gera o .env.e2e; a suíte vai morrer em 'Falta o .env.e2e'",
    ).toBeGreaterThan(-1);
    expect(
      gera,
      "o .env.e2e é gerado DEPOIS de quem precisa dele — existir não basta, tem de vir antes",
    ).toBeLessThan(consome);
  });

  it("nenhum segredo do produto é redigitado no workflow", () => {
    const DO_ENV_E2E = [
      "INTERNAL_SECRET",
      "CPF_ENCRYPTION_KEY",
      "WAHA_BYO_ENCRYPTION_KEY",
      "AI_CRED_AES_KEY",
      "WAHA_API_KEY",
      "UPSTASH_REDIS_REST_TOKEN",
      "SUPABASE_DB_URL",
    ];

    // Só linhas de conteúdo: um comentário que MENCIONA a variável (e vários
    // mencionam, é onde a história está escrita) não é uma segunda fonte.
    const atribuicoes = workflow
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .filter((l) => DO_ENV_E2E.some((k) => new RegExp(`(^|\\s)${k}\\s*[:=]`).test(l)));

    expect(
      atribuicoes,
      "estas variáveis vêm do .env.e2e; redigitá-las cria uma segunda fonte que já divergiu uma vez",
    ).toEqual([]);
  });

  it("o workflow publica o .env.e2e no ambiente do job (a fonte única de fato chega)", () => {
    const publica = COMANDOS.some((l) => /\.env\.e2e.*GITHUB_ENV/.test(l));
    expect(publica, "ninguém publica o .env.e2e — o processo de teste fica sem os segredos").toBe(
      true,
    );
  });

  it("o build do job é o que embute as NEXT_PUBLIC_* do ambiente de teste", () => {
    const buildPuro = COMANDOS.some((l) => /^run: pnpm build$/.test(l) || /^pnpm build$/.test(l));
    expect(
      buildPuro,
      "o workflow do e2e builda com o env errado — use `pnpm e2e:build`",
    ).toBe(false);
    expect(packageJson.scripts["e2e:build"]).toBeTruthy();
  });

  it("o WAHA do CI sobe sem exigir chave — ele nasce antes de o .env.e2e existir", () => {
    const inicio = workflow.indexOf("name: Subir WAHA e o par Redis da VPS fresca");
    expect(inicio, "o passo que sobe o WAHA sumiu — este caso virou peso morto").toBeGreaterThan(-1);
    const servico = workflow.slice(inicio, workflow.indexOf("\n      - ", inicio));
    expect(
      servico,
      "sem WAHA_NO_API_KEY o contêiner do CI sorteia uma chave no boot e o CRM toma 401",
    ).toMatch(/WAHA_NO_API_KEY\s*:\s*["']?(true|True|1)/);
  });
});
