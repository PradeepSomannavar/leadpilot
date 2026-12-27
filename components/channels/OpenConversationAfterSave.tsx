"use client";
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  type ConversationTarget,
  useNewConversationWithChannelChoice,
} from "@/components/channels/ChannelPickerForConversation";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { takeOverConversationOnOpen } from "@/lib/inbox/take-over-conversation-on-open";

export function OpenConversationAfterSave({ alvo: target }: { alvo: ConversationTarget }) {
  const t = useT();
  const { user } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const lastTarget = useRef<ConversationTarget | null>(null);

  const { iniciarConversa: startConversation, seletor: selector } = useNewConversationWithChannelChoice({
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
