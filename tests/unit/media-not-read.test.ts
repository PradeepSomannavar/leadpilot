import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { UNREAD_MARKER as MARCADOR_NAO_LIDA } from "@/workers/media-derive-worker";
import { KIND_LABEL, kindLabel } from "@/lib/ai/agent-inbox-copy";

describe("the marker the agent receives", () => {
  it("it's not an empty string — it's what distinguishes 'not read' from 'came empty'", () => {

    expect(MARCADOR_NAO_LIDA.trim().length).toBeGreaterThan(0);
  });

  it("is in Portuguese and says that there was a media", () => {


    expect(MARCADOR_NAO_LIDA.toLowerCase()).toContain("media");
    expect(MARCADOR_NAO_LIDA).not.toMatch(/[A-Z_]{6,}/);
  });

  it("does not promise the model something it cannot do", () => {
    expect(MARCADOR_NAO_LIDA.toLowerCase()).not.toMatch(/depois|em breve|analisar|vou /);
  });
});

describe("the warning the operator receives", () => {
  it("Kind has texts from people at Central", () => {

    const copy = (KIND_LABEL as Record<string, string>)["midia_nao_lida"];
    expect(copy).toBeDefined();
    expect(copy!.length).toBeGreaterThan(10);


    expect(kindLabel("midia_nao_lida")).toBe(copy);
  });

  it("the text describes what the CUSTOMER experienced, not the technical cause", () => {
    const copy = (KIND_LABEL as Record<string, string>)["midia_nao_lida"]!;
    expect(copy.toLowerCase()).toMatch(/photo|audio|image|media/);
    expect(copy.toLowerCase()).not.toMatch(/null|undefined|api|token|whisper/);
  });
});

describe("bank vocabulary accompanies", () => {
  it("the kind is in the baseline constraint", () => {
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const constraint = baseline.slice(
      baseline.lastIndexOf("add constraint agent_inbox_items_kind_check"),
    );
    expect(constraint.slice(0, 2000)).toContain("'midia_nao_lida'");
  });

  it("the severity that the worker writes is in the baseline constraint", () => {
    const source = readFileSync("workers/media-derive-worker.ts", "utf8");
    const excerpt = source.slice(source.indexOf('kind: "midia_nao_lida"'));
    const severityDoWorker = /severity:\s*"([a-z]+)"/.exec(excerpt)?.[1];
    expect(
      severityDoWorker,
      "não achei o `severity:` do aviso de mídia no worker — o instrumento perdeu o alvo",
    ).toBeDefined();

    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const check = /severity text not null default '[a-z]+' check \(severity in \(([^)]*)\)\)/.exec(
      baseline,
    );
    expect(check, "não achei o CHECK de severity no baseline — instrumento cego").not.toBeNull();
    const accepted = [...(check?.[1] ?? "").matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect(accepted.length, "a lista de severities veio vazia — instrumento cego").toBeGreaterThan(
      1,
    );
    expect(
      accepted,
      `o worker grava severity="${severityDoWorker}", que o banco recusa — o aviso nunca abre`,
    ).toContain(severityDoWorker);
  });

  it("the worker CHECKS the return of the warning insert — and only 23505 is a normal outcome", () => {
    const source = readFileSync("workers/media-derive-worker.ts", "utf8");
    const excerpt = source.slice(source.indexOf('kind: "midia_nao_lida"'));
    expect(excerpt.slice(0, 2000), "o retorno do insert deixou de ser conferido").toMatch(
      /if \(error/,
    );
    expect(
      excerpt.slice(0, 2000),
      "o 23505 deixou de ser isentado — ou a isenção sumiu, ou o código mudou de número",
    ).toMatch(/error\.code !== "23505"/);
  });

  it("the constraint is rebuilt only once in the baseline", () => {


    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const incidents = baseline.split("add constraint agent_inbox_items_kind_check").length - 1;
    expect(incidents).toBe(1);
  });

  it("the warning is unique per open organization — in the chain AND in the baseline (issue #880)", () => {
    const migrations = readdirSync("supabase/migrations").filter((f) => /_0527_/.test(f));
    expect(migrations.length, "a migration da 0527 não está no lugar").toBe(1);
    const migration = readFileSync(`supabase/migrations/${migrations[0]}`, "utf8");
    const baseline = readFileSync("supabase/baseline.sql", "utf8");

    const index =
      /create unique index if not exists (\w+)\s+on public\.agent_inbox_items \(([^)]*)\)\s+where ([^;]*);/.exec(
        migration,
      );
    expect(index, "não achei o índice parcial na migration — instrumento cego").not.toBeNull();
    expect(index![2]!.replace(/\s+/g, " ").trim()).toBe("organization_id, kind");
    expect(index![3]!.replace(/\s+/g, " ").trim()).toBe(
      "status = 'open' and kind = 'midia_nao_lida'",
    );
    expect(baseline, "o índice não chegou ao baseline — o self-host não recebe").toContain(
      index![1]!,
    );

    expect(baseline).toContain(index![0]!.trim());
  });
});
