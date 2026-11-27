"use client";
/**
 * The handoff-alert toggle (#3784), intentionally outside the alert form:
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirAvisoDeTransferencia } from "@/app/actions/settings/definirAvisoDeTransferencia";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

export function AvisoDeTransferencia({ ligada: enabled }: { ligada: boolean }) {
  const t = useT();
  const [value, setEnabled] = useState(enabled);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <Card className="flex items-start gap-3 p-4">
      <Switch
        id="avisar_transferencia_no_whatsapp"
        checked={value}
        disabled={pending}
        onCheckedChange={(nextValue) =>
          startTransition(async () => {
            const r = await definirAvisoDeTransferencia(nextValue);
            if (!r.ok) {
              toast.error(t(r.error ?? "Couldn't save."));
              return;
            }
            setEnabled(nextValue);
            toast.success(t("Option saved."));
            router.refresh();
          })
        }
      />
      <div className="space-y-1">
        <Label htmlFor="avisar_transferencia_no_whatsapp" className="text-sm font-medium">
          {t("Also notify on handoffs to human support")}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t(
            "Each handoff sends a message to the same number and counts toward its daily limit. Turn it off to receive only case alerts.",
          )}
        </p>
      </div>
    </Card>
  );
}
