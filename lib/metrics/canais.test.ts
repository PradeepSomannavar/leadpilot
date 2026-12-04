import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { montarLinhas, rotuloCanal, totalDeConversas, type LinhaCanalBruta } from "./canais";

function row(partial: Partial<LinhaCanalBruta>): LinhaCanalBruta {
  return {
    channel_session_id: "11111111-1111-4111-8111-111111111111",
    channel_name: "11 99999-0001",
    channel: "whatsapp",
    is_archived: false,
    conversations_handled: 1,
    avg_first_response_seconds: null,
    sem_resposta: 0,
    ...partial,
  };
}


function sqlOfMigration(): string {
  const dir = join(process.cwd(), "supabase", "migrations");
  const files = readdirSync(dir).filter((a) => /^.*_0590_.*\.sql$/.test(a));
  expect(files, "migration 0590 não encontrada em supabase/migrations").toHaveLength(1);
  const name = files[0];
  if (!name) throw new Error("migration 0590 não encontrada em supabase/migrations");
  return readFileSync(join(dir, name), "utf8");
}

describe("the row by channel", () => {
  it("2 channels with 3 conversas somam 3 — nada of total engolido (critério 1)", () => {
    const rows = montarLinhas([
      row({
        channel_session_id: "aaaaaaaa-0000-4000-8000-000000000001",
        channel_name: "11 99999-0001",
        conversations_handled: 2,
        avg_first_response_seconds: 120,
        sem_resposta: 1,
      }),
      row({
        channel_session_id: "bbbbbbbb-0000-4000-8000-000000000002",
        channel_name: "22 99999-0002",
        conversations_handled: 1,
        avg_first_response_seconds: 60,
        sem_resposta: 0,
      }),
    ]);

    expect(rows).toHaveLength(2);
    expect(totalDeConversas(rows)).toBe(3);
    // Cada linha guarda a SUA conta: o total é soma, nunca um número próprio.
    expect(rows.map((l) => l.conversations_handled)).toEqual([2, 1]);
    expect(rows.map((l) => l.sem_resposta)).toEqual([1, 0]);
  });

  it("méday nãthe medida chega how null and vira traçthe in the tela — null ≠ 0 (critério 5)", () => {
    const [onlyLeak] = montarLinhas([
      row({ conversations_handled: 3, avg_first_response_seconds: null, sem_resposta: 3 }),
    ]);
    expect(onlyLeak?.avg_first_response_seconds).toBeNull();
    expect(onlyLeak?.avg_first_response_seconds).not.toBe(0);
    // O vazamento continua visível à parte, sem tocar na média (critério 3).
    expect(onlyLeak?.sem_resposta).toBe(3);
  });

  it("channel arquivado aparece, marcado — the conversation existiu", () => {
    const rows = montarLinhas([row({ is_archived: true, conversations_handled: 4 })]);
    expect(rows[0]?.is_archived).toBe(true);
  });

  it("ordena by volume and desempata by the id; name vazio vira ausente", () => {
    const rows = montarLinhas([
      row({ channel_session_id: "zzzz", channel_name: "  ", conversations_handled: 1 }),
      row({ channel_session_id: "aaaa", conversations_handled: 5 }),
      row({ channel_session_id: "mmmm", conversations_handled: 5 }),
    ]);
    expect(rows.map((l) => l.channel_session_id)).toEqual(["aaaa", "mmmm", "zzzz"]);
    const withoutName = rows.find((l) => l.channel_session_id === "zzzz");
    expect(withoutName?.channel_name).toBeNull();

    expect(withoutName && rotuloCanal(withoutName, (text) => text)).toBe("Channel zzzz");
  });

  it("without row none the quadro é vazio, nãthe é zero fingindo mediçãthe", () => {
    expect(montarLinhas([])).toEqual([]);
    expect(montarLinhas(null)).toEqual([]);
    expect(totalDeConversas([])).toBe(0);
  });
});

describe("the RPC of the migration 0590 — the régua of the irmã (0037)", () => {
  const sql = sqlOfMigration();

  it("agrupa by channel_session_id and NEVER by atendente (prova of sabotagem)", () => {
    expect(sql).toContain("group by c.channel_session_id");
    expect(sql).not.toContain("group by c.assigned_to_user_id");
  });

  it("the 1ª resposta é HUMANA: the bot stays of fora", () => {
    expect(sql).toContain("m.direction = 'outbound' and m.sent_by_user_id is not null");
  });

  it("conversation iniciada by the atendente (t1 <= t0) é descartada, igual à original", () => {
    expect(sql).toContain("c.first_human_out > c.first_in");
  });

  it("the vazamento conta À PARTE and NEVER enters in the cálculo of the méday", () => {
    // O vazamento é um count próprio, ancorado em "nunca teve resposta humana"…
    expect(sql).toMatch(
      /count\(\*\) filter \([\s\S]{0,200}c\.first_human_out is null[\s\S]{0,60}\) as sem_resposta/,
    );

    expect(sql).toMatch(
      /avg\(extract\(epoch from \(c\.first_human_out - c\.first_in\)\)\) filter \(\s*where c\.first_in is not null\s*and c\.first_human_out is not null/,
    );
  });

  it("the janela é semiaberta and each medida corta in the its coluna", () => {
    expect(sql).toContain("c.assigned_at >= p_from and c.assigned_at < p_to");
    expect(sql).toContain("c.first_human_out >= p_from and c.first_human_out < p_to");
  });

  it("é SECURITY INVOKER: the RLS é the portãthe, nãthe the checagem paralela", () => {
    expect(sql).toContain("language sql stable");
    expect(sql).not.toMatch(/security\s+definer/i);
    expect(sql).toContain("c.organization_id = p_org");
  });
});
