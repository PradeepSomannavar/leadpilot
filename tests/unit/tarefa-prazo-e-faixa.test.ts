import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  groupByDueDate,
  calculateDueDateUrgency,
  localDueDate,
  isOverdue,
  isClosed,
  dueDateBucket,
  nextStatusOnToggle,
  type Task,
} from "@/lib/tarefas/tipos";


const NOW = new Date(2026, 8, 2, 10, 0, 0);

function task(p: Partial<Task>): Task {
  return {
    id: "t",
    organization_id: "o",
    title: "t",
    description: null,
    due_date: null,
    priority: "medium",
    status: "pending",
    lead_id: null,
    contact_id: null,
    demanda_id: null,
    assigned_to: null,
    created_by: null,

    recurrence: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...p,
  };
}


function local(year: number, month: number, day: number, hour = 9, min = 0): string {
  return new Date(year, month - 1, day, hour, min, 0).toISOString();
}

describe("task deadline", () => {
  it("no deadline is never late — the column is nullable on purpose", () => {
    expect(isOverdue(task({ due_date: null }), NOW)).toBe(false);
    expect(dueDateBucket(task({ due_date: null }), NOW)).toBe("sem_prazo");
  });

  it("deadline expired and still open is late", () => {
    expect(isOverdue(task({ due_date: local(2026, 9, 1) }), NOW)).toBe(true);
  });

  it("closed does not delay, even after the deadline has passed", () => {


    for (const status of ["done", "cancelled"] as const) {
      expect(isOverdue(task({ due_date: local(2026, 9, 1), status }), NOW)).toBe(false);
      expect(dueDateBucket(task({ due_date: local(2026, 9, 1), status }), NOW)).toBe("encerrada");
    }
  });

  it("earlier today is STILL today, not 'late' — the track is from the DAY", () => {

    expect(isOverdue(task({ due_date: local(2026, 9, 2, 8) }), NOW)).toBe(true);


    expect(dueDateBucket(task({ due_date: local(2026, 9, 2, 8) }), NOW)).toBe("hoje");
  });

  it("tracks cover the week and beyond", () => {
    expect(dueDateBucket(task({ due_date: local(2026, 9, 4) }), NOW)).toBe("esta_semana");
    expect(dueDateBucket(task({ due_date: local(2026, 9, 8) }), NOW)).toBe("esta_semana");
    expect(dueDateBucket(task({ due_date: local(2026, 9, 30) }), NOW)).toBe("mais_tarde");
  });

  it("the grouping comes out in the screen order and does not return an empty group", () => {
    const groups = groupByDueDate(
      [
        task({ id: "a", due_date: local(2026, 9, 30) }),
        task({ id: "b", due_date: local(2026, 9, 1) }),
        task({ id: "c", due_date: local(2026, 9, 2, 15) }),
      ],
      NOW,
    );
    expect(groups.map((g) => g.faixa)).toEqual(["atrasada", "hoje", "mais_tarde"]);
    expect(groups.flatMap((g) => g.tarefas.map((t) => t.id))).toEqual(["b", "c", "a"]);
  });
});

describe("the day on the calendar is the day of WHO LOOKS", () => {
  const timezoneOriginal = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/Sao_Paulo";
  });
  afterAll(() => {
    if (timezoneOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = timezoneOriginal;
  });

  it("deadline at night does not jump to the next day", () => {
    const iso = local(2026, 12, 31, 21);
    expect(localDueDate(iso)).toBe("2026-12-31");
    expect(localDueDate(iso)).not.toBe(iso.slice(0, 10));
  });

  it("morning deadline also matches the day itself", () => {
    expect(localDueDate(local(2026, 3, 5, 9))).toBe("2026-03-05");
  });
});

describe("toggle list box (#2549)", () => {
  it("canceled reopens to pending — NEVER to completed", () => {


    expect(nextStatusOnToggle("cancelled")).toBe("pending");
    expect(nextStatusOnToggle("cancelled")).not.toBe("done");
  });

  it("completed reopens to pending — the case that already worked", () => {
    expect(nextStatusOnToggle("done")).toBe("pending");
  });

  it("what still requires action becomes completed", () => {
    expect(nextStatusOnToggle("pending")).toBe("done");
    expect(nextStatusOnToggle("in_progress")).toBe("done");
  });

  it("the cashier and the customer share the SAME rule of what is closed", () => {


    for (const status of ["pending", "in_progress", "done", "cancelled"] as const) {
      const next = nextStatusOnToggle(status);
      const reabriu = next === "pending";
      expect(reabriu).toBe(isClosed({ status }));
    }
  });
});

describe("Preventative beacon of deadlines (calculateDeadlineUrgency)", () => {
  it("without deadline or closed returns 'normal'", () => {
    expect(calculateDueDateUrgency(task({ due_date: null }), NOW)).toBe("normal");
    expect(calculateDueDateUrgency(task({ due_date: local(2026, 9, 1, 10), status: "done" }), NOW)).toBe("normal");
    expect(calculateDueDateUrgency(task({ due_date: local(2026, 9, 1, 10), status: "cancelled" }), NOW)).toBe("normal");
  });

  it("expired deadline returns 'late'", () => {
    expect(calculateDueDateUrgency(task({ due_date: local(2026, 9, 1, 10) }), NOW)).toBe("atrasada");
  });

  it("deadline within 24 business hours returns 'win_today'", () => {

    expect(calculateDueDateUrgency(task({ due_date: local(2026, 9, 2, 18) }), NOW)).toBe("vence_hoje");
  });

  it("period between 24h and 48 working hours returns 'atencao_48h'", () => {

    expect(calculateDueDateUrgency(task({ due_date: local(2026, 9, 3, 18) }), NOW)).toBe("atencao_48h");
  });

  it("deadline beyond 48 business hours returns 'normal'", () => {

    expect(calculateDueDateUrgency(task({ due_date: local(2026, 9, 7, 10) }), NOW)).toBe("normal");
  });

  it("weekend protection: Friday afternoon warning for Monday morning", () => {

    const friday16H = new Date(2026, 8, 4, 16, 0, 0);

    const second10H = local(2026, 9, 7, 10, 0);


    expect(
      calculateDueDateUrgency(task({ due_date: second10H }), friday16H, { diasUteis: [1, 2, 3, 4, 5] }),
    ).toBe("vence_hoje");


    expect(
      calculateDueDateUrgency(task({ due_date: second10H }), friday16H, { diasUteis: [1, 2, 3, 4, 5, 6] }),
    ).toBe("atencao_48h");
  });
});
