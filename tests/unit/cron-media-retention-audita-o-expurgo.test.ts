import { beforeEach, describe, expect, it, vi } from "vitest";

const SEGREDO = "segredo-de-cron-do-teste-1765";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: SEGREDO,
    INTERNAL_SECRET: "",
    JOB_QUEUE_RETENTION_DAYS: "",
    AUDIT_LOG_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));

/** O que cada chamada do `rpc` devolve nesta rodada. */
let respostasRpc: Array<{ vencidas?: number; orfas?: number; expurgadas?: number }> = [];
let chamadasRpc = 0;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => {
      const r = respostasRpc[Math.min(chamadasRpc, respostasRpc.length - 1)] ?? {};
      chamadasRpc += 1;
      return { data: r, error: null };
    },
  }),
}));

function requisicaoAutorizada(): Parameters<
  typeof import("@/app/api/v1/cron/media-retention/route").GET
>[0] {
  // As rotas só leem `headers.get("authorization")`; montar um `NextRequest` de
  // verdade traria o runtime do Next para dentro de um teste que não o exercita.
  return { headers: new Headers({ authorization: `Bearer ${SEGREDO}` }) } as never;
}

async function chamarRota() {
  const { GET } = await import("@/app/api/v1/cron/media-retention/route");
  const resposta = await GET(requisicaoAutorizada());
  return resposta.json() as Promise<{ data: Record<string, number> }>;
}

/** A linha de `retention.sweep_run` da rodada, se houver. */
function linhaDaTrilha(): Record<string, number> | undefined {
  const chamada = auditou.mock.calls.at(-1)?.[0] as
    | { action?: string; metadata?: Record<string, number> }
    | undefined;
  if (chamada?.action !== "retention.sweep_run") return undefined;
  return chamada.metadata;
}

beforeEach(() => {
  auditou.mockClear();
  chamadasRpc = 0;
  respostasRpc = [{ vencidas: 0, orfas: 0, expurgadas: 0 }];
});

describe("media-retention — a contagem do expurgo chega à trilha (0435)", () => {
  it("a rodada que SÓ expurgou AUDITA e diz quantas linhas saíram da fila", () => {
    respostasRpc = [{ vencidas: 0, orfas: 0, expurgadas: 2 }];

    return chamarRota().then((corpo) => {
      expect(auditou).toHaveBeenCalledTimes(1);
      expect(corpo.data).toMatchObject({ vencidas: 0, orfas: 0, expurgadas: 2 });
      // E a metadata diz o essencial: quantas linhas SAÍRAM DA FILA.
      expect(linhaDaTrilha()).toMatchObject({ origem: "media-retention", expurgadas: 2 });
    });
  });

  it("rodada sem nada a fazer continua calada (a direção que não pode se perder)", () => {
    // Se a contagem do expurgo tivesse virado «audita sempre», este seria o
    // caso que regride: batida diária numa tabela append-only.
    respostasRpc = [{ vencidas: 0, orfas: 0, expurgadas: 0 }];

    return chamarRota().then((corpo) => {
      expect(auditou).not.toHaveBeenCalled();
      expect(corpo.data).toMatchObject({ vencidas: 0, orfas: 0, expurgadas: 0 });
    });
  });

  it("a rodada que enfileira continua auditando, e agora também diz o que expurgou", () => {
    respostasRpc = [{ vencidas: 3, orfas: 1, expurgadas: 5 }];

    return chamarRota().then((corpo) => {
      expect(auditou).toHaveBeenCalledTimes(1);
      expect(corpo.data).toMatchObject({ vencidas: 3, orfas: 1, expurgadas: 5 });
      expect(linhaDaTrilha()).toMatchObject({ vencidas: 3, orfas: 1, expurgadas: 5 });
    });
  });

  it("a contagem é SOMADA entre as tandas, e a última tanda que enfileirou decide a rodada", () => {
    respostasRpc = [
      { vencidas: 500, orfas: 0, expurgadas: 0 },
      { vencidas: 500, orfas: 0, expurgadas: 3 },
      { vencidas: 4, orfas: 0, expurgadas: 7 },
    ];

    return chamarRota().then((corpo) => {
      expect(corpo.data).toMatchObject({ vencidas: 1004, orfas: 0, expurgadas: 10, tandas: 3 });
      expect(linhaDaTrilha()).toMatchObject({ vencidas: 1004, expurgadas: 10, tandas: 3 });
    });
  });

  it("o expurgo NÃO interrompe o laço: a tanda que enfileira continua enfileirando", () => {
    respostasRpc = [
      { vencidas: 500, orfas: 0, expurgadas: 4 },
      { vencidas: 12, orfas: 0, expurgadas: 0 },
    ];

    return chamarRota().then((corpo) => {
      expect(chamadasRpc).toBe(2);
      expect(corpo.data).toMatchObject({ vencidas: 512, expurgadas: 4, tandas: 2 });
    });
  });

  it("uma função antiga (sem a chave `expurgadas`) não quebra a rodada", () => {
    respostasRpc = [{ vencidas: 1, orfas: 0 }];

    return chamarRota().then((corpo) => {
      expect(corpo.data).toMatchObject({ vencidas: 1, orfas: 0, expurgadas: 0 });
      expect(auditou).toHaveBeenCalledTimes(1);
    });
  });
});
