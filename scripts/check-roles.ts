import { createClient } from "@supabase/supabase-js";
import * as fs from "fs";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";
const envEffective = carregarEnvLocal();
const url = envEffective.NEXT_PUBLIC_SUPABASE_URL!.trim();
const key = envEffective.SUPABASE_SERVICE_ROLE_KEY!.trim();
const sb = createClient(url, key, { auth: { persistSession: false } });
const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8"));
(async () => {
  for (const u of Object.values(creds.users) as Array<{ id: string; email: string }>) {
    const { data } = await sb
      .from("user_organizations")
      .select("user_id, organization_id, role")
      .eq("user_id", u.id);
    console.log(u.email, "→", JSON.stringify(data));
  }
})();
