import { moldeDeProvisionadora } from "./molde-de-provisionadora";

moldeDeProvisionadora({
  modulo: "lista_de_espera",
  tabelas: ["calendar_waitlist"],
  protecaoPropria: ["calendar_waitlist"],
});
