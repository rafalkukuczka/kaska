// Local simulation results belong to one copy of the workspace.
let monitoringSimulation=true,simulationEpoch=0;
try{monitoringSimulation=(localStorage.getItem('kaska-simulation')||localStorage.getItem('kaska-monitoring-simulation'))!=='off'}catch{}
let simulationResults={};
let simulationResultsGeneration;
let simulationIdSequence=0;
// IDs for fictional local results only; these are never authentication tokens.
function simulationResultId(){
 const id=typeof globalThis.crypto?.randomUUID==='function'?globalThis.crypto.randomUUID():Date.now().toString(36)+'-'+(++simulationIdSequence).toString(36)+'-'+Math.random().toString(36).slice(2);
 return 'sim-'+id;
}
try{
 simulationResults=JSON.parse(sessionStorage.getItem('kaska-data-simulation-results')||'{}');
 simulationResultsGeneration=sessionStorage.getItem('kaska-data-simulation-generation');
}catch{}
const simulatedFetchPaths=new Set(['discover/opportunities/start','discover/opportunities/cancel','discover/contacts/search','lead-search/contact-search','prospecting/search','prospecting/verify','research','ai/proof-points','library/discover','library/add','sync']);
function shouldSimulateRequest(path,data){
 if(path==='prospecting/candidates/bulk'&&String(data?.id).startsWith('sim-')){
  if(!monitoringSimulation)throw Error('Włącz symulację, aby zmieniać fikcyjne wyniki.');return true;
 }
 if(path==='prospecting/contacts/add'&&String(data?.id).startsWith('sim-')){
  if(!monitoringSimulation)throw Error('Włącz symulację, aby dodać fikcyjne kontakty.');
  return true;
 }
 if(monitoringSimulation&&path==='campaign/status')return true;
 if(path==='contacts/tags/bulk'&&Array.isArray(data?.ids)&&data.ids.length&&data.ids.every(id=>Number.isInteger(id)&&id<0)){
  if(!monitoringSimulation)throw Error('Włącz symulację, aby zmieniać fikcyjne kontakty.');
  return true;
 }
 if(path==='discover/contacts/add'&&String(data?.id).startsWith('sim-')){
  if(!monitoringSimulation)throw Error('Włącz symulację, aby dodać fikcyjne kontakty.');
  return true;
 }
 if(['contact/group','contact/tags','contact/status'].includes(path)&&state.contacts.some(c=>c.simulated&&c.id<0&&c.id===data?.id))return true;
 if(['contacts/delete','contacts/restore'].includes(path)&&data?.id<0){
  if(!monitoringSimulation)throw Error('Włącz symulację, aby zmieniać fikcyjne kontakty.');
  return true;
 }
 if(path==='prospecting/draft'&&String(data?.id).startsWith('sim-'))throw Error('Wyniki symulacji są fikcyjne. Nie można tworzyć z nich rzeczywistych kampanii.');
 return monitoringSimulation&&simulatedFetchPaths.has(path);
}
function fetchedSimulation(projectId=state.seller_project.id){return simulationResults[projectId]||={runs:[],candidates:[],materials:[],libraryProjects:[],jobs:[]}}
function simulationContactResults(project,projects){
 const key='contacts:'+(project.share_contacts?'shared':project.id);
 if(!simulationResults[key]){
  const owners=project.share_contacts?projects.filter(row=>row.share_contacts):[project],unique=new Map();
  for(const owner of owners)for(const contact of simulationResults[owner.id]?.contacts||[])if(!unique.has(contact.email.toLowerCase()))unique.set(contact.email.toLowerCase(),contact);
  simulationResults[key]={contacts:[...unique.values()].map((contact,index)=>({...contact,id:-index-1}))};
 }
 return simulationResults[key];
}
function saveSimulationResults(){try{
 sessionStorage.setItem('kaska-data-simulation-results',JSON.stringify(simulationResults));
 if(simulationResultsGeneration)sessionStorage.setItem('kaska-data-simulation-generation',simulationResultsGeneration);
}catch{}}
async function saveSimulationMode(enabled,csrf){
 const response=await fetch('/api/data-simulation',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({enabled})});
 const result=await response.json();if(!response.ok)throw Error(result.error||'Nie udało się zmienić symulacji.');return result.enabled;
}
async function loadAppState(epoch){
 const read=async()=>{
  const response=await fetch('/api/state');if(!response.ok)throw Error('Nie można połączyć się z aplikacją');
  return response.json();
 };
 let snapshot=await read();
 if(snapshot.data_simulation===null){
  try{await saveSimulationMode(monitoringSimulation,snapshot.csrf);snapshot=await read()}
  catch(error){snapshot=await read();if(snapshot.data_simulation===null)throw error}
 }
 if(epoch!==simulationEpoch)return snapshot;
 monitoringSimulation=snapshot.data_simulation;
 try{localStorage.setItem('kaska-simulation',monitoringSimulation?'on':'off');localStorage.setItem('kaska-monitoring-simulation',monitoringSimulation?'on':'off')}catch{}
 if(!monitoringSimulation)return snapshot;
 if(snapshot.simulation_generation&&simulationResultsGeneration!==snapshot.simulation_generation){
  simulationResults={};
  simulationResultsGeneration=snapshot.simulation_generation;
  saveSimulationResults();
 }
 const results=fetchedSimulation(snapshot.seller_project.id),contactResults=simulationContactResults(snapshot.seller_project,snapshot.seller_projects);
 if(results){
  snapshot.contact_trash||=[];
  const savedEmails=new Set([...snapshot.contacts,...snapshot.contact_trash].map(contact=>contact.email.toLowerCase()));
  const localContacts=(contactResults.contacts||[]).filter(contact=>!savedEmails.has(contact.email.toLowerCase()));
  const demoContacts=localContacts.filter(contact=>contact.status!=='deleted');
  snapshot.contact_trash.push(...localContacts.filter(contact=>contact.status==='deleted'));
  demoContacts.forEach(contact=>contact.tags=contactTags(contact));
  snapshot.contacts=[...demoContacts,...snapshot.contacts];snapshot.totals.contacts+=demoContacts.length;
  const knownTags=new Map((snapshot.contact_tags||[]).map(tag=>[tag.toLocaleLowerCase(),tag]));
  demoContacts.flatMap(contact=>contact.tags).forEach(tag=>{if(!knownTags.has(tag.toLocaleLowerCase()))knownTags.set(tag.toLocaleLowerCase(),tag)});
  snapshot.contact_tags=[...knownTags.values()].sort((a,b)=>a.localeCompare(b));
  snapshot.contact_groups=[...new Set([...(snapshot.contact_groups||[]),...demoContacts.map(c=>c.target_group).filter(Boolean)])].sort((a,b)=>a.localeCompare(b));
  snapshot.prospecting.runs=[...results.runs,...snapshot.prospecting.runs];
  snapshot.prospecting.candidates=[...results.candidates,...snapshot.prospecting.candidates];
  snapshot.library.materials=[...snapshot.library.materials,...results.materials];
  snapshot.library.projects=[...snapshot.library.projects,...results.libraryProjects.filter(p=>!snapshot.library.projects.some(existing=>existing.website===p.website))];
  snapshot.discovery_opportunities.runs=[...(results.opportunityRuns||[]),...snapshot.discovery_opportunities.runs];
  snapshot.discovery_opportunities.items=[...(results.opportunityItems||[]),...snapshot.discovery_opportunities.items];
 }
 snapshot.prospecting.hunter=true;
 return applyDeliverySimulation(snapshot);
}
async function simulationApi(path,data={}){
 const results=fetchedSimulation(data.project_id??state.seller_project.id),contactResults=simulationContactResults(state.seller_project,state.seller_projects),now=Date.now()/1000;let result;
 if(path==='discover/opportunities/start'){
  const selected=(state.project_catalog||[]).filter(type=>(state.seller_project.signal_interests||[]).includes(type.key));
  if(!selected.length)throw Error('Wybierz sygnały w katalogu projektu.');
  const id=simulationResultId(),categories=new Set(selected.map(type=>type.category)),day=new Date().toISOString().slice(0,10);
  results.opportunityItems=selected.map((type,index)=>({id:id+'-'+index,run_id:id,kind:type.key,category:type.category,company:translateUiText('Firma demonstracyjna')+' '+(index+1),title:translateUiText(type.label),summary:translateUiText('Fikcyjna okazja pokazująca działanie wyszukiwania.'),quote:translateUiText('Przykładowy cytat — dane symulacyjne, nie pochodzą z publikacji.'),event_date:day,published_date:day,relevance:70,reason:translateUiText('Przykładowe dopasowanie do oferty projektu.'),domain:'',website:'',sources:[],signature:'',location:'',simulated:true}));
  results.opportunityRuns=[{id,status:'completed',stage:translateUiText('Symulacja wyszukiwania zakończona'),completed:categories.size,total:categories.size,added:selected.length,warnings:[],created:now,signature:''}];
  result={id,total:categories.size,simulated:true};
 }else if(path==='discover/opportunities/cancel'){result={ok:true,simulated:true};
 }else if(path==='discover/contacts/search'||path==='lead-search/contact-search'){
  const names=['Anna Kowalska','Piotr Nowak','Marta Wiśniewska','Tomasz Wójcik','Katarzyna Zielińska','Michał Kamiński','Agnieszka Lewandowska','Paweł Dąbrowski','Magdalena Szymańska','Krzysztof Woźniak'];
  const roles=['Operations Manager','CEO','IT Director','Sales Director','Marketing Manager'];
  const departments=['Operations','Management','IT','Sales','Marketing'];
  const host=String(data.domain||'').toLowerCase();
  const demoDomain=host.endsWith('.example')?host:host+'.example';
  const domain=path==='lead-search/contact-search'&&host.length<=230&&/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(host)?demoDomain:'demo.example';
  const count=Math.max(1,Math.min(names.length,Math.floor(Number(data.limit)||5)));
  const contacts=names.slice(0,count).map((name,index)=>{
   const email=`kontakt${index+1}@${domain}`,department=departments[index%departments.length];
   return {id:index,name,email,role:data.titles||roles[index%roles.length],sources:[],
    attributes:{domain,department,provider:translateUiText('Symulacja'),sources:[]},
    existing:state.contacts.some(contact=>contact.email.toLowerCase()===email)};
  });
  result={id:simulationResultId(),company:data.company,domain,organization:data.company,contacts,simulated:true};
  if(data.provider==='auto')result.enrichment=[{provider:'Symulacja',status:'ok',added:contacts.length,detail:'Przygotowano przykładowe wyniki.'}];
  if(path==='discover/contacts/search')(results.contactSearches||={})[result.id]=result;
 }else if(path==='discover/contacts/add'){
  const search=results.contactSearches?.[data.id];
  if(!search||data.confirm_company!==true)throw Error('Potwierdź dodanie kontaktów z symulacji.');
  if(!Array.isArray(data.selected)||!data.selected.length||data.selected.some(i=>!Number.isInteger(i)||!search.contacts[i]))throw Error('Wybierz kontakty z wyników wyszukiwania.');
  const plans=[...new Set(data.selected)].map(index=>{
   const person=search.contacts[index],tags=contactTags(data.tags_by_contact?.[person.email]??data.tags??data.target_group??'');
   if(tags.length>30||tags.some(tag=>tag.length>100||/[\u0000-\u001f\u007f]/.test(tag)))throw Error('Nieprawidłowe tagi.');
   return {person,tags,group:tags.join('; ')};
  });
  const contacts=contactResults.contacts||=[];let added=0,existing=0;
  for(const {person,tags,group} of plans){
   const saved=contacts.find(c=>c.email===person.email);
   if(saved){existing++;if(group){saved.tags=contactTags([...contactTags(saved),...tags]);saved.target_group=saved.tags.join('; ')}continue}
   if(state.contacts.some(c=>!c.simulated&&c.email.toLowerCase()===person.email.toLowerCase())){existing++;continue}
   const id=Math.min(0,...contacts.map(c=>c.id))-1;
   contacts.push({id,name:person.name,email:person.email,role:person.role,company:search.company,notes:'Fikcyjny kontakt z symulacji.',status:'active',target_group:group,tags,simulated:true,research_data:person.attributes});added++;
  }
  result={added,existing,simulated:true};
 }else if(path==='contacts/delete'||path==='contacts/restore'){
  const contact=(contactResults.contacts||[]).find(row=>row.id===data.id);
  if(!contact||data.project_id!==state.seller_project.id)throw Error('Nie znaleziono kontaktu z symulacji.');
  if(path==='contacts/restore'&&contact.status==='deleted'){
   contact.status=contact.status_before_delete;
   delete contact.status_before_delete;
  }else if(path==='contacts/delete'&&contact.status!=='deleted'){
   contact.status_before_delete=contact.status;
   contact.status='deleted';
  }
  result={ok:true,simulated:true};
 }else if(path==='contacts/tags/bulk'){
  const tags=contactTags(data.tags),contacts=(contactResults.contacts||[]).filter(contact=>data.ids.includes(contact.id));
  if(!tags.length||contacts.length!==new Set(data.ids).size)throw Error('Wybierz kontakty i co najmniej jeden tag.');
  const updates=contacts.map(contact=>({contact,tags:contactTags([...contactTags(contact),...tags])}));
  if(updates.some(row=>row.tags.length>30||row.tags.some(tag=>tag.length>100||/[\u0000-\u001f\u007f]/.test(tag))))throw Error('Nieprawidłowe tagi.');
  updates.forEach(row=>{row.contact.tags=row.tags;row.contact.target_group=row.tags.join('; ')});
  result={updated:contacts.length,tags,simulated:true};
 }else if(path==='contact/group'||path==='contact/tags'||path==='contact/status'){
  const contact=(contactResults.contacts||[]).find(c=>c.id===data.id);if(!contact)throw Error('Nie znaleziono kontaktu z symulacji.');
  if(path==='contact/group'||path==='contact/tags'){
   const tags=contactTags(data.tags??data.target_group??'');
   if(tags.length>30||tags.some(tag=>tag.length>100||/[\u0000-\u001f\u007f]/.test(tag)))throw Error('Nieprawidłowe tagi.');
   contact.tags=tags;contact.target_group=tags.join('; ');
  }else{
   if(data.status==='unblock'&&contact.status==='blocked'){
    contact.status=contact.status_before_block||'active';
    delete contact.status_before_block;
   }else if(data.status==='blocked'&&contact.status!=='unsubscribed'){
    if(contact.status!=='blocked')contact.status_before_block=contact.status;
    contact.status='blocked';
   }else if(data.status==='unsubscribed'||(['active','paused','replied'].includes(data.status)&&!['blocked','unsubscribed'].includes(contact.status))){
    contact.status=data.status;
    delete contact.status_before_block;
   }else throw Error('Nieprawidłowy status');
  }
  result={ok:true,simulated:true};
 }else if(path==='prospecting/search'){
  const id=simulationResultId();
  const searchLanguages=data.search_languages?.length?data.search_languages:[null],limit=Math.max(1,Math.min(10,Number(data.company_limit)||3));
  const requests=searchLanguages.map(language=>({language,request:{query:data.audience,limit},search_areas:data.search_areas||[],filters:{simulated:true}}));
  results.runs.unshift({...data,id,simulated:true,project_id:state.seller_project.id,status:'ready',stage:'Wyniki symulacji pobierania danych',warnings:'["Dane fikcyjne. Nie można użyć ich do rzeczywistej kampanii."]',filters:JSON.stringify({requests}),error:''});
  for(let i=1;i<=limit*searchLanguages.length;i++)results.candidates.push({id:id+'-'+i,run_id:id,simulated:true,tags:[],name:`Osoba Testowa ${i}`,company:`Klient Demo ${i}`,email:`kontakt${i}@przyklad.example`,role:data.titles||'Operations Manager',qualification:'uncertain',fit_reason:'Przykładowy wynik dla podanych kryteriów.',missing_data:'Fikcyjne dane',why_now:'Przykładowe zdarzenie',verification_status:'unverified',sources:'[]',evidence:JSON.stringify({company_summary:'Firma demonstracyjna',retrieved:now})});result={id};
 }else if(path==='prospecting/candidates/bulk'){
  const selected=new Set(data.candidate_ids),rows=results.candidates.filter(row=>row.run_id===data.id&&selected.has(row.id));
  if(!selected.size||rows.length!==selected.size)throw Error('Wybierz kontakty z tego wyszukiwania.');
  if(data.action==='delete')results.candidates=results.candidates.filter(row=>row.run_id!==data.id||!selected.has(row.id));
  else if(data.action==='tags'){
   const tags=contactTags(data.tags);if(!tags.length)throw Error('Wybierz co najmniej jeden tag.');
   const updates=rows.map(row=>({row,tags:contactTags([...contactTags(row.tags||[]),...tags])}));
   if(updates.some(update=>update.tags.length>30||update.tags.some(tag=>tag.length>100||/[;\u0000-\u001f\u007f]/.test(tag))))throw Error('Nieprawidłowe tagi.');
   const contacts=state.contacts.filter(contact=>contact.id>0&&rows.some(row=>row.email.toLowerCase()===contact.email.toLowerCase()));
   if(contacts.length)await api('contacts/tags/bulk',{ids:contacts.map(contact=>contact.id),tags});
   updates.forEach(update=>update.row.tags=update.tags);
  }else throw Error('Nieznana operacja na wynikach.');
  result={updated:rows.length,simulated:true};
 }else if(path==='prospecting/contacts/add'){
  if(!Array.isArray(data.candidate_ids)||!data.candidate_ids.length)throw Error('Wybierz kontakty z wyników.');
  const selected=[...new Set(data.candidate_ids)],rows=results.candidates.filter(row=>row.run_id===data.id&&selected.includes(row.id));
  if(rows.length!==selected.length)throw Error('Wybierz kontakty z tego wyszukiwania.');
  result=await api('prospecting/contacts/add-simulation',{project_id:state.seller_project.id,contacts:rows.map(({name,email,company,role})=>({name,email,company,role})),tags_by_contact:data.tags_by_contact||{}});
 }else if(path==='prospecting/verify'){
  for(const candidate of results.candidates.filter(c=>c.run_id===data.id))Object.assign(candidate,{verification_status:'unknown',checked_at:now,error:'Symulowany odczyt nie potwierdza adresu.'});result={simulated:true};
 }else if(path==='research'){
  result={offer:state.seller_project.offer||'Symulowany opis oferty — uzupełnij treścią swojej firmy.',audience:state.seller_project.audience||'',source:normalizeWebsite(data.url),ai:false,simulated:true};
 }else if(path==='ai/proof-points'){result={proof_points:'',sources:[],website:data.website,simulated:true};
 }else if(path==='library/discover'||path==='library/add'){
  const website=normalizeWebsite(data.website),url=normalizeWebsite(data.url||website),id=simulationResultId();
  results.materials.push({id,website,url,title:'Symulowany odczyt strony',summary:'Przykładowa treść — nie odczytano tej strony.',kind:'service',enabled:1,simulated:true});
  results.libraryProjects=results.libraryProjects.filter(p=>p.website!==website);results.libraryProjects.push({id,website,name:new URL(website).hostname,offer:state.seller_project.offer||'Symulowany opis strony',updated:now,simulated:true});result={website,offer:state.seller_project.offer||'Symulowany opis strony',added:1,errors:[],simulated:true};
 }else if(path==='campaign/status'){result=await simulateCampaignStatus(data);
 }else if(path==='sync'){applyDeliverySimulation(state);result={simulated:true};
 }else throw Error('Nieznana operacja symulowanego pobierania.');
 saveSimulationResults();return result;
}
async function setAppSimulation(enabled){
 const checkbox=$('#app-simulation');checkbox.disabled=true;
 try{
  const form=$('#prospect-form')||$('#seller-project-form');if(form)updateSellerProject(form);await flushSellerProject();
  await saveSimulationMode(enabled,state.csrf);monitoringSimulation=enabled;simulationEpoch++;
  if(!enabled)pauseDeliverySimulations();
  try{localStorage.setItem('kaska-simulation',enabled?'on':'off');localStorage.setItem('kaska-monitoring-simulation',enabled?'on':'off')}catch{}
  $('#modal').close();await refresh();
 }finally{checkbox.checked=monitoringSimulation;checkbox.disabled=false;renderSimulationControl()}
}
function renderSimulationControl(){const input=$('#app-simulation');if(input)input.checked=monitoringSimulation;document.body.classList.toggle('simulation-mode',monitoringSimulation)}
document.addEventListener('DOMContentLoaded',()=>{renderSimulationControl();$('#app-simulation').onchange=e=>run(null,()=>setAppSimulation(e.target.checked))});
