import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";

const RAIZ = process.cwd();
const RAIZES = ["app", "lib", "workers"];
const BASELINE = join(RAIZ, "supabase", "baseline.sql");
const DIR_MIGRACOES = join(RAIZ, "supabase", "migrations");

/** Emissão por RPC (`emit_event` / `fn_log_event`) com o tipo literal. */
const EMISSAO_RPC = /p_event_type:\s*"([a-z0-9_.]+)"/g;
/** `from("event_log")` — o insert logo depois é o alvo (o de `followup_enrollment_events` não é). */
const EVENT_LOG_FROM = /from\("event_log"\)([\s\S]{0,600})/g;
const EMISSAO_INSERT = /\.insert\(\s*\{[^}]*?event_type:\s*"([a-z0-9_.]+)"/;
/** SQL cru dentro de TS (`pool.query(\`insert into event_log …\`)`). */
const EMISSAO_SQL_CRU = /insert\s+into\s+event_log\b[\s\S]{0,300}?values\s*\(\s*[^,()]+,\s*'([a-z0-9_.]+)'/g;
/** SQL: `fn_log_event(<org>, 'tipo'` — a forma do baseline e das migrations. */
const SQL_FN_LOG = /fn_log_event\s*\(\s*[^,()]+,\s*'([a-z0-9_.]+)'/g;
/** SQL: `insert into event_log(…) values (<org>, 'tipo'` — tipo sempre na 2ª posição. */
const SQL_INSERT = /insert\s+into\s+(?:public\.)?event_log\b[\s\S]{0,400}?values\s*\(\s*[^,()]+,\s*'([a-z0-9_.]+)'/g;
const SQL_EMIT_POSICIONAL = /emit_event\s*\(\s*'([a-z0-9_.]+)'/g;
const SQL_EMIT_NOMEADO = /p_event_type\s*:=\s*'([a-z0-9_.]+)'/g;
/** A definição da lista: `fn_event_log_e_registro(…) … array[ … ]`. */
const DEF_REGISTRO = new RegExp(
  String.raw`fn_event_log_e_registro\s*\([\s\S]{0,400}?array\[([\s\S]*?)\]`,
);

const CONSUMIDORES_FORA_DO_REGISTRY: Record<string, string> = {
  "ai_agent.dispatch_requested":
    "lib/agent-engine/edge/crm/drain.ts — o agent-engine roda em processo próprio " +
    "(serviço `worker` do docker-compose.prod.yml) e drena direto do event_log. " +
    "Quem é o dono é config: AGENT_DISPATCH_CONSUMER ('engine' default | 'native'), " +
    "e tests/invariants/agent-dispatch-single-consumer.test.ts prova que nunca são os dois.",
  "conversation.routing_requested":
    "lib/routing/worker.ts — o worker de distribuição roda pelo cron " +
    "`/api/v1/cron/routing-worker` e drena este tipo direto do event_log (migration 0040).",
};

const EMISSOES_DINAMICAS: Record<string, { onde: string[]; porque: string }> = {
  "message.sending": {
    onde: ["supabase/baseline.sql"],
    porque:
      "fn_emit_message_event monta `v_event` num CASE por `new.status` ('sending' → " +
      "'message.sending'), e chama fn_log_event com a variável.",
  },
  "message.outbound": {
    onde: ["supabase/baseline.sql"],
    porque: "mesmo CASE: qualquer status outbound fora de sending/sent/failed cai no `else`.",
  },
  "ai_agent.run_completed": {
    onde: ["lib/ai/runtime/finalize.ts"],
    porque: "o tipo é escolhido por ternário sobre `input.status` antes do emit_event.",
  },
  "ai_agent.run_failed": {
    onde: ["lib/ai/runtime/finalize.ts"],
    porque: "mesmo ternário — o ramo de falha do run.",
  },
  "lead.bulk_assigned": {
    onde: ["app/api/v1/leads/bulk/route.ts"],
    porque: "o tipo vem de `input.action` (assign | tag | delete) antes do emit_event.",
  },
  "lead.bulk_tagged": {
    onde: ["app/api/v1/leads/bulk/route.ts"],
    porque: "mesmo mapa de `input.action` no bulk de leads.",
  },
  "lead.bulk_deleted": {
    onde: ["app/api/v1/leads/bulk/route.ts"],
    porque: "mesmo mapa de `input.action` no bulk de leads.",
  },
};

const NASCE_DONE_NA_ORIGEM: Record<string, { onde: string[]; porque: string }> = {
  "agent.operator_turn": {
    onde: ["lib/agent-engine/agent/operator-turn.ts"],
    porque:
      "inserido com `status='done'` no mesmo statement (o turno do Operador é registro " +
      "por decisão explícita, documentada no cabeçalho do módulo).",
  },
  "voice_call.ended": {
    onde: ["lib/wacalls/events-bridge.ts"],
    porque:
      "inserido com `status='done'` no mesmo statement, com o comentário dizendo que a " +
      "linha nascia `pending` e ficava pendurada para sempre — o defeito da issue #753.",
  },
};

const NAMESPACE_ABERTO: Record<string, { onde: string; expressao: string }> = {
  "nuvemshop.<evento>": {
    onde: "app/api/v1/webhooks/nuvemshop/[event]/route.ts",
    expressao: "p_event_type: eventLogType",
  },
  "<target da regra de automacao>": {
    onde: "lib/automation/actions/add-tag.ts",
    expressao: "p_event_type: target.event",
  },
};

function arquivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : arquivos(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Baseline + todas as migrations: os dois caminhos de schema do repo. */
function arquivosSql(): string[] {
  return [
    BASELINE,
    ...readdirSync(DIR_MIGRACOES)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => join(DIR_MIGRACOES, f)),
  ];
}

/** Comentário `--` vira espaço do mesmo tamanho: prosa não é código. */
function semComentarios(sql: string): string {
  return sql.replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
}

function tiposEmitidos(): Set<string> {
  const achados = new Set<string>();

  for (const f of RAIZES.flatMap(arquivos)) {
    const texto = readFileSync(f, "utf8");
    for (const m of texto.matchAll(EMISSAO_RPC)) achados.add(m[1]!);
    for (const m of texto.matchAll(EVENT_LOG_FROM)) {
      const ins = EMISSAO_INSERT.exec(m[1]!);
      if (ins) achados.add(ins[1]!);
    }
    for (const m of texto.matchAll(EMISSAO_SQL_CRU)) achados.add(m[1]!);
  }

  for (const f of arquivosSql()) {
    const texto = semComentarios(readFileSync(f, "utf8"));
    for (const m of texto.matchAll(SQL_FN_LOG)) achados.add(m[1]!);
    for (const m of texto.matchAll(SQL_INSERT)) achados.add(m[1]!);
    for (const m of texto.matchAll(SQL_EMIT_POSICIONAL)) achados.add(m[1]!);
    for (const m of texto.matchAll(SQL_EMIT_NOMEADO)) achados.add(m[1]!);
  }

  for (const tipo of Object.keys(EMISSOES_DINAMICAS)) achados.add(tipo);
  for (const tipo of Object.keys(NASCE_DONE_NA_ORIGEM)) achados.add(tipo);

  return achados;
}

function tiposConsumidos(): Set<string> {
  ensureHandlersRegistered();
  const doRegistry = getRegisteredHandlers().flatMap((h) => h.events);
  return new Set([...doRegistry, ...Object.keys(CONSUMIDORES_FORA_DO_REGISTRY)]);
}

function tiposDeRegistro(): Set<string> {
  let vigente = new Set<string>();
  for (const f of arquivosSql()) {
    const m = DEF_REGISTRO.exec(semComentarios(readFileSync(f, "utf8")));
    if (m) {
      vigente = new Set([...m[1]!.matchAll(/'([a-z0-9_.]+)'/g)].map((x) => x[1]!));
    }
  }
  return vigente;
}

function orfaos(
  emitidos: Iterable<string>,
  consumidos: Set<string>,
  registro: Set<string>,
  nascidosDone: Set<string>,
): string[] {
  return [...emitidos]
    .filter((t) => !t.endsWith("_requested"))
    .filter((t) => !consumidos.has(t))
    .filter((t) => !registro.has(t))
    .filter((t) => !nascidosDone.has(t))
    .sort();
}

function escaparParaRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("evento-fato (registro) não fica `pending`", () => {
  describe("guardas de vacuidade (sem elas, verde por não medir nada)", () => {
    it("a varredura acha emissões nos dois lados", () => {
      expect(tiposEmitidos().size).toBeGreaterThanOrEqual(30);
    });

    it("a lista de registro existe e não é vazia", () => {
      expect(tiposDeRegistro().size).toBeGreaterThanOrEqual(20);
    });

    it("o registry de handlers não vem vazio", () => {
      expect(tiposConsumidos().size).toBeGreaterThanOrEqual(5);
    });

    it("os dois caminhos de schema estão na varredura", () => {
      expect(arquivosSql().length).toBeGreaterThan(50);
    });
  });

  it("todo tipo emitido sem consumidor está declarado como registro", () => {
    const emitidos = tiposEmitidos();
    expect(
      orfaos(
        emitidos,
        tiposConsumidos(),
        tiposDeRegistro(),
        new Set(Object.keys(NASCE_DONE_NA_ORIGEM)),
      ),
      "tipo de evento emitido que ninguém consome e que NÃO está em " +
        "fn_event_log_e_registro (migration 0239) — a linha fica `pending` para " +
        "sempre (issue #753), indistinguível de fila entupida. Conserto: ou o " +
        "tipo entra na lista (é registro), ou ganha handler em " +
        "lib/event-log/register-handlers.ts, ou vira comando (`*_requested`). " +
        "Se a emissão escolhe o tipo em runtime, declare-a em EMISSOES_DINAMICAS; " +
        "se ela já insere com `status='done'`, declare em NASCE_DONE_NA_ORIGEM.",
    ).toEqual([]);
  });

  it("a lista de registro não engole comando nem tipo consumido", () => {
    // Fechar um tipo CONSUMIDO deixaria o handler no registry sem nunca rodar:
    // o drain seleciona `status='pending'` E `event_type in (handlers)`.
    const registro = [...tiposDeRegistro()].sort();
    const consumidos = tiposConsumidos();
    expect(
      registro.filter((t) => t.endsWith("_requested")),
      "comando (`*_requested`) na lista de registro: sem consumidor, o pedido não foi " +
        "atendido e a linha PRECISA ficar visível na fila (issue #129).",
    ).toEqual([]);
    expect(
      registro.filter((t) => consumidos.has(t)),
      "tipo com consumidor na lista de registro: ele nasceria `done` e o handler " +
        "registrado nunca rodaria.",
    ).toEqual([]);
  });

  it("todo tipo do registro é realmente emitido (a lista não envelhece)", () => {
    // Tipo que deixou de ser emitido e continua na lista mente para a próxima
    // pessoa: ela lê "isto é registro" sobre algo que não existe mais.
    const emitidos = tiposEmitidos();
    expect(
      [...tiposDeRegistro()].filter((t) => !emitidos.has(t)).sort(),
      "tipo na lista de registro que ninguém emite — remova de fn_event_log_e_registro",
    ).toEqual([]);
  });

  it("o baseline tem a MESMA lista que a última migration", () => {
    const m = DEF_REGISTRO.exec(semComentarios(readFileSync(BASELINE, "utf8")));
    const doBaseline = new Set([...(m?.[1] ?? "").matchAll(/'([a-z0-9_.]+)'/g)].map((x) => x[1]!));
    expect([...doBaseline].sort()).toEqual([...tiposDeRegistro()].sort());
  });

  it("o backfill e o trigger estão nos DOIS caminhos de schema", () => {
    const comTrigger = arquivosSql().filter((f) => {
      const texto = readFileSync(f, "utf8");
      return texto.includes("trg_event_log_marca_registro") && texto.includes("fn_event_log_e_registro");
    });
    expect(comTrigger.length, "nem o baseline nem migration alguma liga o trigger").toBeGreaterThanOrEqual(2);
    for (const f of comTrigger) {
      const texto = semComentarios(readFileSync(f, "utf8"));
      expect(texto, `${f} não tem o trigger BEFORE INSERT`).toMatch(
        /before\s+insert\s+on\s+public\.event_log/,
      );
      expect(texto, `${f} não tem o backfill do estoque`).toMatch(
        /update\s+public\.event_log[\s\S]{0,200}?set\s+status\s*=\s*'done'/,
      );
    }
  });

  describe("as listas declaradas não envelhecem", () => {
    it("as emissões dinâmicas continuam sendo emitidas onde foram declaradas", () => {
      for (const [tipo, { onde, porque }] of Object.entries(EMISSOES_DINAMICAS)) {
        const achado = onde.some((f) => readFileSync(join(RAIZ, f), "utf8").includes(tipo));
        expect(
          achado,
          `${tipo} já não aparece em ${onde.join(" / ")} — remova de EMISSOES_DINAMICAS ` +
            `(declarado porque: ${porque})`,
        ).toBe(true);
      }
    });

    it("os tipos que nascem `done` na origem continuam nascendo assim", () => {
      for (const [tipo, { onde, porque }] of Object.entries(NASCE_DONE_NA_ORIGEM)) {
        const achado = onde.some((f) =>
          new RegExp(
            `insert\\s+into\\s+event_log[\\s\\S]{0,300}?'${escaparParaRegex(tipo)}'[\\s\\S]{0,120}?'done'`,
          ).test(readFileSync(join(RAIZ, f), "utf8")),
        );
        expect(achado, `${tipo} já não nasce 'done' em ${onde.join(" / ")} — ${porque}`).toBe(true);
      }
    });

    it("os emissores de namespace aberto continuam existindo", () => {
      for (const [nome, { onde, expressao }] of Object.entries(NAMESPACE_ABERTO)) {
        expect(
          readFileSync(join(RAIZ, onde), "utf8").includes(expressao),
          `${nome}: ${onde} já não emite com \`${expressao}\` — a dívida mudou de forma, ` +
            "reveja NAMESPACE_ABERTO (e a nota de dívida no cabeçalho da migration 0239).",
        ).toBe(true);
      }
    });
  });

  describe("controle negativo — o detector enxerga o órfão quando ele existe", () => {
    it("acusa um tipo emitido sem consumidor e fora da lista", () => {
      const emitidos = new Set(["lead.created", "lead.etapa_nova_sem_dono"]);
      const consumidos = new Set(["lead.created"]);
      expect(orfaos(emitidos, consumidos, new Set(), new Set())).toEqual([
        "lead.etapa_nova_sem_dono",
      ]);
    });

    it("não acusa comando, nem tipo consumido, nem tipo na lista, nem quem nasce `done`", () => {
      const emitidos = new Set([
        "message.send_requested",
        "lead.created",
        "message.sent",
        "agent.operator_turn",
      ]);
      const consumidos = new Set(["lead.created"]);
      expect(
        orfaos(emitidos, consumidos, new Set(["message.sent"]), new Set(["agent.operator_turn"])),
      ).toEqual([]);
    });

    it("a extração da lista distingue lista ausente de lista vazia", () => {
      const semDefinicao = "create or replace function public.fn_outra() returns boolean as $$ select true; $$;";
      expect(DEF_REGISTRO.exec(semComentarios(semDefinicao))).toBeNull();
      const comDefinicao =
        "create or replace function public.fn_event_log_e_registro(p text) returns boolean " +
        "language sql as $$ select p = any (array['a.b']::text[]); $$;";
      expect(DEF_REGISTRO.exec(comDefinicao)?.[1]).toContain("'a.b'");
    });
  });
});
