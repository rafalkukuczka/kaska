const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');

(async()=>{
  const data=fs.mkdtempSync(path.resolve('test-results/dashboard-browser-'));
  const server=spawn('python',['tests/browser_server.py'],{env:{...process.env,APP_PORT:'8788',APP_DATA_DIR:data,SMTP_HOST:'',SMTP_FROM:'',IMAP_HOST:'',OPENAI_API_KEY:'',HUNTER_API_KEY:'browser-fixture-only'},stdio:'pipe'});
  let browser;
  try{
    await new Promise((resolve,reject)=>{
      server.stdout.on('data',data=>{if(data.toString().includes('Katie:'))resolve()});
      server.on('error',reject);
      server.on('exit',code=>reject(Error('Server exit '+code)));
      setTimeout(()=>reject(Error('Server timeout')),10000).unref();
    });
    const options={headless:true};
    if(process.env.CHROMIUM_PATH)options.executablePath=process.env.CHROMIUM_PATH;
    browser=await chromium.launch(options);
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>localStorage.setItem('kaska-monitoring-simulation','off'));
    await page.goto('http://localhost:8788');
    await page.waitForFunction(()=>typeof state!=='undefined'&&state?.csrf);

    await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
    assert.equal(await page.locator('.dashboard-welcome').isVisible(),true);
    assert.equal(await page.locator('.dashboard-stats').isVisible(),true);
    assert.equal(await page.evaluate(()=>typeof renderProspecting==='function'&&typeof renderContactsView==='function'),true);
    assert.equal(await page.evaluate(()=>normalizeWebsite('http://example.com/path')),'https://example.com/path');
    for(const [route,heading] of [['#prospecting/kontakty','Narzędzia pozyskiwania'],['#companies','Firmy'],['#dashboard','Dashboard']]){
      await page.goto('http://localhost:8788/'+route);
      await page.getByRole('heading',{name:heading,exact:true}).waitFor();
      await page.locator('#content .topline [data-manual-contact-company], .dashboard-welcome [data-manual-contact-company]').click();
      await page.locator('#contact-form #contact-intake-text').waitFor();
      assert.equal(await page.locator('#new-contact-company').inputValue(),'');
      await page.locator('#contact-form [data-contact-intake-cancel]').click();
    }
    await page.locator('#dashboard-audience').fill('Manufacturers operating in Poland');
    assert.equal(await page.locator('#dashboard-search-form button[type=submit]').isDisabled(),false);
    await page.locator('nav [data-view="contacts"]').click();
    await page.getByRole('heading',{name:'Kontakty',exact:true}).waitFor();
    await page.getByRole('button',{name:'Dodaj kontakt ręcznie',exact:true}).click();
    await page.route('**/api/contacts/parse',route=>{
      assert.match(route.request().postDataJSON().image,/^data:image\/jpeg;base64,/);
      return route.fulfill({json:{fields:{name:'Dashboard QA',company:'Fixture Company'}}});
    });
    await page.locator('#contact-intake-text').evaluate(async input=>{
      const image=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve));
      const clipboard=new DataTransfer();
      clipboard.items.add(new File([image],'contact.png',{type:'image/png'}));
      input.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:clipboard}));
    });
    await page.waitForFunction(()=>document.querySelector('#new-contact-company')?.value==='Fixture Company');
    assert.equal(await page.locator('[data-contact-intake-image]').isVisible(),true);
    await page.route('**/api/contacts/refresh',route=>{
      const request=route.request().postDataJSON();
      assert.equal(request.name,'Dashboard QA');
      assert.equal(request.company,'Fixture Company');
      assert.equal(request.email,'');
      return route.fulfill({json:{fields:{email:'dashboard-qa@example.com',phone:'+49 (0)2203 / 297 11 10'},
        sources:{email:'https://fixture.example/team',phone:'https://fixture.example/team'}}});
    });
    await page.getByRole('button',{name:'Zaktualizuj dane'}).click();
    const suggestions=page.locator('[data-contact-refresh-result]');
    await suggestions.getByRole('link',{name:'Źródło'}).first().waitFor();
    assert.equal(await page.locator('#new-contact-email').inputValue(),'');
    await suggestions.getByRole('button',{name:'Wstaw dane do formularza'}).click();
    assert.equal(await page.locator('#new-contact-email').inputValue(),'dashboard-qa@example.com');
    await page.unroute('**/api/contacts/refresh');
    await page.getByRole('button',{name:'Zapisz kontakt'}).click();
    await page.locator('#contact-form').waitFor({state:'hidden'});
    await page.unroute('**/api/contacts/parse');
    await page.getByRole('cell',{name:'Dashboard QA dashboard-qa@example.com'}).waitFor();
    const contactRow=page.getByRole('row',{name:/dashboard-qa@example.com/});
    assert.equal(await contactRow.getByRole('link',{name:'+49 (0)2203 / 297 11 10'}).getAttribute('href'),'tel:+4922032971110');
    await contactRow.getByRole('button',{name:'Edytuj kontakt'}).click();
    const edit=page.locator('#contact-edit-form');
    assert.equal(await edit.locator('[name=name]').inputValue(),'Dashboard QA');
    await edit.locator('[name=email]').fill('updated-qa@example.com');
    await edit.getByRole('button',{name:'Pobierz dane z Huntera'}).click();
    await edit.getByText('Anna Hunter',{exact:true}).waitFor();
    assert.equal(await edit.locator('[name=name]').inputValue(),'Dashboard QA');
    await edit.getByRole('button',{name:'Wstaw dane do formularza'}).click();
    assert.equal(await edit.locator('[name=name]').inputValue(),'Anna Hunter');
    await edit.locator('[name=notes]').fill('Zweryfikowano ręcznie');
    await edit.getByRole('button',{name:'Zapisz kontakt'}).click();
    const editedRow=page.getByRole('row',{name:/updated-qa@example.com/});
    await editedRow.getByRole('link',{name:'+48 123 456 789'}).waitFor();
    await editedRow.getByText('Hunter Fixture',{exact:false}).waitFor();
    await editedRow.getByRole('button',{name:'Edytuj kontakt'}).click();
    assert.equal(await edit.locator('[name=notes]').inputValue(),'Zweryfikowano ręcznie');
    const dialog=page.locator('#modal');
    await edit.getByRole('button',{name:'Usuń kontakt'}).click();
    await dialog.getByRole('heading',{name:'Usunąć kontakt?'}).waitFor();
    await dialog.getByRole('button',{name:'Anuluj'}).click();
    await editedRow.waitFor();
    await editedRow.getByRole('button',{name:'Usuń kontakt'}).click();
    await dialog.getByRole('button',{name:'Usuń kontakt'}).click();
    await editedRow.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Kosz',exact:true}).click();
    await dialog.getByText(/updated-qa@example.com/).waitFor();
    await dialog.getByRole('button',{name:'Przywróć'}).click();
    await editedRow.waitFor();
    await dialog.getByText('Kosz jest pusty.').waitFor();
    await page.keyboard.press('Escape');

    await page.locator('nav [data-view="companies"]').click();
    const companyRow=page.getByRole('row',{name:/Hunter Fixture/});
    await companyRow.getByRole('button',{name:'Hunter Fixture'}).click();
    await dialog.getByRole('button',{name:'Usuń firmę'}).click();
    await dialog.getByRole('heading',{name:'Usunąć firmę?'}).waitFor();
    await dialog.getByRole('button',{name:'Usuń firmę'}).click();
    await companyRow.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Kosz',exact:true}).click();
    await dialog.getByText('Hunter Fixture',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'Przywróć'}).click();
    await companyRow.waitFor();
    await dialog.getByText('Kosz jest pusty.').waitFor();
    await page.keyboard.press('Escape');

    await page.locator('nav [data-view="campaigns"]').click();
    await page.getByRole('heading',{name:'Kampanie',exact:true}).waitFor();
    await page.locator('nav [data-view="lead-discover"]').click();
    await page.getByRole('heading',{name:'Discover',exact:true}).waitFor();
    await page.locator('nav [data-view="dashboard"]').click();
    await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
    console.log('Browser smoke passed: dashboard render/search, contacts CRUD, campaign and Discover navigation, mobile layout.');
  }finally{
    if(browser)await browser.close();
    server.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1});
