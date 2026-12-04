import { afterEach, describe, expect, it, vi } from "vitest";

import type * as ScrubReal from "@/lib/sentry/scrub";

const scrub = vi.hoisted(() => ({ desligado: false }));
vi.mock("@/lib/sentry/scrub", async (importOriginal) => {
  const real = await importOriginal<typeof ScrubReal>();
  return { ...real, scrubMessage: (s: string) => (scrub.desligado ? s : real.scrubMessage(s)) };
});

import { normalizarErro, redigirMensagemDoProvedor } from "@/lib/agent-engine/edge/llm/run-model-call";
import { scrubMessage } from "@/lib/sentry/scrub";

afterEach(() => {
  scrub.desligado = false;
});

// Real format (prefix + 36 hex + 64 hex), invented values.
const KEY_JEV = `apikey_${"a1b2c3d4".repeat(4)}abcd_${"0f1e2d3c".repeat(8)}`;

describe("Jev's key is redacted", () => {
  it("on an error that echoes the key, the recorded message does not contain it", () => {
    const error = Object.assign(new Error(`invalid api key: ${KEY_JEV} (request 42)`), { status: 401 });
    const { error_message, error_code } = normalizarErro(error);
    expect(error_message).not.toContain(KEY_JEV);
    expect(error_message).not.toMatch(/0f1e2d3c/);
    expect(error_message).toContain("[CHAVE]");
    expect(error_code).toBe("credencial_recusada");
  });

  it("the telemetry writer also erases it in its entirety, without leaving a numeric piece", () => {
    const output = scrubMessage(`falhou com ${KEY_JEV}`);
    expect(output).toBe("falhou com [CHAVE]");
  });

  it("the SEGREDO editor erases it alone, without the scrub behind it", () => {
    scrub.desligado = true;
    const output = redigirMensagemDoProvedor(`invalid api key: ${KEY_JEV} (request 42)`);
    expect(output).toBe("invalid api key: [CHAVE] (request 42)");
  });

  it("Ordinary text with the word apikey is not played", () => {
    expect(scrubMessage("faltou a apikey_ no cabeçalho")).toBe("faltou a apikey_ no cabeçalho");
  });
});

describe("the keys from other providers as well", () => {
  it.each([
    ["Anthropic", "sk-ant-api03-AbCdEfGhIjKlMnOp"],
    ["OpenRouter", "sk-or-v1-0123456789abcdef"],
    ["Google", "AIzaSyA-0123456789abcdefgh"],
  ])("%s drops in the text", (name, key) => {
    const output = redigirMensagemDoProvedor(`chave recusada: ${key}`);
    expect(output).not.toContain(key);
    expect(output).toContain("[CHAVE]");
  });

  it.each([
    ["Authorization: Bearer tok_abcdefghijklmnop"],
    ["bearer tok_abcdefghijklmnop"],
    ["x-api-key=tok_abcdefghijklmnop"],
  ])("the echoed header: %s", (text) => {


    const output = redigirMensagemDoProvedor(text);
    expect(output).not.toContain("tok_abcdefghijklmnop");
  });
});
