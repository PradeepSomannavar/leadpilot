import { describe, expect, it } from "vitest";

import { primeiroDoLado, proximoIrmao } from "./proximo-passo";
import type { Passo } from "./tipos";

const email = (id: string): Passo => ({ id, tipo: "email", assunto: "a", corpo: "b", mesmaConversa: false });
const wait = (id: string): Passo => ({ id, tipo: "espera", diasUteis: 2 });
const branch = (id: string, yes: Passo[], not: Passo[]): Passo => ({
  id,
  tipo: "ramo",
  condicao: { tipo: "abriu", vezes: 1, dentroDeDias: 3 },
  sim: yes,
  nao: not,
});

describe("proximoIrmao", () => {
  it("finds the next root step", () => {
    const steps = [email("e1"), wait("s1"), email("e2")];
    expect(proximoIrmao(steps, "e1")?.id).toBe("s1");
    expect(proximoIrmao(steps, "s1")?.id).toBe("e2");
  });

  it("end of root returns null", () => {
    const steps = [email("e1")];
    expect(proximoIrmao(steps, "e1")).toBeNull();
  });

  it("finds the next step INSIDE a branch's yes side", () => {
    const steps = [branch("r1", [email("sim1"), email("sim2")], [email("nao1")])];
    expect(proximoIrmao(steps, "sim1")?.id).toBe("sim2");
  });

  it("end of yes side does NOT enter no side: completes with null", () => {
    const steps = [branch("r1", [email("sim1")], [email("nao1")])];
    expect(proximoIrmao(steps, "sim1")).toBeNull();
  });

  it("finds the next step inside a nested branch", () => {
    const internal = branch("r2", [email("aninhado")], []);
    const steps = [branch("r1", [internal], [])];
    expect(proximoIrmao(steps, "aninhado")).toBeNull();
  });

  it("nonexistent tree ID returns undefined, converted to null by the caller", () => {
    const steps = [email("e1")];
    expect(proximoIrmao(steps, "fantasma")).toBeNull();
  });
});

describe("primeiroDoLado", () => {
  it("returns the first step on the chosen side", () => {
    const r = branch("r1", [email("sim1")], [wait("nao1")]) as Extract<Passo, { tipo: "ramo" }>;
    expect(primeiroDoLado(r, "sim")?.id).toBe("sim1");
    expect(primeiroDoLado(r, "nao")?.id).toBe("nao1");
  });

  it("empty side returns null", () => {
    const r = branch("r1", [], []) as Extract<Passo, { tipo: "ramo" }>;
    expect(primeiroDoLado(r, "sim")).toBeNull();
  });
});
