import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cabecalhosDeAtribuicaoOpenRouter } from "@/lib/agent-engine/edge/llm/providers";

const BEFORE = {
  url: process.env.OPENROUTER_APP_URL,
  titulo: process.env.OPENROUTER_APP_TITLE,
};

beforeEach(() => {
  delete process.env.OPENROUTER_APP_URL;
  delete process.env.OPENROUTER_APP_TITLE;
});

afterEach(() => {
  if (BEFORE.url === undefined) delete process.env.OPENROUTER_APP_URL;
  else process.env.OPENROUTER_APP_URL = BEFORE.url;
  if (BEFORE.titulo === undefined) delete process.env.OPENROUTER_APP_TITLE;
  else process.env.OPENROUTER_APP_TITLE = BEFORE.titulo;
});

describe("OpenRouter assignment comes from the installation, never from the code", () => {
  it("no env, NO headers are sent", () => {


    expect(cabecalhosDeAtribuicaoOpenRouter()).toBeUndefined();
  });

  it("only white space counts as empty", () => {
    process.env.OPENROUTER_APP_URL = "   ";
    process.env.OPENROUTER_APP_TITLE = "\t";
    expect(cabecalhosDeAtribuicaoOpenRouter()).toBeUndefined();
  });

  it("with env, the headers come out with the value of WHO INSTALLED", () => {
    process.env.OPENROUTER_APP_URL = "https://crm.exemplo.com.br";
    process.env.OPENROUTER_APP_TITLE = "CRM da Exemplo";
    expect(cabecalhosDeAtribuicaoOpenRouter()).toEqual({
      "HTTP-Referer": "https://crm.exemplo.com.br",
      "X-Title": "CRM da Exemplo",
    });
  });

  it("one without the other is valid — whoever only fills in the title does not win Referer", () => {
    process.env.OPENROUTER_APP_TITLE = "CRM da Exemplo";
    expect(cabecalhosDeAtribuicaoOpenRouter()).toEqual({ "X-Title": "CRM da Exemplo" });
  });

  it("none of the OpenRouter paths carry literal host or tag", () => {
    const files = [
      "lib/agent-engine/edge/llm/providers.ts",
      "lib/ai/runtime/agent.ts",
      "lib/instalacao/prova-de-credito.ts",
      "lib/messaging/media/escada-de-transcricao.ts",
    ];
    for (const rel of files) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const source = require("node:fs").readFileSync(rel, "utf8") as string;
      const literals = source.match(/["'](?:HTTP-Referer|X-Title)["']\s*:\s*["'][^"']+["']/g) ?? [];
      expect(literals, `${rel} não pode fixar HTTP-Referer/X-Title no código`).toEqual([]);
    }
  });
});
