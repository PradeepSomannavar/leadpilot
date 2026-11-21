import { describe, expect, it } from "vitest";

import { EXTENSION_CAPABILITIES, PORTA_DA_CAPACIDADE } from "@/lib/extensions/capacidades";
import { checkCompatibility } from "@/lib/extensions/manifest";
import { openRequestSchema } from "@/lib/extensions/requests";

const manifestoBase = {
  format_version: 1 as const,
  profile: "declarative" as const,
  host_api: { min: 1, max: 2 },
  dependencies: [] as [],
};

describe("o caminho da porta aceita o vocabulário inteiro", () => {
  it.each([...EXTENSION_CAPABILITIES])(
    "%s é aceita pelo schema do pedido HTTP",
    (capacidade) => {
      const r = openRequestSchema.safeParse({
        capability: capacidade,
        expected_revision: 1,
        card_id: "um-cartao",
      });
      expect(
        r.success,
        `o schema do pedido recusa ${capacidade}: o botão não abre nada, e o defeito só aparece em tela`,
      ).toBe(true);
    },
  );

  it.each([...EXTENSION_CAPABILITIES])("%s tem porta no mapa do host", (capacidade) => {
    expect(PORTA_DA_CAPACIDADE[capacidade]?.destino).toBeTruthy();
  });

  it.each([...EXTENSION_CAPABILITIES])(
    "%s é compatível quando a permissão dela está declarada",
    (capacidade) => {
      const permissao = PORTA_DA_CAPACIDADE[capacidade].permissao;
      const compat = checkCompatibility({
        ...manifestoBase,
        permissions: [permissao],
        contributions: {
          crm_cards: [{ action: { capability: capacidade } }],
        } as never,
      });
      expect(compat.reason, `${capacidade} recusada com ${permissao} declarada`).toBeNull();
    },
  );

  it("controle: o schema RECUSA o que não é capacidade", () => {
    // Sem este caso, um schema que aceitasse qualquer string passaria nos anteriores.
    for (const invalida of ["settings.open", "tasks.open ", "", "/app/tasks"]) {
      const r = openRequestSchema.safeParse({
        capability: invalida,
        expected_revision: 1,
        card_id: "um-cartao",
      });
      expect(r.success, `o schema aceitou ${JSON.stringify(invalida)}`).toBe(false);
    }
  });
});
