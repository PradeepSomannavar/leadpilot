import { describe, expect, it } from "vitest";

import type { Lead } from "@/lib/types/leads";

import { anexarTarefasAosNegocios, type LinhaDaTarefaNoQuadro } from "./tarefas-no-quadro";

const NOW = new Date("2026-10-11T12:00:00-03:00");
const YESTERDAY = "2026-10-10T09:00:00-03:00";
const TOMORROW = "2026-10-12T09:00:00-03:00";

const lead = (id: string): Lead => ({ id }) as Lead;

const task = (
  lead_id: string | null,
  rest: Partial<LinhaDaTarefaNoQuadro> = {},
): LinhaDaTarefaNoQuadro => ({ lead_id, due_date: null, status: "pending", ...rest });

describe("anexarTarefasAosNegocios — card task badge", () => {
  it("⭐ counts open tasks and overdue tasks among them", () => {
    const [deal] = anexarTarefasAosNegocios(
      [lead("l1")],
      [
        task("l1", { due_date: YESTERDAY }),
        task("l1", { due_date: TOMORROW, status: "in_progress" }),
        task("l1"),
      ],
      NOW,
    );

    expect(deal?.tarefas).toEqual({ abertas: 3, atrasadas: 1 });
  });

  it("closed tasks do not count: neither completed nor overdue canceled tasks", () => {
    const [deal] = anexarTarefasAosNegocios(
      [lead("l1")],
      [
        task("l1", { due_date: TOMORROW }),
        task("l1", { due_date: YESTERDAY, status: "done" }),
        task("l1", { due_date: YESTERDAY, status: "cancelled" }),
      ],
      NOW,
    );

    expect(deal?.tarefas).toEqual({ abertas: 1, atrasadas: 0 });
  });

  it("deal with only closed tasks gets no zero badge", () => {
    const [deal] = anexarTarefasAosNegocios(
      [lead("l1")],
      [task("l1", { status: "done" })],
      NOW,
    );

    expect(deal).not.toHaveProperty("tarefas");
  });

  it("each deal counts only ITS tasks; standalone tasks enter no card", () => {
    const deals = anexarTarefasAosNegocios(
      [lead("l1"), lead("l2"), lead("l3")],
      [task("l1"), task("l2", { due_date: YESTERDAY }), task("l2"), task(null)],
      NOW,
    );

    expect(deals.map((n) => n.tarefas)).toEqual([
      { abertas: 1, atrasadas: 0 },
      { abertas: 2, atrasadas: 1 },
      undefined,
    ]);
  });

  it("no rows returns SAME list: board does not recreate objects unnecessarily", () => {
    const leads = [lead("l1")];
    expect(anexarTarefasAosNegocios(leads, [], NOW)).toBe(leads);
  });
});
