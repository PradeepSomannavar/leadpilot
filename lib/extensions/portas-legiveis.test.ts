import { describe, expect, it } from "vitest";

import { EXTENSION_PERMISSIONS } from "./capacidades";
import { nomeDaPorta, portasLegiveis } from "./portas-legiveis";

describe("as portas que a tela mostra", () => {
  it("toda permissão do vocabulário tem nome legível — nenhuma aparece como código", () => {
    for (const permissao of EXTENSION_PERMISSIONS) {
      const nome = nomeDaPorta(permissao);
      expect(nome, `${permissao} sem nome`).toBeTruthy();
      expect(nome, `${permissao} vazou o valor técnico para a tela`).not.toContain("navigation.");
    }
  });

  it("cita TODAS as portas, não só a primeira", () => {
    const frase = portasLegiveis(["navigation.inbox", "navigation.contacts"]);
    expect(frase).toContain("Conversations");
    expect(frase).toContain("Contacts");
  });

  it("uma extensão sem Tarefas não é descrita como se não abrisse nada", () => {
    // O ramo exato do defeito anterior: sem `navigation.tasks`, a frase dizia
    // "Não recebe acesso aos dados do CRM" para uma extensão que abre duas telas.
    const frase = portasLegiveis(["navigation.inbox", "navigation.agenda"]);
    expect(frase).not.toContain("Não recebe acesso");
    expect(frase).toContain("Conversations");
    expect(frase).toContain("Calendar");
  });

  it("diz o limite junto com o alcance — abrir e ler são coisas diferentes", () => {
    expect(portasLegiveis(["navigation.tasks"])).toContain("Opens Tasks; doesn't read your data.");
  });

  it("a ordem é estável: a mesma lista, em qualquer ordem, produz a mesma frase", () => {
    expect(portasLegiveis(["navigation.inbox", "navigation.agenda"])).toBe(
      portasLegiveis(["navigation.agenda", "navigation.inbox"]),
    );
  });

  it("lista vazia é dita como vazia, sem inventar alcance", () => {
    expect(portasLegiveis([])).toContain("Doesn't open any screen and doesn't read your data.");
  });
});
