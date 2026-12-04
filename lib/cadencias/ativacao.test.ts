import { describe, expect, it } from "vitest";
import { problemasParaAtivar } from "./ativacao";
import { configuracaoPadrao } from "./exemplos";
import { editarCadenciaSchema } from "./schemas";
import type { Passo } from "./tipos";
const email: Passo = { id: "email", tipo: "email", assunto: "Subject", corpo: "Corpo", mesmaConversa: false };
describe("activation supports only real consumers", () => {
  it("accepts email and rejects WhatsApp, clicks and impossible windows", () => {
    const configuration = configuracaoPadrao();
    expect(problemasParaAtivar({ configuracao: configuration, passos: [email] })).toEqual([]);
    expect(problemasParaAtivar({ configuracao: configuration, passos: [email, { id: "w", tipo: "whatsapp", mensagem: "x" }] })).not.toEqual([]);
    expect(problemasParaAtivar({ configuracao: { ...configuration, janela: { ...configuration.janela, inicio: "18:00", fim: "08:00" } }, passos: [email] })).not.toEqual([]);
  });
  it("rejects consumerless configuration controls and disabled unsubscribe", () => {
    const base = configuracaoPadrao();
    for (const configuration of [{ ...base, somenteEmailValidado: true }, { ...base, caixaPadraoId: "caixa-ficticia" }, { ...base, paradas: { ...base.paradas, respondeu: true } }, { ...base, paradas: { ...base.paradas, descadastro: false } }]) {
      expect(problemasParaAtivar({ configuracao: configuration, passos: [email] })).not.toEqual([]);
    }
  });
  it("duplicate IDs and deep trees cannot pass the API", () => {
    expect(editarCadenciaSchema.safeParse({ passos: [email, email] }).success).toBe(false);
    let steps: Passo[] = [email];
    for (let i = 0; i < 55; i++) steps = [{ id: `r${i}`, tipo: "ramo", condicao: { tipo: "abriu", vezes: 1, dentroDeDias: 1 }, sim: steps, nao: [] }];
    expect(editarCadenciaSchema.safeParse({ passos: steps }).success).toBe(false);
  });
});
