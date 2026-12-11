import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {buildDocuments,reports} from "../src/reports.mjs";
import {zipExcel,excelMime} from "../src/report-workbook.mjs";

function sample(count=2){
  return {a:{id:1,title:"架空高原の山行",start_date:"2027-04-18",end_date:"2027-04-18",place:"架空高原",
    route:"09:00 登山口\n11:30 下山",equipment:"地図・雨具",transport:"",notes:"",finalized:1},
    cfg:{submitted:"2027-04-01",group:"見本団体",description:"架空の活動",universities:"",duties:{1:"CL"}},
    applicant:{name:"架空 届出者",student_no:"DEMO-1",phone:"000-0000-0001"},responsible:{name:"架空 責任者",student_no:"DEMO-2"},
    people:Array.from({length:count},(_,i)=>({id:i+1,name:"架空 部員"+String(i+1).padStart(2,"0"),sex:"女",birthdate:"2006-05-01",
      phone:"000-1111-0000",address:"試験用の住所"+i,emergency_name:"試験用の緊急連絡先"+i,emergency_phone:"000-2222-0000"}))};
}
function unpack(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),dec=new TextDecoder();
  const parts={};let pos=0;
  while(view.getUint32(pos,true)===0x04034b50){
    const size=view.getUint32(pos+18,true),nameLen=view.getUint16(pos+26,true),skip=view.getUint16(pos+28,true);
    assert.equal(view.getUint16(pos+8,true),0);
    const name=dec.decode(bytes.subarray(pos+30,pos+30+nameLen));pos+=30+nameLen+skip;
    parts[name]=dec.decode(bytes.subarray(pos,pos+size));pos+=size;
  }
  assert.equal(view.getUint32(pos,true),0x02014b50);
  return parts;
}
function dbFor(d){
  const db=new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY, name,sex,birthdate,phone,address,emergency_name,emergency_phone,student_no);
    CREATE TABLE activities(id INTEGER PRIMARY KEY,title,start_date,end_date,place,route,equipment,transport,notes,finalized,applicant_id,responsible_id);
    CREATE TABLE roster(activity_id,user_id,status,confirmed);`);
  db.exec(fs.readFileSync(new URL("../migrations/0004_reports.sql",import.meta.url),"utf8"));
  for(const p of d.people) db.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)").run(p.id,p.name,p.sex,p.birthdate,p.phone,p.address,p.emergency_name,p.emergency_phone,"DEMO-"+p.id);
  const a=d.a;
  db.prepare("INSERT INTO activities VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(a.id,a.title,a.start_date,a.end_date,a.place,a.route,a.equipment,a.transport,a.notes,a.finalized,1,2);
  db.prepare("INSERT INTO roster VALUES(1,1,'applied',1)").run();
  db.prepare("INSERT INTO roster VALUES(1,2,'cancelled',0)").run();
  return db;
}
function context(db){
  function wrap(sql,v=[]){
    return {bind(...vals){return wrap(sql,vals);}, all(){return {results:db.prepare(sql).all(...v)};},
      first(){return db.prepare(sql).get(...v)||null;},run(){return db.prepare(sql).run(...v);}};
  }
  const c={db:{prepare:wrap,batch(stmts){db.exec("BEGIN");try{const r=stmts.map(s=>s.all());db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}}},
    user:{id:1,leader:1},path:"/reports/save",method:"POST",query:new URLSearchParams(),
    f:new URLSearchParams({activity_id:1,submitted:"2027-04-01",group:"見本",description:"架空の活動内容",universities:"",duty_1:"班長"}),
    require(role){assert.equal(role,"leader");if(!this.user.leader)this.fail("閲覧権限がありません",403);},
    fail(msg,status){throw Object.assign(Error(msg),{status});},today(){return "2027-04-02";},
    page(title,body){return new Response(title+body);},form(action,inner){return '<form action="'+action+'">'+inner+'</form>';},
    redirect(to){return new Response(null,{status:303,headers:{location:to}});},
    atomic(statements){db.exec("BEGIN");try{const r=statements.map(s=>s.run());db.exec("COMMIT");return r;}catch(x){db.exec("ROLLBACK");throw x;}}
  };return c;
}
test("26 people on both print documents and text-only Excel, with private details only in the mountain document",()=>{
  const data=sample(26);data.a.title="=2+2";data.a.notes='<i>未解釈</i>';
  const d=buildDocuments(data);assert.equal(d.clubDraft,0);assert.equal(d.mountainDraft,0);
  assert.equal((d.mountainHtml.match(/<th>氏名・役割<\/th>/g)||[]).length,4);
  assert.equal((d.clubHtml.match(/<h1>課外活動届　参加者別紙<\/h1>/g)||[]).length,2);
  assert.match(d.mountainHtml,/&lt;i&gt;/);
  assert.doesNotMatch(d.clubHtml,/000-2222|試験用の住所|試験用の緊急|2006-05/);
  const parts=unpack(zipExcel(d.excelParts,7));
  for(const p of data.people){
    assert.ok(d.mountainHtml.includes(p.name));assert.ok(d.clubHtml.includes(p.name));
    assert.ok(parts["xl/worksheets/sheet2.xml"].includes(p.name));
  }
  const xml=Object.values(parts).join("");assert.match(xml,/第7版/);
  assert.match(xml,/inlineStr/);assert.match(xml,/=2\+2/);assert.doesNotMatch(xml,/<f>|000-2222|試験用の住所|試験用の緊急|TargetMode="External"/);
});
test("missing information is per person and document; long details and draft marks survive in Excel",()=>{
  const d=sample();d.people[1].emergency_phone="";
  let o=buildDocuments(d);assert.equal(o.clubDraft,0);assert.equal(o.mountainDraft,1);assert.match(o.mountainHtml,/架空 部員02の緊急連絡先の電話番号/);
  d.a.finalized=0;d.cfg.description="長い活動事項".repeat(80)+"\n最終行";d.a.title="<script>test</script>";
  o=buildDocuments(d);assert.equal(o.clubDraft,1);assert.match(o.clubHtml,/&lt;script&gt;test/);
  assert.match(o.clubHtml,/最終行/);
  const p=unpack(zipExcel(o.excelParts,2));assert.match(p["xl/worksheets/sheet3.xml"],/最終行/);assert.match(p["xl/worksheets/sheet1.xml"],/下書き/);
});
test("save, replay, change, redraw old version, direct authorization",async()=>{
  const raw=dbFor(sample()),c=context(raw);
  try{
    assert.equal((await reports(c)).status,303);await reports(c);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM report_versions").get().n,1);
    c.method="GET";c.query=new URLSearchParams({id:"1",kind:"mountain"});c.path="/reports/print";
    const old=await(await reports(c)).text();
    assert.match(old,/第1版/);assert.match(old,/架空 部員01/);assert.doesNotMatch(old,/架空 部員02|<!--club-report-version-->/);
    raw.prepare("UPDATE users SET address='新しい架空住所' WHERE id=1").run();
    c.method="POST";c.path="/reports/save";await reports(c);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM report_versions").get().n,2);
    c.path="/reports/print";c.method="GET";assert.equal(await(await reports(c)).text(),old);
    c.query.set("id","2");const updated=await(await reports(c)).text();assert.match(updated,/新しい架空住所/);assert.match(updated,/第2版/);
    c.path="/reports/excel";const file=await reports(c);assert.equal(file.headers.get("content-type"),excelMime);assert.match(file.headers.get("content-disposition"),/attachment/);
    const book=unpack(new Uint8Array(await file.arrayBuffer()));assert.match(book['xl/worksheets/sheet2.xml'],/架空 部員01/);
    assert.doesNotMatch(book['xl/worksheets/sheet2.xml'],/架空 部員02/);
    c.path="/reports";c.query.set("id","1");assert.match(await(await reports(c)).text(),/第2版/);
    c.user.leader=0;
    for(const p of ["/reports","/reports/print","/reports/excel","/reports/save"]){c.path=p;await assert.rejects(reports(c),e=>e.status===403);}
  }finally{raw.close();}
});
