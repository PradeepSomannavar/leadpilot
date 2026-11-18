"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { InterfaceEditor } from "@/components/team/InterfaceEditor";
import {
  INTERFACE_COMPLETA,
  interfaceSettingsSchema,
  interfaceTemDestino,
} from "@/lib/navigation/interface";
import { tenantCreationFields } from "@/lib/schemas/tenant-creation";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type CreateTenantResponse, useCreateTenant } from "@/hooks/useCreateTenant";
import { ApiError } from "@/lib/api/types";
import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { copyToClipboard } from "@/lib/clipboard";
import { formatCents } from "@/lib/money";

// ---------------------------------------------------------------------------
// Schema (mirrors server Zod; client keeps it in sync)
// ---------------------------------------------------------------------------

const formSchema = z.object(tenantCreationFields);

type FormValues = z.infer<typeof formSchema>;

// ---------------------------------------------------------------------------
// Slug helper
// ---------------------------------------------------------------------------

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// ---------------------------------------------------------------------------
// CNPJ mask
// ---------------------------------------------------------------------------

function maskCnpj(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  if (digits.length <= 12)
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

// ---------------------------------------------------------------------------
// Form component
// ---------------------------------------------------------------------------

/** Um plano ativo de `cobranca_planos`, como o formulário o oferece. */
export interface PlanoParaEscolher {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: string;
  intervalo: string;
  trial_dias: number;
}

/** Valor do item "Sem cobrança": o Select do Radix não aceita valor vazio. */
const ISENTA = "isenta";

/** O preço na moeda do plano (migration 9332), na convenção dela. */
function formatarPreco(cents: number, moeda: string): string {
  return formatCents(cents, moeda);
}

export function NewTenantForm({
  cobranca,
  moldeDeIa = null,
  agenciasLigado = false,
}: {
  /** Spec da cobrança §9: ligada, o plano de cobrança substitui o rótulo antigo (D-2). */
  cobranca: { ligada: boolean; planos: readonly PlanoParaEscolher[] };
  /**
   * O molde de IA da instalação (migration 9096), quando há um: a empresa que
   * nascer deste formulário recebe a IA dele. Dito AQUI, no momento de criar,
   * e não só em Recursos opcionais — é aqui que a pessoa decide criar.
   */
  moldeDeIa?: { nome: string } | null;
  /** Módulo `agencias` (doc 321). Desligado, o bloco some e o pedido não leva `agencia`. */
  agenciasLigado?: boolean;
}) {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const createTenant = useCreateTenant();
  const [ownerInterface, setOwnerInterface] = useState(INTERFACE_COMPLETA);
  const [slugLocked, setSlugLocked] = useState(false);
  const [created, setCreated] = useState<CreateTenantResponse["data"] | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      display_name: "",
      slug: "",
      legal_name: "",
      cnpj: "",
      plan: "standard",
      plano_id: undefined,
      owner_email: "",
      agencia: { habilitada: false, limite_clientes: 0, clientes_inclusos: false },
    },
  });

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = form;

  // Auto-generate slug from display_name until user edits slug manually
  const handleDisplayNameChange = (value: string) => {
    setValue("display_name", value);
    if (!slugLocked) {
      setValue("slug", slugify(value), { shouldValidate: true });
    }
  };

  const handleSlugChange = (value: string) => {
    const clean = value.toLowerCase().replace(/[^a-z0-9-]/g, "");
    setValue("slug", clean, { shouldValidate: true });
    setSlugLocked(clean.length > 0);
  };

  const handleCnpjChange = (value: string) => {
    setValue("cnpj", maskCnpj(value));
  };

  const onSubmit = handleSubmit(async (values) => {
    try {
      const result = await createTenant.mutateAsync({
        display_name: values.display_name,
        slug: values.slug,
        legal_name: values.legal_name || undefined,
        cnpj: values.cnpj || undefined,
        // Ligada: o plano de cobrança (ausente = isenta) e nunca o rótulo antigo.
        ...(cobranca.ligada ? { plano_id: values.plano_id } : { plan: values.plan }),
        owner_email: values.owner_email,
        owner_interface_settings: ownerInterface,
        ...(agenciasLigado ? { agencia: values.agencia } : {}),
      });

      toast.success(t("Tenant created successfully!"));
      setCreated(result.data);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "conflict") {
          form.setError("slug", { message: t("This slug is already in use") });
          return;
        }
        toast.error(`${t("Error creating tenant:")} ${err.message}`);
      } else {
        toast.error(t("Unexpected error creating tenant"));
      }
    }
  });

  const planValue = useWatch({ control: form.control, name: "plan" });
  const planoIdValue = useWatch({ control: form.control, name: "plano_id" });

  if (created)
    return (
      <Card className="mx-auto max-w-2xl">
        <CardHeader>
          <CardTitle>{t("Organization created")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            {t("You're already an admin of")} {created.display_name}.
          </p>
          {created.owner_invitation && (
            <div className="space-y-3">
              <p>
                {created.owner_invitation.email_dispatched
                  ? t("Invitation sent by email.")
                  : t(
                      "The email wasn't confirmed as sent. Copy the link and share it with the person in charge.",
                    )}
              </p>
              <Label htmlFor="owner-invite">{t("Invitation link")}</Label>
              <Input id="owner-invite" readOnly value={created.owner_invitation.accept_url} />
              <p>
                {t("Valid until")}{" "}
                {new Date(created.owner_invitation.expires_at).toLocaleString(idioma)}.
              </p>
              <Button
                onClick={async () => {
                  if (await copyToClipboard(created.owner_invitation!.accept_url))
                    toast.success(t("Link copied"));
                  else toast.error(t("Select and copy the link above."));
                }}
              >
                {t("Copy invitation")}
              </Button>
              <p className="text-sm text-muted-foreground">
                {t("If the invitation expires, open Team in the organization to generate another one.")}
              </p>
            </div>
          )}
          <Button asChild>
            <a href="/app">{t("Back to the app")}</a>
          </Button>
          <Button variant="outline" asChild>
            <a href={`/admin/tenants/${created.id}`}>{t("View organization")}</a>
          </Button>
        </CardContent>
      </Card>
    );

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("New organization")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("You'll have admin access and will be able to complete the initial setup.")}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("Organization details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-5" noValidate>
            {/* display_name */}
            <div className="space-y-1.5">
              <Label htmlFor="display_name">
                {t("Display name")} <span className="text-error-fg">*</span>
              </Label>
              <Input
                id="display_name"
                placeholder={t("Maria’s Store")}
                {...register("display_name")}
                onChange={(e) => handleDisplayNameChange(e.target.value)}
                aria-invalid={!!errors.display_name}
              />
              {errors.display_name && (
                <p className="text-xs text-error-fg">{t(errors.display_name.message ?? "")}</p>
              )}
            </div>

            {/* slug */}
            <div className="space-y-1.5">
              <Label htmlFor="slug">
                Slug <span className="text-error-fg">*</span>
              </Label>
              <Input
                id="slug"
                placeholder="tienda-de-maria"
                {...register("slug")}
                onChange={(e) => handleSlugChange(e.target.value)}
                aria-invalid={!!errors.slug}
                className="font-mono"
              />
              <p className="text-xs text-muted-foreground">
                {t("Only lowercase letters, numbers, and hyphens. Generated automatically.")}
              </p>
              {errors.slug && (
                <p className="text-xs text-error-fg">{t(errors.slug.message ?? "")}</p>
              )}
            </div>

            {/* legal_name */}
            <div className="space-y-1.5">
              <Label htmlFor="legal_name">{t("Legal name")}</Label>
              <Input
                id="legal_name"
                placeholder={t("Maria da Silva LTDA")}
                {...register("legal_name")}
                aria-invalid={!!errors.legal_name}
              />
              {errors.legal_name && (
                <p className="text-xs text-error-fg">{t(errors.legal_name.message ?? "")}</p>
              )}
            </div>

            {/* cnpj */}
            <div className="space-y-1.5">
              <Label htmlFor="cnpj">CNPJ</Label>
              <Input
                id="cnpj"
                placeholder="00.000.000/0000-00"
                {...register("cnpj")}
                onChange={(e) => handleCnpjChange(e.target.value)}
                inputMode="numeric"
                maxLength={18}
                aria-invalid={!!errors.cnpj}
                className="font-mono"
              />
              {errors.cnpj && (
                <p className="text-xs text-error-fg">{t(errors.cnpj.message ?? "")}</p>
              )}
            </div>

            {/* plano: com a cobrança ligada, o plano de cobrança substitui o rótulo antigo (D-2) */}
            {cobranca.ligada ? (
              <div className="space-y-1.5">
                <Label htmlFor="plano_id">{t("Billing plan")}</Label>
                <Select
                  value={planoIdValue ?? ISENTA}
                  onValueChange={(v) => setValue("plano_id", v === ISENTA ? undefined : v)}
                >
                  <SelectTrigger id="plano_id" aria-label={t("Billing plan")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ISENTA}>{t("No billing (exempt)")}</SelectItem>
                    {cobranca.planos.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.nome} · {formatarPreco(p.preco_cents, p.moeda)}{" "}
                        {p.intervalo === "mes" ? t("per month") : t("per year")} · {p.trial_dias} {t("trial days")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {cobranca.planos.length === 0
                    ? t(
                        "No plan created yet: the company starts exempt. Create plans in Billing and assign one in the company's panel.",
                      )
                    : t(
                        "With a plan, the company starts on a free trial for the plan's days. When exempt, it doesn't pay and has no limits.",
                      )}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="plan">{t("Plan")}</Label>
                <Select
                  value={planValue}
                  onValueChange={(v) => setValue("plan", v as "standard" | "pro" | "enterprise")}
                >
                  <SelectTrigger id="plan" aria-label={t("Plan")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="pro">Pro</SelectItem>
                    <SelectItem value="enterprise">Enterprise</SelectItem>
                  </SelectContent>
                </Select>
                {errors.plan && (
                  <p className="text-xs text-error-fg">{t(errors.plan.message ?? "")}</p>
                )}
              </div>
            )}

            {agenciasLigado && (
            <div className="space-y-3 rounded-lg border p-4">
              <label className="flex items-center gap-2">
                <input type="checkbox" {...register("agencia.habilitada")} />
                {t("Allow this agency to manage client organizations")}
              </label>
              <Label htmlFor="limite_clientes">{t("Client organization limit")}</Label>
              <Input
                id="limite_clientes"
                type="number"
                min={0}
                max={10000}
                step={1}
                {...register("agencia.limite_clientes", { valueAsNumber: true })}
              />
              <label className="flex items-center gap-2">
                <input type="checkbox" {...register("agencia.clientes_inclusos")} />
                {t("Include clients in the agency's commercial agreement")}
              </label>
              <p className="text-sm text-muted-foreground">
                {t(
                  "Allows creating clients without an individual subscription, even with billing active. Amounts and percentages are negotiated separately; there's no automatic per-client charge.",
                )}
              </p>
            </div>
            )}
            {/* owner_email */}
            <div className="space-y-1.5">
              <Label htmlFor="owner_email">
                {t("Responsible party’s email")} <span className="text-error-fg">*</span>
              </Label>
              <Input
                id="owner_email"
                type="email"
                placeholder="responsable@empresa.com"
                {...register("owner_email")}
                aria-invalid={!!errors.owner_email}
              />
              {errors.owner_email && (
                <p className="text-xs text-error-fg">{t(errors.owner_email.message ?? "")}</p>
              )}
            </div>

            <InterfaceEditor
              value={ownerInterface}
              onChange={setOwnerInterface}
              role="admin"
              disabled={isSubmitting}
            />
            {moldeDeIa && (
              <p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground" data-testid="aviso-molde-de-ia">
                {t(
                  "This company's AI will be copied from {empresa}, the template chosen in Optional features: the model for each function and the default model, with this installation's AI key.",
                ).replace("{empresa}", moldeDeIa.nome)}
              </p>
            )}
            {/* Actions */}
            <div className="flex items-center gap-3 pt-2">
              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  !interfaceSettingsSchema.safeParse(ownerInterface).success ||
                  !interfaceTemDestino(ownerInterface, "admin")
                }
              >
                {isSubmitting ? t("Creating...") : t("Create organization")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => router.back()}
                disabled={isSubmitting}
              >
                {t("Cancel")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
