const campaignMessagePages=new Map();
const campaignMessageLayoutKey='kaska-campaign-messages-layout';
let selectedCampaignMessageLayout;
function campaignMessageLayout(){
 if(selectedCampaignMessageLayout)return selectedCampaignMessageLayout;
 try{return (localStorage.getItem(campaignMessageLayoutKey)??localStorage.getItem('kaska-campaign-results-layout'))==='tiles'?'tiles':'list'}
 catch{return 'list'}
}
function campaignMessagePage(id){
 if(!campaignMessagePages.has(id))campaignMessagePages.set(id,{page:1,size:25,total:0,channels:[],channel:'',callsOnly:false,messages:[],selected:new Set(),bulk:false,busy:false,loading:false,loaded:false,sequence:0,error:''});
 return campaignMessagePages.get(id);
}
function findCampaignMessage(id){
 const campaignId=Number($('#campaign-messages[data-builder-review]')?.dataset.campaignId)||selectedCampaign;
 return campaignMessagePages.get(campaignId)?.messages.find(message=>message.id===id)||campaignWorkspaceMessage(id)||state.messages.find(message=>message.id===id)}
const deliveryReasonLabels={campaign_contact_paused:'Odbiorca wstrzymany w tej kampanii',campaign_contact_blocked:'Odbiorca zablokowany w tej kampanii',not_started:'Kampania nie została uruchomiona',paused:'Kampania jest wstrzymana',simulation:'Tryb symulacji blokuje rzeczywistą wysyłkę',smtp_missing:'Skonfiguruj pocztę w Integracjach',contact_inactive:'Kontakt nie jest aktywny — sprawdź jego status',simulated_contact:'Kontakt z symulacji — pomijany w rzeczywistej wysyłce',condition:'Odbiorca nie spełnia warunku sekwencji',previous_step:'Oczekuje na wysłanie wcześniejszego kroku',daily_limit:'Osiągnięto dzienny limit wysyłki',interval:'Przerwa między wiadomościami',scheduled:'Oczekuje na termin kroku',ready:'Gotowa — oczekuje na swoją kolej',missing_destination:'Brak danych kontaktowych dla tego kroku'};
function deliveryTime(timestamp){return `<time datetime="${new Date(timestamp*1000).toISOString()}">${esc(new Intl.DateTimeFormat(uiLanguage==='en'?'en-GB':'pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(timestamp*1000)))}</time>`}
function messageDeliveryExplanation(message){
 if(message.delivery_simulated)return '';
 if(['uncertain','cancelled','skipped'].includes(message.status))return `<small class="message-delivery-reason" data-no-translate>${esc(message.error||translateUiText(message.status==='uncertain'?'Sprawdź skrzynkę przed ponowieniem wysyłki.':'Wiadomość nie zostanie wysłana.'))}</small>`;
 const reason=message.status==='queued'?deliveryReasonLabels[message.delivery_reason]:null;
 const next=message.status==='queued'&&message.next_attempt_at>Date.now()/1000?`<small class="message-send-schedule"><span>Najwcześniejsza próba:</span> ${deliveryTime(message.next_attempt_at)} <span>(Warszawa)</span></small>`:'';
 return `${reason?`<small class="message-delivery-reason">${esc(translateUiText(reason))}</small>`:''}${next}`;
}
function messageDeliveryProgress(message){
 const status=message.status;
 const scheduled=status==='queued'&&!message.delivery_reason&&!message.delivery_simulated&&message.due>Date.now()/1000&&state.campaigns.find(c=>c.id===message.campaign_id)?.status==='active';
 const schedule=scheduled?`<small class="message-send-schedule"><span>Zaplanowano:</span> <time datetime="${new Date(message.due*1000).toISOString()}">${esc(new Intl.DateTimeFormat(uiLanguage==='en'?'en-GB':'pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(message.due*1000)))}</time></small>`:'';
 const label=status==='sending'?'Wysyłanie…':status==='sent'?(message.delivery_simulated?'Wysłano w symulacji':message.delivery_channel==='phone'?(phoneOutcomeLabels[message.call_outcome]||'Zapisano wynik rozmowy'):message.delivery_channel==='linkedin'?'Wysłano ręcznie w LinkedIn':'Przekazano do serwera pocztowego'):status==='queued'?'Oczekuje na wysyłkę':status==='uncertain'?'Status wysyłki niepotwierdzony':'Wysyłka zatrzymana';
 const progress=['queued','sending','sent'].includes(status)?`<progress max="100" ${status==='sending'?'':`value="${status==='sent'?100:0}"`} aria-label="${esc(translateUiText(label))}"></progress>`:'<span class="message-delivery-track" aria-hidden="true"></span>';
 return `<div class="message-delivery message-delivery-${esc(status)}" data-message-progress="${message.id}">${badge(status)}${message.delivery_replied?badge('replied'):''}${message.delivery_simulated?'<span class="badge warn">Symulacja</span>':''}<div class="message-delivery-bar">${progress}${status==='sent'?'<small>100%</small>':status==='queued'?'<small>0%</small>':''}</div><small title="${esc(translateUiText(label))}">${esc(translateUiText(label))}</small>${schedule}${messageDeliveryExplanation(message)}</div>`;
}
function campaignMessageChannel(message){
 const label=sequenceChannels[message.delivery_channel]?.label;
 return label?` <span class="badge gray">${esc(translateUiText(label))}</span>`:'';
}
function campaignCallAction(message){
 if(monitoringSimulation||message.delivery_channel!=='phone'||message.delivery_reason!=='ready'||!message.dial)return '';
 return `<button type="button" class="secondary" data-record-campaign-call="${message.id}">Zadzwoń / zapisz wynik</button>`;
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-record-campaign-call]');
 if(!button)return;
 const message=findCampaignMessage(Number(button.dataset.recordCampaignCall));
 if(!message||!message.dial)return;
 modal(`<h2>Telefon · krok ${message.position+1}</h2><strong data-no-translate>${esc(message.subject)}</strong>
  <p class="message" data-no-translate>${esc(message.body)}</p>
  <div class="actions"><a class="secondary" href="tel:${esc(message.dial)}"><span>Zadzwoń</span> <span data-no-translate>${esc(message.dial)}</span></a>
  ${Object.entries(phoneOutcomeLabels).map(([outcome,label])=>`<button type="button" class="secondary" data-call-outcome="${outcome}">${label}</button>`).join('')}</div>`);
 const controls=[...$('#modal-content').querySelectorAll('[data-call-outcome]')];
 controls.forEach(control=>control.onclick=()=>void run(control,async()=>{
  controls.forEach(action=>action.disabled=true);
  try{
   await api('campaign/call',{id:message.id,outcome:control.dataset.callOutcome});
   $('#modal').close();await refresh();toast(translateUiText('Zapisano wynik rozmowy.'));
  }finally{controls.forEach(action=>action.disabled=false)}
 }));
 syncLanguages();
});
function campaignMessagesPagination(p){
 const pages=Math.max(1,Math.ceil(p.total/p.size));
 return `<div class="discover-company-pagination"><label><span>Wiadomości na stronie</span><select data-message-page-size ${p.busy?'disabled':''}>${[10,25,50,100].map(size=>`<option value="${size}" ${p.size===size?'selected':''}>${size}</option>`).join('')}</select></label><div class="actions"><button type="button" class="secondary" data-message-page="1" ${p.page===1||p.loading||p.busy?'disabled':''}>« <span>Pierwsza</span></button><button type="button" class="secondary" data-message-page="${p.page-1}" ${p.page===1||p.loading||p.busy?'disabled':''}>‹ <span>Poprzednia</span></button><span class="hint"><span>Strona</span> ${p.page} / ${pages}</span><button type="button" class="secondary" data-message-page="${p.page+1}" ${p.page===pages||p.loading||p.busy?'disabled':''}><span>Następna</span> ›</button><button type="button" class="secondary" data-message-page="${pages}" ${p.page===pages||p.loading||p.busy?'disabled':''}><span>Ostatnia</span> »</button></div></div>`;
}
function campaignMessageRemoveButton(message,disabled){
 return `<button type="button" class="link danger" data-message-delete-one="${message.id}" ${disabled||message.status==='sending'?'disabled':''}>Usuń rekord</button>`;
}
function campaignRecipientEffectiveStatus(person){
 return person.status==='active'?person.campaign_status||person.status:person.status;
}
function campaignRecipientStatusButton(person){
 return person.status==='deleted'?'':`<button type="button" class="link" data-campaign-recipient-status="${person.id}">Status w kampanii</button>`;
}
function campaignTileStepLabel(message,stepName){
 const channel=sequenceChannels[message.delivery_channel];
 const name=stepName||message.subject||String(message.position+1);
 const body=message.body?.trim().replace(/\s+/g,' ')||'';
 const excerpt=body.length>160?body.slice(0,160).trimEnd()+'…':body;
 return `<small class="campaign-message-step-name" ${excerpt?`title="${esc(excerpt)}"`:''}><span>${esc(channel?.label||'Krok')}</span> — <span data-no-translate>${esc(name)}</span></small>`;
}
function renderCampaignMessageContactTiles(w,data){
 const root=$('#campaign-messages [data-campaign-message-contacts]');if(!root)return;
 if(!data){root.innerHTML='<p class="hint" role="status">Wczytuję odbiorców…</p>';return}
 const page=campaignMessagePage(w.id);
 const disableDelete=page.busy||page.loading||state.campaigns.find(c=>c.id===w.id)?.status==='active';
 const sentIds=new Set(data.summary.sent_contact_ids);
 const stepNames=new Map(data.steps.map(step=>[step.position,step.title?.trim()||step.subject?.trim()]));
 root.innerHTML=`${data.total?campaignRecipientPagination(w,data.total,'message-contact'):''}
  <div class="campaign-message-contact-grid">${data.recipients.map(person=>{
   const sent=sentIds.has(person.id)||person.messages.some(message=>message.status==='sent');
   const status=campaignRecipientEffectiveStatus(person),paused=status==='paused',blocked=status==='blocked';
   return `<article class="campaign-message-contact" data-delivery="${sent?'sent':'unsent'}" ${paused?'data-contact-paused':blocked?'data-contact-blocked':''}>
    <strong data-no-translate>${esc(person.name||person.email)}</strong><small data-no-translate>${esc(person.email)}</small>
    ${person.company?`<small data-no-translate>${esc(person.company)}</small>`:''}
    <span class="campaign-message-contact-status">${paused?'<strong>Wstrzymany</strong> · ':blocked?'<strong>Zablokowany</strong> · ':''}<span>${sent?'Wysłano':'Jeszcze nie wysłano'}</span></span>
    ${campaignRecipientStatusButton(person)}
    ${person.messages.length?`<div class="campaign-message-contact-actions">${person.messages.map(message=>`
      <div>${campaignTileStepLabel(message,stepNames.get(message.position))}
      <button type="button" class="link" data-action="message" data-id="${message.id}">Podgląd / edycja</button>${campaignMessageRemoveButton(message,disableDelete)}${campaignCallAction(message)}</div>`).join('')}</div>`:''}
   </article>`;
  }).join('')||'<p class="hint">Brak pasujących odbiorców</p>'}</div>`;
}
function renderCampaignMessages(id){
 const root=$('#campaign-messages');if(!root||Number(root.dataset.campaignId)!==id)return;
 const p=campaignMessagePage(id),campaign=state.campaigns.find(c=>c.id===id);if(!campaign)return;
 const reviewing=root.hasAttribute('data-builder-review');
 const filtered=Boolean(p.channel||p.callsOnly);
 const layout=reviewing||filtered?'list':campaignMessageLayout();
 const showPhoneQueue=!reviewing&&!monitoringSimulation&&campaign.channel==='mixed'&&p.channels.includes('phone');
 const options=[['','Wszystkie wiadomości'],...p.channels.map(channel=>[channel,sequenceChannels[channel].label])];
 if(showPhoneQueue)options.push(['ready-phone','Do wydzwonienia']);
 const filter=p.channels.length>1||showPhoneQueue?`<label class="campaign-message-filter"><span>Kanał wiadomości</span>
  <select data-message-channel ${p.busy?'disabled':''}>${options.map(([value,label])=>`<option value="${value}" ${(p.callsOnly?'ready-phone':p.channel)===value?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`:'';
 const heading=`<div class="panel-head campaign-messages-head"><h2><span>${p.callsOnly?'Do wydzwonienia':'Wiadomości'}</span> · ${p.total}</h2>
 <div class="actions">
  ${filter}
  <div class="actions" role="group" aria-label="Widok wiadomości" ${reviewing||filtered?'hidden':''}>
   <button type="button" class="secondary" data-campaign-message-layout="list" aria-pressed="${layout==='list'}">Lista</button>
   <button type="button" class="secondary" data-campaign-message-layout="tiles" aria-pressed="${layout==='tiles'}">Kafelki</button>
  </div>
  ${!reviewing&&!filtered&&p.loaded&&p.total?campaignReprepareButton(id,'secondary'):''}
 </div></div>
 ${!reviewing&&!p.callsOnly&&p.total&&campaign.status==='active'?'<p class="hint">Wstrzymaj kampanię przed usunięciem wiadomości.</p>':''}`;
 if(p.callsOnly){
  root.innerHTML=heading+(p.error?`<p class="error" role="alert">${esc(p.error)}</p><button type="button" class="secondary" data-message-retry>Spróbuj ponownie</button>`:p.loading?
   '<p class="hint" role="status">Wczytuję kolejkę…</p>':p.total?
    campaignMessagesPagination(p)+`<div class="campaign-people">${p.messages.map(message=>`<article class="panel"><strong data-no-translate>${esc(message.contact_name||message.email)}</strong><p data-no-translate>${esc(message.subject)}</p>${campaignCallAction(message)}</article>`).join('')}</div>`:
    '<p class="hint">Brak telefonów gotowych do wykonania.</p>');
  return;
 }
 if(layout==='tiles'){
  root.innerHTML=heading+'<div data-campaign-message-contacts></div>';
  const w=campaignWorkspace(id);
  renderCampaignMessageContactTiles(w,campaignWorkspaceData(w));
  return;
 }
 const busy=p.busy||p.loading,bulk=!reviewing&&p.bulk,visible=p.messages.filter(m=>m.status!=='sending'),selected=visible.filter(m=>p.selected.has(m.id)).length;
 root.innerHTML=`${heading}${p.error?`<p class="error" role="alert" data-no-translate>${esc(p.error)}</p><button type="button" class="secondary" data-message-retry>Spróbuj ponownie</button>`:''}${p.loading?'<p class="hint" role="status">Wczytuję wiadomości…</p>':''}${p.loaded&&(!p.loading||p.total)?`${reviewing?'':`<label class="contact-bulk-toggle"><input type="checkbox" data-message-bulk-toggle ${bulk?'checked':''} ${busy?'disabled':''}><span>Operacje zbiorcze</span></label>`}${bulk?`<div class="actions message-bulk-actions"><span><span>Zaznaczono wiadomości:</span> <strong>${p.selected.size}</strong></span><button class="link" data-message-clear ${busy||!p.selected.size?'disabled':''}>Odznacz wszystkie</button><button class="secondary danger" data-message-delete ${busy||!p.selected.size||campaign.status==='active'?'disabled':''}>Usuń zaznaczone</button></div>`:''}${p.total?campaignMessagesPagination(p)+`<div class="table-wrap"><table><thead><tr>${bulk?`<th class="contact-bulk-check"><input type="checkbox" data-message-all aria-label="${esc(translateUiText('Zaznacz wszystkie widoczne wiadomości'))}" ${visible.length&&selected===visible.length?'checked':''} ${busy||!visible.length?'disabled':''}></th>`:''}<th>Odbiorca</th><th>Temat</th><th>Krok</th><th>Status</th><th></th></tr></thead><tbody>${p.messages.map(m=>`<tr>${bulk?`<td class="contact-bulk-check"><input type="checkbox" data-message-select="${m.id}" aria-label="${esc(translateUiText('Zaznacz wiadomość'))}" ${p.selected.has(m.id)?'checked':''} ${busy||m.status==='sending'?'disabled':''}></td>`:''}<td>${esc(m.email)}</td><td>${esc(m.subject)}${m.error?`<small class="error">${esc(m.error)}</small>`:''}</td><td>${m.position+1}${campaignMessageChannel(m)}</td><td>${messageDeliveryProgress(m)}${reviewing?'':campaignCallAction(m)}</td><td><button type="button" class="link" data-action="message" data-id="${m.id}">Podgląd / edycja</button>${reviewing?'':campaignMessageRemoveButton(m,busy||campaign.status==='active')}</td></tr>`).join('')}</tbody></table></div>`:filtered?'<p class="hint">Brak wiadomości w tym kanale.</p>':empty('Najpierw przygotuj wiadomości','Powstaną osobne szkice dla każdego odbiorcy i kroku.')}`:''}`;
 const all=root.querySelector('[data-message-all]');if(all)all.indeterminate=selected>0&&selected<visible.length;
}
async function loadCampaignMessages(id,{silent=false}={}){
 const p=campaignMessagePage(id),sequence=++p.sequence;p.error='';
 if(silent)p.polling=true;else{p.loading=true;renderCampaignMessages(id)}
 try{
  const response=await fetch('/api/campaign/messages?'+new URLSearchParams({campaign_id:id,page:p.page,page_size:p.size,...(p.callsOnly?{queue:'phone'}:p.channel?{channel:p.channel}:{})}));
  let data=await response.json();if(!response.ok)throw Error(data.error);
  data=simulationCampaignMessagePage(id,data);
  if(p.sequence!==sequence)return;
  const showPhoneQueue=!$('#campaign-messages[data-builder-review]')&&!monitoringSimulation&&data.channels.includes('phone');
  if((p.channel&&(!data.channels.includes(p.channel)||data.channels.length===1&&!showPhoneQueue))||(p.callsOnly&&!showPhoneQueue)){
   p.channel='';p.callsOnly=false;p.page=1;
   await loadCampaignMessages(id);
   return;
  }
  Object.assign(p,{messages:data.messages,total:data.total,page:data.page,channels:data.channels,loaded:true});
 }catch(error){if(p.sequence===sequence){p.error=error.message;if(!silent)p.loaded=false}}
 finally{if(silent)p.polling=false;if(p.sequence===sequence){p.loading=false;renderCampaignMessages(id);if(Number($('#campaign-messages')?.dataset.campaignId)===id)syncLanguages();if(view==='campaigns'&&selectedCampaign===id)loadCampaignWorkspace(id)}}
}
function mountCampaignMessages(campaign){renderCampaignMessages(campaign.id);loadCampaignMessages(campaign.id)}
setInterval(()=>{
 if(document.hidden||view!=='campaigns'||!selectedCampaign||$('#modal').open)return;
 const p=campaignMessagePage(selectedCampaign),campaign=state?.campaigns.find(c=>c.id===selectedCampaign);
 if(!p.loaded||p.busy||p.loading||p.polling)return;
 if(campaign?.status==='active'||p.messages.some(message=>message.status==='sending'))loadCampaignMessages(selectedCampaign,{silent:true});
},2000);
document.addEventListener('change',event=>{
 const id=Number(event.target.closest('#campaign-messages')?.dataset.campaignId);
 if(!id)return;
 const p=campaignMessagePage(id);if(p.busy)return;
 if(event.target.matches('[data-message-channel]')){
  const channel=event.target.value;
  Object.assign(p,{channel:channel==='ready-phone'?'':channel,callsOnly:channel==='ready-phone',page:1,bulk:false,loaded:false,messages:[],total:0});
  p.selected.clear();
  void loadCampaignMessages(id).then(()=>$('#campaign-messages[data-campaign-id="'+id+'"] [data-message-channel]')?.focus({preventScroll:true}));
  return;
 }
 if(p.loading)return;
 if(event.target.matches('[data-message-bulk-toggle]')){p.bulk=event.target.checked;p.selected.clear()}
 if(event.target.matches('[data-message-select]')){const id=Number(event.target.dataset.messageSelect);event.target.checked?p.selected.add(id):p.selected.delete(id)}
 if(event.target.matches('[data-message-all]'))for(const message of p.messages.filter(m=>m.status!=='sending'))event.target.checked?p.selected.add(message.id):p.selected.delete(message.id);
 if(event.target.matches('[data-message-page-size]')){p.size=Number(event.target.value);p.page=1;loadCampaignMessages(id);return}
 renderCampaignMessages(id);
});
document.addEventListener('click',event=>{
 const button=event.target.closest('button'),id=Number(button?.closest('#campaign-messages')?.dataset.campaignId);
 if(!id)return;
 const p=campaignMessagePage(id);
 if(button.matches('[data-campaign-message-layout]')){
  selectedCampaignMessageLayout=button.dataset.campaignMessageLayout;
  try{localStorage.setItem(campaignMessageLayoutKey,selectedCampaignMessageLayout)}catch{}
  renderCampaignMessages(id);
  syncLanguages();
  $('#campaign-messages [data-campaign-message-layout="'+selectedCampaignMessageLayout+'"]')?.focus();
  return;
 }
 if(p.busy||p.loading)return;
 if(button.matches('[data-message-page]')){p.page=Number(button.dataset.messagePage);loadCampaignMessages(id)}
 if(button.matches('[data-message-retry]'))loadCampaignMessages(id);
 if(button.matches('[data-message-clear]')){p.selected.clear();renderCampaignMessages(id)}
 if(button.matches('[data-message-delete-one]')){
  const message=findCampaignMessage(Number(button.dataset.messageDeleteOne));
  if(message?.campaign_id===id)confirmCampaignMessageRemoval(id,[message.id],message);
 }
 if(button.matches('[data-message-delete]')&&p.selected.size)confirmCampaignMessageRemoval(id,[...p.selected]);
});

function confirmCampaignMessageRemoval(id,ids,message){
 const p=campaignMessagePage(id),workspace=campaignWorkspace(id);
 modal(`<h2>${message?'Usunąć rekord z kampanii?':'Usunąć zaznaczone wiadomości?'}</h2>
  ${message?`<p data-no-translate><strong>${esc(message.subject)}</strong> · ${esc(message.email)}</p><p><span>Krok</span> ${message.position+1}${campaignMessageChannel(message)}</p>`:
   `<p><span>Liczba wiadomości:</span> ${ids.length}</p>`}
  <p>Usunięcie oczekującej wiadomości anuluje dalsze oczekujące kroki dla tego odbiorcy. Historia wysłanych wiadomości pozostaje w systemie.</p>
  <div class="actions"><button class="primary danger" type="button" data-confirm-message-delete>${message?'Usuń rekord':'Usuń wiadomości'}</button>
  <button class="secondary close" type="button">Anuluj</button></div><p class="error" role="alert" data-message-delete-error></p>`);
 const confirm=$('[data-confirm-message-delete]'),error=$('[data-message-delete-error]');
 confirm.onclick=()=>run(confirm,async()=>{
  if(view!=='campaigns'||selectedCampaign!==id||campaignWorkspace(id)!==workspace)return;
  p.busy=true;renderCampaignMessages(id);
  try{
   await api('campaign/messages/delete',{campaign_id:id,ids});
   for(const removedId of ids)p.selected.delete(removedId);
   if(confirm.isConnected)$('#modal').close();
   await refresh();
   toast(translateUiText(message?'Rekord usunięty z kampanii.':'Wiadomości usunięte.'));
  }catch(failure){if(error.isConnected)error.textContent=failure.message;throw failure}
  finally{p.busy=false;renderCampaignMessages(id)}
 });
 syncLanguages();
}
