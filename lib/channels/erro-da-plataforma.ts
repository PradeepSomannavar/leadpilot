
const OF_SENDING_WHOLE = new Set([
  "132015",
  "132016",
  "132000",
  "132001",
  "132005",
  "132007",
  "132012",
  "131048",
  "131031",
  "368",
  "131042",
  "131063",
  "131064",
  "INVALID_TEMPLATE_PARAMS",
  "INVALID_TEMPLATE_HEADER",
  "INVALID_TEMPLATE_BUTTON_PARAM",
  "TEMPLATE_REQUIRED",
  "message_allowance_exceeded",
  "template_not_approved",
]);

const CODE_MARKED = /\[plataforma:([A-Za-z0-9_]+)\]/;
const CODE_IN_BEGINNING = /^\s*(\d{2,6})\b/;
const CODE_AFTER_OF_CHANNEL = /^\s*[a-z]+_(\d{1,6}):/;
const CODE_OF_PARTNER =
  /\b(INVALID_TEMPLATE_PARAMS|INVALID_TEMPLATE_HEADER|INVALID_TEMPLATE_BUTTON_PARAM|TEMPLATE_REQUIRED|message_allowance_exceeded)\b/;
const CODE_OF_PRE_FLIGHT = /^(template_not_approved|template_missing_values)\b/;

export function codigoDaPlataforma(
  errorCode: string | null | undefined,
  errorMessage: string | null | undefined,
): string | null {
  const code = (errorCode ?? "").trim();
  if (/^\d{2,6}$/.test(code)) return code;
  const text = errorMessage ?? "";
  const marked = CODE_MARKED.exec(text);
  if (marked) return marked[1]!;
  const preFlight = CODE_OF_PRE_FLIGHT.exec(text);
  if (preFlight) return preFlight[1]!;
  const ofPartner = CODE_OF_PARTNER.exec(text);
  if (ofPartner) return ofPartner[1]!;
  const afterOfChannel = CODE_AFTER_OF_CHANNEL.exec(text);
  if (afterOfChannel) return afterOfChannel[1]!;
  const inBeginning = CODE_IN_BEGINNING.exec(text);
  if (inBeginning) return inBeginning[1]!;
  return null;
}

const REJECTION_OF_TEMPLATE = /^(?:[a-z]+_(\d{1,6}|erro)|(template_missing|template_stale)):\s*/;

export function recusaDoEnvioDeModelo(
  errorMessage: string | null | undefined,
): { codigo: string; textoDoProvedor: string } | null {
  const textLocal = (errorMessage ?? "").trim();
  const found = REJECTION_OF_TEMPLATE.exec(textLocal);
  if (!found) return null;
  return { codigo: (found[1] ?? found[2])!, textoDoProvedor: textLocal.slice(found[0].length).slice(0, 300) };
}

export function falhaDoEnvioInteiro(codeLocal: string | null): boolean {
  return codeLocal !== null && OF_SENDING_WHOLE.has(codeLocal);
}

export function ehLimiteDeVelocidade(codeLocal2: string | null, message: string | null | undefined): boolean {
  if (codeLocal2 === "130429") return true;
  const textLocal2 = message ?? "";
  return /\brate_limited\b/i.test(textLocal2) || /^zernio_[a-z_]+: 429\b/.test(textLocal2);
}

export const FRASES_DA_PLATAFORMA: Record<string, string> = {
  "131050": "The person turned off this company's marketing messages on WhatsApp. Don't try again.",
  "131049":
    "WhatsApp limited how many promotions this person receives. You can try again after 24 hours.",
  "131026": "Couldn't deliver: the number doesn't have WhatsApp or the app is outdated.",
  "130472": "The person is part of a WhatsApp experiment that doesn't receive this message. No charge was made.",
  "131021": "The recipient is the sending number itself.",
  "131047": "More than 24 hours have passed since the customer's last message: outside the window, only an approved template.",
  "131056": "Too many messages in a row to the same person. Wait a few minutes.",
  "130429": "The number reached the per-second sending limit. Try again in a moment.",
  "132015": "The template was paused by the platform for low quality.",
  "132016": "The template was disabled by the platform.",
  "132000": "The values sent don't match the template's variables.",
  "132001": "The template doesn't exist on this number in this language.",
  "132005": "The template text with the values became too long.",
  "132007": "The content violates the platform's template policy.",
  "132012": "The format of a value doesn't match the template (for example, the header image link is missing).",
  "131048": "The number was restricted by the platform due to spam reports.",
  "131031": "The number's account is blocked on the platform.",
  "368": "The number's account is temporarily blocked for violating the policies.",
  "131042": "There's a problem with the account's payment on the platform.",
  "131063": "Marketing messages are disabled for this account in the API.",
  "131064": "The template was recategorized by the platform.",
  INVALID_TEMPLATE_PARAMS: "Values are missing for the template's variables. Nothing was sent.",
  INVALID_TEMPLATE_HEADER: "The template header doesn't match (media type or link). Nothing was sent.",
  INVALID_TEMPLATE_BUTTON_PARAM: "A button value doesn't match the template. Nothing was sent.",
  TEMPLATE_REQUIRED: "The send needs an approved template.",
  message_allowance_exceeded:
    "The number provider's monthly message quota ran out. Add a payment method there.",
  template_not_approved: "The template isn't approved on the platform right now.",
  template_missing_values: "A template variable's value is missing for this contact.",
  template_missing: "This template isn't in the number's template list. Sync it in Connections, on the Templates tab.",
  template_stale: "The template changed on the platform after it was configured. Configure the sending again.",
  "190": "Access to the Official WhatsApp expired or was revoked. Reconnect the number in Connections.",
  "10": "Permission for this send is missing on the Official WhatsApp. Review the number's permissions in Connections.",
  "200": "Permission for this send is missing on the Official WhatsApp. Review the number's permissions in Connections.",
  "4": "The connection with the Official WhatsApp reached its request limit for now. Try again later.",
};

export function fraseDaFalha(codeLocal3: string | null, textRaw: string | null | undefined): string | null {
  if (codeLocal3 !== null && Object.hasOwn(FRASES_DA_PLATAFORMA, codeLocal3)) return FRASES_DA_PLATAFORMA[codeLocal3]!;
  const raw = (textRaw ?? "").trim();
  return raw === "" ? null : raw.slice(0, 300);
}

const BRAND_OF_WAIT = /\[espera:(\d{1,6})s\]/;

export function marcaDeEspera(seconds: number | null): string {
  return seconds !== null && Number.isFinite(seconds) && seconds > 0 ? ` [espera:${Math.ceil(seconds)}s]` : "";
}

export function esperaPedidaPeloCanal(error: string | null | undefined): number | null {
  const foundLocal = BRAND_OF_WAIT.exec(error ?? "");
  return foundLocal ? Number(foundLocal[1]) * 1000 : null;
}

export function segundosDoRetryAfter(value: string | null | undefined, nowLocal: number = Date.now()): number | null {
  const rawLocal = (value ?? "").trim();
  if (rawLocal === "") return null;
  if (/^\d+$/.test(rawLocal)) return Number(rawLocal);
  const when = Date.parse(rawLocal);
  if (Number.isNaN(when)) return null;
  return Math.max(0, Math.ceil((when - nowLocal) / 1000));
}
