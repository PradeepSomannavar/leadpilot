"use client";
import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { InterfaceEditor } from "./InterfaceEditor";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  interfaceSettingsSchema,
  interfaceHasDestination,
  readInterface,
} from "@/lib/navigation/interface";
import type { Role } from "@/lib/auth/types";
import type { TeamMember } from "@/hooks/team/useTeamMembers";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";
export function MemberInterfaceDialog({
  member,
  onClose,
}: {
  member: TeamMember;
  onClose: () => void;
}) {
  const t = useT();
  const [settings, setSettings] = useState(readInterface(member.interface_settings).settings);
  const qc = useQueryClient();
  const router = useRouter();
  const save = useMutation({
    mutationFn: () =>
      apiClient.patch(`/api/v1/team/${member.user_id}/interface`, { interface_settings: settings }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["team"] });
      router.refresh();
      toast.success(t("Interface updated."));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Interface for")} {rotuloDoMembro(member, t)}</DialogTitle>
          <DialogDescription>{t("The change applies only to this organization and appears for the member without signing out.")}</DialogDescription>
        </DialogHeader>
        {readInterface(member.interface_settings).needsAdjustment && (
          <p role="status">{t("The previous selection contains areas that no longer exist. Check it and save again.")}</p>
        )}
        <InterfaceEditor
          value={settings}
          onChange={setSettings}
          role={member.role as Role}
          disabled={save.isPending}
        />
        <Button
          disabled={
            save.isPending ||
            !interfaceSettingsSchema.safeParse(settings).success ||
            !interfaceHasDestination(settings, member.role as Role)
          }
          onClick={() => save.mutate()}
        >
          {save.isPending ? t("Saving…") : t("Save interface")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
