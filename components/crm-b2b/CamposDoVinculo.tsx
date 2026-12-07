"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

export interface Relationship {
  job_title: string;
  is_decision_maker: boolean;
}

export const EMPTY_RELATIONSHIP: Relationship = { job_title: "", is_decision_maker: false };

export function RelationshipFields({
  valor: valueLocal,
  onChange,
}: {
  valor: Relationship;
  onChange: (v: Relationship) => void;
}) {
  const t = useT();
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
      <div className="grid gap-1.5">
        <Label htmlFor="vinculo-cargo">{t("Job title")}</Label>
        <Input
          id="vinculo-cargo"
          value={valueLocal.job_title}
          maxLength={200}
          onChange={(e) => onChange({ ...valueLocal, job_title: e.target.value })}
        />
      </div>
      <div className="flex items-center gap-2 pb-2">
        <Switch
          id="vinculo-decisor"
          checked={valueLocal.is_decision_maker}
          onCheckedChange={(v) => onChange({ ...valueLocal, is_decision_maker: v })}
        />
        <Label htmlFor="vinculo-decisor">{t("Decision maker")}</Label>
      </div>
    </div>
  );
}
