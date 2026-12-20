async function rpc(ticket:string,result:any=null){
 const k=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
 const r=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/triada_worker',{method:'POST',headers:{apikey:k,Authorization:'Bearer '+k,'Content-Type':'application/json'},body:JSON.stringify({ticket,result})})
 if(!r.ok)throw Error('rpc '+r.status)
 return (await r.json())===true
}
Deno.serve(async(req)=>{
 if(req.method!=='POST')return new Response('POST',{status:405})
 const {ticket}=await req.json().catch(()=>({}))
 if(typeof ticket!=='string'||!/^[-0-9a-f]{36}$/.test(ticket)||!await rpc(ticket))return new Response('Denied',{status:403})
 try{const report=await scan();if(!await rpc(ticket,report))throw Error('save');return Response.json(report.sources)}
 catch{await rpc(ticket,{status:'error',sources:[],items:[]});return new Response('scan failed',{status:500})}
})
const URLS={"Правовед":"https://pravoved.ru/questions/migration-law/","FL.ru":"https://www.fl.ru/rss/all.xml","Telegram · Ковчег":"https://t.me/s/ArkHelps?q=гражданство","Telegram · Армения":"https://t.me/s/am_banking_and_residency?q=гражданство","Telegram · Репатриация":"https://t.me/s/repatriationcenter?q=гражданство","Stack · Expats":"https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=creation&q=armenian%20citizenship&site=expatriates&filter=withbody","Stack · Travel":"https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=creation&q=armenia&site=travel&filter=withbody"}

const clean=(s:string)=>s.replace(/<!\[CDATA\[|\]\]>/g,'').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|quot|#\d+);/g,' ').replace(/\s+/g,' ').trim()
function parse(name:string,s:string){
 if(name==='Правовед')return [...s.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map(([,b])=>({text:clean(b.split('<time')[0]),url:'https://pravoved.ru'+(b.match(/href="(\/question\/\d+\/)"/)?.[1]||''),date:b.match(/datetime="([^"]+)"/i)?.[1]}))
 if(name.startsWith('Telegram'))return s.split('data-post="').slice(1).map(b=>({url:'https://t.me/'+b.split('"')[0],date:b.match(/datetime="([^"]+)"/i)?.[1],text:clean(b.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]||'')}))
 if(name==='FL.ru')return s.split('<item>').slice(1).map(b=>({url:clean(b.match(/<link>(.*?)<\/link>/)?.[1]||''),text:clean(b.split('</description>')[0]),date:b.match(/<pubDate>(.*?)<\/pubDate>/i)?.[1]}))
 const json=JSON.parse(s)
 if(!Array.isArray(json.items))throw Error()
 return json.items.map((b:any)=>({url:b.link,date:b.creation_date*1000,text:clean(b.title+' '+(b.body||''))}))
}
async function source([name,url]:string[]){
 try{
 const r=await fetch(url,{signal:AbortSignal.timeout(10500)})
 if(!r.ok)return {name,error:'HTTP '+r.status,rows:[],count:0}
 const buf=await r.arrayBuffer()
 let s=new TextDecoder().decode(buf)
 if(/encoding=["']windows-1251/i.test(s.slice(0,160)))s=new TextDecoder('windows-1251').decode(buf)
 const all=parse(name,s)
 const valid=all.filter((x:any)=>x.text&&/^https:\/\/[^/]+\/.+/.test(x.url)&&Number.isFinite(+new Date(x.date)))
 if(!valid.length&&(!name.startsWith('Stack')||all.length))return {name,error:'Не распознан формат',rows:[],count:0}
 const rows=valid.filter((x:any)=>Date.now()-new Date(x.date).getTime()<=604800000&&new Date(x.date).getTime()<=Date.now())
 return {name,count:valid.length,rows,error:''}
 }catch{return {name,error:'Ошибка загрузки или формата',rows:[],count:0}}
}
const types=['I am looking for a lawyer to help apply for Armenian citizenship by descent','Which documents do I need to prove ancestry for Armenian citizenship?','We offer professional immigration services. News and advertisements.']
const dot=(a:number[],b:number[])=>a.reduce((n,x,i)=>n+x*b[i],0)
function candidate(x:any){
 const t=x.text.toLowerCase()
 if(!/армени|армян|armenian|armenia|arméni/.test(t)||!/гражданств|паспорт|citizenship|nationalit|passport|citoyennet/.test(t)||!/корн|происхожден|родител|бабуш|дедуш|прадед|армянин|армянк|отец|отцу|матер|национальност|descent|ancestr|ethnic|grandparent|father|mother|filiation|origine/.test(t))return null
 if(/предлагаем|поможем|оказываем|подпишитесь|наши услуги|наши юристы|we offer|our services|we can help|вопрос решен|вопрос решён|уже получил паспорт/.test(t))return null
 const lawyer=/юрист|адвокат|специалист|под ключ|сопровожден|lawyer|attorney|professional|avocat/.test(t)
 const pay=/готов[аы]? (?:за)?плат|оплачу|бюджет|стоимост|сколько стоит|оплат[ау]|budget|fee|willing to pay|how much|tarif/.test(t)
 const ask=/ищу|нуж[наое]|подскаж|посовет|порекоменду|помог|как |можно ли|кто |требуется|\?|looking for|recommend|need|help|cherche|besoin/.test(t)
 if(!ask)return null
 const eng=/citizenship|passport/.test(t)
 const input=eng?t.slice(0,700):'Armenian citizenship by descent '+(lawyer?'looking for lawyer ':'')+(pay?'fees ':'')+(/документ|свидетельств|справк|document/.test(t)?'documents to prove ancestry ':'')+'need help?'
 return {x,t,lawyer,pay,eng,input}
}
async function scan(){
 const batches=await Promise.all(Object.entries(URLS).map(source))
 const sources=batches.map(({name,error,count,rows})=>({name,error,count,fresh:rows.length}))
 const all=[...new Map(batches.flatMap(b=>b.rows).map((x:any)=>[x.url,x])).values()]
 const candidates=all.map(candidate).filter(Boolean)
 const items:any[]=[]
 let model='gte-small',checked=0
 try{
 const session=new Supabase.ai.Session('gte-small')
 const vector=async(text:string)=>{const v=await session.run(text,{mean_pool:true,normalize:true});if(v.length!==384||!Number.isFinite(v[0]))throw Error();return v}
 const refs=[]
 for(const t of types)refs.push(await vector(t))
 for(const c of candidates.slice(0,20)){
 if(!c)continue
 const {x,t,lawyer,pay,eng,input}=c
 const v=await vector(input)
 const scores=refs.map(r=>dot(r,v))
 checked++
 if(scores[2]>=Math.max(scores[0],scores[1]))continue
 const heat=lawyer&&pay?'hot':lawyer||pay?'warm':'cold'
 const title=lawyer?'Поиск специалиста':pay?'Стоимость сопровождения':'Вопрос о документах'
 const excerpt=x.text.replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|@\S+|\+?\d[\d\s()-]{6,}\d/g,'…').replace(/\[Триада\]/g,'').slice(0,340)
 const urgent=/срочн|urgent|asap/.test(t)
 items.push({url:x.url.split('#')[0],date:new Date(x.date).toISOString().slice(0,10),title,heat,summary:excerpt,reason:(lawyer?'Упомянут специалист. ':'')+(pay?'Есть вопрос об оплате или цене. ':'')+(urgent?'Указана срочность. ':'')+(heat==='cold'?'Общий вопрос. ':'')+'Проверьте контекст и актуальность.',country:'',budget:'',reply:eng?'Hello, is your question about Armenian citizenship still open? I can help review your documents.':'Здравствуйте! Ваш вопрос о гражданстве Армении ещё актуален? Могу помочь разобраться с документами.'})
 }
 }catch{model='error'}
 const status=model==='error'||sources.every(s=>s.error)?'error':sources.some(s=>s.error)||candidates.length>20?'partial':'ok'
 return {status,model,checked,shortlist:candidates.length,fresh:all.length,items,sources}
}