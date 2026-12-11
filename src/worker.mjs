import styles from './style.css';
import {finance} from './finance.mjs';
import {activities} from './activities.mjs';
import {reports} from './reports.mjs';

const profileFields = {name:'氏名',student_no:'学籍番号',phone:'本人電話',address:'住所',sex:'性別（登山届用）',
  birthdate:'生年月日',emergency_name:'緊急連絡先氏名',emergency_phone:'緊急連絡先電話'};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const money = v => Number(v || 0).toLocaleString('ja-JP')+'円';
const csrfName = '__Host-wangel_csrf';
const input = (name,label,value='',type='text',extra='') => '<label>'+esc(label)+'<input type="'+type+'" name="'+esc(name)+'" value="'+esc(value)+'" '+extra+'></label>';
const check = (key,label,selected) => '<label class="check"><input type="checkbox" name="'+key+'" value="1"'+(selected?' checked':'')+'> '+esc(label)+'</label>';
const button = label => '<button class="btn" type="submit">'+esc(label)+'</button>';

class UserError extends Error { constructor(message,status) { super(message); this.status=status; } }
const fail = (message,status=400) => { throw new UserError(message,status); };
const result = (body,status=200,type='text/html; charset=utf-8') => new Response(body,{status,headers:{'Content-Type':type}});
const redirect = path => new Response(null,{status:303,headers:{Location:path}});
const hash = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const uuid = x => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x ?? '');

function render(c,title,body,status=200) {
  const u=c.user;
  const links=[['/','ホーム'],['/activities','活動・参加登録'],['/accounts','自分の請求・精算'],['/profile','プロフィール']];
  if(u?.finance) links.push(['/finance','会計管理']);
  if(u?.owner) links.push(['/members','部員と招待']);
  const nav=u?'<nav aria-label="メインメニュー">'+links.map(([url,label])=>'<a href="'+url+'"'+
    (url===c.path || (url!=='/' && c.path.startsWith(url+'/'))?' aria-current="page"':'')+'>'+label+'</a>').join('')+'</nav>':'';
  const role=u?[u.leader?'部長業務':'',u.finance?'会計':''].filter(Boolean).join('・')||'部員':'';
  return result('<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(title)+' | ワンゲル部管理室</title><link rel="stylesheet" href="/style.css"></head><body><a class="skip" href="#main">本文へ</a><div class="shell"><aside class="rail"><a class="brand" href="/"><i class="mountain" aria-hidden="true"></i><span>ワンゲル部<br><b>管理室</b></span></a>'+nav+
    (u?'<div class="identity"><strong>'+esc(u.name)+'</strong><span>'+role+'</span><a class="logout" target="_top" href="/signout-with-chatgpt?return_to=%2F">ログアウト</a></div>':'')+
    '</aside><main id="main"><div class="topline"><span>ワンダーフォーゲル部</span><span class="mode">部員共有版</span></div><h1>'+esc(title)+'</h1>'+body+'</main></div></body></html>',status);
}

async function loadMember(db,identity,email,ownerEmail) {
  let row=await db.prepare('SELECT * FROM users WHERE subject=?').bind(identity).first();
  if(row) return row.active?row:null;
  if(email && ownerEmail && email===ownerEmail.toLowerCase().trim()) {
    await db.prepare("INSERT OR IGNORE INTO users(subject,email,name,owner,leader,finance) SELECT ?,?,'部長',1,1,1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE owner=1)").bind(identity,email).run();
  }
  if(email) await db.prepare('UPDATE users SET subject=? WHERE email=? AND subject IS NULL AND active=1').bind(identity,email).run();
  row=await db.prepare('SELECT * FROM users WHERE subject=? AND active=1').bind(identity).first();
  return row;
}

function requirePermission(c,perm) {
  if(!c.user || (perm!=='user' && !['owner','leader','finance'].includes(perm))) fail('ログインして利用してください。',403);
  if(perm!=='user'&&!c.user[perm]) fail('このページは担当者のみ利用できます。',403);
  c.permissions.add(perm);
}

function context(db,user,url,method,form,csrf) {
  const c={db,user,path:url.pathname,method,query:url.searchParams,f:form,csrf,e:esc,today,fail,redirect,permissions:new Set()};
  c.require=perm=>requirePermission(c,perm);
  c.page=(title,body)=>render(c,title,body);
  c.form=(action,inner)=>'<form method="post" action="'+esc(action)+'"><input type="hidden" name="csrf" value="'+esc(csrf)+'"><input type="hidden" name="request_id" value="'+crypto.randomUUID()+'">'+inner+'</form>';
  c.atomic=async statements=>{
    const id=form.get('request_id');
    if(method!=='POST'||!uuid(id)||!c.digest) fail('操作をやり直してください。',400);
    const roleFilter=[...c.permissions].filter(p=>p!=='user').map(p=>' AND '+p+'=1').join('');
    const guard=db.prepare('INSERT INTO write_guard(valid) VALUES(CASE WHEN EXISTS(SELECT 1 FROM users WHERE id=? AND active=1'+roleFilter+') THEN 1 ELSE 0 END) ON CONFLICT(valid) DO NOTHING').bind(user.id);
    const receipt=db.prepare('INSERT INTO action_receipts VALUES(?,?,?,?,?)').bind(user.id,id,c.path,c.digest,today());
    try { return await db.batch([guard,receipt,...statements]); }
    catch(err) {
      const seen=await db.prepare('SELECT digest,path FROM action_receipts WHERE user_id=? AND request_id=?').bind(user.id,id).first();
      if(seen && seen.digest===c.digest && seen.path===c.path) return [];
      throw err;
    }
  };
  return c;
}
function guard(c,condition,...parameters) {
  return c.db.prepare('INSERT INTO write_guard(valid) VALUES(CASE WHEN ('+condition+') THEN 1 ELSE 0 END) ON CONFLICT(valid) DO NOTHING').bind(...parameters);
}
function safeInteger(value) {
  const n=Number(value);
  if(!/^[0-9]+$/.test(value??'')||!Number.isSafeInteger(n)||n<0)fail('入力した番号を確認してください。');
  return n;
}
async function profile(c) {
  if(c.method==='POST') {
    const items=Object.keys(profileFields), values=items.map(k=>(c.f.get(k)||'').trim());
    if(!values[0]||values[0].length>80||values.some(v=>v.length>240))fail('氏名は1～80文字、その他の項目は240文字以内で入力してください。');
    const b=c.f.get('birthdate');
    if(b && (!/^\d{4}-\d{2}-\d{2}$/.test(b)||!Number.isFinite(Date.parse(b))||new Date(b).toISOString().slice(0,10)!==b||b>today()))fail('生年月日を確認してください。');
    const version=safeInteger(c.f.get('revision'));
    await c.atomic([guard(c,'EXISTS(SELECT 1 FROM users WHERE id=? AND revision=?)',c.user.id,version),
      c.db.prepare('UPDATE users SET '+items.map(k=>k+'=?').join(',')+',revision=revision+1 WHERE id=?').bind(...values,c.user.id)]);
    return redirect('/profile?saved=1');
  }
  const fields=Object.entries(profileFields).map(([k,label])=>input(k,label,c.user[k],k==='birthdate'?'date':k.includes('phone')?'tel':'text',k==='name'?'required maxlength="80"':'maxlength="240"')).join('');
  return c.page('プロフィール',(c.query.has('saved')?'<p class="notice">プロフィールを保存しました。</p>':'')+
    '<section class="card"><h2>届出に使う部員情報</h2>'+c.form('/profile','<input type="hidden" name="revision" value="'+c.user.revision+'"><div class="fields">'+fields+'</div>'+button('変更を保存'))+'</section>');
}

async function members(c) {
  c.require('owner');
  if(c.method==='POST') {
    const action=c.f.get('action');
    if(action==='invite') {
      const email=(c.f.get('email')||'').toLowerCase().trim(), name=(c.f.get('name')||'').trim();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!name||name.length>80)fail('部員名とログインに使用するメールアドレスを確認してください。');
      await c.atomic([c.db.prepare('INSERT INTO users(email,name) VALUES(?,?)').bind(email,name)]);
    } else if(action==='roles'){
      const id=safeInteger(c.f.get('id')),rev=safeInteger(c.f.get('revision'));
      const active=c.f.has('active')||id===c.user.id?1:0;
      await c.atomic([guard(c,'EXISTS(SELECT 1 FROM users WHERE id=? AND revision=?)',id,rev),
        c.db.prepare('UPDATE users SET leader=?,finance=?,active=?,revision=revision+1 WHERE id=?').bind(+c.f.has('leader'),+c.f.has('finance'),active,id)]);
    } else if(action==='handover'){
      const id=safeInteger(c.f.get('successor'));
      if(id===c.user.id||c.f.get('confirm')!=='1')fail('引き継ぎ先を選び、確認欄をチェックしてください。');
      await c.atomic([guard(c,'EXISTS(SELECT 1 FROM users WHERE id=? AND subject IS NOT NULL AND owner=0 AND active=1)',id),
        c.db.prepare('UPDATE users SET owner=0,revision=revision+1 WHERE owner=1'),
        c.db.prepare('UPDATE users SET owner=1,leader=1,revision=revision+1 WHERE id=?').bind(id)]);
      return redirect('/');
    } else fail('操作を確認してください。');
    return redirect('/members?saved=1');
  }
  const rows=(await c.db.prepare('SELECT id,name,email,active,owner,finance,leader,revision,subject IS NOT NULL AS joined FROM users ORDER BY id').all()).results;
  let body=c.query.has('saved')?'<p class="notice">変更を保存しました。</p>':'';
  body+='<section class="card"><h2>部員の利用を許可</h2><p>① 部員がChatGPTにログインするメールアドレスを登録します。② このサイトの「共有」から、同じアドレスを閲覧者として招待します。</p>'+
    c.form('/members','<input type="hidden" name="action" value="invite"><div class="fields">'+input('name','部員名','','text','required maxlength="80"')+
    input('email','ログイン用メールアドレス','','email','required maxlength="254"')+'</div>'+button('部員を登録'))+'</section>';
  body+='<section class="card"><h2>部員・権限</h2>'+rows.map(r=>'<div class="person"><h3>'+esc(r.name)+' <small>'+esc(r.email)+'</small></h3><span class="badge">'+(r.owner?'管理者':r.joined?'登録済み':'初回ログイン待ち')+'</span>'+
    c.form('/members','<input type="hidden" name="action" value="roles"><input type="hidden" name="id" value="'+r.id+'"><input type="hidden" name="revision" value="'+r.revision+'"><div class="actions">'+
    (r.owner?'':check('active','有効',r.active))+check('leader','部長業務',r.leader)+check('finance','会計',r.finance)+button('権限を保存')+'</div>')+'</div>').join('')+'</section>';
  const possible=rows.filter(r=>r.id!==c.user.id&&r.active&&r.joined);
  if(possible.length)body+='<section class="card"><details><summary>次の部長へ管理を引き継ぐ</summary>'+c.form('/members','<input type="hidden" name="action" value="handover"><label>次の管理者<select name="successor" required><option value="">選ぶ</option>'+
    possible.map(r=>'<option value="'+r.id+'">'+esc(r.name)+'</option>').join('')+'</select></label>'+check('confirm','自分の管理権限をこの部員へ移す',false)+button('引き継ぐ'))+'</details></section>';
  return c.page('部員と招待',body);
}

async function home(c) {
  const db=c.db,u=c.user;
  const accounts=u.finance
    ? [db.prepare('SELECT COALESCE(SUM(balance),0) AS n FROM fund_balances'),db.prepare('SELECT COUNT(DISTINCT member_id) AS n FROM fee_balances WHERE remaining>0 AND due<?').bind(today())]
    : [db.prepare('SELECT COALESCE(SUM(remaining),0) AS n FROM fee_balances WHERE member_id=?').bind(u.id),db.prepare("SELECT COUNT(*) AS n FROM expense_reports WHERE member_id=? AND status IN ('pending','approved')").bind(u.id)];
  const [sum,second,acts]=await db.batch([...accounts,db.prepare('SELECT id,title,place,start_date FROM activities WHERE end_date>=? ORDER BY start_date,id LIMIT 30').bind(today())]);
  const stat=(label,val,url)=>'<a class="stat" href="'+url+'"><span>'+label+'</span><strong>'+esc(val)+'</strong></a>';
  let body='<div class="metrics">'+stat(u.finance?'部全体の残高':'自分の未納額',money(sum.results[0].n),u.finance?'/finance':'/accounts')+
    stat(u.finance?'期限を過ぎた部員':'手続き中の精算',second.results[0].n+(u.finance?'人':'件'),u.finance?'/finance':'/accounts')+
    stat('今後の活動',acts.results.length+(acts.results.length===30?'件以上':'件'),'/activities')+'</div><section class="card"><div class="section-head"><h2>これからの活動</h2><a href="/activities">活動一覧</a></div>'+
    (acts.results.slice(0,6).map(a=>'<a class="activity-row" href="/activities/'+a.id+'"><time>'+esc(a.start_date)+'</time><strong>'+esc(a.title)+'</strong><span>'+esc(a.place)+'</span></a>').join('')||'<p class="empty">予定されている活動はまだありません。</p>')+'</section>';
  if(u.leader){
    const r=(await db.prepare("SELECT t.title,t.due,t.activity_id,a.title AS activity FROM activity_tasks t JOIN activities a ON a.id=t.activity_id WHERE t.done=0 AND t.due<>'' ORDER BY t.due LIMIT 5").all()).results;
    body+='<section class="card"><h2>部長業務の期限</h2>'+(r.map(t=>'<a class="activity-row" href="/activities/'+t.activity_id+'#tasks"><time>'+esc(t.due)+'</time><strong>'+esc(t.title)+'</strong><span>'+esc(t.activity)+'</span></a>').join('')||'<p class="empty">期限が設定された未完了の業務はありません。</p>')+'</section>';
  }
  if(u.owner)body+='<a class="quick" href="/members"><strong>部員と招待</strong><span>新しい部員の登録と担当の設定</span></a>';
  return c.page('ホーム',body);
}

function protect(res,newCookie) {
  const headers=new Headers(res.headers);
  headers.set('Cache-Control','no-store');headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','same-origin');
  headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com; form-action 'self'; base-uri 'none'");
  if(newCookie)headers.append('Set-Cookie',csrfName+'='+newCookie+'; HttpOnly; Secure; SameSite=Lax; Path=/');
  return new Response(res.body,{status:res.status,headers});
}
async function serve(req,env) {
  const url=new URL(req.url), method=req.method;
  if(method==='GET' && url.pathname==='/healthz'){
    try {
      await env.DB.batch(['users','fund_balances','activities','report_versions'].map(t=>env.DB.prepare('SELECT 1 FROM '+t+' LIMIT 0')));
      return protect(result('ready',200,'text/plain; charset=utf-8'));
    } catch { return protect(result('unavailable',503,'text/plain; charset=utf-8')); }
  }
  if(method==='GET'&&url.pathname==='/style.css')return protect(result(styles,200,'text/css; charset=utf-8'));
  if(method==='GET'&&url.pathname==='/print.js')return protect(result("document.addEventListener('click',function(e){if(e.target.closest('[data-print]'))window.print()})",200,'application/javascript'));
  if(method!=='GET'&&method!=='POST')return result('Method not allowed',405);
  const current=(req.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(csrfName+'='))?.slice(csrfName.length+1);
  const token=uuid(current)?current:crypto.randomUUID();
  let c=context(env.DB,null,url,method,new URLSearchParams(),token), res;
  try {
    const identity=req.headers.get('oai-authenticated-user-id'), email=(req.headers.get('oai-authenticated-user-email')||'').toLowerCase().trim();
    if(!identity){
      return protect(render(c,'部員ログイン','<section class="card"><p>招待を受けたアカウントでログインしてください。</p><a class="btn" target="_top" href="/signin-with-chatgpt?return_to=%2F">ChatGPTでログイン</a></section>',401));
    }
    const db=env.DB;
    if(!db)fail('共有データベースの設定を確認しています。',503);
    const u=await loadMember(db,identity,email,env.CLUB_OWNER_EMAIL);
    if(!u)fail('このアカウントは部員として登録されていません。部長に招待時のメールアドレスを確認してください。',403);
    let f=new URLSearchParams();
    if(method==='POST') {
      if(req.headers.get('Origin')!==url.origin)fail('送信元を確認してください。',403);
      if(!req.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded'))fail('この入力形式には対応していません。',415);
      const str=await req.text(); if(str.length>262144)fail('入力が大きすぎます。',413);
      f=new URLSearchParams(str);
      if(!uuid(current)||f.get('csrf')!==current||f.getAll('csrf').length!==1||!uuid(f.get('request_id'))||f.getAll('request_id').length!==1)fail('画面を開き直して再送してください。',403);
    }
    c=context(db,u,url,method,f,token);
    if(method==='POST'){
      c.digest=await hash(f.toString());
      const old=await db.prepare('SELECT path,digest FROM action_receipts WHERE user_id=? AND request_id=?').bind(u.id,f.get('request_id')).first();
      if(old){
        if(old.path!==c.path||old.digest!==c.digest)fail('操作番号が重なりました。画面を開き直してください。',409);
        return protect(redirect('/'));
      }
    }
    if(c.path==='/' && method==='GET')res=await home(c);
    else if(c.path==='/profile')res=await profile(c);
    else if(c.path==='/members')res=await members(c);
    else res=await finance(c)||await activities(c)||await reports(c);
    if(!res)fail('ページが見つかりません。',404);
  } catch(err) {
    let status=err instanceof UserError?err.status:500;
    let msg=err instanceof UserError?err.message:'処理を完了できませんでした。しばらくしてからもう一度お試しください。';
    if(status===500&&/constraint|stale_record/i.test(String(err?.message))){status=409;msg='別の更新があるか、記録が重複しています。画面を開き直して確認してください。';}
    if(status===500)console.error('club_request_failed',err?.name||'unknown',c.path.split('/')[1]||'home');
    res=render(c,'操作を確認してください','<section class="card"><p role="alert">'+esc(msg)+'</p><a href="/">ホームへ</a></section>',status);
  }
  return protect(res,uuid(current)?null:token);
}
export default { fetch:serve };
