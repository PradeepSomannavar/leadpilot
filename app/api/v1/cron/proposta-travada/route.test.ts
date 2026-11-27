import { describe, expect, it } from "vitest";

import { recuperarPropostasTravadas } from "./route";

interface FakeRow {
  id: string;
  organization_id: string;
  status: string;
  message_id?: string | null;
}

function fakeDb(rows: FakeRow[], afterSelect?: () => void, messagesById: Record<string, string> = {}) {
  const notices: Array<{ organization_id: string }> = [];
  const admin = {
    from: (table: string) => {
      if (table === "messages") {
        return {
          select: () => ({
            in: async (_c: string, ids: string[]) => ({
              data: ids.filter((id) => id in messagesById).map((id) => ({ id, status: messagesById[id] })),
              error: null,
            }),
          }),
        };
      }
      if (table === "crm_proposals") {
        return {
          select: () => ({
            eq: (_c: string, _v: string) => ({
              lt: () => ({
                limit: async () => {
                  const snapshot = rows
                    .filter((l) => l.status === "enviando")
                    .map((l) => ({ id: l.id, organization_id: l.organization_id, message_id: l.message_id ?? null }));
                  afterSelect?.();
                  return { data: snapshot, error: null };
                },
              }),
            }),
          }),
          update: (_data: unknown) => ({
            in: (_c: string, ids: string[]) => ({
              eq: (field: string, value: string) => ({
                select: async () => {
                  if (field !== "status" || value !== "enviando") throw new Error("UPDATE sem a trava .eq('status','enviando')");
                  const targets = rows.filter((l) => ids.includes(l.id) && l.status === "enviando");
                  for (const l of targets) l.status = "rascunho";
                  return { data: targets.map((l) => ({ id: l.id })), error: null };
                },
              }),
            }),
          }),
        };
      }
      if (table === "agent_inbox_items") {
        return { insert: async (row: { organization_id: string }) => { notices.push(row); return { error: null }; } };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };
  return { admin: admin as never, avisos: notices, linhas: rows };
}

describe("recuperarPropostasTravadas", () => {
  it("volta a rascunho proposta presa em enviando ha mais de 5 minutos, sem reenviar nada", async () => {
    const { admin } = fakeDb([{ id: "prop-1", organization_id: "org-1", status: "enviando" }]);
    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 1, organizations: 1 });
  });

  it("nao mexe em nada quando nao ha proposta presa", async () => {
    const { admin } = fakeDb([]);
    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 0, revertidas: 0, organizations: 0 });
  });

  it("agrupa por organizacao: duas propostas da mesma org geram UM aviso, nao dois", async () => {
    const { admin, avisos: notices } = fakeDb([
      { id: "prop-1", organization_id: "org-1", status: "enviando" },
      { id: "prop-2", organization_id: "org-1", status: "enviando" },
    ]);
    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 2, revertidas: 2, organizations: 1 });
    expect(notices.length).toBe(1);
  });

  it("corrida: a mensagem confirmou entre o SELECT e o UPDATE — a trava .eq('status','enviando') protege, não reverte", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando" }];
    const { admin, avisos: notices } = fakeDb(rows, () => {
      rows[0]!.status = "enviada"; // o ack chega ENTRE o SELECT e o UPDATE.
    });

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 0, organizations: 0 });
    expect(notices.length).toBe(0);
    expect(rows[0]!.status).toBe("enviada"); // continua enviada — não foi revertida.
  });

  it("mensagem ainda 'queued' (sem credencial, o agent-engine reagenda): nao reverte, nao e' presa de verdade (I1)", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando", message_id: "msg-1" }];
    const { admin, avisos: notices } = fakeDb(rows, undefined, { "msg-1": "queued" });

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 0, organizations: 0 });
    expect(notices.length).toBe(0);
    expect(rows[0]!.status).toBe("enviando"); // continua tentando — não é presa de verdade.
  });

  it("mensagem 'failed' de verdade: reverte normalmente", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando", message_id: "msg-1" }];
    const { admin, avisos: notices } = fakeDb(rows, undefined, { "msg-1": "failed" });

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 1, organizations: 1 });
    expect(notices.length).toBe(1);
    expect(rows[0]!.status).toBe("rascunho");
  });

  it("sem message_id (processo morreu antes de enviar): reverte normalmente", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando", message_id: null }];
    const { admin } = fakeDb(rows);

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 1, organizations: 1 });
  });
});
