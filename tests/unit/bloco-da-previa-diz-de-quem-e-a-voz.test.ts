import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { blocoDoModoDePrevia } from "@/lib/agent-engine/agent/inbound-turn";

const ROOT = process.cwd();
const INBOUND = path.join(ROOT, "lib/agent-engine/agent/inbound-turn.ts");


const SANDBOX_BEFORE =
  "PREVIEW MODE: propose the reply with send_message. Operations are separate proposals; never say you executed a proposal. No real send happens.";

describe("preview mode block — assisted speaks like the attendant", () => {
  it("⛔ the assisted DOES NOT receive the PREVIEW MODE block (this is the defect of #3757)", () => {
    expect(blocoDoModoDePrevia("assisted")).not.toContain("PREVIEW MODE:");
  });

  it("the assisted receives the ASSISTED MODE block, saying whose voice it is", () => {
    const block = blocoDoModoDePrevia("assisted");
    expect(block).toMatch(/^ASSISTED MODE:/);
    expect(block).toContain("DRAFT");
    expect(block).toContain("human agent will review and send");
    expect(block).toContain("on their behalf");
    expect(block).toContain("Write in the first person");
  });

  it("the assisted prohibits speaking as an AI and prohibits proposing to pass the service", () => {
    const block = blocoDoModoDePrevia("assisted");
    expect(block).toContain("Don't speak as an assistant or as an AI");
    expect(block).toContain("don't say you'll notify, call or transfer to someone");
    expect(block).toContain("don't propose handing off the conversation");
  });

  it("the guarantee that NOTHING is sent survives the separation", () => {


    expect(blocoDoModoDePrevia("assisted")).toContain("No real send happens.");
    expect(blocoDoModoDePrevia("assisted")).toContain("Operations are separate proposals; never say you executed a proposal.");
  });
});

describe("preview mode block — sandbox is the control (does not change)", () => {
  it("the sandbox receives the block from before, byte by byte", () => {
    expect(blocoDoModoDePrevia("sandbox")).toBe(SANDBOX_BEFORE);
  });

  it("the sandbox doesn't talk about the human agent — it is the agent's own test", () => {
    const block = blocoDoModoDePrevia("sandbox");
    expect(block).not.toContain("ASSISTED MODE:");
    expect(block).not.toContain("human agent");
    expect(block).not.toContain("first person");
  });

  it("the two blocks are DIFFERENT — negative control of the function", () => {


    expect(blocoDoModoDePrevia("assisted")).not.toBe(blocoDoModoDePrevia("sandbox"));
  });
});

describe("the shift call site delivers the preview TYPE block", () => {
  const source = fs.readFileSync(INBOUND, "utf8");

  it("o `system` takes `blocoDoModoDePrevia(preview.kind)`, not a fixed literal", () => {
    expect(source).toContain("if (preview) blocosResidentes.push(blocoDoModoDePrevia(preview.kind));");
  });

  it("the PREVIEW MODE literal exists ONCE — within the map, not on the call site", () => {
    const incidents = source.split("'PREVIEW MODE:").length - 1;
    expect(incidents).toBe(1);
    expect(source).not.toMatch(/blocosResidentes\.push\(\s*['"]PREVIEW MODE:/);
  });
});
