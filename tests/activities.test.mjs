import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {activities} from "../src/activities.mjs";

// Exercise the real migration and prepared SQL against SQLite, including D1's atomic batch rollback.
function environment() {
  const sqlite=new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,leader INTEGER,active INTEGER);");
  sqlite.exec("INSERT INTO users VALUES(1,'例 管理',1,1),(2,'例 一',0,1),(3,'例 二',0,1)");
  sqlite.exec(readFileSync(new URL("../migrations/0003_activities.sql",import.meta.url),"utf8"));
  class Prepared {
    constructor(sql,params=[]) { this.sql=sql; this.params=params; }
    bind(...params) { return new Prepared(this.sql,params); }
    first() { return sqlite.prepare(this.sql).get(...this.params); }
    all() { return {results:sqlite.prepare(this.sql).all(...this.params)}; }
    run() { return sqlite.prepare(this.sql).run(...this.params); }
  }
  const requests=new Set();
  let today="2034-05-01", sequence=0, beforeWrite=null;
  async function request(uid,method,path,data={}) {
    const f=new URLSearchParams({request_id:String(++sequence),...data});
    const fail=(msg,status=400)=>{throw Object.assign(new Error(msg),{status});};
    const user=sqlite.prepare("SELECT * FROM users WHERE id=?").get(uid);
    const c={
      db:{prepare:sql=>new Prepared(sql)},user,method,path,f,query:new URLSearchParams(),
      require(role) {
        if (!user?.active) fail("login",401);
        if (role==="leader" && !user.leader) fail("forbidden",403);
      },
      fail,today:()=>today,e:x=>String(x??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;"),
      page:(title,html)=>new Response("<h1>"+title+"</h1>"+html),redirect:path=>new Response(null,{status:303,headers:{Location:path}}),
      form:(action,inner)=>'<form action="'+action+'">'+inner+'</form>',
      async atomic(statements) {
        const receipt=uid+":"+f.get("request_id");
        if (requests.has(receipt)) return;
        if (beforeWrite) { const callback=beforeWrite; beforeWrite=null; await callback(); }
        sqlite.exec("BEGIN IMMEDIATE");
        try { for(const stmt of statements) stmt.run(); sqlite.exec("COMMIT"); requests.add(receipt); }
        catch (e) { sqlite.exec("ROLLBACK"); throw e; }
      }
    };
    return activities(c);
  }
  const basic={title:"架空の山行",place:"例の山域",start_date:"2034-05-17",end_date:"2034-05-17",deadline:today,
    route:"架空の尾根を往復",equipment:"見本装備",transport:"見本口で集合",notes:"共有行程表に載せない備考",applicant_id:"1",responsible_id:"1"};
  const get=(uid,path)=>request(uid,"GET",path);
  const post=(uid,path,data)=>request(uid,"POST",path,data);
  const a=()=>sqlite.prepare("SELECT * FROM activities WHERE id=1").get();
  return {sqlite,request,get,post,basic,a,setDay:v=>today=v,beforeWrite:v=>beforeWrite=v};
}
const bad=(promise,status)=>assert.rejects(promise,e=>e.status===status);

test("参加・取消、確定、財務/届出と独立した権限、共有行程表",async()=>{
  const {sqlite,get,post,basic,a,setDay}=environment();
  try {
    assert.equal((await post(1,"/activities/new",{...basic,request_id:"first"})).headers.get("Location"),"/activities/1");
    assert.equal((await post(1,"/activities/new",{...basic,request_id:"first"})).headers.get("Location"),"/activities/1");
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM activities").get().n,1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM activity_tasks").get().n,12);
    assert.equal(sqlite.prepare("SELECT due FROM activity_tasks WHERE title='学生課提出'").get().due,"2034-05-10");
    await post(2,"/activities/1/apply"); await post(3,"/activities/1/apply"); await post(3,"/activities/1/cancel");
    await bad(post(1,"/activities/1/finalize",{revision:String(a().revision)}),409);
    setDay("2034-05-02"); await bad(post(2,"/activities/1/cancel"),409);
    await post(1,"/activities/1/finalize",{revision:String(a().revision)});
    assert.equal(sqlite.prepare("SELECT SUM(confirmed) n FROM roster").get().n,1);
    assert.equal(sqlite.prepare("SELECT member_choice FROM roster WHERE user_id=3").get().member_choice,"cancelled");
    await bad(get(2,"/activities/new"),403);
    await bad(post(2,"/activities/1/adjust",{revision:String(a().revision),user_id:"2",choice:"applied"}),403);
    const member=await (await get(2,"/activities/1")).text();
    assert.ok(member.includes("参加確定") && !member.includes("例 二") && !member.includes("/reports"));
    const print=await (await get(2,"/activities/1/itinerary")).text();
    for(const term of [basic.route,basic.equipment,basic.transport,"size:A4","data-print"]) assert.ok(print.includes(term));
    for(const term of [basic.notes,"例 一","例 管理","名簿","緊急連絡先","/reports"]) assert.ok(!print.includes(term));
    await bad(get(99,"/activities/1/itinerary"),401);
    await post(1,"/activities/1/adjust",{revision:String(a().revision),choice:"applied",user_id:"3"});
    assert.equal(a().finalized,0);
    assert.equal(sqlite.prepare("SELECT SUM(confirmed) n FROM roster").get().n,0);
    await post(1,"/activities/1/finalize",{revision:String(a().revision)});
    assert.equal(sqlite.prepare("SELECT SUM(confirmed) n FROM roster").get().n,2);
  } finally {sqlite.close();}
});

test("同時更新は名簿確定や進行表全体を部分適用しない",async()=>{
  const {sqlite,post,basic,a,setDay,beforeWrite}=environment();
  try {
    await post(1,"/activities/new",basic); await post(2,"/activities/1/apply");
    setDay("2034-05-02");
    const revision=String(a().revision);
    beforeWrite(()=>post(1,"/activities/1/adjust",{revision,choice:"applied",user_id:"3",adjustment:"本人確認済み"}));
    await bad(post(1,"/activities/1/finalize",{revision}),409);
    assert.equal(a().finalized,0); assert.equal(sqlite.prepare("SELECT SUM(confirmed) n FROM roster").get().n,0);
    const tasks=sqlite.prepare("SELECT * FROM activity_tasks ORDER BY position").all();
    const edits={task_revision:"0"};
    for(const t of tasks){ edits["due_"+t.id]=t.due; edits["owner_"+t.id]=""; }
    const office=tasks.find(t=>t.title==="学生課提出");
    const first=tasks[0];
    await post(1,"/activities/1/tasks",{...edits,["owner_"+office.id]:"2",["due_"+office.id]:"2034-05-06",["done_"+office.id]:"1"});
    assert.equal(sqlite.prepare("SELECT done_on FROM activity_tasks WHERE id=?").get(office.id).done_on,"2034-05-02");
    await bad(post(1,"/activities/1/tasks",edits),409);
    await bad(post(1,"/activities/1/tasks",{...edits,task_revision:"1",["due_"+first.id]:"2034-05-09",["owner_"+office.id]:"999"}),409);
    assert.equal(sqlite.prepare("SELECT due FROM activity_tasks WHERE id=?").get(first.id).due,"");
    assert.equal(sqlite.prepare("SELECT due FROM activity_tasks WHERE id=?").get(office.id).due,"2034-05-06");
    assert.equal(a().task_revision,1);
  } finally {sqlite.close();}
});

