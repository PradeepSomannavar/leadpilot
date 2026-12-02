import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { temVersaoNovaNoCatalogo } from "@/lib/ai/skills/versao-nova-catalogo";

const ROOT = process.cwd();
const MIGRATION =
  "supabase/migrations/20261011210004_0644_copias_antigas_de_skill_reconstroem_o_vinculo_com_o_catalogo.sql";


const START_OF_WINDOW = "2026-09-23T03:50:24Z";
const END_OF_WINDOW = "2026-09-30T00:04:41Z";

function read(relativo: string): string {
  return readFileSync(path.join(ROOT, relativo), "utf8");
}


function blockDoBackfill(text: string): { bloco: string; ocorrencias: number } {
  const incidents = text.match(/v_alteradas integer/g)?.length ?? 0;
  const found = text.match(/do \$\$\ndeclare\n  v_alteradas integer;[\s\S]*?end \$\$;/);
  return { bloco: found?.[0] ?? "", ocorrencias: incidents };
}

describe("to 0644 in both application paths", () => {
  it("the baseline repeats the migration block letter by letter", () => {
    const ofMigration = blockDoBackfill(read(MIGRATION));
    const baseline = blockDoBackfill(read("supabase/baseline.sql"));
    expect(ofMigration.bloco, "migration sem o bloco de backfill").not.toBe("");
    expect(ofMigration.ocorrencias).toBe(1);
    expect(baseline.ocorrencias, "apêndice duplicado no baseline").toBe(1);
    expect(baseline.bloco).toBe(ofMigration.bloco);
  });

  it("brings in the lyrics the three trustworthy guards and the measured window", () => {
    const { bloco: block } = blockDoBackfill(read(MIGRATION));

    expect(block).toContain("v.forked_from_version_id is null");

    expect(block).toContain("v.organization_id is not null");
    expect(block).toContain("and origem.organization_id is null");

    expect(block).toContain(`v.created_at >= '${START_OF_WINDOW}'::timestamptz`);
    expect(block).toContain(`v.created_at <  '${END_OF_WINDOW}'::timestamptz`);

    expect(block).toContain("order by anterior.created_at desc, anterior.id desc");

    expect(block).toContain("disable trigger trg_skill_versions_immutable");
    expect(block).toContain("enable trigger trg_skill_versions_immutable");
  });
});


interface Version {
  id: string;
  org: string | null;
  nome: string;
  criadaEm: string;
  forked: string | null;
}

function rebuild(history: Version[]): Map<string, string | null> {
  const platforms = new Set(history.filter((v) => v.org === null).map((v) => v.id));
  const after = new Map(history.map((v) => [v.id, v.forked]));
  for (const v of history) {
    if (v.org === null) continue;
    if (v.forked !== null) continue;
    if (v.criadaEm < START_OF_WINDOW || v.criadaEm >= END_OF_WINDOW) continue;
    const previous = history
      .filter(
        (w) =>
          w.org === v.org &&
          w.nome === v.nome &&
          w.forked !== null &&
          (w.criadaEm < v.criadaEm || (w.criadaEm === v.criadaEm && w.id < v.id)) &&
          platforms.has(w.forked!),
      )
      .sort((a, b) => (a.criadaEm === b.criadaEm ? (a.id < b.id ? 1 : -1) : a.criadaEm < b.criadaEm ? 1 : -1))[0];
    if (previous?.forked) after.set(v.id, previous.forked);
  }
  return after;
}


function source(forked: string | null | undefined): "catalog" | "manual" {
  return forked ? "catalog" : "manual";
}


const VERSION_CURRENT_CATALOG = "plat-p2";

describe("copy edited before #1960 — the case of issue #1974", () => {


  const copy: Version[] = [
    { id: "v1", org: "org-aaa", nome: "playbook-x", criadaEm: "2026-08-05T10:00:00Z", forked: "plat-p1" },
    { id: "v2", org: "org-aaa", nome: "playbook-x", criadaEm: "2026-09-25T10:00:00Z", forked: null },
  ];
  const platform: Version[] = [
    { id: "plat-p1", org: null, nome: "playbook-x", criadaEm: "2026-08-01T10:00:00Z", forked: null },
    { id: "plat-p2", org: null, nome: "playbook-x", criadaEm: "2026-09-20T10:00:00Z", forked: null },
  ];
  const history = [...platform, ...copy];

  it("Without backfill the copy becomes 'manual' and never warns (it's the measured defect)", () => {
    const current = copy.at(-1)!;
    expect(source(current.forked)).toBe("manual");
    expect(temVersaoNovaNoCatalogo(current.forked, VERSION_CURRENT_CATALOG)).toBe(false);
  });

  it("with the backfill it gets the right link and starts notifying new version", () => {
    const after = rebuild(history);

    expect(after.get("v2")).toBe("plat-p1");
    expect(source(after.get("v2"))).toBe("catalog");
    expect(temVersaoNovaNoCatalogo(after.get("v2"), VERSION_CURRENT_CATALOG)).toBe(true);

    expect(after.get("v1")).toBe("plat-p1");
  });
});

describe("MANUAL copy — never came from the catalog", () => {
  const manual: Version[] = [
    { id: "m1", org: "org-bbb", nome: "criada-no-zip", criadaEm: "2026-09-24T10:00:00Z", forked: null },
  ];

  it("continues without link and continues without warning", () => {
    const after = rebuild(manual);
    expect(after.get("m1")).toBeNull();
    expect(source(after.get("m1"))).toBe("manual");
    expect(temVersaoNovaNoCatalogo(after.get("m1"), VERSION_CURRENT_CATALOG)).toBe(false);
  });
});

describe("the window is what separates missed editing from deliberate import", () => {
  it(".zip reimported BEFORE editor (#1484) becomes null", () => {


    const history: Version[] = [
      { id: "plat-p1", org: null, nome: "playbook-x", criadaEm: "2026-08-01T10:00:00Z", forked: null },
      { id: "z1", org: "org-eee", nome: "playbook-x", criadaEm: "2026-08-05T10:00:00Z", forked: "plat-p1" },
      { id: "z2", org: "org-eee", nome: "playbook-x", criadaEm: "2026-09-01T10:00:00Z", forked: null },
    ];
    const after = rebuild(history);
    expect(after.get("z2")).toBeNull();
    expect(source(after.get("z2"))).toBe("manual");
  });

  it(".zip reimported AFTER #1960 is not linked to the catalog", () => {


    const history: Version[] = [
      { id: "plat-p1", org: null, nome: "playbook-x", criadaEm: "2026-08-01T10:00:00Z", forked: null },
      { id: "x1", org: "org-ccc", nome: "playbook-x", criadaEm: "2026-08-06T10:00:00Z", forked: "plat-p1" },
      { id: "x2", org: "org-ccc", nome: "playbook-x", criadaEm: "2026-10-05T10:00:00Z", forked: null },
    ];
    const after = rebuild(history);
    expect(after.get("x2")).toBeNull();
    expect(source(after.get("x2"))).toBe("manual");
  });

  it("reinstallation in the catalog changes the origin of editions that come after", () => {
    const history: Version[] = [
      { id: "plat-p1", org: null, nome: "playbook-x", criadaEm: "2026-08-01T10:00:00Z", forked: null },
      { id: "plat-p2", org: null, nome: "playbook-x", criadaEm: "2026-09-20T10:00:00Z", forked: null },
      { id: "d1", org: "org-ddd", nome: "playbook-x", criadaEm: "2026-08-07T10:00:00Z", forked: "plat-p1" },
      { id: "d2", org: "org-ddd", nome: "playbook-x", criadaEm: "2026-09-25T10:00:00Z", forked: "plat-p2" },
      { id: "d3", org: "org-ddd", nome: "playbook-x", criadaEm: "2026-09-28T10:00:00Z", forked: null },
    ];
    const after = rebuild(history);
    expect(after.get("d2")).toBe("plat-p2");
    expect(after.get("d3")).toBe("plat-p2");
  });
});
