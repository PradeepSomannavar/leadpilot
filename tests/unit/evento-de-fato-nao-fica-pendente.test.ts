import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";

const ROOT = process.cwd();
const RAIZES = ["app", "lib", "workers"];
const BASELINE = join(ROOT, "supabase", "baseline.sql");
const DIR_MIGRATIONS = join(ROOT, "supabase", "migrations");


const EMISSAO_RPC = /p_event_type:\s*"([a-z0-9_.]+)"/g;

const EVENT_LOG_FROM = /from\("event_log"\)([\s\S]{0,600})/g;
const EMISSAO_INSERT = /\.insert\(\s*\{[^}]*?event_type:\s*"([a-z0-9_.]+)"/;

const EMISSAO_SQL_RAW = /insert\s+into\s+event_log\b[\s\S]{0,300}?values\s*\(\s*[^,()]+,\s*'([a-z0-9_.]+)'/g;

const SQL_FN_LOG = /fn_log_event\s*\(\s*[^,()]+,\s*'([a-z0-9_.]+)'/g;

const SQL_INSERT = /insert\s+into\s+(?:public\.)?event_log\b[\s\S]{0,400}?values\s*\(\s*[^,()]+,\s*'([a-z0-9_.]+)'/g;
const SQL_EMIT_POSICIONAL = /emit_event\s*\(\s*'([a-z0-9_.]+)'/g;
const SQL_EMIT_NAMED = /p_event_type\s*:=\s*'([a-z0-9_.]+)'/g;

const DEF_RECORD = new RegExp(
  String.raw`fn_event_log_e_registro\s*\([\s\S]{0,400}?array\[([\s\S]*?)\]`,
);

const CONSUMIDORES_OUT_DO_REGISTRY: Record<string, string> = {
  "ai_agent.dispatch_requested":
    "lib/agent-engine/edge/crm/drain.ts — o agent-engine roda em processo próprio " +
    "(serviço `worker` do docker-compose.prod.yml) e drena direto do event_log. " +
    "Quem é o dono é config: AGENT_DISPATCH_CONSUMER ('engine' default | 'native'), " +
    "e tests/invariants/agent-dispatch-single-consumer.test.ts prova que nunca são os dois.",
  "conversation.routing_requested":
    "lib/routing/worker.ts — o worker de distribuição roda pelo cron " +
    "`/api/v1/cron/routing-worker` e drena este tipo direto do event_log (migration 0040).",
};

const EMISSOES_DYNAMIC: Record<string, { onde: string[]; porque: string }> = {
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

const ISBORN_DONE_IN_ORIGIN: Record<string, { onde: string[]; porque: string }> = {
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

const NAMESPACE_OPEN: Record<string, { onde: string; expressao: string }> = {
  "nuvemshop.<evento>": {
    onde: "app/api/v1/webhooks/nuvemshop/[event]/route.ts",
    expressao: "p_event_type: eventLogType",
  },
  "<target da regra de automacao>": {
    onde: "lib/automation/actions/add-tag.ts",
    expressao: "p_event_type: target.event",
  },
};

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}


function filesSql(): string[] {
  return [
    BASELINE,
    ...readdirSync(DIR_MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => join(DIR_MIGRATIONS, f)),
  ];
}


function withoutComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
}

function typesEmitidos(): Set<string> {
  const achados = new Set<string>();

  for (const f of RAIZES.flatMap(files)) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(EMISSAO_RPC)) achados.add(m[1]!);
    for (const m of text.matchAll(EVENT_LOG_FROM)) {
      const ins = EMISSAO_INSERT.exec(m[1]!);
      if (ins) achados.add(ins[1]!);
    }
    for (const m of text.matchAll(EMISSAO_SQL_RAW)) achados.add(m[1]!);
  }

  for (const f of filesSql()) {
    const text = withoutComments(readFileSync(f, "utf8"));
    for (const m of text.matchAll(SQL_FN_LOG)) achados.add(m[1]!);
    for (const m of text.matchAll(SQL_INSERT)) achados.add(m[1]!);
    for (const m of text.matchAll(SQL_EMIT_POSICIONAL)) achados.add(m[1]!);
    for (const m of text.matchAll(SQL_EMIT_NAMED)) achados.add(m[1]!);
  }

  for (const type of Object.keys(EMISSOES_DYNAMIC)) achados.add(type);
  for (const type of Object.keys(ISBORN_DONE_IN_ORIGIN)) achados.add(type);

  return achados;
}

function typesConsumidos(): Set<string> {
  ensureHandlersRegistered();
  const doRegistry = getRegisteredHandlers().flatMap((h) => h.events);
  return new Set([...doRegistry, ...Object.keys(CONSUMIDORES_OUT_DO_REGISTRY)]);
}

function typesOfRecord(): Set<string> {
  let current = new Set<string>();
  for (const f of filesSql()) {
    const m = DEF_RECORD.exec(withoutComments(readFileSync(f, "utf8")));
    if (m) {
      current = new Set([...m[1]!.matchAll(/'([a-z0-9_.]+)'/g)].map((x) => x[1]!));
    }
  }
  return current;
}

function orfaos(
  emitidos: Iterable<string>,
  consumidos: Set<string>,
  record: Set<string>,
  nascidosDone: Set<string>,
): string[] {
  return [...emitidos]
    .filter((t) => !t.endsWith("_requested"))
    .filter((t) => !consumidos.has(t))
    .filter((t) => !record.has(t))
    .filter((t) => !nascidosDone.has(t))
    .sort();
}

function escaparToRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("event-fact (record) is not `pending`", () => {
  describe("void guards (without them, green for not measuring anything)", () => {
    it("scan finds emissions on both sides", () => {
      expect(typesEmitidos().size).toBeGreaterThanOrEqual(30);
    });

    it("the registration list exists and is not empty", () => {
      expect(typesOfRecord().size).toBeGreaterThanOrEqual(20);
    });

    it("the handler registry is not empty", () => {
      expect(typesConsumidos().size).toBeGreaterThanOrEqual(5);
    });

    it("both schema paths are in the scan", () => {
      expect(filesSql().length).toBeGreaterThan(50);
    });
  });

  it("every type issued without a consumer is declared as registration", () => {
    const emitidos = typesEmitidos();
    expect(
      orfaos(
        emitidos,
        typesConsumidos(),
        typesOfRecord(),
        new Set(Object.keys(ISBORN_DONE_IN_ORIGIN)),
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

  it("the registry list does not swallow command or consumed type", () => {


    const record = [...typesOfRecord()].sort();
    const consumidos = typesConsumidos();
    expect(
      record.filter((t) => t.endsWith("_requested")),
      "comando (`*_requested`) na lista de registro: sem consumidor, o pedido não foi " +
        "atendido e a linha PRECISA ficar visível na fila (issue #129).",
    ).toEqual([]);
    expect(
      record.filter((t) => consumidos.has(t)),
      "tipo com consumidor na lista de registro: ele nasceria `done` e o handler " +
        "registrado nunca rodaria.",
    ).toEqual([]);
  });

  it("every record type is actually output (the list does not age)", () => {


    const emitidos = typesEmitidos();
    expect(
      [...typesOfRecord()].filter((t) => !emitidos.has(t)).sort(),
      "tipo na lista de registro que ninguém emite — remova de fn_event_log_e_registro",
    ).toEqual([]);
  });

  it("the baseline has the SAME list as the last migration", () => {
    const m = DEF_RECORD.exec(withoutComments(readFileSync(BASELINE, "utf8")));
    const baseline = new Set([...(m?.[1] ?? "").matchAll(/'([a-z0-9_.]+)'/g)].map((x) => x[1]!));
    expect([...baseline].sort()).toEqual([...typesOfRecord()].sort());
  });

  it("the backfill and trigger are in BOTH schema paths", () => {
    const withTrigger = filesSql().filter((f) => {
      const text = readFileSync(f, "utf8");
      return text.includes("trg_event_log_marca_registro") && text.includes("fn_event_log_e_registro");
    });
    expect(withTrigger.length, "nem o baseline nem migration alguma liga o trigger").toBeGreaterThanOrEqual(2);
    for (const f of withTrigger) {
      const text = withoutComments(readFileSync(f, "utf8"));
      expect(text, `${f} não tem o trigger BEFORE INSERT`).toMatch(
        /before\s+insert\s+on\s+public\.event_log/,
      );
      expect(text, `${f} não tem o backfill do estoque`).toMatch(
        /update\s+public\.event_log[\s\S]{0,200}?set\s+status\s*=\s*'done'/,
      );
    }
  });

  describe("declared lists do not age", () => {
    it("dynamic emissions continue to be emitted where they were declared", () => {
      for (const [type, { onde: where, porque: why }] of Object.entries(EMISSOES_DYNAMIC)) {
        const find = where.some((f) => readFileSync(join(ROOT, f), "utf8").includes(type));
        expect(
          find,
          `${type} já não aparece em ${where.join(" / ")} — remova de EMISSOES_DINAMICAS ` +
            `(declarado porque: ${why})`,
        ).toBe(true);
      }
    });

    it("the types that are born `done` at the origin continue to be born that way", () => {
      for (const [type, { onde: where, porque: why }] of Object.entries(ISBORN_DONE_IN_ORIGIN)) {
        const find = where.some((f) =>
          new RegExp(
            `insert\\s+into\\s+event_log[\\s\\S]{0,300}?'${escaparToRegex(type)}'[\\s\\S]{0,120}?'done'`,
          ).test(readFileSync(join(ROOT, f), "utf8")),
        );
        expect(find, `${type} já não nasce 'done' em ${where.join(" / ")} — ${why}`).toBe(true);
      }
    });

    it("open namespace issuers continue to exist", () => {
      for (const [name, { onde: where, expressao: expression }] of Object.entries(NAMESPACE_OPEN)) {
        expect(
          readFileSync(join(ROOT, where), "utf8").includes(expression),
          `${name}: ${where} já não emite com \`${expression}\` — a dívida mudou de forma, ` +
            "reveja NAMESPACE_ABERTO (e a nota de dívida no cabeçalho da migration 0239).",
        ).toBe(true);
      }
    });
  });

  describe("negative control — the detector sees the orphan when it exists", () => {
    it("accuses a type issued without a consumer and outside the list", () => {
      const emitidos = new Set(["lead.created", "lead.etapa_nova_sem_dono"]);
      const consumidos = new Set(["lead.created"]);
      expect(orfaos(emitidos, consumidos, new Set(), new Set())).toEqual([
        "lead.etapa_nova_sem_dono",
      ]);
    });

    it("does not indicate command, nor consumed type, nor type in the list, nor who is born `done`", () => {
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

    it("list extraction distinguishes missing list from empty list", () => {
      const withoutDefinition = "create or replace function public.fn_outra() returns boolean as $$ select true; $$;";
      expect(DEF_RECORD.exec(withoutComments(withoutDefinition))).toBeNull();
      const withDefinition =
        "create or replace function public.fn_event_log_e_registro(p text) returns boolean " +
        "language sql as $$ select p = any (array['a.b']::text[]); $$;";
      expect(DEF_RECORD.exec(withDefinition)?.[1]).toContain("'a.b'");
    });
  });
});
