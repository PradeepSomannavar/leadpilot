"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import * as React from "react";
import { formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PlugsConnected, Plus } from "@/lib/ui/icons";
import { AuthorshipBadge } from "@/components/operations/AuthorshipBadge";
import { useWebhookSources, type WebhookSourceRow } from "@/hooks/webhooks/useWebhookSources";
import { CreateSourceDialog } from "./CreateSourceDialog";
import { SourceDetail } from "./SourceDetail";
import { useT } from "@/hooks/i18n/useT";

function lastReceivedLabel(iso: string | null, t: (texto: string) => string, locale: Locale): string {
  if (!iso) return t("never received");
  return `${t("last received")} ${formatDistanceToNowStrict(new Date(iso), { addSuffix: true, locale: locale })}`;
}

export function SourcesTab() {
  const localeDaData = useDateLocale();
  const t = useT();
  const { data, isLoading } = useWebhookSources();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<WebhookSourceRow | null>(null);

  const sources = data?.data ?? [];

  if (isLoading) {
    return (
      <div className="grid gap-3 pt-4 sm:grid-cols-2">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (sources.length === 0) {
    return (
      <div className="flex justify-center pt-10">
        <Card className="max-w-md">
          <CardHeader className="items-center text-center">
            <PlugsConnected className="mb-2 h-10 w-10 text-accent" />
            <CardTitle>{t("Connect your landing page in 2 minutes")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-center">
            <ol className="space-y-2 text-left text-sm text-muted-foreground">
              <li>{t("1. Create a source and say which pipeline the contact enters.")}</li>
              <li>{t("2. Copy the address or the ready-made form.")}</li>
              <li>{t("3. Paste it into your site — every submission becomes a lead in here.")}</li>
            </ol>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> {t("Create first source")}
            </Button>
          </CardContent>
        </Card>
        <CreateSourceDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={setSelected}
        />
        {selected ? (
          <SourceDetail source={selected} open={!!selected} onOpenChange={() => setSelected(null)} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4 pt-4">
      <div className="flex sm:justify-end">
        <Button onClick={() => setCreateOpen(true)} className="w-full sm:w-auto">
          <Plus /> {t("New source")}
        </Button>
      </div>
      {/* `grid-cols-1` (minmax(0,1fr)) e não a trilha `auto` implícita: com `auto`
          o cartão cresce até caber o nome inteiro numa linha, o `truncate` do
          título nunca age e, no celular, a página rola para o lado. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sources.map((s) => (
          <Card
            key={s.id}
            className="cursor-pointer transition-colors hover:border-accent"
            onClick={() => setSelected(s)}
          >
            <CardHeader className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="truncate">{s.name}</CardTitle>
                <Badge variant={s.is_active ? "success" : "neutral"}>
                  {s.is_active ? t("Active") : t("Paused")}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {lastReceivedLabel(s.last_received_at, t, localeDaData)}
              </p>
              {/* Desligada, ela para de receber contatos e ninguém do outro lado
                  é avisado — então quem a desligou entra na leitura do card. */}
              <AuthorshipBadge kind={s.last_change_actor_kind} em={s.last_change_at} />
            </CardHeader>
          </Card>
        ))}
      </div>

      <CreateSourceDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={setSelected} />
      {selected ? (
        <SourceDetail source={selected} open={!!selected} onOpenChange={() => setSelected(null)} />
      ) : null}
    </div>
  );
}
