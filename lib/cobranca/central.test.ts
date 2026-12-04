import { describe, expect, it } from "vitest";

import { bancoFalso, filtros } from "@/tests/helpers/banco-falso-da-cobranca";

import { anexarLinkDePagamento } from "./central";

const ORG = "16161616-0000-4000-8000-000000000001";
const notice = (kind: string, ref_kind: string | null) => ({ id: `${kind}-${ref_kind}`, kind, ref_kind });

describe("Attach payment link", () => {
  it("⭐ A dunning notice gains the CURRENT organization-filtered payment link; other notices remain unchanged", async () => {
    const database = bancoFalso(() => ({ data: { link_de_pagamento: "https://invoice.stripe.com/i/agora" } }));
    const items = await anexarLinkDePagamento(database.cliente as never, ORG, "admin", [notice("cobranca", null), notice("cobranca", "plano"), notice("handoff", "conversation")]);
    expect(items.map((i) => ("link_de_pagamento" in i ? i.link_de_pagamento : "sem"))).toEqual(["https://invoice.stripe.com/i/agora", "sem", "sem"]);
    expect(filtros(database.cadeias[0]!)).toEqual([["eq", "organization_id", ORG]]);
  });

  it("Nonadministrators receive no link and trigger no read", async () => {
    const databaseLocal = bancoFalso(() => ({ data: { link_de_pagamento: "x" } }));
    const itemsLocal = await anexarLinkDePagamento(databaseLocal.cliente as never, ORG, "manager", [notice("cobranca", null)]);
    expect("link_de_pagamento" in itemsLocal[0]!).toBe(false);
    expect(databaseLocal.cadeias).toEqual([]);
  });

  it("Without a dunning notice in the list, reads nothing", async () => {
    const databaseLocal2 = bancoFalso(() => ({ data: null }));
    await anexarLinkDePagamento(databaseLocal2.cliente as never, ORG, "admin", [notice("handoff", "conversation")]);
    expect(databaseLocal2.cadeias).toEqual([]);
  });
});
