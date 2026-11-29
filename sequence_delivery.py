"""Delivery rules shared by the channels of a mixed campaign."""
import re
import time

import sequence_conditions


CHANNELS = ('email', 'linkedin', 'phone', 'manual')
REMOVED_PREDECESSOR_REASON = 'Usunięto wcześniejszą wiadomość z sekwencji.'
EFFECTIVE_CHANNEL = "COALESCE(s.channel, COALESCE(p.channel, 'email'))"
LOCALLY_STOPPED = """EXISTS (SELECT 1 FROM campaign_recipient_statuses r
    WHERE r.campaign_id=m.campaign_id AND r.contact_id=m.contact_id)"""
CONTACT_ACTIVE = f"(t.status='active' AND t.simulated=0 AND NOT {LOCALLY_STOPPED})"
STEP_JOIN = 'LEFT JOIN steps s ON s.campaign_id=m.campaign_id AND s.position=m.position'
EMAIL_HISTORY = "(m.message_id IS NOT NULL OR " + EFFECTIVE_CHANNEL + "='email')"
PREDECESSORS_DONE = """NOT EXISTS (
    SELECT 1 FROM messages prev WHERE prev.campaign_id=m.campaign_id
    AND prev.contact_id=m.contact_id AND prev.position<m.position
    AND prev.status NOT IN ('sent','skipped'))"""
FOLLOWUP_READY = """(m.position=0 OR EXISTS (
    SELECT 1 FROM messages prev JOIN steps ps ON ps.campaign_id=prev.campaign_id AND ps.position=prev.position
    WHERE prev.campaign_id=m.campaign_id AND prev.contact_id=m.contact_id AND prev.position=m.position-1
    AND CASE WHEN prev.status='skipped' THEN prev.due ELSE prev.sent_at END
        +(s.delay_days-ps.delay_days)*86400<=?))"""


def init_schema(connection):
    connection.execute("""CREATE TABLE IF NOT EXISTS campaign_recipient_statuses(
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
        contact_id INTEGER NOT NULL REFERENCES contacts(id),
        status TEXT NOT NULL CHECK(status IN ('paused','blocked')),
        PRIMARY KEY(campaign_id,contact_id))""")
    columns = {row[1] for row in connection.execute('PRAGMA table_info(steps)')}
    schema = connection.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='steps'").fetchone()[0]
    if 'channel' in columns and "'manual'" in schema:
        return
    connection.execute('SAVEPOINT update_step_channels')
    try:
        if 'channel' in columns:
            connection.execute('ALTER TABLE steps RENAME COLUMN channel TO previous_channel')
        connection.execute("ALTER TABLE steps ADD COLUMN channel TEXT CHECK(channel IN ('email','linkedin','phone','manual'))")
        if 'channel' in columns:
            connection.execute('UPDATE steps SET channel=previous_channel')
            connection.execute('ALTER TABLE steps DROP COLUMN previous_channel')
    except Exception:
        connection.execute('ROLLBACK TO update_step_channels')
        raise
    finally:
        connection.execute('RELEASE update_step_channels')


def email_available(value):
    return isinstance(value, str) and bool(re.fullmatch(r'[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+', value))


def advance_unavailable(db, lock, dial_number):
    with lock, db() as c:
        c.execute('BEGIN IMMEDIATE')
        simulation = c.execute("SELECT value FROM app_preferences WHERE key='data_simulation'").fetchone()
        if simulation and simulation['value'] == 'on':
            return
        now = time.time()
        rows = c.execute(f"""SELECT m.id,m.position,m.campaign_id,m.contact_id,
            s.channel,p.conditions,t.email,t.company,t.role,
            json_extract(t.research_data,'$.work_phone') AS phone
            FROM messages m JOIN campaigns p ON p.id=m.campaign_id JOIN contacts t ON t.id=m.contact_id
            {STEP_JOIN}
            WHERE p.channel='mixed' AND p.status='active' AND m.status='queued' AND m.deleted=0
            AND {CONTACT_ACTIVE} AND m.due<=?
            AND {PREDECESSORS_DONE} AND {FOLLOWUP_READY}""", (now, now)).fetchall()
        for row in rows:
            if not sequence_conditions.matches(row['conditions'],row,row['position']):
                c.execute("""UPDATE messages SET status='cancelled',error='Pominięto odbiorcę: niespełniony warunek sekwencji.'
                    WHERE campaign_id=? AND contact_id=? AND position>=? AND status='queued'""",
                    (row['campaign_id'], row['contact_id'], row['position']))
                continue
            reason = None
            if row['channel'] == 'email' and not email_available(row['email']):
                reason = 'Pominięto krok: kontakt nie ma adresu e-mail.'
            elif row['channel'] == 'phone' and not dial_number(row['phone']):
                reason = 'Pominięto krok: kontakt nie ma numeru telefonu.'
            if reason:
                c.execute("UPDATE messages SET status='skipped',due=?,error=? WHERE id=?", (now, reason, row['id']))
