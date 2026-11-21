import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import {
  DETALHE_CREDENCIAL_RECUSADA,
  STATUS_QUE_AVISAM,
  avisoDaConexao,
  resolverSaudeDaConexaoRemovida,
  sincronizarSaudeDaConexao,
} from "@/lib/channels/health";

const viva = { reachable: true, status: "WORKING", detail: null };

describe("quando avisar", () => {
  it("WORKING não avisa nada — é o estado normal", () => {
    expect(avisoDaConexao(viva, "Sales")).toBeNull();
  });

  it("STARTING não avisa — senão o sistema grita a cada reinício", () => {
    // É o estado normal de todo boot. Avisar aqui é o caminho mais curto para o
    // operador aprender a ignorar a cor do aviso.
    expect(avisoDaConexao({ reachable: true, status: "STARTING", detail: null }, "V")).toBeNull();
  });

  it("SCAN_QR_CODE pede o QR, e diz QUAL conexão caiu", () => {
    // Com dois números ligados, "WhatsApp desconectado" obriga a adivinhar.
    const a = avisoDaConexao({ reachable: true, status: "SCAN_QR_CODE", detail: null }, "Sales");
    expect(a?.kind).toBe("qr_rescan");
    expect(a?.severity).toBe("critical");
    expect(a?.title).toContain("Sales");
    expect(a?.title).toMatch(/QR/);
  });

  it("FAILED e STOPPED são críticos — nada entra nem sai", () => {
    for (const s of ["FAILED", "STOPPED"]) {
      const a = avisoDaConexao({ reachable: true, status: s, detail: null }, "Sales");
      expect(a?.severity, s).toBe("critical");
      expect(a?.kind, s).toBe("channel_number_alert");
      expect(a?.title, s).toContain("Sales");
    }
  });

  it("STOPPED entra na lista — parada e quebrada se sentem igual", () => {
    expect([...STATUS_QUE_AVISAM]).toContain("STOPPED");
  });

  it("não deu para perguntar NÃO vira 'caiu' — a ação é outra", () => {
    // Afirmar queda por uma oscilação de rede ensinaria a ignorar o aviso; e a
    // ação aqui é olhar o serviço, não escanear um QR.
    const a = avisoDaConexao({ reachable: false, status: null, detail: "ECONNREFUSED" }, "Sales");
    expect(a?.severity).toBe("warn");
    expect(a?.title).not.toMatch(/QR/);
    expect(a?.body).toBe("ECONNREFUSED");
    expect(a?.episodio).toBe("UNREACHABLE");
  });

  it("credencial RECUSADA é crítica, e diz que o QR não resolve", () => {
    const a = avisoDaConexao(
      { reachable: false, status: null, detail: DETALHE_CREDENCIAL_RECUSADA },
      "Sales",
    );
    expect(a?.severity).toBe("critical");
    expect(a?.episodio).toBe("CREDENCIAL_RECUSADA");
    expect(a?.title).toContain("Sales");
    expect(a?.body).toMatch(/Scanning the QR won't fix it:/i);
    const oscilacao = avisoDaConexao(
      { reachable: false, status: null, detail: "ECONNREFUSED" },
      "Sales",
    );
    expect(a?.episodio).not.toBe(oscilacao?.episodio);
  });

  it("estado desconhecido não vira aviso — o vocabulário é do transporte", () => {
    expect(avisoDaConexao({ reachable: true, status: "ALGO_NOVO", detail: null }, "V")).toBeNull();
  });
});

interface Op {
  tabela: string;
  op: string;
  payload?: unknown;
  filtros: [string, unknown][];
}
const ops: Op[] = [];
let escalado: string | null = null;
let abertos: string[] = [];

function chain(tabela: string, op: string, payload?: unknown): Record<string, unknown> {
  const filtros: [string, unknown][] = [];
  ops.push({ tabela, op, payload, filtros });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "maybeSingle")
          return async () => ({ data: { escalated_status: escalado }, error: null });
        if (prop === "then")
          return (ok: (v: unknown) => unknown) =>
            ok({ data: abertos.map((id) => ({ id })), error: null });
        return (...args: unknown[]) => {
          if (prop === "eq") filtros.push([String(args[0]), args[1]]);
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return proxy;
}

const admin = {
  from: (t: string) => ({
    select: () => chain(t, "select"),
    insert: (p: unknown) => chain(t, "insert", p),
    update: (p: unknown) => chain(t, "update", p),
    upsert: (p: unknown) => chain(t, "upsert", p),
  }),
} as never;

const sessao = { id: "sess-1", organization_id: "org-1", status: "FAILED" };
const caiu = { reachable: true, status: "FAILED", detail: null };

beforeEach(() => {
  ops.length = 0;
  escalado = null;
  abertos = [];
});

describe("avisar uma vez, e fechar quando volta", () => {
  it("abre o aviso quando cai", async () => {
    expect(await sincronizarSaudeDaConexao(admin, sessao, caiu, "Sales")).toBe("avisado");
    const ins = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "insert");
    expect(ins?.payload).toMatchObject({ kind: "channel_number_alert", severity: "critical" });
  });

  it("marca o aviso com a SESSÃO — sem isso não dá para fechar o certo depois", async () => {
    await sincronizarSaudeDaConexao(admin, sessao, caiu, "Sales");
    const ins = ops.find((o) => o.op === "insert");
    expect(ins?.payload).toMatchObject({ ref_kind: "channel_session", ref_id: "sess-1" });
  });

  it("NÃO repete no mesmo episódio — 12 avisos por hora tornam a Central inútil", async () => {
    escalado = "FAILED";
    expect(await sincronizarSaudeDaConexao(admin, sessao, caiu, "Sales")).toBe("ja_avisado");
    expect(ops.some((o) => o.op === "insert")).toBe(false);
  });

  it("mas avisa de novo se o episódio MUDA — mudou o que fazer", async () => {
    // Caiu por QR e agora está FAILED: a ação deixou de ser "escanear".
    escalado = "SCAN_QR_CODE";
    expect(await sincronizarSaudeDaConexao(admin, sessao, caiu, "Sales")).toBe("avisado");
  });

  it("fecha o aviso quando a conexão volta", async () => {
    escalado = "FAILED";
    expect(await sincronizarSaudeDaConexao(admin, sessao, viva, "Sales")).toBe("resolvido");
    const up = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(up?.payload).toMatchObject({ status: "resolved" });
  });

  it("fecha SÓ o desta conexão — a outra pode seguir caída", async () => {
    // O erro fácil: filtrar por organização. Com dois números ligados, a volta
    // de um apagaria o alerta do outro, que continua fora do ar.
    escalado = "FAILED";
    await sincronizarSaudeDaConexao(admin, sessao, viva, "Sales");
    const up = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(Object.fromEntries(up!.filtros)).toMatchObject({ ref_id: "sess-1", status: "open" });
  });

  it("volta ao normal sem episódio aberto não faz nada", async () => {
    expect(await sincronizarSaudeDaConexao(admin, sessao, viva, "Sales")).toBe("sem_mudanca");
    expect(ops.some((o) => o.op === "insert" || o.op === "update")).toBe(false);
  });

  it("grava o episódio por UPSERT — a linha de saúde pode não existir ainda", async () => {
    // Com `update`, uma sessão sem linha de saúde não gravaria nada e o dedup
    // pararia de funcionar em silêncio: avisaria de novo a cada rodada.
    await sincronizarSaudeDaConexao(admin, sessao, caiu, "Sales");
    const g = ops.find((o) => o.tabela === "channel_session_health" && o.op === "upsert");
    expect(g, "não gravou o episódio por upsert").toBeTruthy();
    expect(g?.payload).toMatchObject({ escalated_status: "FAILED" });
  });

  it("e limpa o episódio ao resolver — senão nunca mais avisaria", async () => {
    escalado = "FAILED";
    await sincronizarSaudeDaConexao(admin, sessao, viva, "Sales");
    const g = ops.find((o) => o.tabela === "channel_session_health" && o.op === "upsert");
    expect(g?.payload).toMatchObject({ escalated_status: null });
  });
});

describe("os elos que somem sem barulho", () => {
  it("o webhook de status AVISA de verdade — não é o texto, é o efeito", async () => {
    const { dispatchWahaEvent } = await import("@/lib/waha/ingest");
    ops.length = 0;
    escalado = null;

    await dispatchWahaEvent(
      admin,
      { id: "sess-1", organization_id: "org-1", is_warmup_complete: null, warmup_started_at: null },
      { event: "session.status", payload: { status: "FAILED" } },
      "req-1",
    );

    const aviso = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "insert");
    expect(aviso, "a queda chegou pelo webhook e ninguém foi avisado").toBeTruthy();
    expect(aviso?.payload).toMatchObject({ kind: "channel_number_alert", ref_id: "sess-1" });
  });

  it("o vigia PERGUNTA — é o único que enxerga o transporte morto", () => {
    // Só o webhook não basta: quando o transporte morre, ele para de mandar
    // evento, e "nenhum evento" fica idêntico a "tudo bem".
    const cron = readFileSync("app/api/v1/cron/channel-health/route.ts", "utf8");
    expect(cron).toMatch(
      /await adapter\.checkHealth\(\{[\s\S]{0,120}?\bsessionRef\b[\s\S]{0,40}?\}\)/,
    );
    // E COM a organização: desde a issue #236 o seam de canal exige o escopo de
    // tenant, e o vigia é quem tem a linha na mão (`s.organization_id`).
    expect(cron).toMatch(/checkHealth\(\{[\s\S]{0,120}?organizationId: s\.organization_id/);
    expect(cron).toMatch(/await sincronizarSaudeDaConexao\(/);
  });

  it("o vigia está AGENDADO — rota sem cron nunca roda", () => {
    // O crontab mora no entrypoint da imagem do scheduler desde que ele deixou
    // de rodar `apk add` a cada start (docs/doctrine/packaging.md, invariante 1).
    const compose = readFileSync("docker/scheduler/entrypoint.sh", "utf8");
    // Com o fim ancorado: `channel-healthXX` CONTÉM `channel-health`, e a
    // primeira versão deste caso passou verde com a rota apontando para o nada.
    expect(compose, "o cron não foi agendado no scheduler").toMatch(
      /cron\/channel-health\s/,
    );
  });

  it("a tela não monta o select de canais à mão", () => {
    const layout = readFileSync("app/app/layout.tsx", "utf8");
    expect(layout, "tela montando o select de canais à mão").not.toMatch(
      /from\(\s*["'`]channel_sessions/,
    );
  });

  it("o vigia não pergunta QUEM é o canal — passa pelo seam", () => {
    // Nomear o provider aqui seria o `if (provider === ...)` que a doutrina
    // proíbe, e que o `lint:channels` reprova.
    const cron = readFileSync("app/api/v1/cron/channel-health/route.ts", "utf8");
    expect(cron).not.toMatch(/"waha"|'waha'|meta_cloud|zernio/);
  });
});

describe("a conexão removida fecha o próprio episódio (#1023)", () => {
  it("⭐ aviso aberto → resolvido, e o episódio da linha de saúde volta a null", async () => {
    abertos = ["i1"];
    escalado = "PUSH:FAILED";

    expect(await resolverSaudeDaConexaoRemovida(admin, sessao)).toBe("resolvido");

    const item = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(item?.payload).toMatchObject({ status: "resolved" });
    // Sem zerar o episódio, uma reconexão no mesmo status nunca mais avisaria.
    const saude = ops.find((o) => o.tabela === "channel_session_health" && o.op === "update");
    expect(saude?.payload).toMatchObject({ escalated_status: null });
  });

  it("fecha SÓ o desta conexão — a outra pode seguir caída", async () => {
    abertos = ["i1"];
    await resolverSaudeDaConexaoRemovida(admin, sessao);
    const item = ops.find((o) => o.tabela === "agent_inbox_items" && o.op === "update");
    expect(Object.fromEntries(item!.filtros)).toMatchObject({
      ref_id: "sess-1",
      ref_kind: "channel_session",
      status: "open",
      organization_id: "org-1",
    });
  });

  it("⭐ sem aviso aberto e sem episódio → NENHUMA escrita", async () => {
    abertos = [];
    escalado = null;

    expect(await resolverSaudeDaConexaoRemovida(admin, sessao)).toBe("sem_mudanca");
    expect(ops.some((o) => o.op !== "select")).toBe(false);
  });

  it("NÃO cria linha de saúde — no delete ela já caiu junto com a sessão", async () => {
    abertos = ["i1"];
    escalado = "FAILED";

    await resolverSaudeDaConexaoRemovida(admin, sessao);
    expect(ops.some((o) => o.tabela === "channel_session_health" && o.op === "upsert")).toBe(false);
    expect(ops.some((o) => o.tabela === "channel_session_health" && o.op === "update")).toBe(true);
  });
});
