import copy
import json
import unittest
from unittest.mock import patch

import app
import languages
import shared_project
import test_app


class DiscoverContactTests(unittest.TestCase):
    setUp=test_app.SystemTests.setUp
    tearDown=test_app.SystemTests.tearDown

    def seed(self):
        with app.db() as c:app.add_contact(c,{'email':'info@acme.example','company':'Acme'})
        return {'domain':'acme.example','organization':'Acme','emails':[
            {'value':'new@acme.example','first_name':'New','last_name':'Person','type':'personal','provenance':'found','position':'COO','sources':[{'uri':'https://acme.example/team'}]},
            {'value':'anna@example.com','first_name':'Anna','type':'personal','sources':[{'uri':'https://example.com/team'}]}]}

    def search(self,data=None,**fields):
        payload=self.seed() if data is None else data
        with patch('discover_contacts.Hunter') as hunter:
            hunter.return_value.request.return_value={'data':payload}
            result=app.discover_contact_finder.search({'company':'Acme',**fields})
            return result,hunter.return_value.request.call_args.args[1]

    def test_actual_search_only_imports_selected_contacts_and_keeps_evidence(self):
        result,params=self.search()
        self.assertEqual(params['company'],'Acme')
        self.assertEqual(params['provenance'],'found')
        self.assertEqual(len(result['contacts']),1)
        with app.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM contacts').fetchone()[0],2)
        added=app.discover_contact_finder.add({'id':result['id'],'selected':[0,0],'target_group':'Manufacturers','confirm_company':True})
        self.assertEqual(added['added'],1)
        with app.db() as c:
            contact=c.execute("SELECT * FROM contacts WHERE email='new@acme.example'").fetchone()
            self.assertEqual(contact['target_group'],'Manufacturers')
            self.assertIn('https://acme.example/team',contact['notes'])
            self.assertIn('acme.example',contact['notes'])
            self.assertEqual(c.execute('SELECT COUNT(*) FROM messages').fetchone()[0],0)

    def test_same_linkedin_profile_is_reused_with_a_different_email(self):
        data=self.seed()
        person={**data['emails'][0],'linkedin':'https://www.linkedin.com/in/test-profile'}
        data['emails']=[person]
        result,_=self.search(data)
        with app.db() as c:
            payload={'confirmed':True,'project_id':app.project_scope.active(c),'name':'New Person',
                     'email':'current@acme.example','company':'Acme','tag':'Captured',
                     'source':'https://pl.linkedin.com/in/Test-Profile/?trk=example'}
            saved=app.capture_contact(c,payload)
            c.execute("UPDATE contacts SET status='unsubscribed' WHERE id=?",(saved['id'],))
            self.assertEqual(app.capture_contact(c,{**payload,'email':'another@acme.example'}),
                             {'id':saved['id'],'existing':True})
        added=app.discover_contact_finder.add({'id':result['id'],'selected':[0],'tags':['Research'],
                                              'confirm_company':True},from_dashboard=True)
        self.assertEqual((added['added'],added['existing']),(0,1))
        data['emails'].append({**person,'value':'alternate@acme.example'})
        repeat,_=self.search(data)
        self.assertEqual(len(repeat['contacts']),1)
        self.assertEqual(repeat['contacts'][0]['existing']['id'],saved['id'])
        with app.db() as c:
            row=c.execute('SELECT email,status,tags FROM contacts WHERE id=?',(saved['id'],)).fetchone()
            self.assertEqual((row['email'],row['status']),('current@acme.example','unsubscribed'))
            self.assertEqual(json.loads(row['tags']),['Captured','Research'])
            self.assertFalse(c.execute('SELECT 1 FROM contacts WHERE email=?',(person['value'],)).fetchone())
            self.assertTrue(c.execute("SELECT 1 FROM contacts WHERE email='info@acme.example'").fetchone())

    def test_dashboard_adds_tag_and_persists_professional_attributes_and_sources(self):
        search = app.lead_finder.create({'query':'Acme'})['search']['id']
        data = {'domain':'example.com','emails':[{
            'value':'new@example.com','first_name':'Erika','last_name':'Muster','type':'personal',
            'position':'IT Director','department':'IT','city':'Berlin','country':'DE',
            'linkedin':'https://www.linkedin.com/in/erika-muster','phone_type':'work','phone_number':'+49 30 123456',
            'sources':[{'uri':'https://example.com/team','last_seen_on':'2026-11-17'}],
        }]}
        with patch('discover_contacts.Hunter') as hunter:
            hunter.return_value.request.return_value={'data':data}
            response=app.discover_contact_finder.search_lead({'search_id':search,'domain':'example.com'})
            self.assertEqual(hunter.return_value.request.call_args.args[1]['domain'],'example.com')
        item={'id':response['id'],'selected':[0],'confirm_company':True,'project_id':1}
        with self.assertRaisesRegex(ValueError,'co najmniej jeden tag'):
            app.discover_contact_finder.add(item,from_dashboard=True)
        self.assertEqual(app.discover_contact_finder.add({**item,'tags':['DACH']},from_dashboard=True)['added'],1)
        with app.db() as c:
            contact=c.execute("SELECT * FROM contacts WHERE email='new@example.com'").fetchone()
            self.assertEqual((contact['name'],contact['company'],contact['role']),('Erika Muster','Acme','IT Director'))
            self.assertEqual(json.loads(contact['tags']),['DACH'])
            attributes=json.loads(contact['research_data'])
            self.assertEqual((attributes['first_name'],attributes['last_name'],attributes['city'],attributes['country']),
                             ('Erika','Muster','Berlin','DE'))
            self.assertEqual(attributes['work_phone'],'+49 30 123456')
            self.assertEqual(attributes['sources'][0]['url'],'https://example.com/team')
            self.assertEqual(attributes['linkedin'],'https://www.linkedin.com/in/erika-muster')
            c.execute("UPDATE contacts SET status='unsubscribed',role='CTO' WHERE id=?", (contact['id'],))
        self.assertEqual(app.discover_contact_finder.add({**item,'tags':['ERP']},from_dashboard=True)['existing'],1)
        with app.db() as c:
            contact=c.execute("SELECT * FROM contacts WHERE email='new@example.com'").fetchone()
            self.assertEqual((contact['status'],contact['role']),('unsubscribed','CTO'))
            self.assertEqual(set(json.loads(contact['tags'])),{'DACH','ERP'})
        shared_project.create(app.db,{'name':'Inny projekt'})
        with self.assertRaisesRegex(ValueError,'wyszukiwaniu i projekcie'):
            app.discover_contact_finder.search_lead({'search_id':search,'domain':'example.com'})

    def test_hunter_only_uses_one_query_and_never_falls_back_to_apollo(self):
        search = app.lead_finder.create({'query':'Acme'})['search']['id']
        with (patch.dict(app.os.environ, {'APOLLO_API_KEY':'fixture-apollo'}),
              patch('contact_enrichment.Apollo') as apollo,
              patch('discover_contacts.Hunter') as hunter,
              patch('discover_contacts.lead_sources.contact_roles', return_value='COO')):
            hunter.return_value.request.return_value = {'data':{'domain':'example.com','emails':[]}}
            result = app.discover_contact_finder.search_lead({
                'search_id':search,'project_id':1,'domain':'example.com','provider':'hunter'})
            apollo.assert_not_called()
            hunter.return_value.request.assert_called_once()
            self.assertEqual(hunter.return_value.request.call_args.args[1]['job_titles'],'COO')
            self.assertEqual(result['contacts'],[])
            self.assertEqual([step['provider'] for step in result['enrichment']],['Hunter'])

    def test_batch_tag_candidates_match_saved_contacts_of_search_companies(self):
        search = app.lead_finder.create({'query':'Acme'})['search']['id']
        with app.db() as c:
            app.add_contact(c, {'name':'Same company','email':'person@other.example','company':'ACME'})
            app.add_contact(c, {'name':'Same domain','email':'other@example.com'})
            app.add_contact(c, {'name':'Unrelated','email':'unrelated@other.example','company':'Unrelated'})
        item = {'search_id':search,'project_id':1}
        contacts = app.discover_contact_finder.lead_tag_candidates(item)['contacts']
        self.assertEqual({row['email'] for row in contacts},{'anna@example.com','person@other.example','other@example.com'})
        shared_project.create(app.db,{'name':'Other project'})
        with self.assertRaises(ValueError):
            app.discover_contact_finder.lead_tag_candidates(item)

    def test_automatic_checks_all_evidence_before_hunter(self):
        search = app.lead_finder.create({'query':'Acme'})['search']['id']
        evidence = 'https://example.com/contact'
        article = 'https://third-party.example/article'
        other = 'https://example.com/team'
        with app.db() as c:
            c.execute('UPDATE lead_search_companies SET evidence=? WHERE search_id=? AND domain=?',
                      (json.dumps([{'url':article},{'url':evidence},{'url':other},{'url':evidence+'#fragment'}]),search,'example.com'))
        def read_pages(url, *, follow_links):
            self.assertEqual(follow_links, url=='https://example.com/')
            if url==other:
                raise ValueError('Nie można odczytać podstrony.')
            contacts = [{'email':'office@example.com','phone':'+48 123 456 789'}] if url==evidence else []
            if url==article:
                contacts = [{'email':'finance@example.com'},{'email':'editor@third-party.example'}]
            return {'pages':[{'source':url,'contacts':contacts}]}
        item = {'search_id':search,'project_id':1,'domain':'example.com','provider':'auto'}
        with (patch.object(app.discover_contact_finder,'browser_reader',side_effect=read_pages) as browser,
              patch('discover_contacts.Hunter') as hunter):
            result = app.discover_contact_finder.search_lead(item)
            self.assertEqual({call.args[0] for call in browser.call_args_list},{article,evidence,other,'https://example.com/'})
            self.assertEqual(browser.call_count,4)
            hunter.assert_not_called()
            self.assertEqual({person['email'] for person in result['contacts']},{'office@example.com','finance@example.com'})
            office = next(person for person in result['contacts'] if person['email']=='office@example.com')
            self.assertEqual(office['sources'][0]['url'],evidence)
            self.assertIn(other,[step['urls'][0] for step in result['enrichment'] if step['status']=='error'])
            status = app.discover_contact_finder.research_status(1)[0]
            self.assertEqual((status['completed'],status['total'],status['found'],status['status']),(4,4,2,'done'))
            self.assertEqual(app.discover_contact_finder.research_status(2),[])
            self.assertEqual(app.discover_contact_finder.add({'id':result['id'],'selected':[0],'project_id':1,
                             'confirm_company':True,'tags':['Strona']},from_dashboard=True)['added'],1)
        with (patch.object(app.discover_contact_finder,'browser_reader',return_value={'pages':[]}),
              patch.dict(app.os.environ,{'HUNTER_API_KEY':'fixture-hunter'}),
              patch('discover_contacts.Hunter') as hunter):
            hunter.return_value.request.return_value={'data':{'domain':'example.com','emails':[]}}
            result = app.discover_contact_finder.search_lead(item)
            hunter.return_value.request.assert_called_once()
            self.assertEqual([step['provider'] for step in result['enrichment']],['Chrome headless']*4+['Hunter'])

    def test_auto_retries_without_titles_and_offers_domains_linked_in_evidence(self):
        search = app.lead_finder.create({'query':'Acme'})['search']['id']
        item = {'search_id':search,'project_id':1,'domain':'example.com','provider':'auto'}
        def read_pages(url, *, follow_links):
            return {'pages':[{'source':url,'contacts':[{'email':'editor@publisher.example'}],
                              'organizationLinks':['https://related.example/careers','https://www.example.com/jobs']}]}
        def hunter_search(_endpoint, params):
            domain = params['domain']
            emails = [] if 'job_titles' in params or domain=='related.example' else [{
                'value':'erika@example.com','first_name':'Erika','last_name':'Muster','type':'personal',
                'provenance':'found','sources':[{'uri':'https://example.com/team'}]}]
            return {'data':{'domain':domain,'emails':emails}}
        with (patch.object(app.discover_contact_finder,'browser_reader',side_effect=read_pages) as browser,
              patch.dict(app.os.environ,{'HUNTER_API_KEY':'fixture-hunter','APOLLO_API_KEY':''}),
              patch('discover_contacts.Hunter') as hunter,
              patch('discover_contacts.lead_sources.contact_roles',return_value='CTO')):
            hunter.return_value.request.side_effect = hunter_search
            result = app.discover_contact_finder.search_lead(item)
            self.assertEqual([person['email'] for person in result['contacts']],['erika@example.com'])
            calls = [call.args[1] for call in hunter.return_value.request.call_args_list]
            self.assertEqual(calls[0]['job_titles'],'CTO')
            self.assertEqual(calls[1],{key:value for key,value in calls[0].items() if key!='job_titles'})
            self.assertEqual([candidate['domain'] for candidate in result['suggested_domains']],['related.example'])
            alternative = app.discover_contact_finder.search_lead({**item,'contact_domain':'related.example'})
            self.assertEqual((alternative['company'],alternative['domain'],alternative['contacts']),('related.example','related.example',[]))
            browser.assert_any_call('https://related.example/',follow_links=True)
            self.assertEqual(hunter.return_value.request.call_args.args[1]['domain'],'related.example')

    def test_individual_contact_tags_and_atomic_validation(self):
        data=self.seed();data['emails'][1]['value']='second@acme.example'
        result,_=self.search(data)
        args={'id':result['id'],'selected':[0,1],'tags_by_contact':{'new@acme.example':['First'],'second@acme.example':['Second']},'confirm_company':True}
        with self.assertRaises(ValueError):
            app.discover_contact_finder.add({**args,'tags_by_contact':{'new@acme.example':['First'],'second@acme.example':['x'*101]}})
        with app.db() as c:self.assertEqual(c.execute("SELECT COUNT(*) FROM contacts WHERE email IN ('new@acme.example','second@acme.example')").fetchone()[0],0)
        self.assertEqual(app.discover_contact_finder.add(args)['added'],2)
        with app.db() as c:
            self.assertEqual(c.execute("SELECT target_group FROM contacts WHERE email='new@acme.example'").fetchone()[0],'First')
            self.assertEqual(c.execute("SELECT target_group FROM contacts WHERE email='second@acme.example'").fetchone()[0],'Second')
        languages.save_data_simulation(app.db,{'enabled':True})
        people=[{'name':'One','email':'one@demo.example'},{'name':'Two','email':'two@demo.example'}]
        app.discover_contact_finder.add_simulated({'contacts':people,'company':'Demo','confirm_company':True,'tags_by_contact':{'one@demo.example':['One tag'],'two@demo.example':['Two tag']}})
        with app.db() as c:
            self.assertEqual(c.execute("SELECT target_group FROM contacts WHERE email='one@demo.example'").fetchone()[0],'One tag')
            self.assertEqual(c.execute("SELECT target_group FROM contacts WHERE email='two@demo.example'").fetchone()[0],'Two tag')

    def test_existing_unsubscribed_contact_can_change_group_without_reactivation(self):
        data=self.seed();data['domain']='example.com';data['emails']=data['emails'][1:]
        result,_=self.search(data)
        with app.db() as c:c.execute("UPDATE contacts SET status='unsubscribed',notes='Keep notes' WHERE email='anna@example.com'")
        args={'id':result['id'],'selected':[0],'target_group':'Existing group','confirm_company':True}
        self.assertEqual(app.discover_contact_finder.add(args)['existing'],1)
        app.discover_contact_finder.add({**args,'target_group':''})
        with app.db() as c:
            contact=c.execute("SELECT * FROM contacts WHERE email='anna@example.com'").fetchone()
            self.assertEqual((contact['status'],contact['notes'],contact['target_group']),('unsubscribed','Keep notes','Existing group'))

    def test_unsourced_inferred_generic_and_malformed_contacts_are_excluded(self):
        data=self.seed();person=data['emails'][0];data['emails']=[]
        for changes in ({'sources':[]},{'sources':{}},{'sources':'bad'},{'sources':[{'uri':'javascript:alert(1)'}]}, {'type':'generic'},{'provenance':'inferred'},{'value':'wrong@elsewhere.example'},{'first_name':'','last_name':''}):
            data['emails'].append({**copy.deepcopy(person),**changes})
        self.assertEqual(self.search(data,limit=10)[0]['contacts'],[])

    def test_domain_override_validation_and_request_options(self):
        data=self.seed()
        result,params=self.search(data,domain='https://www.acme.example/about',titles='CEO,COO',limit=2)
        self.assertEqual(params['domain'],'acme.example');self.assertNotIn('company',params)
        self.assertEqual(params['job_titles'],'CEO,COO')
        with self.assertRaises(ValueError):self.search(data,domain='wrong.example')
        for fields in ({'limit':True},{'limit':11},{'domain':'bad'},{'titles':[]},{'company':'Other company'}):
            with self.subTest(fields=fields),self.assertRaises(ValueError):self.search(data,**fields)

    def test_import_requires_stored_results_confirmation_valid_selection_and_project(self):
        result,_=self.search();args={'id':result['id'],'selected':[0],'confirm_company':True}
        for changes in ({'confirm_company':False},{'selected':[]},{'selected':[True]},{'selected':[100]},{'id':99999}):
            with self.subTest(changes=changes),self.assertRaises(ValueError):app.discover_contact_finder.add({**args,**changes})
        other=shared_project.create(app.db,{'name':'Other'})
        with self.assertRaises(ValueError):app.discover_contact_finder.add({**args,'project_id':other['id']})
        with app.db() as c:c.execute('UPDATE discover_contact_searches SET created=0 WHERE id=?',(result['id'],))
        with self.assertRaises(ValueError):app.discover_contact_finder.add({**args,'project_id':1})

    def test_simulation_does_not_call_hunter_or_write_results(self):
        self.seed();languages.save_data_simulation(app.db,{'enabled':True})
        with patch('discover_contacts.Hunter') as hunter,self.assertRaises(ValueError):app.discover_contact_finder.search({'company':'Acme'})
        hunter.assert_not_called()
        with app.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM discover_contact_searches').fetchone()[0],0)

    def test_persist_simulation_contacts_to_named_list_with_validation_and_deduplication(self):
        item={'company':'Demo Company','contacts':[{'name':'Demo Person','email':'contact@demo.example','role':'CEO',
              'attributes':{'department':'Management','provider':'Hunter','work_phone':'+123456789'}}],
              'target_group':'Demo list','confirm_company':True}
        with self.assertRaises(ValueError):app.discover_contact_finder.add_simulated(item)
        languages.save_data_simulation(app.db,{'enabled':True})
        for change in ({'confirm_company':False},{'target_group':''},{'contacts':[]},{'contacts':[{'name':'Real','email':'person@real.com'}]}):
            with self.subTest(change=change),self.assertRaises(ValueError):app.discover_contact_finder.add_simulated({**item,**change})
        self.assertEqual(app.discover_contact_finder.add_simulated(item)['added'],1)
        app.init()
        with app.db() as c:
            row=c.execute("SELECT * FROM contacts WHERE email='contact@demo.example'").fetchone()
            self.assertEqual((row['target_group'],row['simulated']),('Demo list',1))
            self.assertEqual(json.loads(row['research_data']),
                             {'department':'Management','provider':'Symulacja','domain':'demo.example','sources':[]})
            c.execute("UPDATE contacts SET status='unsubscribed' WHERE id=?",(row['id'],))
        self.assertEqual(app.discover_contact_finder.add_simulated({**item,'target_group':'Updated list'})['existing'],1)
        with app.db() as c:
            row=c.execute("SELECT * FROM contacts WHERE email='contact@demo.example'").fetchone()
            self.assertEqual((row['target_group'],row['status'],row['simulated']),('Updated list','unsubscribed',1))
        # An existing manually entered record is never silently reclassified as simulated.
        with app.db() as c:app.add_contact(c,{'email':'manual@demo.example','target_group':'Real list'})
        app.discover_contact_finder.add_simulated({**item,'contacts':[{'name':'Manual','email':'manual@demo.example'}]})
        with app.db() as c:
            row=c.execute("SELECT simulated,target_group FROM contacts WHERE email='manual@demo.example'").fetchone()
            self.assertEqual(tuple(row),(0,'Real list'))

    def test_persisted_simulation_contacts_never_enter_live_messages_or_source_discovery(self):
        languages.save_data_simulation(app.db,{'enabled':True})
        app.discover_contact_finder.add_simulated({'company':'Fake Company','contacts':[{'name':'Demo','email':'fake@demo.example'}],'target_group':'Demo list','confirm_company':True})
        app.prepare(1)
        with app.db() as c:
            fake=c.execute("SELECT id FROM contacts WHERE email='fake@demo.example'").fetchone()[0]
            self.assertEqual(c.execute('SELECT COUNT(*) FROM messages WHERE contact_id=?',(fake,)).fetchone()[0],0)
            c.execute("UPDATE campaigns SET audience_mode='group',target_group='Demo list' WHERE id=1")
        with self.assertRaises(ValueError):app.prepare(1)
        with app.db() as c:
            c.execute('DELETE FROM messages')
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
            c.execute("INSERT INTO messages(campaign_id,contact_id,position,subject,body,status,due) VALUES(1,?,0,'Test','Test','queued',0)",(fake,))
        with patch('app.smtp_ready',return_value=True),patch('app.smtplib.SMTP') as smtp:
            app.send_one();smtp.assert_not_called()
