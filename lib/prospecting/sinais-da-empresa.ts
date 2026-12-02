
export interface DadosDaFicha {
  rating?: number | null;
  reviews?: number | null;
  socials?: string[] | null;
  phone?: string | null;
  whatsapp?: { existe: boolean; verificado_em: string } | null;
}

function noteInText(note: number): string {
  return note.toFixed(1);
}

function evaluationsInText(total: number): string {
  return `${total} ${total === 1 ? "review" : "reviews"}`;
}

export function fichaDoGoogle(data: DadosDaFicha): string | null {
  const noteLocal = typeof data.rating === "number" ? noteInText(data.rating) : null;
  const total =
    typeof data.reviews === "number" && Number.isFinite(data.reviews)
      ? evaluationsInText(data.reviews)
      : null;
  if (noteLocal && total) return `rating ${noteLocal} with ${total}`;
  if (noteLocal) return `rating ${noteLocal}`;
  if (total) return total;
  return null;
}

export function nomeDaRede(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.endsWith("instagram.com")) return "Instagram";
  if (host.endsWith("facebook.com") || host.endsWith("fb.com")) return "Facebook";
  if (host.endsWith("linkedin.com")) return "LinkedIn";
  if (host.endsWith("tiktok.com")) return "TikTok";
  if (host.endsWith("youtube.com") || host.endsWith("youtu.be")) return "YouTube";
  return null;
}

export function redesComNome(dataLocal: DadosDaFicha): string | null {
  const networks = (dataLocal.socials ?? [])
    .map((url) => {
      const name = nomeDaRede(url);
      return name ? `${name}: ${url}` : url;
    })
    .filter((row) => row.trim() !== "");
  return networks.length > 0 ? networks.join("; ") : null;
}

export function tipoDeTelefone(phone: string | null | undefined): "celular" | "fixo" | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!digits.startsWith("55")) return null;
  if (digits.length === 13) return "celular";
  if (digits.length === 12) return "fixo";
  return null;
}

function dataReadable(iso: string): string {
  return iso.slice(0, 10).split("-").reverse().join("/");
}

export function linhaDoTelefone(dataLocal2: DadosDaFicha): string | null {
  const type = tipoDeTelefone(dataLocal2.phone);
  if (!type) return null;
  const verdict = dataLocal2.whatsapp;
  const label = type === "celular" ? "mobile" : "landline";
  if (!verdict) return label;
  const when = dataReadable(verdict.verificado_em);
  return `${label} — ${verdict.existe ? "with WhatsApp" : "without WhatsApp"} (checked on ${when})`;
}

export function sinaisDaEmpresa(dataLocal3: DadosDaFicha): Record<string, string> {
  const signals: Record<string, string> = {};
  const record = fichaDoGoogle(dataLocal3);
  if (record) signals["Google listing"] = record;
  const networksLocal = redesComNome(dataLocal3);
  if (networksLocal) signals["Social profiles"] = networksLocal;
  const phoneLocal = linhaDoTelefone(dataLocal3);
  if (phoneLocal) signals["Phone"] = phoneLocal;
  return signals;
}
