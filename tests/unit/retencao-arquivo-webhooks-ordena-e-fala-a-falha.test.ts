import { beforeEach, describe, expect, it, vi } from "vitest";

import { ErroAoApagarLinhasVelhas, podarArquivoDeWebhooks } from "@/lib/channels/retencao-do-arquivo";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo",
    INTERNAL_SECRET: "",
    WEBHOOK_LOG_BODY_RETENTION_DAYS: 7,
    WEBHOOK_LOG_ROW_RETENTION_DAYS: 90,
    LEAD_CAPTURE_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));
const capturou = vi.fn();
vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => capturou(...args),
}));

/** O que o DELETE do arquivo forense devolve nesta rodada. */
let respostaDeleteArquivo: { data: { id: string }[]; error: { message: string } | null };
/** O que a busca do arquivo forense enxerga (passo 1, o esvaziamento). */
let linhasDoArquivo: { id: string; received_at: string }[] = [];
/** O que o DELETE da captação devolve — a poda IRMÃ, que roda no mesmo tique. */
let respostaDeleteCaptacao: { data: { id: string }[]; error: { message: string } | null };
/** A ordem que cada poda mandou ao banco, e com que lote. `apagando` diz de que cadeia veio. */
let ordensPedidas: { tabela: string; coluna: string; lote: number; apagando: boolean }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const arquivo = tabela === "webhook_events_log";
      const respostaDelete = () => (arquivo ? respostaDeleteArquivo : respostaDeleteCaptacao);
      const respostaBusca = () => ({ data: linhasDoArquivo, error: null });

      // A superfície do DELETE: `.delete().lt().select().order().limit()`.
      let ordenado = false;
      // A ordem e o lote que ESTA chamada recebeu, já pareados — o `limit`
      // chega depois do `order`, então o par só se fecha aqui.
      const registro: { coluna: string; lote: number } = { coluna: "", lote: 0 };
      let apagando = false;
      const cadeia: Record<string, unknown> = {
        delete: () => {
          apagando = true;
          return cadeia;
        },
        lt: () => cadeia,
        lte: () => cadeia,
        is: () => cadeia,
        in: () => cadeia,
        update: () => cadeia,
        select: () => cadeia,
        order: (coluna: string) => {
          ordenado = true;
          registro.coluna = coluna;
          ordensPedidas.push({ tabela, ...registro, apagando });
          return cadeia;
        },
        limit: (n: number) => {
          if (!ordenado) {
            throw new Error("PGRST109: A 'limit' was applied without an explicit 'order'");
          }
          // O registro desta chamada é o ÚLTIMO `order` desta tabela, e o
          // `limit` só chega depois dele — daí percorrer de trás para frente.
          for (let i = ordensPedidas.length - 1; i >= 0; i -= 1) {
            const o = ordensPedidas[i];
            if (o && o.tabela === tabela) {
              o.lote = n;
              break;
            }
          }
          return cadeia;
        },
        then: (r: (v: unknown) => unknown) => {
          const resposta = apagando ? respostaDelete() : respostaBusca();
          return Promise.resolve(resposta).then(r);
        },
      };
      return cadeia;
    },
  }),
}));

async function banco(sobrescreve?: {
  arquivo?: Partial<typeof respostaDeleteArquivo>;
  captacao?: Partial<typeof respostaDeleteCaptacao>;
}) {
  respostaDeleteArquivo = { data: [], error: null, ...sobrescreve?.arquivo };
  respostaDeleteCaptacao = { data: [], error: null, ...sobrescreve?.captacao };
  linhasDoArquivo = [];
  ordensPedidas = [];
  const { createAdminClient } = await import("@/lib/supabase/admin");
  return createAdminClient() as never;
}

describe("o DELETE do arquivo de webhooks ordena o lote antes de limitá-lo", () => {
  it("manda `order` pela chave primária, e na ordem crescente", async () => {
    const admin = await banco({ arquivo: { data: [{ id: "e1" }] } });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(ordensPedidas.filter((o) => o.apagando)).toEqual([
      { tabela: "webhook_events_log", coluna: "id", lote: 500, apagando: true },
    ]);
  });

  it("ordena ANTES de limitar — o dublê recusa `limit` sem `order` (PGRST109)", async () => {
    const admin = await banco({ arquivo: { data: [{ id: "e1" }, { id: "e2" }] } });
    const r = await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 7 });
    expect(r.apagadas).toBe(2);
    const doArquivo = ordensPedidas.find((o) => o.apagando);
    expect(doArquivo?.lote).toBe(7);
  });

  it("a ordem deixa a drenagem REPRODUZÍVEL: dois lotes do mesmo recorte, mesma ordem", async () => {
    const admin = await banco({ arquivo: { data: [{ id: "e1" }] } });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 500 });
    const primeira = ordensPedidas.filter((o) => o.apagando);
    expect(primeira.length).toBeGreaterThan(0);
    ordensPedidas = [];
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 500 });
    expect(ordensPedidas.filter((o) => o.apagando)).toEqual(primeira);
  });
});

describe("a falha do DELETE sobe — ela não vira `apagadas: 0`", () => {
  it("propaga a mensagem do banco, com o nome da tabela na frente", async () => {
    const admin = await banco({
      arquivo: { error: { message: "permission denied for table webhook_events_log" } },
    });
    await expect(
      podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }),
    ).rejects.toThrow(/webhook_events_log: permission denied/);
  });

  it("NÃO devolve um resultado de sucesso — o chamador não pode ler `apagadas: 0`", async () => {
    const admin = await banco({ arquivo: { error: { message: "connection reset by peer" } } });
    await expect(
      podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }),
    ).rejects.toBeInstanceOf(Error);
  });

  it("carrega o que o passo 1 JÁ esvaziou — a rodada não perde o trabalho feito", async () => {
    const admin = await banco({
      arquivo: { error: { message: "permission denied" } },
    });
    linhasDoArquivo = Array.from({ length: 3 }, (_, i) => ({
      id: `e${i}`,
      received_at: `2026-01-0${i + 1}T10:00:00.000Z`,
    }));
    const erro = await podarArquivoDeWebhooks(admin, {
      diasComCorpo: 7,
      diasParaApagar: 90,
      lote: 3,
    }).catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroAoApagarLinhasVelhas);
    const parcial = (erro as InstanceType<typeof ErroAoApagarLinhasVelhas>).parcial;
    expect(parcial.esvaziadas).toBe(3);
    expect(parcial.apagadas).toBe(0);
  });

  it("a falha da BUSCA continua devolvendo zero — só o DELETE é irreversível", async () => {
    const admin = {
      from: () => ({
        select: () => ({
          is: () => ({
            lt: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: null, error: { message: "timeout" } }),
              }),
            }),
          }),
        }),
      }),
    } as never;
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }),
    ).resolves.toMatchObject({ esvaziadas: 0, apagadas: 0, temMais: false });
    aviso.mockRestore();
  });
});

describe("o handler do cron — a falha do arquivo sai pelo mesmo canal das irmãs", () => {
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

  it("rodada em dia responde 200 e a poda do arquivo apagou o que veio", async () => {
    await banco({ arquivo: { data: [{ id: "e1" }, { id: "e2" }] } });
    const resposta = await chamarCron();
    expect(resposta.status).toBe(200);
    const corpo = (await resposta.json()) as {
      data: { apagadas: number; captacao: { apagadas: number } };
    };
    expect(corpo.data.apagadas).toBe(2);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("banco recusa o DELETE do arquivo: a linha `falhou` ENTRA na trilha", async () => {
    await banco({ arquivo: { error: { message: "permission denied for table webhook_events_log" } } });
    await chamarCron();
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { falhou: true, poda: "webhook_events_log" },
    });
  });

  it("banco recusa o DELETE do arquivo: a rodada responde 500", async () => {
    await banco({ arquivo: { error: { message: "connection reset by peer" } } });
    const resposta = await chamarCron();
    expect(resposta.status).toBe(500);
    const corpo = (await resposta.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("internal_error");
  });

  it("banco recusa o DELETE do arquivo: o Sentry é chamado", async () => {
    await banco({ arquivo: { error: { message: "connection reset by peer" } } });
    await chamarCron();
    await new Promise((r) => setTimeout(r, 0));
    expect(capturou).toHaveBeenCalledTimes(1);
    expect((capturou.mock.calls[0]?.[0] as Error).message).toMatch(/webhook_events_log/);
  });

  it("o que o passo 1 esvaziou ANTES da falha vem no corpo do 500", async () => {
    await banco({ arquivo: { error: { message: "permission denied" } } });
    linhasDoArquivo = [
      { id: "e1", received_at: "2026-01-01T10:00:00.000Z" },
      { id: "e2", received_at: "2026-01-02T10:00:00.000Z" },
    ];
    const resposta = await chamarCron();
    expect(resposta.status).toBe(500);
    const corpo = (await resposta.json()) as {
      error: { details: { arquivo_forense: { esvaziadas: number; apagadas: number } } };
    };
    expect(corpo.error.details.arquivo_forense).toMatchObject({ esvaziadas: 2, apagadas: 0 });
  });

  it("a falha do arquivo NÃO leva a captação junto — ela roda no mesmo tique", async () => {
    await banco({
      arquivo: { error: { message: "permission denied for table webhook_events_log" } },
      captacao: { data: [{ id: "c1" }, { id: "c2" }] },
    });
    const resposta = await chamarCron();
    expect(resposta.status).toBe(500);
    const corpo = (await resposta.json()) as {
      error: {
        details: {
          arquivo_forense: { esvaziadas: number };
          captacao: { apagadas: number };
        };
      };
    };
    expect(corpo.error.details.captacao.apagadas).toBe(2);
  });

  it("as DUAS falhas na mesma rodada: DUAS linhas na trilha, cada uma dizendo qual poda", async () => {
    await banco({
      arquivo: { error: { message: "permission denied for table webhook_events_log" } },
      captacao: { error: { message: "permission denied for table webhook_lead_captures" } },
    });
    const resposta = await chamarCron();
    expect(resposta.status).toBe(500);
    expect(auditou).toHaveBeenCalledTimes(2);
    const podas = auditou.mock.calls.map((c) => (c[0] as { metadata: { poda: string } }).metadata.poda);
    expect(podas.sort()).toEqual(["webhook_events_log", "webhook_lead_captures"]);
  });
});
