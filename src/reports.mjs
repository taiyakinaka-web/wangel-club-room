import {reportProfile} from "./report-profile.mjs";
import {printCss} from "./report-print-css.mjs";
import {makeExcelParts, zipExcel, excelMime} from "./report-workbook.mjs";

const labels={title:"活動名",start_date:"開始日",end_date:"終了日",place:"山域・場所",route:"行程",equipment:"装備",
  name:"氏名",student_no:"学籍番号",phone:"本人の電話番号",address:"住所",sex:"性別",
  emergency_name:"緊急連絡先の氏名",emergency_phone:"緊急連絡先の電話番号"};
const versionMark="<!--club-report-version-->";
function text(v){return String(v??"").trim();}
function e(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function label(v){return text(v)||"〔未入力〕";}
function shown(v){return e(label(v));}
function period(a){return a.start_date===a.end_date ? a.start_date : `${a.start_date} ～ ${a.end_date}`;}
function integer(c,v){
  const n=Number(v);
  if(!/^[1-9]\d*$/.test(String(v??""))||!Number.isSafeInteger(n))c.fail("活動または帳票の番号を確認してください。",400);
  return n;
}
function isoDate(v){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const d=new Date(v+"T12:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===v;
}
function age(birth,day){
  if(!isoDate(birth)||!isoDate(day)||birth>day)return "";
  return String(Number(day.slice(0,4))-Number(birth.slice(0,4))-Number(day.slice(5)<birth.slice(5)));
}
function jpDate(v){
  if(!isoDate(v))return "";
  const [y,m,d]=v.split("-").map(Number);
  const yr=v>="2019-05-01" ? "令和"+(y===2019?"元":y-2018) : y;
  return `${yr}年${m}月${d}日`;
}
function pieces(values,n){const out=[];for(let i=0;i<values.length;i+=n)out.push(values.slice(i,i+n));return out.length?out:[[]];}
function missing(d,type){
  const issues=[];
  const need=(who,o,keys)=>{for(const k of keys)if(!text(o?.[k]))issues.push(`${who}の${labels[k]}が未入力です。`);};
  if(!d.a.finalized)issues.push("活動の参加者を確定してください。");
  if(!d.people.length)issues.push("確定名簿に参加者がいません。");
  need("活動",d.a,["title","start_date","end_date","place"]);
  if(type==="mountain"){
    need("活動",d.a,["route","equipment"]);
    for(const p of d.people){
      const who=p.name||"部員 "+p.id;
      need(who,p,["name","phone","address","sex","emergency_name","emergency_phone"]);
      if(!age(p.birthdate,d.a.start_date))issues.push(`${who}の活動時の年齢を計算できません。生年月日と開始日を確認してください。`);
    }
  }else{
    if(!d.cfg.group)issues.push("所属団体名が未入力です。");
    if(!d.cfg.description)issues.push("活動内容が未入力です。");
    for(const [key,who,fields] of [["applicant","届け出者",["name","student_no","phone"]],["responsible","責任者",["name","student_no"]]]){
      if(!d[key])issues.push(who+"を活動の設定画面で指定してください。");
      else need(who+"「"+(d[key].name||"氏名未登録")+"」",d[key],fields);
    }
    for(const p of d.people)need("部員 "+p.id,p,["name"]);
  }
  return issues;
}
function clubData(d){
  const {cfg,a}=d;
  const details=[["日時",period(a)],["場所",a.place],["内容",cfg.description]];
  if(cfg.universities)details.push(["参加大学等",cfg.universities]);
  return {date:jpDate(cfg.submitted),title:label(a.title),group:label(cfg.group),
    applicant:label(d.applicant?.name),applicantNo:label(d.applicant?.student_no),phone:label(d.applicant?.phone),
    responsible:label(d.responsible?.name),responsibleNo:label(d.responsible?.student_no),
    details:details.map(([k,v])=>[k,label(v)]),names:d.people.map(p=>label(p.name)),issues:missing(d,"club")};
}
function mountain(d){
  const {a,people,cfg}=d;
  const top='<h1>登山計画書</h1><table class="keyvals"><tbody>'+[["計画名",a.title],["山域",a.place],["日程",period(a)],["パーティ",people.length+" 名"]].map(([k,v])=>`<tr><th>${k}</th><td>${shown(v)}</td></tr>`).join("")+'</tbody></table>';
  const pages=pieces(people,7).map((part,i)=>{
    const rows=part.map((p,j)=>`<tr><td>${i*7+j+1}</td><td>${shown(p.name)}${cfg.duties[p.id]?`<small>${e(cfg.duties[p.id])}</small>`:""}</td>
      <td>${shown(p.sex)}</td><td>${shown(age(p.birthdate,a.start_date))}</td><td>${shown(p.address)}<small>${shown(p.phone)}</small></td>
      <td>${shown(p.emergency_name)}<small>${shown(p.emergency_phone)}</small></td></tr>`).join("");
    return `<section class="paper">${i?"<h1>登山計画書　参加者名簿（続き）</h1>":top}<h2>参加者名簿・緊急連絡先</h2>
      <table class="roster"><colgroup>${[7,17,7,7,35,27].map(v=>`<col style="width:${v}%">`).join("")}</colgroup>
      <thead><tr><th>番号</th><th>氏名・役割</th><th>性別</th><th>年齢</th><th>住所・電話</th><th>緊急連絡先</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  });
  const blocks=[["行程",a.route],["装備",a.equipment]];
  if(text(a.transport))blocks.push(["交通",a.transport]);
  if(text(a.notes))blocks.push(["備考",a.notes]);
  pages.push(`<section class="paper"><h1>登山計画書　行程・装備</h1><p class="subtitle">${shown(a.title)}　${shown(period(a))}</p>${blocks.map(([k,v])=>`<h2>${k}</h2><div class="lines">${shown(v)}</div>`).join("")}</section>`);
  return pages.join("");
}
function club(f,profile){
  const long=f.title.length>48||f.details.some(([,v])=>v.length>50||v.includes("\n"));
  const fill={DATE:e(f.date),GROUP:e(f.group),APPLICANT:e(f.applicant),APPLICANT_NO:e(f.applicantNo),APPLICANT_PHONE:e(f.phone),
    RESPONSIBLE:e(f.responsible),RESPONSIBLE_NO:e(f.responsibleNo),COUNT:f.names.length,
    TITLE:f.title.length>48?"活動事項別紙を参照":e(f.title),DETAILS:long?"詳しい活動内容は活動事項別紙を参照。":f.details.map(([k,v])=>e(k)+"　"+e(v)).join("<br>")};
  const pages=[profile.front.replace(/\{\{([A-Z_]+)\}\}/g,(_,key)=>fill[key]??"")];
  if(long)pages.push(`<section class="paper"><h1>課外活動届　活動事項別紙</h1>${[["活動名",f.title],...f.details].map(([k,v])=>`<h2>${e(k)}</h2><div class="lines">${e(v)}</div>`).join("")}</section>`);
  for(const [i,part] of pieces(f.names,22).entries()){
    pages.push(`<section class="paper"><h1>課外活動届　参加者別紙</h1><p class="subtitle">${e(f.title)}　参加者 ${f.names.length} 名</p>
      <table class="names"><thead><tr><th>番号</th><th>氏名</th></tr></thead><tbody>${part.map((v,j)=>`<tr><td>${i*22+j+1}</td><td>${e(v)}</td></tr>`).join("")}</tbody></table></section>`);
  }
  return pages.join("");
}
function printDoc(title,body,issues){
  const status=issues.length?"下書き":"作成版";
  const mark=`第${versionMark}版　${status}`;
  const notice=issues.length?`<aside class="draft"><b>下書き・提出前に確認してください</b><ul>${issues.map(i=>`<li>${e(i)}</li>`).join("")}</ul></aside>`:"";
  return `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(title)} ${mark}</title><style>${printCss}</style></head><body><header class="tools"><b>${e(title)}　${mark}</b>
    <button type="button" data-print>印刷・PDF保存</button><span>用紙はA4縦。ヘッダー・フッターをオフにして印刷できます。</span></header>
    ${notice}${body.replaceAll('<section class="paper',`<section data-stamp="${mark}" class="paper`)}
    <script src="/print.js" defer></script></body></html>`;
}
export function buildDocuments(d,profile=reportProfile){
  const f=clubData(d),mh=missing(d,"mountain");
  return {mountainHtml:printDoc("登山計画書",mountain(d),mh),
    clubHtml:printDoc(profile.clubTitle+"・参加者別紙",club(f,profile),f.issues),
    excelParts:makeExcelParts(f,profile),mountainDraft:Number(mh.length>0),clubDraft:Number(f.issues.length>0)};
}
async function getSnapshot(c,id){
  // One D1 batch reads the activity, confirmed participants, and both identified officers consistently.
  const result=await c.db.batch([
    c.db.prepare("SELECT id,title,start_date,end_date,place,route,equipment,transport,notes,finalized FROM activities WHERE id=?").bind(id),
    c.db.prepare(`SELECT u.id,u.name,u.sex,u.birthdate,u.phone,u.address,u.emergency_name,u.emergency_phone FROM roster r
      JOIN users u ON u.id=r.user_id WHERE r.activity_id=? AND r.status='applied' AND r.confirmed=1 ORDER BY u.id`).bind(id),
    c.db.prepare(`SELECT 'applicant' AS kind,u.name,u.student_no,u.phone FROM activities a JOIN users u ON u.id=a.applicant_id WHERE a.id=?
      UNION ALL SELECT 'responsible',u.name,u.student_no,NULL FROM activities a JOIN users u ON u.id=a.responsible_id WHERE a.id=?`).bind(id,id),
    c.db.prepare("SELECT settings FROM report_versions WHERE activity_id=? ORDER BY version DESC LIMIT 1").bind(id)
  ]);
  const a=result[0].results[0];if(!a)c.fail("活動が見つかりません。",404);
  const d={a,people:result[1].results,applicant:null,responsible:null};
  for(const actor of result[2].results)d[actor.kind]=actor;
  d.cfg={submitted:c.today(),group:reportProfile.group,description:a.title,universities:"",duties:{},...JSON.parse(result[3].results[0]?.settings??"{}")};
  return d;
}
function inputCfg(c,d){
  const cfg={duties:{}};
  for(const [k,limit] of [["submitted",10],["group",120],["description",4000],["universities",120]]){
    cfg[k]=text(c.f.get(k));if(cfg[k].length>limit)c.fail("入力文字数を確認してください。",400);
  }
  if(!isoDate(cfg.submitted))c.fail("有効な提出日を年月日で指定してください。",400);
  for(const p of d.people){const v=text(c.f.get("duty_"+p.id));if(v.length>32)c.fail("役割は32文字以内で指定してください。",400);if(v)cfg.duties[p.id]=v;}
  return cfg;
}
function preparation(c,d){
  const {a,people,cfg}=d;
  const field=(k,title,type="text",max=120)=>`<label>${title}<input name="${k}" type="${type}" maxlength="${max}" value="${e(cfg[k])}"${type==="date"?" required":""}></label>`;
  const body=`<input type="hidden" name="activity_id" value="${a.id}"><div class="fields">${field("submitted","提出日","date",10)}${field("group","所属団体")}${field("universities","参加大学等（該当時）")}</div>
    <label>活動内容<textarea name="description" maxlength="4000">${e(cfg.description)}</textarea></label>
    ${people.length?`<details><summary>登山計画書の役割（任意）</summary><div class="fields">${people.map(p=>`<label>${e(p.name)}<input name="duty_${p.id}" maxlength="32" value="${e(cfg.duties[p.id]||"")}"></label>`).join("")}</div></details>`:""}
    <button class="btn" type="submit">2種類の帳票を保存</button>`;
  const checks=[["mountain","登山計画書"],["club","課外活動届"]].map(([kind,title])=>{
    const issues=missing(d,kind);
    return issues.length?`<details><summary>${title}　不足 ${issues.length} 件</summary><ul>${issues.map(v=>`<li>${e(v)}</li>`).join("")}</ul></details>`:`<p>${title}　必須項目入力済み</p>`;
  }).join("");
  return `<section class="card stack"><h2>${e(a.title)}</h2><p>${e(period(a))}　確定名簿 ${people.length} 名</p><p>届け出者　${e(d.applicant?.name||"未指定")}　責任者　${e(d.responsible?.name||"未指定")}</p>
    <p><a href="/activities/${a.id}">活動詳細・名簿を開く</a></p><h3>現在の入力状況</h3>${checks}${c.form("/reports/save",body)}</section>`;
}
async function save(c){
  const id=integer(c,c.f.get("activity_id")),d=await getSnapshot(c,id);d.cfg=inputCfg(c,d);
  const docs=buildDocuments(d);
  const bytes=new TextEncoder().encode(JSON.stringify([d,reportProfile.key]));
  const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  const xlsx=JSON.stringify(docs.excelParts);
  const size=new TextEncoder().encode(docs.mountainHtml+docs.clubHtml+xlsx+JSON.stringify(d.cfg)).byteLength;
  if(size>1900000)c.fail("この版はデータベースの一件あたりの上限を超えます。長い自由記述を整理してください。",400);
  // Derive the version and compare against the last saved fingerprint in the same SQL statement.
  const insert=c.db.prepare(`INSERT INTO report_versions(activity_id,version,author_id,created_on,fingerprint,settings,mountain_html,club_html,excel_parts,mountain_draft,club_draft)
    SELECT ?,COALESCE((SELECT MAX(version) FROM report_versions WHERE activity_id=?),0)+1,?,?,?,?,?,?,?,?,?
    WHERE COALESCE((SELECT fingerprint FROM report_versions WHERE activity_id=? ORDER BY version DESC LIMIT 1),'')<>?`)
    .bind(id,id,c.user.id,c.today(),fingerprint,JSON.stringify(d.cfg),docs.mountainHtml,docs.clubHtml,xlsx,docs.mountainDraft,docs.clubDraft,id,fingerprint);
  await c.atomic([insert]);return c.redirect("/reports?id="+id);
}
async function saved(c,kind){
  const id=integer(c,c.query.get("id"));
  const columns={mountain:"mountain_html",club:"club_html",excel:"excel_parts"};
  if(!Object.hasOwn(columns,kind))c.fail("帳票の種類を確認してください。",404);
  const v=await c.db.prepare(`SELECT activity_id,version,${columns[kind]} AS content FROM report_versions WHERE id=?`).bind(id).first();
  if(!v)c.fail("保存版が見つかりません。",404);
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
  if(kind==="excel"){
    headers["Content-Type"]=excelMime;
    headers["Content-Disposition"]=`attachment; filename="activity-${v.activity_id}-v${v.version}.xlsx"; filename*=UTF-8''${encodeURIComponent(`課外活動届_${v.activity_id}_第${v.version}版.xlsx`)}`;
    return new Response(zipExcel(JSON.parse(v.content),v.version),{headers});
  }
  headers["Content-Type"]="text/html; charset=utf-8";
  headers["Content-Security-Policy"]="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'";
  return new Response(v.content.replaceAll(versionMark,String(v.version)),{headers});
}
export async function reports(c){
  if(!["/reports","/reports/save","/reports/print","/reports/excel"].includes(c.path))return null;
  await c.require("leader");
  if(c.method==="POST" && c.path==="/reports/save")return save(c);
  if(c.method==="GET" && c.path==="/reports/excel")return saved(c,"excel");
  if(c.method==="GET" && c.path==="/reports/print")return saved(c,c.query.get("kind"));
  if(c.method!=="GET"||c.path!=="/reports")c.fail("利用できない操作です。",405);
  if(!c.query.has("id")){
    const rows=(await c.db.prepare("SELECT id,title,start_date FROM activities ORDER BY start_date DESC,id DESC").all()).results;
    return c.page("届出作成",`<section class="card"><h2>活動を選択</h2>${rows.length?`<ul>${rows.map(a=>`<li><a href="/reports?id=${a.id}">${e(a.title)}</a>　${e(a.start_date)}</li>`).join("")}</ul>`:"<p>先に活動を登録してください。</p>"}</section>`);
  }
  const id=integer(c,c.query.get("id")),d=await getSnapshot(c,id);
  const versions=(await c.db.prepare("SELECT id,version,created_on,mountain_draft,club_draft FROM report_versions WHERE activity_id=? ORDER BY version DESC").bind(id).all()).results;
  const rows=versions.map(v=>`<tr><td>第${v.version}版</td><td>${e(v.created_on)}</td><td><a href="/reports/print?id=${v.id}&amp;kind=mountain">登山計画書</a>　${v.mountain_draft?"下書き":"作成版"}</td>
    <td><a href="/reports/print?id=${v.id}&amp;kind=club">課外活動届</a>　${v.club_draft?"下書き":"作成版"}</td><td><a href="/reports/excel?id=${v.id}">Excelを保存</a></td></tr>`).join("");
  return c.page("届出作成",preparation(c,d)+`<section class="card"><h2>作成履歴</h2>${rows?`<div class="table-wrap"><table><thead><tr><th>版</th><th>作成日</th><th>登山計画書</th><th>課外活動届</th><th>Excel</th></tr></thead><tbody>${rows}</tbody></table></div>`:"<p>まだ作成した帳票はありません。</p>"}</section>`);
}
