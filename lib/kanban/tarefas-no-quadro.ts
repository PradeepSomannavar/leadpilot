import { taskSummary, type TaskStatus, type Task } from "@/lib/tarefas/tipos";
import type { Lead } from "@/lib/types/leads";


export interface BoardTaskRow {
  lead_id: string | null;
  due_date: string | null;
  status: TaskStatus;
}


export function attachTasksToDeals(
  leads: Lead[],
  rows: readonly BoardTaskRow[],
  now: Date = new Date(),
): Lead[] {
  const byDeal = new Map<string, Array<Pick<Task, "due_date" | "status">>>();
  for (const row of rows) {
    if (!row.lead_id) continue;
    const ofDeal = byDeal.get(row.lead_id);
    if (ofDeal) ofDeal.push(row);
    else byDeal.set(row.lead_id, [row]);
  }
  if (byDeal.size === 0) return leads;

  return leads.map((lead) => {
    const tasks = byDeal.get(lead.id);
    if (!tasks) return lead;
    const summary = taskSummary(tasks, now);
    return summary.abertas > 0 ? { ...lead, tarefas: summary } : lead;
  });
}
