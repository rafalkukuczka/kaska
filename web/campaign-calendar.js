const campaignCalendars=new Map();
const calendarPolandDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'});
const calendarKinds={completed:'Wykonano',scheduled:'Najwcześniejszy termin',ready:'Gotowe teraz',dependent:'Po poprzednim kroku',
 estimate:'Termin orientacyjny',sending:'Wysyłanie',uncertain:'Status wysyłki niepotwierdzony',unscheduled:'Do wykonania bez ustalonej godziny'};

function campaignCalendarToday(){
 const parts=Object.fromEntries(calendarPolandDate.formatToParts(Date.now()).map(part=>[part.type,part.value]));
 return `${parts.year}-${parts.month}-${parts.day}`;
}
function calendarCivilDate(day){return new Date(day+'T00:00:00Z')}
function calendarDateKey(date){return date.toISOString().slice(0,10)}
function campaignCalendar(){
 const key=`${state.seller_project.id}:${simulationEpoch}`;
 if(!campaignCalendars.has(key))campaignCalendars.set(key,{key,campaignIds:null,day:campaignCalendarToday(),page:1,data:null,query:''});
 return campaignCalendars.get(key);
}
function calendarFormatter(options){return new Intl.DateTimeFormat(uiLanguage==='en'?'en-GB':'pl-PL',options)}
function calendarChannel(channel){return sequenceChannels[channel]||sequenceChannels.email}
function calendarChannelBadge(channel){
 const info=calendarChannel(channel);
 return `<span class="campaign-calendar-channel" data-channel="${esc(channel)}"><span aria-hidden="true">${info.icon}</span> ${esc(translateUiText(info.label))}</span>`;
}

function renderCampaignCalendar(){
 const model=campaignCalendar(),host=$('#content');
 const campaigns=state.campaigns;
 const available=new Set(campaigns.map(campaign=>campaign.id));
 if(model.campaignIds)model.campaignIds=model.campaignIds.filter(id=>available.has(id));
 const signature=JSON.stringify(campaigns.map(campaign=>[campaign.id,campaign.name]));
 const existing=$('#campaign-calendar');
 if(existing?.dataset.key===model.key&&existing.dataset.campaigns===signature){
  void loadCampaignCalendar(existing,model,true);
  return;
 }
 host.innerHTML=renderTop('Kalendarz kampanii','Plan wysyłek i zadań w kampaniach tego projektu.',`<div class="actions"><button type="button" class="secondary" data-view="campaigns">← Wszystkie kampanie</button><button type="button" class="secondary" data-view="campaign-actions">Kolejka działań</button></div>`)+`
  <section class="panel campaign-calendar" id="campaign-calendar">
   <div class="campaign-calendar-toolbar">
    <div class="actions" role="group" aria-label="Nawigacja kalendarza">
     <button type="button" class="secondary" data-calendar-month="-1" aria-label="Poprzedni miesiąc">‹</button>
     <button type="button" class="secondary" data-calendar-today>Dzisiaj</button>
     <button type="button" class="secondary" data-calendar-month="1" aria-label="Następny miesiąc">›</button>
     <h2 data-calendar-title data-no-translate></h2>
    </div>
    <details class="campaign-calendar-filter">
     <summary><span>Kampanie</span> <span class="badge gray" data-calendar-selection></span></summary>
     <div class="actions">
      <button type="button" class="secondary" data-calendar-all>Wszystkie</button>
      <button type="button" class="link" data-calendar-clear>Wyczyść wybór</button>
     </div>
     <label for="campaign-calendar-search">Szukaj kampanii</label>
     <input type="search" id="campaign-calendar-search" value="${esc(model.query)}" autocomplete="off">
     <div class="campaign-calendar-filter-list">${campaigns.map(campaign=>`<label class="check">
      <input type="checkbox" data-calendar-campaign="${campaign.id}"><span data-no-translate>${esc(campaign.name)}</span>
     </label>`).join('')||'<p class="hint">Brak kampanii w tym projekcie.</p>'}</div>
    </details>
   </div>
   <div class="campaign-calendar-legend" aria-label="Kanały kampanii">${Object.keys(sequenceChannels).map(calendarChannelBadge).join('')}</div>
   <p class="hint">Daty kroków zależnych od wcześniejszych działań są orientacyjne.</p>
   <div class="campaign-calendar-grid" data-calendar-grid></div>
   <section class="campaign-calendar-agenda" aria-labelledby="campaign-calendar-agenda-title">
    <div class="panel-head">
     <h2 id="campaign-calendar-agenda-title" data-no-translate></h2><span class="hint">Czas warszawski</span>
    </div>
    <div data-calendar-agenda aria-live="polite"></div>
   </section>
  </section>`;
 const root=$('#campaign-calendar');
 root.dataset.key=model.key;root.dataset.campaigns=signature;
 root.onclick=event=>{
  const button=event.target.closest('button');
  if(!button)return;
  if(button.hasAttribute('data-calendar-all'))model.campaignIds=null;
  else if(button.hasAttribute('data-calendar-clear'))model.campaignIds=[];
  else if(button.hasAttribute('data-calendar-today'))model.day=campaignCalendarToday();
  else if(button.dataset.calendarMonth){
   const date=calendarCivilDate(model.day);
   date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+Number(button.dataset.calendarMonth));
   model.day=calendarDateKey(date);
  }else if(button.dataset.calendarDay)model.day=button.dataset.calendarDay;
  else if(button.dataset.calendarPage){
   model.page=Number(button.dataset.calendarPage);
   void loadCampaignCalendar(root,model);
   return;
  }else if(!button.hasAttribute('data-calendar-retry'))return;
  model.page=1;syncCampaignCalendarFilter(root,model);
  void loadCampaignCalendar(root,model);
 };
 root.onchange=event=>{
  const id=Number(event.target.dataset.calendarCampaign);
  if(!id)return;
  const chosen=new Set(model.campaignIds||[]);
  if(event.target.checked)chosen.add(id);
  else chosen.delete(id);
  model.campaignIds=[...chosen];model.page=1;
  syncCampaignCalendarFilter(root,model);
  void loadCampaignCalendar(root,model);
 };
 root.oninput=event=>{
  if(event.target.id!=='campaign-calendar-search')return;
  model.query=event.target.value;syncCampaignCalendarFilter(root,model);
 };
 syncCampaignCalendarFilter(root,model);
 void loadCampaignCalendar(root,model);
}

function syncCampaignCalendarFilter(root,model){
 const selected=new Set(model.campaignIds||[]),all=model.campaignIds===null;
 const query=model.query.trim().toLocaleLowerCase();
 root.querySelector('[data-calendar-selection]').textContent=all?translateUiText('Wszystkie'):String(selected.size);
 root.querySelector('[data-calendar-all]').setAttribute('aria-pressed',String(all));
 for(const box of root.querySelectorAll('[data-calendar-campaign]')){
  box.checked=selected.has(Number(box.dataset.calendarCampaign));
  const label=box.closest('label');
  label.hidden=!label.textContent.toLocaleLowerCase().includes(query);
 }
}

function renderCampaignCalendarGrid(root,model){
 const host=root.querySelector('[data-calendar-grid]'),date=calendarCivilDate(model.day),today=campaignCalendarToday();
 const month=model.day.slice(0,7);
 const counts=model.data?.day.startsWith(month)?model.data.days:{};
 const signature=JSON.stringify([model.day,today,uiLanguage,counts]);
 if(host.dataset.signature===signature)return;
 host.dataset.signature=signature;
 const followingFocus=document.activeElement?.dataset.calendarDay;
 const weekday=calendarFormatter({timeZone:'UTC',weekday:'short'});
 const fullDay=calendarFormatter({timeZone:'UTC',dateStyle:'full'});
 root.querySelector('[data-calendar-title]').textContent=calendarFormatter({timeZone:'UTC',month:'long',year:'numeric'}).format(date);
 root.querySelector('#campaign-calendar-agenda-title').textContent=fullDay.format(date);
 const first=new Date(date);first.setUTCDate(1);
 const emptyDays=(first.getUTCDay()+6)%7;
 const final=new Date(first);final.setUTCMonth(final.getUTCMonth()+1);final.setUTCDate(0);
 host.innerHTML=Array.from({length:7},(_,index)=>`<div class="campaign-calendar-weekday" data-no-translate>${esc(weekday.format(Date.UTC(2024,0,1+index)))}</div>`).join('')
  +'<span class="campaign-calendar-blank" aria-hidden="true"></span>'.repeat(emptyDays)
  +Array.from({length:final.getUTCDate()},(_,index)=>{
   const cell=new Date(first);cell.setUTCDate(index+1);
   const key=calendarDateKey(cell),totals=Object.entries(counts[key]||{}),selected=key===model.day;
   const description=[fullDay.format(cell),...totals.map(([channel,count])=>count+' '+translateUiText(calendarChannel(channel).label))].join(', ');
   return `<button type="button" class="campaign-calendar-day" data-calendar-day="${key}" aria-pressed="${selected}" ${key===today?'aria-current="date"':''} aria-label="${esc(description)}">
    <span>${index+1}</span><span class="campaign-calendar-totals">${totals.map(([channel,count])=>`<small data-channel="${esc(channel)}">${count} <span>${esc(translateUiText(calendarChannel(channel).label))}</span></small>`).join('')}</span>
   </button>`;
  }).join('');
 if(followingFocus)host.querySelector(`[data-calendar-day="${followingFocus}"]`)?.focus({preventScroll:true});
}

function renderCampaignCalendarAgenda(root,model,problem=''){
 const host=root.querySelector('[data-calendar-agenda]'),data=model.data;
 let markup='';
 if(problem)markup=`<p class="error" role="alert">${esc(translateUiText(problem))} <button type="button" class="link" data-calendar-retry>Spróbuj ponownie</button></p>`;
 else if(!data||data.day!==model.day)markup='<p class="hint" role="status">Wczytuję harmonogram…</p>';
 else if(!data.events.length)markup='<p class="hint">Brak kroków w tym dniu dla wybranych kampanii.</p>';
 else{
  const clock=calendarFormatter({timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'});
  const pages=Math.ceil(data.total/data.page_size);
  const paging=pages>1?`<div class="actions campaign-calendar-pages">
   <button type="button" class="secondary" data-calendar-page="${data.page-1}" ${data.page===1?'disabled':''}>‹ <span>Poprzednia</span></button>
   <span class="hint"><span>Strona</span> ${data.page} / ${pages}</span>
   <button type="button" class="secondary" data-calendar-page="${data.page+1}" ${data.page===pages?'disabled':''}><span>Następna</span> ›</button>
  </div>`:'';
  markup=`<ul class="campaign-calendar-events">${data.events.map(event=>{
   const fixed=event.kind==='scheduled'||event.kind==='completed';
   const detail=fixed?`<time datetime="${new Date(event.timestamp*1000).toISOString()}">${esc(clock.format(event.timestamp*1000))}</time>`:'';
   const reason=event.kind==='estimate'?(event.reason==='discovery_review'?'Wymaga zatwierdzenia w Discovery':deliveryReasonLabels[event.reason]):null;
   return `<li>
    <div class="campaign-calendar-event-status">${detail}<span>${esc(translateUiText(calendarKinds[event.kind]))}</span></div>
    <div class="campaign-calendar-event-content">${calendarChannelBadge(event.channel)}
     <strong data-no-translate>${esc(event.contact)}</strong>
     ${event.subject?`<p data-no-translate>${esc(event.subject)}</p>`:''}
     ${reason?`<small class="hint">${esc(translateUiText(reason))}</small>`:''}
     ${event.call_outcome?`<small class="hint">${esc(translateUiText(phoneOutcomeLabels[event.call_outcome]))}</small>`:''}
     <a class="link" href="${campaignHash(event.campaign_id)}" data-no-translate>${esc(event.campaign_name)}</a>
    </div>
   </li>`;
  }).join('')}</ul>`+paging;
 }
 if(host.dataset.markup===markup)return;
 host.dataset.markup=markup;host.innerHTML=markup;
}

async function loadCampaignCalendar(root,model,silent=false){
 if(silent&&model.loading)return;
 model.controller?.abort();
 const controller=new AbortController();
 model.controller=controller;
 if(!silent){
  if(model.campaignIds&&model.campaignIds.length===0)model.data={day:model.day,days:{},events:[]};
  else if(model.filterKey!==JSON.stringify(model.campaignIds))model.data=null;
  renderCampaignCalendarGrid(root,model);
  renderCampaignCalendarAgenda(root,model);
 }
 model.filterKey=JSON.stringify(model.campaignIds);
 if(model.campaignIds&&model.campaignIds.length===0){model.loading=false;return}
 model.loading=true;
 const query=new URLSearchParams({day:model.day,page:model.page});
 for(const id of model.campaignIds||[])query.append('campaign_id',id);
 try{
  const response=await fetch('/api/campaign/calendar?'+query,{signal:controller.signal});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  if(!root.isConnected||controller.signal.aborted||data.project_id!==state.seller_project.id)return;
  model.data=data;model.page=data.page;
  renderCampaignCalendarGrid(root,model);
  renderCampaignCalendarAgenda(root,model);
 }catch(error){
  if(root.isConnected&&!controller.signal.aborted)renderCampaignCalendarAgenda(root,model,error.message);
 }finally{if(model.controller===controller)model.loading=false}
}

document.addEventListener('click',event=>{
 const button=event.target.closest('[data-open-campaign-calendar]');
 if(!button)return;
 const id=Number(button.dataset.openCampaignCalendar);
 const model=campaignCalendar();
 if(id){model.campaignIds=[id];model.page=1;model.data=null}
 view='campaign-calendar';selectedCampaign=null;render();syncLanguages();
});
