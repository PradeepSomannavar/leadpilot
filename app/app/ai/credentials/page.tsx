import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CredentialRow } from "@/hooks/ai/useCredentials";
import { translate } from "@/lib/i18n/dicionario";
import { countBlockingUsage, type LinkedVersion } from "@/lib/ai/credentials/uso";
import { readJevConfig } from "@/lib/ai/decision/config";
import {
  hasClassifyingWorkflow,
  hasQueryableRouter,
  effectiveTaskState,
  CLOSED_ENROLLMENT_STATUSES,
  JEV_TASKS,
  isTaskLayerDisabled,
  isTaskMissingWorkflow,
  isTaskMissingRouter,
} from "@/lib/ai/decision/tarefas";
import { effectiveLayers } from "@/lib/agent-engine/guardrails/camadas-da-org";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolvePointModel } from "@/lib/ai/gateway-binding";
import { readEnvironment } from "@/lib/installation/ambiente";
import { logger } from "@/lib/logger";
import { createPkceSession, generateSiwcNonce, SIWC_DYNAMIC_CLIENT } from "@/lib/ai/points/pkce-da-assinatura";
import { readCodexLogin } from "@/lib/ai/credentials/login-codex";
import { readOrCreateSiwcHostId } from "@/lib/ai/credentials/host-siwc";
import { issueState } from "@/lib/calendar/google/estado";
import { env } from "@/lib/env";
import { SUBSCRIPTION_PROVIDER, CONVERSATION_PROVIDERS } from "@/lib/ai/points/provedores";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { CredentialsList } from "./_components/CredentialsList";
import { CodexLoginPanel } from "./_components/LoginCodexDashboard";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, organization_id, provider, label, api_key_last4, validated_at, validation_error, models_available, is_active, created_by, created_at, updated_at";

export default async function CredentialsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const idioma = user.idioma;
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("ai_provider_credentials_safe")
    .select(SAFE_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .order("created_at", { ascending: false });

  const allRows = (data ?? []) as CredentialRow[];

  // Installation toggle (#1672, items 6 and 9): when disabled, do not show
  // the subscription login row in the panel or the credentials list.
  const codexLoginModule = await isModuleEnabled(createAdminClient(), "login_codex");

  // The subscription login row is not an API key. It holds the organization's
  // token pair and belongs in the dedicated panel.
  const loginRow = codexLoginModule
    ? (allRows.find((c) => c.provider === SUBSCRIPTION_PROVIDER) ?? null)
    : null;
  const credentials = allRows.filter((c) => c.provider !== SUBSCRIPTION_PROVIDER);
  const canWrite = ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
  // Use the PKCE pair from this render. Generate the link and the paste
  // field's verifier together; they only work as a pair.
  let pkceSession: ReturnType<typeof createPkceSession> | null = null;
  let siwcAuthorized = false;
  if (codexLoginModule) {
    try {
      const admin = createAdminClient();
      const [hostId, tokens] = await Promise.all([
        readOrCreateSiwcHostId(admin),
        readCodexLogin({ admin, orgId: activeOrg.orgId }),
      ]);
      siwcAuthorized = tokens !== null;
      if (!hostId) throw new Error("host_siwc_nao_persistido");
      const clientId = tokens?.client_id;
      const nonce = generateSiwcNonce();
      pkceSession = createPkceSession(
        issueState(
          {
            organizationId: activeOrg.orgId,
            userId: user.id,
            authSessionId: clientId ?? SIWC_DYNAMIC_CLIENT,
          },
          { segredo: env.INTERNAL_SECRET, agora: new Date(), nonce },
        ),
        { nonce, ...(clientId ? { clientId } : {}), extAgentHostId: hostId },
      );
    } catch (err) {
      logger.warn("[ai/credentials] login SIWC indisponível (state/host do servidor)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Match DELETE and the `ON DELETE RESTRICT` foreign key. Every version
  // referencing the credential blocks deletion, not only the published one.
  let usageMap: Record<string, number> = {};
  if (credentials.length > 0) {
    const { data: linked } = await supabase
      .from("ai_agent_versions")
      .select("id, credential_id, version_number, status")
      .eq("organization_id", activeOrg.orgId)
      .in("credential_id", credentials.map((c) => c.id));
    usageMap = countBlockingUsage((linked ?? []) as unknown as LinkedVersion[]);
  }

  // Derive "Used in" and Jev's key deletion warning on the client from the
  // live list (`CredentialsList`).
  const { data: orgRow } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  const configDoJev = readJevConfig(orgRow?.settings);
  const jevEnabled = configDoJev.ligado;
  // Manipulation checks follow this layer: when it is off, the task does not run.
  // Do not fall back to the environment default, which enables it, on a read failure.
  const { data: layerRows, error: layersError } = jevEnabled
    ? await supabase.from("org_guardrail_layers").select("layer, enabled").eq("organization_id", activeOrg.orgId)
    : { data: null, error: null };
  const camadas = layersError ? null : effectiveLayers(layerRows ?? []);
  // Jev cannot choose an agent without an active router. Omit the task
  // when the read fails for the same reason.
  const { data: activeRouters, error: routersError } = jevEnabled
    ? await supabase
        .from("ai_routers")
        .select("id, intencoes:ai_router_members(count)")
        .eq("organization_id", activeOrg.orgId)
        .eq("is_active", true)
    : { data: null, error: null };
  const hasAskingRouter = !routersError && hasQueryableRouter(activeRouters ?? []);
  // A customer's reply is not classified unless a published follow-up has
  // the "Classify (AI)" step or someone is enrolled in a version that has it.
  const [{ data: publishedFlows, error: publishedError }, { data: runningVersions, error: runningError }] =
    jevEnabled
      ? await Promise.all([
          supabase
            .from("followup_flow_pointers")
            .select("versao:followup_flow_versions!followup_flow_pointers_active_version_id_fkey(graph)")
            .eq("organization_id", activeOrg.orgId)
            .eq("status", "active"),
          supabase
            .from("followup_flow_versions")
            .select("graph, inscricoes:followup_enrollments!inner(id)")
            .eq("organization_id", activeOrg.orgId)
            .not("inscricoes.status", "in", CLOSED_ENROLLMENT_STATUSES)
            .limit(1, { referencedTable: "inscricoes" }),
        ])
      : [{ data: null, error: null }, { data: null, error: null }];
  const flowsError = publishedError ?? runningError;
  const hasClassifyingFlow =
    !flowsError &&
    hasClassifyingWorkflow([...(publishedFlows ?? []), ...(runningVersions ?? []).map((version) => ({ versao: version }))]);
  if (layersError || routersError || flowsError) {
    logger.warn("credenciais: o \"Usada em\" do Jev saiu sem conferir a camada, o roteador ou os follow-ups", {
      organization_id: activeOrg.orgId,
      camadas: layersError?.message ?? null,
      roteadores: routersError?.message ?? null,
      fluxos: flowsError?.message ?? null,
    });
  }
  // Ask the same question as the worker: can the primary AI evaluate without Jev's key?
  const jev = jevEnabled
    ? {
        // Jev's provider determines which credential the list marks as his.
        origem: configDoJev.origem,
        // Include only the tasks that currently use the key.
        tarefas: JEV_TASKS.filter(
          (t) =>
            effectiveTaskState(configDoJev, t) !== "desligada" &&
            (camadas === null ? t.camada === undefined : !isTaskLayerDisabled(t, camadas)) &&
            !isTaskMissingRouter(t, hasAskingRouter) &&
            !isTaskMissingWorkflow(t, hasClassifyingFlow),
        ).map((t) => t.rotulo),
        temIaPrincipal:
          (await resolvePointModel("sentiment_classify", activeOrg.orgId, DEFAULT_CLASSIFIER_MODEL, {
            naFaltaUsarOPadraoDaOrganizacao: true,
          })) !== null,
      }
    : null;

  // The `.env` key also counts as primary AI. Otherwise the list would report
  // missing AI to anyone using the key supplied during installation.
  const environment = readEnvironment();
  const installationHasAi =
    environment.gateway || Object.values(environment.chavesDeProvedor).some(Boolean);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{translate("AI access keys", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {/* Use the source provider list. The hand-written text still said
              three when there were already five. */}
          {translate(
            "The AI account is yours: you sign up directly with {provedores} and paste the key here. The key is stored encrypted and never appears on screen again after it's saved — not even for you. Jev (TypeSafe) doesn't talk to the customer: its key is only used for quick decisions.",
            idioma,
          ).replace(
            "{provedores}",
            new Intl.ListFormat(tagDeIdioma(idioma), { type: "disjunction" }).format(
              CONVERSATION_PROVIDERS.map((p) => p.rotulo),
            ),
          )}
        </p>
      </header>
      {/* Notice for people who cannot see the panel (#4438). #1672 hides the
          subscription login when disabled, but without an explanation people
          looking for ChatGPT subscriptions assumed the feature did not exist.
          Explain what it does and where to enable it without exposing a
          connection panel or token. Show this only while the module is off;
          when enabled the screen is unchanged. */}
      {!codexLoginModule && (
        <Card data-testid="aviso-login-codex-desligado">
          <CardHeader>
            <CardTitle>{translate("ChatGPT subscription", idioma)}</CardTitle>
            <CardDescription>
              {translate(
                "When on, the ChatGPT subscription lets the agent reply using your company's ChatGPT account, instead of an organization API key. Each company connects its own account on this screen once the feature is on.",
                idioma,
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              {translate(
                "This feature is off by default: whoever manages the installation turns it on in Administration › Optional features (/admin/sistema).",
                idioma,
              )}
            </p>
            <p>
              {translate(
                "If you don't manage this installation, ask that person to turn the feature on. After that, the panel to connect the account appears on this screen.",
                idioma,
              )}
            </p>
          </CardContent>
        </Card>
      )}
      {codexLoginModule && pkceSession && (
        <CodexLoginPanel
          url={pkceSession.url}
          codeVerifier={pkceSession.codeVerifier}
          conectado={loginRow !== null}
          validada={loginRow?.validated_at != null}
          siwcAutorizado={siwcAuthorized}
        />
      )}
      <CredentialsList
        initialData={credentials}
        canWrite={canWrite}
        usageMap={usageMap}
        jev={jev}
        instalacaoTemIa={installationHasAi}
      />
    </div>
  );
}
