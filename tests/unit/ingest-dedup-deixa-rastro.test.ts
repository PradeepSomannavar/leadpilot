import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { logger } from "@/lib/logger";


function handlesInsert(
  insertErr: { code: string; message: string } | null,
  ctx: { organization_id: string; conversation_id: string; external_id: string },
): "erro" | "dedup" | "seguiu" {
  if (insertErr && insertErr.code !== "23505") {
    console.error("[waha.ingest] message insert failed", insertErr.message);
    return "erro";
  }
  if (insertErr?.code === "23505") {
    logger.info("waha.ingest: inbound ja ingerido, dedup por external_id", {
      organization_id: ctx.organization_id,
      conversation_id: ctx.conversation_id,
      external_id: ctx.external_id,
      direcao: "inbound",
    });
    return "dedup";
  }
  return "seguiu";
}

const CTX = { organization_id: "org-1", conversation_id: "conv-1", external_id: "wamid.X" };

describe("ingest dedup leaves trace", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(logger, "info").mockImplementation(() => {});
  });
  afterEach(() => info.mockRestore());

  it("repeated message becomes dedup COM record, and the record identifies which", () => {
    const r = handlesInsert({ code: "23505", message: "duplicate key" }, CTX);

    expect(r).toBe("dedup");
    expect(info).toHaveBeenCalledOnce();


    const [, fields] = info.mock.calls[0] as [string, Record<string, unknown>];
    expect(fields.external_id).toBe("wamid.X");
    expect(fields.conversation_id).toBe("conv-1");
  });

  it("new message does NOT generate dedup record (log that always speaks is ignored)", () => {
    expect(handlesInsert(null, CTX)).toBe("seguiu");
    expect(info).not.toHaveBeenCalled();
  });

  it("real error remains an error, it does not become a dedup", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(handlesInsert({ code: "42P01", message: "relation does not exist" }, CTX)).toBe("erro");
    expect(info, "falha de infra não pode se disfarçar de dedup").not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("the real INGEST is not muted in dedup (anchor in the source)", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/waha/ingest.ts"),
      "utf8",
    );
    const excerpts = source.split('if (insertErr?.code === "23505")');

    expect(excerpts.length, "esperado 2 caminhos de dedup no ingest").toBe(3);
    for (const t of excerpts.slice(1)) {


      const block = t.slice(0, 1200);
      expect(block, "caminho de dedup sem registro volta a ser invisível").toMatch(
        /logger\.info\(/,
      );
      expect(block, "registro sem external_id não responde QUAL mensagem").toMatch(
        /external_id/,
      );
    }
  });

  it("dedup inbound reaccelerates the follow-up pipeline (anchor in the source)", () => {
    const source = readFileSync(join(process.cwd(), "lib/waha/ingest.ts"), "utf8");
    const inbound = source.split('if (insertErr?.code === "23505")')[1] ?? "";
    expect(inbound.slice(0, 2000), "reentrega WAHA tem que destravar match_reply").toMatch(
      /acelerarPipelineDeEventos/,
    );
  });
});
