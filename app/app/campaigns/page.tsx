import type { Metadata } from "next";

import { CampaignList } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaigns" };

export default function CampaignsPage() {
  // Auth and organization are already guaranteed by the /app layout; the list loads
  // through the API, which independently checks the `manager` role.
  return <CampaignList />;
}
