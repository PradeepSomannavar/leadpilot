"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

interface VoiceSessionStatus {
  configured: boolean;
  channelSessionId: string | null;
  status: string | null;
  paired: boolean;
  jid: string | null;
}

export function useVoiceSessionStatus() {
  return useQuery({
    queryKey: ["voice", "session-status"],
    queryFn: () => apiClient.get<{ data: VoiceSessionStatus }>("/api/v1/voice/sessions/status"),
    staleTime: 60_000,
    select: (res) => res.data,
  });
}
