import { beforeEach, describe, expect, it, vi } from "vitest";

import { podarHistoricoDeCaptacao } from "@/lib/webhooks/retencao-da-captacao";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo",
    INTERNAL_SECRET: "",
    WEBHOOK_LOG_BODY_RETENTION_DAYS: "",
    WEBHOOK_LOG_ROW_RETENTION_DAYS: "",
    LEAD_CAPTURE_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));
const capturou = vi.fn();
vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => capturou(...args),
}));

/** O que o DELETE da captação devolve nesta rodada. */
let respostaDelete: { data: { id: string }[]; error: { message: string } | null };
/** As linhas que a busca do arquivo forense enxerga (o outro par da rodada). */
let linhasDoArquivo: { id: string; received_at?: string }[] = [];
/** O que a poda mandou ao banco, na ordem em que mandou. */
let ordensPedidas: { coluna: string }[] = [];
/** O tamanho do lote que chegou no `limit`. */
let lotePedido = 0;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela === "webhook_lead_captures") {
        // O heart da cerca: `limit` sem `order` LANÇA, como o PostgREST 12.2
        // faz (400 PGRST109). O `ordenado` é lido pelo `limit` abaixo.
        let ordenado = false;
        const apagando: Record<string, unknown> = {
          delete: () => apagando,
          lt: () => apagando,
          select: () => apagando,
          order: (coluna: string) => {
            ordenado = true;
            ordensPedidas.push({ coluna });
            return apagando;
          },
          limit: (n: number) => {
            if (!ordenado) {
              throw new Error("PGRST109: A 'limit' was applied without an explicit 'order'");
            }
            lotePedido = n;
            return apagando;
          },
          then: (r: (v: unknown) => unknown) => Promise.resolve(respostaDelete).then(r),
        };
        return apagando;
      }
      const busca: Record<string, unknown> = {
        select: () => busca,
        is: () => busca,
        lt: () => busca,
        // `lte`: desde o #2324 o esvaziamento corta por DATA (o `received_at` da
        // última linha do lote), não por lista de ids na URL.
        lte: () => busca,
        order: () => busca,
        update: () => busca,
        in: () => busca,
        delete: () => buscaApagadas,
        limit: () => busca,
        then: (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: linhasDoArquivo, error: null }).then(r),
      };
      const buscaApagadas: Record<string, unknown> = {
        select: () => buscaApagadas,
        is: () => buscaApagadas,
        lt: () => buscaApagadas,
        order: () => buscaApagadas,
        limit: () => buscaApagadas,
        then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
      };
      return busca;
    },
  }),
}));

async function banco(sobrescreve?: Partial<typeof respostaDelete>) {
  respostaDelete = { data: [], error: null, ...sobrescreve };
  ordensPedidas = [];
  lotePedido = 0;
  linhasDoArquivo = [];
  const { createAdminClient } = await import("@/lib/supabase/admin");
  return createAdminClient() as never;
}

describe("o DELETE da captação ordena o lote antes de limitá-lo", () => {
  it("manda `order` pela chave primária, e na ordem crescente", async () => {
    const admin = await banco({ data: [{ id: "c1" }] });
    await podarHistoricoDeCaptacao(admin, { diasBrutos: "365" });
    expect(ordensPedidas).toEqual([{ coluna: "id" }]);
  });

  it("ordena ANTES de limitar — o dublê recusa `limit` sem `order` (PGRST109)", async () => {
    const admin = await banco({ data: [{ id: "c1" }] });
    const r = await podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 7 });
    // Chega aqui porque o `order` veio antes do `limit` — e o lote pedido é o
    // que o chamador mandou.
    expect(r.apagadas).toBe(1);
    expect(lotePedido).toBe(7);
  });

  it("a ordem deixa a drenagem REPRODUZÍVEL: dois lotes do mesmo recorte, mesma ordem", async () => {
    const admin = await banco({ data: [{ id: "c1" }] });
    await podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 500 });
    const primeira = JSON.stringify(ordensPedidas);
    ordensPedidas = [];
    await podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 500 });
    expect(JSON.stringify(ordensPedidas)).toBe(primeira);
  });
});

describe("a falha do DELETE sobe — ela não vira `apagadas: 0`", () => {
  it("propaga a mensagem do banco, com o nome da tabela na frente", async () => {
    const admin = await banco({
      error: { message: "permission denied for table webhook_lead_captures" },
    });
    await expect(podarHistoricoDeCaptacao(admin, { diasBrutos: "365" })).rejects.toThrow(
      /webhook_lead_captures: permission denied/,
    );
  });

  it("NÃO devolve um resultado de sucesso — o chamador não pode ler `apagadas: 0`", async () => {
    const admin = await banco({ error: { message: "connection reset by peer" } });
    await expect(podarHistoricoDeCaptacao(admin, { diasBrutos: "365" })).rejects.toBeInstanceOf(
      Error,
    );
  });
});

describe("o handler do cron — a falha da captação sai pelo mesmo canal das irmãs", () => {
  beforeEach(() => {
    auditou.mockClear();
    capturou.mockClear();
  });

  /** O handler com o cron autorizado, montando a `url` que ele também lê. */
  async function chamarCron(): Promise<Response> {
    const { GET } = await import("@/app/api/v1/cron/webhook-log-retention/route");
    return GET({
      url: "http://localhost/api/v1/cron/webhook-log-retention",
      headers: new Headers({ authorization: "Bearer segredo" }),
    } as never);
  }

  it("rodada em dia responde 200 e a captação apagou o que veio", async () => {
    await banco({ data: [{ id: "c1" }, { id: "c2" }] });
    const resposta = await chamarCron();
    expect(resposta.status).toBe(200);
    const corpo = (await resposta.json()) as { data: { captacao: { apagadas: number } } };
    expect(corpo.data.captacao.apagadas).toBe(2);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("banco recusa o DELETE: a linha `falhou` ENTRA na trilha", async () => {
    await banco({ error: { message: "permission denied for table webhook_lead_captures" } });
    await chamarCron();
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { falhou: true, poda: "webhook_lead_captures" },
    });
  });

  it("banco recusa o DELETE: a rodada responde 500, como as irmãs", async () => {
    await banco({ error: { message: "connection reset by peer" } });
    linhasDoArquivo = [{ id: "e1", received_at: "2026-01-01T00:00:00.000000+00:00" }];
    const resposta = await chamarCron();
    expect(resposta.status).toBe(500);
    const corpo = (await resposta.json()) as {
      error: { code: string; details: { arquivo_forense: { esvaziadas: number } } };
    };
    expect(corpo.error.code).toBe("internal_error");
    // E o que o arquivo forense JÁ tinha feito fica no erro — a rodada falhou,
    // e mesmo assim isto é verdade, e descartar seria perder trabalho feito.
    expect(corpo.error.details.arquivo_forense.esvaziadas).toBe(1);
  });

  it("banco recusa o DELETE: o Sentry é chamado", async () => {
    await banco({ error: { message: "connection reset by peer" } });
    await chamarCron();
    await new Promise((r) => setTimeout(r, 0));
    expect(capturou).toHaveBeenCalledTimes(1);
    expect((capturou.mock.calls[0]?.[0] as Error).message).toMatch(/webhook_lead_captures/);
  });
});
