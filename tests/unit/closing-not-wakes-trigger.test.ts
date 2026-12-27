import { describe, expect, it } from "vitest";

import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { TRIGGER_EVENTS } from "@/lib/schemas/webhooks";

const TYPE = "conversation.closed";

describe("the fact of closure does not trigger anything today", () => {
  it("CONTROL: the handler register is not empty (without this, the case below is green because it does not measure anything)", () => {
    ensureHandlersRegistered();
    expect(getRegisteredHandlers().length).toBeGreaterThan(10);
  });

  it("no drain handler signs conversation.closed", () => {
    ensureHandlersRegistered();
    const subscribers = getRegisteredHandlers()
      .filter((h) => h.events.includes(TYPE))
      .map((h) => h.key);
    expect(
      subscribers,
      "Um consumidor passou a assinar o encerramento da conversa sem a feature que " +
        "reage a ele. O fato sozinho não manda nada a ninguém; o consumidor é a fatia " +
        "da pesquisa de satisfação (#4023).",
    ).toEqual([]);
  });

  it("no automation triggers are conversation.closed", () => {
    expect(
      (TRIGGER_EVENTS as readonly string[]).includes(TYPE),
      "O gatilho entrou no seletor da tela: a regra é salva, o operador acredita " +
        "que ela roda e nenhum efeito existe. Gatilho novo entra com a ação que o " +
        "executa, na fatia que a issue descreve.",
    ).toBe(false);
  });
});
