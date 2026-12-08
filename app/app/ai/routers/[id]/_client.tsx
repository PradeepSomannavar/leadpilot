"use client";
import { senderRoutesSchema, type SenderRoute } from "@/lib/ai/agents/sender-routes";
import * as React from "react";
import Link from "next/link";
import { useRouter as useNextRouter } from "next/navigation";
import { useExamplePhone } from "@/hooks/contacts/useTelefoneExemplo";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ArrowRight, CaretLeft, Info, Plus, Trash, Warning } from "@/lib/ui/icons";
import { randomId } from "@/lib/random-id";
import { useAuth, usePermission } from "@/hooks/auth/AuthProvider";
import {
  useRouter as useRouterData,
  useUpdateRouter,
  useDeleteRouter,
  useSaveMembers,
  useTestRouter,
  usePipelineStageSummaries,
  type RouterDetailState,
  type RouterMemberInput,
  type RouterTestResult,
} from "@/hooks/ai/useRouters";
import type { ClassifierModelOption } from "@/lib/ai/classifier-models";
import type { ChannelSessionLite } from "../../agents/[id]/_components/AgentForm";
import { useFollowupFlows } from "@/hooks/followup/useFollowupFlows";
// #2155 — destination pipeline/stage for the intent: the card goes to the product pipeline.
import { usePipelines } from "@/hooks/webhooks/useWebhookSources";
import { useT } from "@/hooks/i18n/useT";
import type { NumberWithoutRouter } from "../estado-dos-numeros";

interface AgentLite {
  id: string;
  name: string;
}

interface Props {
  routerId: string;
  initialState: RouterDetailState;
  agents: AgentLite[];
  channelSessions: ChannelSessionLite[];
  /** Only models this organization can use; see lib/ai/classifier-models. */
  classifierModels: ClassifierModelOption[];
  /**
   * #4340 — this router's `channel_session` is no longer in the list of
   * available channels (archived/removed).
   */
  numeroRemovido?: boolean;
  /**
   * #4340 — active numbers in this organization without a router, eligible
   * destinations for "move router to the new number."
   */
  numerosLivres?: NumberWithoutRouter[];
}

interface DraftMember extends RouterMemberInput {
  key: string;
}

const NONE = "__none__";
/** "Let the system choose"—store null in both fields and return to the default. */
const AUTO = "__auto__";

/**
 * The selector key carries BOTH provider and model (`provider::model_id`)
 * because they must be saved together:
 */
function classifierKeyFrom(config: Record<string, unknown> | null | undefined): string {
  const cfg = config ?? {};
  const model = cfg["classifier_model"];
  const provider = cfg["classifier_provider"];
  if (typeof model !== "string" || model.trim() === "") return AUTO;
  if (typeof provider !== "string" || provider.trim() === "") return AUTO;
  return `${provider}::${model}`;
}

/**
 * #2415 — the fields compared by the baseline, `currentMembers` (PUT payload),
 * and rehydration: the same member input/output fields.
 */
function memberFields(m: {
  agent_id: string;
  intent_name: string;
  intent_description: string;
  examples: string[];
  flow_pointer_id?: string | null;
  pipeline_id?: string | null;
  stage_id?: string | null;
}): RouterMemberInput {
  return {
    agent_id: m.agent_id,
    intent_name: m.intent_name,
    intent_description: m.intent_description,
    examples: m.examples,
    flow_pointer_id: m.flow_pointer_id ?? null,
    pipeline_id: m.pipeline_id ?? null,
    stage_id: m.stage_id ?? null,
  };
}

export function RouterEditorClient({
  routerId,
  initialState,
  agents,
  channelSessions,
  classifierModels,
  numeroRemovido: numberRemoved = false,
  numerosLivres: availableNumbers = [],
}: Props) {
  const t = useT();
  const nextRouter = useNextRouter();
  const canManage = usePermission("ai.routers.manage");
  const canTest = usePermission("ai.routers.view");
  const { data } = useRouterData(routerId, initialState);
  const router = data?.router ?? initialState.router;
  const members = data?.members ?? initialState.members;

  const channel = channelSessions.find((c) => c.id === router.channel_session_id);
  const examplePhone = useExamplePhone();

  const [senderRoutes, setSenderRoutes] = React.useState<SenderRoute[]>(() => {
    const parsed = senderRoutesSchema.safeParse(router.config?.sender_routes ?? []);
    return parsed.success ? parsed.data : [];
  });
  const routesDirty =
    JSON.stringify(senderRoutes) !== JSON.stringify(router.config?.sender_routes ?? []);
  const [name, setName] = React.useState(router.name);
  const [isActive, setIsActive] = React.useState(router.is_active);
  // #4363 — the message the CUSTOMER sees when the classifier changes who
  // handles the conversation. `""` means disabled (the default):
  const [customerHandoffCopy, setCustomerHandoffCopy] = React.useState(
    router.passagem_ao_cliente ?? "",
  );
  const [fallbackAgentId, setFallbackAgentId] = React.useState(router.fallback_agent_id ?? "");
  // One key for both fields: selecting a model without its provider sends the
  // ID to the organization's provider, causing classification to always fail.
  const [classifier, setClassifier] = React.useState(() => classifierKeyFrom(router.config));
  const [contextMessageCount, setContextMessageCount] = React.useState(() =>
    typeof router.config?.context_message_count === "number"
      ? router.config.context_message_count
      : 4,
  );
  const [draftMembers, setDraftMembers] = React.useState<DraftMember[]>(() =>
    members.map((m) => ({ ...m, key: m.id })),
  );
  // #2415 — initial SSR state and the React Query response may differ (the
  // page.tsx SELECT did not include pipeline_id/stage_id).
  const prevMembers = React.useRef(members);
  React.useEffect(() => {
    const previous = prevMembers.current;
    if (previous === members) return;
    prevMembers.current = members;
    setDraftMembers((prev) => {
      const stillMatchesPrevious =
        JSON.stringify(prev.map(memberFields)) === JSON.stringify(previous.map(memberFields));
      if (!stillMatchesPrevious) return prev;
      return members.map((m) => ({ ...m, key: m.id }));
    });
  }, [members]);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [testMessage, setTestMessage] = React.useState("");
  // #4340 — destination for the move action. If only one number is available,
  // preselect it so the common case takes a single click.
  const [newNumber, setNewNumber] = React.useState(
    availableNumbers.length === 1 ? availableNumbers[0]!.id : "",
  );
  const [movingNumber, setMovingNumber] = React.useState(false);

  const updateRouter = useUpdateRouter(routerId);
  const deleteRouter = useDeleteRouter();
  const saveMembers = useSaveMembers(routerId);
  const testRouter = useTestRouter(routerId);
  // Available support flows to link to an intent (surface=atendimento).
  // When the module is disabled, the selector is not rendered:
  const { activeOrg } = useAuth();
  const flowsEnabled = activeOrg?.modulos_ligados?.includes("fluxos_atendimento") === true;
  const { data: supportFlows } = useFollowupFlows({
    surface: "atendimento",
    enabled: flowsEnabled,
  });

  const baseline = React.useMemo(
    () => ({
      name: router.name,
      isActive: router.is_active,
      fallbackAgentId: router.fallback_agent_id ?? "",
      classifier: classifierKeyFrom(router.config),
      contextMessageCount:
        typeof router.config?.context_message_count === "number"
          ? router.config.context_message_count
          : 4,
      passagemAoCliente: router.passagem_ao_cliente ?? "",
      members: members.map(memberFields),
    }),
    [router, members],
  );

  const currentMembers = draftMembers.map(memberFields);

  const dirty =
    routesDirty ||
    name !== baseline.name ||
    isActive !== baseline.isActive ||
    fallbackAgentId !== baseline.fallbackAgentId ||
    classifier !== baseline.classifier ||
    contextMessageCount !== baseline.contextMessageCount ||
    customerHandoffCopy !== baseline.passagemAoCliente ||
    JSON.stringify(currentMembers) !== JSON.stringify(baseline.members);

  const memberErrors = draftMembers.map((m) => {
    if (!m.agent_id) return t("Choose the agent that handles this intent.");
    if (m.intent_name.trim().length === 0) return t("Give the intent a short name.");
    if (m.intent_description.trim().length === 0)
      return t("Describe when the AI should choose this intent.");
    return null;
  });
  const duplicateNames = new Set(
    draftMembers
      .map((m) => m.intent_name.trim().toLowerCase())
      .filter((n, i, arr) => n.length > 0 && arr.indexOf(n) !== i),
  );
  const isValid =
    senderRoutesSchema.safeParse(senderRoutes).success &&
    (!senderRoutes.length ||
      (!!fallbackAgentId && !senderRoutes.some((r) => r.agent_id === fallbackAgentId))) &&
    name.trim().length > 0 &&
    memberErrors.every((e) => e === null) &&
    draftMembers.every((m) => !duplicateNames.has(m.intent_name.trim().toLowerCase()));

  const saving = updateRouter.isPending || saveMembers.isPending;

  function patchMember(key: string, patch: Partial<DraftMember>) {
    setDraftMembers((prev) => prev.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  }

  function addMember() {
    setDraftMembers((prev) => [
      ...prev,
      {
        key: randomId(),
        agent_id: "",
        intent_name: "",
        intent_description: "",
        examples: [],
        flow_pointer_id: null,
        pipeline_id: null,
        stage_id: null,
      },
    ]);
  }

  function removeMember(key: string) {
    setDraftMembers((prev) => prev.filter((m) => m.key !== key));
  }

  async function handleSave() {
    if (!isValid) {
      toast.error(t("Resolve the highlighted fields before saving."));
      return;
    }
    try {
      if (
        routesDirty ||
        name !== baseline.name ||
        isActive !== baseline.isActive ||
        fallbackAgentId !== baseline.fallbackAgentId ||
        classifier !== baseline.classifier ||
        contextMessageCount !== baseline.contextMessageCount ||
        customerHandoffCopy !== baseline.passagemAoCliente
      ) {
        const [provider, modelId] = classifier.split("::");
        await updateRouter.mutateAsync({
          name,
          is_active: isActive,
          fallback_agent_id: fallbackAgentId || null,
          // #4363 — an empty field DISABLES the message (the PATCH stores
          // `null`), preserving the product default and previous behavior.
          passagem_ao_cliente: customerHandoffCopy.trim() === "" ? null : customerHandoffCopy.trim(),
          // PATCH merges `config` with the existing value, so sending only
          // these fields preserves sticky/min_confidence.
          config: {
            ...(classifier === AUTO
              ? { classifier_model: null, classifier_provider: null }
              : { classifier_model: modelId, classifier_provider: provider }),
            context_message_count: contextMessageCount,
            sender_routes: senderRoutes,
          },
        });
      }
      if (JSON.stringify(currentMembers) !== JSON.stringify(baseline.members)) {
        await saveMembers.mutateAsync(currentMembers);
      }
      toast.success(t("Router saved."));
    } catch (err) {
      showApiError(err);
    }
  }

  /** #4340 — move the router to the replacement number. */
  async function handleMoveToNumber() {
    if (!newNumber) return;
    setMovingNumber(true);
    try {
      await updateRouter.mutateAsync({ channel_session_id: newNumber });
      toast.success(t("Router moved to the new number."));
      setNewNumber("");
      // The removed-number notice and available numbers come from SSR
      // (page.tsx); invalidating React Query does not recalculate them.
      nextRouter.refresh();
    } catch (err) {
      showApiError(err);
    } finally {
      setMovingNumber(false);
    }
  }

  function handleDelete() {
    deleteRouter.mutate(routerId, {
      onSuccess: () => {
        toast.success(t("Router removed."));
        nextRouter.push("/app/ai/routers");
      },
      onError: showApiError,
    });
  }

  function handleTest() {
    if (!testMessage.trim()) return;
    testRouter.mutate(testMessage, { onError: showApiError });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Link
            href="/app/ai/routers"
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <CaretLeft size={14} aria-hidden /> {t("Routers")}
          </Link>
          {/* Effective state: a removed number cannot route, regardless of the row's setting. */}
          <Badge
            variant={router.is_active && !numberRemoved ? "success" : "neutral"}
            className="text-xs"
            data-testid="estado-do-roteador"
          >
            {router.is_active && !numberRemoved ? t("active") : t("inactive")}
          </Badge>
        </div>
        {canManage && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDeleteOpen(true)}
            className="text-destructive"
          >
            <Trash /> {t("Delete router")}
          </Button>
        )}
      </div>

      {numberRemoved && (
        <Card
          className="flex flex-col gap-1 border-amber-500/40 bg-amber-500/5 p-4"
          data-testid="numero-removido"
        >
          <p className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
            <Warning size={16} aria-hidden /> {t("This router points to a removed number")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              "No conversation reaches this router: the number was removed from WhatsApp. Move the router to the new number so conversations get classified again — otherwise, they fall to the number's main agent, with no intent decision.",
            )}
          </p>
          {canManage && availableNumbers.length > 0 ? (
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="w-full space-y-1 sm:max-w-xs">
                <Label htmlFor="router-novo-numero">{t("New number")}</Label>
                <Select value={newNumber || undefined} onValueChange={setNewNumber}>
                  <SelectTrigger id="router-novo-numero">
                    <SelectValue placeholder={t("Select a number")} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableNumbers.map((numero) => (
                      <SelectItem key={numero.id} value={numero.id}>
                        {numero.rotulo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                onClick={handleMoveToNumber}
                disabled={!newNumber || movingNumber || updateRouter.isPending}
                data-testid="mover-roteador-de-numero"
              >
                <ArrowRight /> {t("Move router to this number")}
              </Button>
            </div>
          ) : null}
          {canManage && availableNumbers.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("No free number to move to: connect the new number in Channels.")}
            </p>
          ) : null}
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Identification")}</h3>
            <div className="space-y-1">
              <Label htmlFor="router-name">{t("Name")}</Label>
              <Input
                id="router-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canManage}
                maxLength={120}
              />
            </div>
            <div className="space-y-1">
              <Label>{t("WhatsApp number")}</Label>
              <p className="rounded-md border border-border/60 px-3 py-2 text-sm text-muted-foreground">
                {channel
                  ? `${channel.display_name}${channel.phone_number ? ` · ${channel.phone_number}` : ""}`
                  : t("Number removed")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  "The number can't be changed once created — create another router for a different number.",
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="router-active"
                checked={isActive}
                onCheckedChange={setIsActive}
                disabled={!canManage}
              />
              <Label htmlFor="router-active">
                {isActive
                  ? t("Active — it's routing conversations for this number")
                  : t("Inactive — it doesn't route anything")}
              </Label>
            </div>
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Handoff message to the customer")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Sent once, to the customer, when the intent of their message moves the conversation to another agent in the router. Write it in the language you support customers in.",
              )}
            </p>
            <div className="space-y-1">
              <Label htmlFor="router-passagem">{t("Sentence sent on handoff")}</Label>
              <Textarea
                id="router-passagem"
                value={customerHandoffCopy}
                onChange={(e) => setCustomerHandoffCopy(e.target.value)}
                disabled={!canManage}
                maxLength={1200}
                rows={3}
                placeholder={t("E.g.: You're now talking to the support team. I've already passed your case to them.")}
              />
              <p className="text-xs text-muted-foreground">
                {customerHandoffCopy.trim() === ""
                  ? t("Off: the new agent introduces itself in its own words.")
                  : t("On: the customer receives this sentence once, before the new agent's reply.")}
              </p>
            </div>
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Agent by sender number")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "With rules in this list, the phone linked to the conversation picks the agent before the AI does. Other numbers use the public fallback. Intents, campaigns and the previous agent don't change this choice.",
              )}
            </p>
            {senderRoutes.map((route, index) => (
              <div key={index} className="space-y-2 rounded-md border p-2">
                <Label htmlFor={`sender-phone-${index}`}>{t("Phone with country code")}</Label>
                <Input
                  id={`sender-phone-${index}`}
                  value={route.phone ?? ""}
                  placeholder={examplePhone}
                  disabled={!canManage}
                  onChange={(e) =>
                    setSenderRoutes((prev) =>
                      prev.map((r, i) => (i === index ? { ...r, phone: e.target.value } : r)),
                    )
                  }
                />
                <Label htmlFor={`sender-agent-${index}`}>{t("Reserved agent")}</Label>
                <Select
                  value={route.agent_id || NONE}
                  disabled={!canManage}
                  onValueChange={(value) =>
                    setSenderRoutes((prev) =>
                      prev.map((r, i) => (i === index ? { ...r, agent_id: value } : r)),
                    )
                  }
                >
                  <SelectTrigger id={`sender-agent-${index}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t("Choose an agent")}</SelectItem>
                    {agents.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  disabled={!canManage}
                  onClick={() => setSenderRoutes((prev) => prev.filter((_, i) => i !== index))}
                >
                  {t("Remove sender rule")}
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              disabled={!canManage || senderRoutes.length >= 100}
              onClick={() => setSenderRoutes((prev) => [...prev, { phone: "", agent_id: "" }])}
            >
              {t("Add sender number")}
            </Button>
            {senderRoutes.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t(
                  "Choose below a public fallback different from the reserved agents. Save before testing. The text classification test doesn't simulate the source number.",
                )}
              </p>
            )}
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Model that identifies the intent")}</h3>
            <div className="space-y-1">
              <Label htmlFor="router-classifier">{t("Classifier model")}</Label>
              <Select
                value={classifier}
                onValueChange={setClassifier}
                disabled={!canManage || classifierModels.length === 0}
              >
                <SelectTrigger id="router-classifier">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO}>
                    {t("Automatic — uses the organization's provider")}
                  </SelectItem>
                  {classifierModels.map((m) => (
                    <SelectItem
                      key={`${m.provider}::${m.model_id}`}
                      value={`${m.provider}::${m.model_id}`}
                    >
                      {m.display_name} · {m.provider}
                      {m.origem === "plataforma" ? ` (${t("this installation's key")})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {classifierModels.length === 0
                  ? t(
                      "No usable AI key in this organization — register one in AI Agents › Credentials to choose a model.",
                    )
                  : t(
                      "Only models from providers with a key registered here appear. If the provider's account is out of credit, identification fails and everything falls back.",
                    )}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="router-context-count">
                {t("Previous messages for routing")}
              </Label>
              <Input
                id="router-context-count"
                type="number"
                min={0}
                max={16}
                step={1}
                value={contextMessageCount}
                disabled={!canManage}
                onChange={(e) =>
                  setContextMessageCount(Math.max(0, Math.min(16, Number(e.target.value) || 0)))
                }
              />
              <p className="text-xs text-muted-foreground">
                {t("In addition to the current message; includes customer and agent.")}
              </p>
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">{t("How it works")}</summary>
                {t(
                  "Applies to your usual AI, which classifies using these previous messages. Jev receives only the current message. More messages can increase cost and delay.",
                )}
              </details>
            </div>
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("If no intent matches")}</h3>
            <div className="space-y-1">
              <Label htmlFor="router-fallback">{t("Fallback agent")}</Label>
              <Select
                value={fallbackAgentId || NONE}
                onValueChange={(v) => setFallbackAgentId(v === NONE ? "" : v)}
                disabled={!canManage}
              >
                <SelectTrigger id="router-fallback">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>
                    {t("None — responds with the default support")}
                  </SelectItem>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {t(
                  "When the AI isn't sure what the customer wants, it calls this agent instead of getting stuck.",
                )}
              </p>
            </div>
          </Card>

          <TestPanel
            isActive={router.is_active}
            canTest={canTest}
            message={testMessage}
            onMessageChange={setTestMessage}
            onTest={handleTest}
            result={testRouter.data}
            pending={testRouter.isPending}
          />
        </div>

        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-medium">{t("Intents")}</h3>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Each intent describes a situation and says which agent should take over the conversation when the customer wants that.",
                  )}
                </p>
              </div>
              {canManage && (
                <Button variant="outline" size="sm" onClick={addMember} className="shrink-0">
                  <Plus /> {t("Intent")}
                </Button>
              )}
            </div>

            {draftMembers.length === 0 ? (
              <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
                {t(
                  "No intents yet. Without intents, every conversation goes straight to the fallback agent (or gets no automatic response, if you don't choose one).",
                )}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {draftMembers.map((m, i) => (
                  <li key={m.key} className="rounded-md border border-border/60 p-3">
                    <IntentRow
                      member={m}
                      agents={agents}
                      flows={flowsEnabled ? (supportFlows ?? []) : null}
                      disabled={!canManage}
                      error={memberErrors[i] ?? null}
                      duplicate={duplicateNames.has(m.intent_name.trim().toLowerCase())}
                      onChange={(patch) => patchMember(m.key, patch)}
                      onRemove={() => removeMember(m.key)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {canManage && (
            <div className="flex sm:justify-end">
              <Button
                onClick={handleSave}
                disabled={!dirty || !isValid || saving}
                className="w-full sm:w-auto"
              >
                {saving ? t("Saving…") : t("Save")}
              </Button>
            </div>
          )}
        </div>
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Delete")} &ldquo;{router.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "The number goes back to being handled by the agents' normal triggers (without intent-based routing). This router's intents are deleted along with it. This can't be undone.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>{t("Delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * #2155 — where the CARD goes when an intent matches. Without a destination,
 * the agent is selected and the deal stays in the intake pipeline (the issue):
 */
function DestinoDoCard({
  pipelineId,
  stageId,
  disabled,
  onChange,
}: {
  pipelineId: string | null;
  stageId: string | null;
  disabled: boolean;
  onChange: (patch: Partial<DraftMember>) => void;
}) {
  const t = useT();
  const { data: pipelinesRes } = usePipelines();
  const pipelines = pipelinesRes?.data ?? [];
  // #2569 — stages come from the pipeline's LIGHTWEIGHT route, not the full board:
  const { data: pipelineStages } = usePipelineStageSummaries(pipelineId);
  const stages = pipelineStages ?? [];
  /**
   * #2569 — the stored ID is authoritative; the pipeline/stage list supplies
   * the NAME later.
   */
  const pipelineLabel =
    pipelineId === null
      ? undefined
      : (pipelines.find((pl) => pl.id === pipelineId)?.name ?? t("Selected pipeline"));
  const stageLabel =
    stageId === null
      ? t("First open stage")
      : (stages.find((st) => st.id === stageId)?.name ?? t("Selected stage"));
  return (
    <div className="flex flex-wrap items-end gap-2" data-testid="seletor-de-destino">
      <div className="min-w-48 flex-1 space-y-1">
        <Label>{t("Destination pipeline (optional)")}</Label>
        <Select
          value={pipelineId ?? NONE}
          onValueChange={(v) =>
            // Changing the pipeline invalidates the stage; it does not belong
            // to the new pipeline.
            onChange(
              v === NONE
                ? { pipeline_id: null, stage_id: null }
                : { pipeline_id: v, stage_id: null },
            )
          }
          disabled={disabled}
        >
          <SelectTrigger aria-label={t("Destination pipeline (optional)")}>
            <SelectValue placeholder={t("No destination — just choose the agent")}>{pipelineLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t("No destination — just choose the agent")}</SelectItem>
            {pipelines.map((pl) => (
              <SelectItem key={pl.id} value={pl.id}>
                {pl.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {pipelineId !== null && (
        <div className="min-w-40 flex-1 space-y-1">
          <Label>{t("Destination stage")}</Label>
          <Select
            value={stageId ?? AUTO}
            onValueChange={(v) => onChange({ stage_id: v === AUTO ? null : v })}
            disabled={disabled}
          >
            <SelectTrigger aria-label={t("Destination stage")}>
              <SelectValue placeholder={t("First open stage")}>{stageLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO}>{t("First open stage")}</SelectItem>
              {stages.map((st) => (
                <SelectItem key={st.id} value={st.id}>
                  {st.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}

function IntentRow({
  member,
  agents,
  flows,
  disabled,
  error,
  duplicate,
  onChange,
  onRemove,
}: {
  member: DraftMember;
  agents: AgentLite[];
/** `null` means the flow module is off, so the selector is hidden. */
  flows: Array<{ id: string; name: string }> | null;
  disabled: boolean;
  error: string | null;
  duplicate: boolean;
  onChange: (patch: Partial<DraftMember>) => void;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="flex-1 space-y-1">
          <Label>{t("Intent name")}</Label>
          <Input
            value={member.intent_name}
            onChange={(e) => onChange({ intent_name: e.target.value })}
            placeholder={t("E.g.: wants to buy")}
            disabled={disabled}
            maxLength={120}
            aria-invalid={duplicate}
          />
        </div>
        <div className="flex-1 space-y-1">
          <Label>{t("Agent that handles it")}</Label>
          <Select
            value={member.agent_id || undefined}
            onValueChange={(v) => onChange({ agent_id: v })}
            disabled={disabled}
          >
            <SelectTrigger>
              <SelectValue placeholder={t("Select the agent")} />
            </SelectTrigger>
            <SelectContent>
              {agents.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!disabled && (
          <Button
            variant="ghost"
            size="icon"
            className="mt-5 shrink-0"
            onClick={onRemove}
            aria-label={t("Remove intent")}
          >
            <Trash />
          </Button>
        )}
      </div>
      <div className="space-y-1">
        <Label>{t("When to choose this intent")}</Label>
        <Textarea
          value={member.intent_description}
          onChange={(e) => onChange({ intent_description: e.target.value })}
          placeholder={t(
            "Write it as you'd explain to a new agent: what situation makes the client land here.",
          )}
          disabled={disabled}
          rows={2}
          maxLength={2000}
        />
      </div>
      {flows !== null && (
        <div className="space-y-1" data-testid="seletor-de-roteiro">
          <Label>{t("Support flow (optional)")}</Label>
          <Select
            value={member.flow_pointer_id ?? NONE}
            onValueChange={(v) => onChange({ flow_pointer_id: v === NONE ? null : v })}
            disabled={disabled}
          >
            <SelectTrigger>
              <SelectValue placeholder={t("None — just routes to the agent")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("None — just routes to the agent")}</SelectItem>
              {flows.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {t(
              "When the intent matches, this flow starts and its questions guide the conversation until the client finishes.",
            )}
          </p>
        </div>
      )}
      <DestinoDoCard
        pipelineId={member.pipeline_id ?? null}
        stageId={member.stage_id ?? null}
        disabled={disabled}
        onChange={onChange}
      />
      <ExamplesInput
        value={member.examples}
        onChange={(examples) => onChange({ examples })}
        disabled={disabled}
      />
      {duplicate ? (
        <p className="text-xs text-destructive">{t("Another intent with this name already exists.")}</p>
      ) : error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : null}
    </div>
  );
}

function ExamplesInput({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState("");

  function add(ex: string) {
    const trimmed = ex.trim();
    if (!trimmed || value.includes(trimmed) || value.length >= 10) return;
    onChange([...value, trimmed]);
    setDraft("");
  }

  function remove(ex: string) {
    onChange(value.filter((x) => x !== ex));
  }

  return (
    <div className="space-y-1">
      <Label>{t("Example phrases (optional)")}</Label>
      <div className="flex flex-wrap gap-1 rounded-md border border-border/60 p-2">
        {value.map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => !disabled && remove(ex)}
            className="group flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs hover:bg-destructive/15"
            disabled={disabled}
            aria-label={`${t("Remove example")} ${ex}`}
          >
            {ex}
            <span className="text-muted-foreground group-hover:text-destructive">×</span>
          </button>
        ))}
        {value.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("No example phrases.")}</span>
        ) : null}
      </div>
      {!disabled && (
        <div className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(draft);
              }
            }}
            placeholder={t("E.g.: how much does it cost? (Enter)")}
            disabled={value.length >= 10}
            maxLength={200}
          />
          <button
            type="button"
            className="rounded-md border border-border/60 px-3 text-xs hover:bg-muted"
            onClick={() => add(draft)}
            disabled={draft.trim() === ""}
          >
            {t("Add")}
          </button>
        </div>
      )}
    </div>
  );
}

function TestPanel({
  isActive,
  canTest,
  message,
  onMessageChange,
  onTest,
  result,
  pending,
}: {
  isActive: boolean;
  canTest: boolean;
  message: string;
  onMessageChange: (v: string) => void;
  onTest: () => void;
  /**
   * Use the hook's type instead of redeclaring it here. Duplicated
   * declarations of the same contract drifted when changes updated only one.
   */
  result: RouterTestResult | undefined;
  pending: boolean;
}) {
  const t = useT();
  // Guard on TRUST, not the neighboring field. Previously all three renders
  // checked `intent_name` and happened to agree.
  const threshold = result?.jev?.decide ? result.jev : result;
  const confidence = threshold?.confidence ?? null;
  const belowMinimum =
    confidence !== null && result !== undefined && confidence < result.min_confidence;
  return (
    <Card className="space-y-3 p-4">
      <CardHeader className="p-0">
        <CardTitle className="text-sm">{t("Test classification")}</CardTitle>
        <CardDescription>
          {t(
            "Write a sentence the way a client would, and see which intent and which agent the router would choose — without affecting any real conversation.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 p-0">
        {!isActive && (
          <div className="flex items-start gap-2 rounded-md bg-accent-soft p-3 text-xs text-text-muted">
            <Info className="mt-0.5 shrink-0" aria-hidden />
            <p>{t("Turn on the router to test the classification.")}</p>
          </div>
        )}
        <Textarea
          value={message}
          onChange={(e) => onMessageChange(e.target.value)}
          placeholder={t("E.g.: hi, I want to know the price of the premium plan")}
          rows={2}
          maxLength={4000}
          disabled={!canTest || !isActive}
        />
        <Button
          variant="outline"
          size="sm"
          onClick={onTest}
          disabled={!canTest || !isActive || pending || !message.trim()}
        >
          {pending ? t("Testing…") : t("Test classification")}
          {!pending && <ArrowRight />}
        </Button>
        {result && (
          <div
            className="rounded-md border border-border/60 p-3 text-sm"
            data-testid="teste-resultado"
          >
            <p>
              {t("Intent")}:{" "}
              <span className="font-medium">{threshold?.intent_name ?? t("none matched")}</span>
              {confidence !== null && (
                <span className="ml-2 text-xs text-muted-foreground">
                  {t("confidence")} {(confidence * 100).toFixed(0)}%
                </span>
              )}
            </p>
            {belowMinimum && confidence !== null && (
              <p className="text-xs text-amber-600">
                {t("Confidence")} {(confidence * 100).toFixed(0)}% — {t("below the minimum of")}{" "}
                {(result.min_confidence * 100).toFixed(0)}%,{" "}
                {t("would fall into standard support in production.")}
              </p>
            )}
            <p>
              {t("Agent that would respond")}:{" "}
              <span className="font-medium" data-testid="teste-agente-que-atenderia">
                {threshold?.agent_name ?? t("none (no fallback)")}
              </span>
            </p>
          </div>
        )}
        {result?.jev && <SideBySideChoices result={result} jev={result.jev} />}
      </CardContent>
    </Card>
  );
}

/**
 * Show the usual AI's choice and Jev's side by side in the same sentence.
 * This lets the person configuring the router see whether both would send
 * the customer to the SAME agent before ...
 */
function SideBySideChoices({
  result,
  jev,
}: {
  result: RouterTestResult;
  jev: NonNullable<RouterTestResult["jev"]>;
}) {
  const t = useT();
  const porcento = (n: number) => `${(n * 100).toFixed(0)}%`;
  const jevBelowMinimum =
    jev.intent_name !== null && jev.confidence !== null && jev.confidence < result.min_confidence;
  // Apply the same marker to both sides. When deciding, the block above reads
  // only Jev, leaving the usual AI's below-threshold fallback unexplained.
  const aiBelowMinimum =
    result.intent_name !== null &&
    result.confidence !== null &&
    result.confidence < result.min_confidence;
  return (
    <div className="grid gap-2 sm:grid-cols-2" data-testid="teste-com-o-jev">
      <div
        className="rounded-md border border-border/60 p-3 text-sm"
        data-testid="teste-escolha-da-ia"
      >
        <p className="text-xs text-muted-foreground">{t("Your AI chose")}</p>
        <p className="font-medium">
          {result.ia_consultada === false
            ? t("There was no need to consult the usual AI.")
            : result.confidence === null
              ? t("did not respond")
              : (result.agent_name ?? t("none (no fallback)"))}
        </p>
        {result.confidence !== null && (
          <p className="text-xs text-muted-foreground">
            {result.intent_name ?? t("no intent")} · {porcento(result.confidence)}
            {aiBelowMinimum && ` — ${t("below the minimum")}`}
          </p>
        )}
      </div>
      <div
        className="rounded-md border border-border/60 p-3 text-sm"
        data-testid="teste-escolha-do-jev"
      >
        <p className="text-xs text-muted-foreground">{t("Jev chose")}</p>
        <p className="font-medium">
          {jev.respondeu ? (jev.agent_name ?? t("none (no fallback)")) : t("did not respond")}
        </p>
        {/* Without a reason, "did not respond" led nowhere. The cause (key,
            credit, or router without intents) is shown on Jev's card. */}
        {!jev.respondeu && (
          <Link className="text-xs underline underline-offset-4" href="/app/ai/providers">
            {t("See the reason on Jev’s card")}
          </Link>
        )}
        {jev.respondeu && jev.confidence !== null && (
          <p className="text-xs text-muted-foreground">
            {jev.intent_name ?? t("no intent")} · {porcento(jev.confidence)}
            {jevBelowMinimum && ` — ${t("below the minimum")}`}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2" data-testid="teste-quem-decide">
        {result.modo_roteador === "sob_demanda" && jev.estado === "decidindo"
          ? jev.decide
            ? t("Jev decided on its own; the usual AI wasn't called.")
            : t(
                "Jev needed a fallback. The usual AI was consulted; without a valid response, the router's fallback rules apply.",
              )
          : jev.decide
            ? t(
                "Jev decides this task: in production, its choice counts, and your AI stays on standby.",
              )
            : jev.estado === "observando"
              ? // Without the AI response, there is no "your AI's choice";
                // the usual rule applies.
                result.confidence === null
                ? t(
                    "Jev only observes this task. Without your AI’s response, in production the usual rule applies: the agent who was already handling the conversation, or the router’s “Fallback agent”.",
                  )
                : t("Jev only observes this task: in production, your AI’s choice counts.")
              : // Without the AI response, the usual rule applies whether
                // Jev responded or not (R2).
                result.confidence === null
                ? t(
                    "Jev decides this task, but without your AI’s response, the usual rule applies — never Jev alone.",
                  )
                : t(
                    "Jev decides this task, but didn’t respond: in production, your AI would decide in its place.",
                  )}
      </p>
    </div>
  );
}
