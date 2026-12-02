import { describe, expect, it } from "vitest";

import {
  duplicarPasso,
  encontrarPasso,
  haEmailAntes,
  inserirPasso,
  numerarPassos,
  passoVazio,
  removerPasso,
  validarPassos,
} from "./arvore";
import { cadenciaDeExemplo } from "./exemplos";
import type { Passo } from "./tipos";

const email = (id: string): Passo => ({ id, tipo: "email", assunto: "a", corpo: "b", mesmaConversa: false });
const wait = (id: string): Passo => ({ id, tipo: "espera", diasUteis: 2 });

describe("cadence tree", () => {
  it("inserts at the requested position in the main list", () => {
    const out = inserirPasso([email("1"), email("3")], { lista: "raiz", indice: 1 }, wait("2"));
    expect(out.map((p) => p.id)).toEqual(["1", "2", "3"]);
  });

  it("a branch inserted mid-sequence moves following steps to its 'no' side", () => {
    const branch = { ...passoVazio("ramo"), id: "r" };
    const out = inserirPasso([email("1"), wait("2"), email("3")], { lista: "raiz", indice: 1 }, branch);
    expect(out.map((p) => p.id)).toEqual(["1", "r"]);
    const r = out[1];
    expect(r?.tipo === "ramo" && r.nao.map((p) => p.id)).toEqual(["2", "3"]);
    expect(r?.tipo === "ramo" && r.sim).toEqual([]);
  });

  it("inserts, removes and duplicates within branches without changing the rest", () => {
    const base = cadenciaDeExemplo().passos;
    const withNew = inserirPasso(base, { lista: "ex-3:sim", indice: 0 }, wait("novo"));
    expect(encontrarPasso(withNew, "novo")).not.toBeNull();
    expect(removerPasso(withNew, "novo")).toEqual(base);

    const dup = duplicarPasso(base, "ex-6");
    const branch = dup[2];
    expect(branch?.tipo === "ramo" && branch.nao.length).toBe(4);
    expect(branch?.tipo === "ramo" && branch.nao[1]?.id).not.toBe("ex-6");

    expect(base[2]?.tipo === "ramo" && base[2].nao.length).toBe(3);
  });

  it("numbers in reading order, 'yes' before 'no'", () => {
    const n = numerarPassos(cadenciaDeExemplo().passos);
    expect([...n.entries()].map(([id, i]) => `${i}:${id}`)).toEqual([
      "1:ex-1", "2:ex-2", "3:ex-3", "4:ex-4", "5:ex-5", "6:ex-6", "7:ex-7", "8:ex-8",
    ]);
  });

  it("'same conversation' exists only after an email on the same path", () => {
    const steps = cadenciaDeExemplo().passos;
    expect(haEmailAntes(steps, "ex-1")).toBe(false);
    expect(haEmailAntes(steps, "ex-6")).toBe(true);
    expect(haEmailAntes([wait("a"), email("b")], "b")).toBe(false);
  });

  it("validates activation blockers", () => {
    const empty = passoVazio("email");
    const errors = validarPassos([empty, { ...passoVazio("ramo"), id: "r" }]);
    expect(errors.get(empty.id)).toEqual(["Enter the email subject.", "Write the email body."]);
    expect(errors.get("r")).toEqual(["The branch needs at least one step on one of the sides."]);
    expect(validarPassos(cadenciaDeExemplo().passos).size).toBe(0);
  });
});
