import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const PLATFORM = readFileSync(
  path.join(process.cwd(), "lib", "agent-engine", "playbooks", "platform.md"),
  "utf8",
);

describe("platform.md não impõe apresentação ao agente", () => {
  it("não manda se apresentar como assistente virtual", () => {
    expect(PLATFORM).not.toMatch(/apresente-se como assistente virtual/i);
    expect(PLATFORM).not.toMatch(/Você é um assistente virtual/i);
  });

  it("mantém a regra de não afirmar ser humano e de responder com honestidade", () => {
    expect(PLATFORM).toMatch(/Nunca afirme ser humano/);
    expect(PLATFORM).toMatch(/responda com honestidade/);
  });
});
