"use client";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Phone } from "@/lib/ui/icons";
import { useVoiceCall } from "@/components/voice/VoiceCallContext";
import { useVoiceSessionStatus } from "@/hooks/voice/useVoiceSessionStatus";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  contactId: string;
  hasPhone: boolean;
  comoItemDeMenu?: boolean;
}

export function DialButton({ contactId, hasPhone, comoItemDeMenu: asItemOfMenu = false }: Props) {
  const { data: sessionStatus } = useVoiceSessionStatus();
  const { call, startCall } = useVoiceCall();
  const t = useT();

  if (!sessionStatus?.configured || !sessionStatus.paired || !hasPhone) return null;

  const alreadyInCall = !!call && call.status !== "ended";
  const label = alreadyInCall ? t("On a call") : t("Call");
  const guide = t("Calls this contact's phone from the browser.");

  if (asItemOfMenu) {
    return (
      <DropdownMenuItem
        data-testid="acao-chamar"
        disabled={alreadyInCall}
        title={guide}
        onSelect={() => void startCall(contactId)}
      >
        <Phone size={16} weight="bold" aria-hidden className="mr-2" />
        {label}
      </DropdownMenuItem>
    );
  }

  return (
    <Button
      variant="outline"
      className="shrink-0"
      disabled={alreadyInCall}
      title={guide}
      data-testid="acao-chamar"
      onClick={() => void startCall(contactId)}
    >
      <Phone size={16} weight="bold" aria-hidden />
      <span>{label}</span>
    </Button>
  );
}
