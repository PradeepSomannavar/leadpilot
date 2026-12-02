"use client";

import { useState, type FormEvent } from "react";
import { format } from "date-fns";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ListaDeLinks } from "@/components/contacts/ListaDeLinks";
import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import {
  autoriaDoUsuario,
  cnpjInvalido,
  diagnosticoVazio,
  escritoPelaIA,
  gravacaoDaAba,
  lerDiagnostico,
  TETO_DO_DIAGNOSTICO,
  textosDoDiagnostico,
  type CampoDeTexto,
  type TextosDoDiagnostico,
} from "@/lib/contacts/diagnostico-do-contato";
import {
  EXEMPLO_DE_LINK,
  lerLinks,
  linksParaExibir,
  tiposInvalidos,
  TIPOS_DE_LINK,
  TAMANHO_MAXIMO_DO_LINK,
  type LinksDoContato,
  type TipoDeLink,
} from "@/lib/leads/links-de-contato";
import type { Contact } from "@/lib/types/contacts";

interface Props {
  contato: Contact;
  podeEditar: boolean;
  usuarioId: string;
}

export function DiagnosticoDoContato({ contato: contact, podeEditar: canEdit, usuarioId: userId }: Props) {
  const t = useT();
  const localeOfData = useLocaleDeData();
  const diagnosis = lerDiagnostico(contact.custom_fields);
  const links = linksParaExibir(contact.custom_fields);
  const ofAi = escritoPelaIA(diagnosis);

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="text-lg font-semibold">{t("Company diagnosis")}</h2>
      {ofAi && <Badge variant="secondary">{t("Written by the AI")}</Badge>}
      {diagnosis.em && (
        <span className="text-xs text-muted-foreground">
          {t("Updated on")}{" "}
          {format(new Date(diagnosis.em), "dd/MM/yyyy HH:mm", { locale: localeOfData })}
        </span>
      )}
    </div>
  );

  if (!canEdit) {
    const empty = diagnosticoVazio(diagnosis) && links.length === 0;
    return (
      <Card className="space-y-4 p-4" data-testid="diagnostico-do-contato">
        {header}
        {empty ? (
          <p className="text-sm text-muted-foreground">{t("Nothing filled in yet.")}</p>
        ) : (
          <dl className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
            <Row rotulo={t("Segment")} valor={diagnosis.segmento} />
            <Row rotulo={t("CNPJ")} valor={textosDoDiagnostico(diagnosis).cnpj} />
            <Row rotulo={t("Diagnostics")} valor={diagnosis.resumo} largo />
            <Row rotulo={t("Suggested offer")} valor={diagnosis.oferta} largo />
            <Row rotulo={t("Team notes")} valor={diagnosis.observacoes} largo />
            {links.length > 0 && (
              <div className="md:col-span-2">
                <dt className="text-xs uppercase text-muted-foreground">{t("Links")}</dt>
                <dd className="mt-1">
                  <ListaDeLinks links={links} />
                </dd>
              </div>
            )}
          </dl>
        )}
      </Card>
    );
  }

  return (
    <Card className="space-y-4 p-4" data-testid="diagnostico-do-contato">
      {header}
      {ofAi && (
        <p className="text-sm text-muted-foreground">
          {t("Review before using. The AI badge goes away when you save a change to the diagnosis or the offer.")}
        </p>
      )}
      <FormOfDiagnosis contato={contact} usuarioId={userId} />
    </Card>
  );
}

function Row({ rotulo: label, valor: valueLocal, largo: wide }: { rotulo: string; valor?: string; largo?: boolean }) {
  if (!valueLocal) return null;
  return (
    <div className={wide ? "md:col-span-2" : undefined}>
      <dt className="text-xs uppercase text-muted-foreground">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words">{valueLocal}</dd>
    </div>
  );
}

function FormOfDiagnosis({ contato: contactLocal, usuarioId: userIdLocal }: { contato: Contact; usuarioId: string }) {
  const t = useT();
  const update = useUpdateContact(contactLocal.id);
  const [initial] = useState<TextosDoDiagnostico>(() =>
    textosDoDiagnostico(lerDiagnostico(contactLocal.custom_fields)),
  );
  const [texts, setTexts] = useState<TextosDoDiagnostico>(initial);
  const [linksInitials] = useState<LinksDoContato>(() => lerLinks(contactLocal.custom_fields));
  const [links, setLinks] = useState<LinksDoContato>(linksInitials);
  const [attemptedSave, setAttemptedSave] = useState(false);
  const [rereading, setRereading] = useState(false);
  const busy = rereading || update.isPending;
  const linksInvalidItems = new Set<TipoDeLink>(tiposInvalidos(links));
  const cnpjRejected = cnpjInvalido(texts.cnpj);

  function set(field: CampoDeTexto, valueLocal2: string) {
    setTexts((current) => ({ ...current, [field]: valueLocal2 }));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setAttemptedSave(true);
    if (cnpjRejected) {
      toast.error(t("The tax ID (CNPJ) entered isn't valid. Check it and save again."));
      return;
    }
    if (linksInvalidItems.size > 0) {
      toast.error(t("Check the highlighted links: only http(s) addresses are valid."));
      return;
    }
    setRereading(true);
    try {
      let reread: Contact;
      try {
        reread = (await apiClient.get<{ data: Contact }>(`/api/v1/contacts/${contactLocal.id}`)).data;
      } catch (err) {
        showApiError(err);
        return;
      }
      await update.mutateAsync({
        custom_fields: gravacaoDaAba(reread.custom_fields, {
          inicial: initial,
          editado: texts,
          linksIniciais: linksInitials,
          linksEditados: links,
          autor: autoriaDoUsuario(userIdLocal),
        }),
      });
      toast.success(t("Diagnosis saved."));
    } catch {
      // `useUpdateContact` já mostra o erro da API.
    } finally {
      setRereading(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4" data-testid="formulario-do-diagnostico">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="diag-segmento" className="text-xs">
            {t("Segment")}
          </Label>
          <Input
            id="diag-segmento"
            value={texts.segmento}
            onChange={(e) => set("segmento", e.target.value)}
            maxLength={TETO_DO_DIAGNOSTICO.segmento}
            placeholder={t("E.g.: dental clinic")}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="diag-cnpj" className="text-xs">
            {t("CNPJ")}
          </Label>
          <Input
            id="diag-cnpj"
            value={texts.cnpj}
            onChange={(e) => set("cnpj", e.target.value)}
            maxLength={TETO_DO_DIAGNOSTICO.cnpj}
            inputMode="text"
            autoComplete="off"
            aria-invalid={(attemptedSave && cnpjRejected) || undefined}
          />
          {attemptedSave && cnpjRejected && (
            <p className="text-[11px] text-destructive">{t("Invalid tax ID (CNPJ).")}</p>
          )}
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="diag-resumo" className="text-xs">
          {t("Diagnostics")}
        </Label>
        <Textarea
          id="diag-resumo"
          value={texts.resumo}
          onChange={(e) => set("resumo", e.target.value)}
          maxLength={TETO_DO_DIAGNOSTICO.resumo}
          placeholder={t("What the company does, what's missing and where we can help")}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="diag-oferta" className="text-xs">
          {t("Suggested offer")}
        </Label>
        <Textarea
          id="diag-oferta"
          value={texts.oferta}
          onChange={(e) => set("oferta", e.target.value)}
          maxLength={TETO_DO_DIAGNOSTICO.oferta}
          placeholder={t("What to offer and why")}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="diag-observacoes" className="text-xs">
          {t("Team notes")}
        </Label>
        <Textarea
          id="diag-observacoes"
          value={texts.observacoes}
          onChange={(e) => set("observacoes", e.target.value)}
          maxLength={TETO_DO_DIAGNOSTICO.observacoes}
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs uppercase text-muted-foreground">{t("Links")}</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {TIPOS_DE_LINK.map((typeLocal) => {
            const errorLocal = attemptedSave && linksInvalidItems.has(typeLocal.id);
            return (
              <div key={typeLocal.id} className="space-y-1">
                <Label htmlFor={`diag-link-${typeLocal.id}`} className="text-xs">
                  {t(typeLocal.rotulo)}
                </Label>
                <Input
                  id={`diag-link-${typeLocal.id}`}
                  value={links[typeLocal.id] ?? ""}
                  onChange={(e) => setLinks((currentLocal) => ({ ...currentLocal, [typeLocal.id]: e.target.value }))}
                  maxLength={TAMANHO_MAXIMO_DO_LINK}
                  placeholder={EXEMPLO_DE_LINK}
                  aria-invalid={errorLocal || undefined}
                />
                {errorLocal && <p className="text-[11px] text-destructive">{t("Invalid address.")}</p>}
              </div>
            );
          })}
        </div>
      </fieldset>
      <Button type="submit" size="sm" disabled={busy}>
        {busy ? t("Saving…") : t("Save diagnosis")}
      </Button>
    </form>
  );
}
