const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const data=fs.mkdtempSync(path.resolve('test-results/sequence-insertion-'));
 const server=spawn('python',['tests/browser_server.py'],{env:{...process.env,APP_PORT:'8811',APP_DATA_DIR:data,SMTP_HOST:'',SMTP_FROM:'',IMAP_HOST:'',OPENAI_API_KEY:'',HUNTER_API_KEY:''},stdio:'pipe'});
 let browser;
 try{
  await new Promise((resolve,reject)=>{server.stdout.on('data',d=>{if(d.toString().includes('Katie:'))resolve()});server.on('error',reject);server.on('exit',c=>reject(Error('Server exit '+c)));setTimeout(()=>reject(Error('Server timeout')),10000).unref()});
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://tile.openstreetmap.org/**',r=>r.abort());
  await page.goto('http://localhost:8811');await page.waitForFunction(()=>state?.seller_project);
  await page.evaluate(async()=>{await api('contacts',{name:'Anna',email:'anna@preview.example',company:'Acme'});await api('contacts',{name:'Bob',email:'bob@preview.example',company:'Other'});await refresh()});
  await page.evaluate(()=>{newCampaign();addStep();decorateBuilderSteps();showBuilderStage(2);fitSequence()});
  await page.locator('[data-canvas-add="1"]').click();
  await page.locator('[data-sequence-insert=condition]').click();
  await page.locator('[data-condition-field]').selectOption('company');
  await page.locator('[data-condition-op]').selectOption('contains');
  await page.locator('.condition-row input').fill('Acme');
  await page.locator('[data-condition-save]').click();
  assert.equal(await page.locator('[data-skip-after="1"]').innerText(),'Pomiń odbiorcę');
  const positions=await page.evaluate(()=>['[data-flow-step="0"]','[data-flow-condition="1"]','[data-flow-step="1"]'].map(selector=>Number(document.querySelector(selector).dataset.y)));
  assert.ok(positions[0]<positions[1]&&positions[1]<positions[2]);
  assert.deepEqual(await page.evaluate(()=>builderData().conditions.filter(c=>c.before_step===1)),[{field:'company',operator:'contains',value:'Acme',before_step:1}]);
  await page.evaluate(()=>{const step=document.querySelectorAll('#steps .step')[1];step.querySelector('[name=subject]').value='Hello {{name}}';step.querySelector('[name=body]').value='At {{company}}';persistBuilder();renderSequenceMap();fitSequence()});
  await page.locator('[data-flow-step="1"]').click();
  await page.locator('[data-builder=step-preview]').last().click();
  const anna=await page.evaluate(()=>String(state.contacts.find(contact=>contact.name==='Anna').id));
  await page.locator('#step-preview-contact').selectOption(anna);
  await page.locator('[data-step-preview-message] strong').filter({hasText:'Hello Anna'}).waitFor();
  assert.equal(await page.locator('[data-step-preview-message] .mail-preview p').innerText(),'At Acme');
  assert.equal(await page.locator('#steps [name=subject]').last().inputValue(),'Hello {{name}}');
  assert.equal(await page.evaluate(()=>state.campaigns.length),0);
  const bob=await page.evaluate(()=>String(state.contacts.find(contact=>contact.name==='Bob').id));
  await page.locator('#step-preview-contact').selectOption(bob);
  await page.locator('[data-step-preview-status]').filter({hasText:'nie spełnia warunków'}).waitFor();
  await page.locator('#modal>button.close').click();
  await page.locator('[data-close-step]').last().click();
  await page.locator('[data-zoom-fit]').click();
  await page.locator('[data-canvas-add="0"]').click();
  await page.locator('[data-edit-conditions]').click();
  assert.equal(await page.locator('[data-flow-condition="0"]').count(),1);
  await page.locator('.condition-row button').click();await page.locator('[data-condition-save]').click();
  assert.equal(await page.locator('[data-flow-condition="0"]').count(),0);
  await page.reload();await page.waitForFunction(()=>state?.seller_project);
  await page.evaluate(()=>{newCampaign();showBuilderStage(2);fitSequence()});
  assert.equal(await page.locator('[data-flow-condition="1"]').count(),1);
  await page.locator('[data-canvas-add="1"]').click();await page.locator('[data-insert-email]').click();
  assert.equal(await page.locator('#steps .step').count(),3);
  await page.evaluate(()=>{document.querySelector('#steps .step [data-builder=remove-step]').click();fitSequence()});
  assert.equal(await page.locator('[data-flow-condition="0"]').count(),1);
  await page.evaluate(()=>{document.querySelector('#build-name').value='Positioned condition';document.querySelector('#build-offer').value='Services';showBuilderStage(3)});
  await page.locator('[data-builder=save-draft]').click();
  await page.waitForFunction(()=>state.campaigns.some(c=>c.name==='Positioned condition'));
  assert.equal(await page.evaluate(()=>JSON.parse(state.campaigns.find(c=>c.name==='Positioned condition').conditions).some(c=>c.before_step===0&&c.value==='Acme')),true);
  // Simulated delivery follows the No branch and never sends a fake reply for a skipped first email.
  assert.deepEqual(await page.evaluate(()=>{
   const run={status:'active',elapsed:0,at:0,created:0,conditions:[{field:'company',operator:'equals',value:'Missing',before_step:0}],messages:[{id:1,contact_id:999,email:'demo@company.example',position:0,original_status:'queued',status:'queued'},{id:2,contact_id:999,position:1,original_status:'queued',status:'queued'}],replies:[]};
   advanceDeliverySimulation(run,20000);return [run.messages.map(m=>m.status),run.replies.length];
  }),[['cancelled','cancelled'],0]);
  await page.evaluate(()=>{newCampaign();showBuilderStage(2);fitSequence()});
  const index=await page.locator('#steps .step').count();
  await page.locator(`[data-canvas-add="${index}"]`).click();
  await page.locator('[data-sequence-insert=linkedin]').click();
  await page.locator(`[data-canvas-add="${index+1}"]`).click();
  await page.locator('[data-sequence-insert=phone]').click();
  assert.equal(await page.locator('[data-flow-step][data-channel=linkedin]').count(),1);
  assert.equal(await page.locator('[data-flow-step][data-channel=phone]').count(),1);
  assert.equal(await page.locator('.sequence-wait').count(),index+1);
  assert.deepEqual(await page.evaluate(()=>builderData().steps.slice(-2).map(step=>step.channel)),['linkedin','phone']);
  await page.locator('[data-flow-step][data-channel=phone]').click();
  await page.locator('#steps .step').last().getByLabel('Nazwa bloczka').fill('Rozmowa po wiadomości');
  await page.locator('[data-flow-step][data-channel=phone]').getByText('Rozmowa po wiadomości',{exact:true}).waitFor();
  await page.locator('[data-builder=phone-script]').click();
  await page.locator('[data-phone-script-outline]').click();
  assert.match(await page.locator('#builder-phone-script').inputValue(),/Powitanie[\s\S]+Następny krok/);
  await page.locator('#builder-phone-script').fill('Dzień dobry, ');
  await page.locator('[data-phone-script-variable=name]').click();
  await page.getByRole('button',{name:'Zastosuj skrypt',exact:true}).click();
  assert.equal(await page.locator('#steps .step').last().locator('[name=body]').inputValue(),'Dzień dobry, {{name}}');
  await page.evaluate(()=>{
   document.querySelector('#build-name').value='Mixed outreach';
   document.querySelector('#build-offer').value='Services';
   document.querySelectorAll('#steps .step [name=body]').forEach(field=>{if(!field.value)field.value='Contact {{name}}'});
   showBuilderStage(3);
  });
  await page.locator('[data-builder=save-draft]').click();
  await page.waitForFunction(()=>state.campaigns.some(c=>c.name==='Mixed outreach'&&c.channel==='mixed'));
  const savedSteps=await page.evaluate(async()=>{
   const campaign=state.campaigns.find(row=>row.name==='Mixed outreach');
   const saved=await api('campaign/edit-data',{id:campaign.id});
   return saved.steps.slice(-2);
  });
  assert.deepEqual(savedSteps.map(step=>step.channel),['linkedin','phone']);
  assert.equal(savedSteps[1].title,'Rozmowa po wiadomości');
  assert.equal(savedSteps[1].body,'Dzień dobry, {{name}}');
  const manualId=await page.evaluate(async()=>{
   const {id}=await api('campaigns',{
    name:'Browser campaign',offer:'Services',channel:'manual',
    steps:[{delay_days:0,subject:'Browser task',body:'Contact {{name}}'}],
    manual_scenarios:[{domain:'example.com',start_url:'https://example.com/',
     instructions:'Read the page title.',actions:[{type:'waitFor',selector:'main'}]}],
   });
   await editCampaign(id);showBuilderStage(2);fitSequence();return id;
  });
  await page.locator('[data-canvas-add="1"]').click();
  for(const channel of ['email','linkedin','phone','manual','condition']){
   assert.equal(await page.locator(`[data-sequence-insert=${channel}]`).isVisible(),true);
  }
  assert.equal(await page.locator('#sequence-insert-menu').evaluate(menu=>{
   const viewport=menu.closest('.sequence-viewport').getBoundingClientRect(),bounds=menu.getBoundingClientRect();
   return bounds.left>=viewport.left&&bounds.right<=viewport.right&&bounds.top>=viewport.top&&bounds.bottom<=viewport.bottom;
  }),true);
  await page.locator('[data-sequence-insert=email]').click();
  assert.deepEqual(await page.evaluate(()=>builderData().steps.map(step=>step.channel)),['manual','email']);
  await page.locator('[data-builder=save-draft]').click();
  await page.waitForFunction(id=>state.campaigns.some(c=>c.id===id&&c.channel==='mixed'),manualId);
  const preserved=await page.evaluate(id=>state.campaigns.find(c=>c.id===id),manualId);
  assert.equal(JSON.parse(preserved.manual_scenarios)[0].domain,'example.com');
  await page.evaluate(()=>{newCampaign();showBuilderStage(2);fitSequence()});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
  console.log('Sequence insertion QA passed: selected plus, positioned condition and No branch, toolbar insertion, email insertion/removal, draft reload, saved positions, simulated skip, mobile.');
 }finally{if(browser)await browser.close();server.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});
