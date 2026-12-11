const placeNames = {bank:'銀行口座',cash:'金庫・現金',member:'部員預かり'}
const entryNames = {opening:'開始残高',transfer:'資金移動',spend:'支出',income:'その他の入金',payment:'請求への入金',cancel:'入金の取消',purchase:'預かり金の購入',refund:'立替の払戻し'}
const states = {pending:'確認待ち',approved:'確認済・払戻し待ち',paid:'払戻し済み',booked:'預かり金から記帳済み',rejected:'差戻し'}
const errors = {
  fund_day:'保管先の運用開始日以降、今日までの日付を指定してください。',
  fund_short:'記帳すると保管先の残高が不足します。日付・金額・保管先を確認してください。',
  payment_amount:'未納額または入金先が変わりました。請求と保管先を確認してください。',
  member_inactive:'対象の部員が在籍していません。',invoice_complete:'請求は完納済みです。',
  expense_owner:'本人の預かり先と運用開始日を確認してください。',expense_state:'この申請はすでに処理されています。',
  payout_source:'払戻元または払戻日を確認してください。',correction_invalid:'元の入金・訂正日・付け替え先を確認してください。',
  'fee_corrections.payment_id':'この入金はすでに取り消されています。','fund_places.name':'この名前の保管先は登録済みです。',
  finance_permission:'会計担当者として操作する権限がありません。'
}

const yen = n => Number(n).toLocaleString('ja-JP')+'円'
function prepare(c,sql,...args) {
  const stmt=c.db.prepare(sql)
  return args.length ? stmt.bind(...args) : stmt
}
async function rows(c,sql,...args) { return (await prepare(c,sql,...args).all()).results }
async function one(c,sql,...args) {
  const r=await prepare(c,sql,...args).first()
  if(!r) c.fail('該当する記録が見つかりません。',404)
  return r
}
async function save(c,statement,path) {
  try { await c.atomic([statement]) }
  catch(err) {
    const detail=String(err?.message)+' '+String(err?.cause?.message)
    for(const [code,message] of Object.entries(errors)) if(detail.includes(code)) c.fail(message,409)
    throw err
  }
  return c.redirect(path)
}
function text(c,key,label,max=300) {
  const value=(c.f.get(key)||'').trim()
  if(!value||value.length>max) c.fail(label+'を'+max+'文字以内で入力してください。')
  return value
}
function number(c,key,label,min=1,max=9999999999) {
  const value=c.f.get(key)||''
  if(!/^\d{1,10}$/.test(value)||Number(value)<min||Number(value)>max) c.fail(label+'は範囲内の整数で入力してください。')
  return Number(value)
}
function day(c,key='day',actual=true) {
  const value=c.f.get(key)||'', parsed=new Date(value+'T00:00:00Z')
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)
    c.fail('有効な日付を入力してください。')
  if(actual&&value>c.today()) c.fail('今日以前の日付を指定してください。')
  return value
}
function year(c) { return number(c,'year','年度',1900,9999) }
function currentYear(c) { const d=c.today(); return Number(d.slice(0,4))-(Number(d.slice(5,7))<4?1:0) }
function card(title,content) { return '<section class="card"><h2>'+title+'</h2>'+content+'</section>' }
function table(headers,records,empty='該当する記録はありません。') {
  if(!records.length) return '<p class="muted">'+empty+'</p>'
  const head=headers.map(x=>'<th scope="col">'+x+'</th>').join('')
  const body=records.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')
  return '<div class="table-wrap"><table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>'
}
function link(path,label) { return '<a href="'+path+'">'+label+'</a>' }
function field(label,control) { return '<label>'+label+control+'</label>' }
function input(key,type='text',value='',attrs='') { return '<input required type="'+type+'" name="'+key+'" value="'+value+'" '+attrs+'>' }
function moneyInput(value='',min=1,label='金額（円）') { return field(label,input('amount','number',value,'step="1" min="'+min+'" max="9999999999"')) }
function dateInput(c,label='取引日') { return field(label,input('day','date',c.today(),'max="'+c.today()+'"')) }
function options(c,items,first='選択してください') {
  return (first===null?'':'<option value="">'+first+'</option>')+items.map(([k,v])=>'<option value="'+c.e(String(k))+'">'+c.e(v)+'</option>').join('')
}
function select(name,choices,required=true) { return '<select name="'+name+'" '+(required?'required':'')+'>'+choices+'</select>' }
function form(c,path,fields,button) {
  return c.form(path,'<div class="fields">'+fields.join('')+'</div><button class="btn" type="submit">'+button+'</button>')
}
function admin(c,title,content) {
  const items=[['/finance','残高・未納'],['/finance/ledger','取引明細'],['/finance/places','保管先を登録'],
    ['/finance/entry','入出金・資金移動'],['/finance/billing','請求を作成'],['/finance/invoices','請求一覧'],['/finance/reports','精算の確認']]
  return c.page(title,'<nav class="actions" aria-label="会計メニュー">'+items.map(i=>link(...i)).join('　')+'</nav>'+content)
}
const people = c=>rows(c,'SELECT id,name FROM users WHERE active=1 ORDER BY name,id')
const places = c=>rows(c,'SELECT * FROM fund_balances ORDER BY id')
const placeOptions = (c,ps)=>options(c,ps.map(p=>[p.id,p.name+'（'+yen(p.balance)+'）']))
const invoice = (c,id)=>one(c,'SELECT * FROM fee_balances WHERE id=?',id)

async function invoices(c,clauses=[],args=[],own=false,limit='') {
  const where=clauses.length?'WHERE '+clauses.join(' AND '):''
  const rs=await rows(c,'SELECT i.*, (SELECT day FROM fee_contacts WHERE invoice_id=i.id ORDER BY day DESC,id DESC LIMIT 1) last_day FROM fee_balances i '+where+' ORDER BY (remaining=0),due,member,id '+limit,...args)
  const heads=['年度・請求','期限','請求額','入金済み','未納額','状況']
  if(!own) {heads.unshift('部員');heads.push('最終確認')}
  return table(heads,rs.map(r=>{
    const name=r.year+'年度 '+c.e(r.title),state=!r.remaining?'完納':r.due<c.today()?'期限超過':'期限内'
    const fields=[own?name:link('/finance/invoice/'+r.id,name),c.e(r.due),yen(r.amount),yen(r.paid),yen(r.remaining),state]
    if(!own){fields.unshift(c.e(r.member));fields.push(c.e(r.last_day||'—'))}
    return fields
  }))
}
async function ledger(c,where='',args=[],limit='') {
  const rs=await rows(c,`SELECT e.*,s.name src_name,d.name dst_name,u.name actor_name,
     x.payment_id cancelled,x.target_invoice FROM fund_entries e LEFT JOIN fund_places s ON e.src=s.id
     LEFT JOIN fund_places d ON e.dst=d.id JOIN users u ON e.actor=u.id
     LEFT JOIN fee_corrections x ON x.payment_id=CASE WHEN e.kind='cancel' THEN e.original_id ELSE e.id END `+
     where+' ORDER BY e.day DESC,e.id DESC '+limit,...args)
  return table(['日付','区分','名目・使い道','金額','出金元','入金先','記録者'],rs.map(r=>{
    let label=entryNames[r.kind],memo=c.e(r.memo)
    if(r.kind==='payment') label+=' #'+r.id+(r.cancelled?'（取消済み）':'')
    if(r.invoice_id) memo=link('/finance/invoice/'+r.invoice_id,memo)
    if(r.report_id) memo=link('/finance/report/'+r.report_id,memo)
    if(r.kind==='cancel'&&r.target_invoice) memo+=' ／ '+link('/finance/invoice/'+r.target_invoice,'付け替え先の請求')
    return [c.e(r.day),label,memo,yen(r.amount),c.e(r.src_name||'—'),c.e(r.dst_name||'—'),c.e(r.actor_name)]
  }))
}
async function dashboard(c) {
  const ps=await rows(c,'SELECT b.*,u.name owner FROM fund_balances b LEFT JOIN users u ON u.id=b.owner_id ORDER BY b.id')
  const due=await one(c,'SELECT COUNT(DISTINCT member_id) n,COALESCE(SUM(remaining),0) total FROM fee_balances WHERE remaining>0 AND due<?',c.today())
  const owed=await invoices(c,['remaining>0'],[],false,'LIMIT 10')
  const balances=table(['保管先','種類','預かり部員','残高'],ps.map(p=>[link('/finance/place/'+p.id,c.e(p.name)),placeNames[p.kind],c.e(p.owner||'—'),yen(p.balance)]),'通帳と金庫の実額を開始残高として登録してください。')
  const metric='<div class="grid">'+card('部全体の残高','<strong class="kpi">'+yen(ps.reduce((s,p)=>s+p.balance,0))+'</strong>')+
    card('期限超過の未納',link('/finance/invoices/overdue',due.n+'人 ／ '+yen(due.total)))+'</div>'
  return admin(c,'部の会計',metric+card('保管先別の残高',balances)+card('未納の部員・請求',link('/finance/invoices/overdue','期限超過のみ表示')+owed)+card('最近の取引',await ledger(c,'',[],'LIMIT 8')))
}
async function placePage(c) {
  const us=await people(c)
  return admin(c,'保管先を登録',card('新しい保管先','<p>買い出し用の預かり先は0円で登録し、実際に渡したお金を資金移動で記帳します。</p>'+
    form(c,'/finance/places',[field('保管先名',input('name','text','','maxlength="80"')),
      field('種類',select('kind',options(c,Object.entries(placeNames)))),
      field('預かり部員（部員預かりの場合）',select('owner',options(c,us.map(u=>[u.id,u.name])),false)),
      dateInput(c,'運用開始日'),moneyInput('0',0,'開始残高（円）')],'保管先を登録')))
}
async function entryPage(c) {
  const choices=placeOptions(c,await places(c))
  const cards=['transfer','spend','income'].map(k=>{
    const fields=['<input type="hidden" name="kind" value="'+k+'">',dateInput(c)]
    if(k!=='income') fields.push(field('出金元',select('src',choices)))
    if(k!=='spend') fields.push(field('入金先',select('dst',choices)))
    fields.push(moneyInput(),field('名目・使い道',input('memo','text','','maxlength="300"')))
    return card(entryNames[k],form(c,'/finance/entry',fields,'記帳する'))
  })
  return admin(c,'入出金・資金移動','<p>請求に対する入金は請求詳細から、部員の経費申請は精算の確認から記帳します。</p>'+cards.join(''))
}
async function billing(c) {
  const us=await people(c),yr=field('年度（4月始まり）',input('year','number',currentYear(c),'min="1900" max="9999"'))
  const due=field('支払期限',input('due','date'))
  const checks='<fieldset><legend>対象部員</legend>'+us.map(u=>'<label><input type="checkbox" name="member" value="'+c.e(String(u.id))+'"> '+c.e(u.name)+'</label>').join('')+'</fieldset>'
  return admin(c,'請求を作成',card('年会費の一括請求','<p>一人2,000円。すでに同じ年度の年会費を請求した人は除外します。</p>'+
    form(c,'/finance/annual',[yr,due,checks],'年会費を一括請求'))+
    card('個別請求',form(c,'/finance/individual',[yr,field('対象部員',select('member',options(c,us.map(u=>[u.id,u.name])))),
      field('請求名',input('title','text','','maxlength="100"')),moneyInput(),due],'個別請求を作成')))
}
async function invoiceList(c,yr,overdue) {
  const parts=[],args=[]
  if(yr){parts.push('year=?');args.push(yr)}
  if(overdue){parts.push('remaining>0','due<?');args.push(c.today())}
  const ys=await rows(c,'SELECT DISTINCT year FROM fee_invoices ORDER BY year DESC')
  const root='/finance/invoices',suffix=overdue?'/overdue':'',base=root+(yr?'/'+yr:'')
  const filters=[link(root+suffix,'全年度'),...ys.map(y=>link(root+'/'+y.year+suffix,y.year+'年度')),link(base,'完納を含む'),link(base+'/overdue','期限超過のみ')].join('　')
  return admin(c,'請求・未納一覧',card((yr?yr+'年度':'全年度')+(overdue?'の期限超過':'の請求'),filters+await invoices(c,parts,args)))
}
async function invoicePage(c,id) {
  const i=await invoice(c,id), base='/finance/invoice/'+id
  let html=card(c.e(i.member)+' ／ '+i.year+'年度 '+c.e(i.title),'<p>期限 '+c.e(i.due)+'　請求額 '+yen(i.amount)+'　入金済み '+yen(i.paid)+'</p><strong>未納額 '+yen(i.remaining)+'</strong>')
  if(i.remaining){
    const ps=(await places(c)).filter(p=>p.kind!=='member')
    html+=card('現金・振込の入金',ps.length?form(c,base+'/pay',[dateInput(c,'入金日'),field('入金先',select('dst',placeOptions(c,ps))),moneyInput(i.remaining)],'入金を記録'):link('/finance/places','入金先を登録'))
    html+=card('本人への確認',form(c,base+'/contact',[dateInput(c,'確認日'),field('確認メモ',input('note','text','','maxlength="300"'))],'確認を記録'))
  }
  const contacts=await rows(c,'SELECT a.*,u.name FROM fee_contacts a JOIN users u ON u.id=a.actor WHERE invoice_id=? ORDER BY day DESC,a.id DESC',id)
  html+=card('確認履歴',table(['確認日','メモ','記録者'],contacts.map(x=>[c.e(x.day),c.e(x.note),c.e(x.name)])))
  const payments=await rows(c,"SELECT e.*,p.name FROM fund_entries e JOIN fund_places p ON p.id=e.dst LEFT JOIN fee_corrections x ON x.payment_id=e.id WHERE e.invoice_id=? AND e.kind='payment' AND x.payment_id IS NULL ORDER BY e.day DESC,e.id DESC",id)
  let correction=''
  if(payments.length){
    const targets=await rows(c,'SELECT * FROM fee_balances WHERE remaining>0 AND id<>? ORDER BY member,year,due,id',id)
    const receipt=options(c,payments.map(p=>[p.id,'#'+p.id+'　'+p.day+'　'+p.name+'　'+yen(p.amount)]))
    const dest=options(c,targets.map(t=>[t.id,t.member+' ／ '+t.year+'年度 '+t.title+' ／ 未納 '+yen(t.remaining)+'　#'+t.id]),'この入金を取り消す')
    correction='<details><summary>入金の記録を訂正</summary><p>全額を取り消すか、同じ保管先・金額のまま別の請求に付け替えます。</p>'+
      form(c,base+'/cancel',[field('訂正する入金',select('payment',receipt)),dateInput(c,'訂正日'),field('理由',input('reason','text','','maxlength="300"')),field('付け替え先（任意）',select('target',dest,false))],'理由を記録して訂正')+'</details>'
  }
  return admin(c,'請求の詳細',html+card('入金履歴',await ledger(c,'WHERE e.invoice_id=?',[id])+correction))
}

async function reportsTable(c,own=false) {
  const rs=await rows(c,`SELECT r.*,u.name member,p.name place FROM expense_reports r JOIN users u ON r.member_id=u.id
    LEFT JOIN fund_places p ON p.id=r.place_id `+(own?' WHERE r.member_id=? ':' ')+
    "ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,r.day DESC,r.id DESC",...(own?[String(c.user.id)]:[]))
  const heads=['購入日','支払元','使い道','金額','状況','払戻日','会計のメモ']
  if(!own) heads.unshift('部員')
  return table(heads,rs.map(r=>{
    const cells=[c.e(r.day),c.e(r.place||'自費立替'),own?c.e(r.purpose):link('/finance/report/'+r.id,c.e(r.purpose)),yen(r.amount),states[r.status],c.e(r.payout_day||'—'),c.e(r.note||'—')]
    if(!own) cells.unshift(c.e(r.member))
    return cells
  }))
}
async function reportPage(c,id) {
  const r=await one(c,`SELECT r.*,u.name member,p.name place,h.name reviewer FROM expense_reports r
    JOIN users u ON u.id=r.member_id LEFT JOIN fund_places p ON p.id=r.place_id LEFT JOIN users h ON h.id=r.reviewed_by WHERE r.id=?`,id)
  const base='/finance/report/'+id
  const detail=[c.e(r.member),c.e(r.day),c.e(r.place||'自費立替'),yen(r.amount),c.e(r.purpose),states[r.status]]
  let html=card('申請内容',table(['部員','購入日','支払元','金額','使い道','状況'],[detail]))
  if(r.status==='pending'){
    html+=card('申請を確認',form(c,base+'/approve',[field('部員へのメモ（任意）','<input name="note" maxlength="300">')],r.place_id?'確認して預かり金から記帳':'確認して払戻し待ちにする'))
    html+=card('差戻し',form(c,base+'/reject',[field('理由',input('note','text','','maxlength="300"'))],'理由を付けて差し戻す'))
  }
  if(r.reviewed_day) html+=card('確認記録','<p>'+c.e(r.reviewed_day)+'　'+c.e(r.reviewer)+'</p><p>'+c.e(r.note||'メモなし')+'</p>')
  if(r.status==='approved') {
    const ps=(await places(c)).filter(p=>p.kind!=='member')
    html+=card('実際の払戻し',ps.length?form(c,base+'/refund',[dateInput(c,'払戻日'),field('払戻元',select('src',placeOptions(c,ps)))],'払戻しを記録'):link('/finance/places','払戻元を登録'))
  }
  if(r.status==='paid'||r.status==='booked') html+=card('記帳した取引',await ledger(c,'WHERE e.report_id=?',[id]))
  return admin(c,'精算の詳細',html)
}
async function accounts(c) {
  const uid=String(c.user.id)
  const [sum,owed,ps,history]=await Promise.all([
    one(c,'SELECT COALESCE(SUM(remaining),0) total,MIN(due) due FROM fee_balances WHERE member_id=? AND remaining>0',uid),
    invoices(c,['member_id=?'],[uid],true),rows(c,'SELECT id,name FROM fund_places WHERE owner_id=? ORDER BY id',uid),reportsTable(c,true)
  ])
  const choices=options(c,[['personal','自費立替（自分のお金）'],...ps.map(p=>[p.id,'預かり金 ／ '+p.name])],null)
  const submit=form(c,'/accounts/submit',[field('購入に使ったお金',select('source',choices)),dateInput(c,'購入日'),moneyInput('',1,'購入額（円）'),
    field('使い道',input('purpose','text','','maxlength="300"'))],'精算を申請')
  return c.page('自分の請求・経費精算',card('自分の未納額','<strong class="kpi">'+yen(sum.total)+'</strong>'+(sum.due?'<p>最も早い支払期限　'+c.e(sum.due)+'</p>':''))+
    card('自分への請求',owed)+card('経費を精算申請する',submit)+card('自分の精算履歴',history))
}

async function savePlace(c) {
  const kind=c.f.get('kind'), owner=c.f.get('owner')||null
  if(!Object.hasOwn(placeNames,kind)) c.fail('保管先の種類を選択してください。')
  if(kind==='member'&&!owner) c.fail('預かる部員を選択してください。')
  return save(c,prepare(c,'INSERT INTO fund_places(name,kind,owner_id,opened,opening_amount,actor) VALUES(?,?,?,?,?,?)',
    text(c,'name','保管先名',80),kind,kind==='member'?owner:null,day(c),number(c,'amount','開始残高',0),String(c.user.id)),'/finance')
}
async function transaction(c) {
  const k=c.f.get('kind')
  if(!['income','spend','transfer'].includes(k)) c.fail('取引の区分を選択してください。')
  const src=k!=='income'?number(c,'src','出金元'):null, dst=k!=='spend'?number(c,'dst','入金先'):null
  if(src===dst) c.fail('異なる保管先を選択してください。')
  if(src) await one(c,'SELECT id FROM fund_places WHERE id=?',src)
  if(dst) await one(c,'SELECT id FROM fund_places WHERE id=?',dst)
  return save(c,prepare(c,'INSERT INTO fund_entries(day,amount,kind,src,dst,memo,actor) VALUES(?,?,?,?,?,?,?)',
    day(c),number(c,'amount','金額'),k,src,dst,text(c,'memo','名目・使い道'),String(c.user.id)),'/finance')
}
async function createBill(c,annual) {
  const yr=year(c),due=day(c,'due',false),actor=String(c.user.id),dest='/finance/invoices/'+yr
  if(annual){
    const persons=[...new Set(c.f.getAll('member').filter(Boolean))]
    if(!persons.length) c.fail('対象部員を選択してください。')
    return save(c,prepare(c,`INSERT INTO fee_invoices(member_id,year,kind,title,amount,due,actor)
      SELECT value,?,'annual','年会費',2000,?,? FROM json_each(?) WHERE 1
      ON CONFLICT(member_id,year) WHERE kind='annual' DO NOTHING`,yr,due,actor,JSON.stringify(persons)),dest)
  }
  return save(c,prepare(c,"INSERT INTO fee_invoices(member_id,year,kind,title,amount,due,actor) VALUES(?,?,'individual',?,?,?,?)",
    text(c,'member','対象部員',200),yr,text(c,'title','請求名',100),number(c,'amount','請求額'),due,actor),dest)
}
async function invoiceAction(c,id,action) {
  const i=await invoice(c,id), actor=String(c.user.id), base='/finance/invoice/'+id
  const when=day(c)
  if(action==='contact') return save(c,prepare(c,'INSERT INTO fee_contacts(invoice_id,day,note,actor) VALUES(?,?,?,?)',id,when,text(c,'note','確認メモ'),actor),base)
  if(action==='pay') {
    const dst=number(c,'dst','入金先'),amount=number(c,'amount','入金額')
    const place=await one(c,'SELECT kind FROM fund_places WHERE id=?',dst)
    if(place.kind==='member'||amount>i.remaining) c.fail('入金先と請求の未納額を確認してください。')
    const memo=i.year+'年度 '+i.title+' ／ '+i.member
    return save(c,prepare(c,"INSERT INTO fund_entries(day,amount,kind,dst,memo,actor,invoice_id) VALUES(?,?,'payment',?,?,?,?)",
      when,amount,dst,memo,actor,id),base)
  }
  const payment=number(c,'payment','対象の入金')
  const original=await one(c,"SELECT * FROM fund_entries WHERE id=? AND invoice_id=? AND kind='payment'",payment,id)
  if(when<original.day) c.fail('訂正日は元の入金日以降にしてください。')
  const target=c.f.get('target')?number(c,'target','付け替え先'):null
  if(target) {
    const next=await invoice(c,target)
    if(target===id||next.remaining<original.amount) c.fail('別の請求で、未納額が元の入金額以上のものを選択してください。')
  }
  return save(c,prepare(c,'INSERT INTO fee_corrections(payment_id,day,reason,actor,target_invoice) VALUES(?,?,?,?,?)',
    payment,when,text(c,'reason','訂正理由'),actor,target),base)
}
async function submitReport(c) {
  const source=c.f.get('source'), uid=String(c.user.id)
  const place=source==='personal'?null:number(c,'source','支払元')
  if(place){
    const record=await prepare(c,'SELECT id FROM fund_places WHERE id=? AND owner_id=?',place,uid).first()
    if(!record) c.fail('自分の預かり先を選択してください。',403)
  }
  return save(c,prepare(c,'INSERT INTO expense_reports(member_id,day,amount,purpose,place_id) VALUES(?,?,?,?,?)',
    uid,day(c),number(c,'amount','購入額'),text(c,'purpose','使い道'),place),'/accounts')
}
async function reportAction(c,id,action) {
  const r=await one(c,'SELECT * FROM expense_reports WHERE id=?',id),uid=String(c.user.id),base='/finance/report/'+id
  if(action==='refund'){
    const when=day(c),src=number(c,'src','払戻元')
    if(when<r.day) c.fail('払戻日は購入日以降にしてください。')
    return save(c,prepare(c,"UPDATE expense_reports SET status='paid',payout_src=?,payout_day=?,payout_by=? WHERE id=?",src,when,uid,id),base)
  }
  const note=(c.f.get('note')||'').trim()
  if(note.length>300||(!note&&action==='reject')) c.fail('差戻し理由または確認メモを300文字以内で入力してください。')
  const state=action==='reject'?'rejected':r.place_id?'booked':'approved'
  return save(c,prepare(c,'UPDATE expense_reports SET status=?,reviewed_by=?,reviewed_day=?,note=? WHERE id=?',state,uid,c.today(),note,id),base)
}

export async function finance(c) {
  const {path,method}=c
  if(path==='/accounts'||path.startsWith('/accounts/')){
    await c.require('user')
    if(path==='/accounts'&&method==='GET') return accounts(c)
    if(path==='/accounts/submit'&&method==='POST') return submitReport(c)
    c.fail('ページが見つかりません。',404)
  }
  if(path!=='/finance'&&!path.startsWith('/finance/')) return null
  await c.require('finance')
  if(method==='GET'){
    if(path==='/finance') return dashboard(c)
    if(path==='/finance/ledger') return admin(c,'取引明細',card('すべての取引',await ledger(c)))
    if(path==='/finance/billing') return billing(c)
    if(path==='/finance/entry') return entryPage(c)
    if(path==='/finance/places') return placePage(c)
    if(path==='/finance/reports') return admin(c,'精算の確認',card('部員からの申請',await reportsTable(c)))
    let m=/^\/finance\/invoices(?:\/(\d{4}))?(\/overdue)?$/.exec(path)
    if(m) return invoiceList(c,m[1]?Number(m[1]):null,!!m[2])
    m=/^\/finance\/(invoice|report|place)\/([1-9]\d{0,9})$/.exec(path)
    if(m) {
      const id=Number(m[2])
      if(m[1]==='invoice') return invoicePage(c,id)
      if(m[1]==='report') return reportPage(c,id)
      const p=await one(c,'SELECT * FROM fund_balances WHERE id=?',id)
      return admin(c,'保管先の取引',card(c.e(p.name),'現在残高 '+yen(p.balance)+await ledger(c,'WHERE e.src=? OR e.dst=?',[id,id])))
    }
  }
  if(method==='POST'){
    if(path==='/finance/places') return savePlace(c)
    if(path==='/finance/entry') return transaction(c)
    if(path==='/finance/annual'||path==='/finance/individual') return createBill(c,path.endsWith('/annual'))
    let m=/^\/finance\/invoice\/([1-9]\d{0,9})\/(pay|contact|cancel)$/.exec(path)
    if(m) return invoiceAction(c,Number(m[1]),m[2])
    m=/^\/finance\/report\/([1-9]\d{0,9})\/(approve|reject|refund)$/.exec(path)
    if(m) return reportAction(c,Number(m[1]),m[2])
  }
  c.fail('ページが見つかりません。',404)
}
