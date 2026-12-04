"use client";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Sparkle } from "@/lib/ui/icons";
import { useDraftReply } from "@/hooks/inbox/useDraftReply";

interface Props {
  conversationId: string;
  onDraft: (text: string) => void;
  disabled?: boolean;
}

export function DraftReplyButton({ conversationId, onDraft, disabled }: Props) {
  const t = useT();
  const mutation = useDraftReply();

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-9 w-9 shrink-0"
            aria-label={t("Suggest reply")}
            aria-busy={mutation.isPending}
            disabled={disabled || mutation.isPending}
            onClick={() => {
              mutation.mutate(conversationId, {
                onSuccess: (res) => onDraft(res.data.draft),
              });
            }}
          >
            <Sparkle size={18} weight={mutation.isPending ? "duotone" : "regular"} aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("Suggest reply")}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
