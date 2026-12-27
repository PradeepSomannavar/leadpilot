"use client";
import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { SourcesTab } from "./SourcesTab";
import { RulesTab } from "./RulesTab";
import { ActivityTab } from "./ActivityTab";
import { LeadCapturesTab } from "./CapturasTab";
import { useT } from "@/hooks/i18n/useT";

/** As abas que um link pode abrir direto (`/app/webhooks?aba=automacoes`, a volta do designer). */
const ABAS = { receber: "sources", leads: "capturas", automacoes: "rules", atividade: "activity" } as const;
export type WebhooksTab = keyof typeof ABAS;

export function WebhooksClient({ abaInicial }: { abaInicial?: WebhooksTab }) {
  const t = useT();
  // Radix Tabs gera ids via useId; com SSR streamado (Next 15) os ids divergem
  // entre server e client e o React acusa hydration mismatch.
  const mounted = React.useSyncExternalStore(
    React.useCallback(() => () => {}, []),
    () => true,
    () => false,
  );

  if (!mounted) {
    // Mesma altura do TabsList (h-9) e largura MEDIDA da tablist — zero layout
    // shift.
    return (
      <div className="flex-1">
        <Skeleton className="h-24 w-[432px] max-w-full sm:h-[52px] lg:h-9" />
      </div>
    );
  }

  return (
    <Tabs defaultValue={abaInicial ? ABAS[abaInicial] : "sources"} className="flex-1">
      <TabsList className="h-auto flex-wrap justify-start">
        <TabsTrigger value="sources">{t("Receive data")}</TabsTrigger>
        <TabsTrigger value="capturas">{t("Leads received")}</TabsTrigger>
        <TabsTrigger value="rules">{t("Automations")}</TabsTrigger>
        <TabsTrigger value="activity">{t("Activity")}</TabsTrigger>
      </TabsList>
      <TabsContent value="sources"><SourcesTab /></TabsContent>
      <TabsContent value="capturas"><LeadCapturesTab /></TabsContent>
      <TabsContent value="rules"><RulesTab /></TabsContent>
      <TabsContent value="activity"><ActivityTab /></TabsContent>
    </Tabs>
  );
}
