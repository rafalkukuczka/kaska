function contactTags(value){
 if(value&&typeof value==='object'&&!Array.isArray(value))value=value.tags??value.target_group??'';
 if(typeof value==='string'){try{if(value.startsWith('['))value=JSON.parse(value)}catch{}}
 const values=Array.isArray(value)?value:String(value||'').split(';'),seen=new Set();
 return values.map(tag=>String(tag).normalize('NFC').trim()).filter(tag=>{const key=tag.toLocaleLowerCase();if(!tag||seen.has(key))return false;seen.add(key);return true});
}
function savedCompanyContacts(){
 const nameKey=value=>String(value||'').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
 const domainKey=value=>String(value||'').trim().toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
 const names=new Set((state.contact_company_counts||[]).filter(row=>row.total>0).map(row=>nameKey(row.company)));
 const domains=new Set();
 for(const contact of state.contacts){
  const name=nameKey(contact.company);
  if(name)names.add(name);
  const research=contact.research_data;
  const known=[research?.domain,!name&&contact.email?.split('@').pop()];
  if(research?.website){
   try{known.push(new URL(research.website).hostname)}catch{}
  }
  for(const value of known){
   const domain=domainKey(value);
   if(domain)domains.add(domain);
  }
 }
 return (company,domain)=>names.has(nameKey(company))||domains.has(domainKey(domain));
}
function contactResearchDetails(data,showPhone=true,contactId){
 if(!data||!Object.keys(data).some(key=>showPhone||key!=='work_phone'))return '';
 const labels={first_name:'Imię',last_name:'Nazwisko',domain:'Domena firmy',work_phone:'Telefon służbowy',department:'Dział',
  seniority:'Szczebel stanowiska',city:'Miasto',state:'Region',country:'Kraj',provider:'Dostawca danych'};
 const attributes=Object.entries(labels).filter(([key])=>data[key]&&(showPhone||key!=='work_phone')).map(([key,label])=>
  `<div><dt>${label}</dt><dd data-no-translate>${esc(data[key])}</dd></div>`).join('');
 const sources=(data.sources||[]).map(item=>`<li>${sourceLink(item.url,item.url,contactId)||esc(item.url)}
  ${item.last_seen?`<small data-no-translate>${esc(item.last_seen)}</small>`:''}</li>`).join('');
 return `<details class="contact-research-details"><summary>Dodatkowe dane i źródła</summary>
  ${attributes?`<dl>${attributes}</dl>`:''}
  ${data.website?`<p>${sourceLink(data.website,data.website,contactId)||esc(data.website)}</p>`:''}
  ${data.address?`<p><strong>Adres</strong><br><span class="contact-postal-address" data-no-translate>${esc(data.address)}</span></p>`:''}
  ${data.linkedin?`<p>${sourceLink(data.linkedin,'Profil LinkedIn',contactId)||esc(data.linkedin)}</p>`:''}
  ${sources?`<ul>${sources}</ul>`:''}</details>`;
}
function contactTagsControl(value='',id='contact-tags'){
 const selected=contactTags(value),known=new Map();
 [...(state.contact_tags||[]),...selected].forEach(tag=>{if(!known.has(tag.toLocaleLowerCase()))known.set(tag.toLocaleLowerCase(),tag)});
 return `<section class="contact-tag-control" data-contact-tag-control><label for="${esc(id)}-select" class="contact-tag-label">Tagi kontaktu</label><select id="${esc(id)}-select" data-contact-tag-select><option value="">Wybierz istniejący tag…</option>${[...known.values()].sort((a,b)=>a.localeCompare(b)).map(tag=>`<option data-contact-tag-option value="${esc(tag)}" data-no-translate ${selected.some(value=>value.toLocaleLowerCase()===tag.toLocaleLowerCase())?'disabled':''}>${esc(tag)}</option>`).join('')}</select><div class="contact-tag-selected" data-selected-contact-tags>${contactTagChips(selected)}</div><div class="contact-tag-add"><input type="text" data-new-contact-tag maxlength="3000" aria-label="${esc(translateUiText('Nowy tag'))}" placeholder="Nowy tag"><button type="button" class="secondary" data-add-contact-tag>+ Dodaj tag</button></div><p class="hint">Wybierz tag z listy lub dodaj nowy. Możesz przypisać wiele tagów.</p><input id="${esc(id)}" name="tags" type="hidden" value="${esc(selected.join('; '))}"></section>`;
}
function contactTagChips(tags){return tags.map(tag=>`<span class="contact-tag-chip"><span data-no-translate>${esc(tag)}</span><button type="button" class="link" data-remove-contact-tag="${esc(tag)}" aria-label="${esc(translateUiText('Usuń tag')+': '+tag)}">×</button></span>`).join('')}
let adminTagsOpen=false;
function applyTagAdministrationChange(result){
 if(!result.old_name)return;
 const key=result.old_name.toLocaleLowerCase(),replace=value=>contactTags(contactTags(value).flatMap(tag=>tag.toLocaleLowerCase()===key?(result.name?[result.name]:[]):[tag]));
 for(const project of Object.values(simulationResults))for(const contact of project.contacts||[]){contact.tags=replace(contact);contact.target_group=contact.tags.join('; ')}
 try{const draft=JSON.parse(localStorage.getItem(builderDraftKey())||'null');if(draft){draft.audience_tags=replace(draft.audience_tags||draft.target_group||'');localStorage.setItem(builderDraftKey(),JSON.stringify(draft))}}catch{}
 if(contactGroupFilter==='group:'+result.old_name)contactGroupFilter=result.name?'group:'+result.name:'all';
 saveSimulationResults();
}
function renderAdministration(){
 const rows=state.tag_catalog||[];
 $('#content').innerHTML=renderTop('Administracja','Zarządzaj ustawieniami wspólnymi dla wszystkich projektów.')+`<details class="panel" id="admin-tags" ${adminTagsOpen?'open':''}><summary><strong>Edycja tagów</strong> <span class="badge gray">${rows.length}</span></summary><p class="hint">Dodawaj tagi do wyboru w kontaktach i kampaniach. Zmiana nazwy aktualizuje wszystkie przypisania.</p><form id="admin-add-tag" class="actions"><label for="admin-new-tag">Nowy tag</label><input id="admin-new-tag" name="name" maxlength="100" required><button class="primary" type="submit">+ Dodaj tag</button></form><div class="table-wrap"><table class="admin-tags-table"><thead><tr><th>Tag</th><th>Kontakty</th><th>Kampanie</th><th>Działanie</th></tr></thead><tbody>${rows.map(row=>`<tr><td><input data-admin-tag-name="${row.id}" value="${esc(row.name)}" maxlength="100" aria-label="${esc(translateUiText('Nazwa tagu'))}" data-no-translate></td><td>${row.contacts}</td><td>${row.campaigns}</td><td><div class="actions"><button type="button" class="secondary" data-admin-tag-save="${row.id}">Zapisz</button><button type="button" class="link danger" data-admin-tag-delete="${row.id}">Usuń tag</button></div></td></tr>`).join('')||'<tr><td colspan="4">Brak tagów. Dodaj pierwszy tag.</td></tr>'}</tbody></table></div></details>`;
 renderLanguageSettings();
 renderAdminLogs();
 const panel=$('#admin-tags');panel.ontoggle=()=>{if(panel.isConnected)adminTagsOpen=panel.open};
 $('#admin-add-tag').onsubmit=event=>{event.preventDefault();run(event.submitter,async()=>{await api('admin/tags',{action:'create',name:event.target.elements.name.value});await refresh();toast(translateUiText('Tag dodany.'))})};
 document.querySelectorAll('[data-admin-tag-save]').forEach(button=>button.onclick=()=>run(button,async()=>{const result=await api('admin/tags',{action:'rename',id:Number(button.dataset.adminTagSave),name:$(`[data-admin-tag-name="${button.dataset.adminTagSave}"]`).value});applyTagAdministrationChange(result);await refresh();toast(translateUiText('Tag zmieniony.'))}));
 document.querySelectorAll('[data-admin-tag-delete]').forEach(button=>button.onclick=()=>{
  const tag=rows.find(row=>row.id===Number(button.dataset.adminTagDelete));
  modal(`<h2>Usunąć tag?</h2><p data-no-translate><strong>${esc(tag.name)}</strong></p><p>Tag zostanie usunięty z katalogu, kontaktów i wyboru odbiorców kampanii. Kontakty pozostaną w bazie.</p>${tag.campaigns?'<p class="notice">Powiązane aktywne kampanie zostaną wstrzymane, a oczekujące wiadomości anulowane. Przed dalszą wysyłką sprawdź odbiorców.</p>':''}<div class="actions"><button type="button" class="primary danger" data-admin-tag-confirm>Usuń tag</button><button type="button" class="secondary close">Anuluj</button></div>`);
  $('[data-admin-tag-confirm]').onclick=event=>run(event.currentTarget,async()=>{const result=await api('admin/tags',{action:'delete',id:tag.id});applyTagAdministrationChange(result);$('#modal').close();await refresh();toast(translateUiText('Tag usunięty.'))});
 });
}
let adminLogsOpen=true,adminLogLevel='all';
const adminActivityStatuses={
 running:'W trakcie…',cancelling:'Przerywanie…',ready:'Do przeglądu',completed:'Zakończono',
 partial:'Ukończono częściowo',error:'Błąd',cancelled:'Zatrzymano',interrupted:'Przerwano',stale:'Przerwano',
};
function renderAdminLogs(){
 $('#content .topline').insertAdjacentHTML('afterend',`<details class="panel admin-logs" id="admin-logs" ${adminLogsOpen?'open':''}>
  <summary><strong>Dziennik działań Kaśki</strong></summary>
  <h3>Co Kaśka robi teraz</h3>
  <div data-admin-log-jobs></div>
  <h3>Historia działań</h3>
  <div class="admin-log-toolbar"><label>Poziom logów <select id="admin-log-level">
   <option value="all">Wszystkie wpisy</option><option value="info">Zdarzenia</option><option value="error">Błędy</option>
  </select></label><button type="button" class="secondary" id="admin-log-refresh">Odśwież logi</button></div>
  <p class="hint">Ostatnie 200 wpisów z wybranej kategorii. Błędy techniczne obejmują całą aplikację.</p>
  <p class="hint" data-admin-log-status role="status"></p><div class="table-wrap" data-admin-log-entries></div>
 </details>`);
 const panel=$('#admin-logs'), level=$('#admin-log-level'), button=$('#admin-log-refresh');
 const status=panel.querySelector('[data-admin-log-status]'), root=panel.querySelector('[data-admin-log-entries]');
 const jobsRoot=panel.querySelector('[data-admin-log-jobs]');
 level.value=adminLogLevel;
 const timestamp=new Intl.DateTimeFormat(uiLanguage==='en'?'en-GB':'pl-PL',{
  dateStyle:'short',timeStyle:'medium',timeZone:'Europe/Warsaw'
 });
 const renderMarkup=(element,markup)=>{
  if(element._markup===markup)return;
  element.innerHTML=markup;
  element._markup=markup;
 };
 let request;
 async function load(){
  request?.abort();
  const controller=new AbortController();
  request=controller;
  if(root._markup===undefined)status.textContent=translateUiText('Wczytywanie logów…');
  try{
   const response=await fetch('/api/admin/logs',{
    method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},
    body:JSON.stringify({level:level.value}),signal:controller.signal
   });
   if(!response.ok)throw Error();
   const {entries,jobs}=await response.json();
   if(!panel.isConnected||controller.signal.aborted)return;
   const jobsMarkup=jobs.map(job=>{
    const label=job.label||(job.kind==='opportunities'?'Wyszukiwanie okazji':
     ({searching:'Szukanie klientów',verifying:'Weryfikacja emaili',drafting:'Tworzenie szkiców'}[job.status]||'Prospecting'));
    const counted=job.total>0, completed=counted?Math.min(job.total,job.completed||0):0;
    return `<li><strong>${esc(translateUiText(label))}</strong>
      ${job.project_name?`<span data-no-translate> · ${esc(job.project_name)}</span>`:''}
      <span class="badge gray">${esc(translateUiText(adminActivityStatuses[job.status]||'W trakcie…'))}</span>
      ${job.stage?`<p class="hint">${esc(translateUiText(job.stage))}</p>`:''}
      ${counted?`<progress aria-label="${esc(translateUiText(label))}" value="${completed}" max="${job.total}"></progress> <span>${completed} / ${job.total}</span>`:''}</li>`;
   }).join('');
   renderMarkup(jobsRoot,jobsMarkup?`<ul class="admin-log-jobs">${jobsMarkup}</ul>`:
    `<p class="hint">${esc(translateUiText('Brak aktywnych operacji.'))}</p>`);
   status.textContent=entries.length?'':translateUiText('Brak wpisów w tej kategorii.');
   renderMarkup(root,entries.length?`<table><thead><tr><th>Data i godzina</th><th>Poziom</th><th>Komunikat</th></tr></thead><tbody>
    ${entries.map(row=>`<tr><td data-no-translate>${esc(timestamp.format(row.created*1000))}</td><td><span class="badge ${row.level==='error'?'warn':'gray'}">${row.level==='error'?'Błąd':'Zdarzenie'}</span></td>
     <td><span data-no-translate>${esc(row.detail)}</span>${row.status?` <span class="badge gray">${esc(translateUiText(adminActivityStatuses[row.status]||row.status))}</span>`:''}
     ${row.project_name?`<small data-no-translate>${esc(row.project_name)}</small>`:''}</td></tr>`).join('')}
   </tbody></table>`:'');
   syncLanguages();
  }catch{
   if(panel.isConnected&&!controller.signal.aborted)status.textContent=translateUiText('Nie udało się wczytać logów.');
  }finally{if(request===controller)request=null}
 }
 panel.pollActivity=()=>{if(!request&&!document.hidden)void load()};
 panel.ontoggle=()=>{
  if(!panel.isConnected||adminLogsOpen===panel.open)return;
  adminLogsOpen=panel.open;
  if(panel.open)void load();
  else request?.abort();
 };
 level.onchange=()=>{adminLogLevel=level.value;void load()};
 button.onclick=load;
 if(panel.open)void load();
}
setInterval(()=>$('#admin-logs[open]')?.pollActivity(),3000);
function syncContactTagControl(root,values){
 const storage=root.querySelector('[name=tags]'),selected=contactTags(values??storage.value);
 storage.value=selected.join('; ');
 root.querySelector('[data-selected-contact-tags]').innerHTML=contactTagChips(selected);
 root.querySelectorAll('[data-contact-tag-option]').forEach(option=>option.disabled=selected.some(tag=>tag.toLocaleLowerCase()===option.value.toLocaleLowerCase()));
 root.querySelector('[data-contact-tag-select]').value='';
 storage.dispatchEvent(new Event('input',{bubbles:true}));
}
document.addEventListener('change',event=>{
 if(!event.target.matches('[data-contact-tag-select]')||!event.target.value)return;
 const root=event.target.closest('[data-contact-tag-control]');
 const selected=contactTags([...contactTags(root.querySelector('[name=tags]').value),event.target.value]);
 if(selected.length>30){event.target.value='';toast('Kontakt może mieć maksymalnie 30 tagów.');return}
 syncContactTagControl(root,selected);
});
function addContactTag(root){
 const input=root.querySelector('[data-new-contact-tag]'),tags=contactTags(input.value),options=[...root.querySelectorAll('[data-contact-tag-option]')];
 if(!tags.length)return;
 if(tags.some(tag=>tag.length>100||/[\u0000-\u001f\u007f]/.test(tag))){toast('Tag: maksymalnie 100 znaków.');return}
 const chosen=contactTags([...contactTags(root.querySelector('[name=tags]').value),...tags.map(tag=>options.find(option=>option.value.toLocaleLowerCase()===tag.toLocaleLowerCase())?.value||tag)]);
 if(chosen.length>30){toast('Kontakt może mieć maksymalnie 30 tagów.');return}
 for(const tag of tags){
  const existing=options.find(option=>option.value.toLocaleLowerCase()===tag.toLocaleLowerCase());
  if(existing)continue;
  const option=document.createElement('option');option.dataset.contactTagOption='';option.setAttribute('data-no-translate','');option.value=tag;option.textContent=tag;
  root.querySelector('[data-contact-tag-select]').append(option);options.push(option);
 }
 input.value='';syncContactTagControl(root,chosen);input.focus();
}
document.addEventListener('click',event=>{const button=event.target.closest('[data-add-contact-tag]');if(button)addContactTag(button.closest('[data-contact-tag-control]'))});
document.addEventListener('click',event=>{const button=event.target.closest('[data-remove-contact-tag]');if(!button)return;const root=button.closest('[data-contact-tag-control]');syncContactTagControl(root,contactTags(root.querySelector('[name=tags]').value).filter(tag=>tag!==button.dataset.removeContactTag))});
document.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.matches('[data-new-contact-tag]')){event.preventDefault();addContactTag(event.target.closest('[data-contact-tag-control]'))}});
document.addEventListener('click',event=>{
 if(!event.target.closest('[data-action=sales-glossary]'))return;
 modal(`<h2>${esc(translateUiText('Słownik sprzedaży'))}</h2><dl class="sales-glossary" data-no-translate>${salesGlossaryEntries.map(([pl,en,descriptionPl,descriptionEn])=>`<dt><strong>${esc(uiLanguage==='en'?en:pl)}</strong>${pl!==en?` <small>(${esc(uiLanguage==='en'?pl:en)})</small>`:''}</dt><dd>${esc(uiLanguage==='en'?descriptionEn:descriptionPl)}</dd>`).join('')}</dl><p class="hint"><a href="https://www.salesforce.com/blog/small-business/prospect-vs-lead/" target="_blank" rel="noopener noreferrer">Salesforce · Lead / Prospect / Sales opportunity ↗</a></p>`);
});
function contactGroupForm(id){
 const contact=state.contacts.find(c=>c.id===id);if(!contact)return;
 modal(`<h2>Tagi kontaktu</h2><p data-no-translate>${esc(contact.name)} · ${esc(contact.email)}</p><form id="contact-group-form">${contactTagsControl(contact.tags||'')}<p class="hint">Pozostaw puste, aby usunąć wszystkie tagi kontaktu.</p><div class="actions"><button class="primary">Zapisz tagi</button><button type="button" class="secondary close">Anuluj</button></div></form>`);
 $('#contact-group-form').onsubmit=e=>{e.preventDefault();run(e.submitter,async()=>{await api('contact/tags',{id,tags:e.target.elements.tags.value});$('#modal').close();await refresh();toast('Tagi kontaktu zapisane.')})};
}
function manualContactButton(company='',website='',label='Dodaj kontakt ręcznie'){
 return `<button type="button" class="secondary" data-manual-contact-company="${esc(company)}" data-contact-website="${esc(website)}">${esc(label)}</button>`;
}

function contactLocationFields(prefix,{website='',address=''}={}){
 return `<label for="${prefix}-website">Strona internetowa</label><input id="${prefix}-website" name="website" inputmode="url" maxlength="2048" value="${esc(website)}" placeholder="firma.pl">
 <label for="${prefix}-address">Adres</label><textarea id="${prefix}-address" name="address" rows="2" maxlength="600">${esc(address)}</textarea>`;
}

function contactIntakeMarkup(text){
 return `<section class="contact-intake">
   <label for="contact-intake-text">Wklej dane kontaktu lub obraz</label>
   <textarea id="contact-intake-text" rows="4" maxlength="5000" placeholder="Podpis e-mail, zdjęcie wizytówki lub zrzut ekranu">${esc(text)}</textarea>
   <div class="contact-intake-image" data-contact-intake-image hidden>
    <img alt="${esc(translateUiText('Wklejony obraz kontaktu'))}">
    <button type="button" class="link" data-contact-intake-remove-image>Usuń obraz</button>
   </div>
   <button type="button" class="secondary" data-contact-intake-parse>Rozdziel dane</button>
   <p class="hint" role="status" data-contact-intake-feedback></p>
  </section>`;
}

function contactRefreshMarkup(){
 return `<div class="actions"><button type="button" class="secondary" data-contact-refresh>Zaktualizuj dane</button></div>
 <div data-contact-refresh-result aria-live="polite"></div>`;
}

function bindContactRefresh(form,active,project_id){
 const button=form.querySelector('[data-contact-refresh]'),result=form.querySelector('[data-contact-refresh-result]');
 const labels={name:'Imię i nazwisko',company:'Firma',role:'Stanowisko',email:'E-mail',phone:'Telefon',website:'Strona internetowa',address:'Adres'};
 const identity=['name','company','website','email'];
 const value=key=>form.elements.namedItem(key).value;
 form.addEventListener('input',event=>{if(identity.includes(event.target.name))result.replaceChildren()});
 button.onclick=()=>run(button,async()=>{
  const previous=Object.fromEntries(Object.keys(labels).map(key=>[key,value(key)]));
  const sameContact=()=>active()&&identity.every(key=>value(key)===previous[key]);
  const query=Object.fromEntries(identity.map(key=>[key,previous[key].trim()]));
  if(!(query.name&&(query.company||query.website))&&!query.email){
   result.textContent=translateUiText('Podaj imię i nazwisko oraz firmę lub jej stronę albo wpisz służbowy e-mail.');
   return;
  }
  result.textContent=translateUiText('Wyszukiwanie aktualnych danych kontaktu')+'…';
  try{
   const {fields,sources}=await api('contacts/refresh',{...query,project_id});
   if(!sameContact()){if(active())result.replaceChildren();return}
   const changes=Object.keys(labels).filter(key=>fields[key]&&fields[key]!==previous[key]&&value(key)===previous[key]);
   if(!changes.length){
    result.textContent=translateUiText(Object.keys(fields).length?'Znalezione dane już są w formularzu.':'Brak danych dla tej osoby w znalezionych źródłach.');
    return;
   }
   result.innerHTML=`<p><strong>Proponowane aktualizacje</strong></p><ul>${changes.map(key=>
    `<li><span>${esc(labels[key])}</span> · <strong data-no-translate>${esc(fields[key])}</strong>
     ${sourceLink(sources[key],'Źródło')}</li>`).join('')}</ul>
    <button type="button" class="secondary" data-apply-contact-refresh>Wstaw dane do formularza</button>`;
   result.querySelector('[data-apply-contact-refresh]').onclick=()=>{
    if(!sameContact()){result.replaceChildren();return}
    const applicable=changes.filter(key=>value(key)===previous[key]);
    applicable.forEach(key=>form.elements.namedItem(key).value=fields[key]);
    result.textContent=translateUiText(applicable.length?'Dane wstawione. Sprawdź je i zapisz kontakt.':'Znalezione dane już są w formularzu.');
   };
   syncLanguages();
  }catch(failure){if(sameContact())result.textContent=translateUiText(failure.message)}
 });
}

function showManualContactForm({company='',website='',text=''}={}){
 const epoch=simulationEpoch,project_id=state.seller_project.id;
 modal(`<h2>Dodaj kontakt</h2><form id="contact-form">
  ${contactIntakeMarkup(text)}
  <div class="row">
   <div><label for="new-contact-name">Imię i nazwisko</label><input id="new-contact-name" name="name" maxlength="250"></div>
   <div><label for="new-contact-email">E-mail</label><input id="new-contact-email" name="email" type="email" maxlength="254" required></div>
  </div>
  <label for="new-contact-phone">Telefon</label><input id="new-contact-phone" name="phone" type="tel" maxlength="45">
  <div class="row">
   <div><label for="new-contact-company">Firma</label><input id="new-contact-company" name="company" maxlength="250" value="${esc(company)}"></div>
   <div><label for="new-contact-role">Stanowisko</label><input id="new-contact-role" name="role" maxlength="250"></div>
  </div>
  ${contactLocationFields('new-contact',{website})}
  ${contactRefreshMarkup()}
  ${contactTagsControl()}
  <label for="new-contact-notes">Notatki</label><textarea id="new-contact-notes" name="notes" maxlength="1200"></textarea>
  <p class="error" role="alert" data-contact-intake-error></p>
  <div class="actions"><button type="submit" class="primary">Zapisz kontakt</button><button type="button" class="secondary" data-contact-intake-cancel>Anuluj</button></div>
 </form>`);
 const form=$('#contact-form'),error=form.querySelector('[data-contact-intake-error]');
 const active=()=>form.isConnected&&$('#modal').open&&epoch===simulationEpoch&&project_id===state.seller_project.id;
 bindContactIntake(form,active);
 bindContactRefresh(form,active,project_id);
 form.querySelector('[data-contact-intake-cancel]').onclick=()=>$('#modal').close();
 form.onsubmit=event=>{
  event.preventDefault();
  if(!active())return;
  void run(event.submitter,async()=>{
   error.textContent='';
   try{
    await api('contacts/manual',{...Object.fromEntries(new FormData(form)),project_id});
    if(active())$('#modal').close();
    await refresh();
    toast(translateUiText('Kontakt zapisany.'));
   }catch(failure){if(active())error.textContent=translateUiText(failure.message)}
  });
 };
 syncLanguages();
}

async function prepareContactImage(file){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Wklej obraz PNG, JPEG lub WebP.');
 if(file.size>20_000_000)throw Error('Obraz kontaktu jest zbyt duży.');
 const bitmap=await createImageBitmap(file).catch(()=>{throw Error('Nie udało się odczytać obrazu kontaktu.')});
 try{
  const scale=Math.min(1,2400/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const context=canvas.getContext('2d',{alpha:false});
  context.fillStyle='#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  for(const quality of [0.94,0.84,0.72]){
   const result=canvas.toDataURL('image/jpeg',quality);
   if(result.startsWith('data:image/jpeg;base64,')&&result.length<=1_800_000)return result;
  }
  throw Error('Obraz kontaktu jest zbyt duży.');
 }finally{bitmap.close()}
}

function bindContactIntake(form,active,{mergeNotes=false}={}){
 const source=form.querySelector('#contact-intake-text'),parse=form.querySelector('[data-contact-intake-parse]');
 const feedback=form.querySelector('[data-contact-intake-feedback]'),error=form.querySelector('[data-contact-intake-error]');
 const preview=form.querySelector('[data-contact-intake-image]'),thumbnail=preview.querySelector('img');
 let attempt=0,image='';
 function resetInput(){
  attempt++;image='';preview.hidden=true;thumbnail.removeAttribute('src');
  parse.disabled=false;feedback.textContent='';error.textContent='';
 }
 async function split(){
  const input=source.value.trim();
  const imageToRead=image;
  if((!input&&!imageToRead)||!active())return;
  const request=++attempt,previous=Object.fromEntries(new FormData(form));
  parse.disabled=true;error.textContent='';
  feedback.textContent=translateUiText(imageToRead?'Odczytuję obraz kontaktu…':'Rozdzielam dane kontaktu…');
  try{
   const {fields,transcript}=await api('contacts/parse',imageToRead?{image:imageToRead}:{text:input});
   if(!active()||request!==attempt)return;
   if(imageToRead&&transcript)source.value=transcript;
   for(const [key,value] of Object.entries(fields)){
    const field=form.elements.namedItem(key);
    if(!field||field.value!==previous[key])continue;
    if(mergeNotes&&key==='notes'&&field.value){
     if(!field.value.includes(value))field.value+='\n'+value;
    }else field.value=value;
   }
   feedback.textContent=translateUiText(Object.keys(fields).length?'Sprawdź uzupełnione pola przed zapisaniem.':'Uzupełnij brakujące pola ręcznie.');
  }catch(failure){
   if(active()&&request===attempt){feedback.textContent='';error.textContent=translateUiText(failure.message)}
  }finally{if(request===attempt)parse.disabled=false}
 }
 source.oninput=resetInput;
 preview.querySelector('[data-contact-intake-remove-image]').onclick=()=>{
  resetInput();source.focus();
 };
 source.onpaste=event=>{
  const clipboard=event.clipboardData;
  const file=[...(clipboard?.files||[])].find(file=>file.type.startsWith('image/'))||
    [...(clipboard?.items||[])].find(item=>item.kind==='file'&&item.type.startsWith('image/'))?.getAsFile();
  if(!file){setTimeout(()=>void split(),0);return}
  event.preventDefault();
  resetInput();
  const request=attempt;
  parse.disabled=true;feedback.textContent=translateUiText('Odczytuję obraz kontaktu…');
  void prepareContactImage(file).then(encoded=>{
   if(!active()||request!==attempt)return;
   image=encoded;thumbnail.src=image;preview.hidden=false;source.value='';
   return split();
  }).catch(failure=>{
   if(!active()||request!==attempt)return;
   feedback.textContent='';error.textContent=translateUiText(failure.message);
  }).finally(()=>{if(request===attempt)parse.disabled=false});
 };
 parse.onclick=()=>void split();
 if(source.value)void split();
}

document.addEventListener('click',event=>{
 const button=event.target.closest('[data-manual-contact-company]');
 if(button)showManualContactForm({company:button.dataset.manualContactCompany,website:button.dataset.contactWebsite});
});

let pendingContactIntake;
function openPendingContactIntake(){
 if(!state||!pendingContactIntake)return;
 const {id,draft}=pendingContactIntake;
 pendingContactIntake=null;
 const url=new URL(location.href);
 if(url.searchParams.get('contactIntake')!==id)return;
 url.searchParams.delete('contactIntake');
 history.replaceState(null,'',url);
 if(draft&&typeof draft.text==='string'&&draft.text.trim()&&draft.text.length<=5000){
  if(draft.target){
   const {contactId,projectId,generation}=draft.target;
   const contact=state.contacts.find(row=>row.id===contactId);
   if(projectId!==state.seller_project.id||generation!==(state.simulation_generation||'')||!contact){
    toast(translateUiText('Wróć do projektu kontaktu i otwórz jego źródło ponownie.'));
    return;
   }
   showContactEditForm(contact,draft.text);
  }else showManualContactForm({text:draft.text,website:typeof draft.website==='string'?draft.website:''});
 }else toast(translateUiText('Zaznaczenie wygasło. Odczytaj je ponownie w Outreach.'));
}

window.addEventListener('message',event=>{
 if(event.source!==window||event.origin!==location.origin||event.data?.type!=='KATIE_CONTACT_INTAKE')return;
 const {id,draft}=event.data;
 if(id!==new URLSearchParams(location.search).get('contactIntake'))return;
 pendingContactIntake={id,draft};
 openPendingContactIntake();
});

document.addEventListener('click',event=>{
 const details=event.target.closest('[data-action=contact-details]');
 if(details){
  const contact=state.contacts.find(row=>row.id===Number(details.dataset.id));
  if(contact)void showContactDetails(contact);
  return;
 }
 const button=event.target.closest('[data-action=contact-edit]');if(!button)return;
 const id=Number(button.dataset.id),contact=state.contacts.find(row=>row.id===id);
 if(contact)showContactEditForm(contact);
});

function openContactFromRoute(){
 if(!state||view!=='contacts'||pendingContactId===null)return;
 const contact=state.contacts.find(row=>row.id===pendingContactId);
 pendingContactId=null;
 if(contact)void showContactDetails(contact);
 else{
  history.replaceState(null,'','#contacts');
  toast(translateUiText('Nie znaleziono kontaktu w tym projekcie.'));
 }
}

$('#modal').addEventListener('close',()=>{
 if(!$('#modal').open&&view==='contacts'&&contactIdFromHash(location.hash))history.replaceState(null,'','#contacts');
});

async function showContactDetails(contact){
 modal(`<h2>Szczegóły kontaktu</h2><p data-no-translate><strong>${esc(contact.name)}</strong> · ${esc(contact.email)}</p>
 ${contactResearchDetails(contact.research_data,true,contact.id)}
 <h3>Historia wysyłki</h3><div id="contact-send-history"><p class="hint" role="status">Wczytywanie historii…</p></div>`);
 const content=$('#contact-send-history');
 syncLanguages();
 try{
  let queues=[];
  if(contact.id>0){
   const response=await fetch('/api/contact/history?'+new URLSearchParams({id:contact.id}));
   if(!response.ok)throw Error();
   ({queues}=await response.json());
  }
  if(!content.isConnected||!$('#modal').open)return;
  const formatter=new Intl.DateTimeFormat(uiLanguage==='en'?'en-GB':'pl-PL',{
   dateStyle:'short',timeStyle:'short',timeZone:'Europe/Warsaw',
  });
  const time=value=>value==null?'—':esc(formatter.format(value*1000));
  const channels={email:'E-mail',linkedin:'LinkedIn',manual:'Manual interaction'};
  content.innerHTML=queues.map((queue,index)=>`<details class="signal-card" ${index===0?'open':''}>
   <summary><strong data-no-translate>${queue.status==='deleted'?esc(queue.name):
    `<a class="link" data-contact-campaign-link href="${campaignHash(queue.id)}">${esc(queue.name)}</a>`}</strong> · ${esc(channels[queue.channel]||queue.channel)}
   · <span>Wysłane wiadomości</span> ${queue.sent} / ${queue.messages.length}
   ${queue.status==='deleted'?'<span class="badge gray">Usunięta kampania</span>':''}</summary>
   <div class="table-wrap"><table><thead><tr><th>Krok</th><th>Temat</th><th>Status</th><th>Planowana wysyłka</th><th>Data wysłania</th></tr></thead>
   <tbody>${queue.messages.map(message=>`<tr><td>${message.position+1}</td>
    <td><span data-no-translate>${esc(message.subject)}</span>${message.error?`<small data-no-translate>${esc(message.error)}</small>`:''}</td>
    <td>${badge(message.status)}${message.deleted?'<small>Usunięto z kolejki</small>':''}</td>
    <td data-no-translate>${time(message.due)}</td><td data-no-translate>${time(message.sent_at)}</td></tr>`).join('')}</tbody></table></div>
  </details>`).join('')||'<p class="hint">Brak wiadomości do tego kontaktu.</p>';
  content.onclick=event=>{
   const link=event.target.closest('[data-contact-campaign-link]');
   if(link&&event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey)$('#modal').close();
  };
  syncLanguages();
 }catch{
  if(content.isConnected)content.textContent=translateUiText('Nie udało się wczytać historii wysyłki.');
 }
}
function confirmRecordRemoval({title,name,description,scopeNotice,label,path,data,success}){
 modal(`<h2>${esc(title)}</h2><p data-no-translate><strong>${esc(name)}</strong></p><p>${esc(description)}</p>
 ${scopeNotice?`<p>${esc(scopeNotice)}</p>`:''}
 <div class="actions"><button type="button" class="secondary" data-record-cancel>Anuluj</button>
 <button type="button" class="primary danger" data-record-confirm>${esc(label)}</button></div>`);
 $('[data-record-cancel]').onclick=()=>$('#modal').close();
 const confirm=$('[data-record-confirm]'),epoch=simulationEpoch;
 confirm.onclick=()=>run(confirm,async()=>{
  if(epoch!==simulationEpoch||data.project_id!==state.seller_project.id)throw Error(translateUiText('Projekt lub tryb aplikacji się zmienił. Otwórz listę ponownie.'));
  await api(path,data);
  if(confirm.isConnected)$('#modal').close();
  await refresh();
  toast(translateUiText(success));
 });
 syncLanguages();
}

function showRemovalTrash(title,rows,path,project_id){
 modal(`<h2>${esc(title)}</h2>${rows.length?`<ul>${rows.map((row,index)=>`<li class="actions">
 <span data-no-translate>${esc(row.name)}${row.email?' · '+esc(row.email):''}</span>
 <button type="button" class="secondary" data-restore-record="${index}">Przywróć</button></li>`).join('')}</ul>`:'<p>Kosz jest pusty.</p>'}`);
 const epoch=simulationEpoch;
 const buttons=$('#modal-content').querySelectorAll('[data-restore-record]');
 buttons.forEach(button=>button.onclick=()=>run(button,async()=>{
  if(epoch!==simulationEpoch||project_id!==state.seller_project.id)throw Error(translateUiText('Projekt lub tryb aplikacji się zmienił. Otwórz listę ponownie.'));
  const row=rows[Number(button.dataset.restoreRecord)];
  buttons.forEach(item=>item.disabled=true);
  try{
   await api(path,{project_id,...(row.id===undefined?{key:row.key}:{id:row.id})});
   await refresh();
  }finally{buttons.forEach(item=>item.disabled=false)}
  if(button.isConnected&&$('#modal').open)showRemovalTrash(title,rows.filter(item=>item!==row),path,project_id);
  toast(translateUiText('Przywrócono z kosza.'));
 }));
 syncLanguages();
}

document.addEventListener('click',event=>{
 const button=event.target.closest('[data-delete-contact]');
 if(!button)return;
 const contact=state.contacts.find(row=>row.id===Number(button.dataset.deleteContact));
 if(!contact)return;
 confirmRecordRemoval({title:'Usunąć kontakt?',name:contact.name+' · '+contact.email,
  description:'Oczekujące działania dla tego kontaktu zostaną anulowane. Kontakt można przywrócić z kosza.',
  scopeNotice:state.seller_project.share_contacts?'Ten kontakt jest współdzielony. Zniknie z list wszystkich projektów korzystających ze wspólnej bazy kontaktów.':'',
  label:'Usuń kontakt',path:'contacts/delete',data:{id:contact.id,project_id:state.seller_project.id},success:'Kontakt przeniesiono do kosza.'});
});

function showContactEditForm(contact,text=''){
 const {id}=contact,epoch=simulationEpoch,project_id=state.seller_project.id;
 modal(`<h2>Edytuj kontakt</h2><form id="contact-edit-form">
 ${text?`<p><span>Kontakt do uzupełnienia</span> · <strong data-no-translate>${esc(contact.name)} · ${esc(contact.email)}</strong></p>${contactIntakeMarkup(text)}`:''}
 <label for="edit-contact-name">Imię i nazwisko</label><input id="edit-contact-name" name="name" required value="${esc(contact.name)}">
 <label for="edit-contact-email">E-mail</label><input id="edit-contact-email" name="email" type="email" maxlength="254" required value="${esc(contact.email)}">
 <label for="edit-contact-phone">Telefon</label><input id="edit-contact-phone" name="phone" type="tel" maxlength="45" value="${esc(contact.research_data?.work_phone||'')}">
 <div class="row">
  <div><label for="edit-contact-company">Firma</label><input id="edit-contact-company" name="company" value="${esc(contact.company)}"></div>
  <div><label for="edit-contact-role">Stanowisko</label><input id="edit-contact-role" name="role" value="${esc(contact.role)}"></div>
 </div>
 <div class="actions"><button type="button" class="secondary" data-contact-hunter>Pobierz dane z Huntera</button></div>
 <div data-contact-hunter-result aria-live="polite"></div>
 ${contactLocationFields('edit-contact',contact.research_data||{})}
 ${contactRefreshMarkup()}
 ${contactTagsControl(contact.tags||'','edit-contact-tags')}
 <label for="edit-contact-notes">Notatki</label><textarea id="edit-contact-notes" name="notes">${esc(contact.notes)}</textarea>
 <p class="error" role="alert" data-contact-intake-error></p>
 <div class="actions"><button class="primary">Zapisz kontakt</button><button type="button" class="secondary" data-contact-intake-cancel>Anuluj</button><button type="button" class="link danger" data-delete-contact="${id}">Usuń kontakt</button></div></form>`);
 const form=$('#contact-edit-form');
 const active=()=>form.isConnected&&$('#modal').open&&epoch===simulationEpoch&&project_id===state.seller_project.id;
 bindContactRefresh(form,active,project_id);
 const error=form.querySelector('[data-contact-intake-error]');
 const email=form.elements.email,hunter=form.querySelector('[data-contact-hunter]'),suggestions=form.querySelector('[data-contact-hunter-result]');
 email.oninput=()=>suggestions.replaceChildren();
 hunter.onclick=()=>{
  if(!email.reportValidity())return;
  const requestedEmail=email.value.trim().toLowerCase();
  run(hunter,async()=>{
   suggestions.textContent='Pobieram dane z Huntera…';
   try{
    const {fields,simulated}=await api('contact/hunter',{id,email:requestedEmail});
    if(!form.isConnected||email.value.trim().toLowerCase()!==requestedEmail)return;
    const labels={name:'Imię i nazwisko',phone:'Telefon',company:'Firma',role:'Stanowisko'};
    const found=Object.keys(labels).filter(key=>fields[key]);
    if(!found.length){suggestions.textContent='Hunter nie znalazł danych dla tego adresu.';return}
    suggestions.innerHTML=`<p><strong>${simulated?'Dane testowe Huntera':'Dane z Huntera'}</strong></p>
     <ul>${found.map(key=>`<li>${labels[key]}: <span data-no-translate>${esc(fields[key])}</span></li>`).join('')}</ul>
     <button type="button" class="secondary" data-apply-hunter>Wstaw dane do formularza</button>`;
    suggestions.querySelector('[data-apply-hunter]').onclick=()=>{
     for(const key of found)form.elements[key].value=fields[key];
     suggestions.textContent='Dane wstawione. Sprawdź je i zapisz kontakt.';
    };
   }catch(error){suggestions.replaceChildren();throw error}
  });
 };
 form.onsubmit=e=>{
  e.preventDefault();
  if(!active())return;
  void run(e.submitter,async()=>{
   error.textContent='';
   try{
    await api('contact/update',{...Object.fromEntries(new FormData(form)),id,project_id});
    if(active())$('#modal').close();
    await refresh();
    toast(translateUiText('Kontakt zapisany.'));
   }catch(failure){if(active())error.textContent=translateUiText(failure.message)}
  });
 };
 form.querySelector('[data-contact-intake-cancel]').onclick=()=>$('#modal').close();
 if(text)bindContactIntake(form,active,{mergeNotes:true});
 syncLanguages();
}
function bulkContactTagsPanel({id,count,tags,tagId,clearAttribute,applyAttribute,extra=''}){
 return `<div id="${id}" class="contact-bulk-panel"><div class="actions"><span><span>Zaznaczono kontaktów:</span> <strong id="${id==='contact-bulk-panel'?'contact-bulk-count':'lead-bulk-count'}">${count}</strong></span><button type="button" class="link" ${clearAttribute}>Odznacz wszystkie</button></div>${contactTagsControl(tags,tagId)}<p class="hint">Tagi zostaną dodane do zaznaczonych osób. Dotychczasowe tagi i statusy pozostaną zachowane. Checkbox w nagłówku zaznacza tylko widoczne kontakty.</p><button type="button" class="primary" ${applyAttribute}>Przypisz tagi do zaznaczonych</button>${extra}</div>`;
}
function renderContactsView(){
 const scope=state.seller_project.id+':'+monitoringSimulation;
 if(contactBulkScope!==scope){contactBulkSelected.clear();contactBulkScope=scope}
 const known=new Set(state.contacts.map(contact=>contact.id));for(const id of contactBulkSelected)if(!known.has(id))contactBulkSelected.delete(id);
 if(document.activeElement?.closest('#contact-bulk-panel')?.querySelector('[data-contact-tag-select]')&&document.activeElement.matches('input,select'))return;
 const actions=`<div class="actions contacts-header-actions">
  <button type="button" class="primary" data-action="new-contact">Dodaj kontakt ręcznie</button>
  <button type="button" class="secondary" data-action="import">Import CSV</button>
  <button type="button" class="secondary" data-contact-trash>Kosz</button>
 </div>`;
 $('#content').innerHTML=renderTop('Kontakty','Twoja baza. Twoje relacje.',actions)+`<section class="panel"><div class="filters"><input id="search" class="search" value="${esc(contactSearch)}" placeholder="Szukaj osoby, firmy, adresu lub tagu…" aria-label="Szukaj kontaktu"><select id="contact-group-filter" aria-label="Filtr tagów"><option value="all">Wszystkie tagi</option><option value="ungrouped">Bez tagów</option>${(state.contact_tags||[]).map(tag=>`<option value="${esc('group:'+tag)}" data-no-translate>${esc(tag)}</option>`).join('')}</select></div><label class="contact-bulk-toggle"><input type="checkbox" data-contact-bulk-toggle ${contactBulkMode?'checked':''} ${contactBulkBusy?'disabled':''}><span>Operacje zbiorcze</span></label>${contactBulkMode?bulkContactTagsPanel({id:'contact-bulk-panel',count:contactBulkSelected.size,tags:contactBulkTags,tagId:'bulk-contact-tags',clearAttribute:'data-contact-bulk-clear',applyAttribute:'data-contact-bulk-apply'}):''}<div class="table-wrap"><table><thead><tr>${contactBulkMode?`<th class="contact-bulk-check"><input type="checkbox" data-contact-bulk-all aria-label="${esc(translateUiText('Zaznacz wszystkie widoczne kontakty'))}" ${contactBulkBusy?'disabled':''}></th>`:''}<th>Osoba</th><th>Firma / stanowisko</th><th>Tagi</th><th>Status</th><th>Działanie</th></tr></thead><tbody id="contacts-body"></tbody></table></div></section>`;
 $('[data-contact-trash]').onclick=()=>showRemovalTrash('Kosz kontaktów',state.contact_trash||[],'contacts/restore',state.seller_project.id);
 $('#contact-group-filter').value=contactGroupFilter;if($('#contact-group-filter').selectedIndex<0){contactGroupFilter='all';$('#contact-group-filter').value='all'}
 renderContacts(contactSearch);
 $('#search').oninput=event=>{contactSearch=event.target.value;renderContacts(contactSearch)};
 $('#contact-group-filter').onchange=event=>{contactGroupFilter=event.target.value;renderContacts(contactSearch)};
 $('[data-contact-bulk-toggle]').onchange=event=>{if(contactBulkBusy)return;contactBulkMode=event.target.checked;contactBulkSelected.clear();renderContactsView()};
 const clear=$('[data-contact-bulk-clear]');if(clear)clear.onclick=()=>{contactBulkSelected.clear();renderContacts(contactSearch)};
 const apply=$('[data-contact-bulk-apply]');if(apply)apply.onclick=()=>run(null,applyBulkContactTags);
 if(contactBulkBusy)$('#contact-bulk-panel')?.querySelectorAll('input,select,button').forEach(input=>input.disabled=true);
}
function syncContactBulkControls(){
 const count=$('#contact-bulk-count');if(count)count.textContent=contactBulkSelected.size;
 const visible=visibleContacts(),selected=visible.filter(contact=>contactBulkSelected.has(contact.id)).length,all=$('[data-contact-bulk-all]');
 if(all){all.checked=!!visible.length&&selected===visible.length;all.indeterminate=selected>0&&selected<visible.length;all.disabled=contactBulkBusy||!visible.length}
 const apply=$('[data-contact-bulk-apply]');if(apply)apply.disabled=contactBulkBusy||!contactBulkSelected.size||!contactBulkTags.length;
 const clear=$('[data-contact-bulk-clear]');if(clear)clear.disabled=contactBulkBusy||!contactBulkSelected.size;
}
document.addEventListener('input',event=>{if(event.target.name==='tags'&&event.target.closest('#contact-bulk-panel')){contactBulkTags=contactTags(event.target.value);syncContactBulkControls()}});
document.addEventListener('change',event=>{
 if(contactBulkBusy)return;
 if(event.target.matches('[data-contact-bulk-id]')){const id=Number(event.target.dataset.contactBulkId);event.target.checked?contactBulkSelected.add(id):contactBulkSelected.delete(id);syncContactBulkControls()}
 if(event.target.matches('[data-contact-bulk-all]')){for(const contact of visibleContacts())event.target.checked?contactBulkSelected.add(contact.id):contactBulkSelected.delete(contact.id);renderContacts(contactSearch)}
});
async function applyBulkContactTags(){
 if(contactBulkBusy)return;
 const ids=[...contactBulkSelected],tags=[...contactBulkTags],project_id=state.seller_project.id;
 if(!ids.length||!tags.length)throw Error(translateUiText('Wybierz kontakty i co najmniej jeden tag.'));
 if(state.contacts.filter(contact=>ids.includes(contact.id)).some(contact=>contactTags([...contactTags(contact),...tags]).length>30))throw Error(translateUiText('Kontakt może mieć maksymalnie 30 tagów.'));
 contactBulkBusy=true;renderContactsView();
 try{
  const stored=ids.filter(id=>id>0),local=ids.filter(id=>id<0);
  if(stored.length)await api('contacts/tags/bulk',{ids:stored,tags});
  if(local.length)await api('contacts/tags/bulk',{ids:local,tags,project_id});
  contactBulkSelected.clear();await refresh();toast(translateUiText('Zaktualizowano kontakty:')+' '+ids.length);
 }finally{contactBulkBusy=false;if(view==='contacts')renderContactsView()}
}
function visibleContacts(q=contactSearch){q=q.toLowerCase();return state.contacts.filter(c=>(contactGroupFilter==='all'||(contactGroupFilter==='ungrouped'?!contactTags(c).length:contactTags(c).some(tag=>'group:'+tag===contactGroupFilter)))&&[c.name,c.email,c.research_data?.work_phone,c.research_data?.website,c.research_data?.address,c.company,c.role,contactTags(c).join(' ')].join(' ').toLowerCase().includes(q))}
function contactStatusControl(contact){
 if(contact.status==='unsubscribed')return badge(contact.status);
 const pauseOption=contact.status==='paused'?'<option value="active">Anuluj wstrzymanie</option>':'<option value="paused">Wstrzymaj</option>';
 return `<select class="contact-status-select" data-contact-status="${contact.id}" aria-label="Status kontaktu">
  <option value="${esc(contact.status)}" selected>${esc(labels[contact.status]||contact.status)}</option>
  ${contact.status==='blocked'?'<option value="unblock">Odblokuj</option>':`${pauseOption}<option value="blocked">Blokuj</option>`}
 </select>`;
}
document.addEventListener('change',event=>{
 const field=event.target;
 if(!field.matches('#contacts-body [data-contact-status]'))return;
 const id=Number(field.dataset.contactStatus),status=field.value,previous=field.options[0].value;
 if(status===previous)return;
 void run(field,async()=>{
  try{
   await api('contact/status',{id,status});
   await refresh();
   toast(translateUiText({blocked:'Kontakt zablokowany.',unblock:'Kontakt odblokowany.',active:'Wstrzymanie kontaktu anulowane.'}[status]||'Zatrzymano dalsze wiadomości do kontaktu'));
  }finally{if(field.isConnected)field.value=previous}
 });
});
function renderContacts(q){
 $('#contacts-body').innerHTML=visibleContacts(q).map(c=>{
  const phone=c.research_data?.work_phone||'';
  const dial=phone.startsWith('+')?'+'+phone.replace('(0)','').replace(/\D/g,''):phone.replace(/\D/g,'');
  return `<tr>${contactBulkMode?`<td class="contact-bulk-check"><input type="checkbox" data-contact-bulk-id="${c.id}" aria-label="Zaznacz kontakt" ${contactBulkSelected.has(c.id)?'checked':''} ${contactBulkBusy?'disabled':''}></td>`:''}
  <td><strong>${esc(c.name)}</strong>${c.simulated?'<span class="badge warn">Symulacja</span>':''}<small>${esc(c.email)}</small>
   ${phone?`<small><a href="tel:${esc(dial)}" data-no-translate>${esc(phone)}</a></small>`:''}${contactResearchDetails(c.research_data,false,c.id)}</td>
  <td>${esc(c.company)||'—'}<small>${esc(c.role)}</small></td>
  <td><span data-no-translate>${contactTags(c).map(tag=>`<span class="badge gray">${esc(tag)}</span>`).join(' ')||esc(translateUiText('Bez tagów'))}</span><br>
   <button class="link" data-action="contact-group" data-id="${c.id}">Edytuj tagi</button></td>
  <td>${contactStatusControl(c)}</td>
  <td><button class="link" data-action="contact-details" data-id="${c.id}">Szczegóły kontaktu</button>
   <button type="button" class="link danger" data-delete-contact="${c.id}">Usuń kontakt</button>
   ${c.id>0?`<button class="link" data-action="contact-edit" data-id="${c.id}">Edytuj kontakt</button>`:''}</td></tr>`;
 }).join('')||'<tr><td colspan="'+(contactBulkMode?6:5)+'">'+translateUiText('Brak kontaktów. Dodaj osobę lub zaimportuj plik CSV.')+'</td></tr>';
 syncContactBulkControls();
}

