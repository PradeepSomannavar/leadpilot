import { NextRequest } from "next/server";

type Init = ConstructorParameters<typeof NextRequest>[1];

export async function pedidoComTamanho(url: string, init: Init = {}): Promise<NextRequest> {
  const serializado = new Request(url, init as RequestInit);
  const bytes = new Uint8Array(await serializado.arrayBuffer());
  const headers = new Headers(serializado.headers);
  if (!headers.has("content-length")) headers.set("content-length", String(bytes.byteLength));
  return new NextRequest(url, { method: init.method ?? "POST", headers, body: bytes });
}
