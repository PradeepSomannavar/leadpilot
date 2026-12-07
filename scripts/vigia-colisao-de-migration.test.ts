import { describe, expect, it } from "vitest";

import { MARKER, action, collisions, noticeBody, resolvedBody, identity, joinPages, nextAvailable } from "./vigia-colisao-de-migration";

const BASE = [
  "supabase/migrations/20260915193743_0263_etapa_de_perda.sql",
  "supabase/migrations/20260916120000_0266_transferencia.sql",
  "supabase/migrations/20260917034929_0268_regra.sql",
];

describe("identity", () => {
  it("reads the timestamp and NNNN from the name", () => {
    expect(identity("supabase/migrations/20260915193743_0263_x.sql")).toEqual({
      ts: "20260915193743",
      nnnn: "0263",
      nome: "20260915193743_0263_x.sql",
    });
  });

  it("returns null for a nonstandard name; without NNNN there is nothing to measure", () => {
    expect(identity("supabase/migrations/leia-me.sql")).toBeNull();
    expect(identity("supabase/migrations/0263_sem_timestamp.sql")).toBeNull();
  });
});

describe("collisions", () => {
  it("finds an occupied NNNN and NAMES its owner", () => {
    const r = collisions(["supabase/migrations/20260930120000_0263_meu.sql"], BASE);
    expect(r).toEqual([{ nnnn: "0263", meu: "20260930120000_0263_meu.sql", tomadoPor: "20260915193743_0263_etapa_de_perda.sql" }]);
  });

  it("finds a repeated timestamp, the identity Supabase uses", () => {
    const r = collisions(["supabase/migrations/20260916120000_0999_meu.sql"], BASE);
    expect(r[0]).toMatchObject({ ts: "20260916120000", tomadoPor: "20260916120000_0266_transferencia.sql" });
  });

  it("a free number produces no warning, preventing false failures", () => {
    expect(collisions(["supabase/migrations/20260930120000_0300_meu.sql"], BASE)).toEqual([]);
  });

  it("the SAME file on both sides is not a collision", () => {


    expect(collisions([BASE[0]!], BASE)).toEqual([]);
  });

  it("a PR without migrations produces no warnings", () => {
    expect(collisions([], BASE)).toEqual([]);
  });
});

describe("next available number", () => {
  it("uses the highest base number plus one, not the last listing entry", () => {
    expect(nextAvailable(BASE)).toBe("0269");
  });
});

describe("warning body", () => {
  const bodyLocal = noticeBody(collisions(["supabase/migrations/20260930120000_0263_meu.sql"], BASE), BASE);

  it("includes the marker that locates the previous comment", () => {
    expect(bodyLocal.startsWith(MARKER)).toBe(true);
  });

  it("states the number, its owner and the next available number", () => {
    expect(bodyLocal).toContain("0263");
    expect(bodyLocal).toContain("20260915193743_0263_etapa_de_perda.sql");
    expect(bodyLocal).toContain("0269");
  });

  it("does not blame the contributor", () => {
    expect(bodyLocal).toContain("não é um erro seu");
  });

  it("declares what it does NOT measure", () => {
    expect(bodyLocal, "sem a ressalva, o silêncio sobre ordem semântica lê como aprovação").toContain(
      "ordem semântica",
    );
  });
});

describe("action: one edited comment per PR, never duplicates", () => {
  const bodyLocal2 = "x";

  it("no collision and no previous comment: stays silent", () => {
    expect(action(null, null)).toEqual({ tipo: "nada" });
  });

  it("new collision: creates a comment", () => {
    expect(action(null, bodyLocal2)).toEqual({ tipo: "criar", corpo: bodyLocal2 });
  });

  it("unchanged state next round: does NOT comment again", () => {
    expect(action({ id: 7, body: bodyLocal2 }, bodyLocal2)).toEqual({ tipo: "nada" });
  });

  it("changed state: edits the same comment", () => {
    expect(action({ id: 7, body: "outro" }, bodyLocal2)).toEqual({ tipo: "editar", id: 7, corpo: bodyLocal2 });
  });

  it("resolved collision: marks the warning resolved instead of retaining a stale claim", () => {


    const r = action({ id: 7, body: bodyLocal2 }, null);
    expect(r.tipo).toBe("editar");
    expect(r.id).toBe(7);
    expect(r.corpo).toContain("Resolved");
    expect(r.corpo).toContain(MARKER);
  });

  it("already resolved: does not rewrite every round", () => {
    expect(action({ id: 7, body: resolvedBody() }, null)).toEqual({ tipo: "nada" });
  });
});

describe("juntaPaginas: the bug that killed the first version at PR 16", () => {
  it("a single page still works", () => {
    expect(joinPages<{ id: number }>('[{"id":1},{"id":2}]')).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it("TWO pages become one list, where JSON.parse previously failed", () => {
    const twoPages = '[{"id":1},{"id":2}]\n[{"id":3}]';
    expect(() => JSON.parse(twoPages), "controle: o parse ingênuo tem de morrer").toThrow();
    expect(joinPages<{ id: number }>(twoPages)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });

  it("empty output becomes an empty list, not an exception", () => {
    expect(joinPages("")).toEqual([]);
    expect(joinPages("\n\n")).toEqual([]);
  });

  it("one object per line without brackets is also accepted", () => {
    expect(joinPages<{ id: number }>('{"id":1}\n{"id":2}')).toEqual([{ id: 1 }, { id: 2 }]);
  });
});
