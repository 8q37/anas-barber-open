import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
class D1 {
  constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec(readFileSync(new URL('../migrations/0001_booking.sql',import.meta.url),'utf8'));}
  prepare(sql){return new Prepared(this,sql,[]);}
  async batch(statements){
    this.sqlite.exec('BEGIN IMMEDIATE');
    try{const result=statements.map(statement=>statement.execute());this.sqlite.exec('COMMIT');return result;}
    catch(error){this.sqlite.exec('ROLLBACK');throw error;}
  }
  close(){this.sqlite.close();}
}
class Prepared {
  constructor(db,sql,args){this.db=db;this.sql=sql;this.args=args;}
  bind(...args){return new Prepared(this.db,this.sql,args);}
  async first(){return this.db.sqlite.prepare(this.sql).get(...this.args)??null;}
  async all(){return {results:this.db.sqlite.prepare(this.sql).all(...this.args),success:true};}
  execute(){const result=this.db.sqlite.prepare(this.sql).run(...this.args);return {success:true,meta:{changes:Number(result.changes)}};}
  async run(){return this.execute();}
}
import worker from '../dist/server/index.js';
import {createServer} from 'node:http';
const env={DB:new D1(),DEMO:true,ADMIN_SETUP_TOKEN:crypto.randomUUID()};
const origin='http://127.0.0.1:8787';
createServer(async(req,res)=>{
  try {
    if(req.headers.host!=='127.0.0.1:8787')return res.writeHead(403).end();
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const result=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),env);
    res.writeHead(result.status,Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  }catch{res.writeHead(500).end();}
}).listen(8787,'127.0.0.1',()=>console.log('Demo only. Use fictional data.',origin,origin+'/admin.html#setup='+env.ADMIN_SETUP_TOKEN));
