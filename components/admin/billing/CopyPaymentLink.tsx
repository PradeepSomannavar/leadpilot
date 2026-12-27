"use client";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { copyToClipboard } from "@/lib/clipboard";

export function CopyPaymentLink({ link }: { link: string }) {
  const t = useT();
  async function copiar() {
    if (await copyToClipboard(link)) toast.success(t("Link copied. Send it to the company over WhatsApp."));
    else toast.error(t("Couldn't copy — select and copy the link manually."), { description: link });
  }
  return (
    <Button size="sm" variant="outline" onClick={() => void copiar()}>
      {t("Copy payment link")}
    </Button>
  );
}
