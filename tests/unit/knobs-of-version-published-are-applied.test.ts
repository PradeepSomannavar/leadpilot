import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const CONFIG = path.join("lib", "agent-engine", "agent", "agent-config.ts");

const WITHOUT_CONSUMER_ACCEPTED: Readonly<Record<string, string>> = {


  agentName: "usado apenas no log do run, nunca em decisão",
};

function fieldsOfConfig(): string[] {
  const src = readFileSync(path.join(ROOT, CONFIG), "utf8");
  const ini = src.indexOf("export interface PublishedAgentConfig");
  const end = src.indexOf("interface Row", ini);
  expect(ini, "não achei a interface da config publicada").toBeGreaterThan(-1);
  expect(end, "não achei o fim da interface da config publicada").toBeGreaterThan(ini);
  return [...src.slice(ini, end).matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!);
}


function consumidoresOf(field: string): string[] {
  try {
    const output = execFileSync(
      "git",
      ["grep", "-l", "-e", `agentConfig.${field}`, "-e", `agentConfig?.${field}`, "--", "lib", "workers", "app"],
      { cwd: ROOT, encoding: "utf8" },
    );
    return output.split("\n").filter((f) => f !== "" && !f.includes("agent-config"));
  } catch {

    return [];
  }
}

describe("published version knobs", () => {
  it("the instrument sees (positive control)", () => {
    const fields = fieldsOfConfig();
    expect(fields.length, "a interface da config veio vazia — o parser quebrou").toBeGreaterThan(15);
    expect(fields).toContain("systemPrompt");
    expect(
      consumidoresOf("systemPrompt").length,
      "nem o system_prompt foi encontrado: o grep não está enxergando o repo",
    ).toBeGreaterThan(0);
  });

  it("every loaded field has someone to apply it", () => {
    const orfaos = fieldsOfConfig().filter(
      (c) => !(c in WITHOUT_CONSUMER_ACCEPTED) && consumidoresOf(c).length === 0,
    );
    expect(
      orfaos,
      `campo carregado da versão publicada e nunca aplicado: ${orfaos.join(", ")}. ` +
        "A tela grava, o dono acredita que vale, e o motor ignora. Ligue o campo, " +
        "tire-o da tela, ou declare a dívida em SEM_CONSUMIDOR_ACEITO com o porquê.",
    ).toEqual([]);
  });

  it("history tokens window comes from version, not installation", () => {
    const shift = readFileSync(
      path.join(ROOT, "lib", "agent-engine", "agent", "inbound-turn.ts"),
      "utf8",
    );
    const branch = /const turnContextKnobs =[\s\S]{0,300}?: contextKnobs;/.exec(shift)?.[0] ?? "";
    expect(branch, "não achei a montagem dos knobs do turno").not.toBe("");
    expect(branch).toContain("agentConfig.historyTokenWindow");
    expect(
      branch,
      "o turno voltou a preferir a env ao valor que a tela grava por agente",
    ).not.toContain("deps.knobs.maxContextTokens");
  });
});
