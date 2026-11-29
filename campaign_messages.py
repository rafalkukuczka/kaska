"""Paged campaign messages and reversible removal from the working list."""
import math
import time
import delivery_status
import project_scope
import sequence_delivery
from sequence_delivery import REMOVED_PREDECESSOR_REASON


def init_schema(c):
    if 'deleted' not in {row[1] for row in c.execute('PRAGMA table_info(messages)')}:
        c.execute('ALTER TABLE messages ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0')
    c.execute('CREATE INDEX IF NOT EXISTS campaign_message_pages ON messages(campaign_id,deleted,id)')
    c.execute('CREATE INDEX IF NOT EXISTS contact_message_history ON messages(contact_id,campaign_id,position)')
    c.execute("""CREATE TABLE IF NOT EXISTS campaign_phone_redials (
        id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        outcome TEXT NOT NULL CHECK(outcome IN ('answered','no_answer')), created REAL NOT NULL)""")
    c.execute('CREATE INDEX IF NOT EXISTS campaign_phone_redials_message ON campaign_phone_redials(message_id,id)')


def contact_history(connection, contact_id, project_id):
    project_scope.require_contact(connection, contact_id, project_id)
    queues = {}
    for row in connection.execute("""SELECT p.id AS campaign_id,p.name,p.channel,
        p.status AS campaign_status,m.position,m.subject,m.status,m.due,m.sent_at,m.error,m.deleted
        FROM messages m JOIN campaigns p ON p.id=m.campaign_id
        WHERE m.contact_id=? AND p.project_id=?
        ORDER BY p.created DESC,p.id DESC,m.position,m.id""", (contact_id, project_id)):
        queue = queues.setdefault(row['campaign_id'], {
            'id': row['campaign_id'], 'name': row['name'], 'channel': row['channel'], 'status': row['campaign_status'],
            'sent': 0, 'messages': [],
        })
        queue['sent'] += row['status'] == 'sent'
        queue['messages'].append({key: row[key] for key in
                                  ('position', 'subject', 'status', 'due', 'sent_at', 'error', 'deleted')})
    return list(queues.values())


def page(db,campaign_id,page_number=1,page_size=25,*,calls_only=False,channel=None):
    campaign_id=int(campaign_id);page_number=int(page_number);page_size=int(page_size)
    if page_number<1 or page_size not in (10,25,50,100):raise ValueError('Nieprawidłowa strona wiadomości.')
    if channel is not None and channel not in sequence_delivery.CHANNELS:raise ValueError('Nieznany kanał wiadomości.')
    with db() as c:
        campaign=c.execute("SELECT * FROM campaigns WHERE id=? AND status!='deleted'",(campaign_id,)).fetchone()
        if not campaign:raise ValueError('Nie znaleziono kampanii.')
        channels={row['channel'] or campaign['channel'] for row in c.execute(
            'SELECT DISTINCT channel FROM steps WHERE campaign_id=?',(campaign_id,))}
        channels=[option for option in sequence_delivery.CHANNELS if option in channels]
        if calls_only:
            if campaign['channel']!='mixed':
                return {'messages':[],'total':0,'page':1,'page_size':page_size,'channels':channels}
            rows=[dict(row) for row in c.execute("""SELECT m.*,t.email,t.name AS contact_name FROM messages m
                JOIN contacts t ON t.id=m.contact_id JOIN steps s ON s.campaign_id=m.campaign_id AND s.position=m.position
                WHERE m.campaign_id=? AND s.channel='phone' AND m.status='queued' AND m.deleted=0
                ORDER BY m.due,m.id""",(campaign_id,))]
            delivery_status.annotate(c,campaign,rows)
            ready=[row for row in rows if row['delivery_reason']=='ready']
            total=len(ready)
            page_number=min(page_number,max(1,math.ceil(total/page_size)))
            start=(page_number-1)*page_size
            return {'messages':ready[start:start+page_size],'total':total,'page':page_number,'page_size':page_size,'channels':channels}
        source='FROM messages m WHERE m.campaign_id=? AND m.deleted=0'
        args=(campaign_id,)
        if channel:
            source=f'''FROM messages m JOIN campaigns p ON p.id=m.campaign_id
                {sequence_delivery.STEP_JOIN} WHERE m.campaign_id=? AND m.deleted=0
                AND {sequence_delivery.EFFECTIVE_CHANNEL}=?'''
            args+=(channel,)
        total=c.execute(f'SELECT COUNT(*) {source}',args).fetchone()[0]
        page_number=min(page_number,max(1,math.ceil(total/page_size)))
        # Use the SMTP queue order, including the stable tie-breaker for equal due dates.
        rows=[dict(row) for row in c.execute(f'''SELECT m.*,
            (SELECT t.email FROM contacts t WHERE t.id=m.contact_id) AS email {source}
            ORDER BY m.due,m.id LIMIT ? OFFSET ?''',(*args,page_size,(page_number-1)*page_size))]
        delivery_status.annotate(c,campaign,rows)
    return {'messages':rows,'total':total,'page':page_number,'page_size':page_size,'channels':channels}


def remove(db,item):
    campaign_id=item.get('campaign_id');ids=item.get('ids')
    if type(campaign_id)!=int or not isinstance(ids,list) or not 1<=len(ids)<=2000 or any(type(i)!=int or i<1 for i in ids):raise ValueError('Wybierz wiadomości do usunięcia.')
    ids=list(dict.fromkeys(ids));rows=[];cancelled=0
    with db() as c:
        c.execute('PRAGMA busy_timeout=3000')
        c.execute('BEGIN IMMEDIATE')
        campaign=c.execute("SELECT status FROM campaigns WHERE id=? AND status!='deleted'",(campaign_id,)).fetchone()
        if not campaign:raise ValueError('Nie znaleziono kampanii.')
        if campaign['status']=='active':raise ValueError('Wstrzymaj kampanię przed usunięciem wiadomości.')
        for start in range(0,len(ids),500):
            chunk=ids[start:start+500]
            rows.extend(c.execute('SELECT * FROM messages WHERE campaign_id=? AND deleted=0 AND id IN ('+','.join('?'*len(chunk))+')',(campaign_id,*chunk)).fetchall())
        if len(rows)!=len(ids):raise ValueError('Nie znaleziono wszystkich wybranych wiadomości w tej kampanii.')
        if any(row['status']=='sending' for row in rows):raise ValueError('Wybrana wiadomość jest właśnie wysyłana. Poczekaj na zakończenie.')
        for row in rows:
            if row['status']=='queued':
                cancelled+=c.execute("UPDATE messages SET status='cancelled',error=? WHERE campaign_id=? AND contact_id=? AND position>? AND status='queued' AND deleted=0",(REMOVED_PREDECESSOR_REASON,campaign_id,row['contact_id'],row['position'])).rowcount
                c.execute("UPDATE messages SET status='cancelled' WHERE id=?",(row['id'],))
        c.executemany('UPDATE messages SET deleted=1 WHERE id=?',((i,) for i in ids))
        c.execute('UPDATE campaigns SET revision=revision+1 WHERE id=?', (campaign_id,))
    return {'deleted':len(ids),'cancelled_followups':cancelled}


def action_page(db, campaign_id, channel, status, page_number, read_phone=None):
    page_number = int(page_number)
    if not 1 <= page_number <= 10**6 or channel not in ('', *sequence_delivery.CHANNELS):
        raise ValueError('Nieprawidłowy filtr kolejki działań.')
    groups = {'': (), 'queued': ('queued', 'sending'), 'attention': (),
              'sent': ('sent',), 'stopped': ('cancelled', 'skipped')}
    if status not in groups:
        raise ValueError('Nieprawidłowy status działania.')
    with db() as c:
        c.execute('BEGIN')
        project_id = project_scope.active(c)
        where = ["p.project_id=?", "p.status!='deleted'", "m.deleted=0"]
        params = [project_id]
        if campaign_id:
            campaign_id = int(campaign_id)
            project_scope.require_campaign(c, campaign_id, project_id)
            where.append('m.campaign_id=?')
            params.append(campaign_id)
        if channel:
            where.append(sequence_delivery.EFFECTIVE_CHANNEL + '=?')
            params.append(channel)
        if status == 'attention':
            where.append(f"""(m.status='uncertain' OR
                (s.channel='phone' AND m.status='sent' AND {sequence_delivery.CONTACT_ACTIVE} AND p.status='active'
                AND COALESCE((SELECT r.outcome FROM campaign_phone_redials r WHERE r.message_id=m.id ORDER BY r.id DESC LIMIT 1),
                (SELECT a.outcome FROM phone_campaign_calls a WHERE a.campaign_id=m.campaign_id
                AND a.contact_id=m.contact_id AND a.position=m.position))='no_answer'))""")
        elif groups[status]:
            where.append('m.status IN (' + ','.join('?' for _ in groups[status]) + ')')
            params.extend(groups[status])
        query = f"""FROM messages m JOIN campaigns p ON p.id=m.campaign_id JOIN contacts t ON t.id=m.contact_id
                    {sequence_delivery.STEP_JOIN} WHERE {' AND '.join(where)}"""
        size = 50
        total = c.execute('SELECT COUNT(*) ' + query, params).fetchone()[0]
        page_number = min(page_number, max(1, math.ceil(total / size)))
        rows = [dict(row) for row in c.execute(f"""SELECT m.id,m.campaign_id,m.contact_id,m.position,m.subject,
            m.status,m.due,m.sent_at,m.error,m.message_id,p.name AS campaign_name,p.status AS campaign_status,
            CASE WHEN s.channel='phone' THEN m.body END AS call_script,
            t.name AS contact_name,t.email,t.status AS contact_status {query}
            ORDER BY CASE m.status WHEN 'uncertain' THEN 0 WHEN 'sending' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END,
                     CASE WHEN m.status IN ('queued','sending','uncertain') THEN m.due ELSE -COALESCE(m.sent_at,m.due) END,m.id
            LIMIT ? OFFSET ?""", (*params, size, (page_number - 1) * size))]
        by_campaign = {}
        for row in rows:
            by_campaign.setdefault(row['campaign_id'], []).append(row)
        for cid, messages in by_campaign.items():
            campaign = c.execute('SELECT * FROM campaigns WHERE id=?', (cid,)).fetchone()
            delivery_status.annotate(c, campaign, messages)
        phone_ids = [row['id'] for row in rows if row['delivery_channel']=='phone' and row['call_outcome']]
        if phone_ids:
            latest = {row['message_id']: row for row in c.execute(f"""SELECT * FROM campaign_phone_redials
                WHERE id IN (SELECT MAX(id) FROM campaign_phone_redials WHERE message_id IN
                ({','.join('?' for _ in phone_ids)}) GROUP BY message_id)""", phone_ids)}
            for row in rows:
                if row['id'] in latest:
                    attempt = latest[row['id']]
                    row.update(call_outcome=attempt['outcome'], redial_id=attempt['id'], last_redial_at=attempt['created'])
        phone_queues = []
        if read_phone is not None and channel in ('', 'phone') and status in ('', 'queued'):
            phones = c.execute("""SELECT id,name FROM campaigns WHERE project_id=? AND status='active' AND channel='phone'
                AND (?=0 OR id=?) ORDER BY id""", (project_id, campaign_id or 0, campaign_id or 0)).fetchall()
            for campaign in phones:
                data = read_phone(c, campaign['id'])
                phone_queues.append({'id': campaign['id'], 'name': campaign['name'], 'count': len(data['queue']),
                    'revision': data['revision'], 'queue': [{
                        **{key: person.get(key) for key in ('id', 'name', 'dial', 'position', 'flow_id')},
                        'script': person['script'] if person.get('flow_id') else data['scripts'][person['position']],
                        'time_variant': person.get('time_variant') if person.get('flow_id') else data['time_variants'][person['position']],
                    } for person in data['queue'][:10]]})
    return {'project_id': project_id, 'messages': rows, 'total': total, 'page': page_number,
            'page_size': size, 'phone_queues': phone_queues}


def retry_email(c, item):
    project = project_scope.active(c)
    if item.get('project_id') != project or item.get('checked') is not True:
        raise ValueError('Sprawdź skrzynkę i potwierdź ponowienie dla bieżącego projektu.')
    identifier = item.get('id')
    if type(identifier) is not int or not 0 < identifier < 2**63 or 'message_id' not in item:
        raise ValueError('Nieprawidłowa wiadomość.')
    row = c.execute(f"""SELECT m.message_id FROM messages m JOIN campaigns p ON p.id=m.campaign_id
        JOIN contacts t ON t.id=m.contact_id {sequence_delivery.STEP_JOIN}
        WHERE m.id=? AND p.project_id=? AND p.status IN ('active','paused')
        AND m.deleted=0 AND m.status='uncertain' AND {sequence_delivery.EFFECTIVE_CHANNEL}='email'
        AND {sequence_delivery.CONTACT_ACTIVE}""", (identifier, project)).fetchone()
    if row is None or row['message_id'] != item['message_id']:
        raise ValueError('Stan wiadomości się zmienił lub kontakt jest nieaktywny. Odśwież kolejkę.')
    c.execute("UPDATE messages SET status='queued',due=?,error=NULL WHERE id=?", (time.time(), identifier))


def record_redial(c, item, dial_number):
    project = project_scope.active(c)
    identifier, outcome, attempt = item.get('id'), item.get('outcome'), item.get('redial_id')
    if (item.get('project_id') != project or type(identifier) is not int or not 0 < identifier < 2**63
            or type(attempt) is not int or outcome not in ('answered', 'no_answer')):
        raise ValueError('Nieprawidłowy wynik ponowienia telefonu.')
    row = c.execute(f"""SELECT json_extract(t.research_data,'$.work_phone') AS phone, a.outcome,
        (SELECT MAX(id) FROM campaign_phone_redials WHERE message_id=m.id) AS last_id
        FROM messages m JOIN campaigns p ON p.id=m.campaign_id JOIN contacts t ON t.id=m.contact_id
        JOIN phone_campaign_calls a ON a.campaign_id=m.campaign_id AND a.contact_id=m.contact_id AND a.position=m.position
        {sequence_delivery.STEP_JOIN}
        WHERE m.id=? AND p.project_id=? AND p.status='active' AND m.deleted=0 AND m.status='sent'
        AND {sequence_delivery.EFFECTIVE_CHANNEL}='phone' AND {sequence_delivery.CONTACT_ACTIVE}""", (identifier, project)).fetchone()
    if not row or not dial_number(row['phone']) or (row['last_id'] or 0) != attempt:
        raise ValueError('Stan telefonu się zmienił. Odśwież kolejkę.')
    previous = c.execute('SELECT outcome FROM campaign_phone_redials WHERE id=?', (attempt,)).fetchone() if attempt else row
    if previous['outcome'] != 'no_answer':
        raise ValueError('Ponowienie jest dostępne po nieodebranym połączeniu.')
    c.execute('INSERT INTO campaign_phone_redials(message_id,outcome,created) VALUES(?,?,?)', (identifier, outcome, time.time()))
