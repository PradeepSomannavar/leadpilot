"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";
import { format } from "date-fns";
import { ShieldCheck, PencilSimple, LockOpen } from "@/lib/ui/icons";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { FichasDoModulo } from "@/components/modulos/FichasDoModulo";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useContact } from "@/hooks/contacts/useContact";
import { useUnblockContact } from "@/hooks/contacts/useUnblockContact";
import {
  useMarkPersonalContact,
  useUnmarkPersonalContact,
} from "@/hooks/contacts/usePersonalContact";
import {
  useMarkAlwaysHumanContact,
  useUnmarkAlwaysHumanContact,
} from "@/hooks/contacts/useAlwaysHumanContact";
import { useDesfazerSemInteresse } from "@/hooks/contacts/useSemInteresse";
import { BotaoMarcarSemInteresse } from "@/components/contacts/BotaoMarcarSemInteresse";
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";
import { lerRecusaSemInteresse } from "@/lib/lgpd/sem-interesse";
import { useHierarquiaDoAnuncio } from "@/hooks/contacts/useHierarquiaDoAnuncio";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { canonicalTagsDoFunil } from "@/lib/contacts/etiquetas";
import { ROLE_RANK, roleAtLeast } from "@/lib/auth/types";
import { TimelineView } from "@/components/contacts/TimelineView";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import { JuntarComOutraFicha } from "@/components/contacts/JuntarComOutraFicha";
import { CartaoDaCarteira } from "@/components/contacts/CartaoDaCarteira";
import { AnonymizeDialog } from "@/components/contacts/AnonymizeDialog";
import { NiveisDaOrigem } from "@/components/contacts/NiveisDaOrigem";
import { PropostasDeDado } from "@/components/contacts/PropostasDeDado";
import { RoteirosDoContato } from "@/components/contacts/RoteirosDoContato";
import { UltimasComprasDoContato } from "@/components/contacts/UltimasCompras";
import { ConversaNoDossie } from "@/components/kanban/ConversaNoDossie";
import { nomeDoContato, rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { ORIGEM_AGENDA_DO_CELULAR, origemDoContato } from "@/lib/leads/origem-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { TelefonesDaFicha } from "@/components/contacts/TelefonesDaFicha";
import { DialButton } from "@/components/voice/DialButton";
import { ListaDeLinks } from "@/components/contacts/ListaDeLinks";
import { AcessosMcpDoContato } from "@/components/contacts/AcessosMcpDoContato";
import { PessoaDoContato } from "@/components/crm-b2b/PessoaDoContato";
import { linksParaExibir } from "@/lib/leads/links-de-contato";
import { DiagnosticoDoContato } from "@/components/contacts/DiagnosticoDoContato";
import { podeEditarDiagnostico } from "@/lib/contacts/diagnostico-do-contato";

interface Props {
  contactId: string;
  /** Data-module panels declaring a contact reference. Resolved on the server. */
  paineisDeModulo?: { modulo: string; objeto: string }[];
  /** Optional `mcp_por_agente` module enabled (doc 252). Absent = disabled. */
  acessosMcp?: boolean;
  /** Optional `crm_b2b` module enabled (doc 68, issue #3198). Absent = disabled. */
  b2b?: boolean;
}


export function ContactDetailClient({
  contactId,
  paineisDeModulo = [],
  acessosMcp = false,
  b2b = false,
}: Props) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const q = useContact(contactId);
  const { user, activeOrg } = useAuth();
  const clientesLigado = activeOrg?.cliente_pela_agenda === true;
  // DEFINITIONS remain in the pipeline (`crm_pipelines.settings.fields[]`) — only the
  // VALUE lives on the contact. `camposDoFunil` is the same reader Kanban uses.
  const pipelineQuery = useDefaultPipeline(Boolean(activeOrg));
  // Both tag-autocomplete sources (issue #2732). Both hooks
  // come BEFORE early returns for the same reason as `desbloquear` below …
  const vocabularioDeEtiquetas = useContactTagVocabulary(activeOrg?.orgId ?? null);
  const canonicalTags = canonicalTagsDoFunil(pipelineQuery.data?.pipeline.settings ?? null);
  const [editOpen, setEditOpen] = useState(false);
  const [anonOpen, setAnonOpen] = useState(false);
  // Merge with another record (spec 31, PR A): manager, same gate as merging. Placed
  // before early returns for the same reason as the hooks above.
  const podeJuntar = roleAtLeast(activeOrg?.role, "manager");
  const [juntarOpen, setJuntarOpen] = useState(false);
  // Undoing opt-out is the W-02 override — admin only, and audited.
  // The hook comes BEFORE early returns:
  const desbloquear = useUnblockContact(contactId);
  // Mark/unmark personal (spec 21, stage 15): these hooks belong here for the
  // same reason as `desbloquear` above.
  const marcarPessoal = useMarkPersonalContact(contactId);
  const desmarcarPessoal = useUnmarkPersonalContact(contactId);
  // The PERMANENT "sempre atendimento humano" mark (issue 2379). These hooks
  // belong here for the SAME reasons as the personal-contact hooks:
  const marcarSempreHumano = useMarkAlwaysHumanContact(contactId);
  const desmarcarSempreHumano = useUnmarkAlwaysHumanContact(contactId);
  // "Não tem interesse" (decision D3): undoing from the LGPD tab. Marking belongs to
  // `BotaoMarcarSemInteresse`, the same component as in the conversation panel.
  const desfazerSemInteresse = useDesfazerSemInteresse(contactId);

  /* Request the campaign name ONLY when an ad exists and its name is still missing. */
  const metadataDoContato = (q.data?.data.source_metadata ?? {}) as Record<string, unknown>;
  const temAnuncio =
    typeof metadataDoContato.ad_id === "string" && metadataDoContato.ad_id.trim() !== "";
  const jaTemNome = typeof metadataDoContato.campaign_name === "string";
  const origemGoogle = (metadataDoContato.ad_platform ?? q.data?.data.source) === "google_ads";
  const hierarquia = useHierarquiaDoAnuncio(contactId, !origemGoogle && temAnuncio && !jaTemNome);

  if (q.isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (q.isError || !q.data) {
    return (
      <div className="p-6">
        <Card className="p-6 text-center text-sm text-error-fg">{t("Error loading contact.")}</Card>
      </div>
    );
  }

  const contact = q.data.data;
  const linksDoContato = linksParaExibir(contact.custom_fields);
  const isAdmin =
    (user.is_platform_admin && !user.support) || (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin);
  // Managers and owners mark/unmark personal (spec 21, decision 1, D3) — this
  // gate sits BESIDE the unblocking `isAdmin`, each with its own …
  const podeMarcarPessoal =
    (user.is_platform_admin && !user.support) ||
    (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager);

  // One decision, one place (lib/contacts/rotulo-do-contato.ts). This screen was
  // one of TWO that ignored the phone number:
  const displayName = rotuloParaAEquipe(contact, t);

  // Offer refusal, read from `consent` using the SAME rule as the sending guards
  // (`recusaRegistrada`). The button disappears for an existing refusal from any source:
  const recusaDeOfertas = lerRecusaSemInteresse(contact.consent);
  const semInteresse = recusaDeOfertas !== null;
  const recusouOfertas = recusaRegistrada(contact.consent, "marketing");
  const podeMarcarSemInteresse =
    (user.is_platform_admin && !user.support) ||
    Boolean(activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent);

  // The four levels traffic operators read. The jsonb already received them from both
  // inbound paths — website and click-to-WhatsApp — but no screen exposed them.
  const origem = origemDoContato(
    !origemGoogle && hierarquia.data
      ? { ...(contact.source_metadata ?? {}), ...hierarquia.data }
      : contact.source_metadata,
    contact.source,
  );

  return (
    <div className="space-y-4 p-6">
      {contact.is_anonymized && (
        <div
          role="alert"
          className="border-error-fg/30 sticky top-0 z-20 flex items-center gap-3 rounded-md border bg-error-bg p-3 text-sm text-error-fg"
        >
          <ShieldCheck size={18} weight="duotone" aria-hidden />
          <span>
            {t("Anonymized contact (LGPD)")}
            {contact.anonymized_at &&
              ` em ${format(new Date(contact.anonymized_at), "dd/MM/yyyy", { locale: localeDaData })}`}
            {t(" — editing locked.")}
          </span>
        </div>
      )}

      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          {/* No truncation: names are data this screen exists to show, and truncating
              with ellipses without a way to see the rest would violate the principle
              of never hiding critical information. Allow wrapping. */}
          <h1 className="break-words text-2xl font-semibold tracking-tight">{displayName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {contact.email && <span>{contact.email}</span>}
            {contact.email && contact.phone_number && <span>•</span>}
            {contact.phone_number && <span>{phoneForDisplay(contact.phone_number)}</span>}
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {contact.tags.map((t) => (
              <ChipDeEtiqueta key={t} tag={t} />
            ))}
            {contact.is_blocked && <Badge variant="warning">{t("Blocked")}</Badge>}
            {/* Badge read from the COLUMN, never the tag (criterion 5): editing
                tags does not remove the badge — same rule as "Bloqueado" above. */}
            {contact.is_personal && <Badge variant="secondary">{t("Personal")}</Badge>}
            {/* CONTACT TYPE (issue 3005, slice 1): badge read from the COLUMN
                (`contacts.contact_type`), same rule as above — the
                `fornecedor` tag is operational and removable; the badge is not. Only the
                supplier appears: customer is the column default. */}
            {contact.contact_type === "fornecedor" && (
              <Badge variant="secondary">{t("Supplier")}</Badge>
            )}
            {/* The PERMANENT mark (issue 2379): read from the COLUMN, same rule as
                "Bloqueado" and "Pessoal" — returning does not erase it, so the badge
                stays truthful even after the conversation returns to automatic handling. */}
            {contact.ai_opt_out && <Badge variant="secondary">{t("Always human support")}</Badge>}
            {semInteresse && <Badge variant="secondary">{t("Not interested in offers")}</Badge>}
            {contact.is_anonymized && <Badge variant="destructive">{t("Anonymized")}</Badge>}
          </div>
        </div>
        {!contact.is_anonymized && user.support?.access_mode !== "support_readonly" && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {/* The RETURN PATH for opt-out. Without it, a contact requesting
                to leave — or caught by a false positive — remained trapped
                forever: `before-send` rejects every send, the pipeline creates no lead,
                and follow-up does not resume. Rule W-02 provided the override
                ("Tenant admins may unblock manually; audited action"), but the
                product had no entry point to exercise it.

                ADMIN only, as the rule states: undoing an opt-out
                is not editing a record, but reopening a channel the customer closed —
                and the person clicking is accountable for the decision. */}
            {/* Confirmation before clicking: no product path manually blocks
                again (the only writer of is_blocked=true is the customer's own STOP,
                in lib/channels/pos-entrada.ts), so a mistaken click
                beside "Editar" would reopen a channel only the customer
                can close again. */}
            {contact.is_blocked && isAdmin && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" disabled={desbloquear.isPending} className="shrink-0">
                    <LockOpen size={16} weight="bold" aria-hidden />
                    <span>{t("Unblock")}</span>
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("Unblock this contact?")}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("This contact asked to stop receiving messages. Unblocking allows campaigns, follow-ups, and AI replies to reach them again, and the action is logged in the audit trail under your name.")}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => desbloquear.mutate()}>
                      {t("Unblock")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {/* PERSONAL (spec 21, stage 15): managers mark and unmark; no
                sending exceptions — personal contacts receive nothing through any path.
                Marking requires confirmation (hides from operations); unmarking is direct. */}
            {!contact.is_personal && podeMarcarPessoal && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="outline"
                    disabled={marcarPessoal.isPending}
                    className="shrink-0"
                    data-testid="marcar-pessoal"
                  >
                    <span>{t("Mark as personal")}</span>
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("Mark this contact as personal?")}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("The contact is taken out of operations: conversations close, and AI, follow-ups, campaigns and sending stop. The history stays in the database and becomes visible again when unmarked; canceled follow-ups and campaigns don't come back.")}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => marcarPessoal.mutate()}>
                      {t("Mark as personal")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {contact.is_personal && podeMarcarPessoal && (
              <Button
                variant="outline"
                disabled={desmarcarPessoal.isPending}
                className="shrink-0"
                data-testid="desmarcar-pessoal"
                onClick={() => desmarcarPessoal.mutate()}
              >
                <span>
                  {desmarcarPessoal.isPending ? t("Unmarking...") : t("Unmark personal")}
                </span>
              </Button>
            )}
            {/* ALWAYS HUMAN SERVICE (issue 2379): the mark that returning
                DOES NOT undo — neither manually nor automatically through cron. Marking
                requires confirmation (AI stops permanently); removal is direct and does NOT return
                handling to automatic mode, which remains the action of the "Devolver ao
                automático" button. Same personal-contact gate: an operational decision. */}
            {!contact.ai_opt_out && podeMarcarPessoal && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="outline"
                    disabled={marcarSempreHumano.isPending}
                    className="shrink-0"
                    data-testid="marcar-sempre-humano"
                  >
                    <span>{t("Mark as always human")}</span>
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {t("Mark this contact as always human?")}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("The AI stops replying to this contact for good: the automatic return and the return-to-automation button now refuse, and the mark can only be removed here. The current conversation stays with the team.")}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => marcarSempreHumano.mutate()}>
                      {t("Mark as always human")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {contact.ai_opt_out && podeMarcarPessoal && (
              <Button
                variant="outline"
                disabled={desmarcarSempreHumano.isPending}
                className="shrink-0"
                data-testid="desmarcar-sempre-humano"
                onClick={() => desmarcarSempreHumano.mutate()}
              >
                <span>
                  {desmarcarSempreHumano.isPending
                    ? t("Removing...")
                    : t("Remove human-only mark")}
                </span>
              </Button>
            )}
            {/* NOT INTERESTED (decision D3): whoever heard "não" records it. Confirm first,
                because only an administrator can undo it (LGPD tab). Does not block the contact. */}
            {!recusouOfertas && podeMarcarSemInteresse && <BotaoMarcarSemInteresse contactId={contactId} />}
            <DialButton contactId={contactId} hasPhone={!!contact.phone_number} />
            {podeJuntar && (
              <Button
                variant="outline"
                onClick={() => setJuntarOpen(true)}
                className="shrink-0"
                data-testid="juntar-com-outra-ficha"
              >
                <span>{t("Merge with another record")}</span>
              </Button>
            )}
            <Button variant="outline" onClick={() => setEditOpen(true)} className="shrink-0">
              <PencilSimple size={16} weight="bold" aria-hidden />
              <span>{t("Edit")}</span>
            </Button>
          </div>
        )}
      </header>

      <ConversaNoDossie conversa={contact.conversa} />

      {/* BEFORE the tabs, not inside one: this is the only screen content
          that REQUESTS action. Buried in a tab, it would become a pending item only
          people already aware of it could find — and the queue would cease to be a queue.
          Disappears automatically when nothing is waiting. */}
      {!contact.is_anonymized && user.support?.access_mode !== "support_readonly" && (
        <PropostasDeDado
          contactId={contactId}
          podeDecidir={Boolean(activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent)}
          aoDecidir={() => void q.refetch()}
        />
      )}

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">{t("Overview")}</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="diagnostico">{t("Diagnostics")}</TabsTrigger>
          {isAdmin && <TabsTrigger value="lgpd">LGPD</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <Card className="p-4">
            <dl className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
              <div>
                <dt className="text-xs uppercase text-muted-foreground">{t("Name")}</dt>
                <dd className="mt-1">{contact.name ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase text-muted-foreground">{t("Name")} · WhatsApp</dt>
                <dd className="mt-1">{contact.display_name ?? "—"}</dd>
              </div>
              {contact.address_book_name && (
                <div>
                  {/* Team-only: no message uses this name (PR #2439). */}
                  <dt className="text-xs uppercase text-muted-foreground">{t("Name in the phone's contacts")}</dt>
                  <dd className="mt-1">{contact.address_book_name}</dd>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("Only the team sees it. To use it in messages, copy it to the name.")}
                  </p>
                </div>
              )}
              <div>
                <dt className="text-xs uppercase text-muted-foreground">Email</dt>
                <dd className="mt-1">{contact.email ?? "—"}</dd>
              </div>
              {/*
                Record phone numbers (Spec 31). Without extras, the row stays as today
                ("Telefone", with the type beside it); with extras, "Telefones" lists the
                primary and extra numbers. Users with `agent` or higher edit here.
              */}
              <TelefonesDaFicha
                contato={contact}
                podeEditar={Boolean(activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent)}
              />
              {linksDoContato.length > 0 && (
                <div>
                  <dt className="text-xs uppercase text-muted-foreground">{t("Links")}</dt>
                  <dd className="mt-1">
                    <ListaDeLinks links={linksDoContato} />
                  </dd>
                </div>
              )}
              {/*
                The date saved by "Editar contato" (and an approved proposal),
                shown here — the `contact-birthdays` cron reads it to
                emit `contact.birthday`. Convert the string to `dd/MM/yyyy` BY
                PARTS: `new Date("1990-09-14")` starts at midnight UTC, and
                `format` in the screen's timezone (UTC-3) would return 13/09 —
                yesterday's birthday to the viewer.
              */}
              <div>
                <dt className="text-xs uppercase text-muted-foreground">
                  {t("Date of birth")}
                </dt>
                <dd className="mt-1">
                  {contact.birthdate ? contact.birthdate.split("-").reverse().join("/") : "—"}
                </dd>
              </div>
              {(contact.zip_code || contact.street || contact.city || contact.state) && (
                <div className="sm:col-span-2">
                  <dt className="text-xs uppercase text-muted-foreground">{t("Address")}</dt>
                  <dd className="mt-1">
                    {[contact.street, contact.number, contact.complement, contact.district, contact.city, contact.state, contact.zip_code]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                </div>
              )}
              {/*
                Source comes from `source_metadata` when it has more useful information,
                falling back to the `source` column otherwise. Previously, this row
                read only the column, yielding `site` for website-link arrivals,
                or the platform name for ad clicks — even with the
                campaign's `utm_source` saved alongside it.
              */}
              <div>
                <dt className="text-xs uppercase text-muted-foreground">{t("Source")}</dt>
                <dd className="mt-1">
                  {origem.origem === ORIGEM_AGENDA_DO_CELULAR ? t("Phone contacts") : origem.origem}
                </dd>
                {origem.inferidaPorHorario && (
                  <dd className="mt-1 text-sm text-muted-foreground">
                    {t(
                      "Likely: inferred from the click time. The message arrived without the link's code.",
                    )}
                  </dd>
                )}
              </div>
              <NiveisDaOrigem origem={origem} />
              <div>
                <dt className="text-xs uppercase text-muted-foreground">{t("Last activity")}</dt>
                <dd className="mt-1">
                  {contact.last_activity_at
                    ? format(new Date(contact.last_activity_at), "dd/MM/yyyy HH:mm", {
                        locale: localeDaData,
                      })
                    : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase text-muted-foreground">{t("Created on")}</dt>
                <dd className="mt-1">
                  {format(new Date(contact.created_at), "dd/MM/yyyy", { locale: localeDaData })}
                </dd>
              </div>
              {/*
                Hidden when null instead of showing "—": absence here does not mean
                missing data, but "not yet a customer". A dash on this
                row would suggest incomplete registration. Also hidden when the
                "Clientes pela agenda" rule is disabled: the date is frozen.
              */}
              {clientesLigado && contact.first_service_at && (
                <div>
                  <dt className="text-xs uppercase text-muted-foreground">
                    {t("Client since")}
                  </dt>
                  <dd className="mt-1">
                    {format(new Date(contact.first_service_at), "dd/MM/yyyy", {
                      locale: localeDaData,
                    })}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs uppercase text-muted-foreground">Tags</dt>
                <dd className="mt-1 flex flex-wrap gap-1">
                  {contact.tags.length === 0
                    ? "—"
                    : contact.tags.map((t) => (
                        <ChipDeEtiqueta key={t} tag={t} />
                      ))}
                </dd>
              </div>
            </dl>
          </Card>
          {/* WHOSE PHONE IS THIS (issue #3198): only with the "Empresas e
              pessoas" module enabled. When disabled, nothing mounts and no B2B route is
              called — the record stays exactly as before. Immediately below contact
              data, before Carteira: in B2B, "who and which company" comes
              before "who handles the customer". */}
          {b2b && !contact.is_anonymized && (
            <div className="mt-4">
              <PessoaDoContato
                contactId={contactId}
                podeEditar={Boolean(
                  (user.is_platform_admin && !user.support) ||
                    (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent),
                )}
                podeCriarPessoa={Boolean(
                  (user.is_platform_admin && !user.support) ||
                    (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent),
                )}
                nomeSugerido={nomeDoContato(contact) ?? ""}
              />
            </div>
          )}
          {/* CUSTOMER OWNERSHIP (#2591): whose customer this is. Located in Visão
              geral beside the data explaining "who this person is" — the attendant
              answers this before promising a deal, and the owner selector
              appears for users authorized by the server for THAT customer: `manager`+ and the
              attendant handling the customer (#3746). The GET's `pode_alterar`
              decides, not the role read here. Only `agent` and higher: the ownership
              GET's minimum, since `viewer` would receive 403. */}
          {activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent && (
            <div className="mt-4">
              <CartaoDaCarteira contactId={contactId} />
            </div>
          )}
          <div className="mt-4">
            <RoteirosDoContato contactId={contactId} />
          </div>
          {/* RECENT PURCHASES (issue #3179): the SAME section as in the Inbox panel,
              on the contact record — won deals across all pipelines with date,
              title, value, organization-selected fields and a shortcut. */}
          {!contact.is_anonymized && (
            <div className="mt-4">
              <UltimasComprasDoContato contactId={contactId} />
            </div>
          )}
          {/*
            What installed data modules store about this person. The list comes from the server and
            is empty when no module has a contact record — users who installed nothing see
            nothing extra, a first-class state under non-negotiable 1.
          */}
          {paineisDeModulo.map((painel) => (
            <div className="mt-4" key={`${painel.modulo}:${painel.objeto}`}>
              <FichasDoModulo
                modulo={painel.modulo}
                objeto={painel.objeto}
                contatoId={contactId}
              />
            </div>
          ))}
        </TabsContent>

        <TabsContent value="timeline" className="mt-4">
          <TimelineView contactId={contactId} />
        </TabsContent>

        {/* COMPANY data used by prospecting (segment, CNPJ, links,
            diagnostic and offer). Read and written only through the central schema,
            lib/contacts/diagnostico-do-contato.ts. */}
        <TabsContent value="diagnostico" className="mt-4">
          <DiagnosticoDoContato
            key={contact.updated_at}
            contato={contact}
            usuarioId={user.id}
            podeEditar={podeEditarDiagnostico(contact, user, activeOrg?.role)}
          />
        </TabsContent>

        {isAdmin && (
          <TabsContent value="lgpd" className="mt-4 space-y-4">
            {/* The contact's OAuth access to external MCP servers (9095). */}
            {acessosMcp && <AcessosMcpDoContato contactId={contactId} />}
            {/* Undoing the "sem interesse" refusal (decision D3). Only refusals recorded by the product:
                revocation received through capture cannot be undone here. */}
            {semInteresse && (
              <Card className="space-y-4 p-4" data-testid="recusa-de-ofertas">
                <div>
                  <h2 className="text-lg font-semibold">{t("Offers declined")}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {/* Without a readable date (`declinedAt: null`), remove "em" and the comma:
                        "Recusa registrada pela equipe.", never "Recusa registrada em, pela equipe." */}
                    {recusaDeOfertas?.declinedAt
                      ? `${t("Refusal recorded on")} ${format(new Date(recusaDeOfertas.declinedAt), "dd/MM/yyyy", { locale: localeDaData })}, `
                      : `${t("Refusal recorded")} `}
                    {recusaDeOfertas?.origem === "conversa_de_prospeccao"
                      ? t("in the prospecting conversation")
                      : t("by the team")}
                    {". "}
                    {t("This contact said they are not interested and is left out of prospecting and campaigns.")}
                  </p>
                </div>
                {/* Only administrators can undo (the route enforces `requireRole("admin")`): the
                    entire LGPD tab is already visible only to `isAdmin`. */}
                {!contact.is_anonymized && user.support?.access_mode !== "support_readonly" && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        disabled={desfazerSemInteresse.isPending}
                        data-testid="desfazer-sem-interesse"
                      >
                        {t("Undo refusal")}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{t("Undo the offers refusal?")}</AlertDialogTitle>
                        <AlertDialogDescription>
                          {t("The contact can be included in prospecting and campaigns again. What the refusal ended does not come back: deals it moved to Lost stay there and the follow-up does not restart. The action is recorded in the audit log under your name.")}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => desfazerSemInteresse.mutate()}>
                          {t("Undo refusal")}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </Card>
            )}
            <Card className="space-y-4 p-4">
              <div>
                <h2 className="text-lg font-semibold">{t("Right to be forgotten (LGPD)")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(
                    "Anonymization is irreversible. Only use it after formal confirmation from the data subject or a court order.",
                  )}
                </p>
              </div>
              {contact.is_anonymized ? (
                <p className="text-sm text-muted-foreground">
                  {t("This contact has already been anonymized")}
                  {contact.anonymized_at &&
                    ` em ${format(new Date(contact.anonymized_at), "dd/MM/yyyy HH:mm", { locale: localeDaData })}`}
                  .
                </p>
              ) : (
                <Button variant="destructive" onClick={() => setAnonOpen(true)}>
                  {t("Anonymize contact")}
                </Button>
              )}
            </Card>
          </TabsContent>
        )}
      </Tabs>

      <EditContactDialog
        contact={contact}
        open={editOpen}
        onOpenChange={setEditOpen}
        customFieldDefs={camposPorEscopo(
          camposDoFunil(pipelineQuery.data?.pipeline.settings ?? null),
          "contato",
        )}
        vocabulario={vocabularioDeEtiquetas.data}
        canonicalTags={canonicalTags}
      />
      <AnonymizeDialog contactId={contactId} open={anonOpen} onOpenChange={setAnonOpen} />
      {podeJuntar && (
        <JuntarComOutraFicha
          contatoAtual={contact}
          open={juntarOpen}
          onOpenChange={setJuntarOpen}
        />
      )}
    </div>
  );
}
