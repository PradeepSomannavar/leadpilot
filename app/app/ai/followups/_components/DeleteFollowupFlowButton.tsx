"use client";

import { useT } from "@/hooks/i18n/useT";

import { useState } from "react";
import { useRouter } from "next/navigation";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Trash } from "@/lib/ui/icons";
import { useDeleteFollowupFlow } from "@/hooks/followup/useFollowupFlow";

type Props = {
  flowId: string;
  flowName: string;
/** Return to the list after deleting the flow open in the editor. */
  redirectToList?: boolean;
/** List to return to after deletion (for the current surface). */
  listHref?: string;
  variant?: "outline" | "ghost";
  size?: "sm" | "default";
};

export function DeleteFollowupFlowButton({
  flowId,
  flowName,
  redirectToList = false,
  listHref = "/app/ai/followups",
  variant = "outline",
  size = "sm",
}: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const remove = useDeleteFollowupFlow();

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className="text-destructive"
        disabled={remove.isPending}
        data-testid="delete-followup-flow"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <Trash size={14} aria-hidden className="mr-1" />
        {t("Delete")}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Delete “{nome}”?").replace("{nome}", flowName)}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("Subscriptions and versions of this flow are deleted along with it. This can't be undone.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                remove.mutate(flowId, {
                  onSuccess: () => {
                    setOpen(false);
                    if (redirectToList) router.push(listHref);
                  },
                });
              }}
            >
              {remove.isPending ? t("Deleting…") : t("Delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
