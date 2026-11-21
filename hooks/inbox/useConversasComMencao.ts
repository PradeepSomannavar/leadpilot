"use client";

import { useSyncExternalStore } from "react";

import {
  conversasComMencao,
  inscreverNaListaDeMencoes,
} from "@/lib/notifications/mencao-na-lista";

/** As conversas que têm menção pendente para esta pessoa (#2372). */
export function useConversasComMencao(): ReadonlySet<string> {
  return useSyncExternalStore(
    inscreverNaListaDeMencoes,
    conversasComMencao,
    conversasComMencao,
  );
}
