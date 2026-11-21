import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  INTEGRACAO_DE_SESSAO,
  INTEGRACAO_DE_TRACING,
  integracoesDoCliente,
  isCommunityDsn,
  resolveSentryDsn,
} from "@/lib/sentry/dsn";

const PADRAO_FALSO = [
  { name: "InboundFilters" },
  { name: "Breadcrumbs" },
  { name: INTEGRACAO_DE_SESSAO },
  { name: INTEGRACAO_DE_TRACING },
  { name: "GlobalHandlers" },
] as const;

describe("integracoesDoCliente", () => {
  it("no DSN da comunidade a sessão de release health NÃO vai", () => {
    const saida = integracoesDoCliente(PADRAO_FALSO, true).map((i) => i.name);
    expect(saida).not.toContain(INTEGRACAO_DE_SESSAO);
  });

  it("no DSN da comunidade o tracing/Web Vitals (fonte do crash de PerformanceObserver) NÃO vai", () => {
    const saida = integracoesDoCliente(PADRAO_FALSO, true).map((i) => i.name);
    expect(saida).not.toContain(INTEGRACAO_DE_TRACING);
  });

  it("no DSN da comunidade o RESTO continua — não é desligar telemetria, é escolher o quê", () => {
    // Sem este caso, uma função que devolve `[]` passaria no de cima e mataria o
    // stack trace junto com a sessão, que é o oposto do desenho.
    const saida = integracoesDoCliente(PADRAO_FALSO, true).map((i) => i.name);
    expect(saida).toEqual(["InboundFilters", "Breadcrumbs", "GlobalHandlers"]);
  });

  it("no Sentry do próprio operador vai TUDO, sessão inclusive", () => {
    // A assimetria é deliberada e é a mesma das amostragens: lá o dado não sai da
    // infraestrutura de quem é dono dele, e release health é legítimo.
    const saida = integracoesDoCliente(PADRAO_FALSO, false).map((i) => i.name);
    expect(saida).toEqual(PADRAO_FALSO.map((i) => i.name));
  });

  it("não muta o array que recebeu — o SDK reusa a lista de defaults", () => {
    const entrada = [...PADRAO_FALSO];
    integracoesDoCliente(entrada, true);
    expect(entrada).toHaveLength(PADRAO_FALSO.length);
  });
});

describe("o nome da integração casa com o SDK instalado", () => {
  it("o @sentry/browser instalado ainda chama a integração de sessão assim", () => {
    const store = path.join(process.cwd(), "node_modules", ".pnpm");
    const pastas = readdirSync(store).filter((d) => d.startsWith("@sentry+browser@"));
    expect(
      pastas.length,
      "não achei o @sentry/browser no store do pnpm — ENSINE ESTE TESTE",
    ).toBeGreaterThan(0);

    const fonte = pastas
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
      fonte,
      "não achei o módulo da integração de sessão do @sentry/browser — ENSINE ESTE TESTE",
    ).toBeTruthy();
    expect(fonte).toContain(`name: "${INTEGRACAO_DE_SESSAO}"`);
  });

  it("o @sentry/browser instalado ainda chama a integração de tracing assim", () => {
    const store = path.join(process.cwd(), "node_modules", ".pnpm");
    const pastas = readdirSync(store).filter((d) => d.startsWith("@sentry+browser@"));
    expect(
      pastas.length,
      "não achei o @sentry/browser no store do pnpm — ENSINE ESTE TESTE",
    ).toBeGreaterThan(0);

    const fonte = pastas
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
      fonte,
      "não achei o módulo de tracing do @sentry/browser — ENSINE ESTE TESTE",
    ).toBeTruthy();
    expect(fonte).toContain(`= "${INTEGRACAO_DE_TRACING}"`);
  });
});

describe("o init do cliente honra a política", () => {
  const fonte = readFileSync(path.join(process.cwd(), "instrumentation-client.ts"), "utf8");

  it("passa as integrações como FUNÇÃO, não como array", () => {
    const i = fonte.indexOf("integrations:");
    expect(i, "não achei a chave `integrations` no init — ENSINE ESTE TESTE").toBeGreaterThan(0);

    const trecho = fonte.slice(i, i + 220);
    expect(
      /integrations:\s*\(/.test(trecho),
      "o init voltou a passar `integrations` como ARRAY. Array SOMA aos defaults do " +
        "SDK, então a BrowserSession volta ligada e o Sentry da comunidade recebe " +
        "duas sessões por navegação de cada instalação — que é o defeito medido em " +
        "2026-08-10, com o ingest respondendo 429 a tudo.",
    ).toBe(true);
    expect(trecho).toContain("integracoesDoCliente(");
  });

  it("decide pela mesma pergunta que rege as amostragens", () => {
    expect(fonte).toContain("integracoesDoCliente(padraoDoSdk, community)");
    expect(fonte).toContain("isCommunityDsn(sentryDsn)");
  });
});

describe("o ambiente da suíte desliga a telemetria", () => {
  it("o gerador do .env.e2e escreve SENTRY_DSN=off", () => {
    const gerador = readFileSync(
      path.join(process.cwd(), "scripts/gerar-env-e2e.sh"),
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

  it("e `off` de fato desliga — a guarda acima não vale nada se o valor não desligasse", () => {
    expect(resolveSentryDsn("off")).toBeUndefined();
    // Controle: o vazio NÃO desliga, e é por isso que a linha acima é obrigatória.
    expect(isCommunityDsn(resolveSentryDsn(""))).toBe(true);
  });
});
