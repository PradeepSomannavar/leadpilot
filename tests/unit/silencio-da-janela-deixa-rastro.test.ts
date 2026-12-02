import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  avisarJanelaFechada,
  resolverAvisoDeJanela,
  REF_KIND_JANELA,
} from "@/lib/agent-engine/pacing/aviso-de-janela";

const ORG = "22222222-2222-4222-8222-222222222222";
const CHANNEL = "66666666-6666-4666-8666-666666666666";

interface Executed {
  sql: string;
  params: unknown[];
}

function doublePool(rowCount = 1) {
  const executed: Executed[] = [];
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      executed.push({ sql, params: params ?? [] });
      return { rows: [], rowCount };
    }),
  };
  return { db, executados: executed };
}

const BASE = {
  tenantId: ORG,
  channelSessionId: CHANNEL,
  abertura: new Date("2026-08-31T10:00:00.000Z"),
  janela: "7h-22h",
  timezone: "America/Sao_Paulo",
  domingoDesligado: true,
};

describe("window closed warning", () => {
  it("opens ONE notice per CHANNEL, with dedup — 50 people on Sunday did not see 50 notices", async () => {
    const { db, executados: executed } = doublePool();
    await avisarJanelaFechada(db as never, BASE);

    const { sql, params } = executed[0]!;
    expect(sql).toContain("insert into agent_inbox_items");


    expect(
      sql.replace(/\s+/g, " "),
      "sem `where not exists`, cada mensagem recebida vira um aviso novo",
    ).toContain("where not exists");
    expect(sql).toContain("status = 'open'");

    expect(params).toContain(CHANNEL);
    expect(params).toContain(REF_KIND_JANELA);
  });

  it("severity is in the vocabulary that the bank accepts", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/agent-engine/pacing/aviso-de-janela.ts"),
      "utf8",
    );
    const rowSelect = /select \$1, '[^']+', '([^']+)', \$2/.exec(source);
    expect(
      rowSelect,
      "não achei a linha do INSERT — a sonda ficou cega para a forma do SQL",
    ).not.toBeNull();
    expect(
      ["info", "warn", "critical"],
      `severity '${rowSelect?.[1]}' estoura o CHECK de agent_inbox_items.severity`,
    ).toContain(rowSelect?.[1]);
  });

  it("the body tells you WHEN to return and WHAT TO DO — information with purpose", async () => {
    const { db, executados: executed } = doublePool();
    await avisarJanelaFechada(db as never, BASE);

    const body = String(executed[0]!.params[2]);
    expect(body).toMatch(/2026-08-31/);
    expect(
      body,
      "a data do aviso não pode ser formatada em pt-BR — o corpo é persistido e o produto é bilíngue",
    ).not.toMatch(/31\/08/);

    expect(body).toContain("Send on Sundays");
    expect(body).toContain("Anti-ban");

    expect(body).toMatch(/No message is lost — the turns stay in the queue and go out when it opens\./i);
  });

  it("outside of Sunday, the warning DOES NOT tell you to change the Sunday button", async () => {


    const { db, executados: executed } = doublePool();
    await avisarJanelaFechada(db as never, { ...BASE, domingoDesligado: false });

    const body = String(executed[0]!.params[2]);
    expect(body).not.toContain("Send on Sundays");
    expect(body).toMatch(/There's nothing to do:/i);
  });

  it("resolves warning when window reopens — loop closes where it was opened", async () => {
    const { db, executados: executed } = doublePool();
    const n = await resolverAvisoDeJanela(db as never, {
      tenantId: ORG,
      channelSessionId: CHANNEL,
    });

    const { sql, params } = executed[0]!;
    expect(sql).toContain("update agent_inbox_items");
    expect(sql).toContain("'resolved'");

    expect(sql).toContain("status = 'open'");
    expect(params).toEqual([ORG, REF_KIND_JANELA, CHANNEL]);
    expect(n).toBe(1);
  });

  it("returns 0 when there was already an open notice — the caller knows not to log in again", async () => {
    const { db } = doublePool(0);
    expect(await avisarJanelaFechada(db as never, BASE)).toBe(0);
  });
});

describe("the turn actually CALLS the warning — in both directions", () => {
  const shift = readFileSync(
    join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );

  it("postponement by window opens notice", () => {
    expect(
      /avisarJanelaFechada\s*\(/.test(shift),
      "inbound-turn.ts não chama avisarJanelaFechada — o silêncio volta a ser invisível",
    ).toBe(true);
  });

  it("open window solves the warning", () => {
    expect(
      /resolverAvisoDeJanela\s*\(/.test(shift),
      "inbound-turn.ts não chama resolverAvisoDeJanela — o aviso ficaria pendurado depois que o número volta a atender",
    ).toBe(true);
  });

  it("both calls are on the SAME gate — resolution cannot live elsewhere", () => {


    const gate = shift.slice(
      shift.indexOf("janelaDeEnvioAberta(agora, knobs"),
      shift.indexOf("Fase 3: stickiness do router"),
    );
    expect(gate).toContain("avisarJanelaFechada");
    expect(gate).toContain("resolverAvisoDeJanela");
  });
});
