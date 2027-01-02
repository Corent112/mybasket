const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
function load(path, mocks={}, globals={}) {
  const module={exports:{}};
  const source=ts.transpileModule(fs.readFileSync(path,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source,{module,exports:module.exports,require:n=>{if(!(n in mocks))throw Error(n);return mocks[n];}, console:{error(){}, info(){}},...globals});
  return module.exports;
}
const design=load("lib/email-design.ts");
const digest=load("lib/admin/signup-digest.ts",{"@/lib/email-design":design});
for(const [time, start, end] of [
  ["2027-01-02T19:30:00Z","2027-01-01T19:00:00.000Z","2027-01-02T19:00:00.000Z"],
  ["2027-07-02T18:30:00Z","2027-07-01T18:00:00.000Z","2027-07-02T18:00:00.000Z"],
  ["2027-03-28T18:10:00Z","2027-03-27T19:00:00.000Z","2027-03-28T18:00:00.000Z"],
  ["2027-10-31T19:10:00Z","2027-10-30T18:00:00.000Z","2027-10-31T19:00:00.000Z"]
]){
  const w=digest.signupDigestWindow(new Date(time));
  assert.equal(w.eligible,true);assert.equal(w.start.toISOString(), start);assert.equal(w.end.toISOString(),end);
}
assert.equal(digest.signupDigestWindow(new Date("2027-01-02T18:30:00Z")).eligible,false);
assert.equal(digest.signupDigestWindow(new Date("2027-07-02T19:30:00Z")).eligible,false);
const window=digest.signupDigestWindow(new Date("2027-01-02T19:30:00Z"));
const users=[
  {id:"new-1",created_at:"2027-01-01T19:00:00Z",email_confirmed_at:"2027-01-02T18:00:00Z"},
  {id:"new-2",created_at:"2027-01-02T18:59:59Z",email_confirmed_at:"2027-01-02T19:10:00Z"},
  {id:"late",created_at:"2027-01-02T19:00:00Z"},
  {id:"old",created_at:"2026-12-01T12:00:00Z",email_confirmed_at:"2026-12-01T13:00:00Z"},
  {id:"anon",created_at:"2027-01-02T18:00:00Z",is_anonymous:true},
];
const counts=digest.summarizeSignups(users,window.start,window.end);
assert.equal(counts.newAccounts,2);assert.equal(counts.newConfirmed,1);assert.equal(counts.totalAccounts,3);assert.equal(counts.totalConfirmed,2);
assert.match(digest.signupDigestEmail(window,counts).html,/#6B1A2C/);
assert.match(digest.signupDigestEmail(window,counts).html,/logo-mybasket-header.png/);
assert.match(digest.signupDigestEmail(window,counts).html,/admin\/utilisateurs/);
async function run(){
  let mailCalls=[],listCalls=0,rows=users;
  const env={CRON_SECRET:"test-secret",MYBASKET_SIGNUP_DIGEST_EMAIL:"admin@example.test"};
  const mocks={"next/server":{NextResponse:{json:(body,opts)=>({body,status:opts?.status||200})}},
  "@/lib/admin/signup-digest":digest,
  "@/lib/supabase/admin-server":{createAdminClient:()=>({auth:{admin:{listUsers:async({page})=>{listCalls++;return {data:{users:page===1?rows:[]}};}}}})},
  "@/lib/server-notifications":{sendTransactionalEmail:async input=>{mailCalls.push(input);return {sent:true};}}};
  class FixedDate extends Date {constructor(...args){super(...(args.length?args:["2027-01-02T19:30:00Z"]));}}
  const route=load("app/api/cron/signup-digest/route.ts",mocks,{process:{env},Date:FixedDate});
  const request=token=>({headers:{get:()=>token}});
  assert.equal((await route.GET(request(null))).status,401);assert.equal(listCalls,0);
  assert.equal((await route.GET(request("Bearer test-secret"))).body.sent,true);
  assert.equal(mailCalls[0].to,"admin@example.test");
  assert.equal(mailCalls[0].idempotencyKey,"mybasket-signup-digest/2027-01-02");
  rows=[users[3],users[2]];
  const noNew=await route.GET(request("Bearer test-secret"));
  assert.equal(noNew.body.reason,"no_new_signups");assert.equal(mailCalls.length,1);
  delete env.CRON_SECRET;
  assert.equal((await route.GET(request(null))).status,401);
  let providerHeaders;
  const transport=load("lib/server-notifications.ts",{"@/lib/email-design":design,"@/lib/supabase/admin-server":{}},{process:{env:{RESEND_API_KEY:"fake",RESEND_FROM:"test@example.test"}},fetch:async(url,request)=>{providerHeaders=request.headers;return {ok:true,json:async()=>({id:"mock"})};}});
  await transport.sendTransactionalEmail(mailCalls[0]);
  assert.equal(providerHeaders["Idempotency-Key"],"mybasket-signup-digest/2027-01-02");
  console.log("PASS: Paris/DST, cutoff, new/confirmed counts, protected cron, no empty sends, designated recipient, branding, idempotency.");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
