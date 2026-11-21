import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const TURNO = readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("a voz do turno recebe a CONVERSA, não só a mensagem (#4345)", () => {
  it("inbound-turn entrega à decisão os textos do cliente no histórico carregado", () => {
    expect(TURNO).toMatch(
      /inboundTexts:\s*textosDoClienteNoHistorico\(\s*openingContext\.context\.messages\s*,\s*currentInboundText\s*\)/,
    );
  });
});
