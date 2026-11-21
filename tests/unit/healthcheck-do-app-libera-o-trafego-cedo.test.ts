import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const COMPOSE = readFileSync(join(process.cwd(), "docker-compose.prod.yml"), "utf8").split("\n");

/** As linhas do serviço `app` (de `  app:` até o próximo serviço de 2 espaços). */
function blocoDoApp(): string[] {
  const inicio = COMPOSE.findIndex((l) => l === "  app:");
  if (inicio < 0) throw new Error("serviço app não encontrado em docker-compose.prod.yml");
  const fim = COMPOSE.findIndex((l, i) => i > inicio && /^ {2}[a-z][\w-]*:\s*$/.test(l));
  return COMPOSE.slice(inicio, fim < 0 ? undefined : fim);
}

/** As linhas do `healthcheck:` do app (as mais indentadas que ele). */
function healthcheckDoApp(): string[] {
  const app = blocoDoApp();
  const i = app.findIndex((l) => /^ {4}healthcheck:\s*$/.test(l));
  if (i < 0) throw new Error("o app não tem healthcheck");
  const resto = app.slice(i + 1);
  const fim = resto.findIndex((l) => l.trim() !== "" && !/^ {6}/.test(l));
  return resto.slice(0, fim < 0 ? undefined : fim).filter((l) => !l.trim().startsWith("#"));
}

function segundos(chave: string): number {
  const linha = healthcheckDoApp().find((l) => l.trim().startsWith(`${chave}:`));
  if (!linha) throw new Error(`healthcheck do app sem ${chave}`);
  const m = /:\s*(\d+)(s|m)?\s*$/.exec(linha);
  if (!m) throw new Error(`${chave} ilegível: ${linha.trim()}`);
  return Number(m[1]) * (m[2] === "m" ? 60 : 1);
}

function numero(chave: string): number {
  const linha = healthcheckDoApp().find((l) => l.trim().startsWith(`${chave}:`));
  if (!linha) throw new Error(`healthcheck do app sem ${chave}`);
  return Number(linha.split(":")[1]?.trim());
}

describe("healthcheck do app: o tráfego volta cedo depois de uma atualização", () => {
  it("pergunta a cada 10 s no máximo — é a janela de 404 depois do up -d", () => {
    expect(segundos("interval")).toBeLessThanOrEqual(10);
  });

  it("a tolerância para declarar o app doente continua em pelo menos 150 s", () => {
    expect(segundos("interval") * numero("retries")).toBeGreaterThanOrEqual(150);
  });

  it("não usa start_interval: o Compose 2.17 recusa o arquivo inteiro com essa chave", () => {
    expect(healthcheckDoApp().some((l) => l.trim().startsWith("start_interval:"))).toBe(false);
  });
});
