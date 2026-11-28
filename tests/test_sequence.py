import json
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

import test_app
import app
import sequence_conditions as conditions


class SequenceTests(unittest.TestCase):
    setUp = test_app.SystemTests.setUp
    tearDown = test_app.SystemTests.tearDown

    def test_mixed_sequence_waits_for_each_channel_and_records_the_call(self):
        server = app.ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
        original_port = app.PORT
        app.PORT = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        base = f'http://127.0.0.1:{app.PORT}/api/'

        def request(path, data=None):
            headers = {'Content-Type':'application/json', 'X-CSRF-Token':app.CSRF}
            payload = None if data is None else json.dumps(data).encode()
            with urllib.request.urlopen(urllib.request.Request(base+path, payload, headers)) as response:
                return json.load(response)

        steps = [
            dict(channel=channel, delay_days=day, subject=f'Step {index}', body='For {{name}}')
            for index, (channel, day) in enumerate((('email',0),('email',3),('linkedin',5),('manual',5),('phone',5)))
        ]
        try:
            with app.db() as c:
                app.update_contact_phone(c, {'id':1,'phone':'+48123456789'})
            scenarios = [{'domain':'example.com','start_url':'https://example.com/',
                          'instructions':'Read the page title.','actions':[{'type':'waitFor','selector':'main'}]}]
            campaign_id = request('campaigns', {'name':'Mixed', 'offer':'Services', 'channel':'mixed',
                                                'steps':steps, 'manual_scenarios':scenarios})['id']
            request('campaign/prepare', {'id':campaign_id})
            with app.db() as c:
                ids = [row[0] for row in c.execute('SELECT id FROM messages WHERE campaign_id=? ORDER BY position',(campaign_id,))]
            first, followup, linkedin, browser_task, call = ids
            now = time.time()
            day = 86400
            with patch('app.smtplib.SMTP') as smtp:
                send = smtp.return_value.__enter__.return_value.send_message
                with patch('app.time.time', return_value=now):
                    request('campaign/status', {'id':campaign_id,'status':'active'})
                    app.send_one()
                    self.assertEqual(send.call_count,1)
                    with self.assertRaises(urllib.error.HTTPError):
                        request('linkedin/sent', {'id':linkedin})
                with patch('app.time.time', return_value=now+4*day):
                    app.send_one()
                    self.assertEqual(send.call_count,2)
                with patch('app.time.time', return_value=now+5*day):
                    self.assertEqual(request(f'linkedin/queue?campaign_id={campaign_id}')['messages'],[])
                with patch('app.time.time', return_value=now+6*day):
                    rows=request(f'linkedin/queue?campaign_id={campaign_id}')['messages']
                    self.assertEqual([row['id'] for row in rows],[linkedin])
                    queue=f'campaign/messages?campaign_id={campaign_id}&queue=phone'
                    manual_queue=f'manual-interaction/queue?campaign_id={campaign_id}'
                    self.assertEqual(request(queue)['messages'],[])
                    self.assertEqual(request(manual_queue)['messages'],[])
                    request('linkedin/sent', {'id':linkedin})
                    task,=request(manual_queue)['messages']
                    self.assertEqual((task['id'],task['scenarios'][0]['domain']),(browser_task,'example.com'))
                    self.assertEqual(request(queue)['messages'],[])
                    request('manual-interaction/complete', {'id':browser_task})
                    ready,=request(queue)['messages']
                    self.assertEqual((ready['id'],ready['dial']),(call,'+48123456789'))
                    request('campaign/call', {'id':call,'outcome':'answered'})
                    self.assertEqual(request(queue)['messages'],[])
                    with self.assertRaises(urllib.error.HTTPError):
                        request('campaign/call', {'id':call,'outcome':'answered'})
                    app.send_one()
                    self.assertEqual(send.call_count,2)
            with app.db() as c:
                self.assertEqual([tuple(row) for row in c.execute(
                    'SELECT id,status FROM messages WHERE campaign_id=? ORDER BY position', (campaign_id,))],
                    [(message_id,'sent') for message_id in (first,followup,linkedin,browser_task,call)])
                self.assertEqual(c.execute('SELECT outcome FROM phone_campaign_calls WHERE campaign_id=?',(campaign_id,)).fetchone()[0],
                                 'answered')
        finally:
            server.shutdown()
            thread.join()
            server.server_close()
            app.PORT = original_port

    def test_unavailable_email_is_skipped_without_consuming_smtp_capacity(self):
        with app.db() as c:
            c.execute("UPDATE contacts SET email='' WHERE id=1")
            c.execute("UPDATE campaigns SET channel='mixed' WHERE id=1")
            c.execute("UPDATE steps SET channel=CASE position WHEN 0 THEN 'email' ELSE 'linkedin' END,delay_days=0")
        app.prepare(1)
        with app.db() as c:
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
        app.sequence_delivery.advance_unavailable(app.db, app.MAIL_LOCK, app.phone_campaigns.dial_number)
        with app.db() as c:
            rows=[tuple(row) for row in c.execute('SELECT status,sent_at FROM messages ORDER BY position')]
            self.assertEqual(rows,[('skipped',None),('queued',None)])
            self.assertEqual(app.delivery_status.email_totals(c,0),(0,0))

    def test_step_channel_migration_keeps_existing_channel_choices(self):
        with app.sqlite3.connect(':memory:') as c:
            c.execute("CREATE TABLE steps(id INTEGER PRIMARY KEY,channel TEXT CHECK(channel IN ('email','linkedin','phone')))")
            c.execute("INSERT INTO steps(channel) VALUES('linkedin'),('phone'),(NULL)")
            app.sequence_delivery.init_schema(c)
            app.sequence_delivery.init_schema(c)
            c.execute("INSERT INTO steps(channel) VALUES('manual')")
            self.assertEqual([row[0] for row in c.execute('SELECT channel FROM steps ORDER BY id')],
                             ['linkedin','phone',None,'manual'])

    def test_positioned_condition_preserves_earlier_email_and_skips_remaining(self):
        rule=[{'field':'role','operator':'equals','value':'CEO','before_step':1}]
        with app.db() as c:
            c.execute('UPDATE campaigns SET conditions=? WHERE id=1',(json.dumps(rule),))
            c.execute('UPDATE steps SET delay_days=0 WHERE campaign_id=1')
        app.prepare(1)
        with app.db() as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM messages').fetchone()[0],2)
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one();app.send_one()
            smtp.return_value.__enter__.return_value.send_message.assert_called_once()
        with app.db() as c:
            self.assertEqual([row[0] for row in c.execute('SELECT status FROM messages ORDER BY position')],['sent','cancelled'])
            self.assertEqual(c.execute('SELECT status FROM contacts WHERE id=1').fetchone()[0],'active')
            self.assertIn('warunek',c.execute('SELECT error FROM messages WHERE position=1').fetchone()[0])
            c.execute("UPDATE contacts SET role='CEO' WHERE id=1")
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one();smtp.assert_not_called()

    def test_positioned_condition_yes_continues_to_followup(self):
        rule=[{'field':'company','operator':'equals','value':'Acme','before_step':1}]
        with app.db() as c:
            c.execute('UPDATE campaigns SET conditions=? WHERE id=1',(json.dumps(rule),))
            c.execute('UPDATE steps SET delay_days=0 WHERE campaign_id=1')
        app.prepare(1)
        with app.db() as c:c.execute("UPDATE campaigns SET status='active' WHERE id=1")
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one();app.send_one()
            self.assertEqual(smtp.return_value.__enter__.return_value.send_message.call_count,2)

    def test_positioned_rules_validate_and_only_apply_after_their_location(self):
        rule=[{'field':'company','operator':'equals','value':'Other','before_step':2}]
        contact={'email':'a@example.com','company':'Acme'}
        self.assertEqual(conditions.validate(rule),rule)
        self.assertTrue(conditions.matches(rule,contact))
        self.assertTrue(conditions.matches(rule,contact,1))
        self.assertFalse(conditions.matches(rule,contact,2))
        self.assertTrue(conditions.matches(rule,contact,3,since=2))
        for position in (-1,7,'1',True):
            with self.subTest(position=position),self.assertRaises(ValueError):conditions.validate([{**rule[0],'before_step':position}])

    def test_conditions_filter_preparation_and_sending(self):
        rule = [{'field': 'role', 'operator': 'contains', 'value': 'CEO'}]
        with app.db() as c:
            c.execute('UPDATE campaigns SET conditions=? WHERE id=1', (json.dumps(rule),))
            c.execute("UPDATE contacts SET role='CEO' WHERE id=1")
            app.add_contact(c, {'email': 'other@example.com', 'role': 'Intern'})
        app.prepare(1)
        with app.db() as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM messages').fetchone()[0], 2)
            c.execute("UPDATE campaigns SET status='active' WHERE id=1")
            c.execute("UPDATE contacts SET role='Intern' WHERE id=1")
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one()
            smtp.assert_not_called()
        with app.db() as c:
            c.execute("UPDATE contacts SET role='CEO' WHERE id=1")
        with patch('app.smtplib.SMTP') as smtp:
            app.send_one()
            smtp.return_value.__enter__.return_value.send_message.assert_called_once()

    def test_invalid_and_compound_conditions(self):
        rules = conditions.validate([{'field': 'email', 'operator': 'is_set'}, {'field': 'company', 'operator': 'equals', 'value': ' ACME '}])
        self.assertTrue(conditions.matches(rules, {'email': 'a@example.com', 'company': 'Acme'}))
        self.assertFalse(conditions.matches(rules, {'email': '', 'company': 'Acme'}))
        self.assertFalse(conditions.matches('not-json', {}))
        for value in ([{'field': 'password', 'operator': 'is_set'}], [{'field': 'role', 'operator': 'contains', 'value': ''}], [{}]*11):
            with self.assertRaises(ValueError):
                conditions.validate(value)

    def test_step_ai_is_template_only_and_validates_output(self):
        with patch.dict('os.environ', {'OPENAI_API_KEY': 'fixture'}), patch('app.ai_service.generate_json', return_value={'subject': 'Hello {{company}}', 'body': 'Hi {{name}}, let us talk.'}) as generate:
            result = app.step_prompt({'mode': 'first_touch', 'offer': 'Shipping services', 'language': 'en', 'note': 'Keep it short'})
            self.assertIn('{{name}}', result['body'])
            self.assertEqual(generate.call_args.args[1]['note'], 'Keep it short')
        with patch.dict('os.environ', {'OPENAI_API_KEY': 'fixture'}), patch('app.ai_service.generate_json', return_value={'subject': 'Hello', 'body': '{{unknown_variable}}'}):
            with self.assertRaises(ValueError):
                app.step_prompt({'mode': 'first_touch', 'offer': 'Shipping services'})
        with app.db() as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM messages').fetchone()[0], 0)

    def test_success_stories_excludes_homepage_and_requires_actual_story(self):
        root = {'url': 'https://sender.example/', 'title': 'Sender', 'summary': 'Our services', 'excerpt': 'Our services', 'links': []}
        with patch.dict('os.environ', {'OPENAI_API_KEY': 'fixture'}), patch.object(app.library, 'page', return_value=root), patch('app.ai_service.generate_json') as generate:
            with self.assertRaisesRegex(ValueError, 'historii sukcesu'):
                app.proof_points_from_website({'website': 'sender.example', 'stories_only': True})
            generate.assert_not_called()
        root['links'] = [('/case-study', 'Success story')]
        case = dict(root, url='https://sender.example/case-study', excerpt='Delivered 120 projects.', summary='Delivered 120 projects.')
        with patch.dict('os.environ', {'OPENAI_API_KEY': 'fixture'}), patch.object(app.library, 'page', side_effect=[root, case]), patch('app.ai_service.generate_json', return_value={'proof_points': 'https://sender.example/case-study\tDelivered 120 projects.'}) as generate:
            result = app.proof_points_from_website({'website': 'sender.example', 'stories_only': True})
            self.assertNotIn(root['url'], generate.call_args.args[1]['pages'])
            self.assertIn('120 projects', result['proof_points'])
