import { describe, expect, it } from "vitest";

import {
  atendimentoConfigPatchSchema,
  conversaFicaComQuemAtendeu,
  mesclarSettingsDeAtendimento,
  routingConfigSchema,
} from "@/lib/schemas/routing";

describe("conversaFicaComQuemAtendeu", () => {
  it.each([
    ["settings ausente", null],
    ["settings sem routing", {}],
    ["routing sem a chave", { routing: { mode: "manual" } }],
    ["false", { routing: { conversation_stays_with_attendant: false } }],
    ["texto \"true\"", { routing: { conversation_stays_with_attendant: "true" } }],
    ["1", { routing: { conversation_stays_with_attendant: 1 } }],
  ])("turned off with %s", (name, settings) => {
    expect(conversaFicaComQuemAtendeu(settings)).toBe(false);
  });

  it("only connects with the boolean true in settings.routing", () => {
    expect(
      conversaFicaComQuemAtendeu({ routing: { conversation_stays_with_attendant: true } }),
    ).toBe(true);
  });

  it("the schema default is turned off", () => {
    expect(routingConfigSchema.parse({}).conversation_stays_with_attendant).toBe(false);
  });
});

describe("mergeAtendimentoSettings preserves the setting", () => {
  const enabled = { routing: { ...routingConfigSchema.parse({}), conversation_stays_with_attendant: true } };

  it("old customer who does not send the key does not turn off the default setting", () => {
    const input = atendimentoConfigPatchSchema.parse({ mode: "round_robin" });
    const { settings } = mesclarSettingsDeAtendimento(enabled, input);
    expect(conversaFicaComQuemAtendeu(settings)).toBe(true);
  });

  it("sending false turns it off, sending true turns it on", () => {
    const off = mesclarSettingsDeAtendimento(
      enabled,
      atendimentoConfigPatchSchema.parse({ mode: "manual", conversation_stays_with_attendant: false }),
    );
    expect(conversaFicaComQuemAtendeu(off.settings)).toBe(false);
    const on = mesclarSettingsDeAtendimento(
      {},
      atendimentoConfigPatchSchema.parse({ mode: "manual", conversation_stays_with_attendant: true }),
    );
    expect(conversaFicaComQuemAtendeu(on.settings)).toBe(true);
  });

  it("company that never changed remains offline after saving something else", () => {
    const { settings } = mesclarSettingsDeAtendimento(
      {},
      atendimentoConfigPatchSchema.parse({ mode: "manual" }),
    );
    expect(conversaFicaComQuemAtendeu(settings)).toBe(false);
  });
});
