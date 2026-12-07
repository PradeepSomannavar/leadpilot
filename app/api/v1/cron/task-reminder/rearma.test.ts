import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { defaultReminderPreference } from "@/lib/tarefas/preferencia-de-lembrete";
import {
  centralNotice,
  alreadyNotifiedKeys,
  noticeKey,
  roundReminders,
  taskReminderTiming,
  savedNoticeTiming,
  occasionDeadline,
  type SavedNotice,
  type TaskReminderRow,
} from "./route";

const NOW = new Date("2026-10-28T15:00:00.000Z");
const MIN = 60_000;

const DUE_TODAY = "2026-10-28T15:30:00Z";
const DUE_TOMORROW = "2026-10-29T15:30:00Z";

function pref(override: Partial<ReturnType<typeof defaultReminderPreference>> = {}) {
  return { ...defaultReminderPreference(), ...override };
}

function task(override: Partial<TaskReminderRow> = {}): TaskReminderRow {
  return {
    id: "tarefa-1",
    organization_id: "org-1",
    assigned_to: "A",
    due_date: DUE_TODAY,
    status: "pending",
    title: "Retornar ao cliente",
    ...override,
  };
}

const TEAM = new Set(["org-1:A", "org-1:B"]);
const NO_PREFERENCE = new Map();

function storedNotice(t: TaskReminderRow, category: "task_due" | "task_overdue" = "task_due"): SavedNotice {
  const row = centralNotice({ tarefa: t, categoria: category });
  return {
    kind: row.kind,
    ref_id: row.ref_id,
    para_user_id: row.para_user_id,
    task_reminder_due_at: row.task_reminder_due_at,
  };
}

function run(tasks: TaskReminderRow[], jaAvisados: ReadonlySet<string>) {
  return roundReminders({ tarefas: tasks, preferencias: NO_PREFERENCE, membrosAtivos: TEAM, jaAvisados }, NOW);
}

describe("#3639 — changing the assignee re-arms the reminder for whoever took over", () => {
  const noticeForA = alreadyNotifiedKeys([storedNotice(task({ assigned_to: "A" }))]);

  it("the NEW assignee receives on time, and the PREVIOUS one is not notified again", () => {
    const r = run([task({ assigned_to: "B" })], noticeForA);
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_due");
    expect(r.map((d) => d.tarefa.assigned_to)).toEqual(["B"]);
    expect(centralNotice(r[0]!)).toMatchObject({ para_user_id: "B", ref_id: "tarefa-1" });
  });

  it("CONTROL: with no assignee change, the repeated run does not duplicate", () => {
    const notice = alreadyNotifiedKeys([storedNotice(task({ assigned_to: "A" }))]);
    expect(run([task({ assigned_to: "A" })], notice)).toEqual([]);
  });

  it("CONTROL: going back to the previous assignee finds the old occasion again and does not repeat", () => {
    // A→B (notice for B written) and back to A: A's occasion already existed.
    // The rearm is for a NEW situation, not for every edit of the task.
    const notices = alreadyNotifiedKeys([
      storedNotice(task({ assigned_to: "A" })),
      storedNotice(task({ assigned_to: "B" })),
    ]);
    expect(run([task({ assigned_to: "A" })], notices)).toEqual([]);
  });
});

describe("#3639 — postponing the deadline re-arms the new lead time", () => {
  const todayNotice = alreadyNotifiedKeys([storedNotice(task())]);

  it("the postponed deadline has a new lead-time occasion", () => {
    const tomorrowInWindow = new Date("2026-10-29T15:00:00.000Z");
    const r = roundReminders(
      {
        tarefas: [task({ due_date: DUE_TOMORROW })],
        preferencias: NO_PREFERENCE,
        membrosAtivos: TEAM,
        jaAvisados: todayNotice,
      },
      tomorrowInWindow,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_due");
    expect(centralNotice(r[0]!).task_reminder_due_at).toBe(new Date(DUE_TOMORROW).toISOString());
  });

  it("the window still holds: postponing to tomorrow does NOT notify today", () => {
    // The rearm can't become "always notify": the person's lead time is the
    // ruler, and the new deadline is still 24h away.
    expect(run([task({ due_date: DUE_TOMORROW })], todayNotice)).toEqual([]);
  });

  it("CONTROL: the same deadline, again, does not duplicate — #2529's idempotency still stands", () => {
    expect(run([task()], todayNotice)).toEqual([]);
  });

  it("CONTROL: the lock is per CATEGORY — the lead-time notice does not swallow the overdue one", () => {
    const overdue = task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() });
    const r = roundReminders(
      {
        tarefas: [overdue],
        preferencias: new Map([["A", pref({ task_overdue: true })]]),
        membrosAtivos: TEAM,
        jaAvisados: alreadyNotifiedKeys([storedNotice(task({ due_date: overdue.due_date }), "task_due")]),
      },
      NOW,
    );
    expect(r.map((d) => d.categoria)).toEqual(["task_overdue"]);
  });
});

describe("#3639 — the occasion key is a single one, on both sides of the lock", () => {
  it("round trip: what the write stores is what the read recognizes", () => {
    // The silent defect of this design would be the write and the read
    // disagreeing: the run would resend forever (or never notify again).
    const t = task({ assigned_to: "B" });
    const row = storedNotice(t);
    const savedOccasion = savedNoticeTiming(row);
    expect(savedOccasion).not.toBeNull();
    expect(noticeKey(savedOccasion!)).toBe(noticeKey(taskReminderTiming(t, "task_due")));
  });

  it("the SAME instant written two ways is the SAME occasion", () => {
    expect(occasionDeadline("2026-10-28T15:30:00+00:00")).toBe(occasionDeadline("2026-10-28T15:30:00Z"));
    const withOffset = task({ due_date: "2026-10-28T15:30:00+00:00" });
    const stored = alreadyNotifiedKeys([storedNotice(task({ due_date: "2026-10-28T15:30:00Z" }))]);
    expect(run([withOffset], stored)).toEqual([]);
  });

  it("a different assignee is a different occasion; a different deadline too", () => {
    const base = taskReminderTiming(task(), "task_due");
    expect(noticeKey(taskReminderTiming(task({ assigned_to: "B" }), "task_due"))).not.toBe(noticeKey(base));
    expect(noticeKey(taskReminderTiming(task({ due_date: DUE_TOMORROW }), "task_due"))).not.toBe(noticeKey(base));
    expect(noticeKey(taskReminderTiming(task(), "task_overdue"))).not.toBe(noticeKey(base));
  });

  it("a notice without a task (null ref_id) does not enter the lock — there is no occasion to compare", () => {
    expect(savedNoticeTiming({ kind: "task_due", ref_id: null, para_user_id: "A", task_reminder_due_at: null })).toBeNull();
    expect(alreadyNotifiedKeys([{ kind: "task_due", ref_id: null, para_user_id: "A", task_reminder_due_at: null }]).size).toBe(0);
  });

  it("an unreadable deadline does not become an invented instant: the text stays, and it does not notify", () => {
    expect(occasionDeadline("amanhã de manhã")).toBe("amanhã de manhã");
    expect(run([task({ due_date: "amanhã de manhã" })], new Set())).toEqual([]);
  });
});

describe("#3639 — the lock is written and read on the Central item, with deadline and owner", () => {
  const ROOT = process.cwd();
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");
  const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
  const migrations = readdirSync(join(ROOT, "supabase", "migrations")).filter((f) => f.endsWith(".sql"));

  it("the read brings the deadline and the assignee — without them the occasion does not exist", () => {
    const query = source.slice(source.indexOf('.from("agent_inbox_items")'));
    expect(query.slice(0, 400)).toContain('.select("kind, ref_id, para_user_id, task_reminder_due_at")');
  });

  it("the write stores the deadline that motivated the notice", () => {
    expect(source).toContain("task_reminder_due_at: occasionDeadline(tarefa.due_date)");
  });

  it("two runs racing on the SAME occasion is the lock working, not an error", () => {
    // The unique index (9038) refuses the second INSERT of the same occasion: recording
    // that as `aviso_falhou` would be a lie in the log, because the notice went out.
    expect(source).toContain('erroInbox.code === "23505"');
    expect(source).toContain('pular("corrida_na_mesma_ocasiao")');
  });

  it("the migration exists, is idempotent and closes the occasion with a unique index", () => {
    const file = migrations.find((f) => f.includes("9038") && f.includes("rearma_na_ocasiao"));
    expect(file, "migration 9038 ausente").toBeTruthy();
    const sql = readFileSync(join(ROOT, "supabase", "migrations", file!), "utf8");
    expect(sql.startsWith("-- manifest: ")).toBe(true);
    expect(sql).toContain("add column if not exists task_reminder_due_at timestamptz");
    expect(sql).toContain("create unique index if not exists inbox_task_reminder_ocasiao_unique");
    // Dedupe BEFORE the index: the self-host `update.sh` reapplies the block on a
    // database that may already have duplicates from the old race, and the index would fail.
    expect(sql.indexOf("with repetidas as")).toBeLessThan(sql.indexOf("create unique index"));
    // The dedupe RESOLVES the repeated one; it only leaves the index if the index leaves
    // `resolved` out — without the filter, the duplicate stays and the index fails.
    expect(occasionIndex(sql)).toContain("status <> 'resolved'");
  });

  it("the self-host baseline mirrors the column and the index (otherwise the kit does not receive them)", () => {
    expect(baseline).toContain("add column if not exists task_reminder_due_at timestamptz");
    expect(baseline).toContain("create unique index if not exists inbox_task_reminder_ocasiao_unique");
    expect(occasionIndex(baseline)).toContain("status <> 'resolved'");
  });
});

/** The command of the occasion's unique index, up to the `;` that closes it. */
function occasionIndex(sql: string): string {
  const start = sql.indexOf("create unique index if not exists inbox_task_reminder_ocasiao_unique");
  return sql.slice(start, sql.indexOf(";", start));
}
