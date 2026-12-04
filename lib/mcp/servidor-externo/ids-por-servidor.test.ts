import { describe, expect, it } from "vitest";

import {
  desmarcarRemota,
  desmarcarServidor,
  marcaDaRemota,
  marcarRemota,
  removerRemotasOrfas,
} from "./escolha-do-editor";
import { escolhasDoServidor, escolhasRemotas, lerToolIdRemoto, servidoresEscolhidos, toolIdAceito, toolIdRemoto } from "./ids";
import { nomeDaFerramentaDeAcesso, nomeParaOModelo, slugDoNome } from "./do-agente/registro";

const S1 = "11111111-0000-4000-8000-000000000001";
const S2 = "22222222-0000-4000-8000-000000000002";

describe("ids with server of the agent", () => {
  it("ida and volta, and the formato antigo continues being of the server compartilhado", () => {
    expect(lerToolIdRemoto(toolIdRemoto("buscar", "leitura", S1))).toEqual({ nome: "buscar", leitura: true, servidorId: S1 });
    expect(lerToolIdRemoto(toolIdRemoto("buscar", "escrita"))).toEqual({ nome: "buscar", leitura: false });
    expect(lerToolIdRemoto("mcp_externo:nao-uuid:leitura:x")).toBeNull();
    expect(lerToolIdRemoto("mcp_externo:a:b:c:d")).toBeNull();
    expect(toolIdAceito(toolIdRemoto("x", "leitura", S1), new Set())).toBe(true);
  });

  it("the same name in servidores diferentes sãthe escolhas diferentes, and the compartilhado nãthe the vê", () => {
    const ids = [toolIdRemoto("buscar", "leitura", S1), toolIdRemoto("buscar", "escrita", S2), toolIdRemoto("buscar", "leitura")];
    expect(escolhasDoServidor(ids, S1)).toEqual([{ nome: "buscar", leitura: true, servidorId: S1 }]);
    expect(escolhasDoServidor(ids, S2)).toEqual([{ nome: "buscar", leitura: false, servidorId: S2 }]);
    expect(escolhasRemotas(ids)).toEqual([{ nome: "buscar", leitura: true }]);
    expect([...servidoresEscolhidos(ids)].sort()).toEqual([S1, S2]);
  });

  it("marcar/desmarcar num server nãthe toca the escolhas of outro nem of the compartilhado", () => {
    const ids = [toolIdRemoto("buscar", "leitura"), toolIdRemoto("buscar", "leitura", S2), "crm_search_products"];
    const booked = marcarRemota(ids, "buscar", "escrita", S1);
    expect(marcaDaRemota(booked, "buscar", S1)).toBe("escrita");
    expect(marcaDaRemota(booked, "buscar", S2)).toBe("leitura");
    expect(marcaDaRemota(booked, "buscar")).toBe("leitura");
    expect(desmarcarRemota(booked, "buscar", S1)).toEqual(ids);
    expect(desmarcarServidor(booked, S2)).toEqual([toolIdRemoto("buscar", "leitura"), "crm_search_products", toolIdRemoto("buscar", "escrita", S1)]);
    // As órfãs do compartilhado nunca levam escolha de servidor do agente.
    expect(removerRemotasOrfas(booked, [])).toEqual([toolIdRemoto("buscar", "leitura", S2), "crm_search_products", toolIdRemoto("buscar", "escrita", S1)]);
  });

  it("nomes that the model vê: namespaced, dentro of the protocolo, and the tool of acesso", () => {
    expect(slugDoNome("Minha Casa — Ação!")).toBe("minhacasaacao");
    expect(slugDoNome("!!!")).toBe("mcp");
    expect(nomeParaOModelo("casa", "ligar_luz")).toBe("casa__ligar_luz");
    expect(nomeParaOModelo("casa", "x".repeat(60))).toBeNull();
    expect(nomeDaFerramentaDeAcesso("casa")).toBe("solicitar_acesso_casa");
  });
});
