import { describe, expect, it } from "vitest";

import { EXTENSION_CAPABILITIES, PORTA_DA_CAPACIDADE } from "@/lib/extensions/capacidades";
import { checkCompatibility } from "@/lib/extensions/manifest";
import { openRequestSchema } from "@/lib/extensions/requests";

const manifestBase = {
  format_version: 1 as const,
  profile: "declarative" as const,
  host_api: { min: 1, max: 2 },
  dependencies: [] as [],
};

describe("door path accepts entire vocabulary", () => {
  it.each([...EXTENSION_CAPABILITIES])(
    "%s is accepted by the HTTP request schema",
    (capacity) => {
      const r = openRequestSchema.safeParse({
        capability: capacity,
        expected_revision: 1,
        card_id: "um-cartao",
      });
      expect(
        r.success,
        `o schema do pedido recusa ${capacity}: o botão não abre nada, e o defeito só aparece em tela`,
      ).toBe(true);
    },
  );

  it.each([...EXTENSION_CAPABILITIES])("%s has port in host map", (capacity) => {
    expect(PORTA_DA_CAPACIDADE[capacity]?.destino).toBeTruthy();
  });

  it.each([...EXTENSION_CAPABILITIES])(
    "%s is supported when its permission is declared",
    (capacity) => {
      const permission = PORTA_DA_CAPACIDADE[capacity].permissao;
      const compat = checkCompatibility({
        ...manifestBase,
        permissions: [permission],
        contributions: {
          crm_cards: [{ action: { capability: capacity } }],
        } as never,
      });
      expect(compat.reason, `${capacity} recusada com ${permission} declarada`).toBeNull();
    },
  );

  it("control: the schema REFUSES what is not capacity", () => {

    for (const invalidates of ["settings.open", "tasks.open ", "", "/app/tasks"]) {
      const r = openRequestSchema.safeParse({
        capability: invalidates,
        expected_revision: 1,
        card_id: "um-cartao",
      });
      expect(r.success, `o schema aceitou ${JSON.stringify(invalidates)}`).toBe(false);
    }
  });
});
