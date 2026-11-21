// @vitest-environment node
// Rota de API, sem DOM. Sob jsdom, `req.formData()` lança AssertionError no Node 26 (medido:
// 11 casos com 422); em ambiente `node` o mesmo teste passa nos Node 22 e 26.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

import { ApiError } from "@/lib/api/types";
import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const FUNIL = "33333333-3333-4333-8333-333333333333";
const ETAPA = "44444444-4444-4444-8444-444444444444";

function sessao(papel: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: papel }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[papel] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: papel } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

/** Dublê de `contacts` que anota os INSERTs — é como se conta duplicata. */
function fazerSupabase(existente: { id: string } | null) {
  const inseridos: Record<string, unknown>[] = [];
  const from = (tabela: string) => {
    const elo: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "limit", "order"]) elo[m] = () => elo;
    elo.insert = (linha: Record<string, unknown>) => {
      if (tabela === "contacts") inseridos.push(linha);
      return elo;
    };
    elo.single = () => Promise.resolve({ data: { id: `novo-${inseridos.length}` }, error: null });
    elo.maybeSingle = () => Promise.resolve({ data: existente, error: null });
    return elo;
  };
  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return { inseridos };
}

interface EtapaDoFunil {
  id: string;
  position: number;
  pipeline_id: string;
  organization_id: string;
  is_archived: boolean;
  is_won: boolean;
  is_lost: boolean;
}

/** Etapa aberta, deste funil e desta org — só o que difere disso é escrito. */
function etapa(diferente: Partial<EtapaDoFunil> & { id: string; position: number }): EtapaDoFunil {
  return {
    pipeline_id: FUNIL,
    organization_id: ORG,
    is_archived: false,
    is_won: false,
    is_lost: false,
    ...diferente,
  };
}

function fazerSupabaseComEtapas(etapas: EtapaDoFunil[]) {
  const inseridos: Record<string, unknown>[] = [];
  const consultadas: string[] = [];
  const from = (tabela: string) => {
    consultadas.push(tabela);
    const filtros: [string, unknown][] = [];
    let ordenadaPor: string | null = null;
    let teto = Number.POSITIVE_INFINITY;
    const elo: Record<string, unknown> = {};
    for (const m of ["select", "in"]) elo[m] = () => elo;
    elo.eq = (coluna: string, valor: unknown) => {
      filtros.push([coluna, valor]);
      return elo;
    };
    elo.order = (coluna: string) => {
      ordenadaPor = coluna;
      return elo;
    };
    elo.limit = (n: number) => {
      teto = n;
      return elo;
    };
    elo.insert = (linha: Record<string, unknown>) => {
      if (tabela === "contacts") inseridos.push(linha);
      return elo;
    };
    elo.single = () => Promise.resolve({ data: { id: `novo-${inseridos.length}` }, error: null });
    elo.maybeSingle = () => {
      if (tabela !== "crm_stages") return Promise.resolve({ data: null, error: null });
      const campo = (linha: EtapaDoFunil, coluna: string) =>
        (linha as unknown as Record<string, unknown>)[coluna];
      const restantes = etapas.filter((linha) =>
        filtros.every(([coluna, valor]) => campo(linha, coluna) === valor),
      );
      const coluna = ordenadaPor;
      if (coluna) restantes.sort((a, b) => Number(campo(a, coluna)) - Number(campo(b, coluna)));
      const escolhida = restantes.slice(0, teto)[0];
      return Promise.resolve({ data: escolhida ? { id: escolhida.id } : null, error: null });
    };
    return elo;
  };
  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return { inseridos, consultadas };
}

function pedido(csv: string, campos: Record<string, string | null> = {}) {
  const B = "----deskcommTesteDeImportacao";
  const parte = (nome: string, valor: string, arquivo?: string) =>
    `--${B}\r\nContent-Disposition: form-data; name="${nome}"` +
    (arquivo ? `; filename="${arquivo}"\r\nContent-Type: text/csv` : "") +
    `\r\n\r\n${valor}\r\n`;

  let corpo = parte("file", csv, "leads.csv");
  const funil = campos.pipeline_id === null ? null : (campos.pipeline_id ?? FUNIL);
  const etapa = campos.stage_id === null ? null : (campos.stage_id ?? ETAPA);
  if (funil !== null) corpo += parte("pipeline_id", funil);
  if (etapa !== null) corpo += parte("stage_id", etapa);
  corpo += `--${B}--\r\n`;

  return pedidoComTamanho("http://x/api/v1/leads/import", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${B}` },
    body: corpo,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessao("agent");
  vi.mocked(createLeadHandler).mockResolvedValue({ id: "lead" } as never);
});

describe("POST /api/v1/leads/import", () => {
  it("cria um negócio por linha, com a ORG da sessão", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome,valor\nAna,100\nBruno,200"));

    expect(res.status).toBe(200);
    expect(vi.mocked(createLeadHandler)).toHaveBeenCalledTimes(2);
    for (const [, ctx] of vi.mocked(createLeadHandler).mock.calls) {
      expect((ctx as { organization_id: string }).organization_id).toBe(ORG);
    }
  });

  // O gatilho de follow-up "Lead criado" lê essa marca para não inscrever a
  // planilha inteira de uma vez (`lib/followup/gatilho-lead.ts`).
  it("marca cada linha como vinda de planilha", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await pedido("nome,valor\nAna,100"));

    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ via_planilha: true });
  });

  it("não decide a moeda: deixa para a da organização", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await pedido("nome,valor\nAna,100"));

    const [, , input] = vi.mocked(createLeadHandler).mock.calls[0]!;
    expect(input).not.toHaveProperty("currency");
  });

  it("uma linha ruim não derruba as outras — e o motivo volta com o número da linha", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome,valor\nAna,100\nBruno,doze mil\nCarla,300"));
    const corpo = (await res.json()) as { data: { criados: number; erros: { linha: number }[] } };

    expect(corpo.data.criados).toBe(2);
    expect(corpo.data.erros.map((e) => e.linha)).toEqual([3]);
  });

  it("uma ETAPA de outra organização derruba a importação inteira, e cedo", async () => {
    // Se a etapa não é desta org, ela não será na linha 2 nem na 300. Seguir
    // gastaria 300 tentativas para colher 300 vezes o mesmo erro.
    fazerSupabase(null);
    vi.mocked(createLeadHandler).mockRejectedValue(
      new ApiError(404, "not_found", undefined, "rid", "Stage not found."),
    );
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome\nAna\nBruno\nCarla"));

    expect(res.status).toBe(404);
    expect(vi.mocked(createLeadHandler)).toHaveBeenCalledTimes(1);
  });

  it("o mesmo telefone em três linhas vira UM contato", async () => {
    const espiao = fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(
      await pedido(
        "nome,telefone\nAna,11988887777\nAna (2),(11) 98888-7777\nAna (3),+5511988887777",
      ),
    );

    expect(espiao.inseridos).toHaveLength(1);
  });

  it("contato que já existe é REUSADO, não duplicado", async () => {
    const espiao = fazerSupabase({ id: "contato-existente" });
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await pedido("nome,telefone\nAna,11988887777"));

    expect(espiao.inseridos).toHaveLength(0);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({
      contact_id: "contato-existente",
    });
  });

  it("audita o GESTO, não só os 300 lead.created soltos", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await pedido("nome\nAna\nBruno"));

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "lead.imported",
        organizationId: ORG,
        metadata: expect.objectContaining({ criados: 2 }),
      }),
    );
  });

  it("sem funil escolhido, 422 antes de ler o arquivo", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");
    const res = await POST(await pedido("nome\nAna", { pipeline_id: null, stage_id: null }));
    expect(res.status).toBe(422);
    expect(vi.mocked(createLeadHandler)).not.toHaveBeenCalled();
  });

  it("planilha sem coluna que nomeie o negócio é recusada com 422", async () => {
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");
    const res = await POST(await pedido("valor,origem\n100,site"));
    expect(res.status).toBe(422);
    expect(vi.mocked(createLeadHandler)).not.toHaveBeenCalled();
  });

  it("sem stage_id no form (o caminho REAL do ImportarLeads.tsx) entra na primeira etapa do funil", async () => {
    fazerSupabaseComEtapas([etapa({ id: ETAPA, position: 1000 })]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome\nAna", { stage_id: null }));

    expect(res.status).toBe(200);
    expect(vi.mocked(createLeadHandler)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({
      pipeline_id: FUNIL,
      stage_id: ETAPA,
    });
  });

  it("sem stage_id e sem etapa ABERTA no funil, 422 — e o 422 é o do fallback, não o da guarda velha", async () => {
    const espiao = fazerSupabaseComEtapas([etapa({ id: "so-ganho", position: 500, is_won: true })]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome\nAna", { stage_id: null }));
    const corpo = (await res.json()) as { error: { message: string } };

    expect(res.status).toBe(422);
    expect(espiao.consultadas).toContain("crm_stages");
    expect(corpo.error.message).toBe("This pipeline has no open stages.");
    expect(vi.mocked(createLeadHandler)).not.toHaveBeenCalled();
  });

  it("etapa de OUTRA ORGANIZAÇÃO com position menor não é escolhida", async () => {
    fazerSupabaseComEtapas([
      etapa({
        id: "de-outra-org",
        position: 100,
        organization_id: "99999999-9999-4999-8999-999999999999",
      }),
      etapa({ id: ETAPA, position: 1000 }),
    ]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome\nAna", { stage_id: null }));

    expect(res.status).toBe(200);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ stage_id: ETAPA });
  });

  it("etapa de GANHO com position menor não é escolhida — a planilha não nasce vendida", async () => {
    fazerSupabaseComEtapas([
      etapa({ id: "pago", position: 500, is_won: true }),
      etapa({ id: ETAPA, position: 1000 }),
    ]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome\nAna", { stage_id: null }));

    expect(res.status).toBe(200);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ stage_id: ETAPA });
  });

  it("etapa de PERDA com position menor não é escolhida — a planilha não nasce perdida", async () => {
    // Pior que o ganho: o trigger de perda aborta a linha com
    // `lost_reason_required`, e a rota devolveria 200 com "0 leads criados".
    fazerSupabaseComEtapas([
      etapa({ id: "cancelado", position: 500, is_lost: true }),
      etapa({ id: ETAPA, position: 1000 }),
    ]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const res = await POST(await pedido("nome\nAna", { stage_id: null }));

    expect(res.status).toBe(200);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ stage_id: ETAPA });
  });

  it("viewer não importa", async () => {
    sessao("viewer");
    fazerSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");
    const res = await POST(await pedido("nome\nAna"));
    expect(res.status).toBe(403);
  });
});

// Este teste isola o handler; autoridade de suporte é exercitada na suíte própria.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
