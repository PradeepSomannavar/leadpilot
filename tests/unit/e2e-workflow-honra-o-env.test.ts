import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/e2e.yml"), "utf8");
const config = fs.readFileSync(path.join(ROOT, "playwright.config.ts"), "utf8");
const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

const COMMANDS: string[] = workflow
  .split("\n")
  .filter((l) => !l.trim().startsWith("#"))
  .map((l) => l.trim());


function firstIndex(pattern: RegExp): number {
  return COMMANDS.findIndex((l) => pattern.test(l));
}

const GENERATES_ENV = /pnpm (e2e:env|exec .*generate-e2e-env)|bash scripts\/generate-e2e-env\.sh/;
const CONSUMES_ENV = /pnpm (test:e2e|e2e:build)|playwright test/;

describe("e2e workflow honors the environment contract that the suite requires", () => {
  it("the suite in fact requires .env.e2e (vacuity guard)", () => {
    expect(config).toMatch(/\.env\.e2e/);
    expect(config, "a exigência tem de FALHAR, não avisar").toMatch(/throw new Error/);
  });

  it("the script that generates the file exists and is in package.json", () => {
    expect(packageJson.scripts["e2e:env"]).toBeTruthy();
    expect(fs.existsSync(path.join(ROOT, "scripts/generate-e2e-env.sh"))).toBe(true);
  });

  it("some workflow step generates the .env.e2e BEFORE any step that consumes it", () => {
    const generates = firstIndex(GENERATES_ENV);
    const consumes = firstIndex(CONSUMES_ENV);


    expect(consumes, "nenhum passo do workflow roda a suíte — o padrão envelheceu").toBeGreaterThan(
      -1,
    );
    expect(
      generates,
      "nenhum passo gera o .env.e2e; a suíte vai morrer em 'Falta o .env.e2e'",
    ).toBeGreaterThan(-1);
    expect(
      generates,
      "o .env.e2e é gerado DEPOIS de quem precisa dele — existir não basta, tem de vir antes",
    ).toBeLessThan(consumes);
  });

  it("no product secrets are re-entered in the workflow", () => {
    const ENV_AND_2_AND = [
      "INTERNAL_SECRET",
      "CPF_ENCRYPTION_KEY",
      "WAHA_BYO_ENCRYPTION_KEY",
      "AI_CRED_AES_KEY",
      "WAHA_API_KEY",
      "UPSTASH_REDIS_REST_TOKEN",
      "SUPABASE_DB_URL",
    ];



    const assignments = workflow
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .filter((l) => ENV_AND_2_AND.some((k) => new RegExp(`(^|\\s)${k}\\s*[:=]`).test(l)));

    expect(
      assignments,
      "estas variáveis vêm do .env.e2e; redigitá-las cria uma segunda fonte que já divergiu uma vez",
    ).toEqual([]);
  });

  it("the workflow publishes the .env.e2e in the job environment (the single source actually arrives)", () => {
    const publicValue = COMMANDS.some((l) => /\.env\.e2e.*GITHUB_ENV/.test(l));
    expect(publicValue, "ninguém publica o .env.e2e — o processo de teste fica sem os segredos").toBe(
      true,
    );
  });

  it("the job build is what embeds the NEXT_PUBLIC_* of the test environment", () => {
    const buildPure = COMMANDS.some((l) => /^run: pnpm build$/.test(l) || /^pnpm build$/.test(l));
    expect(
      buildPure,
      "o workflow do e2e builda com o env errado — use `pnpm e2e:build`",
    ).toBe(false);
    expect(packageJson.scripts["e2e:build"]).toBeTruthy();
  });

  it("CI's WAHA goes up without requiring a key — it's born before .env.e2e exists", () => {
    const start = workflow.indexOf("name: Subir WAHA e o par Redis da VPS fresca");
    expect(start, "o passo que sobe o WAHA sumiu — este caso virou peso morto").toBeGreaterThan(-1);
    const service = workflow.slice(start, workflow.indexOf("\n      - ", start));
    expect(
      service,
      "sem WAHA_NO_API_KEY o contêiner do CI sorteia uma chave no boot e o CRM toma 401",
    ).toMatch(/WAHA_NO_API_KEY\s*:\s*["']?(true|True|1)/);
  });
});
