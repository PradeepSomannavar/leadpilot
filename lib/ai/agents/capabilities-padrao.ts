
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { enablePackage } from "@/lib/mcp/tools/selection-by-package";


export const DEFAULT_ONBOARDING_PACKAGE = "vender" as const;


export function catalogWithHandler() {
  const withHandler = new Set(allTools.map((t) => t.name));
  return TOOL_CATALOG.filter((c) => withHandler.has(c.name));
}

export function defaultOnboardingCapabilities(): string[] {
  const catalog = catalogWithHandler();
  return enablePackage([], catalog, DEFAULT_ONBOARDING_PACKAGE);
}
