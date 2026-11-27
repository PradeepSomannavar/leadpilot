"use client";

import type { ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";

import { ABAS_DA_COBRANCA, type AbaDaCobranca } from "./_abas-lista";

const LABEL: Record<AbaDaCobranca, string> = {
  "visao-geral": "Overview",
  conexao: "Connection",
  regua: "Dunning schedule",
  planos: "Plans",
  clientes: "Clients",
};

/** Tabs for /admin/cobranca. `key` remounts when `?aba=` changes (checklist link). */
export function AbasDaCobranca({ inicial: initialTab, paineis: panels }: { inicial: AbaDaCobranca; paineis: Record<AbaDaCobranca, ReactNode> }) {
  const t = useT();
  return (
    <Tabs key={initialTab} defaultValue={initialTab}>
      <TabsList className="flex h-auto flex-wrap">
        {ABAS_DA_COBRANCA.map((tab) => (
          <TabsTrigger key={tab} value={tab}>
            {t(LABEL[tab])}
          </TabsTrigger>
        ))}
      </TabsList>
      {ABAS_DA_COBRANCA.map((tab) => (
        <TabsContent key={tab} value={tab} className="pt-4">
          {panels[tab]}
        </TabsContent>
      ))}
    </Tabs>
  );
}
