import { z } from "zod";

/** Corpo de `POST /api/v1/tenants/provision`. */
export const provisionTenantSchema = z
  .object({
    integration: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]{1,30}$/),
    external_id: z.string().trim().min(1).max(200),
    organization_name: z.string().trim().min(1).max(200),
    owner_email: z.string().trim().email(),
    owner_name: z.string().trim().min(1).max(200),
  })
  .strict();

export type ProvisionTenantInput = z.infer<typeof provisionTenantSchema>;
