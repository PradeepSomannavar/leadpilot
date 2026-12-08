"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { SearchAndSelect, errorMessage, type Option } from "@/components/crm-b2b/BuscarEEscolher";
import { RelationshipFields, EMPTY_RELATIONSHIP, type Relationship } from "@/components/crm-b2b/CamposDoVinculo";
import { AddPersonWithContact } from "@/components/crm-b2b/AdicionarPessoaComContato";
import { EditRelationship, type RelationshipBeingEdited } from "@/components/crm-b2b/EditarVinculo";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { ROLE_RANK } from "@/lib/auth/types";

interface Props {
  id: string;
}

/**
 * Editable company fields (issue #1937). The backend already accepted PATCH from
 * the start — what was missing was an action on the screen.
 */
const FIELDS = [
  "legal_name",
  "trade_name",
  "cnpj",
  "email",
  "phone",
  "street",
  "number",
  "complement",
  "district",
  "city",
  "state",
  "zip_code",
] as const;

type Field = (typeof FIELDS)[number];
type CompanyForm = Record<Field, string>;

function personOption(row: Record<string, unknown>): Option {
  return {
    id: row.id as string,
    titulo: row.full_name as string,
    detalhe:
      (Array.isArray(row.emails) ? (row.emails as string[]).join(" · ") : null) ||
      (row.email as string) ||
      null,
  };
}

function emptyForm(): CompanyForm {
  return Object.fromEntries(FIELDS.map((c) => [c, ""])) as CompanyForm;
}

function companyForm(company: Record<string, unknown>): CompanyForm {
  const f = emptyForm();
  for (const field of FIELDS) {
    const value = company[field];
    f[field] = typeof value === "string" ? value : "";
  }
  return f;
}

export function CompanyDetailClient({ id }: Props) {
  const t = useT();
  const router = useRouter();
  const { user, activeOrg } = useAuth();
  const [data, setData] = useState<{
    company: Record<string, unknown>;
    people: Array<Record<string, unknown>>;
    contacts: Array<Record<string, unknown>>;
  } | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<CompanyForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [personOpen, setPersonOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [companyLink, setCompanyLink] = useState<Relationship>(EMPTY_RELATIONSHIP);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [editedLink, setEditedLink] = useState<RelationshipBeingEdited | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/companies/${id}`);
    const json = await res.json();
    if (res.ok) setData(json.data);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function enrich() {
    setEnriching(true);
    await fetch(`/api/v1/companies/${id}/enrich`, { method: "POST" });
    setEnriching(false);
    void load();
  }

  function openEdit() {
    if (!data) return;
    setForm(companyForm(data.company));
    setEditError(null);
    setEditOpen(true);
  }

  async function save() {
    setSaving(true);
    setEditError(null);
    // `""` fails the schema (`min(1)`): an empty value becomes null, which the
    // handler stores as a null column.
    const body: Record<string, unknown> = {};
    for (const field of FIELDS) body[field] = form[field] === "" ? null : form[field];
    const res = await fetch(`/api/v1/companies/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    setSaving(false);
    if (!res.ok) {
      const hint = json?.error?.details?.dica;
      setEditError([json?.error?.message, hint].filter(Boolean).join(" ") || t("Couldn't save."));
      return;
    }
    setEditOpen(false);
    void load();
  }

  async function deleteCompany() {
    setDeleting(true);
    setDeleteError(null);
    const res = await fetch(`/api/v1/companies/${id}`, { method: "DELETE" });
    const json = await res.json().catch(() => null);
    setDeleting(false);
    if (!res.ok) {
      // The reason comes from the server: 409 means a link prevents deletion; 403 means
      // an insufficient role. The screen does not invent wording for this.
      setDeleteError(json?.error?.message || t("We couldn't delete."));
      return;
    }
    setDeleteOpen(false);
    router.push("/app/companies");
  }

  // Same tiers as app/app/contacts/[id]: `agent` to edit, `manager`
  // to delete — the same requireRole() minimum as the routes.
  const canEdit =
    Boolean(user.is_platform_admin && !user.support) ||
    Boolean(activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent);
  const canDelete =
    Boolean(user.is_platform_admin && !user.support) ||
    Boolean(activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager);

  // Correcting the role/decision-maker uses PATCH company-people/:id, minimum `agent`.
  const canEditLink =
    Boolean(user.is_platform_admin && !user.support) ||
    Boolean(activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent);

  async function linkPerson(person: Option) {
    const res = await fetch("/api/v1/company-people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company_id: id,
        person_id: person.id,
        job_title: companyLink.job_title.trim() || null,
        is_decision_maker: companyLink.is_decision_maker,
      }),
    });
    const failure = await errorMessage(res, t("Couldn't save."));
    if (!failure) {
      setCompanyLink(EMPTY_RELATIONSHIP);
      void load();
    }
    return failure;
  }

  /** Creates the person already linked to this company: the people POST accepts `company_id`. */
  async function createPerson(displayName: string) {
    const res = await fetch("/api/v1/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: displayName,
        company_id: id,
        job_title: companyLink.job_title.trim() || null,
        is_decision_maker: companyLink.is_decision_maker,
      }),
    });
    const failure = await errorMessage(res, t("Couldn't save."));
    if (!failure) {
      setCompanyLink(EMPTY_RELATIONSHIP);
      void load();
    }
    return failure;
  }

  async function unlinkPerson(linkId: string) {
    setPeopleError(null);
    const res = await fetch(`/api/v1/company-people/${linkId}`, { method: "DELETE" });
    const failure = await errorMessage(res, t("Couldn't save."));
    if (failure) setPeopleError(failure);
    void load();
  }

  if (!data) {
    return <div className="p-6 text-muted-foreground">{t("Loading…")}</div>;
  }

  const c = data.company;

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/app/companies" className="text-sm text-muted-foreground hover:underline">
            ← {t("Companies")}
          </Link>
          <h1 className="text-xl font-semibold">
            {(c.trade_name as string) || (c.legal_name as string) || t("Business")}
          </h1>
          <p className="font-mono text-sm text-muted-foreground">{(c.cnpj as string) || "—"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void enrich()} disabled={enriching}>
            {enriching ? t("Enriching…") : t("Enrich by CNPJ")}
          </Button>
          {canEdit ? (
            <Button variant="outline" onClick={openEdit}>
              {t("Edit company")}
            </Button>
          ) : null}
          {canDelete ? (
            <Button
              variant="destructive"
              onClick={() => {
                setDeleteError(null);
                setDeleteOpen(true);
              }}
            >
              {t("Delete company")}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-2 p-4">
          <h2 className="font-medium">{t("Registration details")}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("Legal name")}</dt>
            <dd>{(c.legal_name as string) || "—"}</dd>
            <dt className="text-muted-foreground">{t("Status")}</dt>
            <dd>{(c.registration_status as string) || "—"}</dd>
            <dt className="text-muted-foreground">{t("Size")}</dt>
            <dd>{(c.company_size as string) || "—"}</dd>
            <dt className="text-muted-foreground">CNAE</dt>
            <dd>
              {[c.main_cnae_code, c.main_cnae_description].filter(Boolean).join(" — ") || "—"}
            </dd>
            <dt className="text-muted-foreground">{t("Address")}</dt>
            <dd>
              {[c.street, c.number, c.district, c.city, c.state, c.zip_code]
                .filter(Boolean)
                .join(", ") || "—"}
            </dd>
            <dt className="text-muted-foreground">{t("Enrichment")}</dt>
            <dd>
              {(c.enrichment_status as string) || "—"}
              {c.enrichment_error ? ` — ${c.enrichment_error}` : ""}
            </dd>
          </dl>
        </Card>

        <Card className="space-y-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">{t("People / decision-makers")}</h2>
            {/* Minimum `agent` to ADD (migration 9370); removing the link still requires `manager`. */}
            {canEditLink ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setContactOpen(true)}>
                  {t("Add person with contact")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPersonOpen(true)}>
                  {t("Add person")}
                </Button>
              </div>
            ) : null}
          </div>
          {peopleError ? (
            <p className="text-sm text-destructive" role="alert">
              {peopleError}
            </p>
          ) : null}
          {data.people.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("No person linked.")}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.people.map((p) => {
                const person = p.people as { id: string; full_name: string; email?: string } | null;
                return (
                  <li key={p.id as string} className="flex justify-between gap-2 border-b pb-2">
                    {person ? (
                      <div>
                        <Link
                          className="font-medium hover:underline"
                          href={`/app/people/${person.id}`}
                        >
                          {person.full_name}
                        </Link>
                      </div>
                    ) : (
                      "—"
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2 text-muted-foreground">
                      {(p.job_title as string) || ""}
                      {p.is_decision_maker ? (
                        <Badge variant="secondary">{t("Decision maker")}</Badge>
                      ) : null}
                      {canEditLink ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`${t("Edit link")}: ${person?.full_name ?? ""}`}
                          onClick={() =>
                            setEditedLink({
                              id: p.id as string,
                              nome: person?.full_name ?? "",
                              job_title: (p.job_title as string | null) ?? null,
                              is_decision_maker: Boolean(p.is_decision_maker),
                            })
                          }
                        >
                          {t("Edit")}
                        </Button>
                      ) : null}
                      {canDelete ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void unlinkPerson(p.id as string)}
                        >
                          {t("Remove")}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Phone numbers and emails GROUPED by person: previously an ungrouped list,
            with no way to tell whose number each one was (issue #3198). */}
        <Card className="space-y-2 p-4 md:col-span-2">
          <h2 className="font-medium">{t("Phones and emails")}</h2>
          {data.people.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("No phone number linked to this company's people.")}
            </p>
          ) : (
            <ul className="grid gap-3 text-sm sm:grid-cols-2">
              {data.people.map((p) => {
                const person = p.people as { id: string; full_name: string; email?: string } | null;
                if (!person) return null;
                const personContacts = data.contacts.filter((ct) => ct.person_id === person.id);
                const recordEmail =
                  person.email &&
                  !personContacts.some(
                    (ct) => String(ct.email ?? "").toLowerCase() === person.email!.toLowerCase(),
                  )
                    ? person.email
                    : null;
                return (
                  <li
                    key={p.id as string}
                    className="space-y-1 rounded-md border px-3 py-2"
                    aria-label={`${t("Phones and emails")}: ${person.full_name}`}
                  >
                    <div className="flex flex-wrap items-baseline gap-2">
                      <Link href={`/app/people/${person.id}`} className="font-medium hover:underline">
                        {person.full_name}
                      </Link>
                      {p.job_title ? (
                        <span className="text-xs text-muted-foreground">{p.job_title as string}</span>
                      ) : null}
                    </div>
                    {personContacts.length === 0 && !recordEmail ? (
                      <p className="text-muted-foreground">{t("No phone or email.")}</p>
                    ) : (
                      <ul className="space-y-1">
                        {personContacts.map((ct) => (
                          <li key={ct.id as string}>
                            <Link href={`/app/contacts/${ct.id}`} className="font-mono hover:underline">
                              {(ct.phone_number as string) || (ct.email as string) || "—"}
                            </Link>
                            {ct.phone_number && ct.email ? (
                              <Link
                                href={`/app/contacts/${ct.id}`}
                                className="ml-2 text-muted-foreground hover:underline"
                              >
                                {ct.email as string}
                              </Link>
                            ) : null}
                          </li>
                        ))}
                        {recordEmail ? (
                          // Not yet a contact: opens the person's record, where
                          // "Juntar ao contato" moves it to their phone.
                          <li>
                            <Link
                              href={`/app/people/${person.id}`}
                              className="font-mono hover:underline"
                            >
                              {recordEmail}
                            </Link>
                            <span className="ml-2 text-xs text-muted-foreground">
                              {t("from the person's record")}
                            </span>
                          </li>
                        ) : null}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <SearchAndSelect
        aberto={personOpen}
        onAbertoChange={(a) => {
          setPersonOpen(a);
          if (!a) setCompanyLink(EMPTY_RELATIONSHIP);
        }}
        titulo={t("Add person")}
        endpoint="/api/v1/people"
        mapear={personOption}
        ocultar={data.people
          .map((p) => (p.people as { id: string } | null)?.id)
          .filter((x): x is string => Boolean(x))}
        placeholder={t("Search person by name or email")}
        rotuloConfirmar={t("Add")}
        onConfirmar={linkPerson}
        criarNovo={{ rotulo: t("Create new person"), acao: createPerson }}
      >
        <RelationshipFields valor={companyLink} onChange={setCompanyLink} />
      </SearchAndSelect>

      <AddPersonWithContact
        empresaId={id}
        aberto={contactOpen}
        onAbertoChange={setContactOpen}
        onSalvo={() => void load()}
      />

      <EditRelationship
        key={editedLink ? `vinculo|${editedLink.id}` : "vinculo-fechado"}
        vinculo={editedLink}
        onFechar={() => setEditedLink(null)}
        onSalvo={() => void load()}
      />

      <Dialog
        open={editOpen}
        onOpenChange={(isOpen) => {
          setEditOpen(isOpen);
          if (!isOpen) setEditError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Edit company")}</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-[60vh] gap-3 overflow-y-auto py-2 pr-1">
            <div className="grid gap-1.5">
              <Label>{t("Legal name")}</Label>
              <Input
                value={form.legal_name}
                maxLength={500}
                onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>{t("Trade name")}</Label>
              <Input
                value={form.trade_name}
                maxLength={500}
                onChange={(e) => setForm({ ...form, trade_name: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>CNPJ</Label>
              <Input
                value={form.cnpj}
                placeholder="00.000.000/0000-00"
                maxLength={32}
                onChange={(e) => setForm({ ...form, cnpj: e.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>{t("Email")}</Label>
                <Input
                  type="email"
                  value={form.email}
                  maxLength={254}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{t("Phone")}</Label>
                <Input
                  value={form.phone}
                  maxLength={40}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <div className="grid gap-1.5">
                <Label>{t("Street")}</Label>
                <Input
                  value={form.street}
                  maxLength={300}
                  onChange={(e) => setForm({ ...form, street: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{t("Number")}</Label>
                <Input
                  value={form.number}
                  maxLength={40}
                  onChange={(e) => setForm({ ...form, number: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>{t("Address line 2")}</Label>
                <Input
                  value={form.complement}
                  maxLength={120}
                  onChange={(e) => setForm({ ...form, complement: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{t("Neighborhood")}</Label>
                <Input
                  value={form.district}
                  maxLength={120}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_5rem_9rem]">
              <div className="grid gap-1.5">
                <Label>{t("City")}</Label>
                <Input
                  value={form.city}
                  maxLength={120}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>UF</Label>
                <Input
                  value={form.state}
                  maxLength={2}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>CEP</Label>
                <Input
                  value={form.zip_code}
                  maxLength={16}
                  onChange={(e) => setForm({ ...form, zip_code: e.target.value })}
                />
              </div>
            </div>
            {editError ? (
              <p className="text-sm text-destructive" role="alert">
                {editError}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onOpenChange={(isOpen) => {
          setDeleteOpen(isOpen);
          if (!isOpen) setDeleteError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Delete company")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <p>
              {t(
                "Deleting erases the company's record. If there are linked people, the deletion is refused and the screen shows the reason; nothing is deleted.",
              )}
            </p>
            <p className="font-medium">
              {(c.legal_name as string) || (c.trade_name as string) || t("Business")}
              {c.cnpj ? ` — ${c.cnpj as string}` : ""}
            </p>
            {deleteError ? (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-destructive" role="alert">
                {deleteError}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void deleteCompany()} disabled={deleting}>
              {deleting ? t("Deleting…") : t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
