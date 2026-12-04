import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import {
  aplicarMarcador,
  aplicarMarcadores,
  arrayDeUmValorParaOr,
  listaDeValoresParaOr,
  marcadoresEscolhidos,
  modoDeEtiqueta,
  predicadoDeVariasEtiquetas,
} from "@/lib/inbox/marcador-da-conversa";
import { listConversationsQuerySchema } from "@/lib/schemas";
import { applyFilters, filtersFromParams, filtersToParams, marcadoresDoFiltro } from "@/lib/kanban/filters";
import type { Lead } from "@/lib/types/leads";


function queryThatRecords() {
  const ors: string[] = [];
  const query = {
    or: (filter: string) => {
      ors.push(filter);
      return query;
    },
  };
  return { consulta: query, ors };
}


const orsOf = (markers: string[], modo?: "e" | "ou"): string[] => {
  const reg = queryThatRecords();
  aplicarMarcadores(reg.consulta, markers, modo);
  return reg.ors;
};



describe("the filter ruler by various labels", () => {
  it("And with TWO labels: `cs` with the LIST on BOTH boxes", () => {


    expect(predicadoDeVariasEtiquetas(["vip", "orcamento"], "e")).toBe(
      'tags.cs."{\\"vip\\",\\"orcamento\\"}",tags_do_contato.cs."{\\"vip\\",\\"orcamento\\"}"',
    );
  });

  it("OR with TWO labels: `ov` (has SOME) on BOTH boxes", () => {


    expect(predicadoDeVariasEtiquetas(["vip", "orcamento"], "ou")).toBe(
      'tags.ov."{\\"vip\\",\\"orcamento\\"}",tags_do_contato.ov."{\\"vip\\",\\"orcamento\\"}"',
    );
  });

  it("each element in the list is enclosed in quotation marks — without them it would be just a marker", () => {
    const value = listaDeValoresParaOr(["vip", "orcamento"]);

    expect(value.replace(/\\\\/g, "")).toBe('"{\\"vip\\",\\"orcamento\\"}"');
  });

  it("the UM list is byte-for-byte the single value — it's what holds the old `?tag=`", () => {
    expect(listaDeValoresParaOr(["vip"])).toBe(arrayDeUmValorParaOr("vip"));
  });

  it("AND and OR with the SAME labels only differ in the OPERATOR — and that is what is expected", () => {
    const e = predicadoDeVariasEtiquetas(["vip", "orcamento"], "e");
    const ou = predicadoDeVariasEtiquetas(["vip", "orcamento"], "ou");
    expect(e).not.toBe(ou);


    for (const predicate of [e, ou]) {
      expect(predicate).toContain("tags.");
      expect(predicate).toContain("tags_do_contato.");
    }
    expect(e.startsWith("tags.cs.")).toBe(true);
    expect(ou.startsWith("tags.ov.")).toBe(true);
  });

  it("`e` mode is the DEFAULT: without saying anything, the filter is as usual", () => {
    expect(predicadoDeVariasEtiquetas(["vip", "orcamento"])).toBe(
      predicadoDeVariasEtiquetas(["vip", "orcamento"], "e"),
    );
  });

  it("NEGATIVE CONTROL: empty list, or just empty/repeated ones, does not filter ANYTHING", () => {
    expect(orsOf([])).toEqual([]);
    expect(orsOf(["", "   "])).toEqual([]);
    expect(orsOf(["vip", "vip", "vip"])).toEqual(orsOf(["vip"]));
    expect(marcadoresEscolhidos([undefined, null, "  "])).toEqual([]);


    expect(predicadoDeVariasEtiquetas([], "e")).toBe("");
    expect(predicadoDeVariasEtiquetas([], "ou")).toBe("");
  });

  it("the chosen list comes out empty, without repeats, in the order of first appearance", () => {
    expect(marcadoresEscolhidos(["vip", "", "  ", "orcamento", "vip", " VIP "])).toEqual([
      "vip",
      "orcamento",
      "VIP",
    ]);
  });

  it("`modo` outside of both does not become a mode: it remains undefined, and the caller decides", () => {
    expect(modoDeEtiqueta("e")).toBe("e");
    expect(modoDeEtiqueta("ou")).toBe("ou");
    expect(modoDeEtiqueta("xou")).toBeUndefined();
    expect(modoDeEtiqueta(null)).toBeUndefined();
    expect(modoDeEtiqueta(undefined)).toBeUndefined();
  });

  it("marker with comma, key and quotation marks arrives in full in BOTH modes", () => {
    const marcador = 'a,b{c}"d\\e';
    const value = listaDeValoresParaOr([marcador, "outra"]);


    expect(value).toBe('"{\\"a,b{c}\\\\\\"d\\\\\\\\e\\",\\"outra\\"}"');


    for (const modo of ["e", "ou"] as const) {
      expect(predicadoDeVariasEtiquetas([marcador, "outra"], modo)).toContain(value);
    }
  });
});



describe("the singular `?tag=` continues byte for byte as before", () => {
  it("A label for the plural path is IDENTICAL to the singular path", () => {
    const singular = queryThatRecords();
    aplicarMarcador(singular.consulta, "vip");
    const plural = queryThatRecords();
    aplicarMarcadores(plural.consulta, ["vip"]);
    expect(plural.ors).toEqual(singular.ors);
    const value = arrayDeUmValorParaOr("vip");
    expect(plural.ors).toEqual([
      `tags.cs.${value},tags_do_contato.cs.${value}`,
    ]);
  });

  it("the mode changes NOTHING with just one label — neither AND nor OR", () => {
    for (const modo of ["e", "ou"] as const) {
      expect(orsOf(["vip"], modo)).toEqual(
        orsOf(["vip"]),
      );
    }
  });
});



describe("the query string takes the various tags to the schema", () => {
  const spOf = (q: string) => new URLSearchParams(q);

  it("repetition in the URL becomes a LIST in the schema", () => {
    const r = listConversationsQuerySchema.parse({
      tag: spOf("?tag=vip&tag=orçamento").getAll("tag"),
    });
    expect(r.tag).toEqual(["vip", "orçamento"]);
  });

  it("`?tag=vip` (only one) continues to be ACCEPTED, and becomes a list of one", () => {
    const r = listConversationsQuerySchema.parse({
      tag: spOf("?tag=vip").getAll("tag"),
    });
    expect(r.tag).toEqual(["vip"]);
  });

  it("the OLD form (string, not array) also passes — the API calls with both", () => {


    expect(listConversationsQuerySchema.parse({ tag: "vip" }).tag).toEqual(["vip"]);
    expect(listConversationsQuerySchema.parse({}).tag).toBeUndefined();
  });

  it("the marker is normalized item by item (`?tag=VIP` finds what `vip` recorded)", () => {
    const r = listConversationsQuerySchema.parse({ tag: ["  VIP ", "Budget"] });
    expect(r.tag).toEqual(["vip", "budget"]);
  });

  it("`modo` outside of both is REFUSED (422) — caller needs to correct", () => {
    const r = listConversationsQuerySchema.safeParse({ tag: ["vip"], modo: "xou" });
    expect(r.success).toBe(false);

    expect(listConversationsQuerySchema.safeParse({ tag: ["vip"], modo: "ou" }).success).toBe(true);
  });

  it("CONTROL: more tags than the ceiling are refused, not discarded silently", () => {
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(listConversationsQuerySchema.safeParse({ tag: many }).success).toBe(false);


    expect(listConversationsQuerySchema.safeParse({ tag: many.slice(0, 20) }).success).toBe(true);
  });
});



const lead = (id: string, tags: Partial<Lead> = {}): Lead =>
  ({
    id,
    title: `lead ${id}`,
    status: "open",
    owner_user_id: "u1",
    owner_agent_id: null,
    tags: [],
    conversation_tags: [],
    contact_tags: [],
    ...tags,
  }) as Lead;

describe("the funnel: AND and OR give DIFFERENT lists", () => {
  const ambos = lead("a", { tags: ["vip", "orcamento"] });
  const onlyVip = lead("b", { tags: ["vip"] });
  const onlyBudget = lead("c", { tags: ["orcamento"] });
  const none = lead("d", { tags: ["retorno"] });
  const read = [ambos, onlyVip, onlyBudget, none];

  it("And only returns those who have BOTH", () => {
    const out = applyFilters(read, { tag: ["vip", "orcamento"], tagMode: "e" });
    expect(out.map((l) => l.id)).toEqual(["a"]);
  });

  it("OR return whoever has ANY one — and the list GROWS", () => {
    const out = applyFilters(read, { tag: ["vip", "orcamento"], tagMode: "ou" });
    expect(out.map((l) => l.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("CONTROL: the difference between AND and OR is SIZE, and no one confuses the two", () => {


    const inAnd = applyFilters(read, { tag: ["vip", "orcamento"], tagMode: "e" });
    const inOu = applyFilters(read, { tag: ["vip", "orcamento"], tagMode: "ou" });
    expect(inAnd).toHaveLength(1);
    expect(inOu.length).toBeGreaterThan(inAnd.length);
  });

  it("E is the DEFAULT: without `tagMode`, the filter is that of E", () => {
    expect(applyFilters(read, { tag: ["vip", "orcamento"] }).map((l) => l.id)).toEqual(["a"]);
  });

  it("the funnel combines the THREE boxes on the card (business, contact and conversation)", () => {
    const byContact = lead("e", { contact_tags: ["vip", "orcamento"] });
    const byConversation = lead("f", { conversation_tags: ["vip", "orcamento"] });
    expect(applyFilters([byContact, byConversation], { tag: ["vip", "orcamento"] })).toHaveLength(2);
  });

  it("an ONLY label in the funnel continues filtering as before", () => {


    expect(applyFilters(read, { tag: "vip" }).map((l) => l.id).sort()).toEqual(["a", "b"]);
    expect(applyFilters(read, { tag: "vip" })).toEqual(applyFilters(read, { tag: ["vip"] }));
  });

  it("NEGATIVE CONTROL: without labels chosen, the funnel does not filter by label", () => {
    expect(applyFilters(read, {})).toHaveLength(4);
    expect(applyFilters(read, { tag: [] })).toHaveLength(4);
    expect(applyFilters(read, { tag: [], tagMode: "ou" })).toHaveLength(4);
  });

  it("And the funnel DOES NOT accept mixing of boxes — this is the case where the issue is left pending", () => {
    const misturado = lead("g", { tags: ["vip"], contact_tags: ["orcamento"] });
    expect(applyFilters([misturado], { tag: ["vip", "orcamento"], tagMode: "e" })).toHaveLength(0);

    expect(applyFilters([misturado], { tag: ["vip", "orcamento"], tagMode: "ou" })).toHaveLength(1);

    const inConversation = lead("h", { conversation_tags: ["vip", "orcamento"] });
    const inDeal = lead("i", { tags: ["vip", "orcamento"] });
    expect(applyFilters([inConversation, inDeal], { tag: ["vip", "orcamento"], tagMode: "e" })).toHaveLength(2);
  });

  it("a label only on the funnel does not change its meaning because of the same box", () => {


    const inBoxesDifferent = lead("j", { tags: ["vip"], conversation_tags: ["vip"] });
    expect(applyFilters([inBoxesDifferent], { tag: "vip" })).toHaveLength(1);
  });
});

describe("the funnel deep-link takes the various tags and returns", () => {
  it("round trip: `?tag=vip&tag=orçamento&modo=ou` survives F5", () => {
    const params = filtersToParams({ tag: ["vip", "budget"], tagMode: "ou" });
    const sp = new URLSearchParams(params);

    expect(sp.getAll("tag")).toEqual(["vip", "budget"]);
    expect(sp.get("modo")).toBe("ou");
    const readLocal = filtersFromParams(sp);
    expect(marcadoresDoFiltro(readLocal.tag)).toEqual(["vip", "budget"]);
    expect(readLocal.tagMode).toBe("ou");
  });

  it("`?tag=vip` today does not win `&modo=e` pasted — the link is the same as always", () => {
    const params = filtersToParams({ tag: "vip" });
    expect(params).toBe("tag=vip");

    expect(marcadoresDoFiltro(filtersFromParams(new URLSearchParams(params)).tag)).toEqual(["vip"]);
  });

  it("an invalid `modo` in the link becomes an E, not an error — the link is a deep-link, not an API", () => {
    const readLocal = filtersFromParams(new URLSearchParams("tag=vip&tag=x&modo=xou"));
    expect(readLocal.tagMode).toBeUndefined();
    expect(marcadoresDoFiltro(readLocal.tag)).toEqual(["vip", "x"]);
  });
});



function supabaseThatRecords() {
  const calls: { metodo: string; args: unknown[] }[] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          calls.push({ metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return { client: { from: () => proxy } as never, chamadas: calls };
}

const ctxDoHandler = {
  organization_id: "11111111-1111-4111-8111-111111111111",
  requestId: "req-1274",
  actor: { type: "user" as const, id: "user-1" },
} as never;


const orsOfQuery = (calls: { metodo: string; args: unknown[] }[]): string[] =>
  calls.filter((c) => c.metodo === "or").map((c) => String(c.args[0]));

const OR_OF_AND = String.raw`tags.cs."{\"vip\",\"orcamento\"}",tags_do_contato.cs."{\"vip\",\"orcamento\"}"`;
const OR_OF_OU = String.raw`tags.ov."{\"vip\",\"orcamento\"}",tags_do_contato.ov."{\"vip\",\"orcamento\"}"`;
const OR_SINGULAR = String.raw`tags.cs."{\"vip\"}",tags_do_contato.cs."{\"vip\"}"`;
const OR_OF_CONTACTS_AND = String.raw`tags.ov."{\"vip\"}",tags.ov."{\"orcamento\"}"`;

describe("the handler assembles the right expression, in BOTH modes", () => {
  it("conversations, mode E: a single `or=`, with `cs` and the TWO tags in a literal", async () => {
    const { client, chamadas: calls } = supabaseThatRecords();
    await listConversationsHandler(client, ctxDoHandler, {
      limit: 50,
      tag: ["vip", "orcamento"],
      modo: "e",
    } as never);
    expect(orsOfQuery(calls)).toEqual([OR_OF_AND]);
  });

  it("conversations, OR mode: the SAME literal with the `ov` operator", async () => {
    const { client, chamadas: calls } = supabaseThatRecords();
    await listConversationsHandler(client, ctxDoHandler, {
      limit: 50,
      tag: ["vip", "orcamento"],
      modo: "ou",
    } as never);
    expect(orsOfQuery(calls)).toEqual([OR_OF_OU]);

    expect(orsOfQuery(calls)).not.toEqual([OR_OF_AND]);
  });

  it("conversations, one label: the usual singular `or=` continues", async () => {
    const { client, chamadas: calls } = supabaseThatRecords();
    await listConversationsHandler(client, ctxDoHandler, {
      limit: 50,
      tag: ["vip"],
      modo: "ou",
    } as never);
    expect(orsOfQuery(calls)).toEqual([OR_SINGULAR]);
  });

  it("contacts, E mode: `contains` with LIST — just one parameter, without `or=`", async () => {
    const { client, chamadas: calls } = supabaseThatRecords();
    await listContactsHandler(client, ctxDoHandler, {
      limit: 25,
      tag: ["vip", "orcamento"],
      modo: "e",
    } as never);
    const contem = calls.filter((c) => c.metodo === "contains" && c.args[0] === "tags");
    expect(contem.map((c) => c.args[1])).toEqual([["vip", "orcamento"]]);

    expect(orsOfQuery(calls)).not.toContain(OR_OF_CONTACTS_AND);
  });

  it("contacts, OR mode: one `or=` with one `ov` per label", async () => {
    const { client, chamadas: calls } = supabaseThatRecords();
    await listContactsHandler(client, ctxDoHandler, {
      limit: 25,
      tag: ["vip", "orcamento"],
      modo: "ou",
    } as never);
    expect(orsOfQuery(calls)).toEqual([OR_OF_CONTACTS_AND]);


    const contem = calls.filter((c) => c.metodo === "contains" && c.args[0] === "tags");
    expect(contem).toEqual([]);
  });

  it("contacts, just one label: `contains` with a list of one, byte by byte as before", async () => {
    const { client, chamadas: calls } = supabaseThatRecords();
    await listContactsHandler(client, ctxDoHandler, { limit: 25, tag: ["vip"] } as never);
    const contem = calls.filter((c) => c.metodo === "contains" && c.args[0] === "tags");
    expect(contem.map((c) => c.args[1])).toEqual([["vip"]]);
  });
});
