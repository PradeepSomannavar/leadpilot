import { createHash } from "node:crypto";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail } from "@/lib/api/wrappers";
import { generateAppIcon, readIconFile } from "@/lib/branding/icone-do-app";
import { installationBranding } from "@/lib/branding/instalacao";
import { outputBranding } from "@/lib/branding/saida";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";

export const dynamic = "force-dynamic";
const iconSize = z.enum(["180", "192", "512", "maskable"]);
/**
 * [side length, fraction of the side occupied by the design]. 180 is for iPhone,
 * which rounds the corners.
 */
const DIAGRAM = {
  "180": [180, 0.8],
  "192": [192, 1],
  "512": [512, 1],
  maskable: [512, 0.56],
} as const;

/** Public read of the same branding shown on the login page; no tenant data. */
export async function GET(request: Request, { params }: { params: Promise<{ size: string }> }) {
  const readValue = iconSize.safeParse((await params).size);
  if (!readValue.success) return fail("invalid_request", "Invalid icon size.", 400);
  const ip = clientIpFromHeaders(request.headers) ?? "local";
  const key = createHash("sha256").update(ip).digest("hex");
  const limit = await checkRateLimit(`app-icon:${key}`, 60, 60);
  if (!limit.allowed) return fail("rate_limited", "Too many icon reads.", 429);
  const branding = await outputBranding(null);
  const row = await installationBranding();
  const uploadedFile = await readIconFile(row?.favicon_path);
  const [side, content] = DIAGRAM[readValue.data];
  const body = await generateAppIcon(side, branding, uploadedFile, content);
  return new Response(body, {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=60, stale-while-revalidate=600",
      "x-content-type-options": "nosniff",
    },
  });
}
