"use client";
import { useContext } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

export function SeletorDeAtendente(props: {
  value: string | undefined;
  onChange: (attendant: string | undefined) => void;
}) {
  const hasProvider = useContext(QueryClientContext) !== undefined;
  return hasProvider ? <SelectorWithTeam {...props} /> : null;
}

function SelectorWithTeam({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (attendantLocal: string | undefined) => void;
}) {
  const t = useT();
  const { data } = useAssignableMembers(true);
  const members = Array.isArray(data) ? data : [];
  const outsideOfList = value != null && !members.some((m) => m.user_id === value);

  return (
    <Select value={value ?? "all"} onValueChange={(v) => onChange(v === "all" ? undefined : v)}>
      <SelectTrigger
        className={cn(
          "h-8 min-w-0 flex-1 rounded-full border-transparent bg-surface-elevated px-3 text-xs shadow-none",
          value != null && "border-accent bg-accent-soft text-accent",
        )}
        aria-label={t("Filter by agent")}
      >
        <SelectValue placeholder={t("All agents")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{t("All agents")}</SelectItem>
        {outsideOfList && value != null && (
          <SelectItem value={value}>{t("Agent removed")}</SelectItem>
        )}
        {members.map((m) => (
          <SelectItem key={m.user_id} value={m.user_id}>
            {rotuloDoMembro(m, t)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
