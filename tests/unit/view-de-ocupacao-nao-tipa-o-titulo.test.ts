import { describe, expectTypeOf, it } from "vitest";

import type { Database } from "@/lib/database.types";

type LinhaDaView = Database["public"]["Views"]["calendar_selected_external_events"]["Row"];
type LinhaDaTabela = Database["public"]["Tables"]["calendar_external_events"]["Row"];

describe("o tipo da view de ocupação do Google", () => {
  it("não tem `title` — pedi-lo tem de falhar no typecheck, não em produção", () => {
    expectTypeOf<LinhaDaView>().not.toHaveProperty("title");
  });

  it("segue com a ocupação que a tela lê (controle: o tipo não virou vazio)", () => {
    expectTypeOf<LinhaDaView>().toHaveProperty("starts_at").toEqualTypeOf<string | null>();
    expectTypeOf<LinhaDaView>().toHaveProperty("ends_at").toEqualTypeOf<string | null>();
    expectTypeOf<LinhaDaView>().toHaveProperty("status");
    expectTypeOf<LinhaDaView>().toHaveProperty("transparency");
    expectTypeOf<LinhaDaView>().toHaveProperty("connection_id");
  });

  it("a tabela do espelho continua com a coluna `title` — service_role mantém SELECT/UPDATE nela, e o sincronizador a grava nula", () => {
    expectTypeOf<LinhaDaTabela>().toHaveProperty("title");
  });
});
