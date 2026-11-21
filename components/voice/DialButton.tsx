"use client";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Phone } from "@/lib/ui/icons";
import { useVoiceCall } from "@/components/voice/VoiceCallContext";
import { useVoiceSessionStatus } from "@/hooks/voice/useVoiceSessionStatus";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  contactId: string;
  /** Contato sem telefone não tem pra onde ligar — o chamador já sabe disso. */
  hasPhone: boolean;
  /**
   * Renderiza como ITEM DE MENU (#3003) em vez de botão de barra. A decisão de
   * EXISTIR continua aqui dentro:
   */
  comoItemDeMenu?: boolean;
}

/**
 * Botão "Ligar" do Customer 360 (spec §5.1). Só aparece quando a org pareou
 * chamada de voz — feature opt-in (§1.2), nunca ligada por padrão.
 */
export function DialButton({ contactId, hasPhone, comoItemDeMenu = false }: Props) {
  const { data: sessionStatus } = useVoiceSessionStatus();
  const { call, startCall } = useVoiceCall();
  const t = useT();

  if (!sessionStatus?.configured || !sessionStatus.paired || !hasPhone) return null;

  const jaEmLigacao = !!call && call.status !== "ended";
  const rotulo = jaEmLigacao ? t("On a call") : t("Call");
  /**
   * A guia diz o EFEITO (#3003), não o gesto repetido: "Chamar" sozinho não
   * conta que a chamada sai pelo navegador de quem atende, nem que ela toca o …
   */
  const guia = t("Calls this contact's phone from the browser.");

  if (comoItemDeMenu) {
    return (
      <DropdownMenuItem
        data-testid="acao-chamar"
        disabled={jaEmLigacao}
        title={guia}
        onSelect={() => void startCall(contactId)}
      >
        <Phone size={16} weight="bold" aria-hidden className="mr-2" />
        {rotulo}
      </DropdownMenuItem>
    );
  }

  return (
    <Button
      variant="outline"
      className="shrink-0"
      disabled={jaEmLigacao}
      title={guia}
      data-testid="acao-chamar"
      onClick={() => void startCall(contactId)}
    >
      <Phone size={16} weight="bold" aria-hidden />
      <span>{rotulo}</span>
    </Button>
  );
}
