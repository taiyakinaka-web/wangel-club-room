import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { finance } from '../src/finance.mjs'

test('部員・会計画面から請求、資金移動、精算、入金訂正を記録する',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,finance INTEGER,active INTEGER); INSERT INTO users VALUES(1,'架空会計',1,1),(2,'架空部員A',0,1),(3,'架空部員B',0,1)")
  db.exec(readFileSync(new URL('../migrations/0002_finance.sql',import.meta.url),'utf8'))
  class Statement {
    constructor(sql,args=[]){this.sql=sql;this.args=args}
    bind(...args){return new Statement(this.sql,args)}
    all(){return {results:db.prepare(this.sql).all(...this.args)}}
    first(){return db.prepare(this.sql).get(...this.args)}
    run(){return db.prepare(this.sql).run(...this.args)}
  }
  const day='2020-06-01'
  function request(id,path,data){
    const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})}
    const user=db.prepare('SELECT * FROM users WHERE id=?').get(id)
    return finance({db:{prepare:sql=>new Statement(sql)},user,path,method:data?'POST':'GET',f:new URLSearchParams(data),
      today:()=>day,e:x=>String(x??''),fail,require:r=>{if(r==='finance'&&!user.finance) fail('担当外',403)},
      page:(_,h)=>new Response(h),form:(p,h)=>'<form action="'+p+'">'+h+'</form>',redirect:p=>new Response(null,{status:303,headers:{location:p}}),
      async atomic(statements){db.exec('BEGIN IMMEDIATE');try {for(const s of statements)s.run();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}
    })
  }
  const add=(p,f)=>request(1,p,f), html=async(id,p)=>(await request(id,p)).text()
  const balance=()=>db.prepare('SELECT SUM(balance) s FROM fund_balances').get().s
  for(const [name,kind,amount,owner] of [['銀行','bank','80000',''],['金庫','cash','20000',''],['買い出しA','member','0','2']]){
    assert.equal((await add('/finance/places',{name,kind,amount,owner,day})).status,303)
  }
  await add('/finance/entry',{kind:'transfer',src:'2',dst:'3',amount:'5000',memo:'買い出し',day})
  await request(2,'/accounts/submit',{source:'3',purpose:'備品A',amount:'3200',day})
  await assert.rejects(request(3,'/accounts/submit',{source:'3',purpose:'別人の保管先',amount:'1',day}),{status:403})
  assert.doesNotMatch(await html(3,'/accounts'),/備品A/)
  await add('/finance/report/1/approve',{note:'照合済み'})
  await add('/finance/entry',{kind:'transfer',src:'3',dst:'2',amount:'1800',memo:'返却',day})
  assert.equal(balance(),96800)
  const annual=[['member','2'],['member','3'],['year','2020'],['due','2020-04-30']]
  await add('/finance/annual',annual);await add('/finance/annual',annual)
  assert.equal(db.prepare('SELECT count(*) n FROM fee_invoices').get().n,2)
  await add('/finance/invoice/1/contact',{note:'確認した',day})
  await add('/finance/invoice/1/pay',{dst:'2',amount:'1000',day})
  assert.match(await html(1,'/finance/invoice/1'),/未納額 1,000円/)
  const receipt=String(db.prepare("SELECT id FROM fund_entries WHERE kind='payment'").get().id)
  await add('/finance/invoice/1/cancel',{payment:receipt,target:'2',reason:'支払者の訂正',day})
  assert.match(await html(1,'/finance/invoice/2'),/未納額 1,000円/)
  assert.match(await html(1,'/finance/invoice/1'),/支払者の訂正/)
  await assert.rejects(add('/finance/invoice/1/cancel',{payment:receipt,reason:'再取消',day}),{status:409})
  await request(2,'/accounts/submit',{source:'personal',purpose:'地図',amount:'800',day})
  await add('/finance/report/2/approve',{})
  await add('/finance/report/2/refund',{day,src:'2'})
  await assert.rejects(add('/finance/report/2/refund',{day,src:'2'}),{status:409})
  assert.match(await html(2,'/accounts'),/払戻し済み/)
  assert.equal(balance(),97000)
  await assert.rejects(html(3,'/finance/invoice/1'),{status:403})
  for(const p of ['/finance','/finance/places','/finance/entry','/finance/ledger','/finance/place/1','/finance/report/1',
    '/finance/reports','/finance/individual-no-route','/finance/billing','/finance/invoices/2020/overdue']){
    if(p.includes('no-route')) await assert.rejects(html(1,p),{status:404})
    else assert.match(await html(1,p),/<section/)
  }
})
