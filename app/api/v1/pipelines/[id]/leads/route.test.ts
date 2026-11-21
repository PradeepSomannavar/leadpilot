import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { ORG_ID, PIPE, authOk, makeDb, type LeadRow } from "@/tests/helpers/stages-db-double";

const OUTRO_PIPE = "77777777-7777-4777-8777-777777777777";

const ctx = (id: string = PIPE) => ({ params: Promise.resolve({ id }) });

const requisicao = (qs = "", id: string = PIPE) =>
  new NextRequest(`http://localhost/api/v1/pipelines/${id}/leads${qs}`);

function daLista(id: string, over: Record<string, unknown> = {}): LeadRow {
  return {
    id,
    stage_id: "e1",
    pipeline_id: PIPE,
    organization_id: ORG_ID,
    contact_id: null,
    position_in_stage: 0,
    status: "open",
    title: id,
    ...over,
  } as unknown as LeadRow;
}

const CINCO: LeadRow[] = [
  daLista("l1", { position_in_stage: 10, title: "Um" }),
  daLista("l2", { position_in_stage: 20, title: "Dois" }),
  daLista("l3", { position_in_stage: 30, title: "Três" }),
  daLista("l4", { position_in_stage: 40, title: "Quatro" }),
  daLista("l5", { position_in_stage: 50, title: "Cinco" }),
];

/** O corpo do envelope de sucesso, já lido. */
async function corpo(res: Response) {
  return (await res.json()) as {
    data: Array<{ id: string }>;
    meta?: { page: number; per_page: number; has_more: boolean };
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/leads", () => {
  it("exige viewer — ler a lista é a mesma permissão de abrir o quadro", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");
    await GET(requisicao(), ctx());
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("viewer");
  });

  it("sem auth → repassa a resposta do portão, sem ler o banco", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ leads: CINCO });
    const { GET } = await import("./route");
    const res = await GET(requisicao("?page=2&per_page=2"), ctx());
    expect(res.status).toBe(401);
    expect(db.escritas).toEqual([]);
  });

  it("⭐ a PÁGINA 2 devolve só os itens dela, e o `meta` diz que há mais", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");

    const { data, meta } = await corpo(await GET(requisicao("?page=2&per_page=2"), ctx()));

    // Sem `range` na consulta, é aqui que o teste cai: o funil inteiro volta.
    expect(data.map((l) => l.id)).toEqual(["l3", "l4"]);
    expect(meta).toEqual({ page: 2, per_page: 2, has_more: true });
    expect(meta).not.toHaveProperty("total");
  });

  it("a ÚLTIMA página não promete próxima", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");

    const { data, meta } = await corpo(await GET(requisicao("?page=3&per_page=2"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l5"]);
    expect(meta?.has_more).toBe(false);
  });

  it("página cheia na última fatia NÃO tem próxima — a linha a mais é quem fala", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");

    const res = await GET(requisicao("?page=1&per_page=5"), ctx());
    const { data, meta } = await corpo(res);

    expect(data).toHaveLength(5);
    expect(meta).toEqual({ page: 1, per_page: 5, has_more: false });
  });

  it("a linha `per_page + 1` decide o `has_more` e NÃO vai para a tela", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");

    // `per_page=2` num funil de 5: o banco devolve 3 e a tela recebe 2.
    const { data, meta } = await corpo(await GET(requisicao("?page=1&per_page=2"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(meta?.has_more).toBe(true);

    const ultima = await corpo(await GET(requisicao("?page=2&per_page=4"), ctx()));
    expect(ultima.data.map((l) => l.id)).toEqual(["l5"]);
    expect(ultima.meta?.has_more).toBe(false);
  });

  it("⭐ a MESMA posição não embaralha a página: o desempate por `id` é determinístico", async () => {
    authOk();
    const empatados = [
      daLista("l2", { position_in_stage: 10, title: "Dois" }),
      daLista("l1", { position_in_stage: 10, title: "Um" }),
    ];
    makeDb({ leads: empatados });
    const { GET } = await import("./route");

    const p1 = await corpo(await GET(requisicao("?page=1&per_page=1"), ctx()));
    const p2 = await corpo(await GET(requisicao("?page=2&per_page=1"), ctx()));

    expect(p1.data.map((l) => l.id)).toEqual(["l1"]);
    expect(p2.data.map((l) => l.id)).toEqual(["l2"]);
    expect(p1.meta?.has_more).toBe(true);
    expect(p2.meta?.has_more).toBe(false);

    // A ordem da TABELA muda; a da página não. É isto que o desempate promete.
    makeDb({ leads: [...empatados].reverse() });
    const { GET: GET2 } = await import("./route");
    const outra = await corpo(await GET2(requisicao("?page=1&per_page=1"), ctx()));
    expect(outra.data.map((l) => l.id)).toEqual(["l1"]);
  });

  it("a ordem é a do quadro (`position_in_stage`)", async () => {
    authOk();
    // Fora de ordem no banco: com o `.order` apagado, a página sairia embaralhada.
    makeDb({ leads: [CINCO[2]!, CINCO[0]!, CINCO[4]!, CINCO[1]!, CINCO[3]!] });
    const { GET } = await import("./route");

    const { data } = await corpo(await GET(requisicao("?page=1&per_page=10"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l1", "l2", "l3", "l4", "l5"]);
  });

  it("negócio arquivado e negócio de OUTRO funil ficam fora — e do `has_more` também", async () => {
    authOk();
    makeDb({
      leads: [
        CINCO[0]!,
        daLista("arq", { position_in_stage: 60, status: "archived" }),
        daLista("outro", { position_in_stage: 70, pipeline_id: OUTRO_PIPE }),
      ],
    });
    const { GET } = await import("./route");

    const { data, meta } = await corpo(await GET(requisicao("?page=1&per_page=10"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l1"]);
    // Um negócio só, `per_page` 10: nada além dele, então não há próxima. Se o
    // arquivado entrasse na conta, a rota prometeria uma página que volta vazia.
    expect(meta).toEqual({ page: 1, per_page: 10, has_more: false });
  });

  it("`per_page` acima do teto é o TETO, não um 422: a lista inteira não se perde por isso", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");

    const { meta } = await corpo(await GET(requisicao("?per_page=5000"), ctx()));

    expect(meta?.per_page).toBe(200);
  });

  it("`page` inválida (`0`, `abc`) cai na 1 — a resposta não mente sobre a pergunta", async () => {
    authOk();
    makeDb({ leads: CINCO });
    const { GET } = await import("./route");

    for (const invalida of ["0", "abc", "-3"]) {
      const { meta } = await corpo(await GET(requisicao(`?page=${invalida}`), ctx()));
      expect(meta?.page).toBe(1);
    }
  });

  it("funil de outra organização (ou inexistente) → 404, e não lista vazia", async () => {
    authOk();
    // A linha existe, mas é de OUTRA organização: o `eq("organization_id")` é
    // quem separa — sem ele, um id alheio vazaria os negócios do outro tenant.
    makeDb({
      pipelines: [
        {
          id: OUTRO_PIPE,
          name: "Alheio",
          slug: "alheio",
          description: null,
          position: 1000,
          is_default: false,
          is_archived: false,
          organization_id: "99999999-9999-4999-8999-999999999999",
        },
      ],
      leads: CINCO,
    });
    const { GET } = await import("./route");

    const res = await GET(requisicao("", OUTRO_PIPE), ctx(OUTRO_PIPE));

    expect(res.status).toBe(404);
  });

  it("erro de leitura do banco → 500, nunca `data: []` (lista vazia seria mentira)", async () => {
    authOk();
    makeDb({
      leads: CINCO,
      readError: (table) =>
        table === "crm_leads" ? { code: "XX000", message: "banco caiu" } : null,
    });
    const { GET } = await import("./route");

    const res = await GET(requisicao("?page=1&per_page=2"), ctx());

    expect(res.status).toBe(500);
  });
});

describe("o isolamento por organização, medido nos filtros emitidos", () => {
  it("o `organization_id` vai na leitura do funil E na dos negócios", async () => {
    authOk();
    const vistos: Record<string, Array<Array<[string, unknown]>>> = {};
    makeDb({
      leads: CINCO,
      readError: (table, filtros) => {
        (vistos[table] ??= []).push(filtros);
        return null;
      },
    });
    const { GET } = await import("./route");

    await GET(requisicao("?page=1&per_page=2"), ctx());

    expect(vistos.crm_pipelines?.[0]).toContainEqual(["organization_id", ORG_ID]);
    expect(vistos.crm_leads?.[0]).toContainEqual(["organization_id", ORG_ID]);
    expect(vistos.crm_leads?.[0]).toContainEqual(["pipeline_id", PIPE]);
  });

  it("funil com o id certo mas de outra organização → 404", async () => {
    authOk();
    makeDb({
      pipelines: [
        {
          id: PIPE,
          name: "Do vizinho",
          slug: "vizinho",
          description: null,
          position: 1000,
          is_default: false,
          is_archived: false,
          organization_id: "99999999-9999-4999-8999-999999999999",
        },
      ],
      leads: CINCO,
    });
    const { GET } = await import("./route");

    const res = await GET(requisicao(), ctx(PIPE));

    expect(res.status).toBe(404);
  });
});

const RAIZ = process.cwd();

/** O texto da migration que cria o índice, achado pelo NOME do índice. */
function migrationDoIndice(): { arquivo: string; sql: string } {
  const dir = join(RAIZ, "supabase", "migrations");
  const arquivos = readdirSync(dir).filter((f) => f.endsWith(".sql"));
  const comIndice = arquivos.filter((f) =>
    readFileSync(join(dir, f), "utf8").includes("idx_crm_leads_org_pipeline_position_id"),
  );
  expect(
    comIndice,
    "nenhuma migration cria idx_crm_leads_org_pipeline_position_id — o índice que a página precisa não existe no DDL",
  ).toHaveLength(1);
  return { arquivo: comIndice[0]!, sql: readFileSync(join(dir, comIndice[0]!), "utf8") };
}

describe("o índice da página (migration + apêndice no baseline)", () => {
  it("a migration segue o padrão do repositório e se descreve no cabeçalho", () => {
    const { arquivo, sql } = migrationDoIndice();

    expect(arquivo).toMatch(/^\d{14}_\d{4}_[a-z0-9_]+\.sql$/);
    expect(sql).toMatch(/^-- manifest:[ \t]*\S/m);
  });

  it("o índice é criado por idempotência, nas quatro colunas na ordem da consulta", () => {
    const { sql } = migrationDoIndice();

    // `if not exists`: a migration pode rodar num banco que já a aplicou (é o
    // que o `baseline` faz a cada instalação por cima).
    expect(sql).toMatch(/create index if not exists idx_crm_leads_org_pipeline_position_id/i);
    expect(sql).toMatch(
      /on\s+public\.crm_leads\s*\(\s*organization_id\s*,\s*pipeline_id\s*,\s*position_in_stage\s*,\s*id\s*\)/i,
    );
  });

  it("o apêndice do baseline tem o MESMO índice — é ele que o self-host aplica", () => {
    const { sql } = migrationDoIndice();
    const baseline = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");

    // O bloco inteiro da migration precisa estar no baseline: o `create index`
    // e o `comment on index` que o acompanha.
    for (const linha of sql
      .split("\n")
      .filter((l) => /^(create index|comment on index)/i.test(l))) {
      expect(baseline, `o baseline não tem: ${linha}`).toContain(linha);
    }
    expect(baseline).toMatch(/create index if not exists idx_crm_leads_org_pipeline_position_id/i);
  });
});
