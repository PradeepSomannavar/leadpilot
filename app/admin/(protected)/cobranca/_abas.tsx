"use client";

import type { ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";

import { BILLING_TABS, type BillingTab } from "./_abas-lista";

const LABEL: Record<BillingTab, string> = {
  "visao-geral": "Overview",
  conexao: "Connection",
  regua: "Dunning schedule",
  planos: "Plans",
  clientes: "Clients",
};

/** Tabs for /admin/cobranca. `key` remounts when `?aba=` changes (checklist link). */
export function BillingTabs({ inicial: initialTab, paineis: panels }: { inicial: BillingTab; paineis: Record<BillingTab, ReactNode> }) {
  const t = useT();
  return (
    <Tabs key={initialTab} defaultValue={initialTab}>
      <TabsList className="flex h-auto flex-wrap">
        {BILLING_TABS.map((tab) => (
          <TabsTrigger key={tab} value={tab}>
            {t(LABEL[tab])}
          </TabsTrigger>
        ))}
      </TabsList>
      {BILLING_TABS.map((tab) => (
        <TabsContent key={tab} value={tab} className="pt-4">
          {panels[tab]}
        </TabsContent>
      ))}
    </Tabs>
  );
}
