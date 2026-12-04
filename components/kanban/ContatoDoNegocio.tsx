"use client";

import Link from "next/link";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { dadosDoCardParaContato } from "@/lib/leads/dados-do-card-para-contato";
import type { Lead } from "@/lib/types/leads";
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useContact } from "@/hooks/contacts/useContact";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";
import { useT } from "@/hooks/i18n/useT";
import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import {
  chaveDosContatosRelacionados,
  useContatosRelacionados,
} from "@/hooks/leads/useContatosRelacionados";
import { ApiError } from "@/lib/api/types";
import {
  useAdicionarParticipante,
  useAdicionarPeloTelefone,
  useRemoverParticipante,
} from "@/hooks/leads/useParticipantesDoNegocio";
import type { ContatoRelacionado } from "@/app/api/v1/leads/[id]/contatos-relacionados/route";
import {
  aplicarLinks,
  EXEMPLO_DE_LINK,
  lerLinks,
  normalizarLink,
  TIPOS_DE_LINK,
  tiposInvalidos,
  type LinksDoContato,
  type TipoDeLink,
} from "@/lib/leads/links-de-contato";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { Contact } from "@/lib/types/contacts";

interface Props {
  contactId: string | null;
  pipelineId: string;
  leadId?: string | null;
  lead?: Lead;
  podeCriarContato?: boolean;
}

export function ContatoDoNegocio({
  contactId,
  pipelineId,
  leadId,
  lead,
  podeCriarContato: canCreateContact = false,
}: Props) {
  const t = useT();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [link, setLink] = useState<string | null | undefined>(undefined);
  const effective = link !== undefined ? link : contactId;
  return (
    <>
      {effective ? (
        <ContactLinked
          contactId={effective}
          pipelineId={pipelineId}
          leadId={leadId ?? null}
          onDesvinculado={() => setLink(null)}
        />
      ) : (
        <WithoutContact
          leadId={leadId ?? null}
          pipelineId={pipelineId}
          onVinculado={(id) => setLink(id)}
        />
      )}
      {!effective && lead && leadId === lead.id && canCreateContact && (
        <>
          <Button type="button" size="sm" variant="outline" onClick={() => setCreating(true)}>
            {t("Create contact")}
          </Button>
          {creating && (
            <NewContactDialog
              key={lead.id}
              open
              onOpenChange={setCreating}
              leadId={lead.id}
              nomeInicial={lead.title}
              dadosIniciais={dadosDoCardParaContato(lead)}
              referenciaDoCard={lead.description}
              permitirIniciarConversa={false}
              onCriado={(c) => {
                setLink(c.id);
                void qc.invalidateQueries({ queryKey: chaveDoQuadro(pipelineId) });
                void qc.invalidateQueries({ queryKey: chaveDosContatosRelacionados(lead.id) });
              }}
            />
          )}
        </>
      )}
      <PeopleRelated leadId={leadId ?? null} />
    </>
  );
}

function WithoutContact({
  leadId,
  pipelineId,
  onVinculado: onLinked,
}: {
  leadId: string | null;
  pipelineId: string;
  onVinculado: (contactId: string) => void;
}) {
  const t = useT();
  const [openLocal, setOpen] = useState(false);
  return (
    <div className="space-y-2" data-testid="negocio-sem-contato">
      <p className="text-xs text-text-muted">{t("This deal has no linked contact.")}</p>
      {!leadId ? null : openLocal ? (
        <SelectorOfLink
          leadId={leadId}
          pipelineId={pipelineId}
          onVinculado={(id) => {
            setOpen(false);
            onLinked(id);
          }}
        />
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="px-2 text-xs lg:h-7"
          data-testid="vincular-contato"
          onClick={() => setOpen(true)}
        >
          {t("Link contact")}
        </Button>
      )}
    </div>
  );
}

function SelectorOfLink({
  leadId,
  pipelineId,
  onVinculado: onLinkedLocal,
}: {
  leadId: string;
  pipelineId: string;
  onVinculado: (contactId: string) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [searchLocal, setSearch] = useState("");
  const [errorLocal, setError] = useState<string | null>(null);
  const edit = useEditLead(pipelineId);
  const term = searchLocal.trim();
  const { data, isLoading } = useContactList({ search: term || undefined, limit: 5 });
  const contacts = (data?.pages[0]?.data ?? []).filter((c) => !c.is_anonymized);

  async function linkLocal(contact: Contact) {
    setError(null);
    try {
      await edit.mutateAsync({ leadId, patch: { contact_id: contact.id } });
      await qc.invalidateQueries({ queryKey: chaveDosContatosRelacionados(leadId) });
      toast.success(t("Contact linked to the deal."));
      onLinkedLocal(contact.id);
    } catch (err) {
      setError(err instanceof ApiError ? t(err.message) : t("We couldn't link the contact."));
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-border p-2" data-testid="seletor-de-vinculo">
      <div className="space-y-1">
        <Label htmlFor="busca-do-contato-a-vincular" className="text-xs">
          {t("Search contact")}
        </Label>
        <Input
          id="busca-do-contato-a-vincular"
          value={searchLocal}
          placeholder={t("Search by name or phone")}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {isLoading && <p className="text-[11px] text-text-muted">{t("Loading…")}</p>}
      {!isLoading && contacts.length === 0 && (
        <p className="text-[11px] text-text-muted">{t("No contact found.")}</p>
      )}
      <ul className="space-y-1">
        {contacts.map((contactLocal) => {
          const name = nomeDoContato(contactLocal) ?? "";
          return (
            <li key={contactLocal.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 truncate">{name || "—"}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto px-2 text-[11px] lg:h-6"
                disabled={edit.isPending}
                aria-label={`${t("Link")} ${name}`.trim()}
                onClick={() => linkLocal(contactLocal)}
              >
                {t("Link")}
              </Button>
            </li>
          );
        })}
      </ul>
      {errorLocal && <MessageOfError texto={errorLocal} />}
    </div>
  );
}

function MessageOfError({ texto: text }: { texto: string }) {
  return (
    <p role="alert" data-testid="erro-ao-vincular" className="text-[11px] text-destructive">
      {text}
    </p>
  );
}

function ContactLinked({
  contactId,
  pipelineId,
  leadId,
  onDesvinculado: onUnlinked,
}: {
  contactId: string;
  pipelineId: string;
  leadId: string | null;
  onDesvinculado: () => void;
}) {
  const t = useT();
  const { data, isLoading, isError } = useContact(contactId);
  const contactLocal2 = data?.data;

  return (
    <>
      {isLoading ? (
        <p className="text-xs text-text-muted">{t("Loading…")}</p>
      ) : isError || !contactLocal2 ? (
        <p className="text-xs text-text-muted">{t("Couldn't load the contact.")}</p>
      ) : (
        <Tabs defaultValue="dados" data-testid="contato-do-negocio">
          <TabsList>
            <TabsTrigger value="dados">{t("Data")}</TabsTrigger>
            <TabsTrigger value="links">{t("Links")}</TabsTrigger>
          </TabsList>
          <TabsContent value="dados">
            <DataOfContact contato={contactLocal2} />
          </TabsContent>
          <TabsContent value="links">
            <FormOfLinks key={contactLocal2.updated_at} contato={contactLocal2} pipelineId={pipelineId} />
          </TabsContent>
        </Tabs>
      )}
      <FooterOfLink pipelineId={pipelineId} leadId={leadId} onDesvinculado={onUnlinked} />
    </>
  );
}

function FooterOfLink({
  pipelineId,
  leadId,
  onDesvinculado: onUnlinkedLocal,
}: {
  pipelineId: string;
  leadId: string | null;
  onDesvinculado: () => void;
}) {
  const t = useT();
  const [errorLocal2, setErrorLocal] = useState<string | null>(null);
  const editLocal = useEditLead(pipelineId);
  if (!leadId) return null;

  async function unlink() {
    if (!leadId) return;
    setErrorLocal(null);
    try {
      await editLocal.mutateAsync({ leadId, patch: { contact_id: null } });
      toast.success(t("Contact unlinked from the deal."));
      onUnlinkedLocal();
    } catch (err) {
      setErrorLocal(
        err instanceof ApiError ? t(err.message) : t("We couldn't unlink the contact."),
      );
    }
  }

  return (
    <div className="mt-1 space-y-1">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="px-2 text-[11px] text-text-muted hover:text-destructive lg:h-6"
        disabled={editLocal.isPending}
        onClick={unlink}
      >
        {t("Unlink contact")}
      </Button>
      {errorLocal2 && <MessageOfError texto={errorLocal2} />}
    </div>
  );
}

function PeopleRelated({ leadId }: { leadId: string | null }) {
  const t = useT();
  const { data, isLoading, isError } = useContatosRelacionados(leadId);
  if (!leadId) return null;
  if (isError) {
    return (
      <p className="mt-2 text-xs text-destructive">
        {t("I couldn't load the related people.")}
      </p>
    );
  }
  if (isLoading) return null;
  const people = data?.data ?? [];
  return (
    <div className="mt-3 space-y-1" data-testid="pessoas-relacionadas">
      <p className="text-[11px] font-medium tracking-wide text-text-muted uppercase">
        {t("Related people")}
      </p>
      {people.length === 0 ? (
        <p className="text-xs text-text-muted">{t("No related people yet.")}</p>
      ) : (
        <ul className="space-y-1">
          {people.map((person) => (
            <li key={person.contact_id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
              <span className="min-w-0 truncate">{person.nome ?? "—"}</span>
              {person.papel && <span className="text-text-muted">({person.papel})</span>}
              {person.anonimizado && <span className="text-text-muted">{t("Anonymized")}</span>}
              {person.telefone && (
                <span className="text-text-muted tabular-nums">{person.telefone}</span>
              )}
              {person.conversa_id && (
                <Link
                  href={`/app/inbox?id=${person.conversa_id}`}
                  aria-label={`${t("Open conversation with")} ${person.nome ?? person.telefone ?? ""}`.trim()}
                  className="text-accent underline-offset-2 hover:underline"
                >
                  {t("Conversation")}
                </Link>
              )}
              <RemoveParticipant leadId={leadId} pessoa={person} />
            </li>
          ))}
        </ul>
      )}
      <AddParticipant leadId={leadId} />
      <AddByPhone leadId={leadId} />
    </div>
  );
}

function AddByPhone({ leadId }: { leadId: string }) {
  const t = useT();
  const [openLocal2, setOpenLocal] = useState(false);
  if (openLocal2) {
    return <FormOfPhone leadId={leadId} onFechar={() => setOpenLocal(false)} />;
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-7 px-2 text-xs text-text-muted hover:text-text"
      data-testid="adicionar-pelo-telefone"
      onClick={() => setOpenLocal(true)}
    >
      {t("+ phone")}
    </Button>
  );
}

function FormOfPhone({ leadId, onFechar: onClose }: { leadId: string; onFechar: () => void }) {
  const t = useT();
  const [phone, setPhone] = useState("");
  const [nameLocal, setName] = useState("");
  const [roleLocal, setRole] = useState("");
  const enable = useAdicionarPeloTelefone(leadId);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!phone.trim()) {
      toast.error(t("Enter the phone."));
      return;
    }
    try {
      const r = await enable.mutateAsync({
        telefone: phone.trim(),
        nome: nameLocal.trim() || null,
        papel: roleLocal.trim() || null,
      });
      toast.success(
        r.jaExistia
          ? t("The contact that already had this number was linked to the deal.")
          : t("Phone linked to the deal."),
      );
      onClose();
    } catch {
      // `useAdicionarPeloTelefone` já mostra o erro da API (telefone inválido,
      // contato principal, sem permissão); aqui só não deixar a rejeição
      // escapar como erro não tratado.
    }
  }

  return (
    <form
      onSubmit={save}
      className="space-y-2 rounded-md border border-border p-2"
      data-testid="formulario-do-telefone"
    >
      <div className="space-y-1">
        <Label htmlFor="telefone-da-pessoa" className="text-xs">
          {t("Phone")}
        </Label>
        <Input
          id="telefone-da-pessoa"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="nome-da-pessoa" className="text-xs">
          {t("Name (optional)")}
        </Label>
        <Input id="nome-da-pessoa" value={nameLocal} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="papel-do-telefone" className="text-xs">
          {t("Role")}
        </Label>
        <Input
          id="papel-do-telefone"
          value={roleLocal}
          maxLength={40}
          placeholder={t("Buyer, store…")}
          onChange={(e) => setRole(e.target.value)}
        />
      </div>
      <div className="flex gap-1">
        <Button type="submit" size="sm" className="h-7 px-2 text-xs" disabled={enable.isPending}>
          {enable.isPending ? t("Turning on…") : t("Link to the deal")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-[11px] text-text-muted"
          onClick={onClose}
        >
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function RemoveParticipant({ leadId, pessoa: personLocal }: { leadId: string; pessoa: ContatoRelacionado }) {
  const t = useT();
  const remove = useRemoverParticipante(leadId);
  const targetLocal = personLocal.nome ?? "";
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="ml-auto h-6 px-2 text-[11px] text-text-muted hover:text-destructive"
      disabled={remove.isPending}
      aria-label={`${t("Remove")} ${targetLocal}`.trim()}
      onClick={() =>
        remove.mutate(personLocal.contact_id, {
          onSuccess: () => toast.success(t("Participant removed.")),
        })
      }
    >
      {t("Remove")}
    </Button>
  );
}

function AddParticipant({ leadId }: { leadId: string }) {
  const t = useT();
  const [openLocal3, setOpenLocal2] = useState(false);
  if (openLocal3) {
    return <FormOfParticipant leadId={leadId} onFechar={() => setOpenLocal2(false)} />;
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-7 px-2 text-xs text-text-muted hover:text-text"
      data-testid="adicionar-participante"
      onClick={() => setOpenLocal2(true)}
    >
      {t("Add participant")}
    </Button>
  );
}

function FormOfParticipant({ leadId, onFechar: onCloseLocal }: { leadId: string; onFechar: () => void }) {
  const t = useT();
  const [searchLocal2, setSearchLocal] = useState("");
  const [roleLocal2, setRoleLocal] = useState("");
  const add = useAdicionarParticipante(leadId);
  const termLocal = searchLocal2.trim();
  const { data, isLoading } = useContactList({ search: termLocal || undefined, limit: 5 });
  const contactsLocal = data?.pages[0]?.data ?? [];

  async function include(contactId: string) {
    try {
      await add.mutateAsync({ contact_id: contactId, papel: roleLocal2.trim() || null });
      toast.success(t("Participant added."));
      onCloseLocal();
    } catch {
      // `useAdicionarParticipante` já mostra o erro da API; aqui só não deixar a
      // rejeição escapar como erro não tratado.
    }
  }

  return (
    <div
      className="space-y-2 rounded-md border border-border p-2"
      data-testid="formulario-de-participante"
    >
      <div className="space-y-1">
        <Label htmlFor="papel-do-participante" className="text-xs">
          {t("Role")}
        </Label>
        <Input
          id="papel-do-participante"
          value={roleLocal2}
          maxLength={40}
          placeholder={t("Payer, passenger…")}
          onChange={(e) => setRoleLocal(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="busca-de-participante" className="text-xs">
          {t("Search contact")}
        </Label>
        <Input
          id="busca-de-participante"
          value={searchLocal2}
          onChange={(e) => setSearchLocal(e.target.value)}
        />
      </div>
      {isLoading && <p className="text-[11px] text-text-muted">{t("Loading…")}</p>}
      {!isLoading && contactsLocal.length === 0 && (
        <p className="text-[11px] text-text-muted">{t("No contact found.")}</p>
      )}
      <ul className="space-y-1">
        {contactsLocal.map((contactLocal3) => (
          <li key={contactLocal3.id} className="flex items-center gap-2 text-xs">
            <span className="min-w-0 truncate">{nomeDoContato(contactLocal3) ?? "—"}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto h-6 px-2 text-[11px]"
              disabled={add.isPending}
              onClick={() => include(contactLocal3.id)}
            >
              {t("Add")}
            </Button>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-[11px] text-text-muted"
        onClick={onCloseLocal}
      >
        {t("Cancel")}
      </Button>
    </div>
  );
}

function DataOfContact({ contato: contactLocal4 }: { contato: Contact }) {
  const t = useT();
  const nameLocal2 = nomeDoContato(contactLocal4);
  const digits = (contactLocal4.phone_number ?? "").replace(/\D/g, "");

  return (
    <div className="space-y-2 text-sm">
      <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-xs text-text-muted">{t("Name")}</dt>
        <dd className="min-w-0 truncate">{nameLocal2 ?? "—"}</dd>

        <dt className="text-xs text-text-muted">{t("Phone")}</dt>
        <dd className="min-w-0 tabular-nums">
          {contactLocal4.phone_number ? (
            <span className="inline-flex flex-wrap items-center gap-x-2">
              {contactLocal4.phone_number}
              {digits && (
                <a
                  href={`https://wa.me/${digits}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-accent underline-offset-2 hover:underline"
                >
                  {t("Open in WhatsApp")}
                </a>
              )}
            </span>
          ) : (
            "—"
          )}
        </dd>

        <dt className="text-xs text-text-muted">{t("Email")}</dt>
        <dd className="min-w-0 truncate">
          {contactLocal4.email ? (
            <a href={`mailto:${contactLocal4.email}`} className="underline-offset-2 hover:underline">
              {contactLocal4.email}
            </a>
          ) : (
            "—"
          )}
        </dd>
      </dl>
      <Link
        href={`/app/contacts/${contactLocal4.id}`}
        className="inline-block text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
      >
        {t("View full contact record")}
      </Link>
    </div>
  );
}

function FormOfLinks({ contato: contactLocal5, pipelineId }: { contato: Contact; pipelineId: string }) {
  const t = useT();
  const qc = useQueryClient();
  const update = useUpdateContact(contactLocal5.id);
  const [values, setValues] = useState<LinksDoContato>(() => lerLinks(contactLocal5.custom_fields));
  const [attemptedSave, setAttemptedSave] = useState(false);
  const invalidItems = new Set<TipoDeLink>(tiposInvalidos(values));

  function set(typeLocal: TipoDeLink, valueLocal: string) {
    setValues((current) => ({ ...current, [typeLocal]: valueLocal }));
  }

  async function saveLocal(e: FormEvent) {
    e.preventDefault();
    setAttemptedSave(true);
    if (invalidItems.size > 0) {
      toast.error(t("Check the highlighted links: only http(s) addresses are valid."));
      return;
    }
    try {
      await update.mutateAsync({
        custom_fields: aplicarLinks(contactLocal5.custom_fields, values),
      });
      await qc.invalidateQueries({ queryKey: chaveDoQuadro(pipelineId) });
      toast.success(t("Links saved."));
    } catch {
      // `useUpdateContact` já mostra o erro da API; aqui só não deixar a
      // rejeição escapar como erro não tratado.
    }
  }

  return (
    <form onSubmit={saveLocal} className="space-y-3" data-testid="formulario-de-links">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {TIPOS_DE_LINK.map(({ id, rotulo: label }) => {
          const href = normalizarLink(values[id]);
          const errorLocal3 = attemptedSave && invalidItems.has(id);
          return (
            <div key={id} className="space-y-1">
              <Label htmlFor={`link-${id}`} className="text-xs">
                {t(label)}
              </Label>
              <div className="flex gap-1">
                <Input
                  id={`link-${id}`}
                  value={values[id] ?? ""}
                  onChange={(e) => set(id, e.target.value)}
                  maxLength={1000}
                  placeholder={EXEMPLO_DE_LINK}
                  aria-invalid={errorLocal3 || undefined}
                  className={errorLocal3 ? "border-destructive" : undefined}
                />
                {href && (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${t("Open")} ${t(label)}`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border text-text-muted hover:text-text"
                  >
                    ↗
                  </a>
                )}
              </div>
              {errorLocal3 && <p className="text-[11px] text-destructive">{t("Invalid address.")}</p>}
            </div>
          );
        })}
      </div>
      <Button type="submit" size="sm" disabled={update.isPending}>
        {update.isPending ? t("Saving…") : t("Save links")}
      </Button>
    </form>
  );
}
