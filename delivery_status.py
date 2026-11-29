"""Read-only explanations of the outbound worker's eligibility checks."""
import json
import os
import time
from datetime import datetime, timezone

import sequence_conditions
import sequence_delivery
from phone_campaigns import dial_number
from campaign_edit import recipient_statuses


def email_totals(c, midnight):
    history = f"""FROM messages m JOIN campaigns p ON p.id=m.campaign_id
        {sequence_delivery.STEP_JOIN} WHERE {sequence_delivery.EMAIL_HISTORY}"""
    sent = c.execute(f'SELECT COUNT(*) {history} AND m.sent_at>=?', (midnight,)).fetchone()[0]
    last = c.execute(f'SELECT MAX(m.sent_at) {history}').fetchone()[0] or 0
    return sent, last


def annotate(c, campaign, messages, now=None):
    now = time.time() if now is None else now
    by_person = {}
    for row in c.execute('SELECT * FROM messages WHERE campaign_id=?', (campaign['id'],)):
        by_person.setdefault(row['contact_id'], []).append(row)
    contacts = {row['id']: row for row in c.execute(
        'SELECT * FROM contacts WHERE id IN (SELECT contact_id FROM messages WHERE campaign_id=?)',
        (campaign['id'],))}
    steps = {row['position']: row for row in c.execute(
        'SELECT position,delay_days,channel FROM steps WHERE campaign_id=?', (campaign['id'],))}
    mixed = campaign['channel'] == 'mixed'
    calls = {(row['contact_id'], row['position']): row['outcome'] for row in c.execute(
        'SELECT contact_id,position,outcome FROM phone_campaign_calls WHERE campaign_id=?',
        (campaign['id'],))} if mixed else {}
    midnight = datetime.fromtimestamp(now, timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    sent, last = email_totals(c, midnight)
    limit = int(os.getenv('DAILY_SEND_LIMIT', '50'))
    interval = int(os.getenv('SEND_INTERVAL_SECONDS', '60'))
    simulation = c.execute("SELECT value FROM app_preferences WHERE key='data_simulation'").fetchone()
    smtp = bool(os.getenv('SMTP_HOST') and os.getenv('SMTP_FROM'))
    counts = {}
    next_times = []
    recipient_overrides = recipient_statuses(c,campaign['id'])
    for message in messages:
        code = message['status']
        earliest = None
        position = message['position']
        person = contacts.get(message['contact_id'])
        step = steps.get(position)
        channel = (step['channel'] if step else None) or campaign['channel']
        message['delivery_channel'] = channel
        override = recipient_overrides.get(message['contact_id'])
        message['campaign_recipient_status'] = override
        if mixed and channel == 'phone':
            research = json.loads(person['research_data'] or '{}') if person else {}
            message['dial'] = dial_number(research.get('work_phone'))
            message['call_outcome'] = calls.get((message['contact_id'], position))
        if code == 'queued':
            previous = [row for row in by_person.get(message['contact_id'], []) if row['position'] < position]
            legacy_linkedin = not mixed and channel == 'linkedin'
            uses_smtp_limits = channel == 'email'
            if override:
                code = 'campaign_contact_' + override
            elif not legacy_linkedin and campaign['status'] != 'active':
                code = 'paused' if campaign['status'] == 'paused' else 'not_started'
            elif not legacy_linkedin and simulation and simulation['value'] == 'on':
                code = 'simulation'
            elif uses_smtp_limits and not smtp:
                code = 'smtp_missing'
            elif not person or person['status'] != 'active':
                code = 'contact_inactive'
            elif person['simulated']:
                code = 'simulated_contact'
            elif not sequence_conditions.matches(campaign['conditions'], person, 0):
                code = 'condition'
            elif any(row['status'] not in ('sent', 'skipped') for row in previous):
                code = 'previous_step'
            elif not sequence_conditions.matches(campaign['conditions'], person, position, None if mixed else position-1):
                code = 'condition'
            else:
                prior = next((row for row in previous if row['position'] == position-1), None)
                completed_at = (prior['due'] if prior['status'] == 'skipped' else prior['sent_at']) if prior else None
                prior_step = steps.get(position-1)
                if position and (completed_at is None or not step or not prior_step):
                    code = 'previous_step'
                else:
                    earliest = message['due']
                    if prior:
                        earliest = max(earliest, completed_at + (step['delay_days'] - prior_step['delay_days'])*86400)
                    if uses_smtp_limits:
                        earliest = max(earliest, last+interval)
                    code = 'scheduled' if earliest > now else 'ready'
                    if mixed and ((channel == 'email' and not sequence_delivery.email_available(person['email'])) or
                                  (channel == 'phone' and not message['dial'])):
                        code = 'missing_destination'
                    elif uses_smtp_limits and sent >= limit:
                        earliest = max(earliest, midnight+86400) if limit > 0 else None
                        code = 'daily_limit'
                    elif uses_smtp_limits and last+interval > now:
                        code = 'interval'
                    if earliest is not None:
                        next_times.append(max(now, earliest))
        message['delivery_reason'] = code
        message['next_attempt_at'] = earliest
        if message['status'] == 'queued':
            counts[code] = counts.get(code, 0)+1
    return {'reasons': counts, 'next_attempt_at': min(next_times) if next_times else None,
            'daily_limit': limit, 'sent_today': sent, 'interval_seconds': interval}
