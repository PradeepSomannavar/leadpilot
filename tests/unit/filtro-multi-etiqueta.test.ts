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

/** Uma consulta que registra os `or=` aplicados, como o builder do supabase-js. */
function consultaQueRegistra() {
  const ors: string[] = [];
  const consulta = {
    or: (filtro: string) => {
      ors.push(filtro);
      return consulta;
    },
  };
  return { consulta, ors };
}

/** Os `or=` que a régua emite para esta lista de marcadores e este modo. */
const orsDe = (marcadores: string[], modo?: "e" | "ou"): string[] => {
  const reg = consultaQueRegistra();
  aplicarMarcadores(reg.consulta, marcadores, modo);
  return reg.ors;
};

// ══════════════════════════════════════════════════════ 1. A RÉGUA

describe("a régua do filtro por várias etiquetas", () => {
  it("E com DUAS etiquetas: `cs` com a LISTA nas DUAS caixas", () => {
    // O `cs` de um valor só cada seria OU ("vip OU orçamento"); a lista inteira
    // num literal só é o "contém todos" que o E pede.
    expect(predicadoDeVariasEtiquetas(["vip", "orcamento"], "e")).toBe(
      'tags.cs."{\\"vip\\",\\"orcamento\\"}",tags_do_contato.cs."{\\"vip\\",\\"orcamento\\"}"',
    );
  });

  it("OU com DUAS etiquetas: `ov` (tem ALGUMA) nas DUAS caixas", () => {
    // Aqui `cs` seria o E de novo com outro nome — e o nome mente. O `ov` é o
    // "tem ALGUMA", que é o que OU pede.
    expect(predicadoDeVariasEtiquetas(["vip", "orcamento"], "ou")).toBe(
      'tags.ov."{\\"vip\\",\\"orcamento\\"}",tags_do_contato.ov."{\\"vip\\",\\"orcamento\\"}"',
    );
  });

  it("cada elemento da lista vai entre ASPAS — sem elas seria um marcador só", () => {
    const valor = listaDeValoresParaOr(["vip", "orcamento"]);
    // O que o PostgREST desescapifica é o literal `{"vip","orcamento"}`.
    expect(valor.replace(/\\\\/g, "")).toBe('"{\\"vip\\",\\"orcamento\\"}"');
  });

  it("a lista de UM é byte a byte o valor único — é o que segura o `?tag=` antigo", () => {
    expect(listaDeValoresParaOr(["vip"])).toBe(arrayDeUmValorParaOr("vip"));
  });

  it("E e OU com as MESMAS etiquetas só diferem no OPERADOR — e é o que se espera", () => {
    const e = predicadoDeVariasEtiquetas(["vip", "orcamento"], "e");
    const ou = predicadoDeVariasEtiquetas(["vip", "orcamento"], "ou");
    expect(e).not.toBe(ou);
    // As DUAS caixas continuam em OU nos dois modos: é a régua da 0323, e perdê-la
    // em um dos modos faria o filtro de etiqueta do contato desaparecer.
    for (const predicado of [e, ou]) {
      expect(predicado).toContain("tags.");
      expect(predicado).toContain("tags_do_contato.");
    }
    expect(e.startsWith("tags.cs.")).toBe(true);
    expect(ou.startsWith("tags.ov.")).toBe(true);
  });

  it("modo `e` é o PADRÃO: sem dizer nada, o filtro é o de sempre", () => {
    expect(predicadoDeVariasEtiquetas(["vip", "orcamento"])).toBe(
      predicadoDeVariasEtiquetas(["vip", "orcamento"], "e"),
    );
  });

  it("CONTROLE NEGATIVO: lista vazia, ou só vazios/repetidos, não filtra NADA", () => {
    expect(orsDe([])).toEqual([]);
    expect(orsDe(["", "   "])).toEqual([]);
    expect(orsDe(["vip", "vip", "vip"])).toEqual(orsDe(["vip"]));
    expect(marcadoresEscolhidos([undefined, null, "  "])).toEqual([]);
    // E o predicado puro também devolve vazio — ninguém deve conseguir escrever
    // `or=()` com ele.
    expect(predicadoDeVariasEtiquetas([], "e")).toBe("");
    expect(predicadoDeVariasEtiquetas([], "ou")).toBe("");
  });

  it("a lista escolhida sai sem vazio, sem repetido, na ordem da primeira aparição", () => {
    expect(marcadoresEscolhidos(["vip", "", "  ", "orcamento", "vip", " VIP "])).toEqual([
      "vip",
      "orcamento",
      "VIP",
    ]);
  });

  it("`modo` fora dos dois não vira modo: fica indefinido, e quem chamou decide", () => {
    expect(modoDeEtiqueta("e")).toBe("e");
    expect(modoDeEtiqueta("ou")).toBe("ou");
    expect(modoDeEtiqueta("xou")).toBeUndefined();
    expect(modoDeEtiqueta(null)).toBeUndefined();
    expect(modoDeEtiqueta(undefined)).toBeUndefined();
  });

  it("marcador com vírgula, chave e aspas chega inteiro nos DOIS modos", () => {
    const marcador = 'a,b{c}"d\\e';
    const valor = listaDeValoresParaOr([marcador, "outra"]);
    // Um ESCAPE por caractere perigoso e, por baixo, DOIS elementos: a vírgula do
    // nome continua dentro do elemento, e a que separa os dois fica solta.
    expect(valor).toBe('"{\\"a,b{c}\\\\\\"d\\\\\\\\e\\",\\"outra\\"}"');
    // E o predicado dos dois modos carrega a mesma coisa — nenhum dos dois
    // pode perder o marcador por causa de caractere especial.
    for (const modo of ["e", "ou"] as const) {
      expect(predicadoDeVariasEtiquetas([marcador, "outra"], modo)).toContain(valor);
    }
  });
});

// ══════════════════════════════════════════════════════ 3. A NÃO-REGRESSÃO DO SINGULAR

describe("o `?tag=` singular continua byte a byte o de antes", () => {
  it("UMA etiqueta pelo caminho plural é IDÊNTICA ao caminho singular", () => {
    const singular = consultaQueRegistra();
    aplicarMarcador(singular.consulta, "vip");
    const plural = consultaQueRegistra();
    aplicarMarcadores(plural.consulta, ["vip"]);
    expect(plural.ors).toEqual(singular.ors);
    const valor = arrayDeUmValorParaOr("vip");
    expect(plural.ors).toEqual([
      `tags.cs.${valor},tags_do_contato.cs.${valor}`,
    ]);
  });

  it("o modo não muda NADA com uma etiqueta só — nem E nem OU", () => {
    for (const modo of ["e", "ou"] as const) {
      expect(orsDe(["vip"], modo)).toEqual(
        orsDe(["vip"]),
      );
    }
  });
});

// ══════════════════════════════════════════════════════ 2. O SCHEMA E A ROTA

describe("a query string leva as várias etiquetas até o schema", () => {
  const spDe = (q: string) => new URLSearchParams(q);

  it("a repetição na URL vira LISTA no schema", () => {
    const r = listConversationsQuerySchema.parse({
      tag: spDe("?tag=vip&tag=orçamento").getAll("tag"),
    });
    expect(r.tag).toEqual(["vip", "orçamento"]);
  });

  it("`?tag=vip` (um só) continua sendo ACEITO, e vira lista de um", () => {
    const r = listConversationsQuerySchema.parse({
      tag: spDe("?tag=vip").getAll("tag"),
    });
    expect(r.tag).toEqual(["vip"]);
  });

  it("a forma ANTIGA (string, não array) também passa — a API chama com as duas", () => {
    // `get` devolve string; `getAll` devolve array. Se o schema só aceitasse uma,
    // a outra chamada quebraria com 422 — e a quebra seria num link salvo.
    expect(listConversationsQuerySchema.parse({ tag: "vip" }).tag).toEqual(["vip"]);
    expect(listConversationsQuerySchema.parse({}).tag).toBeUndefined();
  });

  it("o marcador é normalizado item a item (`?tag=VIP` acha o que gravou `vip`)", () => {
    const r = listConversationsQuerySchema.parse({ tag: ["  VIP ", "Budget"] });
    expect(r.tag).toEqual(["vip", "budget"]);
  });

  it("`modo` fora dos dois é RECUSADO (422) — quem chama precisa corrigir", () => {
    const r = listConversationsQuerySchema.safeParse({ tag: ["vip"], modo: "xou" });
    expect(r.success).toBe(false);
    // E o valor válido passa.
    expect(listConversationsQuerySchema.safeParse({ tag: ["vip"], modo: "ou" }).success).toBe(true);
  });

  it("CONTROLE: mais etiquetas que o teto é recusado, e não descartado em silêncio", () => {
    const muitas = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(listConversationsQuerySchema.safeParse({ tag: muitas }).success).toBe(false);
    // Descartar as que passassem do teto daria uma lista MENOR sem dizer por quê —
    // e uma lista curta parece resposta.
    expect(listConversationsQuerySchema.safeParse({ tag: muitas.slice(0, 20) }).success).toBe(true);
  });
});

// ══════════════════════════════════════════════════════ 4. O FUNIL (filtro no cliente)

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

describe("o funil: E e OU dão listas DIFERENTES", () => {
  const ambos = lead("a", { tags: ["vip", "orcamento"] });
  const soVip = lead("b", { tags: ["vip"] });
  const soOrcamento = lead("c", { tags: ["orcamento"] });
  const nenhum = lead("d", { tags: ["retorno"] });
  const leia = [ambos, soVip, soOrcamento, nenhum];

  it("E devolve só quem tem as DUAS", () => {
    const out = applyFilters(leia, { tag: ["vip", "orcamento"], tagMode: "e" });
    expect(out.map((l) => l.id)).toEqual(["a"]);
  });

  it("OU devolve quem tem QUALQUER uma — e a lista CRESCE", () => {
    const out = applyFilters(leia, { tag: ["vip", "orcamento"], tagMode: "ou" });
    expect(out.map((l) => l.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("CONTROLE: a diferença entre E e OU é o TAMANHO, e ninguém confunde as duas", () => {
    // Sem isto, o `tagMode` poderia ser lido e simplesmente ignorado, e os dois
    // modos devolveriam a mesma lista — o filtro "funcionaria" e não filtraria.
    const emE = applyFilters(leia, { tag: ["vip", "orcamento"], tagMode: "e" });
    const emOu = applyFilters(leia, { tag: ["vip", "orcamento"], tagMode: "ou" });
    expect(emE).toHaveLength(1);
    expect(emOu.length).toBeGreaterThan(emE.length);
  });

  it("E é o PADRÃO: sem `tagMode`, o filtro é o de E", () => {
    expect(applyFilters(leia, { tag: ["vip", "orcamento"] }).map((l) => l.id)).toEqual(["a"]);
  });

  it("o funil casa as TRÊS caixas do card (negócio, contato e conversa)", () => {
    const porContato = lead("e", { contact_tags: ["vip", "orcamento"] });
    const porConversa = lead("f", { conversation_tags: ["vip", "orcamento"] });
    expect(applyFilters([porContato, porConversa], { tag: ["vip", "orcamento"] })).toHaveLength(2);
  });

  it("uma etiqueta SÓ no funil continua filtrando como antes", () => {
    // A não-regressão do funil: `tag: "vip"` (string) tem de virar lista de um
    // e casar igual a `tag: ["vip"]`.
    expect(applyFilters(leia, { tag: "vip" }).map((l) => l.id).sort()).toEqual(["a", "b"]);
    expect(applyFilters(leia, { tag: "vip" })).toEqual(applyFilters(leia, { tag: ["vip"] }));
  });

  it("CONTROLE NEGATIVO: sem etiquetas escolhidas, o funil não filtra por etiqueta", () => {
    expect(applyFilters(leia, {})).toHaveLength(4);
    expect(applyFilters(leia, { tag: [] })).toHaveLength(4);
    expect(applyFilters(leia, { tag: [], tagMode: "ou" })).toHaveLength(4);
  });

  it("E do funil NÃO aceita mistura de caixas — é o caso que a issue deixa pendente", () => {
    const misturado = lead("g", { tags: ["vip"], contact_tags: ["orcamento"] });
    expect(applyFilters([misturado], { tag: ["vip", "orcamento"], tagMode: "e" })).toHaveLength(0);
    // No OU a mesma mistura passa: é "qualquer uma em qualquer caixa".
    expect(applyFilters([misturado], { tag: ["vip", "orcamento"], tagMode: "ou" })).toHaveLength(1);
    // E as DUAS na mesma caixa passam no E — em QUALQUER uma das três.
    const naConversa = lead("h", { conversation_tags: ["vip", "orcamento"] });
    const noNegocio = lead("i", { tags: ["vip", "orcamento"] });
    expect(applyFilters([naConversa, noNegocio], { tag: ["vip", "orcamento"], tagMode: "e" })).toHaveLength(2);
  });

  it("uma etiqueta só no funil não muda de sentido por causa da mesma-caixa", () => {
    // Com um item só, "todas na mesma caixa" é sinônimo de "está em alguma
    // caixa": o filtro de sempre continua filtrando o de sempre.
    const emCaixasDiferentes = lead("j", { tags: ["vip"], conversation_tags: ["vip"] });
    expect(applyFilters([emCaixasDiferentes], { tag: "vip" })).toHaveLength(1);
  });
});

describe("o deep-link do funil leva as várias etiquetas e volta", () => {
  it("ida e volta: `?tag=vip&tag=orçamento&modo=ou` sobrevive ao F5", () => {
    const params = filtersToParams({ tag: ["vip", "budget"], tagMode: "ou" });
    const sp = new URLSearchParams(params);
    // A URL precisa Trazer as DUAS: com `set`, a segunda substituiria a primeira.
    expect(sp.getAll("tag")).toEqual(["vip", "budget"]);
    expect(sp.get("modo")).toBe("ou");
    const lido = filtersFromParams(sp);
    expect(marcadoresDoFiltro(lido.tag)).toEqual(["vip", "budget"]);
    expect(lido.tagMode).toBe("ou");
  });

  it("`?tag=vip` de hoje não ganha `&modo=e` colado — o link é o mesmo de sempre", () => {
    const params = filtersToParams({ tag: "vip" });
    expect(params).toBe("tag=vip");
    // E a leitura devolve a mesma coisa que a de sempre.
    expect(marcadoresDoFiltro(filtersFromParams(new URLSearchParams(params)).tag)).toEqual(["vip"]);
  });

  it("um `modo` inválido no link vira E, e não erro — o link é deep-link, não API", () => {
    const lido = filtersFromParams(new URLSearchParams("tag=vip&tag=x&modo=xou"));
    expect(lido.tagMode).toBeUndefined();
    expect(marcadoresDoFiltro(lido.tag)).toEqual(["vip", "x"]);
  });
});

// ══════════════════════════════════════════════════════ 5. O HANDLER

function supabaseQueRegistra() {
  const chamadas: { metodo: string; args: unknown[] }[] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          chamadas.push({ metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return { client: { from: () => proxy } as never, chamadas };
}

const ctxDoHandler = {
  organization_id: "11111111-1111-4111-8111-111111111111",
  requestId: "req-1274",
  actor: { type: "user" as const, id: "user-1" },
} as never;

/** Os `or=` que a consulta emitiu, na ordem em que saíram. */
const orsDaConsulta = (chamadas: { metodo: string; args: unknown[] }[]): string[] =>
  chamadas.filter((c) => c.metodo === "or").map((c) => String(c.args[0]));

const OR_DE_E = String.raw`tags.cs."{\"vip\",\"orcamento\"}",tags_do_contato.cs."{\"vip\",\"orcamento\"}"`;
const OR_DE_OU = String.raw`tags.ov."{\"vip\",\"orcamento\"}",tags_do_contato.ov."{\"vip\",\"orcamento\"}"`;
const OR_SINGULAR = String.raw`tags.cs."{\"vip\"}",tags_do_contato.cs."{\"vip\"}"`;
const OR_DE_CONTATOS_E = String.raw`tags.ov."{\"vip\"}",tags.ov."{\"orcamento\"}"`;

describe("o handler monta a expressão certa, nos DOIS modos", () => {
  it("conversas, modo E: um `or=` só, com `cs` e as DUAS etiquetas num literal", async () => {
    const { client, chamadas } = supabaseQueRegistra();
    await listConversationsHandler(client, ctxDoHandler, {
      limit: 50,
      tag: ["vip", "orcamento"],
      modo: "e",
    } as never);
    expect(orsDaConsulta(chamadas)).toEqual([OR_DE_E]);
  });

  it("conversas, modo OU: o MESMO literal com o operador `ov`", async () => {
    const { client, chamadas } = supabaseQueRegistra();
    await listConversationsHandler(client, ctxDoHandler, {
      limit: 50,
      tag: ["vip", "orcamento"],
      modo: "ou",
    } as never);
    expect(orsDaConsulta(chamadas)).toEqual([OR_DE_OU]);
    // O E e o OU diferem num caractere — e é o caractere certo.
    expect(orsDaConsulta(chamadas)).not.toEqual([OR_DE_E]);
  });

  it("conversas, uma etiqueta só: continua o `or=` singular de sempre", async () => {
    const { client, chamadas } = supabaseQueRegistra();
    await listConversationsHandler(client, ctxDoHandler, {
      limit: 50,
      tag: ["vip"],
      modo: "ou",
    } as never);
    expect(orsDaConsulta(chamadas)).toEqual([OR_SINGULAR]);
  });

  it("contatos, modo E: `contains` com a LISTA — um parâmetro só, sem `or=`", async () => {
    const { client, chamadas } = supabaseQueRegistra();
    await listContactsHandler(client, ctxDoHandler, {
      limit: 25,
      tag: ["vip", "orcamento"],
      modo: "e",
    } as never);
    const contem = chamadas.filter((c) => c.metodo === "contains" && c.args[0] === "tags");
    expect(contem.map((c) => c.args[1])).toEqual([["vip", "orcamento"]]);
    // Um `or=` com `tags.ov` aqui seria o OU com o nome do E.
    expect(orsDaConsulta(chamadas)).not.toContain(OR_DE_CONTATOS_E);
  });

  it("contatos, modo OU: um `or=` com um `ov` por etiqueta", async () => {
    const { client, chamadas } = supabaseQueRegistra();
    await listContactsHandler(client, ctxDoHandler, {
      limit: 25,
      tag: ["vip", "orcamento"],
      modo: "ou",
    } as never);
    expect(orsDaConsulta(chamadas)).toEqual([OR_DE_CONTATOS_E]);
    // O `contains` (E) não pode ter saído junto: repetir `contains` no
    // PostgREST é E de novo, com o nome de OU.
    const contem = chamadas.filter((c) => c.metodo === "contains" && c.args[0] === "tags");
    expect(contem).toEqual([]);
  });

  it("contatos, uma etiqueta só: `contains` com lista de um, byte a byte o de antes", async () => {
    const { client, chamadas } = supabaseQueRegistra();
    await listContactsHandler(client, ctxDoHandler, { limit: 25, tag: ["vip"] } as never);
    const contem = chamadas.filter((c) => c.metodo === "contains" && c.args[0] === "tags");
    expect(contem.map((c) => c.args[1])).toEqual([["vip"]]);
  });
});
