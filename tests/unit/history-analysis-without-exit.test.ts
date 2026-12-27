import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

describe("historical analysis has no way out", () => {
  it("the handler does not matter nor does it call channel, tools or before-send", () => {
    const source = read("lib/agent-engine/agent/history-analysis.ts");
    expect(source).not.toMatch(/from\s+["'][^"']*(?:channel-adapter|before-send)/);
    expect(source).not.toContain("send_message");
    expect(source).not.toContain("buildMcpTurnTools");
  });

  it("the worker explicitly registers the new kind", () => {
    const worker = read("workers/agent-worker/main.ts");
    expect(worker).toContain('handlers.set("history_analysis", createHistoryAnalysisHandler(turnDeps))');
  });

  it("migration and baseline maintain kind with mandatory contact", () => {
    for (const file of [
      "supabase/migrations/20261112071608_9350_historico_analisa_perfis_e_oportunidades.sql",
      "supabase/baseline.sql",
    ]) {
      const sql = read(file);
      expect(sql).toContain("'approved_reply','history_analysis'");
      expect(sql).toContain("job_queue_turn_needs_contact");
      expect(sql).toContain("fn_enqueue_historico_analise");
    }
  });
});
