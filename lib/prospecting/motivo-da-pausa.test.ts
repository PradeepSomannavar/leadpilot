import { describe, expect, it } from "vitest";

import { traduzir } from "@/lib/i18n/dicionario";

import { MOTIVO_DA_PAUSA_EM_TEXTO, mensagemDaRecusaDoCanal } from "./motivo-da-pausa";

describe("motivo da pausa da Prospecção em texto de tela", () => {
  it("fora da lista de teste: diz que o número está em modo de teste, o que a IA faz e onde liberar", () => {
    const texto = mensagemDaRecusaDoCanal("fora_da_lista_de_teste");

    expect(texto).toContain("in test mode");
    expect(texto).toContain("only talks to numbers on the test list");
    expect(texto).toContain("Connections");
    expect(texto).toContain("Set up AI access");
    expect(texto).toContain("Open support to the public");
    expect(texto, "o código interno não é texto de tela").not.toContain(
      "fora_da_lista_de_teste",
    );
  });

  it("motivo desconhecido: o código cru continua na tela, sem frase inventada", () => {
    const texto = mensagemDaRecusaDoCanal("motivo_que_ninguem_traduziu");

    expect(texto).toBe("The channel doesn't allow this outreach yet: motivo_que_ninguem_traduziu.");
    expect(texto).toContain("motivo_que_ninguem_traduziu");
  });

});
