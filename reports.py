"""Read-only reports from real project delivery history and OpenAI usage."""
import time
import dashboard_activity
import openai_usage
import project_scope


def period(days, now=None):
    days=int(days)
    if days not in (7,30,90):raise ValueError('Wybierz zakres 7, 30 lub 90 dni.')
    now=time.time() if now is None else now
    return days, now-days*86400, now


def read_openai(c, days, cost_page):
    _, start, end = period(days)
    project_id = project_scope.active(c)
    return {'project_id':project_id,'openai_usage':openai_usage.report(project_id,start,end,cost_page)}


def read(c,days=7,now=None,cost_page=1):
    days,start,now=period(days,now)
    project_id=project_scope.active(c)
    rows=[dict(row) for row in c.execute("""SELECT p.id,p.name,p.status,
        SUM(CASE WHEN m.status='sent' AND m.sent_at BETWEEN ? AND ? AND t.simulated=0 THEN 1 ELSE 0 END) AS sent,
        COUNT(DISTINCT CASE WHEN m.status='sent' AND m.sent_at BETWEEN ? AND ? AND t.simulated=0 THEN m.contact_id END) AS contacted,
        SUM(CASE WHEN m.status='queued' AND m.deleted=0 AND t.simulated=0 THEN 1 ELSE 0 END) AS queued,
        SUM(CASE WHEN m.status='uncertain' AND m.deleted=0 AND t.simulated=0 THEN 1 ELSE 0 END) AS uncertain
        FROM campaigns p LEFT JOIN messages m ON m.campaign_id=p.id LEFT JOIN contacts t ON t.id=m.contact_id
        WHERE p.project_id=? GROUP BY p.id ORDER BY p.id DESC""",(start,now,start,now,project_id))]
    return {'project_id':project_id,'days':days,'start':start,'end':now,'real_data':True,
            'flow':dashboard_activity.flow(c,project_id,now,days),
            'activity':dashboard_activity.read(c,project_id,now,start),'campaigns':rows,
            'openai_usage':openai_usage.report(project_id,start,now,cost_page)}
