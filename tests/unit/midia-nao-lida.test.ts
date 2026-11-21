import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { MARCADOR_NAO_LIDA } from "@/workers/media-derive-worker";
import { KIND_LABEL, kindLabel } from "@/lib/ai/agent-inbox-copy";

describe("o marcador que o agente recebe", () => {
  it("não é string vazia — é o que distingue 'não li' de 'veio vazio'", () => {
    // A regressão a temer é alguém "simplificar" isto de volta para "".
    expect(MARCADOR_NAO_LIDA.trim().length).toBeGreaterThan(0);
  });

  it("está em português e diz que houve uma mídia", () => {
    // O texto entra no contexto do modelo. Um marcador técnico
    // (`[MEDIA_UNREADABLE]`) faria o agente ecoar jargão ao cliente.
    expect(MARCADOR_NAO_LIDA.toLowerCase()).toContain("media");
    expect(MARCADOR_NAO_LIDA).not.toMatch(/[A-Z_]{6,}/);
  });

  it("não promete ao modelo algo que ele não pode fazer", () => {
    expect(MARCADOR_NAO_LIDA.toLowerCase()).not.toMatch(/depois|em breve|analisar|vou /);
  });
});

describe("o aviso que o operador recebe", () => {
  it("o kind tem texto de gente na Central", () => {
    // Sem entrada aqui, o item apareceria na Central com o identificador cru.
    const copy = (KIND_LABEL as Record<string, string>)["midia_nao_lida"];
    expect(copy).toBeDefined();
    expect(copy!.length).toBeGreaterThan(10);
    // E o helper precisa devolvê-lo — KIND_LABEL preenchido com um kindLabel()
    // que não o consulta seria a mesma tela crua, com o mapa certo ao lado.
    expect(kindLabel("midia_nao_lida")).toBe(copy);
  });

  it("o texto descreve o que o CLIENTE viveu, não a causa técnica", () => {
    const copy = (KIND_LABEL as Record<string, string>)["midia_nao_lida"]!;
    expect(copy.toLowerCase()).toMatch(/photo|audio|image|media/);
    expect(copy.toLowerCase()).not.toMatch(/null|undefined|api|token|whisper/);
  });
});

describe("o vocabulário do banco acompanha", () => {
  it("o kind está na constraint do baseline", () => {
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const constraint = baseline.slice(
      baseline.lastIndexOf("add constraint agent_inbox_items_kind_check"),
    );
    expect(constraint.slice(0, 2000)).toContain("'midia_nao_lida'");
  });

  it("o severity que o worker escreve está na constraint do baseline", () => {
    const fonte = readFileSync("workers/media-derive-worker.ts", "utf8");
    const trecho = fonte.slice(fonte.indexOf('kind: "midia_nao_lida"'));
    const severityDoWorker = /severity:\s*"([a-z]+)"/.exec(trecho)?.[1];
    expect(
      severityDoWorker,
      "não achei o `severity:` do aviso de mídia no worker — o instrumento perdeu o alvo",
    ).toBeDefined();

    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const check = /severity text not null default '[a-z]+' check \(severity in \(([^)]*)\)\)/.exec(
      baseline,
    );
    expect(check, "não achei o CHECK de severity no baseline — instrumento cego").not.toBeNull();
    const aceitos = [...(check?.[1] ?? "").matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect(aceitos.length, "a lista de severities veio vazia — instrumento cego").toBeGreaterThan(
      1,
    );
    expect(
      aceitos,
      `o worker grava severity="${severityDoWorker}", que o banco recusa — o aviso nunca abre`,
    ).toContain(severityDoWorker);
  });

  it("o worker CONFERE o retorno do insert do aviso — e só o 23505 é desfecho normal", () => {
    const fonte = readFileSync("workers/media-derive-worker.ts", "utf8");
    const trecho = fonte.slice(fonte.indexOf('kind: "midia_nao_lida"'));
    expect(trecho.slice(0, 2000), "o retorno do insert deixou de ser conferido").toMatch(
      /if \(error/,
    );
    expect(
      trecho.slice(0, 2000),
      "o 23505 deixou de ser isentado — ou a isenção sumiu, ou o código mudou de número",
    ).toMatch(/error\.code !== "23505"/);
  });

  it("a constraint é reconstruída UMA vez só no baseline", () => {
    // A lição da issue #159: reconstruir a mesma constraint em N blocos faz o
    // último vencer e os valores dos anteriores sumirem sem ninguém notar.
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const ocorrencias = baseline.split("add constraint agent_inbox_items_kind_check").length - 1;
    expect(ocorrencias).toBe(1);
  });

  it("o aviso é único por organização aberta — na cadeia E no baseline (issue #880)", () => {
    const migracoes = readdirSync("supabase/migrations").filter((f) => /_0527_/.test(f));
    expect(migracoes.length, "a migration da 0527 não está no lugar").toBe(1);
    const migracao = readFileSync(`supabase/migrations/${migracoes[0]}`, "utf8");
    const baseline = readFileSync("supabase/baseline.sql", "utf8");

    const indice =
      /create unique index if not exists (\w+)\s+on public\.agent_inbox_items \(([^)]*)\)\s+where ([^;]*);/.exec(
        migracao,
      );
    expect(indice, "não achei o índice parcial na migration — instrumento cego").not.toBeNull();
    expect(indice![2]!.replace(/\s+/g, " ").trim()).toBe("organization_id, kind");
    expect(indice![3]!.replace(/\s+/g, " ").trim()).toBe(
      "status = 'open' and kind = 'midia_nao_lida'",
    );
    expect(baseline, "o índice não chegou ao baseline — o self-host não recebe").toContain(
      indice![1]!,
    );
    // E o bloco do baseline é o MESMO texto (o `install.sh` aplica só ele).
    expect(baseline).toContain(indice![0]!.trim());
  });
});
