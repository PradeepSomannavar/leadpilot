// Compare two disposable databases on the same PG15 instance.
// node tools/english-migration/verify-schema.mjs container original candidate [trigger-report.json]
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { maps, rename } from "./sql-rename.mjs";

const [, , container, original, candidate, report] = process.argv;
if (!candidate || original === candidate) throw Error("Specify distinct original and candidate databases");
function query(db, sql) {
  const rows = execFileSync("docker", ["exec", container, "psql", "-XAt", "-U", "postgres", "-d", db,
    "-v", "ON_ERROR_STOP=1", "-c", `select row_to_json(q) from (${sql}) q`], { encoding: "utf8", maxBuffer: 8e6 });
  return rows.trim().split("\n").map(row => JSON.parse(row));
}

const roles = `unnest(array['anon','authenticated','service_role','public']) as roles(r)`;
const objects = {
  functions: `select n.nspname, p.proname, oidvectortypes(p.proargtypes) args, p.prosecdef,
    array(select has_function_privilege(r,p.oid,'execute') from ${roles}) acl
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private')`,
  relations: `select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
    array(select has_table_privilege(r,c.oid,priv) from ${roles},
      unnest(array['select','insert','update','delete','truncate','references','trigger']) priv) acl
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','private') and c.relkind in ('r','v')`,
  columns: `select c.relname,a.attname,row_number() over (partition by a.attrelid order by a.attnum) ord,a.attnotnull,format_type(a.atttypid,a.atttypmod) type,
    array(select has_column_privilege(r,c.oid,a.attnum,priv) from ${roles},
      unnest(array['select','insert','update','references']) priv) acl
    from pg_attribute a join pg_class c on c.oid=a.attrelid
    where c.relnamespace='public'::regnamespace and c.relkind='r' and a.attnum>0 and not a.attisdropped`,
  policies: `select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
    from pg_policies where schemaname in ('public','storage')`,
  publication: `select tablename from pg_publication_tables where pubname='supabase_realtime'`,
  buckets: `select id,name,public,file_size_limit,allowed_mime_types from storage.buckets`,
};
for (const [kind, sql] of Object.entries(objects)) {
  const expected = query(original, sql).map(row => {
    if (row.attname) row.attname = maps.columns[`${row.relname}.${row.attname}`] ?? row.attname;
    if (row.proname) {
      row.proname = maps.functions[row.proname] ?? row.proname;
      row.args = rename(row.args);
    }
    if (row.policyname) {
      const ddl = rename(`CREATE POLICY "${row.policyname}" ON ${row.schemaname}.${row.tablename}`);
      row.policyname = ddl.split('"')[1];
      for (const field of ["qual", "with_check"])
        if (row[field]) row[field] = rename(`SELECT * FROM ${row.tablename} WHERE ${row[field]}`).split(" WHERE ").slice(1).join(" WHERE ");
    }
    for (const field of ["relname", "tablename", "id", "name"])
      if (row[field]) row[field] = (kind === "buckets" ? maps.buckets : maps.tables)[row[field]] ?? row[field];
    return JSON.stringify(row);
  });
  const actual = new Set(query(candidate, sql).map(row => JSON.stringify(row)));
  const missing = expected.filter(row => !actual.has(row));
  console.log(kind, expected.length, actual.size, "mismatches", missing.length);
  if (missing.length || actual.size !== expected.length) {
    console.error(missing.slice(0, 3).map(s => s.slice(0, 170)));
    process.exitCode = 1;
  }
}

const triggers = `select event_object_table as relation,action_timing,event_manipulation,action_orientation,
  array_agg(trigger_name order by trigger_name collate "C") names,
  array_agg(action_statement order by trigger_name collate "C") actions
  from information_schema.triggers where trigger_schema='public' group by 1,2,3,4 order by 1,2,3,4`;
const groups = query(original, triggers);
const current = query(candidate, triggers);
const order = groups.map(({relation,action_timing,event_manipulation,action_orientation,names,actions}) => {
  const after = current.find(g => g.relation === (maps.tables[relation] ?? relation) &&
    g.action_timing === action_timing && g.event_manipulation === event_manipulation && g.action_orientation === action_orientation);
  const ok = after?.names.length === names.length && actions.every((action, i) =>
    rename(action) === after.actions[i] && (maps.triggers[names[i]] ?? names[i]) === after.names[i].replace(/^t\d+_/, ""));
  return {relation,action_timing,event_manipulation,action_orientation,names,after:after?.names,ok};
});
if (report) writeFileSync(report, JSON.stringify(order,null,2));
const changed = order.filter(g => !g.ok);
console.log("trigger groups", groups.length, current.length, "mismatches", changed.length);
if (changed.length || groups.length !== current.length) {
  console.error(changed.slice(0, 2));
  process.exitCode = 1;
}
