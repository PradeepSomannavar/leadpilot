import { provisionerTemplate } from "./molde-de-provisionadora";

provisionerTemplate({
  modulo: "lista_de_espera",
  tabelas: ["calendar_waitlist"],
  protecaoPropria: ["calendar_waitlist"],
});
