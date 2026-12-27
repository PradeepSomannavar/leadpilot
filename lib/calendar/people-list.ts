export const ROTA_DA_LISTA_DE_PESSOAS = "/api/v1/calendar/people";

export const MIN_PEOPLE_LIST_ROLE = "agent";

export const PEOPLE_LIST_FIELDS = ["user_id", "role", "full_name", "display_label"] as const;

export function peopleListFailureReason(status?: number): string {
  if (status === 401) {
    return "Your session expired: sign in again to see the team's calendar.";
  }
  if (status === 403) {
    return "Seeing someone else's calendar requires reading the team list (agent role or above), and your role doesn't allow it. Your own calendar keeps working.";
  }
  return "Couldn't load the list of team members. Your own calendar keeps working.";
}
