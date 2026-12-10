import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  SESSION_INTEGRATION,
  TRACING_INTEGRATION,
  clientIntegrations,
  isCommunityDsn,
  resolveSentryDsn,
} from "@/lib/sentry/dsn";

const PATTERN_FALSE = [
  { name: "InboundFilters" },
  { name: "Breadcrumbs" },
  { name: SESSION_INTEGRATION },
  { name: TRACING_INTEGRATION },
  { name: "GlobalHandlers" },
] as const;

describe("integracoesDoCliente", () => {
  it("in the community DSN the release health session will NOT", () => {
    const output = clientIntegrations(PATTERN_FALSE, true).map((i) => i.name);
    expect(output).not.toContain(SESSION_INTEGRATION);
  });

  it("in the community DSN tracing/Web Vitals (source of the PerformanceObserver crash) will NOT", () => {
    const output = clientIntegrations(PATTERN_FALSE, true).map((i) => i.name);
    expect(output).not.toContain(TRACING_INTEGRATION);
  });

  it("in the community DSN the REST continues — it's not turning off telemetry, it's choosing what", () => {


    const output = clientIntegrations(PATTERN_FALSE, true).map((i) => i.name);
    expect(output).toEqual(["InboundFilters", "Breadcrumbs", "GlobalHandlers"]);
  });

  it("EVERYTHING goes into the operator's own Sentry, including the session", () => {


    const output = clientIntegrations(PATTERN_FALSE, false).map((i) => i.name);
    expect(output).toEqual(PATTERN_FALSE.map((i) => i.name));
  });

  it("does not mutate the array it received — the SDK reuses the list of defaults", () => {
    const entry = [...PATTERN_FALSE];
    clientIntegrations(entry, true);
    expect(entry).toHaveLength(PATTERN_FALSE.length);
  });
});

describe("the name of the integration matches the installed SDK", () => {
  it("the installed @sentry/browser still calls session integration like this", () => {
    const store = path.join(process.cwd(), "node_modules", ".pnpm");
    const folders = readdirSync(store).filter((d) => d.startsWith("@sentry+browser@"));
    expect(
      folders.length,
      "não achei o @sentry/browser no store do pnpm — ENSINE ESTE TESTE",
    ).toBeGreaterThan(0);

    const source = folders
      .map((d) =>
        path.join(
          store,
          d,
          "node_modules/@sentry/browser/build/npm/cjs/prod/integrations/browsersession.js",
        ),
      )
      .map((p) => {
        try {
          return readFileSync(p, "utf8");
        } catch {
          return "";
        }
      })
      .find((c) => c.length > 0);

    expect(
      source,
      "não achei o módulo da integração de sessão do @sentry/browser — ENSINE ESTE TESTE",
    ).toBeTruthy();
    expect(source).toContain(`name: "${SESSION_INTEGRATION}"`);
  });

  it("the installed @sentry/browser still calls the tracing integration like this", () => {
    const store = path.join(process.cwd(), "node_modules", ".pnpm");
    const folders = readdirSync(store).filter((d) => d.startsWith("@sentry+browser@"));
    expect(
      folders.length,
      "não achei o @sentry/browser no store do pnpm — ENSINE ESTE TESTE",
    ).toBeGreaterThan(0);

    const source = folders
      .map((d) =>
        path.join(
          store,
          d,
          "node_modules/@sentry/browser/build/npm/cjs/prod/tracing/browserTracingIntegration.js",
        ),
      )
      .map((p) => {
        try {
          return readFileSync(p, "utf8");
        } catch {
          return "";
        }
      })
      .find((c) => c.length > 0);

    expect(
      source,
      "não achei o módulo de tracing do @sentry/browser — ENSINE ESTE TESTE",
    ).toBeTruthy();
    expect(source).toContain(`= "${TRACING_INTEGRATION}"`);
  });
});

describe("client init honors policy", () => {
  const source = readFileSync(path.join(process.cwd(), "instrumentation-client.ts"), "utf8");

  it("passes integrations as FUNCTION, not as array", () => {
    const i = source.indexOf("integrations:");
    expect(i, "não achei a chave `integrations` no init — ENSINE ESTE TESTE").toBeGreaterThan(0);

    const excerpt = source.slice(i, i + 220);
    expect(
      /integrations:\s*\(/.test(excerpt),
      "o init voltou a passar `integrations` como ARRAY. Array SOMA aos defaults do " +
        "SDK, então a BrowserSession volta ligada e o Sentry da comunidade recebe " +
        "duas sessões por navegação de cada instalação — que é o defeito medido em " +
        "2026-08-10, com o ingest respondendo 429 a tudo.",
    ).toBe(true);
    expect(excerpt).toContain("clientIntegrations(");
  });

  it("decides using the same question that governs sampling", () => {
    expect(source).toContain("clientIntegrations(padraoDoSdk, community)");
    expect(source).toContain("isCommunityDsn(sentryDsn)");
  });
});

describe("the suite environment turns off telemetry", () => {
  it("the .env.e2e generator writes SENTRY_DSN=off", () => {
    const gerador = readFileSync(
      path.join(process.cwd(), "scripts/generate-e2e-env.sh"),
      "utf8",
    );
    expect(
      /^SENTRY_DSN=off$/m.test(gerador),
      "o ambiente da suíte voltou a ficar sem SENTRY_DSN. Sem a chave, " +
        "`resolveSentryDsn` cai no DSN da comunidade e a suíte passa a MANDAR DADO " +
        "para o Sentry de produção do projeto — e a cor do CI volta a depender do " +
        "estado de cobrança de um terceiro.",
    ).toBe(true);
  });

  it("and `off` actually turns off — the above guard is worthless if the value didn't turn off", () => {
    expect(resolveSentryDsn("off")).toBeUndefined();

    expect(isCommunityDsn(resolveSentryDsn(""))).toBe(true);
  });
});
