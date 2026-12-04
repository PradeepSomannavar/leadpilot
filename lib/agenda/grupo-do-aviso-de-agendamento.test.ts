import { describe, expect, it, vi } from "vitest";

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";
import type { DepsDeGrupos } from "@/lib/grupos/servico";

import { verifyConnectionGroup } from "./grupo-do-aviso-de-agendamento";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONNECTION = "22222222-2222-4222-8222-222222222222";
const OTHER_CONNECTION = "33333333-3333-4333-8333-333333333333";
const FROM_CONNECTION = "120363000000000001@g.us";
const FROM_ANOTHER_NUMBER = "120363000000000002@g.us";
const NUMBER_LEFT = "120363000000000003@g.us";

function deps(opts: { canalFora?: boolean } = {}): DepsDeGrupos {
  return {
    db: {
      lerSessao: vi.fn(async () => ({ provider: DEFAULT_CHANNEL_PROVIDER, sessionRef: "s1", groupsCapability: "full" as const })),
      listarLinhas: vi.fn(async () => [
        { group_chat_id: NUMBER_LEFT, subject: "Antigo", enabled: true, enabled_at: null, ia_responde: false },
      ]),
      contarLigados: vi.fn(async () => 1),
      gravarLinha: vi.fn(async () => ({ id: "x" })),
      definirIa: vi.fn(async () => null),
    },
    listGroups: vi.fn(async () => {
      if (opts.canalFora) throw new Error("timeout");
      return [{ chatId: FROM_CONNECTION, subject: "Team" }];
    }),
    setGroupIntake: vi.fn(async () => true),
    audit: vi.fn(async () => {}),
    agora: () => new Date("2026-10-26T12:00:00.000Z"),
  };
}

const base = { organizationId: ORG, channelSessionId: CONNECTION, grupoAtual: null, conexaoAtual: null };

describe("check connection group", () => {
  it("accepts a group containing the connection's number", async () => {
    expect(await verifyConnectionGroup(deps(), { ...base, grupo: FROM_CONNECTION })).toBe("ok");
  });

  it("rejects a group outside this connection", async () => {
    expect(await verifyConnectionGroup(deps(), { ...base, grupo: FROM_ANOTHER_NUMBER })).toBe("fora_da_conexao");
  });

  it("rejects as a new group one that the number has already left", async () => {
    expect(await verifyConnectionGroup(deps(), { ...base, grupo: NUMBER_LEFT })).toBe("fora_da_conexao");
  });

  it("the already-saved group passes without querying the channel", async () => {
    const d = deps({ canalFora: true });
    expect(
      await verifyConnectionGroup(d, {
        ...base,
        grupo: NUMBER_LEFT,
        grupoAtual: NUMBER_LEFT,
        conexaoAtual: CONNECTION,
      }),
    ).toBe("ok");
    expect(d.listGroups).not.toHaveBeenCalled();
  });

  it("the same group with ANOTHER connection queries the new connection's list", async () => {
    const d = deps();
    expect(
      await verifyConnectionGroup(d, {
        ...base,
        grupo: NUMBER_LEFT,
        grupoAtual: NUMBER_LEFT,
        conexaoAtual: OTHER_CONNECTION,
      }),
    ).toBe("fora_da_conexao");
    expect(d.listGroups).toHaveBeenCalled();
  });

  it("an unresponsive channel never becomes `ok`", async () => {
    expect(await verifyConnectionGroup(deps({ canalFora: true }), { ...base, grupo: FROM_CONNECTION })).toBe("sem_resposta");
  });

  it("without a connection no group is valid", async () => {
    expect(await verifyConnectionGroup(deps(), { ...base, channelSessionId: null, grupo: FROM_CONNECTION })).toBe(
      "fora_da_conexao",
    );
  });
});
