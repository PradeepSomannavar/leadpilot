"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { updateTenant } from "@/app/actions/settings/updateTenant";
import { useT } from "@/hooks/i18n/useT";
import { goToMfaChallenge } from "@/lib/auth/go-to-mfa-challenge";
import { VISIBLE_LANGUAGES } from "@/lib/i18n/record";
import { SUPPORTED_CURRENCIES, currencySymbol, type SupportedCurrency } from "@/lib/money";
import { offeredCountries, countryProfile } from "@/lib/legal/country-profile";
import { tenantSchema, type Locale, type TenantInput } from "@/lib/schemas/settings";
import { OFFERED_TIME_ZONES } from "@/lib/time/time-zones";

interface Props {
  initial: TenantInput;
  /**
   * Quem grava. Padrão: a server action do próprio tenant (Configurações ›
   * Empresa). A gestão de tenants do admin da plataforma passa a rota dela —
   * mesmos campos, mesma validação, outra autoridade.
   */
  onSave?: (dados: TenantInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Chamado depois de gravar com sucesso (ex.: fechar o diálogo do admin). */
  onSaved?: () => void;
}

// A mesma lista de toda tela de fuso — ver `lib/time/time-zones.ts`.
const TIMEZONES = OFFERED_TIME_ZONES.map((f) => f.codigo);

export function TenantForm({ initial, onSave, onSaved }: Props) {
  const t = useT();
  const [form, setForm] = useState<TenantInput>(initial);
  const [isPending, startTransition] = useTransition();

  // O rótulo do nome legal e do número da empresa vem do PERFIL DO PAÍS
  // (issue #1946, item 4): a mesma troca de país que muda o documento do
  // contato muda estes dois rótulos. Escrevê-los aqui em duro mostrava
  // "Razão social"/"CNPJ" para uma organização em Portugal.
  const perfil = countryProfile(form.country);

  function set<K extends keyof TenantInput>(key: K, value: TenantInput[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = tenantSchema.safeParse(form);
    if (!parsed.success) {
      toast.error(t("Invalid data."));
      return;
    }
    startTransition(async () => {
      const r = await (onSave ?? updateTenant)(parsed.data);
      if (r.ok) {
        toast.success(t("Organization updated."));
        onSaved?.();
      } else if (r.error === "mfa_required") goToMfaChallenge();
      else toast.error(`${t("Error")}: ${r.error}`);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl">
      <Card className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="display_name">{t("Display name")}</Label>
            <Input
              id="display_name"
              value={form.display_name}
              onChange={(e) => set("display_name", e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="legal_name">{t(perfil.empresa.rotuloNomeLegal)}</Label>
            <Input
              id="legal_name"
              value={form.legal_name}
              onChange={(e) => set("legal_name", e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="cnpj">{t(perfil.empresa.rotuloNumero)}</Label>
            <Input
              id="cnpj"
              value={form.cnpj ?? ""}
              onChange={(e) => set("cnpj", e.target.value || null)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="dpo_email">{t("DPO email")}</Label>
            <Input
              id="dpo_email"
              type="email"
              value={form.dpo_email ?? ""}
              onChange={(e) => set("dpo_email", e.target.value || null)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="timezone">{t("Time zone")}</Label>
            <Select value={form.timezone} onValueChange={(v) => set("timezone", v)}>
              <SelectTrigger id="timezone">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIMEZONES.map((tz) => (
                  <SelectItem key={tz} value={tz}>
                    {tz}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {VISIBLE_LANGUAGES.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="locale">{t("Language")}</Label>
              <Select
                value={form.locale}
                onValueChange={(v) => set("locale", v as Locale)}
              >
                <SelectTrigger id="locale">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VISIBLE_LANGUAGES.map(({ codigo, nomeNativo }) => (
                    <SelectItem key={codigo} value={codigo}>
                      {nomeNativo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="currency">{t("Currency")}</Label>
            <Select
              value={form.currency}
              onValueChange={(v) => set("currency", v as SupportedCurrency)}
            >
              <SelectTrigger id="currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPPORTED_CURRENCIES.map((moeda) => (
                  <SelectItem key={moeda} value={moeda}>
                    {moeda} · {currencySymbol(moeda)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t("Applies to every price in the catalog. A product that's already registered keeps the currency it was created with.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="country">{t("Country")}</Label>
            <Select
              value={form.country ?? "BR"}
              onValueChange={(v) => {
                // Escolher o país SUGERE o fuso dele (issue #2347, item 4): uma
                // organização de Portugal que nunca trocou o fuso ficava com o
                // `America/Sao_Paulo` do padrão e mandava ao titular datas em
                // GMT-3. A sugestão entra no campo logo acima — e quem quiser
                // outro fuso ainda pode recusá-la, que é só trocar ali.
                const sugerido = countryProfile(v).fusoDoSugerido;
                setForm((f) => ({ ...f, country: v, timezone: sugerido }));
              }}
            >
              <SelectTrigger id="country">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {offeredCountries().map((pais) => (
                  <SelectItem key={pais.codigo} value={pais.codigo}>
                    {pais.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t(
                "This is where the contact's document, the law cited in the access document, and the deadline in business days come from. Only countries with the law reviewed appear — the list is short on purpose.",
              )}
            </p>
            {/* Quem responde pelo documento precisa saber que a revisão foi
                feita por IA (doc 88). O texto fala de Portugal: só o perfil PT
                declara `revisadaPorIa`, e um teste prende isso. */}
            {perfil.lei?.revisadaPorIa && (
              <p
                role="note"
                data-testid="aviso-revisao-por-ia"
                className="rounded-md border border-warning bg-warning-bg p-3 text-xs text-warning-fg"
              >
                {t(
                  "The GDPR citation (Article 15 of Regulation (EU) 2016/679) was checked against the official text in an AI-made review, with no lawyer in Portugal. The system's deadlines (7 and 15 business days) are shorter than the legal deadline of one month, and the access report does not yet include all the information required by Article 15. Changing the country changes the rule for the contact's document: from then on, a CPF sent via API, import, or integration is rejected as an invalid NIF. The system does not replace your data protection officer: confirm with them the texts sent to data subjects, especially in marketing campaigns, which in Portugal generally require prior consent (Law 41/2004, art. 13-A).",
                )}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="media_retention_days">{t("Media retention (days)")}</Label>
            <Input
              id="media_retention_days"
              type="number"
              min={30}
              max={3650}
              value={form.media_retention_days}
              onChange={(e) => set("media_retention_days", Number(e.target.value))}
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <Label htmlFor="media_retention_enforced">
                {t("Automatic cleanup of old media")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {form.media_retention_enforced
                  ? t("On: deletes media and internal-note attachments older than {n} days.").replace(
                      "{n}",
                      String(form.media_retention_days),
                    )
                  : t("Off: conversation media and internal-note attachments are not deleted by age.")}
              </p>
            </div>
            <Switch
              id="media_retention_enforced"
              checked={form.media_retention_enforced}
              onCheckedChange={(v) => {
                if (v && !form.media_retention_enforced) {
                  if (window.confirm(t("When you turn this on, message media and internal-note attachments older than {n} days will start being deleted.").replace("{n}", String(form.media_retention_days)))) {
                    set("media_retention_enforced", true);
                  }
                } else {
                  set("media_retention_enforced", v);
                }
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="privacy_policy_url">{t("Privacy policy URL")}</Label>
            <Input
              id="privacy_policy_url"
              type="url"
              value={form.privacy_policy_url ?? ""}
              onChange={(e) => set("privacy_policy_url", e.target.value || null)}
            />
          </div>
        </div>

        <div className="flex sm:justify-end">
          <Button type="submit" disabled={isPending} className="w-full sm:w-auto">
            {isPending ? t("Saving…") : t("Save")}
          </Button>
        </div>
      </Card>
    </form>
  );
}
