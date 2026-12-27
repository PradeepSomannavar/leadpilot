"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { editLeadTagConfigSchema } from "@/lib/followup/graph-schema";

import type { ConfigOf } from "./shared";

/** The `edit_lead_tag` node (#2065) — the tags this control writes to the lead. */
export function EditLeadTagForm({
  config,
  onChange,
}: {
  config: ConfigOf<"edit_lead_tag">;
  onChange: (c: ConfigOf<"edit_lead_tag">) => void;
}) {
  const t = useT();
  const [text, setText] = useState(() => config.tags.join(", "));
  const [error, setError] = useState<string | null>(null);

  const save = (bruto: string) => {
    setText(bruto);
    const tags = bruto
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const parsed = editLeadTagConfigSchema.safeParse({ tags });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setError(null);
    if (parsed.data.tags.join("\u0000") !== config.tags.join("\u0000")) onChange(parsed.data);
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="edit-lead-tag">{t("Tags to save on the lead")}</Label>
      <Input
        id="edit-lead-tag"
        value={text}
        placeholder={t("e.g.: vip, open-quote")}
        onChange={(e) => save(e.target.value)}
        aria-invalid={error !== null}
      />
      {error && <p className="text-xs text-error-fg">{error}</p>}
      <p className="text-xs text-text-muted">
        {t("Separate with commas. Tags the lead already has are kept and nothing is deleted.")}
      </p>
    </div>
  );
}
