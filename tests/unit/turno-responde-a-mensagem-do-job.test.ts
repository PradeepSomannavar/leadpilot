import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { loadInboundBodyForJob } from "@/lib/agent-engine/agent/inbound-turn";
import type { Queryable } from "@/lib/agent-engine/queue/queue";

function pool(rows: { body: string | null }[]) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { db: { query } as unknown as Queryable, query };
}

describe("a linha canônica é lida pelo id do job", () => {
  it("recorta por organização, conversa, id E direção — nessa ordem de parâmetros", async () => {
    const { db, query } = pool([{ body: "Quero marcar com a Drª Mara." }]);
    const corpo = await loadInboundBodyForJob(db, {
      tenantId: "org-1",
      conversationId: "conv-1",
      inboundMessageId: "msg-1",
    });

    expect(corpo).toBe("Quero marcar com a Drª Mara.");
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toMatch(/organization_id\s*=\s*\$1/);
    expect(sql).toMatch(/conversation_id\s*=\s*\$2/);
    expect(sql).toMatch(/\bid\s*=\s*\$3/);
    expect(sql).toMatch(/direction\s*=\s*'inbound'/);
    expect(params).toEqual(["org-1", "conv-1", "msg-1"]);
  });

  it("linha que existe com corpo NULL é texto vazio, não ausência", async () => {
    const { db } = pool([{ body: null }]);
    await expect(
      loadInboundBodyForJob(db, { tenantId: "o", conversationId: "c", inboundMessageId: "m" }),
    ).resolves.toBe("");
  });

  it("sem linha nenhuma devolve null — e é isso que autoriza o fallback", async () => {
    const { db } = pool([]);
    await expect(
      loadInboundBodyForJob(db, { tenantId: "o", conversationId: "c", inboundMessageId: "m" }),
    ).resolves.toBeNull();
  });
});

const FONTE = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("fiação — o id sai do payload e chega ao sinal do turno", () => {
  it("o handler de inbound_turn repassa payload.inbound_message_id", () => {
    // Sem esta linha o campo volta a ser recebido e ignorado, que é exatamente o
    // estado da `main` antes deste conserto: nenhum teste de função pura muda de cor.
    expect(FONTE).toMatch(/inboundMessageId:\s*payload\.inbound_message_id/);
  });

  it("a mensagem que o turno RESPONDE é a linha canônica, não a última do histórico", () => {
    expect(FONTE).toMatch(
      /const mensagemDoJob =\s*currentInboundText \?\? latestInboundSignal\(/,
    );
  });

  it("a abertura recebe o texto canônico quando ele existe", () => {
    expect(FONTE).toMatch(/\.\.\.\(currentInboundText !== null \? \{ currentInboundText \} : \{\}\)/);
  });
});
