import { describe, expect, it } from "vitest";

import type { ConteudoNaTelaBloqueada } from "@/lib/schemas/settings";

import type { PushPayload } from "./push_payload";
import { lerTelaBloqueada, redigirParaATelaBloqueada } from "./tela-bloqueada";

const complete: PushPayload = {
  title: "Ana",
  body: "oi",
  icon: "https://x",
  corpoSemPrevia: "New message",
  tag: "msg:c1",
  href: "/app/inbox?id=c1",
};

describe("redigirParaATelaBloqueada", () => {
  it("oculto: título neutro, sem corpo nem ícone; tag e href seguem", () => {
    expect(redigirParaATelaBloqueada(complete, "oculto", "en")).toStrictEqual({
      title: "New alert",
      body: "",
      tag: "msg:c1",
      href: "/app/inbox?id=c1",
    });
  });


  it("nome: o corpo é o declarado sem prévia; título e ícone ficam", () => {
    expect(redigirParaATelaBloqueada(complete, "nome", "en")).toStrictEqual({
      title: "Ana",
      body: "New message",
      icon: "https://x",
      tag: "msg:c1",
      href: "/app/inbox?id=c1",
    });
  });

  it("nome: produtor que não declarou o corpo sem prévia sai com corpo vazio", () => {
    const { corpoSemPrevia: _outside, ...withoutDeclare } = complete;
    void _outside;
    expect(redigirParaATelaBloqueada(withoutDeclare, "nome", "en").body).toBe("");
  });

  it("nome_e_previa: igual ao payload, menos o corpo sem prévia", () => {
    expect(redigirParaATelaBloqueada(complete, "nome_e_previa", "en")).toStrictEqual({
      title: "Ana",
      body: "oi",
      icon: "https://x",
      tag: "msg:c1",
      href: "/app/inbox?id=c1",
    });
  });

  it("modo desconhecido cai no oculto", () => {
    expect(redigirParaATelaBloqueada(complete, "tudo" as ConteudoNaTelaBloqueada, "en")).toStrictEqual(
      redigirParaATelaBloqueada(complete, "oculto", "en"),
    );
  });

  it.each(["oculto", "nome", "nome_e_previa"] as const)(
    "%s: campo desconhecido do produtor nunca sai",
    (mode) => {
      const withExtra = { ...complete, segredo: "x" } as PushPayload;
      const keys = Object.keys(redigirParaATelaBloqueada(withExtra, mode, "en"));
      expect(keys.every((c) => ["title", "body", "tag", "href", "icon"].includes(c))).toBe(true);
    },
  );
});

function dbWith(response: { data: unknown; error: { message: string } | null }) {
  const filters: Array<[string, string, unknown]> = [];
  const db = {
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          filters.push([table, col, val]);
          return q;
        },
        maybeSingle: async () => response,
      };
      return q;
    },
  };
  return { db: db as never, filtros: filters };
}

describe("lerTelaBloqueada", () => {
  it("chave ausente → 'nome', com fallback ao idioma suportado", async () => {
    const { db, filtros: filters } = dbWith({ data: { settings: {}, locale: "es" }, error: null });
    expect(await lerTelaBloqueada(db, "org-1")).toEqual({ modo: "nome", idioma: "en" });
    expect(filters).toEqual([["organizations", "id", "org-1"]]);
  });

  it("valor lixo → 'nome'", async () => {
    const { db } = dbWith({ data: { settings: { notificacoes: { conteudo_na_tela_bloqueada: 9 } }, locale: null }, error: null });
    expect((await lerTelaBloqueada(db, "org-1")).modo).toBe("nome");
  });

  it("valor gravado volta", async () => {
    const { db } = dbWith({
      data: { settings: { notificacoes: { conteudo_na_tela_bloqueada: "nome_e_previa" } }, locale: "pt-BR" },
      error: null,
    });
    expect((await lerTelaBloqueada(db, "org-1")).modo).toBe("nome_e_previa");
  });

  it("erro de leitura → 'oculto'", async () => {
    const { db } = dbWith({ data: null, error: { message: "fora" } });
    expect((await lerTelaBloqueada(db, "org-1")).modo).toBe("oculto");
  });

  it("organização inexistente → 'oculto'", async () => {
    const { db } = dbWith({ data: null, error: null });
    expect((await lerTelaBloqueada(db, "org-1")).modo).toBe("oculto");
  });
});
