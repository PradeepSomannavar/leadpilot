import { beforeEach, describe, expect, it, vi } from "vitest";

const SEGREDO = "segredo-de-cron-da-voz";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SEGREDO, INTERNAL_SECRET: "" },
}));

vi.mock("@/lib/waha/client", () => ({ getWahaClient: () => null }));

const sincronizou = vi.fn();
vi.mock("@/lib/channels/health", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sincronizarSaudeDaConexao: (...args: unknown[]) => {
    sincronizou(...args);
    return Promise.resolve("sem_mudanca");
  },
}));

const avisos = vi.fn();
vi.mock("@/lib/logger", () => ({
  logger: { warn: (...a: unknown[]) => avisos(...a), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

/** As linhas que a consulta desta rodada devolve. */
let linhas: Array<Record<string, unknown>> = [];
const atualizou = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const cadeia: Record<string, unknown> = {};
      for (const m of ["select", "is", "eq"]) cadeia[m] = () => cadeia;
      cadeia.update = (patch: unknown) => {
        atualizou(patch);
        const p = patch as Record<string, unknown>;
        if (p && "consecutive_health_fails" in p) {
          for (const l of linhas) l.consecutive_health_fails = p.consecutive_health_fails;
        }
        return cadeia;
      };
      cadeia.limit = async () => ({ data: linhas, error: null });
      return cadeia;
    },
  }),
}));

function sessao(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "sess",
    organization_id: "org",
    status: "WORKING",
    display_name: null,
    phone_number: null,
    archived_at: null,
    provider: "waha",
    waha_session_name: "numero-de-verdade",
    meta_phone_number_id: null,
    zernio_account_id: null,
    ...over,
  };
}

async function rodar(): Promise<{ status: number; body: Record<string, unknown> }> {
  const { GET } = await import("@/app/api/v1/cron/channel-health/route");
  const res = await GET({ headers: new Headers({ authorization: `Bearer ${SEGREDO}` }) } as never);
  const json = (await res.json()) as { data?: Record<string, unknown> };
  return { status: res.status, body: json.data ?? {} };
}

beforeEach(() => {
  vi.clearAllMocks();
  linhas = [];
});

async function rodarAteGravar() {
  await rodar();
  return rodar();
}

describe("o vigia de conexão sobrevive a um provider que ele não sabe consultar", () => {
  it("controle positivo: a rodada verifica um canal de mensagem", async () => {
    // Sem isto, "a rodada não quebrou" seria verdade por não ter medido nada.
    linhas = [sessao({ id: "waha-1" })];
    const { status, body } = await rodarAteGravar();
    expect(status).toBe(200);
    expect(body.verificadas).toBe(1);
    expect(sincronizou).toHaveBeenCalledTimes(1);
  });

  it("uma linha de chamada de voz é ignorada, e a seguinte segue vigiada", async () => {
    linhas = [
      sessao({ id: "voz", provider: "wacalls", waha_session_name: null }),
      sessao({ id: "waha-2" }),
    ];
    const { status, body } = await rodarAteGravar();
    expect(status).toBe(200);
    expect(body.sessoes).toBe(2);
    // A que importa: a org que vem DEPOIS da voz na fila não pode ficar sem vigia.
    expect(body.verificadas).toBe(1);
    expect(body.ignoradas).toBe(1);
    expect(sincronizou).toHaveBeenCalledTimes(1);
    // Categoria não é falha: nada de `warn` por sessão de voz a cada minuto.
    expect(avisos).not.toHaveBeenCalled();
  });

  it("provider que o banco aceita e esta imagem não conhece não aborta a rodada", async () => {
    linhas = [
      sessao({ id: "futuro", provider: "provider-do-futuro", waha_session_name: null }),
      sessao({ id: "waha-3" }),
    ];
    const { status, body } = await rodarAteGravar();
    expect(status).toBe(200);
    expect(body.verificadas).toBe(1);
    expect(avisos).toHaveBeenCalledTimes(2);
    expect(sincronizou).toHaveBeenCalledTimes(1);
  });
});
