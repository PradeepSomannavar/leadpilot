
import { provisionerTemplate } from "./molde-de-provisionadora";
provisionerTemplate({ modulo: "cadencias", tabelas: ["email_cadences", "email_cadence_enrollments", "email_cadence_events", "email_cadence_suppressions", "email_cadence_recipients"], protecaoPropria: ["email_cadences", "email_cadence_enrollments", "email_cadence_events", "email_cadence_suppressions", "email_cadence_recipients"] });
