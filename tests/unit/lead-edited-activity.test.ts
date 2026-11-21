import { describe, expect, it } from "vitest";

import { listaLegivel, ACTIVITY_LABELS, activityLabel } from "@/lib/leads/activity-vocabulary";

describe("a edição humana na timeline", () => {
  it("o tipo tem rótulo em português, e não o nome de máquina", () => {
    expect(ACTIVITY_LABELS.lead_edited).toBe("Deal data changed");
    expect(activityLabel("lead_edited")).not.toBe("lead_edited");
  });

  it("a razão diz QUAIS campos mudaram", () => {
    // "dados alterados" sozinho não muda o que ninguém faz a seguir: saber que
    // mudou o VALOR é diferente de saber que mudou a descrição.
    expect(listaLegivel(["value_cents"])).toBe("o valor");
    expect(listaLegivel(["title", "value_cents"])).toBe("the title e o valor");
    expect(listaLegivel(["title", "tags", "owner_user_id"])).toBe(
      "the title, as tags e the person responsible",
    );
  });

  it("campo desconhecido aparece pelo nome cru em vez de sumir", () => {
    expect(listaLegivel(["campo_novo"])).toBe("campo_novo");
    expect(listaLegivel(["title", "campo_novo"])).toBe("the title e campo_novo");
  });

  it("lista vazia não vira frase quebrada", () => {
    expect(listaLegivel([])).toBe("nada");
  });

  it("nenhum nome legível é igual ao nome da coluna", () => {
    for (const coluna of [
      "title",
      "description",
      "value_cents",
      "owner_user_id",
      "expected_close_date",
      "tags",
    ]) {
      expect(listaLegivel([coluna])).not.toBe(coluna);
    }
  });
});
