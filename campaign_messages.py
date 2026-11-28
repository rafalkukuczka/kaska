"""Paged campaign messages and reversible removal from the working list."""
import math
import delivery_status
import project_scope
from sequence_delivery import REMOVED_PREDECESSOR_REASON


def init_schema(c):
    if 'deleted' not in {row[1] for row in c.execute('PRAGMA table_info(messages)')}:
        c.execute('ALTER TABLE messages ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0')
    c.execute('CREATE INDEX IF NOT EXISTS campaign_message_pages ON messages(campaign_id,deleted,id)')
    c.execute('CREATE INDEX IF NOT EXISTS contact_message_history ON messages(contact_id,campaign_id,position)')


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


def page(db,campaign_id,page_number=1,page_size=25,*,calls_only=False):
    campaign_id=int(campaign_id);page_number=int(page_number);page_size=int(page_size)
    if page_number<1 or page_size not in (10,25,50,100):raise ValueError('Nieprawidłowa strona wiadomości.')
    with db() as c:
        campaign=c.execute("SELECT * FROM campaigns WHERE id=? AND status!='deleted'",(campaign_id,)).fetchone()
        if not campaign:raise ValueError('Nie znaleziono kampanii.')
        if calls_only:
            if campaign['channel']!='mixed':
                return {'messages':[],'total':0,'page':1,'page_size':page_size}
            rows=[dict(row) for row in c.execute("""SELECT m.*,t.email,t.name AS contact_name FROM messages m
                JOIN contacts t ON t.id=m.contact_id JOIN steps s ON s.campaign_id=m.campaign_id AND s.position=m.position
                WHERE m.campaign_id=? AND s.channel='phone' AND m.status='queued' AND m.deleted=0
                ORDER BY m.due,m.id""",(campaign_id,))]
            delivery_status.annotate(c,campaign,rows)
            ready=[row for row in rows if row['delivery_reason']=='ready']
            total=len(ready)
            page_number=min(page_number,max(1,math.ceil(total/page_size)))
            start=(page_number-1)*page_size
            return {'messages':ready[start:start+page_size],'total':total,'page':page_number,'page_size':page_size}
        total=c.execute('SELECT COUNT(*) FROM messages WHERE campaign_id=? AND deleted=0',(campaign_id,)).fetchone()[0]
        page_number=min(page_number,max(1,math.ceil(total/page_size)))
        # Use the SMTP queue order, including the stable tie-breaker for equal due dates.
        rows=[dict(row) for row in c.execute('SELECT m.*,t.email FROM messages m LEFT JOIN contacts t ON t.id=m.contact_id WHERE m.campaign_id=? AND m.deleted=0 ORDER BY m.due,m.id LIMIT ? OFFSET ?',(campaign_id,page_size,(page_number-1)*page_size))]
        delivery_status.annotate(c,campaign,rows)
    return {'messages':rows,'total':total,'page':page_number,'page_size':page_size}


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
