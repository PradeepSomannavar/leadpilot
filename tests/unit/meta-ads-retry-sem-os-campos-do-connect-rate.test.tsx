import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TabelaDeCampanhas } from "@/app/app/ads/meta/_components/TabelaDeCampanhas";
import { logger } from "@/lib/logger";
import {
  AVISO_DO_CONNECT_RATE_AUSENTE,
  lerInsights,
} from "@/lib/plataformas-de-anuncio/meta/insights";
import { montarTabelaDeCampanhas } from "@/lib/plataformas-de-anuncio/meta/tabela-de-campanhas";
import type { CampanhaCrua } from "@/lib/plataformas-de-anuncio/meta/insights";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});


function answerOfFieldInvalido(): Response {
  return new Response(
    JSON.stringify({
      error: { message: "Invalid parameter", type: "OAuthException", code: 100, error_subcode: 33 },
    }),
    { status: 400, headers: { "content-type": "application/json" } },
  );
}


function answerWithoutConnectRate(): Response {
  return new Response(
    JSON.stringify({
      data: [
        {
          campaign_id: "120254402954150350",
          campaign_name: "Cadastro: Agenda Cheia",
          spend: "364.63",
          impressions: "21281",
          reach: "13894",
          cpm: "17.13",
          ctr: "2.02",
          frequency: "1.53",
          cpc: "0.85",
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}


function answerWithConnectRate(): Response {
  return new Response(
    JSON.stringify({
      data: [
        {
          campaign_id: "120254402954150350",
          campaign_name: "Cadastro: Agenda Cheia",
          spend: "364.63",
          impressions: "21281",
          reach: "13894",
          cpm: "17.13",
          ctr: "2.02",
          frequency: "1.53",
          cpc: "0.85",
          inline_link_clicks: "250",
          actions: [{ action_type: "landing_page_view", value: "120" }],
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function answerOfTokenInvalido(): Response {
  return new Response(
    JSON.stringify({ error: { message: "Invalid OAuth access token", code: 190 } }),
    { status: 400, headers: { "content-type": "application/json" } },
  );
}


function double(responses: Response[]): string[] {
  const urls: string[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      urls.push(String(url));
      const answer = responses[Math.min(i, responses.length - 1)];
      i += 1;
      if (!answer) throw new Error("o dublê ficou sem resposta");
      return answer;
    }),
  );
  return urls;
}

function fieldsOf(url: string): string[] {
  return (new URL(url).searchParams.get("fields") ?? "").split(",");
}

const CAMPAIGN: CampanhaCrua = {
  id: "120254402954150350",
  name: "Cadastro: Agenda Cheia",
  status: "ACTIVE",
  effective_status: "ACTIVE",
  objective: "OUTCOME_LEADS",
};

const PERIOD = ["2026-09-01", "2026-09-30"] as const;

describe("invalid field when reading insights: repetition without the two new names", () => {
  it("repeats without `actions`/`inline_link_clicks` and the screen loads with “—” in the column", async () => {
    const urls = double([answerOfFieldInvalido(), answerWithoutConnectRate()]);
    const log = vi.spyOn(logger, "warn").mockImplementation(() => {});

    const reading = await lerInsights("token-de-teste", "act_1", ...PERIOD);

    if (!reading.ok) throw new Error(`esperava leitura verde, veio ${reading.falha}`);

    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("repetindo sem os campos do Connect rate"),
      expect.objectContaining({ contexto: "insights", detalhe: "Invalid parameter" }),
    );



    expect(reading.aviso).toBe(AVISO_DO_CONNECT_RATE_AUSENTE);


    expect(urls).toHaveLength(2);
    expect(fieldsOf(urls[0]!)).toEqual(expect.arrayContaining(["actions", "inline_link_clicks"]));
    expect(fieldsOf(urls[1]!)).not.toContain("actions");
    expect(fieldsOf(urls[1]!)).not.toContain("inline_link_clicks");

    expect(fieldsOf(urls[1]!)).toEqual(
      expect.arrayContaining([
        "campaign_id",
        "campaign_name",
        "spend",
        "impressions",
        "reach",
        "cpm",
        "ctr",
        "frequency",
        "cpc",
        "results",
        "cost_per_result",
        "video_play_actions",
        "video_thruplay_watched_actions",
      ]),
    );


    const rows = montarTabelaDeCampanhas([CAMPAIGN], reading.dados);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.connectRate).toBeNull();
    expect(rows[0]?.ctr).toBe(2.02);
    expect(rows[0]?.gasto).toBe(364.63);

    render(
      <TabelaDeCampanhas
        linhas={rows}
        moeda="BRL"
        avisos={[AVISO_DO_CONNECT_RATE_AUSENTE]}
      />,
    );
    const body = screen.getAllByRole("row")[1];
    if (!body) throw new Error("esperava a linha da campanha");
    const celulas = within(body).getAllByRole("cell");

    expect(celulas).toHaveLength(16);
    expect(celulas[11]?.textContent).toBe("—");
    expect(within(body).queryByText("0,00%")).toBeNull();


    expect(celulas[11]?.firstElementChild?.getAttribute("title")).toBe(
      AVISO_DO_CONNECT_RATE_AUSENTE,
    );
  });

  it("the good path continues with ONE call, and it takes both names", async () => {
    const urls = double([
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ]);

    const reading = await lerInsights("token-de-teste", "act_1", ...PERIOD);

    expect(reading.ok).toBe(true);
    expect(urls).toHaveLength(1);
    expect(fieldsOf(urls[0]!)).toEqual(expect.arrayContaining(["actions", "inline_link_clicks"]));
  });

  it("non-field refusal — token — does not waste a second call", async () => {
    const urls = double([answerOfTokenInvalido()]);

    const reading = await lerInsights("token-de-teste", "act_1", ...PERIOD);

    if (reading.ok) throw new Error("esperava a falha de token");
    expect(reading.falha).toBe("token_invalido");
    expect(urls).toHaveLength(1);
  });

  it("if repetition is also refused, failure rises — repetition does not invent success", async () => {
    const urls = double([answerOfFieldInvalido(), answerOfFieldInvalido()]);

    const reading = await lerInsights("token-de-teste", "act_1", ...PERIOD);

    if (reading.ok) throw new Error("esperava a falha de campo inválido");
    expect(reading.falha).toBe("campo_invalido");
    expect(urls).toHaveLength(2);
  });

  it("on the good path there is no reservation, and the cell with a number does not get a title", async () => {
    const urls = double([answerWithConnectRate()]);

    const reading = await lerInsights("token-de-teste", "act_1", ...PERIOD);

    if (!reading.ok) throw new Error(`esperava leitura verde, veio ${reading.falha}`);
    expect(urls).toHaveLength(1);

    expect(reading.aviso).toBeUndefined();

    const rows = montarTabelaDeCampanhas([CAMPAIGN], reading.dados);

    expect(rows[0]?.connectRate).toBe(48);

    render(<TabelaDeCampanhas linhas={rows} moeda="BRL" />);
    const body = screen.getAllByRole("row")[1];
    if (!body) throw new Error("esperava a linha da campanha");
    const celulas = within(body).getAllByRole("cell");

    expect(celulas[11]?.textContent).toBe("48,00%");


    expect(celulas[11]?.querySelector("[title]")).toBeNull();
  });
});
