"use client";
import { useRouter, useSearchParams } from "next/navigation";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { SocialNetworksClient } from "./NetworksSocialClient";
import { BotChannelClient } from "./ChannelBotClient";
import { PartnerGraphChannelClient } from "./ChannelPartnerGraphClient";
import { OfficialChannelClient } from "./OfficialChannelClient";
import { PartnerChannelClient } from "./PartnerChannelClient";
import { VoiceChannelClient } from "./ChannelVoiceClient";
import { ConnectionsClient } from "./ConnectionsClient";
import { TemplatesClient } from "./TemplatesClient";
import { PartnerTemplatesClient } from "./TemplatesPartnerClient";
import { TelephonyClient } from "./TelephonyClient";
import { useT } from "@/hooks/i18n/useT";
import { templateRoute } from "@/lib/channels/templates-source";

export function ConnectionsShell({
  wahaConfigured,
  wacallsConfigured,
  graphParceiro: graphPartner = null,
  bot = null,
}: {
  wahaConfigured: boolean;
  wacallsConfigured: boolean;
  graphParceiro?: { label: string } | null;
  bot?: { label: string } | null;
}) {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const tabParam = params.get("aba");
  const tab =
    tabParam === "sociais"
      ? "sociais"
      : tabParam === "oficial"
      ? "oficial"
      : tabParam === "parceiro"
        ? "parceiro"
        : tabParam === "telefonia"
          ? "telefonia"
          : tabParam === "voz"
            ? "voz"
            : tabParam === "graph" && graphPartner
              ? "graph"
              : tabParam === "bot" && bot
                ? "bot"
                : "numeros";
  const sub = params.get("sub") === "templates" ? "templates" : "conexao";

  const goTo = (nextTab: string, nextSub?: string): void => {
    const q = new URLSearchParams();
    if (nextTab !== "numeros") q.set("aba", nextTab);
    if (nextSub && nextSub !== "conexao") q.set("sub", nextSub);
    const qs = q.toString();
    router.replace(qs ? `/app/connections?${qs}` : "/app/connections", { scroll: false });
  };

  return (
    <Tabs value={tab} onValueChange={(v) => goTo(v, sub)} className="flex flex-col gap-4">
      <TabsList className="h-auto max-w-full flex-wrap justify-start">
        <TabsTrigger value="numeros">{t("Numbers via QR")}</TabsTrigger>
        <TabsTrigger value="oficial">{t("Official API (Meta)")}</TabsTrigger>
        <TabsTrigger value="parceiro">{t("Partner provider")}</TabsTrigger>
        <TabsTrigger value="telefonia">{t("Phone")}</TabsTrigger>
        <TabsTrigger value="sociais">{t("Social media")}</TabsTrigger>
        <TabsTrigger value="voz">{t("Voice call")}</TabsTrigger>
        {graphPartner && <TabsTrigger value="graph">{graphPartner.label}</TabsTrigger>}
        {bot && <TabsTrigger value="bot">{bot.label}</TabsTrigger>}
      </TabsList>

      {bot && (
        <TabsContent value="bot" className="mt-0">
          <BotChannelClient />
        </TabsContent>
      )}

      <TabsContent value="numeros" className="mt-0">
        <ConnectionsClient wahaConfigured={wahaConfigured} />
      </TabsContent>

      <TabsContent value="telefonia" className="mt-0">
        <TelephonyClient />
      </TabsContent>
      <TabsContent value="sociais" className="mt-0"><SocialNetworksClient /></TabsContent>

      <TabsContent value="voz" className="mt-0">
        <VoiceChannelClient wacallsConfigured={wacallsConfigured} />
      </TabsContent>

      {graphPartner && (
        <TabsContent value="graph" className="mt-0">
          <Tabs value={sub} onValueChange={(v) => goTo("graph", v)} className="flex flex-col gap-4">
            <TabsList>
              <TabsTrigger value="conexao">{t("Connection")}</TabsTrigger>
              <TabsTrigger value="templates">{t("Models")}</TabsTrigger>
            </TabsList>
            <TabsContent value="conexao" className="mt-0">
              <PartnerGraphChannelClient />
            </TabsContent>
            <TabsContent value="templates" className="mt-0">
              <PartnerTemplatesClient rota={templateRoute("graph")} />
            </TabsContent>
          </Tabs>
        </TabsContent>
      )}

      <TabsContent value="parceiro" className="mt-0">
        <Tabs value={sub} onValueChange={(v) => goTo("parceiro", v)} className="flex flex-col gap-4">
          <TabsList>
            <TabsTrigger value="conexao">{t("Connection")}</TabsTrigger>
            <TabsTrigger value="templates">{t("Partner templates")}</TabsTrigger>
          </TabsList>
          <TabsContent value="conexao" className="mt-0">
            <PartnerChannelClient />
          </TabsContent>
          <TabsContent value="templates" className="mt-0">
            <PartnerTemplatesClient />
          </TabsContent>
        </Tabs>
      </TabsContent>

      <TabsContent value="oficial" className="mt-0">
        <Tabs value={sub} onValueChange={(v) => goTo("oficial", v)} className="flex flex-col gap-4">
          <TabsList>
            <TabsTrigger value="conexao">{t("Connection")}</TabsTrigger>
            <TabsTrigger value="templates">{t("Meta templates")}</TabsTrigger>
          </TabsList>
          <TabsContent value="conexao" className="mt-0">
            <OfficialChannelClient />
          </TabsContent>
          <TabsContent value="templates" className="mt-0">
            <TemplatesClient />
          </TabsContent>
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}
