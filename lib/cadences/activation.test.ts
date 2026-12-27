import { describe, expect, it } from "vitest";
import { activationIssues } from "./activation";
import { defaultConfig } from "./examples";
import { editCadenceSchema } from "./schemas";
import type { Step } from "./types";
const email: Step = { id: "email", tipo: "email", assunto: "Subject", corpo: "Corpo", mesmaConversa: false };
describe("activation supports only real consumers", () => {
  it("accepts email and rejects WhatsApp, clicks and impossible windows", () => {
    const configuration = defaultConfig();
    expect(activationIssues({ configuracao: configuration, passos: [email] })).toEqual([]);
    expect(activationIssues({ configuracao: configuration, passos: [email, { id: "w", tipo: "whatsapp", mensagem: "x" }] })).not.toEqual([]);
    expect(activationIssues({ configuracao: { ...configuration, janela: { ...configuration.janela, inicio: "18:00", fim: "08:00" } }, passos: [email] })).not.toEqual([]);
  });
  it("rejects consumerless configuration controls and disabled unsubscribe", () => {
    const base = defaultConfig();
    for (const configuration of [{ ...base, somenteEmailValidado: true }, { ...base, caixaPadraoId: "caixa-ficticia" }, { ...base, paradas: { ...base.paradas, respondeu: true } }, { ...base, paradas: { ...base.paradas, descadastro: false } }]) {
      expect(activationIssues({ configuracao: configuration, passos: [email] })).not.toEqual([]);
    }
  });
  it("duplicate IDs and deep trees cannot pass the API", () => {
    expect(editCadenceSchema.safeParse({ passos: [email, email] }).success).toBe(false);
    let steps: Step[] = [email];
    for (let i = 0; i < 55; i++) steps = [{ id: `r${i}`, tipo: "ramo", condicao: { tipo: "abriu", vezes: 1, dentroDeDias: 1 }, sim: steps, nao: [] }];
    expect(editCadenceSchema.safeParse({ passos: steps }).success).toBe(false);
  });
});
