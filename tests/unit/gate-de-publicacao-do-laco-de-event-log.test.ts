import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  MARCA_LACO_CARREGADO,
  _reiniciarProntidaoDoLaco,
  carregarDepsDoLaco,
  prontidaoDoLacoDeEventLog,
} from "@/lib/event-log/drain-loop";

const RAIZ = join(__dirname, "..", "..");
const FLUXO = readFileSync(join(RAIZ, ".github", "workflows", "publish-image.yml"), "utf8");
const SONDA = readFileSync(join(RAIZ, "scripts", "sonda-do-laco-de-event-log.ts"), "utf8");
const JOB_DE_FUNDO = "imagens-de-fundo-sobem";

/** O bloco de um job do fluxo: do `  nome:` até a linha seguinte com 2 espaços de indentação. */
function blocoDoJob(nome: string): string {
  const inicio = FLUXO.indexOf(`\n  ${nome}:`);
  expect(inicio, `job ${nome} não existe em publish-image.yml`).toBeGreaterThan(-1);
  const resto = FLUXO.slice(inicio + 1);
  const fim = resto.search(/\n  [a-zA-Z0-9_-]+:\n/);
  return fim === -1 ? resto : resto.slice(0, fim);
}

describe("o sinal de prontidão do laço do event_log (#604)", () => {
  it("sem o laço carregado, a prontidão denuncia — e não fica em silêncio", async () => {
    _reiniciarProntidaoDoLaco();
    expect(prontidaoDoLacoDeEventLog()).toEqual({ carregado: false, motivo: expect.any(String) });

    const avisos: string[] = [];
    const erros: string[] = [];
    const log = {
      info: () => {},
      warn: (m: string) => void avisos.push(String(m)),
      error: (m: string) => void erros.push(String(m)),
    } as unknown as Parameters<typeof carregarDepsDoLaco>[0];

    const deps = await carregarDepsDoLaco(log);
    const estado = prontidaoDoLacoDeEventLog();

    expect(estado.carregado).toBe(deps !== null);
    if (deps === null) {
      expect(estado.motivo).toBeTruthy();
      expect(erros.join("\n")).toContain(String(estado.motivo));
    } else {
      expect(erros).toHaveLength(0);
    }
    // 60s: o teste importa a cadeia REAL de boot (drain + handlers + admin) dentro
    // do vitest. Em máquina carregada esses imports passaram de 15s e o caso
    // morria por timeout — falso vermelho que não fala nada sobre o código.
  }, 60_000);

  it("a marca que a sonda procura é a MESMA que o laço emite", () => {
    expect(MARCA_LACO_CARREGADO).toMatch(/event-log drain: loop loaded/);
    expect(SONDA).toContain("MARCA_LACO_CARREGADO");
    expect(SONDA).toContain("carregarDepsDoLaco(");
  });

  it("o `/healthz` do worker publica a prontidão nos TRÊS ramos — 503 do drain da IA, 200 e 503 do banco", () => {
    const HEALTHZ = readFileSync(join(RAIZ, "workers", "agent-worker", "healthz.ts"), "utf8");
    const publicacoes = [
      ...HEALTHZ.matchAll(/event_log_drain:\s*prontidaoDoLacoDeEventLog\(\)/g),
    ].map((m) => m.index ?? -1);
    expect(publicacoes, "a prontidão tem que aparecer nos três ramos").toHaveLength(3);
    const ramoIaParada = HEALTHZ.indexOf("if (ia_drain.parado)");
    const ramoOk = HEALTHZ.indexOf('status: "ok"');
    const ramoBancoFora = HEALTHZ.indexOf("queue: null");
    expect(ramoIaParada).toBeGreaterThan(-1);
    expect(ramoOk).toBeGreaterThan(ramoIaParada);
    expect(ramoBancoFora).toBeGreaterThan(ramoOk);
    expect(publicacoes[0]).toBeGreaterThan(ramoIaParada);
    expect(publicacoes[0]).toBeLessThan(ramoOk);
    expect(publicacoes[1]).toBeGreaterThan(ramoOk);
    expect(publicacoes[1]).toBeLessThan(ramoBancoFora);
    expect(publicacoes[2]).toBeGreaterThan(ramoBancoFora);
  });
});

describe("o gate de publicação das imagens de fundo (#604)", () => {
  it("constrói o worker E o scheduler, na mesma imagem que o build-and-push publica", () => {
    const job = blocoDoJob(JOB_DE_FUNDO);
    expect(job).toContain("Dockerfile.worker");
    expect(job).toContain("Dockerfile.scheduler");
    expect(job).toContain("deskcomm-worker:pr");
    expect(job).toContain("deskcomm-scheduler:pr");
  });

  it("exige o laço carregado e a linha do event-log-drain no crontab — não só contêiner de pé", () => {
    const job = blocoDoJob(JOB_DE_FUNDO);
    expect(job).toContain("sonda-do-laco-de-event-log.ts");
    expect(job).toContain('"ok":true');
    expect(job).toContain("event_log_drain");
    expect(job).toContain("/healthz");
    expect(job).toContain("api/v1/cron/event-log-drain");
    // "Contêiner de pé" seria `docker ps` e mais nada: o defeito da #648 passa
    // por esse teste. O job tem que falhar por conteúdo, não por existência.
    expect(job).not.toMatch(/^\s+run: \|\n\s+docker ps -q/m);
  });

  it("entra por baixo da fachada `imagens-ok` — sem criar check obrigatório novo", () => {
    const fachada = blocoDoJob("imagens-ok");
    expect(fachada).toMatch(new RegExp(`needs: \\[[^\\]]*${JOB_DE_FUNDO}`));
    expect(fachada).toContain("FUNDO: ${{ needs." + JOB_DE_FUNDO + ".result }}");
    expect(fachada).toContain('[ "$FUNDO" = "success" ]');
    // `always()` na fachada é o que faz um job pulado reprovar em vez de sumir.
    expect(fachada).toContain("if: always()");
  });

  it("só pula em PR que não alcança imagem: em tag e na main ele roda", () => {
    const job = blocoDoJob(JOB_DE_FUNDO);
    expect(job.match(/^\s{4}if:.*$/gm)).toEqual([
      "    if: needs.a-tag-veio-da-main.outputs.imagem == 'sim'",
    ]);
    expect(FLUXO).toContain('if [ "${GITHUB_EVENT_NAME}" != "pull_request" ]; then\n            echo "imagem=sim"');
    expect(job).toMatch(/^\s{4}permissions:\n\s{6}contents: read$/m);
  });

  it("o canal `stable` não anda sobre um worker/scheduler que não sobe", () => {
    const promover = blocoDoJob("promover-stable");
    expect(promover).toMatch(new RegExp(`needs: \\[[^\\]]*${JOB_DE_FUNDO}`));
    expect(promover).toContain("if: github.event_name == 'push'");
  });
});
