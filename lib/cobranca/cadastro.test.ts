import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ligado: vi.fn(async () => true) }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: h.ligado }));

import { lerCadastroNaTela, planoInicialDoSeletor, planosNaMoedaDoLink, type PlanoDoCadastro } from "./cadastro";

const plan = (id: string): PlanoDoCadastro => ({ id, nome: id, preco_cents: 4990, moeda: "BRL", intervalo: "mes", trial_dias: 7 });

function database(p: { oferecidos: PlanoDoCadastro[]; padrao: string | null; erro?: boolean }) {
  return {
    from: () => {
      const q = {
        select: () => q,
        is: () => q,
        eq: () => q,
        order: async () => (p.erro ? { data: null, error: { code: "57014" } } : { data: p.oferecidos, error: null }),
        maybeSingle: async () => ({ data: p.padrao ? { id: p.padrao } : null, error: null }),
      };
      return q;
    },
  } as never;
}

beforeEach(() => h.ligado.mockResolvedValue(true));

describe("lerCadastroNaTela — when Google disappears", () => {
  it("⭐ Without any plan, default or offered, there is nothing to choose and Google remains; the company is exempt", async () => {
    expect(await lerCadastroNaTela(database({ oferecidos: [], padrao: null }))).toEqual({ oferecidos: [], padraoId: null, exigeEscolha: false });
  });

  it("⭐ With offered plans but no default, Google disappears and selection is required", async () => {
    expect((await lerCadastroNaTela(database({ oferecidos: [plan("a")], padrao: null }))).exigeEscolha).toBe(true);
  });

  it("⭐ With a default, Google remains and its company starts on the default", async () => {
    expect((await lerCadastroNaTela(database({ oferecidos: [plan("a")], padrao: "p" }))).exigeEscolha).toBe(false);
  });

  it("Disabled billing or failed reading neither hides nor requires anything; the action enforces rejection", async () => {
    expect((await lerCadastroNaTela(database({ oferecidos: [plan("a")], padrao: null, erro: true }))).exigeEscolha).toBe(false);
    h.ligado.mockResolvedValue(false);
    expect((await lerCadastroNaTela(database({ oferecidos: [plan("a")], padrao: null }))).exigeEscolha).toBe(false);
  });
});

describe("Initial selector plan", () => {
  it("The offered DEFAULT starts selected, not the cheapest plan", () => {
    expect(planoInicialDoSeletor([plan("barato"), plan("padrao")], "padrao")).toBe("padrao");
  });
  it("A missing or unavailable default selects the first offered plan", () => {
    expect(planoInicialDoSeletor([plan("barato"), plan("outro")], "negociado")).toBe("barato");
    expect(planoInicialDoSeletor([], null)).toBeUndefined();
  });
});

describe("planosNaMoedaDoLink — currency requested by the link (migration 9332)", () => {
  const brl = { ...plan("brl"), moeda: "BRL" };
  const usd = { ...plan("usd"), moeda: "USD" };
  const eur = { ...plan("eur"), moeda: "EUR" };
  const all = [brl, usd, eur];

  it("Without a request, returns the full list as before", () => {
    expect(planosNaMoedaDoLink(all, {})).toEqual(all);
  });
  it("?moeda= filters case-insensitively and trims spaces", () => {
    expect(planosNaMoedaDoLink(all, { moeda: " usd " })).toEqual([usd]);
  });
  it("?plano= uses the selected plan currency", () => {
    expect(planosNaMoedaDoLink(all, { plano: "eur" })).toEqual([eur]);
  });
  it("?moeda= overrides ?plano=; a currency without offered plans does not empty the list", () => {
    expect(planosNaMoedaDoLink(all, { moeda: "BRL", plano: "eur" })).toEqual([brl]);
    expect(planosNaMoedaDoLink(all, { moeda: "JPY" })).toEqual(all);
    expect(planosNaMoedaDoLink(all, { moeda: ["USD", "EUR"] })).toEqual([usd]);
  });
});
