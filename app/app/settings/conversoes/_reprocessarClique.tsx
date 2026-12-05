"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function ReprocessarClique({ clickId, idioma }: { clickId: string; idioma: Idioma }) {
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
              `/api/v1/conversions/meta-clicks/${encodeURIComponent(clickId)}/retry`,
              { method: "POST" },
            );
            if (!resposta.ok) throw new Error();
            const body = await resposta.json();
            toast.success(
              t(
                body.data?.queued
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
