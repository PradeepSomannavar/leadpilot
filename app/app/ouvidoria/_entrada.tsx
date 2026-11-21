"use client";

/** A CHAVE DA EMPRESA: receber manifestações ou não (#3611). */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { definirOuvidoriaDaEmpresa } from "@/app/actions/settings/definir-ouvidoria";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

export function EntradaDaOuvidoria({ ligada }: { ligada: boolean }) {
  const t = useT();
  const router = useRouter();
  const [ativa, setAtiva] = useState(ligada);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(false);

  async function trocar(proxima: boolean) {
    setSalvando(true);
    setErro(false);
    const resultado = await definirOuvidoriaDaEmpresa({ ativa: proxima });
    setSalvando(false);
    if (!resultado.ok) {
      setErro(true);
      return;
    }
    setAtiva(proxima);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Switch
          id="ouvidoria_ativa"
          checked={ativa}
          onCheckedChange={(v) => void trocar(v)}
          disabled={salvando}
        />
        <Label htmlFor="ouvidoria_ativa">{t("Receive submissions in this company")}</Label>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {t("Couldn't save. Try again.")}
        </p>
      )}
    </div>
  );
}
