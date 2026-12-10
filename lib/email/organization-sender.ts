import { organizationBrandingFromSettings } from "@/lib/branding/organization";

export interface OrganizationSender {
  readonly fromName: string | null;
  readonly replyTo: string | null;
}

export const NO_ORGANIZATION_SENDER: OrganizationSender = {
  fromName: null,
  replyTo: null,
};

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function textOrNullValue(value: string | null | undefined): string | null {
  const clean = (value ?? "").trim();
  return clean.length > 0 ? clean : null;
}

export function organizationSenderFromSettings(settings: unknown): OrganizationSender {
  const brand = organizationBrandingFromSettings(settings);
  if (!brand) return NO_ORGANIZATION_SENDER;
  const replyTo = textOrNullValue(brand.email_reply_to);
  return {
    fromName: textOrNullValue(brand.email_from_name),
    replyTo: replyTo && ADDRESS.test(replyTo) ? replyTo : null,
  };
}
