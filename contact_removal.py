"""Reversible contact removal within the current contact pool."""
import time

import project_scope


def init_schema(c):
    c.execute("""CREATE TABLE IF NOT EXISTS contact_trash(
        contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
        previous_status TEXT NOT NULL, deleted_at REAL NOT NULL)""")


def list_deleted(c, pool):
    return [dict(row) for row in c.execute(
        """SELECT t.id,t.name,t.email FROM contact_trash d JOIN contacts t ON t.id=d.contact_id
           WHERE t.contact_pool=? AND t.status='deleted' ORDER BY d.deleted_at DESC,t.id DESC""", (pool,),
    )]


def change(c, item, *, restore):
    project = project_scope.active(c)
    if item.get('project_id') != project:
        raise ValueError('Projekt się zmienił. Otwórz listę ponownie.')
    contact_id = item.get('id')
    if type(contact_id) is not int or not 0 < contact_id < 2**63:
        raise ValueError('Nieprawidłowy kontakt.')
    row = c.execute(
        """SELECT t.status,d.previous_status FROM contacts t
           LEFT JOIN contact_trash d ON d.contact_id=t.id WHERE t.id=? AND t.contact_pool=?""",
        (contact_id, project_scope.contact_pool(c, project)),
    ).fetchone()
    if row is None:
        raise ValueError('Nie znaleziono kontaktu w tym projekcie.')
    if restore:
        if row['previous_status'] is not None:
            c.execute('UPDATE contacts SET status=? WHERE id=?', (row['previous_status'], contact_id))
            c.execute('DELETE FROM contact_trash WHERE contact_id=?', (contact_id,))
    elif row['status'] != 'deleted':
        c.execute('INSERT INTO contact_trash VALUES (?,?,?)', (contact_id, row['status'], time.time()))
        c.execute("UPDATE contacts SET status='deleted' WHERE id=?", (contact_id,))
        c.execute("""UPDATE messages SET status='cancelled',error='Usunięto kontakt.'
                     WHERE contact_id=? AND status='queued'""", (contact_id,))
