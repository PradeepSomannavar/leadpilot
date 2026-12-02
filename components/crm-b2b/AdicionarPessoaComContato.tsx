"use client";

import { useState } from "react";

import { FormPessoaComContato } from "@/components/crm-b2b/FormPessoaComContato";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  empresaId: string;
  aberto: boolean;
  onAbertoChange: (openLocal: boolean) => void;
  onSalvo: () => void;
}

export function AdicionarPessoaComContato({ empresaId: companyId, aberto: openLocal2, onAbertoChange: onOpenChangeLocal, onSalvo: onSaved }: Props) {
  const t = useT();
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open={openLocal2} onOpenChange={(a) => (a || !saving) && onOpenChangeLocal(a)}>
      <DialogContent onEscapeKeyDown={(e) => saving && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("Add person with contact")}</DialogTitle>
        </DialogHeader>
        <FormPessoaComContato
          empresaId={companyId}
          rotuloSecundario={t("Cancel")}
          onSecundario={() => onOpenChangeLocal(false)}
          onSalvandoChange={setSaving}
          onSalvo={() => {
            onSaved();
            onOpenChangeLocal(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
