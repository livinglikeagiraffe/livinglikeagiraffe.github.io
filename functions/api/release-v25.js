// Single release only. Accept exactly the five sealed, pinned build products
// and a separate finalization proof. No caller supplies IDs, keys or queries.
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { world } from '../../cloud/state.mjs'
import { versionRecord } from '../../server/draft-versions.mjs'
import { validate } from '../../server/layout.mjs'
import manifest from '../../cloud/v25-release.json' with { type: 'json' }

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const reply = (step,status=200) => Response.json({step},{status,headers:{'Cache-Control':'no-store'}})
const {expires, from, model, revision, files, asset, blend} = manifest
const chunk=512*1024
const editor='editor/'+model, visitor='baked/'+asset
const keys=['source/'+model,'blend/'+blend,editor,visitor,'catalog/'+model]
const marker='release/'+revision
export async function onRequestPost({request,env}) {
  if(new URL(request.url).origin!=='https://living-like-a-giraffe.pages.dev'||Date.now()>expires)return reply('closed',404)
  const index=Number(request.headers.get('X-Release-Part'))
  const part=files[index]
  if(!part || !Number.isInteger(index) || Number(request.headers.get('Content-Length'))!==part.size)return reply('closed',404)
  const packet=Buffer.from(await request.arrayBuffer())
  if(hash(packet)!==part.proof)return reply('closed',404)
  const bytes=packet.subarray(32)
  const db=env.STUDIO, r2=env.FILES
  const {state,version}=await world(db)
  const {draft,published}=state
  if(published.id!==from||await db.prepare('SELECT 1 FROM settings WHERE name=?').bind(marker).first())return reply('changed',409)
  if(!r2 || [state.job,state.incoming,state.characterBuild].some(j=>j?.token && j.deadline>Date.now())||state.job?.status==='검토 가능'||state.incoming?.status==='검토 가능')return reply('busy',409)
  if(index<2){
    await r2.put(keys[index],bytes,{sha256:part.sha})
    return reply('stored')
  }
  if(index<4){
    const rows=[]
    for(let offset=0;offset<bytes.length;offset+=chunk){
      rows.push(db.prepare('INSERT OR IGNORE INTO files(name,part,content) VALUES (?,?,?)').bind(keys[index],offset/chunk,bytes.subarray(offset,offset+chunk).toString('base64')))
    }
    for(let i=0;i<rows.length;i+=6)await db.batch(rows.slice(i,i+6))
    return reply('stored')
  }
  if(index===4){
    const catalog=JSON.parse(bytes.toString())
    if(catalog.items.length!==127||catalog.rooms.length!==7)return reply('catalog',422)
    await db.prepare('INSERT OR IGNORE INTO settings(name,value) VALUES(?,?)').bind(keys[4],bytes.toString()).run()
    return reply('stored')
  }
  const raw=await db.prepare('SELECT value FROM settings WHERE name=?').bind(keys[4]).first('value')
  if(!raw||hash(raw)!==files[4].sha)return reply('catalog',409)
  const catalog=JSON.parse(raw)
  for(const i of [0,1]){
    const head=await r2.head(keys[i])
    if(head?.size!==files[i].size-32||Buffer.from(head.checksums.sha256).toString('hex')!==files[i].sha)return reply('source',409)
  }
  for(const i of [2,3]){
    const digest=createHash('sha256')
    for(let start=0;start<files[i].size-32;start+=chunk*6){
      const {results}=await db.prepare('SELECT content FROM files WHERE name=? AND part>=? AND part<? ORDER BY part').bind(keys[i],start/chunk,start/chunk+6).all()
      for(const row of results)digest.update(Buffer.from(row.content,'base64'))
    }
    if(digest.digest('hex')!==files[i].sha)return reply('glb',409)
  }
  const layout=validate({...published.layout, items:catalog.items},catalog)
  const snapshot={id:revision,model,layout}
  const next={...state,previous:published,published:{...snapshot,asset,blend:keys[1]},draft:snapshot,job:null,incoming:null}
  const save=(snapshot,title)=>{
    const v=versionRecord(snapshot,'named',title)
    return db.prepare('INSERT OR IGNORE INTO draft_versions(id,kind,title,createdAt,revision,model,layout) VALUES(?,?,?,?,?,?,?)')
      .bind(v.id,v.kind,v.title,v.createdAt,v.revision,v.model,JSON.stringify(snapshot.layout))
  }
  await db.batch([
    save(draft,'v25 전환 전 초안'),save(snapshot,'리라지 v25 · 개별 가구'),
    db.prepare('INSERT INTO settings (name,value) VALUES (?,?)').bind(marker,revision),
    db.prepare('UPDATE world SET data=CASE WHEN version=? THEN ? ELSE NULL END,version=version+1 WHERE id=1').bind(version,JSON.stringify(next))
  ])
  return reply('published')
}
