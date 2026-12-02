import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  deveRecusarChamadaPessoal,
  END_REASON_CONTACT_PERSONAL,
} from "@/workers/voice-agent/recusa-bloqueado";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("pure personnel decision", () => {
  it("only true positive refuses (fail-open: null continues as today)", () => {
    expect(deveRecusarChamadaPessoal(true)).toBe(true);
    expect(deveRecusarChamadaPessoal(false)).toBe(false);
    expect(deveRecusarChamadaPessoal(null)).toBe(false);
    expect(deveRecusarChamadaPessoal(undefined)).toBe(false);
  });

  it("the recorded motif is your own, never the blocking motif", () => {
    expect(END_REASON_CONTACT_PERSONAL).toBe("contato_pessoal");
  });
});

describe("the thread uses the decision (not orphan function)", () => {
  it("the worker calls mustRefusePersonalCall before the dialplan", () => {
    const src = withoutComments(source("workers", "voice-agent", "index.ts"));
    expect(src).toMatch(/deveRecusarChamadaPessoal\(contatoDeQuemLiga\?\.is_personal\)/);
    expect(src).toMatch(/END_REASON_CONTACT_PERSONAL/);
  });

  it("the caller's contact loads is_personal from the lookup", () => {
    const src = withoutComments(source("lib", "voip", "resolve-caller.ts"));
    expect(src).toMatch(/is_personal/);
  });
});
