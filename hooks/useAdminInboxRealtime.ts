"use client";
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";

/**
 * Subscribes to postgres_changes on `messages` (INSERT) without org_id filter —
 * platform admin sees all tenants in real-time.
 */
export function useAdminInboxRealtime() {
  const qc = useQueryClient();

  const onChange = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin", "inbox"] });
  }, [qc]);

  return useRealtimeChannel({
    name: "admin-inbox-realtime",
    postgresChanges: {
      event: "INSERT",
      schema: "public",
      table: "messages",
      // No filter — cross-tenant intentional for platform admin
    },
    onChange,
    enabled: true,
  });
}
