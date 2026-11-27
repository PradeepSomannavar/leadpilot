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
  it("a proposal stuck in sending for more than 5 minutes goes back to draft, without resending anything", async () => {
    const { admin } = fakeDb([{ id: "prop-1", organization_id: "org-1", status: "enviando" }]);
    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 1, organizations: 1 });
  });

  it("touches nothing when there is no stuck proposal", async () => {
    const { admin } = fakeDb([]);
    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 0, revertidas: 0, organizations: 0 });
  });

  it("groups by organization: two proposals of the same org produce ONE notice, not two", async () => {
    const { admin, avisos: notices } = fakeDb([
      { id: "prop-1", organization_id: "org-1", status: "enviando" },
      { id: "prop-2", organization_id: "org-1", status: "enviando" },
    ]);
    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 2, revertidas: 2, organizations: 1 });
    expect(notices.length).toBe(1);
  });

  it("race: the message was confirmed between the SELECT and the UPDATE — the .eq('status','enviando') lock protects, it does not revert", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando" }];
    const { admin, avisos: notices } = fakeDb(rows, () => {
      rows[0]!.status = "enviada"; // o ack chega ENTRE o SELECT e o UPDATE.
    });

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 0, organizations: 0 });
    expect(notices.length).toBe(0);
    expect(rows[0]!.status).toBe("enviada"); // continua enviada — não foi revertida.
  });

  it("a message still 'queued' (with no credential, the agent-engine reschedules): does not revert, it is not really stuck (I1)", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando", message_id: "msg-1" }];
    const { admin, avisos: notices } = fakeDb(rows, undefined, { "msg-1": "queued" });

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 0, organizations: 0 });
    expect(notices.length).toBe(0);
    expect(rows[0]!.status).toBe("enviando"); // continua tentando — não é presa de verdade.
  });

  it("a truly 'failed' message: reverts as usual", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando", message_id: "msg-1" }];
    const { admin, avisos: notices } = fakeDb(rows, undefined, { "msg-1": "failed" });

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 1, organizations: 1 });
    expect(notices.length).toBe(1);
    expect(rows[0]!.status).toBe("rascunho");
  });

  it("without message_id (the process died before sending): reverts as usual", async () => {
    const rows: FakeRow[] = [{ id: "prop-1", organization_id: "org-1", status: "enviando", message_id: null }];
    const { admin } = fakeDb(rows);

    const result = await recuperarPropostasTravadas(admin, new Date(), "req-1");
    expect(result).toEqual({ scanned: 1, revertidas: 1, organizations: 1 });
  });
});
