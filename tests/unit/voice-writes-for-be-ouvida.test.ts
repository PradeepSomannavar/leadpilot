import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  VOICE_REPLY_BLOCK,
  voiceReplyBlock,
  type ResolvedTurnVoice,
} from "@/lib/agent-engine/agent/turn-voice";

const VOICE: ResolvedTurnVoice = { apiKey: "sk", voiceId: "v1", formato: "ogg_opus" };

describe("the spoken response block", () => {
  it("only enters when the shift is about to speak", () => {
    expect(voiceReplyBlock(null)).toBeNull();
    expect(voiceReplyBlock(VOICE)).toBe(VOICE_REPLY_BLOCK);
  });

  it("asks what makes a voice note good to listen to — short, an idea, without a list or acronym", () => {
    const b = VOICE_REPLY_BLOCK;
    expect(b).toContain("VOICE NOTE");
    expect(b).toContain("20 seconds");
    expect(b).toMatch(/one idea at a time/i);
    expect(b).toMatch(/no lists/i);
    expect(b).toMatch(/acronyms/i);

    expect(b).toContain("in the conversation's language");
  });
});

describe("in the turn, the voice is resolved before `system` — and the block enters it", () => {
  const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

  it("solve the voice → assemble the block → add the `system`, in that order", () => {
    const resolve = source.indexOf("await resolveTurnVoice({");
    const block = source.indexOf("voiceReplyBlock(vozParaEsteTurno)");
    const junta = source.indexOf("const system = blocosResidentes.join(");
    expect(resolve).toBeGreaterThan(-1);
    expect(block).toBeGreaterThan(resolve);
    expect(junta).toBeGreaterThan(block);

    expect(source.split("const system = blocosResidentes.join(").length).toBe(2);
  });

  it("the block goes to the `system` blocks, it is not only calculated", () => {
    expect(source).toMatch(/const blocoDaVoz = voiceReplyBlock\(vozParaEsteTurno\);\s*if \(blocoDaVoz\) blocosResidentes\.push\(blocoDaVoz\);/);
  });
});
