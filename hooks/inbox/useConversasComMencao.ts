"use client";

import { useSyncExternalStore } from "react";

import {
  conversationsWithMentions,
  subscribeToMentionList,
} from "@/lib/notifications/mencao-na-lista";

export function useConversasComMencao(): ReadonlySet<string> {
  return useSyncExternalStore(
    subscribeToMentionList,
    conversationsWithMentions,
    conversationsWithMentions,
  );
}
