"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";

import { ActivityReportClient } from "./ActivityReportClient";
import { TagReportClient } from "./TagReportClient";

/**
 * Relatórios (`/app/activities`) em DUAS abas — Atividades e Por etiqueta
 * (#1891).
 */
export function Relatorios({ abaInicial: initialTab }: { abaInicial: string }) {
  const t = useT();
  return (
    <Tabs defaultValue={initialTab} className="flex flex-1 flex-col">
      <TabsList>
        <TabsTrigger value="atividades">{t("Activities")}</TabsTrigger>
        <TabsTrigger value="etiquetas">{t("By tag")}</TabsTrigger>
      </TabsList>
      <TabsContent value="atividades" className="mt-4 flex flex-col gap-6">
        <ActivityReportClient />
      </TabsContent>
      <TabsContent value="etiquetas" className="mt-4 flex flex-col gap-6">
        <TagReportClient />
      </TabsContent>
    </Tabs>
  );
}
