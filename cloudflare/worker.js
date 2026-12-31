const ALLOWED_ORIGINS = new Set(["https://jad3liagha.github.io"]);
const ITERATIONS = 100000;
const SESSION_HOURS = 12;
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {status, headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
const randomToken = (n=32) => { const a=new Uint8Array(n); crypto.getRandomValues(a); return b64(a); };
const sha = async (s) => b64(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
async function passwordHash(password,salt=randomToken(16)){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
 const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:unb64(salt),iterations:ITERATIONS},key,256);
 return "pbkdf2$"+ITERATIONS+"$"+salt+"$"+b64(bits);
}
async function verifyPassword(password,stored){
 try{const [kind,it,salt,expected]=stored.split("$");if(kind!=="pbkdf2"||Number(it)!==ITERATIONS)return false;const actual=await passwordHash(password,salt);const a=actual.split("$")[3],x=unb64(a),y=unb64(expected);if(x.length!==y.length)return false;let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;}catch{return false;}
}
const now=()=>new Date().toISOString();
const validEmail=s=>typeof s==="string"&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const validPassword=s=>typeof s==="string"&&s.length>=12&&s.length<=128;
async function audit(db,actor,action,type,id,details={}){await db.prepare("INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),actor,action,type,id,JSON.stringify(details),now()).run();}
async function getSession(request,db){
 const raw=request.headers.get("authorization")||"";const token=raw.startsWith("Bearer ")?raw.slice(7):"";
 if(token.length<30||token.length>200)return null;
 const row=await db.prepare("SELECT s.token_hash,s.admin_id,s.expires_at,u.email,u.role,u.status,u.is_owner FROM admin_sessions s JOIN admin_users u ON u.id=s.admin_id WHERE s.token_hash=? AND s.revoked_at IS NULL").bind(await sha(token)).first();
 if(!row||row.status!=="active"||Date.parse(row.expires_at)<=Date.now())return null;
 return {...row,token};
}
export default {async fetch(request,env){
 const url=new URL(request.url),origin=request.headers.get("Origin")||"";
 const cors={"access-control-allow-origin":ALLOWED_ORIGINS.has(origin)?origin:"https://jad3liagha.github.io","access-control-allow-methods":"GET, POST, PUT, DELETE, OPTIONS","access-control-allow-headers":"content-type, authorization, x-bootstrap-key","vary":"Origin"};
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(origin&&!ALLOWED_ORIGINS.has(origin))return json({ok:false,error:"origin_not_allowed"},403,cors);
 const db=env.DB;
 if(url.pathname==="/health"&&request.method==="GET"){try{const row=await db.prepare("SELECT 1 AS ok").first();return json({ok:row?.ok===1,service:"jad-portfolio-api",database:"connected"},200,cors)}catch{return json({ok:false,database:"unavailable"},503,cors)}}
 if(url.pathname==="/api/public/content"&&request.method==="GET"){
  try{const settings=await db.prepare("SELECT setting_key,value_json FROM site_settings WHERE setting_key IN ('profile','services')").all();const values={};for(const row of settings.results||[]){try{values[row.setting_key]=JSON.parse(row.value_json)}catch{values[row.setting_key]=null}}
   const result=await db.prepare("SELECT id,slug,title,summary,body_json,metadata_json,published_at FROM content_items WHERE content_type='project' AND status='published' ORDER BY COALESCE(published_at,updated_at) DESC LIMIT 100").all();
   const projects=(result.results||[]).map(row=>{let body={},meta={};try{body=JSON.parse(row.body_json||"{}")}catch{}try{meta=JSON.parse(row.metadata_json||"{}")}catch{}return {...body,id:row.id,slug:row.slug,title:row.title,description:row.summary,...meta}});
   return json({ok:true,profile:values.profile||{},services:values.services||{services:[]},works:projects,source:"cloudflare-d1"},200,cors)
  }catch{return json({ok:false,error:"database_query_failed"},500,cors)}
 }
 if(url.pathname==="/api/auth/bootstrap"&&request.method==="POST"){
  if(!env.BOOTSTRAP_KEY)return json({ok:false,error:"bootstrap_not_configured"},503,cors);
  const supplied=request.headers.get("x-bootstrap-key")||"";
  if(supplied.length<32||supplied!==env.BOOTSTRAP_KEY)return json({ok:false,error:"setup_key_invalid"},403,cors);
  let body;try{body=await request.json()}catch{return json({ok:false,error:"invalid_json"},400,cors)}
  const email=String(body.email||"").trim().toLowerCase(),password=body.password,display=String(body.displayName||"").trim();
  if(!validEmail(email)||!validPassword(password)||display.length<2||display.length>100)return json({ok:false,error:"invalid_input",hint:"Use a valid email, a password of at least 12 characters, and a display name."},400,cors);
  let stage="count_users";try{const count=await db.prepare("SELECT COUNT(*) AS n FROM admin_users").first();if(Number(count?.n)!==0)return json({ok:false,error:"owner_already_exists"},409,cors);
   stage="hash_password";const id=crypto.randomUUID(),time=now(),hash=await passwordHash(password);
   stage="insert_admin_user";await db.prepare("INSERT INTO admin_users (id,email,password_hash,role,status,is_owner,created_at,updated_at,password_changed_at) VALUES (?,?,?,'owner','active',1,?,?,?)").bind(id,email,hash,time,time,time).run();
   stage="insert_owner_profile";await db.prepare("INSERT INTO owner_profile (id,admin_id,display_name,public_email,updated_at) VALUES (1,?,?,?,?)").bind(id,display,email,time).run();
   stage="write_audit_log";await audit(db,id,"owner_bootstrap","admin_user",id,{email});
   return json({ok:true,message:"owner_created"},201,cors);
  }catch(e){console.error("owner_bootstrap_failed",{stage,errorName:String(e?.name||"Error"),error:String(e?.message||e).slice(0,180)});return json({ok:false,error:"bootstrap_failed",stage,reason:String(e?.message||"unknown_error").slice(0,120),errorName:String(e?.name||"Error")},500,cors)}
 }
 if(url.pathname==="/api/auth/login"&&request.method==="POST"){
  let body;try{body=await request.json()}catch{return json({ok:false,error:"invalid_json"},400,cors)}
  const email=String(body.email||"").trim().toLowerCase(),password=body.password;
  if(!validEmail(email)||typeof password!=="string"||password.length>128)return json({ok:false,error:"invalid_credentials"},401,cors);
  try{
   const ip=request.headers.get("CF-Connecting-IP")||"unknown";
   const rateKey=await sha("login:"+email+"|"+ip);
   const rate=await db.prepare("SELECT attempts,window_started_at,locked_until FROM login_rate_limits WHERE bucket_key=?").bind(rateKey).first();
   const current=Date.now(),windowStart=rate?Date.parse(rate.window_started_at):0,lockedUntil=rate?.locked_until?Date.parse(rate.locked_until):0;
   if(lockedUntil>current)return json({ok:false,error:"too_many_attempts",retryAfterSeconds:Math.ceil((lockedUntil-current)/1000)},429,cors);
   const user=await db.prepare("SELECT id,email,password_hash,role,status,is_owner FROM admin_users WHERE email=?").bind(email).first();
   if(!user||user.status!=="active"||!await verifyPassword(password,user.password_hash)){
    const inWindow=rate&&current-windowStart<900000,attempts=inWindow?Number(rate.attempts)+1:1,started=inWindow?rate.window_started_at:now(),lock=attempts>=5?new Date(current+900000).toISOString():null;
    await db.prepare("INSERT INTO login_rate_limits (bucket_key,attempts,window_started_at,locked_until,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(bucket_key) DO UPDATE SET attempts=excluded.attempts,window_started_at=excluded.window_started_at,locked_until=excluded.locked_until,updated_at=excluded.updated_at").bind(rateKey,attempts,started,lock,now()).run();
    return json({ok:false,error:lock?"too_many_attempts":"invalid_credentials",...(lock?{retryAfterSeconds:900}:{})},lock?429:401,cors);
   }
   await db.prepare("DELETE FROM login_rate_limits WHERE bucket_key=?").bind(rateKey).run();
   const token=randomToken(32),created=now(),expires=new Date(Date.now()+SESSION_HOURS*3600000).toISOString();
   await db.prepare("INSERT INTO admin_sessions (token_hash,admin_id,created_at,expires_at,user_agent) VALUES (?,?,?,?,?)").bind(await sha(token),user.id,created,expires,(request.headers.get("user-agent")||"").slice(0,250)).run();
   await db.prepare("UPDATE admin_users SET last_login_at=?,updated_at=? WHERE id=?").bind(created,created,user.id).run();
   await audit(db,user.id,"login","admin_session",await sha(token),{});
   return json({ok:true,token,expiresAt:expires,user:{id:user.id,email:user.email,role:user.role,isOwner:!!user.is_owner}},200,cors);
  }catch{return json({ok:false,error:"login_failed"},500,cors)}
 }
 if(url.pathname==="/api/auth/me"&&request.method==="GET"){
  try{const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);return json({ok:true,user:{id:s.admin_id,email:s.email,role:s.role,isOwner:!!s.is_owner},expiresAt:s.expires_at},200,cors)}catch{return json({ok:false,error:"auth_failed"},500,cors)}
 }
 if(url.pathname==="/api/auth/logout"&&request.method==="POST"){
  try{const s=await getSession(request,db);if(s){await db.prepare("UPDATE admin_sessions SET revoked_at=? WHERE token_hash=?").bind(now(),s.token_hash).run();await audit(db,s.admin_id,"logout","admin_session",s.token_hash,{})}return json({ok:true},200,cors)}catch{return json({ok:false,error:"logout_failed"},500,cors)}
 }

 if(url.pathname==="/api/admin/settings"&&request.method==="GET"){try{const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);const rows=await db.prepare("SELECT setting_key,value_json FROM site_settings WHERE setting_key IN ('profile','services')").all();const settings={};for(const r of rows.results||[]){try{settings[r.setting_key]=JSON.parse(r.value_json)}catch{}}return json({ok:true,settings},200,cors)}catch{return json({ok:false,error:"settings_read_failed"},500,cors)}}
 if(url.pathname==="/api/admin/settings"&&request.method==="PUT"){
  let stage="authorize";
  try{
   const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);
   if(!["owner","admin"].includes(s.role))return json({ok:false,error:"forbidden"},403,cors);
   stage="validate";
   const b=await request.json(),k=String(b.key||"");
   if(!["profile","services"].includes(k)||!b.value||typeof b.value!=="object"||Array.isArray(b.value))return json({ok:false,error:"invalid_input"},400,cors);
   if(k==="services"&&(!Array.isArray(b.value.services)||b.value.services.length>30))return json({ok:false,error:"invalid_services"},400,cors);
   if(k==="profile"){
    const name=String(b.value.name||"").trim(),email=String(b.value.email||"").trim().toLowerCase();
    if(name.length<2||name.length>100||!validEmail(email))return json({ok:false,error:"invalid_profile"},400,cors);
   }
   stage="save";
   const t=now(),statements=[db.prepare("INSERT INTO site_settings (setting_key,value_json,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_by=excluded.updated_by,updated_at=excluded.updated_at").bind(k,JSON.stringify(b.value),s.admin_id,t)];
   if(k==="profile"&&Number(s.is_owner)===1)statements.push(db.prepare("UPDATE owner_profile SET display_name=?,public_email=?,bio=?,updated_at=? WHERE admin_id=?").bind(String(b.value.name).trim(),String(b.value.email).trim().toLowerCase(),String(b.value.bio||""),t,s.admin_id));
   statements.push(db.prepare("INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),s.admin_id,"update_setting",k,k,"{}",t));
   await db.batch(statements);
   return json({ok:true},200,cors);
  }catch(e){console.error("settings_save_error",{stage,reason:String(e?.message||e).slice(0,150)});return json({ok:false,error:"settings_save_failed",stage,reason:String(e?.message||"unknown_error").slice(0,150)},500,cors)}
 }
 if(url.pathname==="/api/admin/projects"&&request.method==="GET"){try{const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);const q=await db.prepare("SELECT id,slug,title,summary,body_json,status,published_at,updated_at FROM content_items WHERE content_type='project' ORDER BY updated_at DESC LIMIT 200").all();return json({ok:true,projects:(q.results||[]).map(r=>{let b={};try{b=JSON.parse(r.body_json||'{}')}catch{}return {...r,...b}})},200,cors)}catch{return json({ok:false,error:"projects_read_failed"},500,cors)}}
 if(url.pathname==="/api/admin/projects"&&request.method==="POST"){
  try{
   const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);
   const b=await request.json(),slug=String(b.slug||"").trim().toLowerCase(),title=String(b.title||"").trim(),summary=String(b.summary||"").trim(),image=String(b.image||"").trim(),status=b.status==="published"?"published":"draft";
   if(s.role==="editor"&&status==="published")return json({ok:false,error:"editor_cannot_publish"},403,cors);
   if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||!title||title.length>180||summary.length>6000)return json({ok:false,error:"invalid_project"},400,cors);
   if(image){let u;try{u=new URL(image)}catch{return json({ok:false,error:"invalid_project_image"},400,cors)}if(!["https:","http:"].includes(u.protocol))return json({ok:false,error:"invalid_project_image"},400,cors)}
   const id=crypto.randomUUID(),t=now(),body={description:summary,image,category:String(b.category||"").trim().slice(0,100),year:String(b.year||"").trim().slice(0,4),client:String(b.client||"").trim().slice(0,160),role:String(b.role||"").trim().slice(0,160),case_study:String(b.case_study||"").trim().slice(0,10000),link:String(b.link||"").trim().slice(0,2000),featured:!!b.featured};
   if(body.link){let u;try{u=new URL(body.link)}catch{return json({ok:false,error:"invalid_project_link"},400,cors)}if(!["https:","http:"].includes(u.protocol))return json({ok:false,error:"invalid_project_link"},400,cors)}
   await db.prepare("INSERT INTO content_items (id,content_type,slug,title,summary,body_json,metadata_json,status,published_at,created_by,updated_by,created_at,updated_at) VALUES (?,'project',?,?,?,?,'{}',?,?,?,?,?,?)").bind(id,slug,title,summary,JSON.stringify(body),status,status==="published"?t:null,s.admin_id,s.admin_id,t,t).run();
   await audit(db,s.admin_id,"create_project","project",id,{status});
   return json({ok:true,id},201,cors);
  }catch(e){const reason=String(e?.message||"");if(/unique|constraint/i.test(reason))return json({ok:false,error:"project_slug_exists"},409,cors);console.error("project_create_failed",reason.slice(0,160));return json({ok:false,error:"project_create_failed"},500,cors)}
 }
 const pm=url.pathname.match(/^\/api\/admin\/projects\/([0-9a-f-]{36})$/i);
 if(pm&&request.method==="PUT"){
  try{
   const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);
   const b=await request.json(),slug=String(b.slug||"").trim().toLowerCase(),title=String(b.title||"").trim(),summary=String(b.summary||"").trim(),image=String(b.image||"").trim(),status=b.status==="published"?"published":"draft",t=now();
   if(s.role==="editor"&&status==="published")return json({ok:false,error:"editor_cannot_publish"},403,cors);
   if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||!title||title.length>180||summary.length>6000)return json({ok:false,error:"invalid_project"},400,cors);
   if(image){let u;try{u=new URL(image)}catch{return json({ok:false,error:"invalid_project_image"},400,cors)}if(!["https:","http:"].includes(u.protocol))return json({ok:false,error:"invalid_project_image"},400,cors)}
   const current=await db.prepare("SELECT body_json FROM content_items WHERE id=? AND content_type='project'").bind(pm[1]).first();
   if(!current)return json({ok:false,error:"project_not_found"},404,cors);
   let body={};try{body=JSON.parse(current.body_json||"{}")}catch{}
   body={...body,description:summary,image};
   await db.prepare("UPDATE content_items SET slug=?,title=?,summary=?,body_json=?,status=?,published_at=?,updated_by=?,updated_at=? WHERE id=? AND content_type='project'").bind(slug,title,summary,JSON.stringify(body),status,status==="published"?t:null,s.admin_id,t,pm[1]).run();
   await audit(db,s.admin_id,"update_project","project",pm[1],{status});
   return json({ok:true},200,cors);
  }catch(e){const reason=String(e?.message||"");if(/unique|constraint/i.test(reason))return json({ok:false,error:"project_slug_exists"},409,cors);console.error("project_update_failed",reason.slice(0,160));return json({ok:false,error:"project_update_failed"},500,cors)}
 }
 if(pm&&request.method==="DELETE"){try{const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);if(!["owner","admin"].includes(s.role))return json({ok:false,error:"forbidden"},403,cors);await db.prepare("DELETE FROM content_items WHERE id=? AND content_type='project'").bind(pm[1]).run();await audit(db,s.admin_id,"delete_project","project",pm[1],{});return json({ok:true},200,cors)}catch{return json({ok:false,error:"project_delete_failed"},500,cors)}}


 if(url.pathname==="/api/admin/media/upload"&&request.method==="POST"){
  let stage="authorize",contentSha="",uploadedPath="",uploadedUrl="";
  try{
   const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);
   if(!env.GITHUB_CONTENT_TOKEN)return json({ok:false,error:"upload_storage_not_configured"},503,cors);
   stage="read_payload";
   const b=await request.json(),filename=String(b.filename||"image").trim().slice(0,120),mime=String(b.mimeType||""),alt=String(b.alt||"").trim(),data=String(b.data||"");
   const extMap={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
   if(!extMap[mime]||alt.length>300||data.length>7000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return json({ok:false,error:"invalid_upload"},400,cors);
   stage="validate_image";
   const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
   if(bytes.length>5*1024*1024)return json({ok:false,error:"file_too_large"},413,cors);
   const jpeg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
   const png=bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
   const webp=bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
   if(!((mime==="image/jpeg"&&jpeg)||(mime==="image/png"&&png)||(mime==="image/webp"&&webp)))return json({ok:false,error:"invalid_image_content"},415,cors);
   const id=crypto.randomUUID(),path="uploads/media/"+id+"."+extMap[mime],publicUrl="https://jad3liagha.github.io/"+path;
   uploadedPath=path;uploadedUrl=publicUrl;
   stage="github_upload";
   const gh=await fetch("https://api.github.com/repos/jad3liagha/jad3liagha.github.io/contents/"+path,{method:"PUT",headers:{"authorization":"Bearer "+env.GITHUB_CONTENT_TOKEN,"accept":"application/vnd.github+json","content-type":"application/json","x-github-api-version":"2022-11-28","user-agent":"JadPortfolioMediaManager"},body:JSON.stringify({message:"Upload portfolio media",content:data,branch:"main"})});
   if(!gh.ok){const detail=(await gh.text()).slice(0,180);console.error("github_media_upload_failed",gh.status,detail);return json({ok:false,error:"github_upload_failed",upstreamStatus:gh.status,detail},502,cors)}
   let ghData={};try{ghData=await gh.json()}catch{}
   contentSha=String(ghData?.content?.sha||"");
   stage="save_metadata";
   const time=now(),insert=db.prepare("INSERT INTO media_assets (id,filename,mime_type,size_bytes,storage_provider,storage_path,public_url,alt_text,uploaded_by,created_at) VALUES (?,?,?,?,'github',?,?,?,?,?)").bind(id,filename,mime,bytes.length,path,publicUrl,alt,s.admin_id,time);
   const auditInsert=db.prepare("INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),s.admin_id,"upload_media","media_asset",id,JSON.stringify({mime,size:bytes.length}),time);
   try{await db.batch([insert,auditInsert])}catch(saveError){
    stage="rollback_github_file";
    if(contentSha){const rollback=await fetch("https://api.github.com/repos/jad3liagha/jad3liagha.github.io/contents/"+path,{method:"DELETE",headers:{"authorization":"Bearer "+env.GITHUB_CONTENT_TOKEN,"accept":"application/vnd.github+json","content-type":"application/json","x-github-api-version":"2022-11-28","user-agent":"JadPortfolioMediaManager"},body:JSON.stringify({message:"Rollback failed media metadata save",sha:contentSha,branch:"main"})});if(!rollback.ok)console.error("github_media_rollback_failed",rollback.status)}
    throw saveError;
   }
   return json({ok:true,id,url:publicUrl},201,cors);
  }catch(e){const reason=String(e?.message||e||"unknown_error").slice(0,160);console.error("media_upload_error",{stage,errorName:String(e?.name||"Error"),reason,path:uploadedPath});return json({ok:false,error:"media_upload_failed",stage,reason,errorName:String(e?.name||"Error")},500,cors)}
 }
 if(url.pathname==="/api/admin/media"&&request.method==="GET"){try{const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);const q=await db.prepare("SELECT id,filename,mime_type,size_bytes,public_url,alt_text,created_at FROM media_assets ORDER BY created_at DESC LIMIT 300").all();return json({ok:true,media:q.results||[]},200,cors)}catch{return json({ok:false,error:"media_read_failed"},500,cors)}}
 if(url.pathname==="/api/admin/media"&&request.method==="POST"){try{const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);const b=await request.json(),urlValue=String(b.url||"").trim(),alt=String(b.alt||"").trim(),filename=String(b.filename||"صورة خارجية").trim().slice(0,180);let u;try{u=new URL(urlValue)}catch{return json({ok:false,error:"invalid_url"},400,cors)}if(!["https:","http:"].includes(u.protocol)||urlValue.length>2000||alt.length>300)return json({ok:false,error:"invalid_media"},400,cors);const id=crypto.randomUUID(),time=now();await db.prepare("INSERT INTO media_assets (id,filename,mime_type,size_bytes,storage_provider,storage_path,public_url,alt_text,uploaded_by,created_at) VALUES (?,?, 'external/url',0,'github','external',?,?,?,?)").bind(id,filename,urlValue,alt,s.admin_id,time).run();await audit(db,s.admin_id,"add_media_url","media_asset",id,{});return json({ok:true,id},201,cors)}catch(e){return json({ok:false,error:String(e?.message||"media_create_failed").slice(0,120)},500,cors)}}
 const mm=url.pathname.match(/^\/api\/admin\/media\/([0-9a-f-]{36})$/i);
 if(mm&&request.method==="DELETE"){
  try{
   const s=await getSession(request,db);if(!s)return json({ok:false,error:"unauthorized"},401,cors);
   if(!["owner","admin"].includes(s.role))return json({ok:false,error:"forbidden"},403,cors);
   const media=await db.prepare("SELECT id,storage_path,public_url FROM media_assets WHERE id=?").bind(mm[1]).first();
   if(!media)return json({ok:false,error:"media_not_found"},404,cors);
   const path=String(media.storage_path||"");
   if(path.startsWith("uploads/media/")){
    if(!env.GITHUB_CONTENT_TOKEN)return json({ok:false,error:"upload_storage_not_configured"},503,cors);
    const remoteUrl="https://api.github.com/repos/jad3liagha/jad3liagha.github.io/contents/"+path+"?ref=main";
    const headers={"authorization":"Bearer "+env.GITHUB_CONTENT_TOKEN,"accept":"application/vnd.github+json","x-github-api-version":"2022-11-28","user-agent":"JadPortfolioMediaManager"};
    const lookup=await fetch(remoteUrl,{headers});
    if(lookup.ok){
     const remote=await lookup.json();
     const removed=await fetch(remoteUrl.split("?")[0],{method:"DELETE",headers:{...headers,"content-type":"application/json"},body:JSON.stringify({message:"Delete portfolio media",sha:remote.sha,branch:"main"})});
     if(!removed.ok){const detail=(await removed.text()).slice(0,160);console.error("github_media_delete_failed",removed.status,detail);return json({ok:false,error:"github_delete_failed",upstreamStatus:removed.status},502,cors)}
    }else if(lookup.status!==404){return json({ok:false,error:"github_lookup_failed",upstreamStatus:lookup.status},502,cors)}
   }
   const t=now(),statements=[db.prepare("DELETE FROM media_assets WHERE id=?").bind(mm[1]),db.prepare("INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),s.admin_id,"delete_media","media_asset",mm[1],"{}",t)];
   await db.batch(statements);
   return json({ok:true},200,cors);
  }catch(e){console.error("media_delete_failed",String(e?.message||e).slice(0,150));return json({ok:false,error:"media_delete_failed"},500,cors)}
 }
 return json({ok:false,error:"not_found"},404,cors);
}};