import { redirect } from "next/navigation";

export default function Page(): never {
  redirect("/app/connections?aba=oficial&sub=templates");
}
