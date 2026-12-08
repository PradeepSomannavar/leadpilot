import { describe, expect, it } from "vitest";

import { summarizeKnowledgeBase } from "@/components/ai/StatusDaBase";

describe("resumirBase", () => {
  it("conta prontos, preparando e com erro — e ignora arquivados", () => {
    expect(
      summarizeKnowledgeBase([
        { status: "ready", last_index_status: "success" },
        { status: "ready", last_index_status: "indexando" },
        { status: "ready", last_index_status: "failed" },
        { status: "ready", last_index_status: "partial" },
        { status: "ready", last_index_status: null },
        { status: "archived", last_index_status: "failed" },
      ]),
    ).toEqual({ total: 5, prontos: 1, preparando: 1, comErro: 2 });
  });
});
