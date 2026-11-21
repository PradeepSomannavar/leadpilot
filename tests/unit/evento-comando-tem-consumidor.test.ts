import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";

const RAIZES = ["app", "lib", "workers"];
const EMISSAO = /p_event_type:\s*"([a-z0-9_.]+)"/g;

const CONSUMIDORES_FORA_DO_REGISTRY: Record<string, string> = {
  "ai_agent.dispatch_requested":
    "lib/agent-engine/edge/crm/drain.ts — o agent-engine roda em processo próprio " +
    "(serviço `worker` do docker-compose.prod.yml) e drena direto do event_log. " +
    "Quem é o dono é config: AGENT_DISPATCH_CONSUMER ('engine' default | 'native'), " +
    "e o invariante tests/invariants/agent-dispatch-single-consumer.test.ts prova " +
    "que nunca são os dois.",
};

const SEM_CONSUMIDOR_CONHECIDO: Record<string, string> = {
  "message.send_requested":
    "Emitido por workers/ai-response-worker.ts para um worker de despacho que " +
    "nunca foi construído (S-06.x do EPIC-03). Hoje quem de fato responde o " +
    "cliente numa instalação padrão é o agent-engine, por outro caminho " +
    "(ai_agent.dispatch_requested → POST /api/v1/messages). Plugar um consumidor " +
    "aqui SEM antes resolver a sobreposição entre os dois runtimes trocaria o " +
    "problema atual por um pior: resposta em dobro ao cliente. A decisão de " +
    "arquitetura está aberta na issue #129; enquanto ela não sai, a mensagem " +
    "presa deixou de ser invisível — o cron recover-stuck-messages a marca como " +
    "falha e abre aviso na Central.",
};

function arquivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : arquivos(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function tiposEmitidos(): string[] {
  const achados = new Set<string>();
  for (const f of RAIZES.flatMap(arquivos)) {
    for (const m of readFileSync(f, "utf8").matchAll(EMISSAO)) achados.add(m[1]!);
  }
  return [...achados].sort();
}

function tiposConsumidos(): Set<string> {
  ensureHandlersRegistered();
  return new Set(getRegisteredHandlers().flatMap((h) => h.events));
}

describe("evento-comando (*_requested) tem consumidor", () => {
  it("a varredura acha emissões (guarda de vacuidade)", () => {
    expect(tiposEmitidos().length).toBeGreaterThanOrEqual(20);
  });

  it("o registry de handlers não vem vazio (guarda de vacuidade)", () => {
    expect(tiposConsumidos().size).toBeGreaterThanOrEqual(5);
  });

  it("todo comando emitido é consumido por alguém", () => {
    const consumidos = tiposConsumidos();
    const orfaos = tiposEmitidos()
      .filter((t) => t.endsWith("_requested"))
      .filter((t) => !consumidos.has(t))
      .filter((t) => !(t in CONSUMIDORES_FORA_DO_REGISTRY))
      .filter((t) => !(t in SEM_CONSUMIDOR_CONHECIDO));
    expect(
      orfaos,
      "evento-comando sem consumidor — anti-pattern nº 3 do CLAUDE.md. A linha " +
        "fica `pending` para sempre com cara de trabalho na fila, e quem pediu " +
        "nunca é atendido. Registre um handler em lib/event-log/register-handlers.ts, " +
        "ou pare de emitir.",
    ).toEqual([]);
  });

  it("as duas listas de exceção não envelhecem", () => {
    // Exceção resolvida e esquecida aqui mente para a próxima pessoa: ela lê
    // "isto é conhecido e aceito" sobre algo que já tem dono.
    const emitidos = new Set(tiposEmitidos());
    const consumidos = tiposConsumidos();

    for (const tipo of Object.keys(SEM_CONSUMIDOR_CONHECIDO)) {
      expect(emitidos.has(tipo), `${tipo} já não é emitido — remova de SEM_CONSUMIDOR_CONHECIDO`).toBe(
        true,
      );
      expect(
        consumidos.has(tipo),
        `${tipo} ganhou consumidor — remova de SEM_CONSUMIDOR_CONHECIDO`,
      ).toBe(false);
    }

    for (const tipo of Object.keys(CONSUMIDORES_FORA_DO_REGISTRY)) {
      expect(
        emitidos.has(tipo),
        `${tipo} já não é emitido — remova de CONSUMIDORES_FORA_DO_REGISTRY`,
      ).toBe(true);
    }
  });
});
