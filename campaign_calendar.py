"""Monthly campaign schedule and paginated agenda in Warsaw time."""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import delivery_status
import discovery_pilot
import phone_campaigns
import project_scope


WARSAW = ZoneInfo('Europe/Warsaw')
PAGE_SIZE = 50


def _day(timestamp):
    return datetime.fromtimestamp(timestamp, WARSAW).date()


def _midnight(day):
    return datetime(day.year, day.month, day.day, tzinfo=WARSAW).timestamp()


def _message_events(connection, campaign, month_start, month_end, now):
    rows = [dict(row) for row in connection.execute("""
        SELECT m.id,m.contact_id,m.position,m.subject,m.status,m.due,m.sent_at,t.name
        FROM messages m JOIN contacts t ON t.id=m.contact_id
        WHERE m.campaign_id=? AND m.deleted=0 AND (
            m.status IN ('queued','sending','uncertain') OR m.sent_at>=? AND m.sent_at<?)
        ORDER BY m.contact_id,m.position
        """, (campaign['id'], month_start, month_end))]
    if not rows:
        return
    delivery_status.annotate(connection, campaign, rows, now=now)
    delays = dict(connection.execute('SELECT position,delay_days FROM steps WHERE campaign_id=?', (campaign['id'],)))
    projected = {}
    active = campaign['status'] == 'active'
    today = _day(now)
    has_discovery_review = active and connection.execute(
        'SELECT 1 FROM discovery_handoffs WHERE campaign_id=?', (campaign['id'],)).fetchone()
    for row in rows:
        position = row['position']
        status, reason = row['status'], row['delivery_reason']
        if status == 'sent' and row['sent_at'] is not None:
            timestamp, kind = row['sent_at'], 'completed'
        else:
            prior = projected.get((row['contact_id'], position-1))
            timestamp = row['next_attempt_at']
            if timestamp is None:
                timestamp = row['due']
                if prior is not None and position in delays and position-1 in delays:
                    timestamp = max(timestamp, prior + (delays[position]-delays[position-1])*86400)
            if status == 'queued' and not active:
                reason = 'paused' if campaign['status'] == 'paused' else 'not_started'
            elif reason in ('ready','scheduled','interval','daily_limit') and has_discovery_review:
                if not discovery_pilot.message_allowed(connection, campaign['id'], row['id']):
                    reason = 'discovery_review'
            if reason == 'ready':
                kind = 'ready'
            elif reason in ('scheduled', 'interval', 'daily_limit') and row['next_attempt_at'] is not None:
                kind = 'scheduled'
            elif reason == 'previous_step':
                kind = 'dependent'
            elif status in ('sending', 'uncertain'):
                kind = status
            else:
                kind = 'estimate'
            if active and _day(timestamp) < today:
                timestamp = now
        projected[row['contact_id'], position] = max(now, timestamp) if active and status == 'queued' else timestamp
        yield {'id':row['id'], 'channel':row['delivery_channel'], 'subject':row['subject'],
               'contact':row['name'], 'position':position, 'timestamp':timestamp,
               'kind':kind, 'reason':reason, 'call_outcome':row.get('call_outcome')}


def _phone_events(connection, campaign, month_start, month_end, now):
    for call in connection.execute("""
        SELECT a.rowid AS id,a.position,a.created,a.outcome,t.name
        FROM phone_campaign_calls a JOIN contacts t ON t.id=a.contact_id
        WHERE a.campaign_id=? AND a.created>=? AND a.created<?
        """, (campaign['id'], month_start, month_end)):
        yield {'id':call['id'], 'channel':'phone', 'contact':call['name'], 'position':call['position'],
               'timestamp':call['created'], 'kind':'completed', 'reason':'sent', 'call_outcome':call['outcome']}
    if campaign['status'] == 'active' and month_start <= now < month_end:
        for person in phone_campaigns.read(connection, campaign['id'])['queue']:
            yield {'id':person['id'], 'channel':'phone', 'contact':person['name'], 'position':person['position'],
                   'timestamp':now, 'kind':'unscheduled', 'reason':'ready'}


def read(db, requested_ids, selected_day, page, now=None):
    day = date.fromisoformat(selected_day)
    page = int(page)
    if day.year < 1970 or day.year > 9998 or page < 1:
        raise ValueError('Nieprawidłowa data lub strona kalendarza.')
    selected = {int(value) for value in requested_ids}
    if any(not 0 < identifier < 2**63 for identifier in selected):
        raise ValueError('Nieprawidłowy wybór kampanii.')
    first = day.replace(day=1)
    end = (first.replace(day=28)+timedelta(days=4)).replace(day=1)
    month_start, month_end = _midnight(first), _midnight(end)
    now = datetime.now(WARSAW).timestamp() if now is None else now
    counts, agenda = {}, []
    with db() as connection:
        connection.execute('BEGIN')
        project_id = project_scope.active(connection)
        campaigns = connection.execute("SELECT * FROM campaigns WHERE project_id=? AND status!='deleted'", (project_id,)).fetchall()
        if selected and not selected.issubset({campaign['id'] for campaign in campaigns}):
            raise ValueError('Nie znaleziono wybranych kampanii w tym projekcie.')
        for campaign in campaigns:
            if selected and campaign['id'] not in selected:
                continue
            events = _phone_events if campaign['channel']=='phone' else _message_events
            for event in events(connection, campaign, month_start, month_end, now):
                event_day = _day(event['timestamp'])
                if not first <= event_day < end:
                    continue
                channels = counts.setdefault(event_day.isoformat(), {})
                channel = event['channel']
                channels[channel] = channels.get(channel, 0) + 1
                if event_day == day:
                    agenda.append(dict(event, campaign_id=campaign['id'], campaign_name=campaign['name']))
    agenda.sort(key=lambda event: (event['timestamp'], event['campaign_id'], event['id']))
    total = len(agenda)
    page = min(page, max(1, (total+PAGE_SIZE-1)//PAGE_SIZE))
    offset = (page-1)*PAGE_SIZE
    return {'project_id':project_id, 'day':day.isoformat(), 'days':counts, 'total':total, 'page':page,
            'page_size':PAGE_SIZE, 'events':agenda[offset:offset+PAGE_SIZE]}
