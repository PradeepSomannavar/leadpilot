"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { RuntimeIdentity, RuntimeConfirmation } from "@/lib/system/runtime-identity";
import type { DatabaseRound } from "@/lib/system/update-run";

export interface SystemVersion {
  current_version: string;
  identity?: RuntimeIdentity;
  runtime_services?: RuntimeConfirmation["services"] | null;
  manual_reconciliation_required?: boolean;
  force_update_supported?: boolean;
  is_owner: boolean;
  latest_version?: string;
  official_latest_version?: string;
  update_available?: boolean;
  off_release?: boolean;
  compare_failed?: boolean;
  has_known_release?: boolean;
  agent_online?: boolean;
  agent_stale?: boolean;
  agent_last_seen_at?: string | null;
  smtp_configured?: boolean;
  just_updated?: boolean;
  notes?: {
    requires_attention: Array<{ version: string; texto: string }>;
    sections: Array<{ version: string; body: string }>;
    complete: boolean;
  } | null;
  run?: {
    id: string;
    status: string;
    last_step: string | null;
    dispatched_at?: string;
    from_version: string;
    to_version: string;
    log_tail: string;
    finished_at?: string | null;
    volta_automatica?: boolean;
    superseded?: boolean;
    rodada_do_banco?: DatabaseRound | null;
  } | null;
}

export function useSystemVersion(opts?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: ["system-version"],
    queryFn: async () => {
      const res = await apiClient.get<{ data: SystemVersion }>("/api/v1/system/version");
      return res.data;
    },
    staleTime: 60_000,
    refetchInterval: opts?.refetchInterval ?? 5 * 60_000,
  });
}
