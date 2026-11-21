import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

// Load .env and .env.local before importing any app code that validates env vars
for (const envFile of [".env", ".env.local"]) {
  try {
    const path = resolve(process.cwd(), envFile);
    const content = readFileSync(path, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const [key, ...rest] = trimmed.split("=");
      if (key && !process.env[key]) {
        process.env[key] = stripQuotes(rest.join("=").trim());
      }
    }
  } catch {
    // File doesn't exist, skip
  }
}

const URL_DO_PLACEHOLDER = "https://test-placeholder.invalid";
const PLACEHOLDERS: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: URL_DO_PLACEHOLDER,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-placeholder-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "test-placeholder-service-role-key",
};
for (const [chave, valor] of Object.entries(PLACEHOLDERS)) {
  process.env[chave] ??= valor;
}

const HOST_DO_PLACEHOLDER = new URL(URL_DO_PLACEHOLDER).host;
const fetchDoAmbiente = globalThis.fetch;
globalThis.fetch = async (entrada, init) => {
  const url = entrada instanceof Request ? entrada.url : String(entrada);
  if (URL.canParse(url) && new URL(url).host === HOST_DO_PLACEHOLDER) {
    throw new TypeError("fetch failed", {
      cause: new Error(
        `${HOST_DO_PLACEHOLDER} é o placeholder do setup de teste (tests/setup/vitest.setup.ts): nenhum teste unitário fala com um Supabase de verdade`,
      ),
    });
  }
  return fetchDoAmbiente(entrada, init);
};

import "@testing-library/jest-dom/vitest";

const jsdomDoArquivo = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (jsdomDoArquivo) {
  for (const nome of ["localStorage", "sessionStorage"] as const) {
    if (typeof globalThis[nome]?.clear !== "function") {
      Object.defineProperty(globalThis, nome, {
        configurable: true,
        get: () => jsdomDoArquivo.window[nome],
      });
    }
  }
}

// jsdom não implementa ResizeObserver; Radix (ex.: Switch) usa em layout effects.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof document !== "undefined") {
  const { afterEach, vi } = await import("vitest");
  const { cleanup } = await import("@testing-library/react");
  afterEach(async () => {
    cleanup();
    if (vi.isFakeTimers()) return;
    await new Promise((resolver) => setTimeout(resolver, 0));
  });
}

const criarObjectURL = URL.createObjectURL;
if (typeof criarObjectURL === "function") {
  let funciona = true;
  try {
    const urlDeProva = criarObjectURL(new Blob(["prova"], { type: "text/plain" }));
    URL.revokeObjectURL?.(urlDeProva);
  } catch {
    funciona = false;
  }
  if (!funciona) {
    let sequencia = 0;
    URL.createObjectURL = () => `blob:jsdom-test/${++sequencia}`;
    URL.revokeObjectURL = () => {};
  }
}

const { beforeEach } = await import("vitest");
const { esquecerTudo } = await import("@/lib/auth/cache-curto");
beforeEach(() => {
  esquecerTudo();
});
