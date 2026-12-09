import { describe, expect, it } from "vitest";

import {
  deselectRemoteTool,
  deselectServer,
  remoteToolMark,
  selectRemoteTool,
  removeOrphanedRemoteTools,
} from "./escolha-do-editor";
import { serverChoices, remoteChoices, readRemoteToolId, selectedServers, isToolIdAccepted, remoteToolId } from "./ids";
import { accessToolName, modelFacingName, nameSlug } from "./do-agente/registro";

const S1 = "11111111-0000-4000-8000-000000000001";
const S2 = "22222222-0000-4000-8000-000000000002";

describe("ids with server of the agent", () => {
  it("ida and volta, and the formato antigo continues being of the server compartilhado", () => {
    expect(readRemoteToolId(remoteToolId("buscar", "leitura", S1))).toEqual({ nome: "buscar", leitura: true, servidorId: S1 });
    expect(readRemoteToolId(remoteToolId("buscar", "escrita"))).toEqual({ nome: "buscar", leitura: false });
    expect(readRemoteToolId("mcp_externo:nao-uuid:leitura:x")).toBeNull();
    expect(readRemoteToolId("mcp_externo:a:b:c:d")).toBeNull();
    expect(isToolIdAccepted(remoteToolId("x", "leitura", S1), new Set())).toBe(true);
  });

  it("the same name in servidores diferentes sãthe escolhas diferentes, and the compartilhado nãthe the vê", () => {
    const ids = [remoteToolId("buscar", "leitura", S1), remoteToolId("buscar", "escrita", S2), remoteToolId("buscar", "leitura")];
    expect(serverChoices(ids, S1)).toEqual([{ nome: "buscar", leitura: true, servidorId: S1 }]);
    expect(serverChoices(ids, S2)).toEqual([{ nome: "buscar", leitura: false, servidorId: S2 }]);
    expect(remoteChoices(ids)).toEqual([{ nome: "buscar", leitura: true }]);
    expect([...selectedServers(ids)].sort()).toEqual([S1, S2]);
  });

  it("marcar/desmarcar num server nãthe toca the escolhas of outro nem of the compartilhado", () => {
    const ids = [remoteToolId("buscar", "leitura"), remoteToolId("buscar", "leitura", S2), "crm_search_products"];
    const booked = selectRemoteTool(ids, "buscar", "escrita", S1);
    expect(remoteToolMark(booked, "buscar", S1)).toBe("escrita");
    expect(remoteToolMark(booked, "buscar", S2)).toBe("leitura");
    expect(remoteToolMark(booked, "buscar")).toBe("leitura");
    expect(deselectRemoteTool(booked, "buscar", S1)).toEqual(ids);
    expect(deselectServer(booked, S2)).toEqual([remoteToolId("buscar", "leitura"), "crm_search_products", remoteToolId("buscar", "escrita", S1)]);
    // As órfãs do compartilhado nunca levam escolha de servidor do agente.
    expect(removeOrphanedRemoteTools(booked, [])).toEqual([remoteToolId("buscar", "leitura", S2), "crm_search_products", remoteToolId("buscar", "escrita", S1)]);
  });

  it("nomes that the model vê: namespaced, dentro of the protocolo, and the tool of acesso", () => {
    expect(nameSlug("Minha Casa — Ação!")).toBe("minhacasaacao");
    expect(nameSlug("!!!")).toBe("mcp");
    expect(modelFacingName("casa", "ligar_luz")).toBe("casa__ligar_luz");
    expect(modelFacingName("casa", "x".repeat(60))).toBeNull();
    expect(accessToolName("casa")).toBe("solicitar_acesso_casa");
  });
});
