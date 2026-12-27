import { provisionerTemplate } from "./provisionadora-template";

provisionerTemplate({
  modulo: "lista_de_espera",
  tabelas: ["calendar_waitlist"],
  protecaoPropria: ["calendar_waitlist"],
});
