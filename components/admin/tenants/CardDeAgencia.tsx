"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { configuracaoAgenciaSchema, type ConfiguracaoAgencia } from "@/lib/agencias/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function CardDeAgencia({
  organizationId,
  inicial,
  utilizadas,
  podeEditar,
}: {
  organizationId: string;
  inicial: ConfiguracaoAgencia;
  utilizadas: number;
  podeEditar: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [habilitada, setHabilitada] = useState(inicial.habilitada);
  const [limite, setLimite] = useState(String(inicial.limite_clientes));
  const [inclusos, setInclusos] = useState(inicial.clientes_inclusos ?? false);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState("");
  async function salvar(event: FormEvent) {
    event.preventDefault();
    const parsed = configuracaoAgenciaSchema.safeParse({
      habilitada,
      clientes_inclusos: inclusos,
      limite_clientes: limite.trim() ? Number(limite) : NaN,
    });
    if (!parsed.success) {
      setMensagem(t("Enter a whole number limit between 0 and 10000."));
      return;
    }
    setSalvando(true);
    setMensagem("");
    try {
      await apiClient.patch(`/api/v1/admin/tenants/${organizationId}/agencia`, parsed.data);
      setMensagem(t("Agency settings saved."));
      router.refresh();
    } catch {
      setMensagem(t("We couldn't save the agency settings."));
    } finally {
      setSalvando(false);
    }
  }
  return (
    <form onSubmit={salvar} className="space-y-4 rounded-lg border p-6">
      <h2 className="text-lg font-semibold">{t("Client organization management")}</h2>
      <p className="text-sm text-muted-foreground">
        {t("Linked organizations")}: {utilizadas}
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={habilitada}
          disabled={!podeEditar || salvando}
          onChange={(e) => setHabilitada(e.target.checked)}
        />
        {t("Allow this agency to manage client organizations")}
      </label>
      <label className="block space-y-2">
        <span>{t("Client organization limit")}</span>
        <Input
          type="number"
          min={0}
          max={10000}
          step={1}
          value={limite}
          disabled={!podeEditar || salvando}
          onChange={(e) => setLimite(e.target.value)}
        />
      </label>
      <p className="text-sm text-muted-foreground">
        {t(
          "Lowering the limit keeps existing clients. Suspended organizations still count.",
        )}
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={inclusos}
          disabled={!podeEditar || salvando}
          onChange={(e) => setInclusos(e.target.checked)}
        />
        {t("Include clients in the agency's commercial agreement")}
      </label>
      <p className="text-sm text-muted-foreground">
        {t(
          "Allows creating clients without an individual subscription, even with billing active. Amounts and percentages are negotiated separately; there's no automatic per-client charge.",
        )}
      </p>
      <Button type="submit" disabled={!podeEditar || salvando}>
        {t("Save")}
      </Button>
      <p role="status" aria-live="polite">
        {mensagem}
      </p>
    </form>
  );
}
