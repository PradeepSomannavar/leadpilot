import { tenantCreationFields } from "@/lib/schemas/tenant-creation";
import { z } from "zod";

export { agencySettingsSchema, type AgencySettings } from "./settings";

export const createAgencyClientSchema = z
  .object({ display_name: tenantCreationFields.display_name, slug: tenantCreationFields.slug })
  .strict();
