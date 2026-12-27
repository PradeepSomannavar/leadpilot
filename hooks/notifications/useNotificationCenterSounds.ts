"use client";
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";

import type { AgentInboxItem } from "@/hooks/ai/useAgentInbox";
import { apiClient } from "@/lib/api/client";
import { playSound } from "@/lib/notifications/sounds";
import { DEFAULT_SOUND, newSounds, type SoundType } from "@/lib/notifications/org-sounds";

type SoundUrls = Record<SoundType, string | null>;

function play(type: SoundType, url: string | null): void {
  if (!url) {
    playSound(DEFAULT_SOUND[type]);
    return;
  }
  try {
    const audio = new Audio(url);
    void audio.play().catch(() => playSound(DEFAULT_SOUND[type]));
  } catch {
    playSound(DEFAULT_SOUND[type]);
  }
}

export function useCentralSounds(notices: ReadonlyArray<AgentInboxItem> | undefined): void {
  const seen = useRef<Set<string> | null>(null);
  const { data: urls } = useQuery({
    queryKey: ["settings-sons"],
    queryFn: () => apiClient.get<{ data: SoundUrls }>("/api/v1/settings/sounds").then((r) => r.data),
    staleTime: 45 * 60_000,
    refetchInterval: 45 * 60_000,
  });
  const urlsRef = useRef<SoundUrls | undefined>(urls);
  useEffect(() => {
    urlsRef.current = urls;
  }, [urls]);

  useEffect(() => {
    if (!notices) return;
    const types = newSounds(seen.current, notices);
    seen.current = new Set([...(seen.current ?? []), ...notices.map((a) => a.id)]);
    for (const type of types) play(type, urlsRef.current?.[type] ?? null);
  }, [notices]);
}
