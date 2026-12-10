"use client";

import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

export interface ContextoDoClaim {

  userId: string;

  t: (text: string) => string;
}


interface RereadConversation {
  assigned_to_user_id?: string | null;
  assigned_to_user_name?: string | null;
}


export async function takeOverConversationOnOpen(
  conversationId: string,
  { userId, t }: ContextoDoClaim,
): Promise<boolean> {
  try {
    await apiClient.post(`/api/v1/conversations/${conversationId}/claim`, {
      expected_assignee: null,
    });
    return true;
  } catch (err) {


    if (!(err instanceof ApiError && err.status === 409)) {
      showApiError(err);
      return false;
    }
    const conversation = await apiClient
      .get<{ data: RereadConversation }>(`/api/v1/conversations/${conversationId}`)
      .then((r) => r.data)
      .catch(() => null);
    const claimed = conversation?.assigned_to_user_id === userId;
    if (!claimed) {
      toast.info(
        `${t("The conversation on this number is with")} ${
          conversation?.assigned_to_user_name ?? t("another agent")
        }.`,
      );
    }
    return claimed;
  }
}
