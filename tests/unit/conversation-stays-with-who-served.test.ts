import { describe, expect, it } from "vitest";

import {
  customerServiceConfigPatchSchema,
  shouldKeepConversationWithHandlingAgent,
  mergeCustomerServiceSettings,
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
    expect(shouldKeepConversationWithHandlingAgent(settings)).toBe(false);
  });

  it("only connects with the boolean true in settings.routing", () => {
    expect(
      shouldKeepConversationWithHandlingAgent({ routing: { conversation_stays_with_attendant: true } }),
    ).toBe(true);
  });

  it("the schema default is turned off", () => {
    expect(routingConfigSchema.parse({}).conversation_stays_with_attendant).toBe(false);
  });
});

describe("mergeAtendimentoSettings preserves the setting", () => {
  const enabled = { routing: { ...routingConfigSchema.parse({}), conversation_stays_with_attendant: true } };

  it("old customer who does not send the key does not turn off the default setting", () => {
    const input = customerServiceConfigPatchSchema.parse({ mode: "round_robin" });
    const { settings } = mergeCustomerServiceSettings(enabled, input);
    expect(shouldKeepConversationWithHandlingAgent(settings)).toBe(true);
  });

  it("sending false turns it off, sending true turns it on", () => {
    const off = mergeCustomerServiceSettings(
      enabled,
      customerServiceConfigPatchSchema.parse({ mode: "manual", conversation_stays_with_attendant: false }),
    );
    expect(shouldKeepConversationWithHandlingAgent(off.settings)).toBe(false);
    const on = mergeCustomerServiceSettings(
      {},
      customerServiceConfigPatchSchema.parse({ mode: "manual", conversation_stays_with_attendant: true }),
    );
    expect(shouldKeepConversationWithHandlingAgent(on.settings)).toBe(true);
  });

  it("company that never changed remains offline after saving something else", () => {
    const { settings } = mergeCustomerServiceSettings(
      {},
      customerServiceConfigPatchSchema.parse({ mode: "manual" }),
    );
    expect(shouldKeepConversationWithHandlingAgent(settings)).toBe(false);
  });
});
