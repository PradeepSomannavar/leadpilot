"use client";
/** ABRIR A CONVERSA DE QUEM ACABOU DE SER CADASTRADO (#3483). */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  type AlvoDeConversa,
  useConversaNovaComEscolhaDeCanal,
} from "@/components/channels/SeletorDeCanalParaConversa";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { assumirConversaAoAbrir } from "@/lib/inbox/assumir-conversa-ao-abrir";

export function AbrirConversaAposSalvar({ alvo }: { alvo: AlvoDeConversa }) {
  const t = useT();
  const { user } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  /**
   * Um pedido por ALVO: re-render com o mesmo objeto não abre (nem reabre)
   * conversa, mas um alvo novo — outro contato cadastrado depois — abre.
   */
  const ultimoAlvo = useRef<AlvoDeConversa | null>(null);

  const { iniciarConversa, seletor } = useConversaNovaComEscolhaDeCanal({
    aoAbrir: async (conversationId) => {
      await assumirConversaAoAbrir(conversationId, { userId: user.id, t });
      // A lista do Inbox é o destino: sem invalidar, a conversa recém-nascida
      // não está nela quando a navegação chega.
      await qc.invalidateQueries({ queryKey: ["conversations"] });
      router.push(`/app/inbox?id=${conversationId}`);
    },
  });

  useEffect(() => {
    if (ultimoAlvo.current === alvo) return;
    ultimoAlvo.current = alvo;
    void iniciarConversa(alvo);
  }, [alvo, iniciarConversa]);

  // O seletor de canal é o retorno do hook: fica `null` quando não há escolha,
  // e a conversa segue direto (o mesmo comportamento do painel do Inbox).
  return <>{seletor}</>;
}
