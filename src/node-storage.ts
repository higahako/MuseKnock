import { DatabaseSync } from 'node:sqlite'
export class NodeStorage {
  private db: DatabaseSync; private alarmAt: number|null=null; private timer:any=null
  onAlarm: (()=>Promise<void>)|null=null
  constructor(path:string){ this.db=new DatabaseSync(path); this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS _kv(k TEXT PRIMARY KEY,v TEXT); CREATE TABLE IF NOT EXISTS _blob(k TEXT PRIMARY KEY,v BLOB); CREATE TABLE IF NOT EXISTS _meta(k TEXT PRIMARY KEY,v TEXT)');
    const r=this.db.prepare("SELECT v FROM _meta WHERE k='alarm'").get() as any; if(r) this.arm(Number(r.v)); }
  private arm(at:number){ this.alarmAt=at; clearTimeout(this.timer); this.timer=setTimeout(()=>{this.alarmAt=null;this.db.prepare("DELETE FROM _meta WHERE k='alarm'").run(); this.onAlarm?.().catch(e=>console.error(e))}, Math.max(0,at-Date.now())); this.timer.unref?.() }
  sql:{exec<T=any>(query:string,...params:any[]):{toArray():T[];one():T;[Symbol.iterator]():Iterator<T>}}={ exec:(query:string,...params:any[])=>{ const stmts=query.split(/;\s*(?=(?:CREATE|INSERT|UPDATE|DELETE|SELECT|DROP|PRAGMA)\b)/i).filter(s=>s.trim());
    // node:sqlite prepare handles one stmt; multi-statement DDL via exec when no params
    if(params.length===0 && stmts.length>1){ this.db.exec(query); return cursor([]) }
    const st=this.db.prepare(query); const isSelect=/^\s*(SELECT|WITH|PRAGMA)/i.test(query);
    // RETURNING clauses produce rows like a SELECT; run() would drop them.
    if(isSelect || /\bRETURNING\b/i.test(query)) return cursor(st.all(...params) as any[]);
    const info:any=st.run(...params); return cursor([], Number(info.changes)) } }
  kv={ get:<T>(k:string):T|undefined=>{const r=this.db.prepare('SELECT v FROM _kv WHERE k=?').get(k) as any; return r?JSON.parse(r.v):undefined},
       put:(k:string,v:any)=>{this.db.prepare('INSERT INTO _kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k,JSON.stringify(v))},
       delete:(k:string)=>{this.db.prepare('DELETE FROM _kv WHERE k=?').run(k)} }
  async get<T>(k:string):Promise<T|undefined>{ const r=this.db.prepare('SELECT v FROM _blob WHERE k=?').get(k) as any; if(!r) return undefined;
    if(r.v instanceof Uint8Array){ try{return JSON.parse(new TextDecoder().decode(r.v))}catch{return r.v as T} } return r.v }
  async put(k:string,v:any){ const bytes=v instanceof ArrayBuffer?new Uint8Array(v):v instanceof Uint8Array?v:new TextEncoder().encode(JSON.stringify(v));
    this.db.prepare('INSERT INTO _blob(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k,bytes) }
  async delete(k:string){ const i:any=this.db.prepare('DELETE FROM _blob WHERE k=?').run(k); return i.changes>0 }
  async list<T>(o:{prefix:string;limit:number}){ const rows=this.db.prepare('SELECT k,v FROM _blob WHERE k LIKE ? LIMIT ?').all(o.prefix+'%',o.limit) as any[];
    return new Map(rows.map(r=>[r.k, r.v])) as Map<string,T> }
  transactionSync<T>(fn:()=>T):T{ this.db.exec('BEGIN IMMEDIATE'); try{const r=fn(); this.db.exec('COMMIT'); return r}catch(e){this.db.exec('ROLLBACK'); throw e} }
  async getAlarm(){return this.alarmAt}
  async setAlarm(at:number){ this.db.prepare("INSERT INTO _meta(k,v) VALUES('alarm',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(String(at)); this.arm(at) }
  async deleteAlarm(){ this.alarmAt=null; clearTimeout(this.timer); this.db.prepare("DELETE FROM _meta WHERE k='alarm'").run() }
}
function cursor(rows:any[], changes=0){ return { toArray:()=>rows, one:()=>rows[0], [Symbol.iterator]:()=>rows[Symbol.iterator](), rowsRead:rows.length, rowsWritten:changes } }
