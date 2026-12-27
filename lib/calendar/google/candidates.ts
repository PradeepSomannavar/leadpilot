import type { SupabaseClient } from "@supabase/supabase-js";

const WINDOW_START_MS = 24 * 60 * 60 * 1000;

export function googlePushCandidates(db: SupabaseClient, now = new Date()) {
  return db
    .from("calendar_service_google_push_queue")
    .select("id,organization_id,user_id:owner_user_id")
    .or(
      "needs_google_push.eq.true,and(google_event_id.not.is.null,google_conflict.is.null),google_conflict->resolution.not.is.null",
    )
    .in("status", ["pending", "confirmed", "cancelled"])
    .gt("ends_at", new Date(now.getTime() - WINDOW_START_MS).toISOString())
    .lte("google_next_attempt_at", now.toISOString())
    .not("owner_user_id", "is", null)
    .order("google_next_attempt_at")
    .limit(50);
}
