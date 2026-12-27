import { redirect } from "next/navigation";

/** Rota antiga, mantida como REDIRECIONAMENTO — conectar canal agora vive em Conexões, junto dos números por QR. */
export default function Page(): never {
  redirect("/app/connections?aba=oficial");
}
