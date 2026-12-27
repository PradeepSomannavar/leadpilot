"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
export function Configuration({ enabled: inicial }: { enabled: boolean }) {
  const t = useT();
  const router = useRouter();
  const [enabled, setEnabled] = useState(inicial);
  const [salvando, setSalvando] = useState(false);
  async function gravar(novo: boolean) {
    setSalvando(true);
    try {
      const res = await fetch("/api/v1/cadencias/configuracao", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: novo }) });
      if (!res.ok) throw new Error();
      setEnabled(novo);
      router.refresh();
      toast.success(t("Configuration saved."));
    } catch { toast.error(t("We couldn't save the settings.")); }
    finally { setSalvando(false); }
  }
  return <div className="mx-auto max-w-3xl space-y-6 p-6">
    <h1 className="text-xl font-semibold">{t("Email sequences")}</h1>
    <Card className="space-y-4 p-6">
      <label className="flex items-center justify-between gap-4"><span>{t("Use sequences in this company")}</span><Switch checked={enabled} disabled={salvando} onCheckedChange={(novo) => void gravar(novo)} /></label>
      <p className="text-sm text-text-muted">{t("Turning it off keeps the sequences and enrollments and stops new sends. Unsubscribe links keep working.")}</p>
      <p className="text-sm text-text-muted">{t("Emails use the transport configured by the server owner. Enrollment is manual; opens are only counted with the recipient's permission.")}</p>
      {enabled && <Button asChild><Link href="/app/cadencias">{t("Open sequences")}</Link></Button>}
    </Card>
  </div>;
}
