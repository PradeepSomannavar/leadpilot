import type { Metadata } from "next";

import { CampaignConfig } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign settings" };

export default function CampaignSettingsPage() {
  return <CampaignConfig />;
}
