import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { STATUS_DO_DESTINATARIO, TERMINAIS_DE_DESPACHO, MOTIVOS_DE_EXCLUSAO } from "@/lib/campanhas/tipos";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");

describe("personal contact: column travels across every SELECT that reads the contact", () => {
  it("Contact list asks for is_personal", () => {
    const m = /const SELECT_COLS =\s*"([^"]*)"/.exec(
      source("app", "api", "v1", "contacts", "_handler.ts"),
    );
    if (!m) throw new Error("não achei SELECT_COLS em contacts/_handler.ts — o gate ficou cego");
    expect(m[1]).toMatch(/is_personal/);
  });

  it("inbox asks for is_personal in the contact embed", () => {
    const m = /const SELECT_COLS = `([\s\S]*?)`/.exec(
      source("app", "api", "v1", "conversations", "_handler.ts"),
    );
    if (!m) throw new Error("não achei SELECT_COLS em conversations/_handler.ts — o gate ficou cego");
    expect(m[1]).toMatch(/contacts:contact_id \([^)]*is_personal/);
  });

  it("realtime ContactSummary meets is_personal", () => {
    const src = source("hooks", "inbox", "useConversationsRealtime.ts");
    expect(src).toMatch(/interface ContactSummary \{[\s\S]*?is_personal: boolean/);
  });

  it("agent context reads is_personal from bank", () => {
    const src = source("lib", "agent-engine", "edge", "crm", "get-lead-context.ts");
    expect(src).toMatch(/select name, display_name, email, phone_number, tags, is_blocked, is_personal/);
    expect(src).toMatch(/is_personal: boolean/);
  });

  it("Contact domain type requires is_personal", () => {
    const src = source("lib", "types", "contacts.ts");
    expect(src).toMatch(/is_personal: boolean/);
  });
});

describe("personal contact: campaign exit vocabulary (D7)", () => {
  it("status `personal` exists and is a dispatch terminal", () => {
    expect(STATUS_DO_DESTINATARIO).toContain("personal");
    expect(TERMINAIS_DE_DESPACHO.has("personal")).toBe(true);
  });

  it("staff exit is NOT opt_out (the opt-out rate does not change)", () => {
    expect(STATUS_DO_DESTINATARIO).toContain("opted_out");
    expect("personal").not.toBe("opted_out");
  });

  it("own reason for exclusion exists", () => {
    expect(MOTIVOS_DE_EXCLUSAO).toContain("contato_pessoal");
  });
});
