import { describe, expect, it } from "vitest";

import type { CampanhaCrua, LinhaDeInsightCrua } from "@/lib/plataformas-de-anuncio/meta/insights";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";
import {
  calcularConnectRate,
  calcularHookRate,
  custoPorResultado,
  montarTabelaDeCampanhas,
  numeroOuNulo,
  rotuloDoIndicador,
  somaDeAcoes,
  valorDaAcao,
  valorIndicado,
} from "@/lib/plataformas-de-anuncio/meta/tabela-de-campanhas";

// ─── Fixtures collected from the live API ──────────────────────────────────


const REGISTRATION_CALENDAR_FULL: LinhaDeInsightCrua = {
  campaign_id: "120254402954150350",
  campaign_name: "Cadastro: Agenda Cheia",
  spend: "364.63",
  impressions: "21281",
  reach: "13894",
  cpm: "17.134063",
  ctr: "2.020582",
  frequency: "1.531668",
  cpc: "0.847977",
  results: [
    {
      indicator: "actions:offsite_conversion.fb_pixel_lead",
      values: [{ value: "13" }],
    },
  ],
  cost_per_result: [
    {
      indicator: "actions:offsite_conversion.fb_pixel_lead",
      values: [{ value: "28.04846154" }],
    },
  ],
  video_play_actions: [{ action_type: "video_view", value: "415" }],
  video_thruplay_watched_actions: [{ action_type: "video_view", value: "7" }],
};

const WITHOUT_PLACEMENT: LinhaDeInsightCrua = {
  campaign_id: "120251391310830350",
  campaign_name: "Engajamento: Astra Mídia",
  spend: "0",
  impressions: "0",
  reach: "0",
  frequency: "0",
  results: [{ indicator: "actions:onsite_conversion.messaging_conversation_started_7d" }],
  cost_per_result: [{ indicator: "actions:onsite_conversion.messaging_conversation_started_7d" }],
};


const WITHOUT_RESULTS: LinhaDeInsightCrua = {
  campaign_id: "120253957246210350",
  campaign_name: "Formulário: Astra Mídia (Engenheiros)",
  spend: "0",
  impressions: "0",
  reach: "0",
  frequency: "0",
};

const CAMPAIGNS: CampanhaCrua[] = [
  {
    id: "120254899459370350",
    name: "Engajamento: Astra Mídia",
    status: "ACTIVE",
    effective_status: "ACTIVE",
    objective: "OUTCOME_ENGAGEMENT",
  },
  {
    id: "120251391310830350",
    name: "Engajamento: Astra Mídia",
    status: "PAUSED",
    effective_status: "PAUSED",
    objective: "OUTCOME_ENGAGEMENT",
  },
  {
    id: "120254402954150350",
    name: "Cadastro: Agenda Cheia",
    status: "PAUSED",
    effective_status: "PAUSED",
    objective: "OUTCOME_LEADS",
  },
  {
    id: "120253957246210350",
    name: "Formulário: Astra Mídia (Engenheiros)",
    status: "PAUSED",
    effective_status: "PAUSED",
    objective: "OUTCOME_LEADS",
  },
];

function first(rows: LinhaDeCampanha[]): LinhaDeCampanha {
  const [row] = rows;
  if (!row) throw new Error("esperava ao menos uma linha na tabela");
  return row;
}



describe("absence does not become zero", () => {
  it("distinguishes missing metric from metric that came to zero", () => {

    expect(numeroOuNulo("0")).toBe(0);


    expect(numeroOuNulo(undefined)).toBeNull();
    expect(numeroOuNulo(null)).toBeNull();
    expect(numeroOuNulo("")).toBeNull();
    expect(numeroOuNulo("abc")).toBeNull();
  });

  it("campaign without placement does not create CPM, CTR or CPC", () => {
    const row = first(montarTabelaDeCampanhas(CAMPAIGNS, [WITHOUT_PLACEMENT]));
    expect(row.cpm).toBeNull();
    expect(row.ctr).toBeNull();
    expect(row.cpc).toBeNull();

    expect(row.gasto).toBe(0);
    expect(row.impressoes).toBe(0);
  });
});

describe("results without values — the format that breaks naive access", () => {
  it("extracts indicator even when `values` did not come", () => {
    const extracted = valorIndicado(WITHOUT_PLACEMENT.results);
    expect(extracted.valor).toBeNull();
    expect(extracted.indicador).toBe("actions:onsite_conversion.messaging_conversation_started_7d");
  });

  it("does not burst into campaign without any `results`", () => {
    expect(() => montarTabelaDeCampanhas(CAMPAIGNS, [WITHOUT_RESULTS])).not.toThrow();
    const row = first(montarTabelaDeCampanhas(CAMPAIGNS, [WITHOUT_RESULTS]));
    expect(row.resultado).toEqual({ valor: null, custoPorResultado: null, indicador: null });
  });

  it("assembles the entire table from the 3 real lines without casting", () => {
    const rows = montarTabelaDeCampanhas(CAMPAIGNS, [
      REGISTRATION_CALENDAR_FULL,
      WITHOUT_PLACEMENT,
      WITHOUT_RESULTS,
    ]);

    expect(rows).toHaveLength(4);
  });
});

describe("crossing by id, never by name", () => {
  it("keeps the two homonymous campaigns separate, with distinct statuses", () => {
    const rows = montarTabelaDeCampanhas(CAMPAIGNS, [WITHOUT_PLACEMENT]);
    const homonimas = rows.filter((l) => l.nome === "Engajamento: Astra Mídia");

    expect(homonimas).toHaveLength(2);

    const paused = homonimas.find((l) => l.campanhaId === "120251391310830350");
    const active = homonimas.find((l) => l.campanhaId === "120254899459370350");
    expect(paused?.veiculacao).toBe("PAUSED");
    expect(active?.veiculacao).toBe("ACTIVE");

    expect(paused?.impressoes).toBe(0);
    expect(active?.impressoes).toBeNull();
  });

  it("orphaned insight (campaign deleted between the two calls) preserves the numbers", () => {
    const orphan: LinhaDeInsightCrua = {
      campaign_id: "999999999999",
      campaign_name: "Campanha apagada",
      spend: "50.00",
      impressions: "1000",
    };
    const row = first(montarTabelaDeCampanhas([], [orphan]));
    expect(row.gasto).toBe(50);
    expect(row.impressoes).toBe(1000);

    expect(row.status).toBeNull();
    expect(row.veiculacao).toBeNull();
  });

  it("campaign without insight appears with zero metrics, does not disappear from the table", () => {
    const rows = montarTabelaDeCampanhas(CAMPAIGNS, []);
    expect(rows).toHaveLength(4);
    expect(rows.every((l) => l.gasto === null)).toBe(true);

    expect(rows.every((l) => l.veiculacao !== null)).toBe(true);
  });

  it("prefers the registration name to the insight name (recent rename)", () => {
    const renomeada: LinhaDeInsightCrua = {
      campaign_id: "120254402954150350",
      campaign_name: "Nome antigo do período",
      spend: "10",
    };
    const row = first(montarTabelaDeCampanhas(CAMPAIGNS, [renomeada]));
    expect(row.nome).toBe("Cadastro: Agenda Cheia");
  });
});

describe("video metrics", () => {
  it("image-only campaign has empty Hook Rate and ThruPlays", () => {
    const row = first(montarTabelaDeCampanhas(CAMPAIGNS, [WITHOUT_PLACEMENT]));
    expect(row.hookRate).toBeNull();
    expect(row.thruPlays).toBeNull();
  });

  it("calculates the Hook Rate with the real numbers of the surveyed account", () => {
    const row = first(montarTabelaDeCampanhas(CAMPAIGNS, [REGISTRATION_CALENDAR_FULL]));

    expect(row.hookRate).toBeCloseTo(1.9501, 3);
    expect(row.thruPlays).toBe(7);
  });

  it("adds multiple action_types instead of just taking the first one", () => {
    expect(
      somaDeAcoes([
        { action_type: "video_view", value: "100" },
        { action_type: "outro", value: "50" },
      ]),
    ).toBe(150);
  });

  it("empty list is absence, not zero", () => {
    expect(somaDeAcoes([])).toBeNull();
    expect(somaDeAcoes(undefined)).toBeNull();
  });

  it("does not divide by zero when there was no printing", () => {
    expect(calcularHookRate(415, 0)).toBeNull();
    expect(calcularHookRate(null, 1000)).toBeNull();
  });
});

describe("cost per result", () => {
  it("prefers the platform number over its own calculation", () => {
    const row = first(montarTabelaDeCampanhas(CAMPAIGNS, [REGISTRATION_CALENDAR_FULL]));


    expect(row.resultado.custoPorResultado).toBeCloseTo(28.04846154, 6);
  });

  it("drops to expense ÷ result when the platform does not send the cost", () => {
    expect(custoPorResultado(null, 100, 4)).toBe(25);
  });

  it("does not return Infinity when the result is zero", () => {
    expect(custoPorResultado(null, 100, 0)).toBeNull();
    expect(custoPorResultado(null, null, 4)).toBeNull();
  });
});

describe("indicator label", () => {
  it("translates the indicators seen on the real account", () => {
    expect(rotuloDoIndicador("actions:offsite_conversion.fb_pixel_lead")).toBe("Registrations");
    expect(rotuloDoIndicador("actions:onsite_conversion.messaging_conversation_started_7d")).toBe(
      "Conversations started",
    );
  });

  it("makes the unknown legible instead of hiding the column", () => {
    expect(rotuloDoIndicador("actions:offsite_conversion.fb_pixel_custom")).toBe(
      "offsite conversion fb pixel custom",
    );
  });

  it("missing indicator is null, not empty string", () => {
    expect(rotuloDoIndicador(null)).toBeNull();
  });
});


const WITH_CONNECT_RATE: LinhaDeInsightCrua = {
  ...REGISTRATION_CALENDAR_FULL,
  actions: [
    { action_type: "link_click", value: "430" },
    { action_type: "landing_page_view", value: "301" },
    { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "13" },
  ],
  inline_link_clicks: "430",
};


function rowInsight(insight: LinhaDeInsightCrua): LinhaDeCampanha {
  return first(montarTabelaDeCampanhas(CAMPAIGNS, [insight]));
}

describe("Connect rate — page views ÷ link clicks", () => {
  it("calculates the percentage like Ads Manager", () => {
    expect(calcularConnectRate(301, 430)).toBeCloseTo(70, 5);
  });

  it("take the numerator from `actions` and the denominator from `inline_link_clicks`", () => {
    expect(rowInsight(WITH_CONNECT_RATE).connectRate).toBeCloseTo(70, 5);
  });

  it("takes ONE action by type, instead of summing the entire list", () => {


    expect(valorDaAcao(WITH_CONNECT_RATE.actions)).toBe(301);
    expect(somaDeAcoes(WITH_CONNECT_RATE.actions)).toBe(744);
  });

  it("`actions` without `landing_page_view` is null, not zero", () => {
    const withoutVisualization: LinhaDeInsightCrua = {
      ...WITH_CONNECT_RATE,
      actions: [{ action_type: "link_click", value: "430" }],
    };
    expect(rowInsight(withoutVisualization).connectRate).toBeNull();
  });

  it("without `inline_link_clicks` it is null — campaign without click has no fee", () => {
    const withoutClicks: LinhaDeInsightCrua = {
      ...WITH_CONNECT_RATE,
      inline_link_clicks: undefined,
    };
    expect(rowInsight(withoutClicks).connectRate).toBeNull();
  });

  it("neither `actions` nor clicks on a campaign that did not run", () => {

    expect(rowInsight(WITHOUT_PLACEMENT).connectRate).toBeNull();
  });

  it("zero clicks return null, never Infinity", () => {
    expect(calcularConnectRate(301, 0)).toBeNull();
    expect(calcularConnectRate(0, 0)).toBeNull();
    const zerado: LinhaDeInsightCrua = { ...WITH_CONNECT_RATE, inline_link_clicks: "0" };
    expect(rowInsight(zerado).connectRate).toBeNull();
  });

  it("visualization reset with measured clicks gives 0, not null", () => {


    expect(calcularConnectRate(0, 430)).toBe(0);
  });

  it("accepts the omnichannel variant `omni_landing_page_view`", () => {
    expect(valorDaAcao([{ action_type: "omni_landing_page_view", value: "301" }])).toBe(301);
  });

  it("prefer `landing_page_view` when both variants come", () => {
    expect(
      valorDaAcao([
        { action_type: "omni_landing_page_view", value: "300" },
        { action_type: "landing_page_view", value: "301" },
      ]),
    ).toBe(301);
  });

  it("campaign that only exists in registration (without insights) is null", () => {

    const rows = montarTabelaDeCampanhas(CAMPAIGNS, [WITH_CONNECT_RATE]);
    const withoutInsight = rows.find((row) => row.campanhaId === "120254899459370350");
    if (!withoutInsight) throw new Error("esperava a campanha que só existe no cadastro");
    expect(withoutInsight.connectRate).toBeNull();
  });
});
