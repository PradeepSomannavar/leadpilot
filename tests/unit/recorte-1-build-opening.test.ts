import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import * as aberturaCheckpoint from "@/lib/agent-engine/agent/abertura/checkpoint";
import * as aberturaRitual from "@/lib/agent-engine/agent/abertura/ritual";
import * as turno from "@/lib/agent-engine/agent/inbound-turn";

const DIR = join(process.cwd(), "lib", "agent-engine", "agent");
const read = (name: string): string => readFileSync(join(DIR, name), "utf8");

const SYMBOLS_CROP = [
  "buildOpeningMessage",
  "ritualBlocks",
  "CHECKPOINT_INSTRUCTION",
  "checkpointContentSchema",
  "parseCheckpointText",
] as const;

describe("the tests grep continues to find cut 1 in inbound-turn", () => {
  it("the shift file quotes each symbol it re-exports", () => {
    const source = read("inbound-turn.ts");
    for (const symbol of SYMBOLS_CROP) {
      expect(source, `inbound-turn.ts não cita ${symbol} — o grep dos testes quebra`).toContain(
        symbol,
      );
    }
  });

  it("the reexport is the SAME object as the new module — there is no divergent copy", () => {
    expect(turno.buildOpeningMessage).toBe(aberturaRitual.buildOpeningMessage);
    expect(turno.ritualBlocks).toBe(aberturaRitual.ritualBlocks);
    expect(turno.CHECKPOINT_INSTRUCTION).toBe(aberturaCheckpoint.CHECKPOINT_INSTRUCTION);
    expect(turno.parseCheckpointText).toBe(aberturaCheckpoint.parseCheckpointText);
    expect(turno.checkpointContentSchema).toBe(aberturaCheckpoint.checkpointContentSchema);
  });

  it("the cut types continue to be exported via inbound-turn", () => {
    const previous: turno.LeadCheckpointRow | null = null;
    const content: turno.CheckpointContent | null = null;
    expect(previous).toBeNull();
    expect(content).toBeNull();
  });

  it("the new module does not import back from inbound-turn — no cycle", () => {


    const returnsToShift = /from ["'][^"']*inbound-turn["']/;
    expect(read(join("abertura", "checkpoint.ts"))).not.toMatch(returnsToShift);
    expect(read(join("abertura", "ritual.ts"))).not.toMatch(returnsToShift);
  });
});

describe("the opening continues assembling what it was assembling", () => {
  const context = { contact: { name: "Client", email: null }, messages: [] } as never;

  it("the ritual returns with checkpoint, accumulated summary and funnel status", () => {
    const t = turno.ritualBlocks(null, null, context, "sem notas", false).join("\n");
    expect(t).toContain("## Previous checkpoint — written BEFORE the customer's last message");
    expect(t).toContain("## Running summary of the conversation");
    expect(t).toContain("## Pipeline status");
  });

  it("no text in current message, opening promises no priority font", () => {
    const opening = turno.buildOpeningMessage(null, null, context, "sem notas");
    expect(opening).toContain("New support turn:");
    expect(opening).toContain("## The customer's current message");
    expect(opening).toContain("There's no usable text in the most recent message.");
    expect(opening).not.toContain("## The customer's current message — priority source");
  });

  it("with text, the opening declares the priority font and brings the text", () => {
    const opening = turno.buildOpeningMessage(
      null,
      null,
      context,
      "sem notas",
      false,
      [],
      "",
      "Quero agendar com a Drª Mara.",
    );
    expect(opening).toContain("## The customer's current message — priority source");
    expect(opening).toContain("Quero agendar com a Drª Mara.");
  });
});

describe("frontier — follow-up and case response do not speak of “current inbound”", () => {
  it.each(["followup-turn.ts", "case-reply-turn.ts"])(
    "%s does not call the inbound opening nor the current message symbol",
    (file) => {
      const source = read(file);


      expect(source, `${file} chama buildOpeningMessage`).not.toContain("buildOpeningMessage");


      expect(source, `${file} cita símbolo de mensagem atual`).not.toMatch(
        /currentInboundText|claimsCurrentInboundIsEmpty|mensagemAtual/,
      );
    },
  );
});
