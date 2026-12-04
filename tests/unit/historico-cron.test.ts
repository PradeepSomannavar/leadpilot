import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ClienteWaha from "@/lib/waha/client";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tabela: [] as Row[],
  updates: [] as Array<{ payload: Row; filtros: Record<string, unknown> }>,
  selects: [] as Array<Record<string, unknown>>,
  rodadas: [] as Array<{ id: string; teto: unknown; opcoes?: { prazo?: number } }>,
  autoriza: true,
  rodadaLanca: null as string | null,
  aposSelect: null as null | (() => void),

  avancoPorRodada: 0,

  statusDaRodada: {} as Record<string, string>,
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => h.autoriza }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const auditSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ audit: auditSpy }));
vi.mock("@/lib/channels/historico/rodada", () => ({
  TETO_PADRAO: { conversas: 3, mensagens: 300, chamadas: 20 },
  rodarUmaRodada: vi.fn(async (admin: unknown, id: string, ceiling: unknown, options?: { prazo?: number }) => {
    h.rodadas.push({ id, teto: ceiling, opcoes: options });
    if (h.avancoPorRodada) vi.setSystemTime(Date.now() + h.avancoPorRodada);
    if (h.rodadaLanca) throw new Error(h.rodadaLanca);
    return { status: h.statusDaRodada[id] ?? "rodando", gravadas: 1, existentes: 0 };
  }),
}));


const fallsSpy = vi.hoisted(() => ({
  abrir: vi.fn(async () => ({ criadas: 0 })),
  preparar: vi.fn(async () => ({ promovidas: 0, canceladas: 0 })),
  operantes: vi.fn(async () => [] as string[]),
}));
vi.mock("@/lib/channels/historico/quedas", () => ({
  abrirRecuperacoesDasQuedas: fallsSpy.abrir,
  prepararRecuperacoesAguardando: fallsSpy.preparar,
  organizacoesOperantes: fallsSpy.operantes,
}));
vi.mock("@/lib/channels/historico/avisos-da-queda", () => ({ fecharAvisosDeClienteRespondido: vi.fn(async () => 0) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      if (t !== "importacoes_de_historico") throw new Error(`tabela inesperada: ${t}`);
      const query = (op: "select" | "update", payload?: Row) => {
        const filters: Record<string, unknown> = {};
        const run = async () => {
          const target = h.tabela.filter((l) =>
            Object.entries(filters).every(([k, v]) => (k === "organizations.status" ? true : l[k] === v)),
          );
          if (op === "update") {
            h.updates.push({ payload: payload!, filtros: { ...filters } });
            target.forEach((l) => Object.assign(l, payload));
            return { data: target.map((l) => ({ id: l.id })), error: null };
          }
          h.selects.push({ ...filters });
          const copy = target.map((l) => ({ ...l }));
          h.aposSelect?.();
          return { data: copy, error: null };
        };
        const q: Record<string, unknown> = {
          select: () => q,
          eq: (k: string, v: unknown) => { filters[k] = v; return q; },
          order: () => q,
          limit: () => q,
          then: (response: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(response, rej),
        };
        return q;
      };
      return { select: () => query("select"), update: (p: Row) => query("update", p) };
    },
  }),
}));

const { GET } = await import("@/app/api/v1/cron/historico-import/route");
const { MARGEM_PARA_CHAMADA_MS: MARGEM_TO_CALL_MS, PRAZO_DA_CHAMADA_MS: DEADLINE_OF_CALL_MS } = await import("@/lib/channels/historico/prazo");
const call = () => GET(new Request("http://localhost/api/v1/cron/historico-import") as never);
const row = (id: string, extra: Row = {}): Row => ({
  id,
  organization_id: "org",
  channel_session_id: `s-${id}`,
  status: "rodando",
  cursor: { indiceConversa: 2, offsetMensagens: 0, desde: 1 },
  updated_at: "2026-10-20T10:00:00.000Z",
  organizations: { status: "active" },
  ...extra,
});

beforeEach(() => {
  h.tabela = [];
  h.updates.length = 0;
  h.selects.length = 0;
  h.rodadas.length = 0;
  h.autoriza = true;
  h.rodadaLanca = null;
  h.aposSelect = null;
  h.avancoPorRodada = 0;
  h.statusDaRodada = {};
  auditSpy.mockReset();
  vi.useRealTimers();
});

describe("history import cron (#999)", () => {
  it("a fall step that fails not for the rounds", async () => {
    fallsSpy.abrir.mockRejectedValueOnce(new Error("event_log fora do ar"));
    h.tabela = [row("a")];
    const r = await call();
    expect(r.status).toBe(200);
    expect(fallsSpy.abrir).toHaveBeenCalledTimes(1);
    expect(h.rodadas.map((x) => x.id)).toEqual(["a"]);
  });

  it("without secret it is 403 and does not scan anything", async () => {
    h.autoriza = false;
    expect((await call()).status).toBe(403);
    expect(h.selects).toEqual([]);
    expect(h.rodadas).toEqual([]);
  });

  it("runs ONE round of each import running, with the standard roof", async () => {
    h.tabela = [row("a"), row("b"), row("c", { status: "previa" }), row("d", { status: "concluida" })];
    const r = await call();
    expect(r.status).toBe(200);
    expect(h.rodadas.map((x) => x.id)).toEqual(["a", "b"]);
    expect(h.rodadas[0]!.teto).toEqual({ conversas: 3, mensagens: 300, chamadas: 20 });
    expect(h.selects[0]).toMatchObject({ status: "rodando" });
    expect((await r.json()).data).toMatchObject({ rodadas: 2 });
  });

  it("the round receives the call deadline, and the scheduler's curl waits longer than him, by far", async () => {
    h.tabela = [row("a")];
    const start = Date.now();
    await call();
    const deadline = h.rodadas[0]!.opcoes?.prazo;
    expect(typeof deadline).toBe("number");
    expect(deadline!).toBeGreaterThan(start);
    expect(deadline!).toBeLessThanOrEqual(Date.now() + DEADLINE_OF_CALL_MS);

    const entrypoint = readFileSync("docker/scheduler/entrypoint.sh", "utf8");
    const job = entrypoint.match(/^[^#\n]*\|(\d+)\|api\/v1\/cron\/historico-import$/m);
    expect(job).not.toBeNull();

    expect(Number(job![1]) * 1000).toBeGreaterThanOrEqual(DEADLINE_OF_CALL_MS + 15_000);
  });

  it("no time for a call to the channel, it doesn't start another round or stop the import", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    h.tabela = [row("a"), row("b")];

    h.avancoPorRodada = DEADLINE_OF_CALL_MS - MARGEM_TO_CALL_MS + 1;
    await call();
    expect(h.rodadas.map((x) => x.id)).toEqual(["a"]);
    expect(h.updates.map((u) => u.filtros.id)).toEqual(["a"]);
  });

  it("the margin for a call is the WAHA customer's standard ceiling, and it is up to the download", async () => {
    const { TETO_PADRAO_MS: CEILING_PATTERN_MS } = await vi.importActual<typeof ClienteWaha>("@/lib/waha/client");
    const { TETO_DO_DOWNLOAD_MS: CEILING_DOWNLOAD_MS } = await import("@/lib/channels/historico/prazo");
    expect(MARGEM_TO_CALL_MS).toBe(CEILING_PATTERN_MS);
    expect(CEILING_DOWNLOAD_MS).toBeLessThanOrEqual(MARGEM_TO_CALL_MS);
  });

  it("hangs before running: conditional update on updated_at read, with hang_ate on cursor", async () => {
    h.tabela = [row("a")];
    await call();
    const lock = h.updates[0]!;
    expect(lock.filtros).toMatchObject({ id: "a", organization_id: "org", status: "rodando", updated_at: "2026-10-20T10:00:00.000Z" });
    expect(lock.payload.cursor).toMatchObject({ indiceConversa: 2, offsetMensagens: 0, desde: 1 });
    expect(Date.parse((lock.payload.cursor as { trava_ate: string }).trava_ate)).toBeGreaterThan(Date.now());
  });

  it("import with current lock is excluded; expired lock is resumed", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const past = new Date(Date.now() - 60_000).toISOString();
    h.tabela = [
      row("presa", { cursor: { indiceConversa: 0, offsetMensagens: 0, trava_ate: future } }),
      row("vencida", { cursor: { indiceConversa: 0, offsetMensagens: 0, trava_ate: past } }),
    ];
    await call();
    expect(h.rodadas.map((x) => x.id)).toEqual(["vencida"]);
  });

  it("whoever loses the lock (another execution recorded it before) does not run", async () => {
    h.tabela = [row("a")];

    h.aposSelect = () => {
      h.tabela[0]!.updated_at = "2026-10-20T10:00:05.000Z";
    };
    await call();
    expect(h.rodadas).toEqual([]);
  });

  it("the END of the import audit (completed or error); round that only moves the cursor", async () => {
    h.tabela = [row("a"), row("b"), row("c")];
    h.statusDaRodada = { a: "concluida", b: "erro" };
    await call();
    expect(auditSpy.mock.calls.map(([e]) => [e.action, e.resourceId, e.metadata?.importacao_id])).toEqual([
      ["channel.historico_import_completed", "s-a", "a"],
      ["channel.historico_import_failed", "s-b", "b"],
    ]);
    expect(auditSpy.mock.calls.every(([e]) => e.organizationId === "org")).toBe(true);
  });

  it("round that throws does not knock down the lot", async () => {
    h.tabela = [row("a"), row("b")];
    h.rodadaLanca = "importacao_leitura: caiu";
    const r = await call();
    expect(r.status).toBe(200);
    expect(h.rodadas.map((x) => x.id)).toEqual(["a", "b"]);
    expect((await r.json()).data).toMatchObject({ falhas: 2 });
  });
});
