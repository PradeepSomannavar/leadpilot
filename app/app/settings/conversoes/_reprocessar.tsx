"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function ReprocessarConversao({
  leadId,
  idioma,
  evento = "Purchase",
}: {
  leadId: string;
  idioma: Idioma;
  evento?: string;
}) {
  const [pendente, iniciar] = useTransition();
  const router = useRouter();
  const t = (texto: string) => translate(texto, idioma);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pendente}
      onClick={() =>
        iniciar(async () => {
          try {
            const resposta = await fetch(
              `/api/v1/leads/${encodeURIComponent(leadId)}/conversion/retry${evento === "Purchase" ? "" : `?event_name=${encodeURIComponent(evento)}`}`,
              { method: "POST" },
            );
            if (!resposta.ok) throw new Error();
            const corpo = await resposta.json();
            toast.success(
              t(
                corpo.data?.queued
                  ? "Reprocessing scheduled. Track the result on this screen."
                  : "There's no new submission to schedule. We've updated the list.",
              ),
            );
            router.refresh();
          } catch {
            toast.error(t("We couldn't reprocess. Check your session and try again."));
          }
        })
      }
    >
      {t(pendente ? "Scheduling..." : "Verify or try again")}
    </Button>
  );
}
