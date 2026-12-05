/** Nuvemshop integration status page. */

import { Storefront } from "@/lib/ui/icons";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isConfigured } from "@/lib/nuvemshop/config";
import { ConnectButton, DisconnectButton } from "./_components/ConnectButton";
import { EstadoDoCatalogo } from "./_components/EstadoDoCatalogo";
import { StatusToast } from "./_components/StatusToast";
import { Suspense } from "react";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";

interface IntegrationRow {
  id: string;
  status: string;
  scopes: string[];
  store_metadata: { store_id?: string } | null;
  webhook_subscriptions: Record<string, { id: number | null; error?: string }> | null;
  last_sync_at: string | null;
}

async function loadIntegration(orgId: string): Promise<IntegrationRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tenant_integrations")
    .select("id, status, scopes, store_metadata, webhook_subscriptions, last_sync_at")
    .eq("organization_id", orgId)
    .eq("provider", "nuvemshop")
    .maybeSingle();
  return (data as IntegrationRow | null) ?? null;
}

export default async function NuvemshopIntegrationPage() {
  const user = await loadAuthUser();
  const activeOrg = user ? await resolveActiveOrg(user) : null;
  const configured = isConfigured();
  const language = normalizeLanguage(user?.locale ?? null);

  const integration = activeOrg && configured ? await loadIntegration(activeOrg.orgId) : null;

  const isAdmin =
    activeOrg?.role === "admin" || (user?.is_platform_admin === true && !user.support);
  // The reindex route requires `manager`; the button only appears for users the API will
  // accept. Others can still see the status — only the shortcut disappears.
  const canPrepare = isAdmin || activeOrg?.role === "manager";

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <Suspense fallback={null}>
        <StatusToast />
      </Suspense>

      <header className="flex items-start gap-4">
        <div className="rounded-md border border-border bg-surface p-3">
          <Storefront size={28} weight="duotone" className="text-muted-foreground" />
        </div>
        <div>
          <h1 className="text-xl font-semibold">Nuvemshop</h1>
          {/*
            THE ACTUAL DESTINATION (#4357): store products do NOT go to CRM › Produtos.
            The initial load and webhook index the "Catálogo de produtos" source in the
            agent's library (`workers/rag-indexer.ts:672`); CRM › Produtos only reads
            `catalog_products`, populated manually or from spreadsheets. The old text
            sent people looking where the product never arrives.
          */}
          <p className="mt-1 text-sm text-muted-foreground">
            {translate(
              'Syncs orders and customers via OAuth + webhooks. The product catalog goes to AI Agent › Knowledge, in the "Product catalog" source — not to CRM › Products.',
              language,
            )}{" "}
            <Link className="underline" href="/app/ai/knowledge/sources">
              {translate("Open the source in Knowledge", language)}
            </Link>
          </p>
        </div>
      </header>

      {!configured ? (
        <Card>
          <CardHeader>
            <CardTitle>{translate("Integration not configured", language)}</CardTitle>
            <CardDescription>
              {translate("Configure", language)}{" "}
              <code className="rounded-md bg-muted px-1 py-0.5 text-xs">NUVEMSHOP_APP_ID</code>,{" "}
              <code className="rounded-md bg-muted px-1 py-0.5 text-xs">NUVEMSHOP_CLIENT_ID</code>{" "}
              {translate("and", language)}{" "}
              <code className="rounded-md bg-muted px-1 py-0.5 text-xs">
                NUVEMSHOP_CLIENT_SECRET
              </code>{" "}
              {translate("in", language)}{" "}
              <code className="rounded-md bg-muted px-1 py-0.5 text-xs">.env.local</code>{" "}
              {translate("to activate the integration.", language)}
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {translate("Get your credentials at", language)}{" "}
            <a
              className="underline"
              href="https://partners.tiendanube.com/"
              target="_blank"
              rel="noreferrer"
            >
              partners.tiendanube.com
            </a>
            .
          </CardContent>
        </Card>
      ) : !integration || integration.status === "disconnected" ? (
        <Card>
          <CardHeader>
            <CardTitle>{translate("Connect Nuvemshop", language)}</CardTitle>
            <CardDescription>
              {translate("You'll be redirected to authorize the app in your store.", language)}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ConnectButton disabled={!isAdmin} />
            {!isAdmin ? (
              <p className="text-xs text-muted-foreground">
                {translate("Only admins can connect integrations.", language)}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  {translate("Connected", language)}
                  <Badge variant="secondary">{integration.status}</Badge>
                </CardTitle>
                <CardDescription>
                  {translate("Store", language)} #{integration.store_metadata?.store_id ?? "—"} ·{" "}
                  {translate("last sync:", language)}{" "}
                  {integration.last_sync_at
                    ? new Date(integration.last_sync_at).toLocaleString(tagDeIdioma(language))
                    : "—"}
                </CardDescription>
              </div>
              {isAdmin ? <DisconnectButton /> : null}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div>
                <span className="font-medium">{translate("Scopes:", language)}</span>{" "}
                {integration.scopes.length > 0 ? (
                  <span className="text-muted-foreground">{integration.scopes.join(", ")}</span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </div>
              <div>
                <span className="font-medium">{translate("Registered webhooks:", language)}</span>{" "}
                <span className="text-muted-foreground">
                  {integration.webhook_subscriptions
                    ? Object.entries(integration.webhook_subscriptions).filter(
                        ([, v]) => v.id !== null,
                      ).length
                    : 0}{" "}
                  / 8
                </span>
              </div>
            </CardContent>
          </Card>
          <EstadoDoCatalogo podePreparar={canPrepare} />
        </div>
      )}
    </div>
  );
}
