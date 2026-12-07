import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

import { withForwardSlashes } from "./helpers/caminho";
function files(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(item=>item.isDirectory()?files(join(dir,item.name)):[join(dir,item.name)]).map(withForwardSlashes);}

function messageOfStoresOfSupport(uncovered: string[]): string {
 return [
  "Handlers mutantes de app/api/v1 sem requireSupportWrite():",
  ...uncovered.map(path => `  - ${path}`),
  "",
  "requireSupportWrite() é a guarda de EFEITO do acompanhamento administrativo: bloqueia escrita em support_readonly e não substitui requireRole/RBAC/MFA.",
  "Chame a guarda antes do efeito e antes de usar service role. Implementação: lib/impersonate/support.ts.",
  "Para um exemplo real, procure por requireSupportWrite( em app/api/v1/. Rotas de infraestrutura só ficam fora quando a exceção está explícita neste gate.",
 ].join("\n");
}

it("gate failure teaches you how to fix requireSupportWrite",()=>{
 const message=messageOfStoresOfSupport(["app/api/v1/exemplo/route.ts:POST"]);
 expect(message).toContain("app/api/v1/exemplo/route.ts:POST");
 expect(message).toContain("guarda de EFEITO");
 expect(message).toContain("support_readonly");
 expect(message).toContain("não substitui requireRole/RBAC/MFA");
 expect(message).toContain("lib/impersonate/support.ts");
});

it("the scan sees the handlers and actions it claims to cover",()=>{
 expect(files("app/api/v1").filter(p=>p.endsWith("/route.ts")).length).toBeGreaterThan(100);
 expect(files("app/actions").filter(p=>!p.endsWith(".test.ts")).length).toBeGreaterThan(10);
});
it("every mutant handler of the app declares support guard or is identified infrastructure",()=>{
 const uncovered:string[]=[];
 for(const path of files("app/api/v1").filter(p=>p.endsWith("/route.ts"))){
  if(/app\/api\/v1\/(cron|webhooks)\//.test(path)||path==="app/api/v1/system/agent/route.ts")continue;
  if(path==="app/api/v1/tenants/provision/route.ts")continue;


  if(path==="app/api/v1/agencia/sessao/encerrar/route.ts")continue;
  if(path.includes("/impersonate"))continue;
  const source=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true);
  const excerpts:Array<[string,string]>=[];
  for(const node of source.statements){
   if(ts.isFunctionDeclaration(node)&&node.name&&node.body&&["POST","PUT","PATCH","DELETE"].includes(node.name.text))
    excerpts.push([node.name.text,node.body.getText(source)]);
   if(ts.isVariableStatement(node))for(const decl of node.declarationList.declarations)
    if(ts.isIdentifier(decl.name)&&["POST","PUT","PATCH","DELETE"].includes(decl.name.text)&&decl.initializer)
     excerpts.push([decl.name.text,decl.getText(source)]);
  }
  for(const [name,textLocal] of excerpts)
   if(!textLocal.includes("requireSupportWrite(")&&!textLocal.includes("methodNotAllowed("))uncovered.push(`${path}:${name}`);
 }
 expect(uncovered, messageOfStoresOfSupport(uncovered)).toEqual([]);
});
it("Server Actions that resolve tenant declare effect or a personal/transition exception",()=>{
 const exceptions=new Set(["updateProfile.ts","trocarIdioma.ts","recoverOrganization.ts"]);
 const uncovered=files("app/actions").filter(p=>!p.endsWith(".test.ts")&&!exceptions.has(p.split("/").at(-1)!)).filter(p=>{
  const text=readFileSync(p,"utf8");return /await resolveActiveOrg\(/.test(text)&&!text.includes("supportWriteError(");
 });expect(uncovered).toEqual([]);
});
