import { isModuleEnabled, isModuleEnabledWithMemo } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const MILEAGE_REVIEW_MODULE = "revisao_por_km" as const;

export async function isMileageReviewEnabled(): Promise<boolean> {
  try {
    return await isModuleEnabled(createAdminClient(), MILEAGE_REVIEW_MODULE);
  } catch {
    return false;
  }
}

export async function isMileageReviewEnabledWithMemo(): Promise<boolean> {
  try {
    return await isModuleEnabledWithMemo(createAdminClient(), MILEAGE_REVIEW_MODULE);
  } catch {
    return false;
  }
}
