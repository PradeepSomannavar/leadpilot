/**
 * Schemas registry. Add new entities as `lib/schemas/<entity>.ts` and re-export here.
 * ADR-03: Zod no boundary de TODA API route (Spec 09 §12).
 */
export * from "./_validate";
export * from "./calendar";
export * from "./health";
export * from "./leads";
export * from "./contacts";
export * from "./team";
export * from "./onboarding";
export * from "./messaging";
export * from "./customer-service-participants";
export * from "./routing";
export * from "./webhooks";
