"use client";

import { useState, useTransition } from "react";

import { updateComportamento } from "@/app/actions/settings/updateComportamento";
import { updateModuloDaInstalacao } from "@/app/actions/settings/updateModuloDaInstalacao";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { caminhoDaPorta, ondeOModuloAparece } from "@/lib/navigation/onde-o-modulo-aparece";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";
import type {
  ChaveDeOrcamentoDaInstalacao,
  ComportamentoDaInstalacao,
} from "@/lib/instalacao/comportamento";
import type { ModuloOpcional, MODULOS_OPCIONAIS_POR_FLAG } from "@/lib/instalacao/modulos";

/**
 * Only modules this screen toggles — never "honorarios" (a table module,
 * ADR-0002):
 */
type ModuleByFlag = (typeof MODULOS_OPCIONAIS_POR_FLAG)[number];

/** Marker used in subscription messages; outside JSX because it is not prose. */
const MOMENTO = "{momento}";

/**
 * What recent WhatsApp deliveries reported about the subscription (doc 99,
 * option A), with timestamps already formatted by the server.
 */
export interface AssinaturaNaTela {
  readonly assinadas: boolean | null;
  readonly ultimaAssinada: string | null;
  readonly ultimaSemAssinatura: string | null;
}

/**
 * Each toggle saves immediately, without a confirmation button — the same design
 * as the sign-up policy form, for the same reason:
 */
export function FormularioDeComportamento({
  inicial: initial,
  assinatura: subscription = null,
}: {
  inicial: ComportamentoDaInstalacao;
  assinatura?: AssinaturaNaTela | null;
}) {
  const t = useT();
  const [values, setValues] = useState<ComportamentoDaInstalacao>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change<K extends keyof ComportamentoDaInstalacao>(
    fieldKey: K,
    value: ComportamentoDaInstalacao[K],
  ) {
    const previous = values;
    setError(null);
    // Optimistic, with an explicit rollback on error: without rollback, a write
    // failure would leave the screen saying "off" while protection remained enabled — …
    setValues({ ...values, [fieldKey]: value });
    startTransition(async () => {
      const r = await updateComportamento({ ...values, [fieldKey]: value });
      if (!r.ok) {
        setValues(previous);
        setError(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : "Couldn't save. Try again in a moment."));
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("What this installation does")}</CardTitle>
        <CardDescription>
          {t(
            "Each choice applies to every company here. Whoever manages the server can set a value in the environment file, but it only applies until the first read from the database — from then on, whatever is set here takes over.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="orcamento-de-ia" className="text-base">
              {t("AI spend protection")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "Decides what happens when spend goes past the cap the company chose. It doesn't turn anyone's protection on: it can only loosen it.",
              )}
            </p>
          </div>
          <Select
            value={values.orcamento_de_ia}
            onValueChange={(v) => change("orcamento_de_ia", v as ChaveDeOrcamentoDaInstalacao)}
            disabled={pending}
          >
            <SelectTrigger id="orcamento-de-ia" className="w-[200px]" aria-label={t("AI spend protection")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="on">{t("Respects each company's cap")}</SelectItem>
              <SelectItem value="avisar">{t("Only warns, never stops the AI")}</SelectItem>
              <SelectItem value="off">{t("Off")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="assinatura-do-webhook" className="text-base">
              {t("Require signature on channel deliveries")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "When on, every webhook delivery must arrive signed with the session secret. Off by default because not every channel server signs: turning it on without the server signing cuts off incoming messages.",
              )}
            </p>
            {subscription && (
              <div className="space-y-1 text-sm" data-testid="assinatura-das-entregas">
                {subscription.assinadas === null ? (
                  <p className="text-muted-foreground">
                    {t("No WhatsApp deliveries in the last week to check the signature.")}
                  </p>
                ) : subscription.assinadas ? (
                  <p>
                    {t("The latest WhatsApp deliveries arrived signed: yes (last one on {momento}).").replace(
                      MOMENTO,
                      subscription.ultimaAssinada ?? "",
                    )}
                  </p>
                ) : (
                  <>
                    <p>{t("The latest WhatsApp deliveries arrived signed: no.")}</p>
                    {subscription.ultimaAssinada && (
                      <p className="text-muted-foreground">
                        {t("Last signed: {momento}.").replace(MOMENTO, subscription.ultimaAssinada)}
                      </p>
                    )}
                  </>
                )}
                {subscription.ultimaSemAssinatura && (
                  <p className="text-muted-foreground">
                    {t("Last unsigned: {momento}.").replace(MOMENTO, subscription.ultimaSemAssinatura)}
                  </p>
                )}
                {subscription.assinadas === true && !values.exigir_assinatura_no_webhook && (
                  <p className="font-medium" role="status">
                    {t("You can turn it on: WhatsApp already signs.")}
                  </p>
                )}
              </div>
            )}
          </div>
          <Switch
            id="assinatura-do-webhook"
            checked={values.exigir_assinatura_no_webhook}
            onCheckedChange={(v) => change("exigir_assinatura_no_webhook", v)}
            disabled={pending}
            aria-label={t("Require signature on channel deliveries")}
          />
        </div>

        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="divulgacao-de-pagamento" className="text-base">
              {t("Payment disclosure in support")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "Inject adds the disclosure text to the first message. Block stops the send without it and returns the reason to the model so it can rewrite the message.",
              )}
            </p>
          </div>
          <Select
            value={values.divulgacao_de_pagamento}
            onValueChange={(v) =>
              change("divulgacao_de_pagamento", v as ComportamentoDaInstalacao["divulgacao_de_pagamento"])
            }
            disabled={pending}
          >
            <SelectTrigger
              id="divulgacao-de-pagamento"
              className="w-[200px]"
              aria-label={t("Payment disclosure in support")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inject">{t("Inject")}</SelectItem>
              <SelectItem value="veto">{t("Block")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="promessa-semantica" className="text-base">
              {t("Promise check before sending")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "When on, every send goes through a model check to avoid promising what the company can't deliver. Costs one model call per send.",
              )}
            </p>
          </div>
          <Switch
            id="promessa-semantica"
            checked={values.promessa_semantica}
            onCheckedChange={(v) => change("promessa_semantica", v)}
            disabled={pending}
            aria-label={t("Promise check before sending")}
          />
        </div>

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * OPTIONAL installation modules — off by default, and this is the only place
 * to enable them (doc 24):
 */
/** Each module as displayed here. The text says what enabling it OPENS, not just its name. */
export const MODULOS_NA_TELA: ReadonlyArray<{
  modulo: ModuleByFlag;
  id: string;
  rotulo: string;
  descricao: string;
  /**
   * Where the module appears when it does NOT add an entry to the CRM menu.
   * Only modules without a menu entry declare this;
   */
  foraDoMenu?: string;
  /**
   * When a module has no menu entry but UNLOCKS a panel on an existing screen,
   * this is that screen's `href` — the path is DERIVED (`caminhoDaPorta`), never hard-coded.
   */
  painelEm?: string;
}> = [
  {
    modulo: "banco_externo",
    id: "modulo-banco-externo",
    rotulo: "External database",
    descricao:
      "When on, each company can connect another system's database (an ERP, another CRM) for the agent to query. This stores that database's password on this server and opens a connection to it. When off, the screen, the menu, and the agent's tools disappear.",
  },
  {
    modulo: "fluxos_atendimento",
    id: "modulo-fluxos-atendimento",
    rotulo: "Support flows",
    descricao:
      "On, each company can build question scripts that the AI runs during the conversation (name, CPF, interest…), and the answers appear on the client's profile. Off, the screen, the menu, and the script in the AI's conversation disappear.",
  },
  {
    modulo: "propostas",
    id: "modulo-propostas",
    rotulo: "Commercial proposals",
    descricao:
      "When on, each company still needs to turn on the commercial proposal module in its settings — the path appears below. The AI gathers what the customer needs, builds the proposal from the company's templates and the PDF goes out over WhatsApp. When off, no company sees the screen, the menu or the agent's tools.",
  },
  {
    modulo: "crm_b2b",
    id: "modulo-crm-b2b",
    rotulo: "Companies and people (B2B sales)",
    descricao:
      "On, every company gets the CRM's Companies record (legal name and CNPJ, with public data filled in by BrasilAPI), the People who decide within them, with multiple phone numbers, and CSV or Excel spreadsheet import. Looking up a CNPJ sends the number to BrasilAPI. Off, the screens and the menu disappear.",
  },
  {
    modulo: "cobranca",
    id: "modulo-cobranca",
    rotulo: "Billing your customers",
    descricao:
      "When on, you create plans and bill the companies hosted here, with a free trial and automatic suspension for those who don't pay. Existing companies stay exempt; you choose who starts paying. When off, plan limits stop applying and companies suspended for non-payment are released; nothing is canceled at the payment provider.",
    foraDoMenu: "Doesn't add a door to the CRM menu: the screen is Billing, here in Admin.",
  },
  {
    modulo: "login_codex",
    id: "modulo-login-codex",
    rotulo: "Codex subscription login",
    descricao:
      "When on, each company sees in Credentials the panel to connect its own Codex account. Off by default: without this switch nothing appears to companies, and the call fallback is still the organization's API key.",
    foraDoMenu: "Doesn't add a door to the CRM menu: it unlocks a panel in",
    painelEm: "/app/ai/credentials",
  },
  {
    modulo: "setores",
    id: "modulo-setores",
    rotulo: "Service sectors",
    descricao:
      "When on, each company gets a Sectors tab in Team to group attendants by area, and the Service tab shows and filters each one's sector. A conversation with a sector goes only to whoever serves that sector, within its hours; a conversation without a sector keeps going by the number. When off, the tab and the column disappear and distribution goes back to how it was; sectors already registered are kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: it enables a tab in",
    painelEm: "/app/team",
  },
  {
    modulo: "avisos",
    id: "modulo-avisos",
    rotulo: "Team announcements",
    descricao:
      "When on, each company's admin can write an announcement with a title and text, and it arrives as a notification on the devices of team members who turned notifications on. When off, nobody sends announcements; the ones already sent are kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: for now the announcement is sent through the API, at /api/v1/avisos.",
  },  {
    modulo: "conferir_whatsapp",
    id: "modulo-conferir-whatsapp",
    rotulo: "Check WhatsApp in prospecting",
    descricao:
      "When on, prospecting asks WhatsApp, through the company's QR connection, whether each phone found in a search has an account, and those without one are left out of the outreach. The question goes out from the company's number, for every phone found, at any time; bulk lookups like this can draw WhatsApp's attention and put the number at risk. When off, nothing is looked up and outreach works as before.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: the check shows up in the company list at",
    painelEm: "/app/prospecting",
  },
  {
    modulo: "mcp_por_agente",
    id: "modulo-mcp-por-agente",
    rotulo: "External tools per agent",
    descricao:
      "When on, each agent's screen gains the MCP servers section, to connect third-party systems with a fixed key or with each customer's login, who authorizes their own account through a link in the conversation. When off, the section disappears, the agent stops using those servers and the authorization links stop opening; whatever was already registered is kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: it enables a section on each agent's screen, in",
    painelEm: "/app/ai/agents",
  },
  {
    modulo: "cold_call",
    id: "modulo-cold-call",
    rotulo: "Cold Call (call queue)",
    descricao:
      "When on, each company gets the Cold Call screen in the CRM: its own pipeline, list import and calling one lead at a time, through the voice channel when it's paired or through the device's dialer. Contacts who asked not to be contacted, personal contacts and anonymized contacts don't get calls. When off, the screen and the menu entry disappear.",
  },
  {
    modulo: "status_whatsapp",
    id: "modulo-status-whatsapp",
    rotulo: "WhatsApp Status through integrations",
    descricao:
      "When on, a system connected to the MCP server with a write token can post an image to the Status of a number connected by QR code. The image really goes out and disappears after 24 hours. In a contact list, people who asked not to be contacted are left out. For all contacts, the connection must keep the history, and WhatsApp decides who sees it, including people who asked not to be contacted. When off, the tool disappears.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: posting is a tool on the MCP server, with no screen of its own.",
  },
  {
    modulo: "painel_atendimento",
    id: "modulo-painel-atendimento",
    rotulo: "Support dashboard",
    descricao:
      "When on, each company gets the Support dashboard screen under Analytics: who's waiting for a reply, who's being served and who was served today, per number, with what each person already sees in the Inbox. When off, the screen and the menu disappear, and no conversation changes.",
  },
  {
    modulo: "reservas_de_lugar",
    id: "modulo-reservas-de-lugar",
    rotulo: "Place reservations",
    descricao:
      "When on, each company can register a place in the calendar, such as a table, box or court, with capacity in people, and the booking picks the place and says how many people are coming. When off, nobody creates a new place; existing places and bookings are kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: for now the place is registered and booked through the API, at /api/v1/agenda/servicos.",
  },
  {
    modulo: "link_de_pagamento",
    id: "modulo-link-de-pagamento",
    rotulo: "Payment link in the conversation",
    descricao:
      "When on, the agent records in a conversation the amount to charge and receives a notification address, which they paste as the Webhook URL when creating the payment link in InfinitePay. When the customer pays, the notification marks the payment as paid and moves the deal to the won stage, if the amount matches what was recorded. When off, nobody records payments and the notifications are refused; payments already recorded stay saved.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: for now the payment is recorded through the API, at /api/v1/conversations/[id]/pagamentos.",
  },
  {
    modulo: "canal_bot",
    id: "modulo-canal-bot",
    rotulo: "Messaging bot (@BotFather)",
    descricao:
      "When on, each company gets a tab in Connections to connect a bot created with @BotFather, by pasting its token. Private conversations with the bot arrive in the Inbox and replies go out through the same bot; groups and campaigns don't go through it. When off, the tab disappears and nobody connects a new bot; a bot already connected keeps serving, and to disconnect it just turn the module on again.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: it enables a tab in",
    painelEm: "/app/connections",
  },
  {
    modulo: "campanha_por_email",
    id: "modulo-campanha-por-email",
    rotulo: "Email campaign (under construction)",
    descricao:
      "This switch can't be turned on yet: email campaigns store the subject, body and audience, but this version doesn't send the email or have unsubscribe and the list of people who asked not to receive it. If it's already on, you can turn it off: the Email option disappears from new campaigns and campaigns already created are kept.",
    foraDoMenu: "Doesn't add a door to the CRM menu: the Email option appears inside Campaigns, when creating a new one.",
  },
  {
    modulo: "revisao_por_km",
    id: "modulo-revisao-por-km",
    rotulo: "Mileage-based service",
    descricao:
      "When on, a pipeline that declares the mileage-based service rule calculates the expected date of the next service when the deal's mileage is entered, through the card, the API, MCP or a script answer, and saves that date in the date field the pipeline chose. When off, the mileage is still saved and no date is calculated; dates already saved stay as they are.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: the rule is declared per pipeline, in pipelines.settings.revisao_por_km, and there is no screen to declare it yet.",
  },
  {
    modulo: "agencias",
    id: "modulo-agencias",
    rotulo: "Agencies manage clients",
    descricao:
      "When on, the company you enable as an agency, in its panel under Companies, creates its clients' companies and enters them to manage, for up to one hour at a time and always with the agency's name in the audit log. Only the agency's administrators enter, and only the companies the agency itself created. When off, nobody enters through the agency, the screens disappear and open sessions stop immediately; the companies created and the links stay stored.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: the company enabled as an agency gets the Client organizations screen, at",
    painelEm: "/app/settings/organizacoes",
  },
  {
    modulo: "catalogo_por_feed",
    id: "modulo-catalogo-por-feed",
    rotulo: "Catalog synced by feed",
    descricao:
      "When on, each company's Products screen gets the Catalog by feed section, where you register the address of the feed the reseller's inventory system publishes. Every 2 hours the server fetches that address, creates new products, updates price and stock for what changed and deactivates what left the feed, without deleting anything. When off, the section disappears, no feed is fetched and nothing in the catalog changes; addresses already registered are kept.",
    foraDoMenu: "Doesn't add a door to the CRM menu: it unlocks a section on the Products screen, in",
    painelEm: "/app/products",
  },
];

/** WHERE THE MODULE APPEARS — the sentence missing from the toggle screen. */
function WhereItAppears({
  modulo: moduleKey,
  ligado: isOn,
  foraDoMenu,
  painelEm: panelAt,
}: {
  modulo: ModuleByFlag;
  ligado: boolean;
  /** ALREADY TRANSLATED by the caller — see the comment at the call site. */
  foraDoMenu?: string;
  /** `href` of the screen hosting the panel; its path is derived here. */
  painelEm?: string;
}) {
  const t = useT();
  const portas = ondeOModuloAparece(moduleKey);

  // No menu entry AND no declared text is the only state the screen cannot explain;
  if (portas.length === 0) {
    if (!foraDoMenu) return null;
    const panel = panelAt ? caminhoDaPorta(panelAt) : null;
    return (
      <p className="text-sm text-muted-foreground wrap-anywhere">
        {foraDoMenu}
        {panel ? (
          <>
            {" "}
            <span className="font-medium text-foreground">
              {t(panel.grupo)} › {panel.hub ? <>{t(panel.hub)} › </> : null}
              {t(panel.label)}
            </span>
            .
          </>
        ) : null}
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground wrap-anywhere">
      {t(isOn ? "Appears in the menu under:" : "When turned on, appears in the menu under:")}{" "}
      {portas.map((porta, i) => (
        <span key={porta.href}>
          {i > 0 && ", "}
          <span className="font-medium text-foreground">
            {/*
              THE HUB STEP appears when the door does not rise to the sidebar — and it is the fix
              for the report "I turned it on and it does not show up in the CRM": without it the text said "CRM › Companies" and
              told people to look in the daily menu, where the door is not.

              Each step goes through `t()` AT THE CALL SITE, over the field of the iteration parameter: it is
              the shape the Spanish ratchet accepts. An array of steps with `t(step)` would be
              rejected as a "free parameter".
            */}
            {t(porta.grupo)} › {porta.hub ? <>{t(porta.hub)} › </> : null}
            {t(porta.label)}
          </span>
        </span>
      ))}
    </p>
  );
}

export function FormularioDeModulos({
  ligados: enabled,
  escondidos: hidden,
  suspensasPorCobranca: suspendedForBilling,
}: {
  ligados: readonly ModuloOpcional[];
  /** Modules not yet enableable in this version and currently off: no toggle is shown. */
  escondidos: readonly ModuloOpcional[];
  /** Billing spec §7(h): how many disabling it releases. `null` = the count failed. */
  suspensasPorCobranca: number | null;
}) {
  const t = useT();
  const [state, setState] = useState<ReadonlySet<ModuloOpcional>>(new Set(enabled));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change(moduleKey: ModuleByFlag, value: boolean) {
    setError(null);
    const toggle = (turnOn: boolean) =>
      setState((current) => {
        const next = new Set(current);
        if (turnOn) next.add(moduleKey);
        else next.delete(moduleKey);
        return next;
      });
    toggle(value);
    startTransition(async () => {
      const r = await updateModuloDaInstalacao({ modulo: moduleKey, ligado: value });
      if (!r.ok) {
        toggle(!value);
        setError(
          t(
            ehRecusaDeEscrita(r.error)
              ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]
              : r.error === "liberacao_falhou"
                ? "Billing stays on: we couldn't release the companies suspended for non-payment, and nothing was changed. Try turning it off again in a moment."
                : "Couldn't save. Try again in a moment.",
          ),
        );
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Optional modules")}</CardTitle>
        <CardDescription>
          {t(
            "Features most installations don't use. When off, they don't appear for any company here.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {MODULOS_NA_TELA.filter((m) => !hidden.includes(m.modulo)).map((m) => (
          <div key={m.modulo} className="flex items-start justify-between gap-4 rounded-lg border p-4">
            {/* `min-w-0`: without it the text column does not shrink below the longest
                word (an API path does not wrap) and pushes the switch
                out of the card on mobile. */}
            <div className="min-w-0 space-y-1">
              <Label htmlFor={m.id} className="text-base">
                {t(m.rotulo)}
              </Label>
              <p className="text-sm text-muted-foreground">{t(m.descricao)}</p>
              <WhereItAppears
                modulo={m.modulo}
                ligado={state.has(m.modulo)}
                /*
                 * Translated HERE, not inside `OndeAparece`: the Spanish gate
                 * rejects `t()` on a function parameter (it would be data …)
                 */
                foraDoMenu={m.foraDoMenu ? t(m.foraDoMenu) : undefined}
                painelEm={m.painelEm}
              />
              {m.modulo === "cobranca" && state.has("cobranca") && suspendedForBilling !== 0 && (
                <p className="text-sm text-warning-fg">
                  {suspendedForBilling === null
                    ? t("We couldn't count the companies suspended for non-payment. Turning off releases all of them.")
                    : `${t("Companies suspended for non-payment that will be released when turning off:")} ${suspendedForBilling}`}
                </p>
              )}
            </div>
            <Switch
              id={m.id}
              checked={state.has(m.modulo)}
              onCheckedChange={(value) => change(m.modulo, value)}
              disabled={pending}
              aria-label={t(m.rotulo)}
            />
          </div>
        ))}

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
