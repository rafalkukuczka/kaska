import json
import unittest
import threading
import urllib.request
import urllib.error
from datetime import datetime
from unittest.mock import patch

import app
import campaign_calendar
import campaign_edit
import campaign_workspace
import shared_project
import test_app


class CampaignWorkspaceTests(unittest.TestCase):
    setUp=test_app.SystemTests.setUp
    tearDown=test_app.SystemTests.tearDown

    def test_calendar_filters_campaigns_and_distinguishes_planned_dependent_and_completed_steps(self):
        warsaw = campaign_calendar.WARSAW
        midnight_send = datetime(2030, 1, 2, 0, 30, tzinfo=warsaw).timestamp()
        follow_up = datetime(2030, 1, 2, 10, tzinfo=warsaw).timestamp()
        now = datetime(2030, 1, 2, 9, tzinfo=warsaw).timestamp()
        with app.db() as c:
            c.execute("UPDATE campaigns SET channel='mixed',status='active' WHERE id=1")
            c.execute("UPDATE steps SET channel='email' WHERE position=0")
            c.execute("UPDATE steps SET channel='linkedin',delay_days=0 WHERE position=1")
            c.execute("INSERT INTO steps(campaign_id,position,delay_days,subject,body,channel) VALUES(1,2,0,'Call','Notes','phone')")
            c.execute("INSERT INTO campaigns(id,name,offer,audience,created,channel,status) VALUES(2,'Second','Offer','IT',0,'email','paused')")
            c.executemany("""INSERT INTO messages(campaign_id,contact_id,position,subject,body,status,due,sent_at)
                VALUES(?,1,?,?,'Body',?,?,?)""", [
                (1,0,'Email','sent',midnight_send,midnight_send),
                (1,1,'LinkedIn','queued',follow_up,None),
                (1,2,'Call','queued',follow_up,None),
                (2,0,'Different campaign','queued',follow_up,None),
            ])
        data=campaign_calendar.read(app.db,['1','2'],'2030-01-02',1,now)
        self.assertEqual(data['days'],{'2030-01-02':{'email':2,'linkedin':1,'phone':1}})
        self.assertEqual([(event['campaign_id'],event['kind'],event['timestamp']) for event in data['events']],[
            (1,'completed',midnight_send),(1,'scheduled',follow_up),(1,'dependent',follow_up),(2,'estimate',follow_up),
        ])
        self.assertEqual(campaign_calendar.read(app.db,['2'],'2030-01-02',1,now)['total'],1)
        self.assertEqual(campaign_calendar.read(app.db,[],'2030-01-01',1,now)['total'],0)
        shared_project.create(app.db,{'name':'Another project'})
        with self.assertRaises(ValueError):
            campaign_calendar.read(app.db,['1'],'2030-01-02',1,now)

    def test_preflight_rejects_changed_messages_before_activating(self):
        app.prepare(1)
        fingerprint=campaign_workspace.read(app.db,1)['fingerprint']
        with app.db() as c:c.execute("UPDATE messages SET subject='Changed subject' WHERE position=0")
        server=app.ThreadingHTTPServer(('127.0.0.1',0),app.Handler)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            with patch.object(app,'PORT',server.server_address[1]):
                def post(value):
                    request=urllib.request.Request(f'http://127.0.0.1:{app.PORT}/api/campaign/status',data=json.dumps({'id':1,'status':'active','fingerprint':value}).encode(),headers={'Content-Type':'application/json','X-CSRF-Token':app.CSRF})
                    return urllib.request.urlopen(request,timeout=5)
                with self.assertRaises(urllib.error.HTTPError) as error:post(fingerprint)
                self.assertEqual(error.exception.code,400)
                with app.db() as c:self.assertEqual(c.execute('SELECT status FROM campaigns WHERE id=1').fetchone()[0],'draft')
                with patch('app.smtp_ready',return_value=True):
                    with post(campaign_workspace.read(app.db,1)['fingerprint']) as response:self.assertEqual(response.status,200)
        finally:server.shutdown();server.server_close();thread.join()

    def test_recipient_is_one_record_with_all_steps_and_visible_before_preparation(self):
        before=campaign_workspace.read(app.db,1)
        self.assertEqual((before['summary']['recipients'],before['summary']['steps'],before['summary']['messages']),(1,2,0))
        app.prepare(1);after=campaign_workspace.read(app.db,1)
        self.assertEqual(after['total'],1);self.assertEqual(len(after['recipients'][0]['messages']),2)
        self.assertEqual(after['summary']['counts'],{'queued':2})

    def test_recipient_campaign_status_holds_only_local_delivery_and_keeps_drafts(self):
        with app.db() as c:
            app.add_contact(c,{'name':'Another recipient','email':'second@example.com'})
            c.execute("INSERT INTO campaigns(id,name,offer,audience,created) VALUES(2,'Second','Offer','',0)")
        recipient={'id':1,'contact_id':1}
        campaign_edit.change_recipient_status(app.db,{**recipient,'status':'paused'})
        before=campaign_workspace.read(app.db,1)
        person=next(person for person in before['recipients'] if person['id']==1)
        self.assertEqual((person['status'],person['campaign_status'],before['summary']['eligible']),('active','paused',1))
        self.assertEqual(campaign_workspace.read(app.db,2)['summary']['eligible'],2)
        campaign_edit.change_recipient_status(app.db,{**recipient,'status':'inherit'})
        app.prepare(1)
        campaign_edit.change_recipient_status(app.db,{**recipient,'status':'blocked'})
        app.prepare(1)
        person=next(person for person in campaign_workspace.read(app.db,1)['recipients'] if person['id']==1)
        self.assertEqual([(message['status'],message['delivery_reason']) for message in person['messages']],
                         [('queued','campaign_contact_blocked')]*2)
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
            c.execute('UPDATE messages SET due=0 WHERE campaign_id=1 AND position=0')
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one()
            smtp.return_value.__enter__.return_value.send_message.assert_called_once()
            self.assertEqual(smtp.return_value.__enter__.return_value.send_message.call_args.args[0]['To'],
                             'second@example.com')
        with app.db() as c:
            app.change_contact_status(c,1,'blocked')
        campaign_edit.change_recipient_status(app.db,{**recipient,'status':'inherit'})
        person=next(person for person in campaign_workspace.read(app.db,1)['recipients'] if person['id']==1)
        self.assertEqual((person['status'],person['campaign_status'],person['selected']),('blocked',None,False))

    def test_remove_and_readd_recipient_preserves_history_and_prevents_duplicates(self):
        app.prepare(1)
        first={'id':1,'contact_id':1}
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
            c.execute("UPDATE messages SET status='sent',sent_at=100 WHERE position=0")
            c.execute("INSERT INTO campaigns(name,offer,audience,status,created) VALUES('Second','Offer','','draft',0)")
        with self.assertRaisesRegex(ValueError,'już w kampanii'):
            campaign_edit.change_recipient(app.db,first,True)
        campaign_edit.change_recipient(app.db,first,False)
        campaign_edit.change_recipient(app.db,first,False)
        removed=campaign_workspace.read(app.db,1)
        self.assertEqual((removed['total'],removed['summary']['sent'],removed['summary']['counts']),(0,1,{'sent':1}))
        self.assertEqual(campaign_workspace.read(app.db,2)['total'],1)
        with app.db() as c:
            self.assertEqual(c.execute('SELECT status FROM campaigns WHERE id=1').fetchone()[0],'active')
            c.execute("UPDATE campaigns SET status='paused' WHERE id=1")
        campaign_edit.change_recipient(app.db,first,True)
        with self.assertRaisesRegex(ValueError,'już w kampanii'):
            campaign_edit.change_recipient(app.db,first,True)
        app.prepare(1)
        restored=campaign_workspace.read(app.db,1)
        self.assertEqual((restored['total'],restored['summary']['counts']),(1,{'sent':1,'queued':1}))
        self.assertEqual(restored['recipients'][0]['messages'][0]['sent_at'],100)

    def test_explicit_addition_applies_outside_selected_audience(self):
        with app.db() as c:
            c.execute("UPDATE campaigns SET audience_mode='selected',contact_ids='[]' WHERE id=1")
        self.assertEqual(campaign_workspace.read(app.db,1)['total'],0)
        self.assertEqual([contact['id'] for contact in campaign_edit.recipient_options(app.db,1,'example')],[1])
        campaign_edit.change_recipient(app.db,{'id':1,'contact_id':1},True)
        app.prepare(1)
        self.assertEqual(campaign_workspace.read(app.db,1)['summary']['counts'],{'queued':2})

    def test_complete_counts_do_not_use_global_state_row_limit(self):
        with app.db() as c:
            c.executemany("INSERT INTO messages(campaign_id,contact_id,position,subject,body,due) VALUES(1,1,?,'Subject','Body',0)",[(index,) for index in range(2051)])
        data=campaign_workspace.read(app.db,1)
        self.assertEqual(data['summary']['messages'],2051)
        self.assertEqual(data['summary']['counts']['queued'],2051)
        self.assertEqual(data['total'],1)

    def test_pagination_project_scope_and_contact_pool(self):
        with app.db() as c:
            for index in range(30):app.add_contact(c,{'name':f'Person {index:02}','email':f'p{index}@example.com'})
        first=campaign_workspace.read(app.db,1,1,10);last=campaign_workspace.read(app.db,1,4,10)
        self.assertEqual((len(first['recipients']),len(last['recipients']),last['total']),(10,1,31))
        shared_project.create(app.db,{'name':'Private'})
        with self.assertRaises(ValueError):campaign_workspace.read(app.db,1)
        for page,size in ((0,10),(1,12)):
            with self.assertRaises(ValueError):campaign_workspace.read(app.db,1,page,size)

    def test_reply_counts_require_exact_campaign_and_history_remains_after_hiding_sent(self):
        app.prepare(1)
        with app.db() as c:
            c.execute("UPDATE messages SET status='sent',sent_at=100,deleted=1 WHERE position=0")
            c.execute("INSERT INTO replies(contact_id,subject,body,received,uid,project_id,campaign_id) VALUES(1,'Reply','Body',101,'exact',1,1)")
            c.execute("INSERT INTO replies(contact_id,subject,body,received,uid,project_id) VALUES(1,'Old reply','Body',101,'legacy',1)")
        summary=campaign_workspace.read(app.db,1)['summary']
        self.assertEqual((summary['messages'],summary['sent'],summary['replies'],summary['replied']),(1,1,1,1))

    def test_review_fingerprint_changes_with_content_but_not_delivery_status(self):
        app.prepare(1);before=campaign_workspace.read(app.db,1)['fingerprint']
        with app.db() as c:c.execute("UPDATE messages SET status='sent',sent_at=100 WHERE position=0")
        self.assertEqual(campaign_workspace.read(app.db,1)['fingerprint'],before)
        with app.db() as c:c.execute("UPDATE messages SET body='New text' WHERE position=1")
        self.assertNotEqual(campaign_workspace.read(app.db,1)['fingerprint'],before)
