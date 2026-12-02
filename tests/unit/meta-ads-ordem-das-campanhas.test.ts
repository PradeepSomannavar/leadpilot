import { afterEach, describe, expect, it, vi } from "vitest";

import {
  lerCampanhas,
  type CampanhaCrua,
  type LinhaDeInsightCrua,
} from "@/lib/plataformas-de-anuncio/meta/insights";
import {
  montarTabelaDeCampanhas,
  ORDEM_PADRAO,
  ordenarCampanhas,
} from "@/lib/plataformas-de-anuncio/meta/tabela-de-campanhas";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";


const CAMPAIGNS_IN_ORDER_OF_API: CampanhaCrua[] = [
  {
    id: "antiga",
    name: "Captação: janeiro",
    status: "PAUSED",
    effective_status: "PAUSED",
    created_time: "2024-01-09T11:00:00+0000",
    start_time: "2024-01-10T11:00:00+0000",
  },
  {
    id: "meio",
    name: "Cadastro: Agenda Cheia",
    status: "PAUSED",
    effective_status: "PAUSED",
    created_time: "2026-03-02T08:15:00+0000",
    start_time: "2026-03-03T08:15:00+0000",
  },
  {
    id: "nova",
    name: "Engajamento: Astra Mídia",
    status: "ACTIVE",
    effective_status: "ACTIVE",
    created_time: "2026-08-14T09:31:10+0000",
    start_time: "2026-08-15T09:31:10+0000",
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

function ids(rows: { campanhaId: string }[]): string[] {
  return rows.map((row) => row.campanhaId);
}


function row(adjustments: Partial<LinhaDeCampanha> = {}): LinhaDeCampanha {
  return {
    campanhaId: "x",
    nome: "x",
    status: "ACTIVE",
    veiculacao: "ACTIVE",
    objetivo: "OUTCOME_LEADS",
    criadaEm: "2026-01-01T00:00:00+0000",
    iniciadaEm: "2026-01-02T00:00:00+0000",
    resultado: { valor: null, custoPorResultado: null, indicador: null },
    gasto: null,
    impressoes: null,
    alcance: null,
    cpm: null,
    ctr: null,
    connectRate: null,
    frequencia: null,
    cpc: null,
    hookRate: null,
    thruPlays: null,
    ...adjustments,
  };
}

describe("Default order: from newest to oldest campaign", () => {
  it("reverses the platform order instead of replaying it", () => {
    const rows = montarTabelaDeCampanhas(CAMPAIGNS_IN_ORDER_OF_API, []);


    expect(ids(rows)).toEqual(["nova", "meio", "antiga"]);
  });

  it("is the order in which the table opens when no one has chosen anything", () => {
    expect(ORDEM_PADRAO).toBe("mais_recentes");

    const mounted = montarTabelaDeCampanhas(CAMPAIGNS_IN_ORDER_OF_API, []);
    expect(ids(ordenarCampanhas(mounted))).toEqual(ids(mounted));
  });

  it("breaks the tie by `start_time` when `created_time` is the same", () => {
    const sameDay: CampanhaCrua[] = [
      {
        id: "comecou-antes",
        name: "B",
        created_time: "2026-05-01T10:00:00+0000",
        start_time: "2026-05-20T10:00:00+0000",
      },
      {
        id: "comecou-depois",
        name: "A",
        created_time: "2026-05-01T10:00:00+0000",
        start_time: "2026-06-01T10:00:00+0000",
      },
    ];
    expect(ids(montarTabelaDeCampanhas(sameDay, []))).toEqual([
      "comecou-depois",
      "comecou-antes",
    ]);
  });

  it("campaign without `created_time` none goes to the END, never to the top", () => {
    const withoutData: LinhaDeInsightCrua = {
      campaign_id: "orfa",
      campaign_name: "Campanha apagada",
      spend: "50.00",
    };
    const rows = montarTabelaDeCampanhas(CAMPAIGNS_IN_ORDER_OF_API, [withoutData]);
    expect(ids(rows)).toEqual(["nova", "meio", "antiga", "orfa"]);
  });

  it("without `created_time`, still orders by `start_time` when it came", () => {
    const withoutCreation: CampanhaCrua[] = [
      { id: "antiga", name: "A", start_time: "2025-01-05T10:00:00+0000" },
      { id: "nova", name: "B", start_time: "2026-07-05T10:00:00+0000" },
    ];
    expect(ids(montarTabelaDeCampanhas(withoutCreation, []))).toEqual(["nova", "antiga"]);
  });

  it("no date on anyone, preserves the order in which the lines were assembled", () => {


    const withoutDates = CAMPAIGNS_IN_ORDER_OF_API.map((c) => ({
      ...c,
      created_time: undefined,
      start_time: undefined,
    }));
    expect(ids(montarTabelaDeCampanhas(withoutDates, []))).toEqual(["antiga", "meio", "nova"]);
  });

  it("does not change the received array", () => {
    const original = montarTabelaDeCampanhas(CAMPAIGNS_IN_ORDER_OF_API, []);
    const copy = ids(original);
    ordenarCampanhas(original, "mais_antigas");
    expect(ids(original)).toEqual(copy);
  });
});

describe("the other orders that the screen offers", () => {
  const mounted = (): LinhaDeCampanha[] => montarTabelaDeCampanhas(CAMPAIGNS_IN_ORDER_OF_API, []);

  it("`mais_antigas` inverts without throwing lines without dates to the top", () => {
    const withOrphan = ordenarCampanhas([
      ...mounted(),
      row({ campanhaId: "orfa", criadaEm: null, iniciadaEm: null }),
    ]);
    expect(ids(ordenarCampanhas(withOrphan, "mais_antigas"))).toEqual([
      "antiga",
      "meio",
      "nova",
      "orfa",
    ]);
  });

  it("`status` puts who is delivering first, and within the group the most recent", () => {
    const rows = [
      row({ campanhaId: "pausada-nova", veiculacao: "PAUSED", criadaEm: "2026-08-01T00:00:00+0000" }),
      row({ campanhaId: "ativa-velha", veiculacao: "ACTIVE", criadaEm: "2024-01-01T00:00:00+0000" }),


      row({
        campanhaId: "campanha-pausada",
        status: "ACTIVE",
        veiculacao: "CAMPAIGN_PAUSED",
        criadaEm: "2026-07-01T00:00:00+0000",
      }),
      row({ campanhaId: "sem-cadastro", status: null, veiculacao: null, criadaEm: null, iniciadaEm: null }),
      row({ campanhaId: "ativa-nova", veiculacao: "ACTIVE", criadaEm: "2026-08-20T00:00:00+0000" }),
    ];
    expect(ids(ordenarCampanhas(rows, "status"))).toEqual([
      "ativa-nova",
      "ativa-velha",
      "pausada-nova",
      "campanha-pausada",
      "sem-cadastro",
    ]);
  });

  it("unknown order falls into default instead of returning the incoming order", () => {


    const criterionInvalido = "gasto" as unknown as "mais_recentes";
    expect(ids(ordenarCampanhas(mounted(), criterionInvalido))).toEqual(["nova", "meio", "antiga"]);
  });
});

describe("the date comes from the campaign request", () => {
  it("asks for `created_time` and `start_time` in the SAME campaign reading", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        urls.push(String(url));
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "1",
                name: "Engajamento: Astra Mídia",
                status: "ACTIVE",
                effective_status: "ACTIVE",
                created_time: "2026-08-14T09:31:10+0000",
                start_time: "2026-08-15T09:31:10+0000",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const reading = await lerCampanhas("token-de-teste", "act_1");

    const order = urls[0] ?? "";
    expect(order).toContain("created_time");
    expect(order).toContain("start_time");

    expect(urls).toHaveLength(1);

    if (!reading.ok) throw new Error(`leitura falhou: ${reading.detalhe}`);
    const [campaign] = reading.dados;
    if (!campaign) throw new Error("esperava uma campanha");
    expect(campaign.created_time).toBe("2026-08-14T09:31:10+0000");


    const [rowMounted] = montarTabelaDeCampanhas(reading.dados, []);
    expect(rowMounted?.criadaEm).toBe("2026-08-14T09:31:10+0000");
    expect(rowMounted?.iniciadaEm).toBe("2026-08-15T09:31:10+0000");
  });
});
