import unittest
from unittest.mock import patch
import campaign_messages
import app
import test_app
import shared_project


class MessageTests(unittest.TestCase):
    setUp=test_app.SystemTests.setUp
    tearDown=test_app.SystemTests.tearDown

    def test_action_queue_spans_campaigns_and_retries_only_the_confirmed_email(self):
        with app.db() as c:
            project=app.project_scope.active(c)
        other=shared_project.create(app.db,{'name':'Other project','share_contacts':True})
        shared_project.select(app.db,{'project_id':project})
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='paused' WHERE id=1")
            c.executemany("INSERT INTO campaigns(id,name,offer,audience,created,project_id) VALUES(?,?,'Offer','ICP',0,?)",
                          [(2,'Second',project),(3,'Private',other['id'])])
            c.executemany("""INSERT INTO messages(id,campaign_id,contact_id,position,subject,body,due,status,message_id)
                VALUES(?,?,1,0,'Subject','Body',1,?,?)""",
                          [(1,1,'uncertain','<old>'),(2,2,'queued',None),(3,3,'queued',None)])
            item={'id':1,'project_id':project,'message_id':'<old>','checked':True}
            with self.assertRaises(ValueError):
                campaign_messages.retry_email(c,{**item,'message_id':'<different>'})
        self.assertEqual([row['id'] for row in campaign_messages.action_page(app.db,'','','',1)['messages']], [1,2])
        self.assertEqual([row['id'] for row in campaign_messages.action_page(app.db,'','email','attention',1)['messages']], [1])
        with app.db() as c:
            campaign_messages.retry_email(c,item)
            with self.assertRaises(ValueError):
                campaign_messages.retry_email(c,item)
            self.assertEqual([r[0] for r in c.execute('SELECT status FROM messages ORDER BY id')], ['queued']*3)

    def test_redial_records_a_separate_attempt_and_preserves_the_original_step(self):
        with app.db() as c:
            project=app.project_scope.active(c)
            c.execute("UPDATE campaigns SET status='active',channel='mixed' WHERE id=1")
            c.execute("UPDATE steps SET channel='phone' WHERE campaign_id=1 AND position=0")
            c.execute("UPDATE contacts SET research_data=? WHERE id=1", ('{"work_phone":"+48 123 456 789"}',))
            c.execute("""INSERT INTO messages(id,campaign_id,contact_id,position,subject,body,due,status,sent_at)
                         VALUES(1,1,1,0,'Call','Script',10,'sent',20)""")
            c.execute("""INSERT INTO phone_campaign_calls(campaign_id,contact_id,position,outcome,created)
                         VALUES(1,1,0,'no_answer',20)""")
        self.assertEqual(campaign_messages.action_page(app.db,'','phone','attention',1)['total'],1)
        with app.db() as c:
            item={'id':1,'project_id':project,'redial_id':0,'outcome':'answered'}
            campaign_messages.record_redial(c,item,app.phone_campaigns.dial_number)
            with self.assertRaises(ValueError):
                campaign_messages.record_redial(c,item,app.phone_campaigns.dial_number)
            self.assertEqual(c.execute('SELECT outcome FROM phone_campaign_calls').fetchone()[0],'no_answer')
            self.assertEqual(c.execute('SELECT sent_at FROM messages WHERE id=1').fetchone()[0],20)
        self.assertEqual(campaign_messages.action_page(app.db,'','phone','attention',1)['total'],0)

    def test_contact_history_keeps_deleted_queues_and_respects_project_scope(self):
        other=shared_project.create(app.db,{'name':'Other project','share_contacts':True})
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='deleted' WHERE id=1")
            c.execute("INSERT INTO campaigns(id,name,offer,audience,created,project_id) VALUES(2,'Other queue','Offer','ICP',0,?)",(other['id'],))
            c.execute("""INSERT INTO messages(campaign_id,contact_id,position,subject,body,status,due,sent_at,deleted)
                         VALUES(1,1,0,'Sent message','Private body','sent',10,20,1),
                               (1,1,1,'Cancelled','Private body','cancelled',30,NULL,0),
                               (2,1,0,'Other message','Private body','queued',40,NULL,0)""")
            first,=campaign_messages.contact_history(c,1,1)
            self.assertEqual((first['id'],first['name'],first['channel'],first['status'],first['sent']),(1,'Test','email','deleted',1))
            self.assertEqual([(m['subject'],m['sent_at'],m['deleted']) for m in first['messages']],
                             [('Sent message',20,1),('Cancelled',None,0)])
            self.assertNotIn('body',first['messages'][0])
            self.assertEqual([queue['name'] for queue in campaign_messages.contact_history(c,1,other['id'])],['Other queue'])

    def test_pagination_includes_messages_beyond_workspace_limit_and_clamps(self):
        with app.db() as c:
            c.executemany("INSERT INTO messages(campaign_id,contact_id,position,subject,body,due) VALUES(1,1,?,'Subject','Body',0)",((i,) for i in range(2051)))
        result=campaign_messages.page(app.db,1,206,10)
        self.assertEqual(result['total'],2051)
        self.assertEqual(len(result['messages']),1)
        self.assertEqual(result['messages'][0]['position'],2050)
        self.assertEqual(campaign_messages.page(app.db,1,999,100)['page'],21)
        for size in (0,7,10000):
            with self.assertRaises(ValueError):campaign_messages.page(app.db,1,1,size)

    def test_list_starts_with_first_message_in_smtp_queue(self):
        with app.db() as c:
            app.add_contact(c, {'name':'Second','email':'second@example.com'})
        app.prepare(1)
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
            c.execute('UPDATE messages SET due=10 WHERE position=0')
            c.execute("UPDATE messages SET due=1 WHERE position=0 AND contact_id=(SELECT id FROM contacts WHERE email='second@example.com')")
        first = campaign_messages.page(app.db,1)['messages'][0]
        self.assertEqual(first['email'],'second@example.com')
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one()
            mail = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
        self.assertEqual(str(mail['To']),first['email'])

    def test_channel_filter_counts_matches_before_pagination_and_keeps_call_queue_separate(self):
        with app.db() as c:
            c.execute("UPDATE campaigns SET channel='mixed',status='paused' WHERE id=1")
            c.execute("UPDATE steps SET channel=CASE position WHEN 0 THEN 'email' ELSE 'phone' END WHERE campaign_id=1")
            for index in range(10):
                email=f'person{index}@example.com'
                app.add_contact(c,{'name':f'Person {index}','email':email})
                contact_id=c.execute('SELECT id FROM contacts WHERE email=?',(email,)).fetchone()[0]
                c.execute("""INSERT INTO messages(campaign_id,contact_id,position,subject,body,due)
                             VALUES(1,?,0,'Email','Body',?)""",(contact_id,index))
            c.execute("""INSERT INTO messages(campaign_id,contact_id,position,subject,body,due)
                         VALUES(1,1,1,'Call','Body',12)""")
        result=campaign_messages.page(app.db,1,2,10,channel='phone')
        self.assertEqual(result['channels'],['email','phone'])
        self.assertEqual((result['total'],result['page']),(1,1))
        self.assertEqual([message['delivery_channel'] for message in result['messages']],['phone'])
        self.assertEqual(campaign_messages.page(app.db,1,calls_only=True)['total'],0)
        with self.assertRaises(ValueError):
            campaign_messages.page(app.db,1,channel='mixed')

    def test_removal_cancels_followups_and_keeps_delivery_history(self):
        app.prepare(1)
        with app.db() as c:ids=[row[0] for row in c.execute('SELECT id FROM messages ORDER BY position')]
        result=campaign_messages.remove(app.db,{'campaign_id':1,'ids':[ids[0],ids[0]]})
        self.assertEqual(result['deleted'],1)
        self.assertEqual(result['cancelled_followups'],1)
        app.prepare(1)
        visible=campaign_messages.page(app.db,1)['messages']
        self.assertEqual(len(visible),1)
        self.assertEqual(visible[0]['status'],'cancelled')
        with app.db() as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM messages').fetchone()[0],2)
            c.execute("UPDATE messages SET status='sent',message_id='<history>',sent_at=123 WHERE id=?",(ids[1],))
        campaign_messages.remove(app.db,{'campaign_id':1,'ids':[ids[1]]})
        with app.db() as c:
            row=c.execute('SELECT * FROM messages WHERE id=?',(ids[1],)).fetchone()
            self.assertEqual((row['status'],row['message_id'],row['sent_at']),('sent','<history>',123))
        self.assertEqual(campaign_messages.page(app.db,1)['total'],0)

    def test_active_sending_wrong_campaign_and_invalid_batch_are_rejected(self):
        app.prepare(1)
        with app.db() as c:
            ids=[row[0] for row in c.execute('SELECT id FROM messages')]
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
        with self.assertRaises(ValueError):campaign_messages.remove(app.db,{'campaign_id':1,'ids':ids})
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='paused' WHERE id=1")
            c.execute("UPDATE messages SET status='sending' WHERE id=?",(ids[0],))
        for values in (ids,[ids[1],999999],[True],[],[-1]):
            with self.subTest(values=values),self.assertRaises(ValueError):campaign_messages.remove(app.db,{'campaign_id':1,'ids':values})
        with app.db() as c:
            self.assertEqual(c.execute('SELECT SUM(deleted) FROM messages').fetchone()[0],0)
            c.execute("INSERT INTO campaigns(id,name,offer,audience,created) VALUES(2,'Other','Offer','ICP',0)")
        with self.assertRaises(ValueError):campaign_messages.remove(app.db,{'campaign_id':2,'ids':[ids[1]]})
