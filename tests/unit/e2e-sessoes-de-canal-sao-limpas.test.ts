import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { NOMES_DE_SESSAO_E2E, ehNomeDeSessaoE2E } from "@/lib/channels/sessoes-e2e";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const CONFIG = read("playwright.config.ts");
const TEARDOWN = read("tests/e2e/global-teardown.ts");
const CLEANUP = read("scripts/cleanup-e2e-channel-sessions.ts");

describe("channel sessions created by E2E", () => {
  it("retains the three recognizable legacy names", () => {
    expect(NOMES_DE_SESSAO_E2E).toEqual([
      "e2e-queue-session",
      "e2e-radar-session",
      "e2e-numero-conectado",
    ]);
    expect(ehNomeDeSessaoE2E("canal-real")).toBe(false);
  });

  it("Playwright calls cleanup even when a spec fails", () => {
    expect(CONFIG).toContain('globalTeardown: "./tests/e2e/global-teardown.ts"');
    expect(TEARDOWN).toContain("limparSessoesDeCanalE2E");
  });

  it("cleanup refuses remote target and removes dependencies before session", () => {
    const clearsConversations = /from\("conversations"\)\s*\.delete\(\)/;
    const clearsSessions = /from\("channel_sessions"\)\s*\.delete\(\)/;

    expect(CLEANUP).toContain("destinoEhLocal(credenciais.url)");
    expect(CLEANUP).toMatch(clearsConversations);
    expect(CLEANUP).toContain('from("channel_session_health")');
    expect(CLEANUP).toMatch(clearsSessions);

    const conversations = CLEANUP.search(clearsConversations);
    const sessions = CLEANUP.search(clearsSessions);
    expect(conversations).toBeGreaterThan(-1);
    expect(sessions).toBeGreaterThan(conversations);
  });
});
