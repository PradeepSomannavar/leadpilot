import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "workers/voice-agent/index.ts"), "utf8");

function bodyOf(name: string): string {
  const start = SOURCE.indexOf(`async function ${name}(`);
  expect(start, `função ${name} sumiu do worker de voz`).toBeGreaterThan(-1);
  const end = SOURCE.indexOf("\nfunction ", start + 1);
  return SOURCE.slice(start, end === -1 ? undefined : end);
}

describe("voice × stopped organization", () => {
  it("matter the single ruler", () => {
    expect(SOURCE).toMatch(/import \{ isOperating \} from "@\/lib\/organization\/operante";/);
  });

  it("reads org status and terminates BEFORE mounting voice agent", () => {
    const body = bodyOf("handleAudioSocketConnection");
    expect(body).toMatch(/\.from\("organizations"\)\s*\.select\("status"\)/);
    const veto = body.indexOf("isOperating(");
    const agent = body.indexOf("getActiveVoiceAgent(");
    expect(veto).toBeGreaterThan(-1);
    expect(agent).toBeGreaterThan(veto);
    expect(body.slice(veto, agent)).toMatch(/voz_org_suspensa[\s\S]{0,200}socket\.end\(\);\s*return;/);
  });
});
