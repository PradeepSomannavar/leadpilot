"use client";

import { useSyncExternalStore } from "react";

import {
  conversasComMencao,
  inscreverNaListaDeMencoes,
} from "@/lib/notifications/mencao-na-lista";

export function useConversasComMencao(): ReadonlySet<string> {
  return useSyncExternalStore(
    inscreverNaListaDeMencoes,
    conversasComMencao,
    conversasComMencao,
  );
}
