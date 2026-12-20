import I from './icons.js'
import {review,login,logout,currentUser,requestApi,setupUrl} from './transport.js?v=3'
const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const stages=['Новые','Первый контакт','Консультация','Предоплата','Сопровождение','Закрыто'],codes=['new','contact','proposal','negotiation','won','lost'],roots=['Не уточнено','Есть','Нет'],countries={'Россия':'🇷🇺','США':'🇺🇸','Франция':'🇫🇷','Германия':'🇩🇪','Армения':'🇦🇲','Грузия':'🇬🇪','Канада':'🇨🇦','Италия':'🇮🇹','Испания':'🇪🇸','Великобритания':'🇬🇧','Казахстан':'🇰🇿','Беларусь':'🇧🇾','Украина':'🇺🇦'}
const date=d=>d?new Date(d+'T12:00:00').toLocaleDateString('ru',{day:'numeric',month:'short',year:'numeric'}):''
const today=(n=0)=>{let d=new Date();d.setDate(d.getDate()+n);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
const seed=()=>[
['Анна Мартиросян','Россия','Telegram',45000,0,'Уточнить документы',1],
['Давид Саркисян','США','Reddit',550,1,'Назначить звонок',0],
['Мария Петросян','Франция','Facebook',50000,2,'Проверить свидетельство',1],
['Артём Григорян','Германия','ВКонтакте',null,0,'Обсудить бюджет',0],
['Елена Акопян','Россия','Telegram',40000,3,'Подготовить договор',0],
['Марк Аветисян','Канада','Reddit',600,4,'Сверить перевод',1],
['София Меликян','Армения','Форум',45000,2,'Обсудить документы',0],
['Виктор Арутюнян','Грузия','Facebook',null,1,'Уточнить сроки',0],
['Лилия Манукян','Италия','Telegram',50000,0,'Уточнить запрос',0]
].map(([name,country,source,sum,status,next,fav],i)=>({id:String(i),name,country,source,sum:sum??'',currency:sum&&sum<1000?'$':'₽',status,next,fav:!!fav,due:today(Math.floor(i/2)),root:i%3?'Есть':'Не уточнено',notes:'',link:'',contact:'',history:[]}))
let data=seed(),live=false,page=location.hash==='#found'?3:0,filters={},expanded=false,busy=false,others=[],loading=false
const marker='[Триада] ',safe=u=>{try{let x=new URL(u);return /^https?:$/.test(x.protocol)&&!x.username&&!x.password?x.href:''}catch{return ''}}
function decode(l){
 let lines=String(l.notes||'').split('\n'),idx=lines.findIndex(x=>x.startsWith(marker))
 if(idx<0)return null
 try{
 const m=JSON.parse(lines[idx].slice(marker.length))
 if(!m||!Array.isArray(m.history)||m.history.some(h=>typeof h!=='string'))return null
 lines.splice(idx,1)
 return {id:l.id,name:l.name,country:String(m.country||''),source:String(m.source||''),sum:m.currency==='$'?m.sum:(l.value||m.sum===0?l.value:''),currency:m.currency==='$'?'$':'₽',root:m.root,fav:!!m.fav,contact:String(m.contact||''),link:safe(m.link),due:String(m.due||''),next:String(m.next||''),history:m.history,status:Math.max(0,codes.indexOf(l.stage)),notes:lines.join('\n').trim(),version:l.updatedAt}
 }catch{return null}
}
function encode(r){
 const {country,source,sum,currency,root,fav,contact,link,due,next,history}=r
 if(r.notes.trim().split('\n').some(x=>x.startsWith(marker)))throw Error('Строка «[Триада] » зарезервирована для полей карточки.')
 const notes=(r.notes.trim()+'\n'+marker+JSON.stringify({country,source,sum,currency,root,fav,contact,link,due,next,history})).trim()
 if(notes.length>10000)throw Error('Лимит CRM — 10 000 символов. Сократите заметки.')
 return {name:r.name,stage:codes[r.status],...(currency==='₽'?{value:Number(sum)}:{}),notes,...(r.version?{expectedUpdatedAt:r.version}:{title:'Гражданство Армении по происхождению',source:'manual'})}
}
async function api(path,body){
 let res=await requestApi('/api/leads'+path,body?{method:path?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'})
 if(res.status===401){clearFeed();live=false;data=seed();others=[];reset();render();dlg.close();throw Error('Сессия истекла. Войдите в Контур заново.')}
 if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'Ошибка CRM '+res.status)
 return res.json()
}
async function sync(){
 if(loading||busy)return
 loading=true
 try{
 const list=await api('')
 if(!Array.isArray(list))throw Error('Не удалось прочитать список CRM.')
 data=list.map(decode).filter(Boolean);others=list.filter(x=>!decode(x));live=true;reset();render();await refreshFeed()
 }finally{loading=false}
}
const heatNames={hot:'Горячий',warm:'Тёплый',cold:'Холодный'}
let feed={rows:[]},bucket='new',heat='',feedError='',generation=0,waiting=false
function clearFeed(){clearTimeout(pollId);scanning=false;scans=[];scanError="";generation++;feed={rows:[]};feedError='';bucket='new';heat='';waiting=false}
let scans=[],scanError='',scanning=false,pollId
const running=s=>s&&['queued','running'].includes(s.status)
const fmtTime=t=>new Date(t).toLocaleString('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'})
function scanUI(){
 const s=scans[0],r=s?.report||{}
 const names={queued:'В очереди',running:'Загрузка и анализ',ok:'Проверка завершена',partial:'Проверена часть источников',timeout:'Истекло время ожидания',error:'Ошибка поиска'}
 const label=scanning?'Запускаю…':running(s)?'Идёт поиск…':'Запустить ИИ-поиск'
 return `<div class="scan"><div class="actions"><button class="primary" data-do="scan" ${scanning||running(s)?'disabled':''}>${I.Search}${label}</button><button data-do="find">${I.Globe}Ссылки на площадки</button></div>
 <div role="status">${scanError?'<p class="err">'+esc(scanError)+'</p>':''}${s?`<b>${esc(names[s.status]||s.status)}</b> · ${fmtTime(s.started)} МСК`:''}
 ${scanning||running(s)?'<progress aria-label="Идёт поиск"></progress>':''}
 ${s&&r.sources?`<p>За 7 дней · ${+r.fresh||0} просмотрено · ${+r.checked||0} оценено моделью · ${+s.added} добавлено</p>${r.model==='error'?'<p class="err">Модель недоступна. Результат не сохранён.</p>':''}`:''}</div>
 <details><summary>Источники и журнал поиска</summary><p>Проверка открытых лент каждый час. Сначала отбор по ключевым словам, затем сравнение с примерами через GTE-small. Уровень интереса определяют правила. Повторный запуск в течение минуты показывает ту же проверку.</p>
 ${(r.sources||[]).map(x=>`<div class="scanline"><span>${esc(x.name)}</span><span>${esc(x.error||x.fresh+' из '+x.count+' за неделю')}</span></div>`).join('')}
 ${scans.map(x=>`<div class="scanline"><b>${fmtTime(x.started)} · ${x.started_by==='manual'?'Вручную':x.started_by==='hourly'?'По расписанию':'Проверка'}</b><span>${esc(names[x.status]||x.status)} · +${+x.added}</span></div>`).join('')}</details></div>`
}
async function loadScans(start=false){
 if(!live||scanning)return
 const gen=generation
 clearTimeout(pollId)
 scanning=true
 if(start){scanError='';bucket='new';heat='';drawFeed()}
 try{
 const list=await review('scans',start)
 if(gen!==generation)return
 const finished=running(scans[0])||start
 scans=list;scanError=''
 if(running(scans[0]))pollId=setTimeout(()=>loadScans(),3000)
 else if(finished&&!waiting)await refreshFeed(true)
 }catch(e){if(gen===generation)scanError=e.message}
 finally{if(gen===generation){scanning=false;drawFeed()}}
}

async function refreshFeed(skipLog=false){
 if(!live||waiting)return
 const g=generation
 waiting=true
 try{
  const fresh=await review()
  if(g!==generation)return
  feed=fresh;feedError='';if(!skipLog&&!scanning)await loadScans()
 }catch(e){if(g===generation){feedError=e.message;feed={rows:[]}}}
 finally{if(g===generation){waiting=false;drawFeed()}}
}
function drawFeed(){
 const count=feed.rows.filter(x=>x.state==='new').length
 const tab=document.querySelector('[data-tab="3"]')
 tab.querySelector('sup')?.remove()
 if(live&&count)tab.insertAdjacentHTML('beforeend','<sup>'+count+'</sup>')
 if(page!==3)return
 const rows=feed.rows.filter(x=>x.state===bucket&&(!heat||x.item.heat===heat)).sort((a,b)=>['hot','warm','cold'].indexOf(a.item.heat)-['hot','warm','cold'].indexOf(b.item.heat))
 const stamp=feed.checked?new Date(feed.checked).toLocaleString('ru',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'})+' МСК':'Нет данных'
 $('main').innerHTML=`<div class="hero"><div><h1>Найденные клиенты</h1><p>Поиск каждый час · Оценка по тексту обращения</p></div></div>
 <section class="panel inbox">${!live?`<div class="empty"><h2>Войдите в Контур</h2><p>Для запуска ИИ-поиска войдите как администратор. После одобрения карточка появится в общей базе.</p><button class="primary" data-do="account">Войти в Контур</button></div>`:`
 ${scanUI()}<div class="feedtools">${Object.entries({new:'На проверке',approved:'В CRM',hidden:'Архив'}).map(([k,v])=>`<button data-bucket="${k}" class="${bucket===k?'primary':''}">${v} · ${feed.rows.filter(x=>x.state===k).length}</button>`).join('')}<select id="degree" aria-label="Интерес"><option value="">Любой интерес</option>${Object.entries(heatNames).map(([k,v])=>`<option value="${k}" ${k===heat?'selected':''}>${v}</option>`).join('')}</select><button data-do="reloadFeed" aria-label="Обновить список">${I.RefreshCw}</button></div>
 <div class="feedstamp">${esc(feedError||(waiting?'Загрузка…':'Обновление базы · '+stamp))}${bucket!=='new'?' · Показаны находки за 30 дней':''}</div>
 ${rows.map(({id,url,item:j})=>`<article class="result"><div><span class="rank ${esc(j.heat)}">${esc(heatNames[j.heat])}</span> <small>${esc([new URL(safe(url)||location.origin).hostname,date(j.date),j.country,j.budget].filter(Boolean).join(' · '))}</small></div>
 <h2>${esc(j.title)}</h2><p>${esc(j.summary)}</p><p class="why">Причина отбора · ${esc(j.reason)}</p>
 ${j.reply?`<details><summary>Черновик ответа</summary><p>${esc(j.reply)}</p></details>`:''}
 <div class="actions"><a href="${esc(safe(url))}" target="_blank" rel="noopener noreferrer">${I.Link2} Открыть публикацию</a>
 ${bucket==='new'?`<button data-review="hide" data-key="${esc(id)}">В архив</button><button class="primary" data-review="confirm" data-key="${esc(id)}">В Контур CRM</button>`:bucket==='hidden'?`<button data-review="restore" data-key="${esc(id)}">Вернуть на проверку</button>`:''}</div></article>`).join('')||`<div class="empty">${feedError||waiting?'':bucket==='new'?'Новых запросов по этому фильтру пока нет.':'Здесь пока нет публикаций.'}</div>`}`}</section>`
 if($('#degree'))$('#degree').onchange=e=>{heat=e.target.value;drawFeed()}
}
async function manage(op,key){
 const row=feed.rows.find(x=>x.id===key)
 if(!row||!live)return
 if(op==='confirm'){
 modal('Перенести в Контур CRM?',`<p>${esc(row.item.title)}</p><p>Обращение станет доступно команде. Автору публикации ничего не отправится.</p><button type="button" class="primary" data-review="approve" data-key="${esc(key)}">Одобрить и перенести</button>`)
 return
 }
 busy=true
 try{
  await review(op,key)
  dlg.close()
  row.state=op==='hide'?'hidden':op==='restore'?'new':'approved'
  drawFeed()
 }finally{busy=false}
 if(op==='approve'){await sync();notice('Обращение в Контур CRM')}else await refreshFeed()
}
setInterval(()=>{if(live&&!busy&&!loading&&!dlg.open&&!document.hidden)refreshFeed()},300000)

const tabs=['Обращения','Воронка','Публикации','Найденные']
$('#desk').innerHTML=`<header><div class="wrap top"><div class="brand"><svg viewBox="0 0 42 32" width="40" height="32" fill="currentColor"><path d="M0 29 14 3h7L7 29Z"/><path d="M11 29 25 3h7L18 29Z" opacity=".77"/><path d="M22 29 31 12l10 17h-8l-2-4-2 4Z" opacity=".52"/></svg><span>Триада</span></div><nav>${tabs.map((t,i)=>`<button data-tab="${i}">${I[['Table2','Columns3','Link2','Search'][i]]}${t}</button>`).join('')}</nav><button class="account" data-do="account"></button></div></header><main class="wrap"></main><dialog></dialog><div id="toast" role="status"></div>`
const dlg=$('dialog')
function reset(){filters={};expanded=false}
function options(arr,val,first){return (first?'<option value="">'+first+'</option>':'')+arr.map(x=>`<option ${x===val?'selected':''}>${esc(x)}</option>`).join('')}
function render(){
 document.querySelectorAll('nav button').forEach((b,i)=>b.classList.toggle('active',i===page))
 $('.account').innerHTML=I.UserRound+'<span>'+(live?'Контур CRM':currentUser()?'Подключить CRM':'Войти в Контур')+'</span>'
 drawFeed();if(page===3)return
 $('main').innerHTML=`<div class="hero"><div><h1>${['База обращений','Воронка','Публикации'][page]}</h1><p>Гражданство Армении по происхождению ${live?"":"<small class=demotag>Демо</small>"}</p></div><button class="primary" data-do="add">${I.Plus}Добавить</button></div>
 <div class="pipeline">${stages.slice(0,5).map((s,i)=>`<button class="stage s${i} ${filters.stage===s?'active':''}" data-stage="${i}"><i>${I[['Inbox','MessagesSquare','UserRoundCheck','Wallet','BriefcaseBusiness'][i]]}</i><div><span>${s}</span><strong>${data.filter(r=>r.status===i).length}</strong></div></button>`).join('')}</div>
 <section class="panel"><div class="toolbar"><label class="search">${I.Search}<input type="search" placeholder="Поиск по обращениям" aria-label="Поиск" value="${esc(filters.q)}"></label><button data-do="filters" class="filters ${expanded||Object.keys(filters).some(k=>!['q','fav'].includes(k)&&filters[k])?'active':''}">${I.SlidersHorizontal}Фильтры</button><button data-do="star" class="star ${filters.fav?'active':''}">${I.Star}Приоритетные</button><button class="find" data-do="scan">${I.Search}ИИ-поиск</button></div>
 ${expanded?`<div class="filtergrid">${[['country','Страна',[...new Set(data.map(r=>r.country).filter(Boolean))].sort()],['root','Армянские корни',roots],['stage','Статус',stages],['currency','Валюта',['₽','$']]].map(([k,t,a])=>`<label>${t}<select data-filter="${k}">${options(a,filters[k],'Все')}</select></label>`).join('')}${['min','max'].map((k,i)=>`<label>Бюджет ${i?'до':'от'}<input type="number" min="0" data-filter="${k}" value="${esc(filters[k])}"></label>`).join('')}<button data-do="reset">Сбросить</button></div>`:''}
 <div id="results"></div><div class="foot"></div></section>`
 $('.search input').oninput=e=>{filters.q=e.target.value;results()}
 document.querySelectorAll('[data-filter]').forEach(el=>el.oninput=()=>{filters[el.dataset.filter]=el.value;results()})
 results()
}
const budget=r=>r.sum===''?'—':Number(r.sum).toLocaleString('ru')+' '+r.currency
const person=r=>`<div class="person"><span class="avatar a${data.indexOf(r)%6}">${esc(r.name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase())}</span><div><b>${esc(r.name)}</b><small>${esc(r.source||'Вручную')}</small></div></div>`
function results(){
 const f=filters,rows=data.filter(r=>(page!==2||r.link)&&(!f.fav||r.fav)&&(!f.stage||stages[r.status]===f.stage)&&['country','root','currency'].every(k=>!f[k]||r[k]===f[k])&&(!f.min||r.sum!==''&&+r.sum>=+f.min)&&(!f.max||r.sum!==''&&+r.sum<=+f.max)&&[r.name,r.contact,r.source,r.notes,r.next,r.country,r.link,...r.history].join(' ').toLowerCase().includes((f.q||'').trim().toLowerCase()))
 $('#results').innerHTML=!rows.length?`<div class="empty">${page===2?'Нет сохранённых публикаций. Добавьте ссылку в карточке обращения.':'Обращений не найдено.'}<button data-do="reset">Сбросить фильтры</button></div>`:page===1?`<div class="board">${stages.map((s,i)=>`<article><b class="badge s${i}">${s}</b>${rows.filter(r=>r.status===i).map(r=>`<button data-id="${esc(r.id)}">${person(r)}<span>${budget(r)} · ${esc(r.next||'Нет шага')}</span><small>${date(r.due)}</small></button>`).join('')}</article>`).join('')}</div>`:page===2?rows.map(r=>`<div class="pub"><button data-id="${esc(r.id)}">${person(r)}</button><a target="_blank" rel="noopener noreferrer" href="${esc(r.link)}">${esc(r.link)}</a></div>`).join(''):`<div class="tablebox"><table><thead><tr><th>Клиент</th><th>Страна</th><th>Бюджет</th><th>Статус</th><th>Следующий шаг</th><th></th></tr></thead><tbody>${rows.map(r=>`<tr tabindex="0" data-id="${esc(r.id)}"><td>${person(r)}</td><td><span class="country">${esc(countries[r.country]||'')} ${esc(r.country||'—')}</span></td><td>${budget(r)}</td><td><span class="badge s${r.status}">${r.status===0?'Новый':stages[r.status]}</span></td><td><div class="next"><span>${esc(r.next||'—')}</span><small>${date(r.due)}</small></div></td><td><button class="fav ${r.fav?'on':''}" data-fav="${esc(r.id)}" aria-label="Приоритет" aria-pressed="${r.fav}">${I.Star}</button></td></tr>`).join('')}</tbody></table></div>`
 $('.foot').innerHTML=`<span>Показано ${rows.length} из ${data.length}${live?'':' · Демо-данные'}</span><button data-do="${live?'refresh':'account'}">${live?'Обновить из CRM':'Войти в CRM'}</button>`
}
let timer
function notice(msg){if(dlg.open){$('.err').textContent=msg;return}$('#toast').textContent=msg;clearTimeout(timer);timer=setTimeout(()=>$('#toast').textContent='',4500)}
function modal(title,body,save){
 dlg.innerHTML=`<div class="dh"><h2>${esc(title)}</h2><button aria-label="Закрыть" data-do="close">${I.X}</button></div><form>${body}<div class="err" role="alert"></div>${save?`<button class="primary" type="submit">${save}</button>`:''}</form>`
 dlg.showModal();dlg.scrollTop=0
}
function account(){
 modal('Контур CRM',live?`<p>${esc(currentUser()?.email||'Сессия истекла')}</p><button type="button" data-do="import">Выбрать лид из CRM</button> <button type="button" data-do="logout">Выйти</button>`:`<p>Войдите с данными «Контур CRM» для GitHub Pages. Демо-карточки не попадут в базу.</p><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Пароль<input name="pass" type="password" autocomplete="current-password" required></label><a href="${setupUrl}" target="_blank" rel="noopener noreferrer">Настроить первый вход</a>`,live?'':'Войти')
 if(!live)$('dialog form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true
 try{const x=new FormData(e.target);await login(x.get('email'),x.get('pass'));await sync();dlg.close()}catch(err){notice(err.message)}finally{b.disabled=false}}
}
function find(){
 modal('Ссылки на площадки',`<p>Откройте поиск на площадке. Скопируйте ссылку на подходящую публикацию и добавьте её в карточку.</p><label>Поисковый запрос<input id="query" value="гражданство Армении по происхождению нужна помощь"></label><div class="links"></div><button type="button" data-do="add" class="primary">Добавить обращение</button>`)
 const update=()=>{const q=$('#query').value.trim(),g='https://www.google.com/search?q='
 $('.links').innerHTML=Object.entries({'Google':g+encodeURIComponent(q),'Telegram':g+encodeURIComponent('site:t.me '+q),'ВКонтакте':g+encodeURIComponent('site:vk.com '+q),'Reddit':'https://www.reddit.com/search/?sort=new&q='+encodeURIComponent(q),'Facebook':'https://www.facebook.com/search/posts/?q='+encodeURIComponent(q),'Форум Винского':g+encodeURIComponent('site:forum.awd.ru '+q)}).map(([k,u])=>`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${I.Globe}${k}</a>`).join('')}
 $('#query').oninput=update;update()
}
async function persist(r){
 if(busy||loading)throw Error('Дождитесь обновления.')
 busy=true
 try{
 if(r.link&&data.some(x=>x.id!==r.id&&x.link&&x.link.split('#')[0]===r.link.split('#')[0]))throw Error('Эта публикация уже сохранена в базе.')
 const body=encode(r)
 let item=live?decode(await api(r.id?'/'+encodeURIComponent(r.id):'',body)):{...r,id:r.id||crypto.randomUUID()}
 if(!item)throw Error('Проверьте сохранение в CRM и обновите список.')
 const idx=data.findIndex(x=>x.id===item.id)
 if(idx<0){data.unshift(item);reset();page=0}else data[idx]=item
 others=others.filter(x=>x.id!==item.id)
 dlg.close();render();notice(live?'Сохранено в Контур CRM':'Демо · Изменения действуют до перезагрузки')
 }finally{busy=false}
}
function edit(r={}){
 const field=(title,k,attrs='')=>`<label>${title}<input name="${k}" value="${esc(r[k])}" maxlength="${k==="link"?2048:500}" ${attrs}></label>`
 modal(r.id?r.name:'Новое обращение',`${live?'':'<p class="demo">Демо-режим до перезагрузки. <button data-do="account" type="button">Войти в CRM</button></p>'}
 <div class="grid">${field('Имя или псевдоним','name','required')}${field('Контакт','contact','placeholder="Телефон, email или ник"')}
 ${field('Страна','country','list="countries"')}<datalist id="countries">${options(Object.keys(countries))}</datalist>
 <label>Армянские корни<select name="root">${options(roots,r.root)}</select></label>
 <label>Бюджет<div class="money"><input name="sum" type="number" step="0.01" min="0" max="1000000000000" value="${esc(r.sum)}"><select aria-label="Валюта" name="currency">${options(['₽','$'],r.currency)}</select></div></label>
 <label>Статус<select name="status">${options(stages,stages[r.status])}</select></label>
 ${field('Площадка','source','placeholder="Telegram, Reddit…"')}${field('Ссылка на публикацию','link','type="url" placeholder="https://"')}
 ${field('Следующий шаг','next')}${field('Дата шага','due','type="date"')}</div>
 <small>Бюджет в долларах сохраняется в заметках. Сумма сделки в рублях при этом не меняется.</small>
 ${r.link?`<a target="_blank" rel="noopener noreferrer" href="${esc(r.link)}">Открыть публикацию</a>`:''}
 <label class="check"><input type="checkbox" name="fav" ${r.fav?'checked':''}>Приоритетное обращение</label>
 <label>Заметки<textarea name="notes" rows="3" maxlength="10000">${esc(r.notes)}</textarea></label>
 <label>История контактов<input name="entry" placeholder="Добавить результат звонка или переписки" maxlength="1200"></label>
 <div class="history">${(r.history||[]).map(h=>'<p>'+esc(h)+'</p>').join('')}</div>`,'Сохранить')
 $('dialog form').onsubmit=async e=>{e.preventDefault();let x=Object.fromEntries(new FormData(e.target));for(let k in x)x[k]=x[k].trim()
 if(!x.name)return notice('Укажите имя.')
 if(x.link&&!safe(x.link))return notice('Допустимы только ссылки http и https.')
 const status=stages.indexOf(x.status),history=[...(r.history||[])],stamp=new Date().toLocaleString('ru',{dateStyle:'short',timeStyle:'short'})
 if(status!==r.status||!r.history)history.unshift(stamp+' · '+x.status)
 if(x.entry)history.unshift(stamp+' · '+x.entry)
 try{await persist({...r,...x,source:x.source||(x.link?new URL(x.link).hostname:''),link:safe(x.link),status,history,sum:x.sum===''?'':+x.sum,fav:!!x.fav})}catch(err){notice(err.message)}}
}
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('tr[data-id]'))e.target.click()})
dlg.oncancel=e=>{if(busy||loading)e.preventDefault()}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button,[data-id]')
 if(!b||busy||loading||b.type==='submit'&&b.closest('form')&&!b.dataset.do)return
 const {tab,stage,do:action,id,fav}=b.dataset
 try{
 if(fav){let r=data.find(x=>x.id===fav);return await persist({...r,fav:!r.fav})}
 if(id)return edit(data.find(x=>x.id===id))
 if(b.dataset.review)return await manage(b.dataset.review,b.dataset.key)
 if(b.dataset.bucket){bucket=b.dataset.bucket;drawFeed();return}
 if(action==='reloadFeed')return await refreshFeed()
 if(tab!=null){page=+tab;reset();history.replaceState(null,'',location.pathname+(page===3?'#found':''));if(page===3)refreshFeed()}
 if(stage!=null){filters.stage=filters.stage===stages[stage]?'':stages[stage]}
 if(action==='filters')expanded=!expanded
 if(action==='reset')reset()
 if(action==='star')filters.fav=!filters.fav
 if(action==='add')return edit()
 if(action==='close')return dlg.close()
 if(action==='scan'){
 page=3;history.replaceState(null,'',location.pathname+'#found');render()
 if(!live){account();return}
 return await loadScans(true)
 }
 if(action==='find')return find()
 if(action==='account')return account()
 if(action==='refresh'){await sync();return notice('База обновлена')}
 if(action==='logout'){clearFeed();live=false;data=seed();others=[];reset();dlg.close();const done=logout();render();await done;return}
 if(action==='import'){
 modal('Лиды из Контура',others.length?`<p>Выберите существующую карточку. Сохранение добавит в неё поля «Триады». Сумма и стадия сделки общие для двух сайтов.</p><label>Лид<select name="lead">${others.map((l,i)=>`<option value="${i}">${esc(l.name)} · ${esc(l.title)}</option>`).join('')}</select></label>`:'<p>Нет других лидов.</p>',others.length?'Открыть':'')
 $('dialog form').onsubmit=e=>{e.preventDefault();let l=others[$('[name=lead]').value];edit({id:l.id,name:l.name,contact:l.phone||l.email,source:l.source,notes:l.notes||'',status:codes.indexOf(l.stage),sum:l.value||'',version:l.updatedAt})};return
 }
 render()
 }catch(err){notice(err.message)}
})
render()
if(currentUser())sync().catch(err=>notice(err.message))
