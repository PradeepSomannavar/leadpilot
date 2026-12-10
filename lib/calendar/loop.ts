import type { CalendarActivity } from "./types";

export type PreviousStatus = "pending" | "confirmed" | null;

export type Transition =
  | "pending"
  | "confirmed"
  | "rescheduled"
  | "cancelled"
  | "completed"
  | "no_show";

export function transitionActivity(
  from: PreviousStatus,
  to: Transition,
): CalendarActivity | null {
  if (from === null) {
    return to === "pending" || to === "confirmed" ? "appointment_scheduled" : null;
  }

  switch (to) {
    case "rescheduled":
      return "appointment_rescheduled";
    case "cancelled":
      return "appointment_cancelled";
    case "completed":
      return "appointment_completed";
    case "no_show":
      return "appointment_no_show";
    default:
      return null;
  }
}

export function transitionTrigger(from: PreviousStatus, to: Transition): string | null {
  if (from === null) {
    return to === "pending" || to === "confirmed" ? "appointment.created" : null;
  }

  switch (to) {
    case "confirmed":
      return from === "pending" ? "appointment.confirmed" : null;
    case "rescheduled":
      return "appointment.rescheduled";
    case "cancelled":
      return "appointment.cancelled";
    case "completed":
      return "appointment.completed";
    case "no_show":
      return "appointment.no_show";
    default:
      return null;
  }
}

export function needsGooglePush(from: PreviousStatus, to: Transition): boolean {
  if (from === null) return to === "pending" || to === "confirmed";
  return to === "rescheduled" || to === "cancelled";
}

export function actorForTimeline(author: string): "user" | "ai" | "system" | "contact" {
  if (author === "user" || author === "ai" || author === "contact") return author;
  return "system";
}
