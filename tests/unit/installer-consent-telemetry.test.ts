import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const template = readFileSync(join(ROOT, ".env.hostgator.example"), "utf8");
const install = readFileSync(join(ROOT, "hostgator-setup-kit/install.sh"), "utf8");

function rowsActiveOfKey(text: string, key: string): string[] {
  return text
    .split("\n")
    .map((row) => row.trim())
    .filter((row) => row.startsWith(`${key}=`));
}

describe("telemetry consent on first install", () => {
  it("the template does not decide SENTRY_DSN for the person", () => {
    expect(
      rowsActiveOfKey(template, "SENTRY_DSN"),
      "SENTRY_DSN ativo no template faz load_env marcar a variável como definida e pula a pergunta de consentimento",
    ).toEqual([]);
    expect(template).toContain("# SENTRY_DSN=");
  });

  it("the installer distinguishes first run from an already recorded choice", () => {
    expect(install).toContain('if [ -z "${SENTRY_DSN+x}" ]; then');
    expect(install).toContain('SENTRY_DSN="off"');
    expect(install).toContain('SENTRY_DSN=""');
    expect(install).toContain('envq SENTRY_DSN "${SENTRY_DSN:-}"');
  });

  it("the template documentation explains the three persistent choices", () => {
    expect(template).toContain("O install.sh pergunta na primeira instalação");
    expect(template).toContain("SENTRY_DSN=off");
    expect(template).toContain("SENTRY_DSN=             → aceita o Sentry da comunidade");
    expect(template).toContain("SENTRY_DSN=<seu-dsn>");
  });
});
