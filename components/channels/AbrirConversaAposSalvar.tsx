"use client";
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  type AlvoDeConversa,
  useConversaNovaComEscolhaDeCanal,
} from "@/components/channels/SeletorDeCanalParaConversa";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { takeOverConversationOnOpen } from "@/lib/inbox/assumir-conversa-ao-abrir";

export function AbrirConversaAposSalvar({ alvo: target }: { alvo: AlvoDeConversa }) {
  const t = useT();
  const { user } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const lastTarget = useRef<AlvoDeConversa | null>(null);

  const { iniciarConversa: startConversation, seletor: selector } = useConversaNovaComEscolhaDeCanal({
    aoAbrir: async (conversationId) => {
      await takeOverConversationOnOpen(conversationId, { userId: user.id, t });
      await qc.invalidateQueries({ queryKey: ["conversations"] });
      router.push(`/app/inbox?id=${conversationId}`);
    },
  });

  useEffect(() => {
    if (lastTarget.current === target) return;
    lastTarget.current = target;
    void startConversation(target);
  }, [target, startConversation]);

  return <>{selector}</>;
}
