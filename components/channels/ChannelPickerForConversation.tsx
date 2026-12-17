"use client";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useChannelSessions, type ChannelSession } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import {
  candidatesForNewConversation,
  eligibleForNewConversation,
  channelTypeLabel,
} from "@/lib/channels/new-conversation";
import { readChannelState, channelName, channelStateLabel } from "@/lib/channels/state";
import { phoneForDisplay } from "@/lib/channels/phone-variants";

export interface ConversationTarget {
  contact_id?: string;
  phone_number?: string;
  name?: string;
}

const TONE: Record<string, "success" | "warning" | "error" | "neutral"> = {
  success: "success",
  warning: "warning",
  error: "error",
  neutral: "neutral",
};

interface PropsOfSelector {
  candidatos: ChannelSession[];
  abrindo: boolean;
  aoEscolher: (channel_session_id: string) => void;
  aoCancelar: () => void;
}

function OptionOfChannel({
  canal: channel,
  escolhido: chosen,
  elegivel: eligible,
  aoMudar: onChangeLocal,
}: {
  canal: ChannelSession;
  escolhido: boolean;
  elegivel: boolean;
  aoMudar: () => void;
}) {
  const t = useT();
  const nameLocal = channelName(channel, t);
  const number = phoneForDisplay(channel.phone_number);
  const typeLocal = channelTypeLabel(channel.provider);
  const state = readChannelState(channel.status);

  return (
    <label
      className={[
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
        chosen ? "border-primary bg-primary/5" : "border-border bg-background hover:bg-muted/60",
        !eligible ? "cursor-not-allowed opacity-60" : "",
      ].join(" ")}
    >
      <input
        type="radio"
        name="canal-para-conversa-nova"
        value={channel.id}
        checked={chosen}
        disabled={!eligible}
        onChange={onChangeLocal}
        className="mt-1 shrink-0 accent-primary"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{nameLocal}</span>
        {number && number !== nameLocal && (
          <span className="block text-sm text-muted-foreground">{number}</span>
        )}
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {typeLocal && <span className="text-xs text-muted-foreground">{typeLocal}</span>}
          <Badge variant={TONE[state.tom] ?? "neutral"} className="text-[11px] font-normal">
            {channelStateLabel(channel.status, t)}
          </Badge>
        </span>
      </span>
    </label>
  );
}

export function ConversationChannelPicker({
  candidatos: candidates,
  abrindo: opening,
  aoEscolher: onChoose,
  aoCancelar: onCancel,
}: PropsOfSelector) {
  const t = useT();
  const eligibleItems = eligibleForNewConversation(candidates);
  const [marked, setMarked] = useState<string | null>(null);

  const active =
    marked && eligibleItems.some((c) => c.id === marked) ? marked : (eligibleItems[0]?.id ?? null);

  return (
    <Dialog open onOpenChange={(openLocal) => { if (!openLocal) onCancel(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Choose the channel to start the conversation")}</DialogTitle>
          <DialogDescription>
            {t("The conversation is bound to the chosen channel, and the next messages go out through it.")}
          </DialogDescription>
        </DialogHeader>

        <div role="radiogroup" aria-label={t("Available channels")} className="space-y-2">
          {candidates.map((channelLocal) => (
            <OptionOfChannel
              key={channelLocal.id}
              canal={channelLocal}
              escolhido={active === channelLocal.id}
              elegivel={eligibleItems.some((e) => e.id === channelLocal.id)}
              aoMudar={() => setMarked(channelLocal.id)}
            />
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={opening}>
            {t("Cancel")}
          </Button>
          <Button
            onClick={() => { if (active) onChoose(active); }}
            disabled={!active || opening}
            aria-busy={opening}
          >
            {opening ? t("Opening…") : t("Start conversation")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function useNewConversationWithChannelChoice(opts: {
  aoAbrir: (conversationId: string) => Promise<void> | void;
}) {
  const t = useT();
  const channels = useChannelSessions();
  const [pending, setPending] = useState<ConversationTarget | null>(null);
  const [openingLocal, setOpening] = useState(false);

  const candidatesLocal = candidatesForNewConversation(channels.data);

  async function listOfChannels(): Promise<ChannelSession[] | undefined> {
    if (channels.data) return channels.data;
    if (channels.isError) return undefined;
    return channels.refetch();
  }

  async function execute(target: ConversationTarget, channelSessionId?: string) {
    try {
      const res = await fetch("/api/v1/conversations/open-with-contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...target,
          ...(channelSessionId ? { channel_session_id: channelSessionId } : {}),
        }),
      });
      const json = (await res.json()) as {
        data?: { conversation_id: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.conversation_id) {
        throw new Error(json.error?.message ?? t("Couldn't open the conversation."));
      }
      await opts.aoAbrir(json.data.conversation_id);
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Couldn't open the conversation."));
    }
  }

  async function startConversation(targetLocal: ConversationTarget) {
    if (openingLocal) return;
    setOpening(true);
    try {
      const list = await listOfChannels();
      const eligibleItemsLocal = eligibleForNewConversation(candidatesForNewConversation(list));
      if (eligibleItemsLocal.length > 1) {
        setPending(targetLocal);
        return;
      }
      await execute(targetLocal, eligibleItemsLocal[0]?.id);
    } finally {
      setOpening(false);
    }
  }

  function choose(channelSessionId: string) {
    const targetLocal2 = pending;
    setPending(null);
    if (!targetLocal2) return;
    setOpening(true);
    void execute(targetLocal2, channelSessionId).finally(() => setOpening(false));
  }

  function cancel() {
    if (!openingLocal) setPending(null);
  }

  return {
    iniciarConversa: startConversation,
    abrindo: openingLocal,
    seletor: pending ? (
      <ConversationChannelPicker
        candidatos={candidatesLocal}
        abrindo={openingLocal}
        aoEscolher={choose}
        aoCancelar={cancel}
      />
    ) : null,
  };
}
