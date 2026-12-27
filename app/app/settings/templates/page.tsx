import { redirect } from "next/navigation";

/** Rota antiga, mantida como REDIRECIONAMENTO — template só existe por causa do canal oficial — vive como sub-aba dele. */
export default function Page(): never {
  redirect("/app/connections?aba=oficial&sub=templates");
}
