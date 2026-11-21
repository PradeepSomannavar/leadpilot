import { describe, expect, it } from "vitest";

import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { TRIGGER_EVENTS } from "@/lib/schemas/webhooks";

const TIPO = "conversation.closed";

describe("o fato do fechamento não dispara nada hoje", () => {
  it("CONTROLE: o registro de handlers não vem vazio (sem isso o caso abaixo é verde por não medir nada)", () => {
    ensureHandlersRegistered();
    expect(getRegisteredHandlers().length).toBeGreaterThan(10);
  });

  it("nenhum handler do dreno assina conversation.closed", () => {
    ensureHandlersRegistered();
    const assinantes = getRegisteredHandlers()
      .filter((h) => h.events.includes(TIPO))
      .map((h) => h.key);
    expect(
      assinantes,
      "Um consumidor passou a assinar o encerramento da conversa sem a feature que " +
        "reage a ele. O fato sozinho não manda nada a ninguém; o consumidor é a fatia " +
        "da pesquisa de satisfação (#4023).",
    ).toEqual([]);
  });

  it("nenhum gatilho de automação é conversation.closed", () => {
    expect(
      (TRIGGER_EVENTS as readonly string[]).includes(TIPO),
      "O gatilho entrou no seletor da tela: a regra é salva, o operador acredita " +
        "que ela roda e nenhum efeito existe. Gatilho novo entra com a ação que o " +
        "executa, na fatia que a issue descreve.",
    ).toBe(false);
  });
});
