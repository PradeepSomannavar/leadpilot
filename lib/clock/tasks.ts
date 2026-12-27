export const CLOCK_TASKS = [
  {
    id: "event-log-drain",
    rotulo: "Read the event queue",
  porque: "Wakes up automations and the follow-up when a message arrives.",
  },
  {
    id: "followup-flow-worker",
    rotulo: "Move the follow-ups along",
  porque: "It's the step that sends the next question after the YES.",
  },
  {
    id: "routing-worker",
    rotulo: "Distribuir conversas",
  porque: "A new conversation without an owner goes into the right agent's queue.",
  },
  {
    id: "recover-stuck-messages",
    rotulo: "Unstick stalled sends",
  porque: "A message stuck in «sending» stops faking progress.",
  },
] as const;

export type ClockTaskId = (typeof CLOCK_TASKS)[number]["id"];

export const TICK_PATH = "/api/v1/system/relogio/tick";

export function clockCurlCommand(appUrl: string): string {
  const base = appUrl.replace(/\/$/, "");
  return `curl -fsS -X POST -H "Authorization: Bearer $INTERNAL_SECRET" "${base}${TICK_PATH}"`;
}

export function clockTickUrl(appUrl: string): string {
  return `${appUrl.replace(/\/$/, "")}${TICK_PATH}`;
}
