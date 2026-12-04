
import { declararTools } from "./tipos";

export const TOOLS_MARKETING = declararTools([
  {
    name: "crm_publish_whatsapp_status",
    category: "write",
    rotulo: "Post an image to WhatsApp Status",
    explicacao:
      "Posts an image to the Status of a number connected to the CRM, visible to the chosen contacts or to everyone. The post goes out for real, on the viewer's phone, and disappears in 24 hours — it can't be deleted before that.",
    oQueToca: "WhatsApp Status",
    risco: "critico",
    modulo: "status_whatsapp",

    pacotes: ["vender"],


    apenasHumano: true,
  },
]);
