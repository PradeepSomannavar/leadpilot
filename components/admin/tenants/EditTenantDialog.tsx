"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TenantForm } from "@/app/app/settings/tenant/_form";
import { useUpdateTenantData } from "@/hooks/useUpdateTenantData";
import type { TenantOrganization } from "@/hooks/useTenantDetail";
import { useT } from "@/hooks/i18n/useT";
import type { TenantInput } from "@/lib/schemas/settings";

interface EditTenantDialogProps {
  open: boolean;
  onClose: () => void;
  organization: TenantOrganization;
}

function valoresIniciais(o: TenantOrganization): TenantInput {
  return {
    display_name: o.display_name,
    legal_name: o.legal_name ?? "",
    cnpj: o.cnpj,
    country: o.country ?? "BR",
    timezone: o.timezone ?? "America/Sao_Paulo",
    locale: (o.locale ?? "pt-BR") as TenantInput["locale"],
    currency: (o.currency ?? "BRL") as TenantInput["currency"],
    media_retention_days: o.media_retention_days ?? 180,
    media_retention_enforced: o.media_retention_enforced ?? true,
    dpo_email: o.dpo_email,
    privacy_policy_url: o.privacy_policy_url,
  };
}

export function EditTenantDialog({ open, onClose, organization }: EditTenantDialogProps) {
  const t = useT();
  const salvar = useUpdateTenantData(organization.id);

  return (
    <Dialog
      open={open}
      onOpenChange={(aberto) => {
        if (!aberto) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Edit tenant details")}</DialogTitle>
          <DialogDescription>
            {t("The same details the company administrator sees in Settings › Company.")}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <TenantForm initial={valoresIniciais(organization)} onSave={salvar} onSaved={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}
