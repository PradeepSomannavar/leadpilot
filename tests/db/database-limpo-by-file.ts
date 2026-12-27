import { execFileSync } from "node:child_process";

const container = process.env.TEST_DB_CONTAINER;
const template = process.env.TEST_DB_TEMPLATE;

if (!container || !template) {
  throw new Error(
    "TEST_DB_CONTAINER/TEST_DB_TEMPLATE ausentes — a suíte de invariantes roda por " +
      "`pnpm test:db` (scripts/test-db.sh), que sobe o Postgres efêmero e aplica o baseline no molde.",
  );
}

execFileSync(
  "docker",
  ["exec", "-i", container, "psql", "-U", "postgres", "-d", "template1", "-qtA", "-v", "ON_ERROR_STOP=1", "-f", "-"],
  {
    input: `drop database if exists postgres with (force);\ncreate database postgres template ${template};\n`,
    encoding: "utf8",
  },
);

process.env.DESKCOMM_INVARIANTS_DB_RESET = "1";
