const workflow = [
  "部会で調整", "地図を準備", "交通手段を確認", "コースタイムを確認", "装備を準備",
  "参加者と緊急連絡体制を確認", "登山計画書を作成", "課外活動届を作成",
  "顧問承認", "学生課提出", "下山報告", "活動報告",
];
const reportedChoice = {applied: "参加希望", cancelled: "取消", "": "申込なし"};
const statement = (c, sql, ...params) => params.length ? c.db.prepare(sql).bind(...params) : c.db.prepare(sql);
const one = (c, sql, ...params) => statement(c, sql, ...params).first();
const many = async (c, sql, ...params) => (await statement(c, sql, ...params).all()).results;
const fieldValue = (c, key) => (c.f.get(key) || "").trim();
const activeUsers = c => many(c, "SELECT id,name,active FROM users ORDER BY active DESC,name,id");

function integer(c, value, label, minimum=1) {
  if (!/^[0-9]+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value)<minimum)
    c.fail(label + "を正しく指定してください。");
  return Number(value);
}
function day(c, value, label, optional=false) {
  if (optional && !value) return "";
  const parsed = new Date(value+"T00:00:00Z");
  if (!/^(19|[2-9][0-9])\d{2}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==value)
    c.fail(label+"を正しい日付で入力してください。");
  return value;
}
function officeDue(start) {
  const d = new Date(start+"T00:00:00Z");
  d.setUTCDate(d.getUTCDate()-7);
  return d.toISOString().slice(0,10);
}
function period(a) {
  return a.start_date===a.end_date ? a.start_date : a.start_date+" ～ "+a.end_date;
}
function guard(c, expression, ...params) {
  // Failed preconditions must cancel every statement in the atomic batch, including its request receipt.
  return statement(c,`INSERT INTO activity_write_guard(valid)
    VALUES(CASE WHEN (${expression}) THEN 1 ELSE 0 END)
    ON CONFLICT(valid) DO NOTHING`,...params);
}
async function commit(c, statements, actionMessage) {
  try {
    await c.atomic(statements);
  } catch (error) {
    if (String(error?.message).includes("activity_update_conflict") || String(error?.cause?.message).includes("activity_update_conflict"))
      c.fail(actionMessage || "内容が更新されました。活動を開き直して確認してください。",409);
    throw error;
  }
}
function actorGuard(c, leader=false) {
  return guard(c, `EXISTS(SELECT 1 FROM users WHERE id=? AND active=1${leader?" AND leader=1":""})`, c.user.id);
}
function activityGuard(c, aid, task=false) {
  const key=task?"task_revision":"revision";
  const expected=integer(c,fieldValue(c,key),"更新番号",0);
  return guard(c,`EXISTS(SELECT 1 FROM activities WHERE id=? AND ${key}=?)`,aid,expected);
}
function clearConfirmation(c,aid) {
  return [
    statement(c,"UPDATE activities SET finalized=0,revision=revision+1 WHERE id=?",aid),
    statement(c,"UPDATE roster SET confirmed=0 WHERE activity_id=? AND confirmed<>0",aid),
  ];
}
function version(a,key="revision") {
  return `<input type="hidden" name="${key}" value="${a[key]}">`;
}
function optPeople(c,users,current=null,alsoInclude=new Set()) {
  return '<option value="">未指定</option>'+users.filter(u=>u.active || u.id===current || alsoInclude.has(u.id)).map(u=>
    `<option value="${u.id}"${u.id===current?" selected":""}>${c.e(u.name)}${u.active?"":"（利用停止）"}</option>`).join("");
}
function input(c,key,label,value="",kind="text",required=false,limit=160) {
  return `<label>${label}<input type="${kind}" name="${key}" value="${c.e(value||"")}" maxlength="${limit}"${required?" required":""}></label>`;
}
function button(text) { return `<button class="btn" type="submit">${text}</button>`; }
function table(heads, rows) {
  return '<div class="table-wrap"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join("")+
    '</tr></thead><tbody>'+rows.map(cells=>'<tr>'+cells.map(cell=>'<td>'+cell+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
}
function personalStatus(r) {
  if (r?.confirmed) return "参加確定";
  if (r?.status==="applied") return "参加予定（名簿未確定）";
  return r?.status==="cancelled"?"参加取消":"未登録";
}

async function editor(c,a=null) {
  const users=await activeUsers(c);
  const p=a?"/activities/"+a.id+"/edit":"/activities/new";
  const row=a || {};
  let body=(a?version(a):"")+'<div class="fields">';
  for (const [k,label,kind] of [["title","活動名","text"],["place","行き先・山域","text"],["start_date","開始日","date"],
    ["end_date","終了日","date"],["deadline","参加申込締切（日本時間・当日いっぱい）","date"]])
    body+=input(c,k,label,row[k],kind,true);
  for (const [k,label] of [["applicant_id","課外活動届の届け出者"],["responsible_id","課外活動届の責任者"]])
    body+=`<label>${label}<select name="${k}">${optPeople(c,users,row[k])}</select></label>`;
  body+='</div><p class="muted">行き先・交通・行程・装備は部員向け行程表に載ります。連絡先や執行代用メモの記入は避けてください。</p>';
  for (const [k,label] of [["route","行程・コースタイム"],["transport","交通・集合"],["equipment","装備"],
    ["notes","活動内容・備考（部員画面に表示。部員向け行程表には載りません）"]])
    body+=`<label>${label}<textarea rows="3" name="${k}" maxlength="4000">${c.e(row[k]||"")}</textarea></label>`;
  if (a?.finalized) body+='<p>活動を変更したら名簿を再確定してください。</p>';
  const title=a?"活動を編集":"活動を作成";
  return c.page(title,`<p><a href="${a?"/activities/"+a.id:"/activities"}">活動に戻る</a></p><section class="card">${c.form(p,body+button(title))}</section>`);
}
async function saveActivity(c,a=null) {
  const values={};
  for (const k of ["title","place","route","equipment","transport","notes"]) {
    values[k]=fieldValue(c,k);
    const short=k==="title"||k==="place";
    if ((short && !values[k]) || values[k].length>(short?160:4000))
      c.fail("活動名・行き先は1〜160文字、その他の説明は4,000文字以内で入力してください。");
  }
  for (const [key,label] of [["start_date","開始日"],["end_date","終了日"],["deadline","締切"]])
    values[key]=day(c,fieldValue(c,key),label);
  if (values.start_date>values.end_date || values.deadline>values.start_date)
    c.fail("参加締切は開始日以前、終了日は開始日以降にしてください。");
  const batch=[actorGuard(c,true)];
  for (const k of ["applicant_id","responsible_id"]) {
    values[k]=fieldValue(c,k)?integer(c,fieldValue(c,k),"担当者"):null;
    if (values[k] && values[k]!==a?.[k]) {
      batch.push(guard(c,"EXISTS(SELECT 1 FROM users WHERE id=? AND active=1)",values[k]));
    }
  }
  const keys=Object.keys(values);
  const data=Object.values(values);
  let aid=a?.id;
  if (a) {
    batch.push(activityGuard(c,aid));
    if (keys.some(k=>values[k]!==a[k])) {
      if (values.start_date!==a.start_date) {
        batch.push(statement(c,`UPDATE activities SET task_revision=task_revision+1 WHERE id=? AND EXISTS(
          SELECT 1 FROM activity_tasks WHERE activity_id=? AND title='学生課提出' AND done=0 AND due=?)`,aid,aid,officeDue(a.start_date)));
        batch.push(statement(c,"UPDATE activity_tasks SET due=? WHERE activity_id=? AND title='学生課提出' AND done=0 AND due=?",
          officeDue(values.start_date),aid,officeDue(a.start_date)));
      }
      batch.push(statement(c,`UPDATE activities SET ${keys.map(k=>k+"=?").join(",")} WHERE id=?`,...data,aid),...clearConfirmation(c,aid));
    }
  } else {
    const creationKey=c.user.id+":"+fieldValue(c,"request_id");
    batch.push(statement(c,`INSERT INTO activities(creation_key,${keys.join(",")}) VALUES(?,${keys.map(()=>"?").join(",")})`,creationKey,...data));
    for (const [pos,title] of workflow.entries()) batch.push(statement(c,`INSERT INTO activity_tasks(activity_id,position,title,due)
      SELECT id,?,?,? FROM activities WHERE creation_key=?`,pos,title,title==="学生課提出"?officeDue(values.start_date):"",creationKey));
    await commit(c,batch);
    aid=(await one(c,"SELECT id FROM activities WHERE creation_key=?",creationKey)).id;
    return c.redirect("/activities/"+aid);
  }
  await commit(c,batch);
  return c.redirect("/activities/"+aid);
}

async function list(c) {
  const today=c.today();
  const rows=await many(c,`SELECT a.*,r.status,r.confirmed FROM activities a LEFT JOIN roster r
    ON r.activity_id=a.id AND r.user_id=? ORDER BY a.end_date<?,CASE WHEN a.end_date>=? THEN a.start_date END,a.start_date DESC,a.id DESC`,
    c.user.id,today,today);
  let body=c.user.leader?'<div class="actions"><a class="btn" href="/activities/new">活動を作成</a></div>':"";
  for (const [past,heading] of [[false,"予定・実施中の活動"],[true,"終了した活動"]]) {
    const subset=rows.filter(a=>(a.end_date<today)===past);
    if (!subset.length && (rows.length||past)) continue;
    body+='<section class="card"><h2>'+heading+'</h2>'+(subset.length
      ?table(["活動","日程","参加締切","自分の参加状況"],subset.map(a=>[`<a href="/activities/${a.id}">${c.e(a.title)}</a><br>${c.e(a.place)}`,period(a),a.deadline,personalStatus(a)]))
      :'<p>活動はまだありません。</p>')+'</section>';
  }
  return c.page("活動",body);
}

async function changeOwn(c,a,choice) {
  const uid=c.user.id, aid=a.id, today=c.today();
  if (today>a.deadline) c.fail("参加締切を過ぎました。変更は部長に連絡してください。",409);
  const batch=[actorGuard(c),guard(c,"EXISTS(SELECT 1 FROM activities WHERE id=? AND deadline>=?)",aid,today)];
  if (choice==="cancelled") batch.push(guard(c,"EXISTS(SELECT 1 FROM roster WHERE activity_id=? AND user_id=?)",aid,uid));
  batch.push(statement(c,`INSERT INTO roster(activity_id,user_id,status,member_choice,member_at) VALUES(?,?,?,?,?)
    ON CONFLICT(activity_id,user_id) DO UPDATE SET status=excluded.status,member_choice=excluded.member_choice,
    member_at=excluded.member_at,adjustment=''`,aid,uid,choice,choice,today),...clearConfirmation(c,aid));
  await commit(c,batch,"締切または登録状態が変わりました。活動を開き直してください。");
  return c.redirect("/activities/"+aid);
}
async function adjust(c,a) {
  const uid=integer(c,fieldValue(c,"user_id"),"対象者"), choice=fieldValue(c,"choice"), note=fieldValue(c,"adjustment");
  if (!["applied","cancelled"].includes(choice)||note.length>200) c.fail("参加状態または200文字以内のメモを確認してください。");
  const batch=[actorGuard(c,true),activityGuard(c,a.id)];
  if (choice==="applied") batch.push(guard(c,"EXISTS(SELECT 1 FROM users WHERE id=? AND active=1)",uid));
  else batch.push(guard(c,"EXISTS(SELECT 1 FROM roster WHERE activity_id=? AND user_id=?)",a.id,uid));
  batch.push(statement(c,`INSERT INTO roster(activity_id,user_id,status,adjustment) VALUES(?,?,?,?)
    ON CONFLICT(activity_id,user_id) DO UPDATE SET status=excluded.status,adjustment=excluded.adjustment`,a.id,uid,choice,note),...clearConfirmation(c,a.id));
  await commit(c,batch);
  return c.redirect("/activities/"+a.id+"#roster");
}

function rosterPanel(c,a,roster,users) {
  const path="/activities/"+a.id;
  const count=roster.filter(r=>r.status==="applied").length;
  let body=`<section class="card" id="roster"><h2>参加者名簿 <span class="badge">${a.finalized?"確定済み":"未確定"}・${count}人</span></h2>`;
  body+=roster.length?table(["氏名","本人の期限内申込","名簿への反映","部長の調整メモ"],
    roster.map(r=>[c.e(r.name),(reportedChoice[r.member_choice]||"申込なし")+" "+c.e(r.member_at),
      r.confirmed?"参加確定":r.status==="applied"?"参加予定":"対象外",c.e(r.adjustment)||"—"])):'<p>申込者はまだいません。</p>';
  const controls=version(a)+`<div class="fields"><label>対象者<select name="user_id" required>${optPeople(c,users,null,new Set(roster.map(r=>r.user_id)))}</select></label>
    <label>名簿への反映<select name="choice"><option value="applied">参加予定</option><option value="cancelled">辞退</option></select></label></div>`+
    input(c,"adjustment","調整メモ","","text",false,200)+button("参加者の調整を保存");
  body+='<details><summary>参加者を追加・辞退処理する</summary>'+c.form(path+"/adjust",controls)+'</details><div class="actions">';
  if (!a.finalized && count) body+=c.today()>a.deadline
    ?c.form(path+"/finalize",version(a)+button("参加者名簿を確定")):'<p>締切日の翌日から名簿を確定できます。</p>';
  return body+`<a class="btn secondary" href="/reports?id=${a.id}">届出・保存した版を開く</a></div></section>`;
}
function board(c,a,tasks,users) {
  const path="/activities/"+a.id;
  let form=version(a,"task_revision")+table(["業務","担当者","期限","完了"],tasks.map(t=>{
    const label=c.e(t.title);
    const overdue=t.due && t.due<c.today() && !t.done ? ' <span class="badge">期限超過</span>':"";
    const direction=t.title==="登山計画書を作成"?`<p class="muted">名簿入りは執行代用です。部員への共有には<a href="${path}/itinerary">部員向け行程表</a>を使います。</p>`:"";
    return [label+overdue+direction,`<select name="owner_${t.id}" aria-label="${label}の担当者">${optPeople(c,users,t.owner_id)}</select>`,
      `<input type="date" name="due_${t.id}" aria-label="${label}の期限" value="${c.e(t.due)}">`,
      `<label><input type="checkbox" value="1" name="done_${t.id}"${t.done?" checked":""}> 完了</label> ${c.e(t.done_on)}`];
  }));
  return `<section class="card" id="tasks"><h2>活動の進行表 <span class="badge">${tasks.filter(t=>t.done).length} / ${tasks.length} 完了</span></h2>
    <p>学生課提出は開始日の1週間前が目安です。活動ごとに変更できます。</p>${c.form(path+"/tasks",form+button("進行表を保存"))}</section>`;
}
const tasksFor=(c,id)=>many(c,"SELECT * FROM activity_tasks WHERE activity_id=? ORDER BY position",id);
async function saveTasks(c,a) {
  const tasks=await tasksFor(c,a.id);
  const batch=[actorGuard(c,true),activityGuard(c,a.id,true)];
  const updates=[];
  const peopleToCheck=new Set();
  for (const t of tasks) {
    const dueKey="due_"+t.id, ownerKey="owner_"+t.id;
    if (!c.f.has(dueKey)||!c.f.has(ownerKey)) c.fail("進行表の内容が不足しています。画面を開き直してください。",409);
    const due=day(c,fieldValue(c,dueKey),t.title+"の期限",true);
    const raw=fieldValue(c,ownerKey);
    const owner=raw?integer(c,raw,"担当者"):null;
    if (owner && owner!==t.owner_id) peopleToCheck.add(owner);
    const done=fieldValue(c,"done_"+t.id)==="1"?1:0;
    updates.push(statement(c,`UPDATE activity_tasks SET owner_id=?,due=?,done=?,done_on=CASE
      WHEN ?=0 THEN '' WHEN done_on='' THEN ? ELSE done_on END WHERE id=? AND activity_id=?`,
      owner,due,done,done,c.today(),t.id,a.id));
  }
  for (const uid of peopleToCheck) batch.push(guard(c,"EXISTS(SELECT 1 FROM users WHERE id=? AND active=1)",uid));
  batch.push(...updates,statement(c,"UPDATE activities SET task_revision=task_revision+1 WHERE id=?",a.id));
  await commit(c,batch);
  return c.redirect("/activities/"+a.id+"#tasks");
}

async function detail(c,a) {
  const path="/activities/"+a.id;
  let body=`<div class="actions"><a href="/activities">活動一覧</a><a class="btn secondary" href="${path}/itinerary">部員向け行程表を印刷</a>`;
  if (c.user.leader) body+=`<a class="btn secondary" href="${path}/edit">活動を編集</a>`;
  body+='</div><section class="card"><h2>活動概要</h2>';
  for (const [label,val] of [["日程",period(a)],["行き先・山域",a.place],["参加申込締切",a.deadline+"（日本時間・当日いっぱい）"],
    ["行程・コースタイム",a.route],["交通・集合",a.transport],["装備",a.equipment],["活動内容・備考",a.notes]]) {
    if (val) body+=`<strong>${label}</strong><p>${c.e(val).replaceAll("\n","<br>")}</p>`;
  }
  const own=await one(c,"SELECT status,confirmed FROM roster WHERE activity_id=? AND user_id=?",a.id,c.user.id);
  body+=`</section><section class="card"><h2>自分の参加状況</h2><p>${personalStatus(own)}</p>`;
  if (c.today()>a.deadline) body+="<p>参加受付は終了しました。変更は部長に連絡してください。</p>";
  else {
    const applied=own?.status==="applied";
    body+=c.form(path+(applied?"/cancel":"/apply"),button(applied?"参加希望を取り消す":"参加を希望する"));
  }
  body+="</section>";
  if (c.user.leader) {
    const [users,roster,tasks]=await Promise.all([activeUsers(c),
      many(c,`SELECT r.*,u.name FROM roster r JOIN users u ON u.id=r.user_id WHERE r.activity_id=? ORDER BY u.name,u.id`,a.id),tasksFor(c,a.id)]);
    body+=rosterPanel(c,a,roster,users)+board(c,a,tasks,users);
  }
  return c.page(a.title,body);
}
async function itinerary(c,id) {
  // 個人情報や調整メモを取り出さず、参加者以外も閲覧できる共有項目だけを使う。
  const a=await one(c,"SELECT title,start_date,end_date,place,transport,route,equipment FROM activities WHERE id=?",id);
  if (!a) c.fail("この活動が見つかりません。",404);
  const blocks=[["日程",period(a)],["行き先・山域",a.place],["交通・集合",a.transport],["行程・コースタイム",a.route],["装備",a.equipment]];
  const rows=blocks.map(([label,v])=>`<section><h2>${label}</h2><p>${c.e(v||"未入力")}</p></section>`).join("");
  const title=c.e(a.title);
  const css=`@page{size:A4 portrait;margin:16mm}*{box-sizing:border-box}body{background:#eef2ef;color:#182d24;font-family:"Yu Gothic",Meiryo,sans-serif;margin:0}
  header,main{max-width:800px;margin:20px auto;background:white;padding:20px 28px}header{display:flex;gap:16px;align-items:center;flex-wrap:wrap}a{color:#14513d}
  button{font:inherit;background:#1a5340;color:white;padding:9px 16px;border:0;border-radius:5px;cursor:pointer}h1{font-size:1.7rem;overflow-wrap:anywhere}
  h2{font-size:1rem;break-after:avoid}section{border-top:1px solid #a7b6ac}p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}
  @media print{body,main{background:white;color:black}header{display:none}main{margin:0;padding:0;max-width:none}}`;
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title}｜部員向け行程表</title><style>${css}</style><script src="/print.js" defer></script></head><body>
    <header><a href="/activities/${id}">活動詳細に戻る</a><button type="button" data-print>印刷・PDF保存</button><span>A4縦で印刷できます。</span></header>
    <main><strong>部員向け行程表</strong><h1>${title}</h1>${rows}</main></body></html>`,{headers:{
      "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'"
    }});
}

export async function activities(c) {
  if (c.path!=="/activities" && !c.path.startsWith("/activities/")) return null;
  await c.require("user");
  if (c.path==="/activities" && c.method==="GET") return list(c);
  if (c.path==="/activities/new") {
    await c.require("leader");
    if (c.method==="GET") return editor(c);
    if (c.method==="POST") return saveActivity(c);
    c.fail("この操作には対応していません。",405);
  }
  const m=/^\/activities\/([1-9]\d{0,14})(?:\/(itinerary|edit|apply|cancel|adjust|finalize|tasks))?$/.exec(c.path);
  if (!m) c.fail("この活動ページが見つかりません。",404);
  const id=Number(m[1]), action=m[2];
  if (["edit","adjust","finalize","tasks"].includes(action)) await c.require("leader");
  if (action==="itinerary" && c.method==="GET") return itinerary(c,id);
  const a=await one(c,"SELECT * FROM activities WHERE id=?",id);
  if (!a) c.fail("この活動が見つかりません。",404);
  if (c.method==="GET") {
    if (!action) return detail(c,a);
    if (action==="edit") return editor(c,a);
  } else if (c.method==="POST") {
    if (action==="edit") return saveActivity(c,a);
    if (action==="apply" || action==="cancel") return changeOwn(c,a,action==="apply"?"applied":"cancelled");
    if (action==="adjust") return adjust(c,a);
    if (action==="finalize") return finalize(c,a);
    if (action==="tasks") return saveTasks(c,a);
  }
  c.fail("この操作には対応していません。",405);
}

async function finalize(c,a) {
  if (c.today()<=a.deadline) c.fail("締切日の翌日以降に確定できます。",409);
  await commit(c,[actorGuard(c,true),activityGuard(c,a.id),
    guard(c,"EXISTS(SELECT 1 FROM activities WHERE id=? AND deadline<?) AND EXISTS(SELECT 1 FROM roster WHERE activity_id=? AND status='applied')",
      a.id,c.today(),a.id),
    statement(c,"UPDATE roster SET confirmed=(status='applied') WHERE activity_id=?",a.id),
    statement(c,"UPDATE activities SET finalized=1,revision=revision+1 WHERE id=?",a.id)],"名簿の状態が変わったか、参加予定者がいません。活動を開き直してください。");
  return c.redirect("/activities/"+a.id+"#roster");
}

