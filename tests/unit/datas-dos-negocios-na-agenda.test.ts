// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  diaDoCampo,
  funisComCamposDeData,
  itensDaCamada,
  ROTULO_DO_MEIO,
  TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO,
  type NegocioComDatas,
} from "@/lib/agenda/datas-dos-negocios";

const PIPELINE = "funil-viagens";
const STAGE = "Embarque confirmado";


function deal(overwrites: Partial<NegocioComDatas> = {}): NegocioComDatas {
  return {
    id: "lead-1",
    titulo: "Família Prado — Gramado",
    funilId: PIPELINE,
    funilNome: "Viagens",
    etapaNome: STAGE,
    campos: { data_inicio: "2026-03-10", data_fim: "2026-03-15" },
    ...overwrites,
  };
}

const CHOICE = { campo: "data_inicio", rotulo: "Embarque" };
const WINDOW = { de: "2026-03-01", ate: "2026-03-31" };

describe("diaDoCampo — the date ruler that the Agenda inherits from the Funnel Calendar", () => {
  it("reads YYYY-MM-DD in chunks and returns the SAME day", () => {
    expect(diaDoCampo("2026-03-10")).toBe("2026-03-10");


    expect(diaDoCampo("2026-01-01")).toBe("2026-01-01");
  });

  it("refuses what is not a date — business without a date has no day", () => {
    expect(diaDoCampo("")).toBeNull();
    expect(diaDoCampo(null)).toBeNull();
    expect(diaDoCampo(undefined)).toBeNull();
    expect(diaDoCampo(42)).toBeNull();
    expect(diaDoCampo("2026-02-30")).toBeNull();
    expect(diaDoCampo("2026-13-01")).toBeNull();
    expect(diaDoCampo("sem data")).toBeNull();
  });

  it("full date (with time) is valid for the day LOCATION of the stamp", () => {
    const day = diaDoCampo("2026-03-10T14:30:00-03:00");
    expect(day).toBe("2026-03-10");
  });

  it("does not slide back a day in America/Sao_Paulo", async () => {
    const previous = process.env.TZ;
    process.env.TZ = "America/Sao_Paulo";
    try {
      expect(new Date(2026, 2, 10).getTimezoneOffset()).toBe(180);

      expect(diaDoCampo("2026-03-10")).toBe("2026-03-10");
      expect(new Date("2026-03-10").getDate()).toBe(9);

      const items = itensDaCamada([deal()], CHOICE, WINDOW);
      expect(items.map((i) => i.dia)).toEqual(["2026-03-10"]);
    } finally {
      process.env.TZ = previous;
    }
  });
});

describe("funisComCamposDeData — where the offered fields come from", () => {
  it("only BUSINESS date fields are included in the choice", () => {
    const pipelines = funisComCamposDeData([
      {
        id: PIPELINE,
        nome: "Viagens",
        settings: {
          fields: [
            { key: "data_inicio", label: "Embarque", type: "date" },
            { key: "data_fim", label: "Follow-up", type: "date" },
            { key: "observacoes", label: "Notes", type: "textarea" },


            { key: "aniversario", label: "Aniversário", type: "date", escopo: "contato" },
          ],
        },
      },
    ]);

    expect(pipelines).toHaveLength(1);
    expect(pipelines[0]!.campos).toEqual([
      { key: "data_inicio", label: "Embarque" },
      { key: "data_fim", label: "Follow-up" },
    ]);
  });

  it("funnel without date field is not offered — choosing it would give empty grid for no reason", () => {
    const pipelines = funisComCamposDeData([
      { id: "a", nome: "Sem datas", settings: { fields: [{ key: "obs", label: "Obs", type: "text" }] } },
      { id: "b", nome: "Sem settings", settings: null },
      { id: "c", nome: "Com data", settings: { fields: [{ key: "d", label: "Embarque", type: "date" }] } },
    ]);
    expect(pipelines.map((f) => f.id)).toEqual(["c"]);
  });
});

describe("Layeritems — who enters on what day", () => {
  it("business with date appears on the right day, with the field label", () => {
    const items = itensDaCamada([deal()], CHOICE, WINDOW);

    expect(items).toHaveLength(1);
    expect(items[0]!.dia).toBe("2026-03-10");
    expect(items[0]!.rotulos).toEqual(["Embarque"]);
    expect(items[0]!.negocio.titulo).toBe("Família Prado — Gramado");

    expect(items[0]!.negocio.funilNome).toBe("Viagens");
    expect(items[0]!.negocio.etapaNome).toBe(STAGE);


    expect(items[0]!.negocio).not.toHaveProperty("campos");
  });

  it("business WITHOUT a date does not appear on any day", () => {
    const withoutData = deal({ id: "lead-sem-data", campos: {} });
    const empty = deal({ id: "lead-vazio", campos: { data_inicio: "" } });
    const lixo = deal({ id: "lead-lixo", campos: { data_inicio: "sem data" } });

    expect(itensDaCamada([withoutData, empty, lixo], CHOICE, WINDOW)).toEqual([]);
  });

  it("outside the window does not appear — and the window is inclusive at both ends", () => {
    const before = deal({ id: "antes", campos: { data_inicio: "2026-02-28" } });
    const firstDay = deal({ id: "primeiro", campos: { data_inicio: "2026-03-01" } });
    const lastDay = deal({ id: "ultimo", campos: { data_inicio: "2026-03-31" } });
    const after = deal({ id: "depois", campos: { data_inicio: "2026-04-01" } });

    const days = itensDaCamada([before, firstDay, lastDay, after], CHOICE, WINDOW).map(
      (i) => i.negocio.id,
    );
    expect(days).toEqual(["primeiro", "ultimo"]);
  });

  it("with a second field, the day of departure, the middle days and the day of return appear, each with its own label", () => {
    const items = itensDaCamada([deal()], { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" }, WINDOW);

    expect(items.map((i) => [i.dia, i.rotulos.join("+")])).toEqual([
      ["2026-03-10", "Embarque"],

      ["2026-03-11", ROTULO_DO_MEIO],
      ["2026-03-12", ROTULO_DO_MEIO],
      ["2026-03-13", ROTULO_DO_MEIO],
      ["2026-03-14", ROTULO_DO_MEIO],
      ["2026-03-15", "Follow-up"],
    ]);
  });

  it("10 to 14, window 01 to 31: the entire range goes in, and 11 to 13 takes the middle label", () => {
    const trip = deal({
      id: "viagem",
      campos: { data_inicio: "2026-03-10", data_fim: "2026-03-14" },
    });

    const items = itensDaCamada(
      [trip],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      WINDOW,
    );

    expect(items.map((i) => i.dia)).toEqual([
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
    ]);
    expect(items.map((i) => i.rotulos)).toEqual([
      ["Embarque"],
      [ROTULO_DO_MEIO],
      [ROTULO_DO_MEIO],
      [ROTULO_DO_MEIO],
      ["Follow-up"],
    ]);
  });

  it("the window cuts out the middle: 11 to 13 shows 11, 12 and 13, without the outside ends", () => {
    const trip = deal({
      id: "viagem",
      campos: { data_inicio: "2026-03-10", data_fim: "2026-03-14" },
    });

    const items = itensDaCamada(
      [trip],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      { de: "2026-03-11", ate: "2026-03-13" },
    );

    expect(items.map((i) => [i.dia, i.rotulos[0]])).toEqual([
      ["2026-03-11", ROTULO_DO_MEIO],
      ["2026-03-12", ROTULO_DO_MEIO],
      ["2026-03-13", ROTULO_DO_MEIO],
    ]);
  });

  it("entire range outside the window does not generate middle item", () => {
    const trip = deal({
      id: "viagem",
      campos: { data_inicio: "2026-03-10", data_fim: "2026-03-14" },
    });

    const items = itensDaCamada(
      [trip],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      { de: "2026-04-01", ate: "2026-04-30" },
    );

    expect(items).toEqual([]);
  });

  it("order on the SAME day remains ONE item with both labels — and no day in between", () => {
    const idaEvolta = deal({
      id: "bate-volta",
      campos: { data_inicio: "2026-03-10", data_fim: "2026-03-10" },
    });

    const items = itensDaCamada(
      [idaEvolta],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      WINDOW,
    );

    expect(items).toHaveLength(1);
    expect(items[0]!.rotulos).toEqual(["Embarque", "Follow-up"]);
    expect(items.some((i) => i.rotulos.includes(ROTULO_DO_MEIO))).toBe(false);
  });

  it("end BEFORE the beginning continues without end and without middle: just the day of boarding", () => {
    const invertido = deal({
      id: "invertido",
      campos: { data_inicio: "2026-03-20", data_fim: "2026-03-02" },
    });

    const items = itensDaCamada(
      [invertido],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      WINDOW,
    );

    expect(items.map((i) => [i.dia, i.rotulos])).toEqual([["2026-03-20", ["Embarque"]]]);
  });

  it("the limit of days per business is explicit: absurd interval stops issuing, does not explode", () => {
    expect(TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO).toBe(366);

    const nonsense = deal({
      id: "absurdo",
      campos: { data_inicio: "1990-01-01", data_fim: "2030-12-31" },
    });

    const start = performance.now();
    const items = itensDaCamada(
      [nonsense],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      { de: "1990-01-01", ate: "2030-12-31" },
    );
    const decorrido = performance.now() - start;

    const medium = items.filter((i) => i.rotulos.includes(ROTULO_DO_MEIO));
    expect(medium).toHaveLength(TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO);

    expect(items.filter((i) => i.dia === "1990-01-01")).toHaveLength(1);
    expect(items.filter((i) => i.dia === "2030-12-31")).toHaveLength(1);

    expect(decorrido).toBeLessThan(1000);
  });

  it("no business appears twice in the same day with the same label", () => {
    const items = itensDaCamada(
      [
        deal({ id: "viagem", campos: { data_inicio: "2026-03-10", data_fim: "2026-03-14" } }),
        deal({ id: "ponto", campos: { data_inicio: "2026-03-12" } }),
        deal({ id: "invertido", campos: { data_inicio: "2026-03-20", data_fim: "2026-03-02" } }),
        deal({ id: "bate-volta", campos: { data_inicio: "2026-03-10", data_fim: "2026-03-10" } }),
      ],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      WINDOW,
    );

    const keys = items.map((i) => `${i.negocio.id}|${i.dia}`);
    expect(new Set(keys).size).toBe(keys.length);

    const labelsByDealAndDay = items.map(
      (i) => `${i.negocio.id}|${i.dia}|${i.rotulos.join("+")}`,
    );
    expect(new Set(labelsByDealAndDay).size).toBe(labelsByDealAndDay.length);
  });

  it("the same field in both selectors does not duplicate the item", () => {
    const items = itensDaCamada(
      [deal()],
      { ...CHOICE, campoFim: "data_inicio", rotuloFim: "Embarque" },
      WINDOW,
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.rotulos).toEqual(["Embarque"]);
  });

  it("business without the SECOND field appears only on the day of the first", () => {
    const withoutReturns = deal({ id: "sem-volta", campos: { data_inicio: "2026-03-10" } });
    const items = itensDaCamada(
      [withoutReturns],
      { ...CHOICE, campoFim: "data_fim", rotuloFim: "Follow-up" },
      WINDOW,
    );
    expect(items.map((i) => i.dia)).toEqual(["2026-03-10"]);
  });

  it("stable order: day, then title, then id", () => {
    const items = itensDaCamada(
      [
        deal({ id: "b", titulo: "Beta", campos: { data_inicio: "2026-03-11" } }),
        deal({ id: "z", titulo: "Alfa", campos: { data_inicio: "2026-03-11" } }),
        deal({ id: "a", titulo: "Alfa", campos: { data_inicio: "2026-03-11" } }),
        deal({ id: "c", titulo: "Gama", campos: { data_inicio: "2026-03-10" } }),
      ],
      CHOICE,
      WINDOW,
    );
    expect(items.map((i) => i.negocio.id)).toEqual(["c", "a", "z", "b"]);
  });
});
