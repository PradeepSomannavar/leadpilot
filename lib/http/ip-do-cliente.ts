/** DE ONDE VEIO A REQUISIÇÃO — uma régua só. */

import { isIP } from "node:net";

import { ipEhEspecial } from "@/lib/automation/outbound-ip";

/**
 * O primeiro salto do `x-forwarded-for`, ou o `x-real-ip`. Sem proxy à frente o
 * Next já preenche o `x-forwarded-for` com o endereço do socket (ver …
 */
export function ipDoCliente(headers: Headers): string | null {
  const declarado = process.env.IP_DO_CLIENTE_HEADER?.trim();
  if (declarado) {
    const daBorda = headers.get(declarado)?.trim();
    if (daBorda && isIP(daBorda) !== 0) return daBorda;
  }
  const encaminhado = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (encaminhado) return encaminhado;
  const real = headers.get("x-real-ip")?.trim();
  return real || null;
}

/** O mesmo valor, mas só quando o Postgres o aceitaria como `inet`. */
export function ipDoClienteParaInet(headers: Headers): string | null {
  const bruto = ipDoCliente(headers);
  if (bruto === null) return null;
  if (bruto.includes("%") || bruto.includes("/")) return null;
  return isIP(bruto) === 0 ? null : bruto;
}

/**
 * Cabeçalhos que só um proxy escreve. O servidor do Next NÃO os inventa — ao
 * contrário do `x-forwarded-for`, ver abaixo.
 */
const MARCAS_DE_PROXY = ["x-real-ip", "x-forwarded-server", "cf-connecting-ip", "forwarded"] as const;

/** A requisição atravessou um proxy de borda (veio da internet)? */
export function chegouPelaBorda(headers: Headers): boolean {
  if (MARCAS_DE_PROXY.some((nome) => headers.has(nome))) return true;
  if (headers.get("x-forwarded-proto")?.trim().toLowerCase() === "https") return true;
  const saltos = headers.get("x-forwarded-for");
  if (saltos === null) return false;
  return saltos.split(",").some((salto) => {
    const ip = salto.trim();
    return isIP(ip) === 0 || !ipEhEspecial(ip);
  });
}
