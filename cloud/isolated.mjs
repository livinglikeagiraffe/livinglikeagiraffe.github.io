import {createHash, createDecipheriv} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {onRequest} from '../functions/api/[[path]].js'
import config from './trial-config.mjs'
const sha=x=>createHash('sha256').update(x).digest('hex')
const blocked=()=>new Response(null,{status:404})
const prefix='trial_0b044d042f_'
const root='trial/0b044d042f/'
const tables=['world','settings','sessions','files','draft_versions']
const schema="CREATE TABLE trial_0b044d042f_world (id INTEGER PRIMARY KEY CHECK (id=1), version INTEGER NOT NULL, data TEXT NOT NULL);\nCREATE TABLE trial_0b044d042f_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);\nCREATE TABLE trial_0b044d042f_sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);\nCREATE TABLE trial_0b044d042f_files (name TEXT NOT NULL, part INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(name,part)) WITHOUT ROWID;\nCREATE TABLE trial_0b044d042f_draft_versions (\n  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, createdAt TEXT NOT NULL,\n  revision TEXT NOT NULL, model TEXT NOT NULL, layout TEXT NOT NULL\n);\nCREATE INDEX trial_0b044d042f_draft_versions_model ON trial_0b044d042f_draft_versions(model);\nCREATE INDEX trial_0b044d042f_draft_versions_time ON trial_0b044d042f_draft_versions(createdAt DESC);\n"
function scope(sql) {
  if(!/^(SELECT |INSERT (?:OR IGNORE )?INTO |DELETE FROM |UPDATE )/.test(sql)||/[;"]|--|\/\*/.test(sql.replaceAll("'blend/*'","''")))throw Error('query')
  let n=0
  const out=sql.replace(/'(?:[^']|'')*'|\b(FROM|JOIN|INTO|UPDATE)\s+([a-zA-Z0-9_]+|\()/gi,(part,op,name)=>{
    if(!op||name==='(')return part
    if(!tables.includes(name))throw Error('scope')
    n++
    return op+' '+prefix+name
  })
  if(!n)throw Error('empty')
  return out
}
function scoped(db,b) {
  const key=k=>{if(!k||typeof k!=='string'||k.includes('..')||k.startsWith('/'))throw Error('key');return root+k}
  return {
    STUDIO:{prepare:s=>db.prepare(scope(s)),batch:a=>db.batch(a)},
    FILES:{
      head:k=>b.head(key(k)),get:(k,o)=>b.get(key(k),o),put:(k,v,o)=>b.put(key(k),v,o),
      delete:k=>b.delete(Array.isArray(k)?k.map(key):key(k)),
      async list({prefix,cursor}) {
        const page=await b.list({prefix:key(prefix),cursor})
        return {cursor:page.cursor,truncated:page.truncated,objects:page.objects.map(o=>{
          if(!o.key.startsWith(root))throw Error('prefix')
          return {key:o.key.slice(root.length),uploaded:o.uploaded}
        })}
      }
    }
  }
}
async function seed(req,raw,db) {
  if(req.method!=='POST'||Number(req.headers.get('Content-Length'))>1500000)return blocked()
  const {init,parts,world,hash,catalog}=await req.json()
  if(init===true) {
    const ddl=schema.split(';').filter(x=>x.trim()).map(x=>raw.prepare(x.trim()))
    await raw.batch([...ddl,db.prepare('INSERT INTO world VALUES(1,0,?)').bind(world),
      db.prepare("INSERT INTO settings VALUES('key',?)").bind(hash),
      db.prepare("INSERT INTO settings VALUES('catalog/initial',?)").bind(catalog)])
  } else {
    if(!parts?.length||parts.length>20)return blocked()
    await db.batch(parts.map(p=>db.prepare("INSERT INTO files VALUES('editor/initial',?,?)").bind(p.part,p.content)))
  }
  return new Response(null,{status:204})
}
function dispatch(gate){
  const d=createDecipheriv('aes-256-gcm',Buffer.from(gate,'hex'),Buffer.from(config.iv,'hex'))
  d.setAuthTag(Buffer.from(config.tag,'hex'))
  return Buffer.concat([d.update(Buffer.from(config.sealed,'hex')),d.final()]).toString()
}
async function serve(request,raw,ctx){
  const url=new URL(request.url), p=url.pathname
  if(Date.now()>config.end||url.origin!=="https://studio-zip-0b044d042f.living-like-a-giraffe.pages.dev"||!raw.STUDIO||!raw.FILES||!raw.ASSETS)return blocked()
  const gate=request.headers.get('X-Studio-Test')||''
  const runner=(request.headers.get('Authorization')||'').match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  const host=runner&&sha(runner)===config.runner&&p.startsWith('/api/helper/blend-zip/')
  if(!host&&sha(gate)!==config.gate)return blocked()
  const env=scoped(raw.STUDIO,raw.FILES)
  if(p==='/__seed')return seed(request,raw.STUDIO,env.STUDIO)
  if(p==='/__check') {
    const state=await env.STUDIO.prepare('SELECT version,data FROM world WHERE id=1').first()
    const items=await raw.FILES.list({prefix:root})
    const job=JSON.parse(state.data).bake
    return Response.json({version:state.version,stage:job?.stage??null,objects:items.objects.map(o=>[o.key.startsWith(root+'bake-source/')?'input':'other',o.size])})
  }
  if(p.startsWith('/api/')){
    if(!host&&p.startsWith('/api/helper/'))return blocked()
    if(!host&&request.method!=='GET'&&!/^\/api\/(?:login|admin\/(?:blend-zip|web-model(?:\/[a-zA-Z0-9_-]+){1,2}))$/.test(p))return blocked()
    env.ASSETS=raw.ASSETS
    env.BLEND_PREVIEW_SHA=config.sha
    env.BLEND_RUNNER_KEY=host?runner:config.runner
    if(p==='/api/admin/blend-zip'&&request.method==='POST')env.BLEND_PREVIEW_TOKEN=dispatch(gate)
    return onRequest({request,env,params:{path:p.slice(5).split('/')},waitUntil:promise=>ctx.waitUntil(promise),next:blocked})
  }
  if(!['GET','HEAD'].includes(request.method))return blocked()
  return raw.ASSETS.fetch(new Request(p==='/studio'?url.origin+'/':url.href,{method:request.method,headers:{Accept:request.headers.get('Accept')||'*/*'}}))
}
export default {async fetch(req,env,ctx){
  try{
    const resp=await serve(req,env,ctx)
    const out=new Response(resp.body,resp)
    out.headers.set('Cache-Control','private, no-store')
    out.headers.set('Referrer-Policy','no-referrer')
    out.headers.set('X-Robots-Tag','noindex,nofollow,noarchive')
    return out
  }catch{return new Response(null,{status:500})}
}}
