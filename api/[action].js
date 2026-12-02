import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createApp,seedOutlet} from '../app.mjs';
const seed=JSON.parse(readFileSync(new URL('../menu.json',import.meta.url),'utf8'));
async function db(path,method='GET',body,prefer='return=minimal'){
  const key=process.env.SUPABASE_SECRET_KEY;
  const headers={apikey:key,'Content-Type':'application/json',Prefer:prefer};
  if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
  const res=await fetch(process.env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/'+path,{method,headers,body:body&&JSON.stringify(body)});
  if(!res.ok)throw new Error('Database request failed ('+res.status+')');
  const raw=await res.text();
  return raw?JSON.parse(raw):null;
}
const sessions={
 async set(token,username){await db('campus_sessions','POST',{token,username,expires:Date.now()+86400000});},
 async get(token){
   if(!token||!/^[-\da-f]{36}$/i.test(token))return;
   const rows=await db('campus_sessions?select=username&token=eq.'+token+'&expires=gt.'+Date.now());
   return rows[0]?.username;
 },
 async delete(token){await db('campus_sessions?token=eq.'+encodeURIComponent(token),'DELETE');}
};
const store={
 async load(){
   const [row]=await db('campus_state?id=eq.1&select=version,payload');
   const value=row?JSON.parse(row.payload):{catalogVersion:6,menu:seed.flatMap(seedOutlet),orders:[]};
   return {value,async save(next){
     const payload=JSON.stringify(next);
     const changed=row
       ? await db('campus_state?select=id&id=eq.1&version=eq.'+row.version,'PATCH',{version:row.version+1,payload},'return=representation')
       : await db('campus_state?select=id&on_conflict=id','POST',{id:1,version:1,payload},'resolution=ignore-duplicates,return=representation');
     if(!changed?.length)throw Object.assign(new Error('Another order changed. Please try again.'),{status:409});
   }};
 }
};
function send(res,status,data){
 res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));
}
export default async function handler(req,res){
 try{
  if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SECRET_KEY||!process.env.DEMO_PASSWORD)return send(res,503,{error:'Configure the database and demo password in Vercel.'});
  const route=createApp({geminiKey:process.env.GEMINI_API_KEY,geminiModel:process.env.GEMINI_MODEL,seed,send,sessions,store,password:process.env.DEMO_PASSWORD,randomUUID});
  const input={url:req.url,method:req.method,headers:req.headers,async *[Symbol.asyncIterator](){
    if(req.body!==undefined){yield typeof req.body==='string'||Buffer.isBuffer(req.body)?req.body:JSON.stringify(req.body);}
    else{for await(const chunk of req)yield chunk;}
  }};
  await route(input,res);
 }catch(error){send(res,error.status||500,{error:error.status?error.message:'Could not complete the request. Check database configuration and availability.'});}
}
