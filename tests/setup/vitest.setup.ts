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

const URL_OF_PLACEHOLDER = "https://test-placeholder.invalid";
const PLACEHOLDERS: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: URL_OF_PLACEHOLDER,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-placeholder-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "test-placeholder-service-role-key",
};
for (const [keyLocal, valueLocal] of Object.entries(PLACEHOLDERS)) {
  process.env[keyLocal] ??= valueLocal;
}

const HOST_OF_PLACEHOLDER = new URL(URL_OF_PLACEHOLDER).host;
const fetchOfEnvironment = globalThis.fetch;
globalThis.fetch = async (entry, init) => {
  const url = entry instanceof Request ? entry.url : String(entry);
  if (URL.canParse(url) && new URL(url).host === HOST_OF_PLACEHOLDER) {
    throw new TypeError("fetch failed", {
      cause: new Error(
        `${HOST_OF_PLACEHOLDER} é o placeholder do setup de teste (tests/setup/vitest.setup.ts): nenhum teste unitário fala com um Supabase de verdade`,
      ),
    });
  }
  return fetchOfEnvironment(entry, init);
};

import "@testing-library/jest-dom/vitest";

const jsdomOfFile = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (jsdomOfFile) {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    if (typeof globalThis[name]?.clear !== "function") {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get: () => jsdomOfFile.window[name],
      });
    }
  }
}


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
    await new Promise((resolvesLocal) => setTimeout(resolvesLocal, 0));
  });
}

const createObjectURL = URL.createObjectURL;
if (typeof createObjectURL === "function") {
  let works = true;
  try {
    const urlOfProof = createObjectURL(new Blob(["prova"], { type: "text/plain" }));
    URL.revokeObjectURL?.(urlOfProof);
  } catch {
    works = false;
  }
  if (!works) {
    let sequence = 0;
    URL.createObjectURL = () => `blob:jsdom-test/${++sequence}`;
    URL.revokeObjectURL = () => {};
  }
}

const { beforeEach } = await import("vitest");
const { clearAll: forgetEverything } = await import("@/lib/auth/short-lived-cache");
beforeEach(() => {
  forgetEverything();
});
