import type { Metadata } from "next";

import { TaskPlans } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Task plans" };

export default function TaskPlansPage() {
  return <TaskPlans />;
}
