import { requireAuth } from "@/lib/auth/server";
import { HelpContent } from "./_client";

/** HELP INSIDE THE PRODUCT — the index that was missing (issue #3567, slice F1). */
export const dynamic = "force-dynamic";

export default async function HelpPage() {
  await requireAuth();
  return <HelpContent />;
}
