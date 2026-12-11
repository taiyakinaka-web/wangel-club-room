import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import worker from "../dist/server/index.js";

const origin="https://club-fixture.example";
const ownerEmail="club-owner@example.invalid";
const memberEmail="club-member@example.invalid";

// Exercise the shipped module, using the Drizzle migration output and D1's batch shape.
// Headers here stand in for identity supplied by the hosting platform's trusted ingress.
function fixture() {
  const sq=new DatabaseSync(":memory:");
  sq.exec("PRAGMA foreign_keys=ON");
  const root=new URL("../drizzle/",import.meta.url);
  const journal=JSON.parse(readFileSync(new URL("meta/_journal.json",root),"utf8"));
  for(const {tag} of journal.entries) {
    for(const sql of readFileSync(new URL(tag+".sql",root),"utf8").split("--> statement-breakpoint")) {
      if(sql.trim()) sq.exec(sql);
    }
  }
  class Prepared {
    constructor(sql,args=[]) {this.sql=sql; this.args=args;}
    bind(...args) {return new Prepared(this.sql,args);}
    first() {return sq.prepare(this.sql).get(...this.args)??null;}
    all() {return {results:sq.prepare(this.sql).all(...this.args),success:true};}
    run() {
      const s=sq.prepare(this.sql);
      if(s.columns().length) return this.all();
      const info=s.run(...this.args);
      return {success:true,results:[],meta:{changes:info.changes,last_row_id:Number(info.lastInsertRowid)}};
    }
  }
  const env={CLUB_OWNER_EMAIL:ownerEmail,DB:{
    prepare:sql=>new Prepared(sql),
    batch(statements) {
      sq.exec("BEGIN IMMEDIATE");
      try {
        const results=statements.map(st=>st.run());
        sq.exec("COMMIT");
        return results;
      } catch (e) {
        sq.exec("ROLLBACK");
        throw e;
      }
    }
  }};
  function browser(subject,email) {
    let cookie="";
    async function request(path,fields,expected=200) {
      const headers=new Headers();
      if (cookie) headers.set("Cookie",cookie);
      if(subject) headers.set("oai-authenticated-user-id",subject);
      if(email) headers.set("oai-authenticated-user-email",email);
      if(fields) {
        headers.set("Origin",origin);
        headers.set("Content-Type","application/x-www-form-urlencoded");
      }
      const req=new Request(origin+path,{method:fields?"POST":"GET",headers,body:fields?new URLSearchParams(fields):undefined});
      const res=await worker.fetch(req,env);
      if(res.headers.has("Set-Cookie")) cookie=res.headers.get("Set-Cookie").split(";")[0];
      const html=await res.text();
      assert.equal(res.status,expected,(fields?"POST ":"GET ")+path+" "+html.replace(/<[^>]*>/g," ").slice(-350));
      return {html,location:res.headers.get("Location"),headers:res.headers};
    }
    return {
      get:(url,status)=>request(url,null,status),post:(url,form,status=303)=>request(url,form,status),
      async form(page,action,filter={}) {
        const {html}=await request(page,null);
        for(const matched of html.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)) {
          if(matched[1]!==action) continue;
          const fields={};
          for(const elem of matched[2].matchAll(/<input\b[^>]*>/g)) {
            const attrs=Object.fromEntries([...elem[0].matchAll(/([a-z_]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
            if(!attrs.name || (attrs.type==="checkbox" && !/\schecked\b/.test(elem[0]))) continue;
            fields[attrs.name]=attrs.value??"";
          }
          if(Object.entries(filter).every(([key,val])=>fields[key]===val)) return fields;
        }
        throw Error("フォームがありません "+action);
      }
    };
  }
  return {sq,env,browser,owner:browser("subject-01",ownerEmail),member:browser("subject-02",memberEmail)};
}
async function invite(owner) {
  const form=await owner.form("/members","/members",{action:"invite"});
  Object.assign(form,{name:"架空 部員",email:memberEmail});
  await owner.post("/members",form);
  return form;
}

test("Workerの初回管理者と未認証・未招待アカウント",async()=>{
  const {sq,browser,owner,member}=fixture();
  try {
    const anonymous=await browser().get("/",401);
    assert.match(anonymous.html,/ChatGPTでログイン/);
    await member.get("/",403);
    assert.equal(sq.prepare("SELECT count(*) AS n FROM users").get().n,0);
    const home=await owner.get("/");
    assert.match(home.html,/部全体の残高/);
    assert.match(home.html,/部長業務の期限/);
    assert.match(home.html,/部員と招待/);
    assert.equal(home.headers.get("Cache-Control"),"no-store");
    assert.match(home.headers.get("Set-Cookie"),/HttpOnly; Secure;/);
    assert.equal(sq.prepare("SELECT count(*) AS n FROM users WHERE owner=1 AND finance=1 AND leader=1").get().n,1);
    await owner.get("/"); await member.get("/members",403);
    assert.equal(sq.prepare("SELECT count(*) AS n FROM users").get().n,1);
  } finally { sq.close(); }
});

test("招待メールの正規化、初回紐付け、担当範囲とCSRF・再送の検証",async()=>{
  const {sq,owner,browser,member}=fixture();
  try {
    const form=await invite(owner);
    assert.equal(sq.prepare("SELECT subject FROM users WHERE email=?").get(memberEmail).subject,null);
    await owner.post("/members",form);
    assert.equal(sq.prepare("SELECT count(*) AS n FROM users WHERE email=?").get(memberEmail).n,1);
    await owner.post("/members",{...form,name:"変更した架空名"},409);
    const joined=browser("subject-02",memberEmail.toUpperCase());
    const home=await joined.get("/");
    assert.match(home.html,/自分の未納額/);
    assert.doesNotMatch(home.html,/部員と招待/);
    assert.equal(sq.prepare("SELECT subject FROM users WHERE email=?").get(memberEmail).subject,"subject-02");
    for(const path of ["/members","/finance","/activities/new","/reports","/reports/print?id=1&kind=mountain"])
      await member.get(path,403);
    await browser("other-fixture",memberEmail).get("/",403);
    const profile=await member.form("/profile","/profile");
    profile.name="架空 部員"; profile.address="QA用の架空住所";
    const withoutToken={...profile}; delete withoutToken.csrf;
    await member.post("/profile",withoutToken,403);
    await member.post("/profile",profile); await member.post("/profile",profile);
    const saved=sq.prepare("SELECT address,revision FROM users WHERE email=?").get(memberEmail);
    assert.equal(saved.address,profile.address); assert.equal(saved.revision,1);
    assert.doesNotMatch((await owner.get("/profile")).html,/QA用の架空住所/);
    assert.match((await member.get("/profile")).html,/QA用の架空住所/);
  } finally {sq.close();}
});

test("共有版の会計・活動の実スキーマから管理者ホームに反映する",async()=>{
  const {sq,owner,member}=fixture();
  try {
    await invite(owner);
    await member.get("/");
    const when=new Date(Date.now()+9*3600*1000).toISOString().slice(0,10);
    const place=await owner.form("/finance/places","/finance/places");
    Object.assign(place,{name:"架空金庫",kind:"cash",amount:"80000",day:when});
    await owner.post("/finance/places",place); await owner.post("/finance/places",place);
    assert.equal(sq.prepare("SELECT SUM(balance) AS n FROM fund_balances").get().n,80000);
    const a=await owner.form("/activities/new","/activities/new");
    Object.assign(a,{title:"架空の届出検証山行",place:"架空地点",start_date:when,end_date:when,deadline:when,
      applicant_id:"1",responsible_id:"1"});
    const added=await owner.post("/activities/new",a);
    assert.match(added.location,/^\/activities\/\d+$/);
    const home=await owner.get("/");
    for(const expected of ["80,000円","架空の届出検証山行","学生課提出","部長業務の期限"]) assert.ok(home.html.includes(expected),expected);
    const publicHome=await member.get("/");
    assert.ok(publicHome.html.includes("架空の届出検証山行"));
    assert.ok(!publicHome.html.includes("80,000円"));
    assert.equal(sq.prepare("PRAGMA foreign_key_check").all().length,0);
  } finally {sq.close();}
});

