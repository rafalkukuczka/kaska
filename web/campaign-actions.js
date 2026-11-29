const campaignActionStates={'':'Wszystkie statusy',queued:'Oczekujące i w toku',attention:'Wymagają uwagi',sent:'Wykonane',stopped:'Zatrzymane'};
let campaignActionsView;

function renderCampaignActions(){
 const scope=state.seller_project.id+':'+simulationEpoch;
 if(campaignActionsView?.scope!==scope)campaignActionsView={scope,filters:{campaign_id:'',channel:'',status:'',page:1}};
 if($('#campaign-actions')?.dataset.scope===scope)return;
 const model=campaignActionsView,filters=model.filters;
 $('#content').innerHTML=renderTop('Kolejka działań','Sprawdzaj i ponawiaj pojedyncze działania ze wszystkich kampanii w bieżącym projekcie.',
  '<div class="actions"><button type="button" class="secondary" data-view="campaigns">Kampanie</button><button type="button" class="secondary" data-open-campaign-calendar>Kalendarz</button></div>')+
  `<section class="panel" id="campaign-actions" data-scope="${scope}">
   ${monitoringSimulation?'<p class="hint">Kolejka pokazuje zapisane działania z kopii symulacyjnej. Ponawianie jest dostępne poza symulacją.</p>':''}
   <div class="filters campaign-action-filters">
    <label><span>Kampania</span><select data-action-filter="campaign_id"><option value="">Wszystkie kampanie</option>${state.campaigns.map(c=>
     `<option value="${c.id}" data-no-translate>${esc(c.name)}</option>`).join('')}</select></label>
    <label><span>Kanał</span><select data-action-filter="channel"><option value="">Wszystkie kanały</option>${Object.entries(sequenceChannels).map(([key,channel])=>
     `<option value="${key}">${channel.label}</option>`).join('')}</select></label>
    <label><span>Status</span><select data-action-filter="status">${Object.entries(campaignActionStates).map(([key,label])=>
     `<option value="${key}">${label}</option>`).join('')}</select></label>
    <button type="button" class="secondary" data-action-refresh>Odśwież</button>
   </div>
   <p class="hint" role="status" data-action-count>Wczytuję kolejkę…</p>
   <div data-action-results></div>
  </section>`;
 const root=$('#campaign-actions');
 root.querySelectorAll('[data-action-filter]').forEach(select=>{select.value=filters[select.dataset.actionFilter];if(select.selectedIndex<0){select.value='';filters[select.dataset.actionFilter]=''}});
 root.onchange=event=>{
  const filter=event.target.dataset.actionFilter;
  if(filter){filters[filter]=event.target.value;filters.page=1;void loadCampaignActions(root,model)}
 };
 root.onclick=event=>{
  const button=event.target.closest('button');
  if(!button)return;
  if(button.hasAttribute('data-action-refresh'))void loadCampaignActions(root,model);
  if(button.dataset.actionPage){filters.page=Number(button.dataset.actionPage);void loadCampaignActions(root,model)}
  if(button.dataset.legacyContact){
   const campaign=model.data?.phone_queues.find(row=>row.id===Number(button.dataset.legacyCampaign));
   const person=campaign?.queue.find(row=>row.id===Number(button.dataset.legacyContact));
   if(person){
    const script=phoneScriptForTime(person.script,person.time_variant,phoneWarsawClock.format(new Date()));
    confirmCampaignActionCall({id:person.id,contact_name:person.name,campaign_name:campaign.name,call_script:script,dial:person.dial},
     false,root,model,{id:campaign.id,revision:campaign.revision,position:person.position,flow_id:person.flow_id??undefined});
   }
   return;
  }
  const operation=button.dataset.actionOperation;
  const message=model.data?.messages.find(row=>row.id===Number(button.dataset.messageId));
  if(!operation||!message)return;
  if(operation==='review'){
   campaignWorkspace(message.campaign_id).tab='messages';selectedCampaign=message.campaign_id;view='campaigns';render();syncLanguages();
  }
  if(operation==='email')confirmCampaignActionRetry(message,root,model);
  if(operation==='call'||operation==='redial')confirmCampaignActionCall(message,operation==='redial',root,model);
  if(operation==='linkedin')void run(button,()=>requestManualQueue('open-linkedin',message.campaign_id));
  if(operation==='manual')void run(button,()=>manualQueueAction('resume',message.campaign_id,message.id));
 };
 void loadCampaignActions(root,model);
 syncLanguages();
}

function actionRowControls(message){
 const command=(op,label)=>`<button type="button" class="link" data-action-operation="${op}" data-message-id="${message.id}">${label}</button>`;
 let action='';
 if(!monitoringSimulation){
  const active=message.campaign_status==='active',ready=message.delivery_reason==='ready'&&active&&message.contact_status==='active'&&!message.campaign_recipient_status;
  if(message.delivery_channel==='email'&&message.status==='uncertain'&&message.contact_status==='active'&&!message.campaign_recipient_status)action=command('email','Ponów e-mail');
  if(message.delivery_channel==='phone'&&message.dial){
   if(ready)action=command('call','Zadzwoń / zapisz wynik');
   if(active&&message.contact_status==='active'&&!message.campaign_recipient_status&&message.status==='sent'&&message.call_outcome==='no_answer')action=command('redial','Zadzwoń ponownie');
  }
  if(message.delivery_channel==='linkedin'&&message.status==='queued'&&active)action=command('linkedin','Otwórz kolejkę LinkedIn');
  if(message.delivery_channel==='manual'&&ready)action=command('manual','Wznów zadanie');
 }
 return '<div class="actions">'+action+command('review','Wiadomości kampanii')+'</div>';
}

async function loadCampaignActions(root,model){
 const request=new AbortController();
 model.request?.abort();
 model.request=request;
 const current=()=>root.isConnected&&view==='campaign-actions'&&model===campaignActionsView&&!request.signal.aborted;
 const status=root.querySelector('[data-action-count]'),results=root.querySelector('[data-action-results]');
 try{
  const response=await fetch('/api/campaign-actions?'+new URLSearchParams(model.filters),{signal:request.signal,cache:'no-store'});
  const data=await response.json();
  if(!current())return;
  if(!response.ok)throw Error(data.error);
  if(data.project_id!==state.seller_project.id)return;
  model.data=data;
  model.filters.page=data.page;
  const count=data.total+data.phone_queues.reduce((sum,queue)=>sum+queue.count,0);
  status.textContent=uiLanguage==='en'?`Actions: ${count}`:`Działania: ${count}`;
  const pages=Math.max(1,Math.ceil(data.total/data.page_size));
  const paging=pages>1?`<div class="actions">
   <button type="button" class="secondary" data-action-page="${data.page-1}" ${data.page<=1?'disabled':''}>Wstecz</button>
   <span>${data.page} / ${pages}</span>
   <button type="button" class="secondary" data-action-page="${data.page+1}" ${data.page>=pages?'disabled':''}>Dalej</button></div>`:'';
  const markup=(data.messages.length?`<div class="table-wrap"><table><thead><tr><th>Kampania</th><th>Odbiorca</th><th>Krok</th><th>Status</th><th>Termin / wykonanie</th><th>Działanie</th></tr></thead>
   <tbody>${data.messages.map(m=>`<tr data-campaign-action-id="${m.id}">
   <td><button type="button" class="link" data-action="campaign" data-id="${m.campaign_id}" data-no-translate>${esc(m.campaign_name)}</button></td>
   <td data-no-translate><strong>${esc(m.contact_name)}</strong><small>${esc(m.email)}</small></td>
   <td><span data-no-translate>${m.position+1}. ${esc(m.subject)}</span>${campaignMessageChannel(m)}</td>
   <td>${messageDeliveryProgress(m)}</td>
   <td>${deliveryTime(m.last_redial_at||m.sent_at||m.next_attempt_at||m.due)}</td><td>${actionRowControls(m)}</td></tr>`).join('')}</tbody></table></div>`:'')+paging+
   data.phone_queues.filter(campaign=>campaign.count).map(campaign=>`<section class="campaign-action-phone">
    <h2><span>Kolejka rozmów</span> · <span data-no-translate>${esc(campaign.name)}</span></h2><ul>${campaign.queue.map(person=>`<li>
     <span data-no-translate>${esc(person.name)}</span> · <span>Krok</span> ${person.position+1}
     ${monitoringSimulation?'':`<button type="button" class="link" data-legacy-campaign="${campaign.id}" data-legacy-contact="${person.id}">Zadzwoń / zapisz wynik</button>`}</li>`).join('')}</ul>
    <button type="button" class="link" data-action="campaign" data-id="${campaign.id}">Otwórz kolejkę rozmów</button></section>`).join('')+
   (count?'':'<p class="hint">Brak działań dla wybranych filtrów.</p>');
  if(results.dataset.markup!==markup){results.dataset.markup=markup;results.innerHTML=markup;syncLanguages()}
 }catch(error){if(current())status.textContent=translateUiText(error.message)}
 finally{if(model.request===request)model.request=null}
}

function confirmCampaignActionRetry(message,root,model){
 modal(`<h2>Ponowić wysyłkę e-maila?</h2>
 <p data-no-translate><strong>${esc(message.subject)}</strong> · ${esc(message.email)}</p>
 <p>Serwer pocztowy nie potwierdził poprzedniej próby. Sprawdź folder Wysłane, aby uniknąć wysłania duplikatu.</p>
 <label class="check"><input type="checkbox" data-retry-checked><span>Sprawdziłem skrzynkę i potwierdzam ponowienie.</span></label>
 <div class="actions"><button type="button" class="primary" data-retry-confirm disabled>Ponów e-mail</button><button type="button" class="secondary close">Anuluj</button></div>`);
 const checkbox=$('[data-retry-checked]'),confirm=$('[data-retry-confirm]');
 checkbox.onchange=()=>{confirm.disabled=!checkbox.checked};
 confirm.onclick=()=>void run(confirm,async()=>{
  if(!checkbox.checked||!root.isConnected||model!==campaignActionsView||monitoringSimulation)return;
  await api('campaign-actions/retry-email',{id:message.id,message_id:message.message_id,project_id:state.seller_project.id,checked:true});
  if(confirm.isConnected)$('#modal').close();
  await loadCampaignActions(root,model);
  toast(translateUiText('E-mail ponownie w kolejce.'));
 });
 syncLanguages();
}

function confirmCampaignActionCall(message,redial,root,model,legacy=null){
 modal(`<h2>${redial?'Ponów telefon':'Zadzwoń / zapisz wynik'}</h2>
 <p data-no-translate><strong>${esc(message.contact_name)}</strong> · ${esc(message.campaign_name)}</p>
 <p class="message" data-no-translate>${esc(message.call_script)}</p>
 <div class="actions"><a href="tel:${esc(message.dial)}" class="secondary"><span>Zadzwoń</span> <span data-no-translate>${esc(message.dial)}</span></a>
 ${Object.entries(phoneOutcomeLabels).map(([key,label])=>`<button type="button" class="secondary" data-action-outcome="${key}">${label}</button>`).join('')}</div>`);
 const buttons=[...$('#modal-content').querySelectorAll('[data-action-outcome]')];
 for(const button of buttons)button.onclick=()=>void run(button,async()=>{
  if(!root.isConnected||model!==campaignActionsView||monitoringSimulation)return;
  buttons.forEach(control=>control.disabled=true);
  try{
   const item={id:message.id,outcome:button.dataset.actionOutcome};
   if(legacy)await api('phone-campaign/record',{...legacy,contact_id:message.id,outcome:item.outcome,project_id:state.seller_project.id});
   else if(redial)await api('campaign-actions/redial',{...item,project_id:state.seller_project.id,redial_id:message.redial_id||0});
   else await api('campaign/call',item);
   if(button.isConnected)$('#modal').close();
   await loadCampaignActions(root,model);
   toast(translateUiText('Zapisano wynik rozmowy.'));
  }finally{buttons.forEach(control=>control.disabled=false)}
 });
 syncLanguages();
}

setInterval(()=>{
 const root=$('#campaign-actions'),model=campaignActionsView;
 if(view==='campaign-actions'&&root&&!document.hidden&&!$('#modal').open&&!model.request)void loadCampaignActions(root,model);
},5000);
