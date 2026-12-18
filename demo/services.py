#!/usr/bin/env python3
"""Demo services for Bloom Notes: a stand-in Jira, Confluence and Google
Calendar on this computer, so you can see what the roots do without any
accounts. Nothing here talks to the internet.

    npm run demo:services          # or: python3 demo/services.py [port]

Then in the Almanac (⌘,) press "Use the demo services". It sets:

    Jira URL         http://127.0.0.1:4590
    Confluence URL   http://127.0.0.1:4590/wiki
    Google address   http://127.0.0.1:4590/google   (client id: bloom-demo)

What answers, in the same shapes the real services use (only the parts
Bloom reads):

    Jira        GET /rest/api/3/issue/{KEY}   ticket chips: status, assignee
                GET /rest/api/3/user/search   @-mention suggestions
                GET /rest/api/3/myself
                GET /browse/{KEY}             a page to click through to
    Confluence  GET /wiki/api/v2/pages/{id}   page titles for pasted links
                GET /wiki/spaces/.../pages/{id}/...   a page to read
    Google      GET /google/o/oauth2/v2/auth  a consent screen ("Allow")
                POST /google/token            tokens
                GET /google/calendar/v3/calendars/primary/events   today's meetings

The data matches the demo garden: a Data Platform director with Infra,
Ingestion and Transformation teams on Snowflake, Astronomer, Confluent and
Terraform. Today's calendar is built around the current time, so there is
always a meeting on now to take notes in.
"""

import html
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4590
BASE = f"http://127.0.0.1:{PORT}"

# ---------------------------------------------------------------- people

PEOPLE = {
    "you": ("Jordan Avery", "Director, Data Platform"),
    "dana": ("Dana Whitfield", "Manager, Data Infrastructure"),
    "raj": ("Raj Malhotra", "Manager, Data Ingestion"),
    "elena": ("Elena Vasquez", "Manager, Data Transformation"),
    "tom": ("Tom Becker", "Senior Engineer, Data Infrastructure"),
    "aisha": ("Aisha Grant", "Engineer, Data Infrastructure"),
    "kenji": ("Kenji Watanabe", "Senior Engineer, Data Ingestion"),
    "laura": ("Laura Mills", "Engineer, Data Ingestion"),
    "sam": ("Sam Ortiz", "Senior Analytics Engineer"),
    "nina": ("Nina Patel", "Analytics Engineer"),
    "carla": ("Carla Ruiz", "VP, Data & Analytics"),
    "ben": ("Ben Foster", "FinOps partner"),
    "owen": ("Owen Clarke", "Head of Analytics"),
    "hannah": ("Hannah Lee", "Security Architect"),
    "marco": ("Marco Silva", "Network Engineering lead"),
    "jess": ("Jessica Moore", "Snowflake account executive"),
    "greg": ("Greg Lin", "Astronomer CSM"),
    "priya": ("Priya Shah", "Confluent account executive"),
    "olivia": ("Olivia Chen", "Procurement"),
}


def email(key):
    return "you@example.com" if key == "you" else f"{key}@example.com"


def user(key):
    name, _ = PEOPLE[key]
    return {
        "accountId": f"demo-{key}",
        "accountType": "atlassian",
        "displayName": name,
        "emailAddress": email(key),
        "active": True,
        "avatarUrls": {},
    }


# ---------------------------------------------------------------- Jira

# key: (type, summary, status, assignee, points, epic, description)
TODO, DOING, REVIEW, BLOCKED, DONE = "To Do", "In Progress", "In Review", "Blocked", "Done"
CATEGORY = {TODO: "new", DOING: "indeterminate", REVIEW: "indeterminate", BLOCKED: "indeterminate", DONE: "done"}
COLOR = {TODO: "#dfe1e6", DOING: "#deebff", REVIEW: "#eae6ff", BLOCKED: "#ffebe6", DONE: "#e3fcef"}

EPICS = {
    "DINF-200": "Snowflake cost: FY27 target −18%",
    "DINF-229": "Terraform standardization",
    "DINF-239": "Snowflake PrivateLink",
    "DING-139": "Confluent sink reliability",
    "DING-149": "Confluent cost and capacity",
    "DTRN-300": "Transform cost attribution",
    "DTRN-317": "Astro Runtime 12 upgrade",
}

ISSUES = {
    "DINF-212": ("Story", "Auto-suspend and warehouse defaults in Terraform", DONE, "tom", 3, "DINF-200",
                 "Every warehouse gets auto_suspend = 60, BI warehouses 300. Defaults live in the shared module so new warehouses can't skip them."),
    "DINF-214": ("Story", "Resource monitors on every warehouse", DOING, "aisha", 5, "DINF-200",
                 "Monitor per warehouse: notify at 80%, suspend sandboxes at 100%. Credit quotas come from the FY27 budget sheet."),
    "DINF-218": ("Task", "BI_L: max clusters 2 → 4 for month-start close", DONE, "aisha", 1, "DINF-200",
                 "Finance close queues for ~40 minutes on business days 1–3. Raise max_cluster_count for those days only."),
    "DINF-220": ("Spike", "Try a Gen2 warehouse on fct_orders", TODO, "dana", 2, "DINF-200",
                 "Compare runtime and credits for the nightly fct_orders build on a Gen2 warehouse vs TRANSFORM_L."),
    "DINF-230": ("Story", "Shared modules repo: platform-terraform-modules", DONE, "tom", 5, "DINF-229",
                 "Warehouse, database, role and monitor modules, semver'd, with examples and a CHANGELOG."),
    "DINF-231": ("Story", "Atlantis for plan/apply on PRs", DOING, "aisha", 8, "DINF-229",
                 "No local applies to prod. Atlantis runs plan on every PR and apply on merge, with the plan posted as a comment."),
    "DINF-233": ("Story", "Import Snowflake roles and grants into Terraform", TODO, "tom", 13, "DINF-229",
                 "Use import blocks for the 140 existing roles and their grants. Blocked on the future-grants spike."),
    "DINF-234": ("Spike", "Future grants and ownership transfer in the provider", DOING, "tom", 3, "DINF-229",
                 "The provider is weakest on future grants and ownership. Find out what breaks before importing everything."),
    "DINF-235": ("Story", "Nightly drift detection to Slack", TODO, "aisha", 3, "DINF-229",
                 "terraform plan nightly against prod; any drift posts to #data-platform-alerts with the diff."),
    "DINF-240": ("Story", "AWS PrivateLink endpoint in staging", BLOCKED, "dana", 5, "DINF-239",
                 "Waiting on Network Engineering for the VPC endpoint and Route 53 private zone. Security review done."),
    "DING-140": ("Story", "Alert on connector task state and consumer lag", DOING, "kenji", 5, "DING-139",
                 "Freshness alerts fire too late. Page on FAILED task state and on consumer lag over 15 minutes for tier-1 topics."),
    "DING-141": ("Bug", "Stop Debezium re-snapshots after DB failover", TODO, "laura", 8, "DING-139",
                 "After an RDS failover the replication slot is lost and Debezium re-snapshots 2 TB. Use a heartbeat table and slot.drop.on.stop=false."),
    "DING-145": ("Story", "7-day retention on every source topic", DOING, "laura", 2, "DING-149",
                 "Several topics still keep 30 days. Seven covers our longest replay and cuts storage."),
    "DING-147": ("Task", "Runbook: “connector failed” that support can follow", TODO, "kenji", 2, "DING-139",
                 "Step by step for support: check task state, restart, when to page ingestion on-call."),
    "DING-150": ("Story", "Compact or delete ~600 idle partitions", TODO, "laura", 3, "DING-149",
                 "Idle partitions keep us at 4 eCKU. Cleaning them up may let us drop to 3."),
    "DING-152": ("Spike", "Autoscaling plan for sink tasks", TODO, "kenji", 3, "DING-149",
                 "Sink tasks are sized for peak. Look at scaling tasks with lag instead."),
    "DTRN-301": ("Story", "Query tags from dbt and Airflow for cost attribution", DONE, "sam", 5, "DTRN-300",
                 "Every query carries team, dag and model in its query tag so cost can be charged back."),
    "DTRN-305": ("Story", "Right-size TRANSFORM_XL to L with multi-cluster", REVIEW, "sam", 5, "DTRN-300",
                 "XL is idle 70% of the run. L with max 3 clusters for the 6am rush should cost ~35% less."),
    "DTRN-309": ("Task", "Drop the 3 materialized views nobody reads", TODO, "nina", 1, "DTRN-300",
                 "No reads in 90 days per ACCESS_HISTORY. Owners agreed."),
    "DTRN-318": ("Story", "Replace SnowflakeOperator in transform-prod", DOING, "nina", 5, "DTRN-317",
                 "31 DAGs use the old SnowflakeOperator. Move them to SQLExecuteQueryOperator before Runtime 12."),
    "DTRN-322": ("Bug", "3-day lookback window in the incremental orders model", REVIEW, "nina", 2, "DTRN-300",
                 "Late-arriving orders were missed. A 3-day lookback fixes it for ~4% more scan."),
}

COMMENTS = {
    "DINF-214": [("aisha", 3, "Monitors are live on 9 of 14 warehouses. The rest need quotas from Ben."), ("ben", 2, "Quotas are in the FY27 sheet, tab 3.")],
    "DINF-240": [("dana", 6, "Network says the endpoint is in their queue for next sprint."), ("hannah", 4, "Security review is approved; no blockers on our side.")],
    "DING-141": [("laura", 5, "Reproduced in staging: failover → slot gone → full snapshot. Heartbeat table fixes it.")],
    "DTRN-305": [("sam", 1, "PR is up. Credits in the dry run went from 412 to 268 a day.")],
    "DTRN-318": [("nina", 2, "12 of 31 DAGs done. The rest are templated, should go faster.")],
}


def iso(dt):
    return dt.astimezone().isoformat(timespec="milliseconds")


def issue_json(key):
    kind, summary, status, who, points, epic, desc = ISSUES[key]
    n = int(key.split("-")[1])
    created = datetime.now(timezone.utc) - timedelta(days=10 + n % 25)
    updated = datetime.now(timezone.utc) - timedelta(days=n % 6, hours=n % 7)
    return {
        "id": str(10000 + n),
        "key": key,
        "self": f"{BASE}/rest/api/3/issue/{key}",
        "fields": {
            "summary": summary,
            "issuetype": {"name": kind},
            "status": {"name": status, "statusCategory": {"key": CATEGORY[status], "name": status}},
            "assignee": user(who),
            "reporter": user({"DINF": "dana", "DING": "raj", "DTRN": "elena"}[key.split("-")[0]]),
            "priority": {"name": "High" if status == BLOCKED or kind == "Bug" else "Medium"},
            "customfield_10016": points,
            "parent": {"key": epic, "fields": {"summary": EPICS[epic]}},
            "created": iso(created),
            "updated": iso(updated),
            "description": {"type": "doc", "version": 1, "content": [{"type": "paragraph", "content": [{"type": "text", "text": desc}]}]},
            "comment": {"comments": [{"author": user(a), "body": t, "created": iso(datetime.now(timezone.utc) - timedelta(days=d))} for a, d, t in COMMENTS.get(key, [])]},
        },
    }


# ---------------------------------------------------------------- Confluence

PAGES = {
    "41001": ("DP", "Snowflake cost playbook", "dana", [
        ("Warehouse defaults", "Auto-suspend 60s; 300s for BI. Every warehouse has a resource monitor. Sizes change by PR only."),
        ("Where the money goes", "Transform 52%, BI 31%, Ingestion 11%, Sandboxes 6% (Nov). Query tags tell you which team and DAG."),
        ("Before you add a warehouse", "Ask in #data-platform. Use the Terraform module; it sets the defaults for you."),
    ]),
    "41002": ("DP", "Runbook: Confluent connector failed", "kenji", [
        ("1. Check the task", "Confluent Cloud → Connectors → the connector → Tasks. FAILED with a trace? Copy it into the ticket."),
        ("2. Restart once", "Restart the task. If it fails again within 10 minutes, stop and page ingestion on-call."),
        ("3. Debezium sources", "Never delete the replication slot. If the source DB failed over, see DING-141 before restarting."),
    ]),
    "41003": ("DP", "Astro Runtime 12 upgrade plan", "elena", [
        ("Scope", "transform-prod, ingest-prod and 4 dev deployments. Runtime 12 drops SnowflakeOperator."),
        ("Order", "Dev → ingest-prod → transform-prod, one a week. Rollback is redeploying the old image."),
        ("Done when", "No deprecated operators, all DAGs green for 3 days, Greg (Astronomer) signs off."),
    ]),
    "41004": ("DP", "Data Platform on-call", "raj", [
        ("Rotation", "Weekly, Monday 10am handoff. Primary and secondary from all three teams."),
        ("Severity", "SEV1: tier-1 data late > 1h or exec dashboards wrong. SEV2: tier-2 late. SEV3: everything else, next business day."),
        ("Vendors", "Snowflake: P1 via the support portal, then call Jessica. Confluent: Sev-A ticket. Astronomer: support@ and Greg."),
    ]),
    "41005": ("DP", "FY27 platform budget", "you", [
        ("Totals", "Snowflake $1.42M (−18% target), Confluent $310K, Astronomer $186K, Terraform Cloud $24K."),
        ("Renewals", "Snowflake: March (capacity, 3-yr). Confluent: June. Astronomer: September."),
        ("Asks", "Two engineers (Ingestion, Transformation). Gen2 warehouses pilot."),
    ]),
}


def slugify(t):
    return re.sub(r"[^A-Za-z0-9]+", "+", t).strip("+")


def page_url(pid):
    space, title, *_ = PAGES[pid]
    return f"{BASE}/wiki/spaces/{space}/pages/{pid}/{slugify(title)}"


# ---------------------------------------------------------------- Google Calendar


def todays_events():
    """Today's meetings, built around now so one is always on."""
    now = datetime.now().astimezone()
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    on_now = now.replace(minute=0 if now.minute < 30 else 30, second=0, microsecond=0)

    def ev(eid, title, start, minutes, who, recurring=None, desc=None):
        return {
            "id": eid,
            "summary": title,
            "start": {"dateTime": start.isoformat()},
            "end": {"dateTime": (start + timedelta(minutes=minutes)).isoformat()},
            "attendees": [{"email": "you@example.com", "displayName": PEOPLE["you"][0], "self": True, "responseStatus": "accepted"}]
            + [{"email": email(k), "displayName": PEOPLE[k][0], "responseStatus": "accepted"} for k in who],
            **({"recurringEventId": recurring} if recurring else {}),
            **({"description": desc} if desc else {}),
            "htmlLink": f"{BASE}/google/calendar/event/{eid}",
        }

    fixed = [
        ev("platform-staff", "Data Platform staff", day.replace(hour=9), 45, ["dana", "raj", "elena"], "rec-platform-staff",
           "Weekly: incidents, cost, hiring, then each team's top item."),
        ev("raj-1-1", "Raj / Jordan 1:1", day.replace(hour=11), 30, ["raj"], "rec-raj-1-1"),
        ev("snowflake-qbr", "Snowflake QBR", day.replace(hour=13), 60, ["jess", "ben", "dana"], None,
           "Agenda: FY27 capacity, Gen2 pilot, credits from the November incident."),
        ev("elena-1-1", "Elena <> Jordan", day.replace(hour=15), 30, ["elena"], "rec-elena-1-1"),
        ev("incident-review", "Incident review: Confluent sink backpressure", day.replace(hour=16, minute=30), 45, ["raj", "kenji", "laura", "priya"], None,
           f"Doc: {page_url('41002')}\nTickets: DING-140, DING-141"),
    ]
    # And one on right now, whatever the time, to take notes in.
    current = ev("now", "Cost review with FinOps", on_now, 30, ["ben", "dana"], "rec-cost-review",
                 f"Prep: {page_url('41001')}\nLook at DINF-214 and DTRN-305.")
    events = [e for e in fixed if not (e["start"]["dateTime"] <= current["start"]["dateTime"] < e["end"]["dateTime"])]
    events.append(current)
    events.sort(key=lambda e: e["start"]["dateTime"])
    return events


# ---------------------------------------------------------------- pages

STYLE = """
<style>
 body{font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;background:#f4f5f7;color:#172b4d}
 .bar{background:#0747a6;color:#fff;padding:10px 24px;display:flex;gap:12px;align-items:center}
 .bar b{font-size:16px}.demo{background:#ffab00;color:#172b4d;border-radius:4px;padding:1px 8px;font-size:12px;font-weight:700}
 main{max-width:860px;margin:28px auto;background:#fff;border-radius:6px;padding:28px 36px;box-shadow:0 1px 2px rgba(9,30,66,.25)}
 h1{font-size:24px;margin:.2em 0 .6em}.crumb{color:#5e6c84;font-size:13px}
 .lozenge{display:inline-block;border-radius:3px;padding:1px 6px;font-size:12px;font-weight:700;text-transform:uppercase}
 table{border-collapse:collapse;margin:12px 0}td{padding:4px 18px 4px 0;vertical-align:top}td:first-child{color:#5e6c84;width:110px}
 .c{border-top:1px solid #ebecf0;padding:10px 0}.c small{color:#5e6c84}
 a{color:#0052cc}h2{font-size:18px;margin-top:1.4em}
 .allow{background:#1a73e8;color:#fff;border:0;border-radius:4px;padding:10px 22px;font-size:15px;cursor:pointer;text-decoration:none}
</style>"""


def page(title, product, body):
    return f"""<!doctype html><meta charset=utf-8><title>{html.escape(title)}</title>{STYLE}
<div class=bar><b>{product}</b><span class=demo>DEMO · on this computer</span></div><main>{body}</main>"""


def jira_page(key):
    data = issue_json(key)["fields"]
    status = data["status"]["name"]
    rows = "".join(
        f"<tr><td>{k}</td><td>{v}</td></tr>"
        for k, v in [
            ("Type", data["issuetype"]["name"]),
            ("Status", f'<span class=lozenge style="background:{COLOR[status]}">{status}</span>'),
            ("Assignee", data["assignee"]["displayName"]),
            ("Reporter", data["reporter"]["displayName"]),
            ("Story points", data["customfield_10016"]),
            ("Epic", f'{data["parent"]["key"]} · {html.escape(data["parent"]["fields"]["summary"])}'),
        ]
    )
    comments = "".join(f'<div class=c><b>{c["author"]["displayName"]}</b> <small>{c["created"][:10]}</small><br>{html.escape(c["body"])}</div>' for c in data["comment"]["comments"])
    body = f"""<div class=crumb>Projects / {key.split('-')[0]} / {key}</div><h1>{html.escape(data['summary'])}</h1>
<table>{rows}</table><h2>Description</h2><p>{html.escape(ISSUES[key][6])}</p>{'<h2>Comments</h2>' + comments if comments else ''}"""
    return page(f"{key}: {data['summary']}", "Jira", body)


def confluence_html(pid):
    space, title, owner, sections = PAGES[pid]
    body = f"<div class=crumb>Spaces / Data Platform / {html.escape(title)}</div><h1>{html.escape(title)}</h1><p class=crumb>Owned by {PEOPLE[owner][0]}</p>"
    body += "".join(f"<h2>{html.escape(h)}</h2><p>{html.escape(t)}</p>" for h, t in sections)
    return page(title, "Confluence", body)


def index_html():
    tickets = "".join(f'<li><a href="/browse/{k}">{k}</a> · {html.escape(v[1])} · <i>{v[2]}</i></li>' for k, v in ISSUES.items())
    pages = "".join(f'<li><a href="{page_url(p)}">{html.escape(v[1])}</a> · {page_url(p)}</li>' for p, v in PAGES.items())
    events = "".join(f'<li>{e["start"]["dateTime"][11:16]} · {html.escape(e["summary"])}</li>' for e in todays_events())
    return page("Bloom demo services", "Bloom demo services", f"""<h1>Demo services are running</h1>
<p>In Bloom Notes open the Almanac (⌘,) and press <b>Use the demo services</b>.</p>
<h2>Today's calendar</h2><ul>{events}</ul><h2>Jira tickets</h2><ul>{tickets}</ul>
<h2>Confluence pages</h2><p>Paste one of these into a note or the Seedbed.</p><ul>{pages}</ul>""")


# ---------------------------------------------------------------- server


class Handler(BaseHTTPRequestHandler):
    server_version = "BloomDemo/1"

    def send(self, code, body, kind="application/json", headers=None):
        data = body if isinstance(body, bytes) else (json.dumps(body) if kind == "application/json" else body).encode()
        self.send_response(code)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        sys.stderr.write(f"  {self.command} {self.path.split('?')[0]} → {args[1] if len(args) > 1 else ''}\n")

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        p = u.path.rstrip("/") or "/"

        if p == "/":
            return self.send(200, index_html(), "text/html")
        # Jira
        if m := re.fullmatch(r"/rest/api/3/issue/([A-Z]+-\d+)", p):
            key = m[1]
            if key not in ISSUES:
                return self.send(404, {"errorMessages": ["Issue does not exist or you do not have permission to see it."], "errors": {}})
            return self.send(200, issue_json(key))
        if p == "/rest/api/3/user/search":
            needle = q.get("query", "").lower()
            found = [user(k) for k, (n, _) in PEOPLE.items() if k != "you" and needle and (needle in n.lower() or needle in k)]
            return self.send(200, found[: int(q.get("maxResults", 8))])
        if p == "/rest/api/3/myself":
            return self.send(200, user("you"))
        if m := re.fullmatch(r"/browse/([A-Z]+-\d+)", p):
            return self.send(200, jira_page(m[1]), "text/html") if m[1] in ISSUES else self.send(404, page("Not found", "Jira", "<h1>No such ticket</h1>"), "text/html")
        # Confluence
        if m := re.fullmatch(r"/wiki/api/v2/pages/(\d+)", p):
            if m[1] not in PAGES:
                return self.send(404, {"errors": [{"status": 404, "title": "Not Found"}]})
            space, title, owner, _ = PAGES[m[1]]
            return self.send(200, {"id": m[1], "status": "current", "title": title, "spaceId": space, "authorId": f"demo-{owner}", "_links": {"webui": page_url(m[1])[len(BASE) + 5:]}})
        if m := re.fullmatch(r"/wiki/spaces/[^/]+/pages/(\d+)(?:/.*)?", p):
            return self.send(200, confluence_html(m[1]), "text/html") if m[1] in PAGES else self.send(404, page("Not found", "Confluence", "<h1>No such page</h1>"), "text/html")
        # Google
        if p == "/google/o/oauth2/v2/auth":
            back = q.get("redirect_uri", "")
            if not back.startswith("http://127.0.0.1:"):
                return self.send(400, page("Bad request", "Google", "<h1>Only a local redirect is allowed.</h1>"), "text/html")
            allow = back + "?" + urlencode({"code": "demo-code", "state": q.get("state", ""), "scope": q.get("scope", "")})
            deny = back + "?" + urlencode({"error": "access_denied", "state": q.get("state", "")})
            return self.send(200, page("Sign in", "Google (demo)", f"""<h1>Bloom Notes wants to read your calendar</h1>
<p>This is the demo sign-in: there's no account and nothing leaves this computer. The calendar is made up.</p>
<p><a class=allow href="{html.escape(allow)}">Allow</a> &nbsp; <a href="{html.escape(deny)}">Cancel</a></p>"""), "text/html")
        if p == "/google/calendar/v3/calendars/primary/events":
            if not self.headers.get("Authorization", "").startswith("Bearer "):
                return self.send(401, {"error": {"code": 401, "message": "Login Required."}})
            return self.send(200, {"kind": "calendar#events", "summary": "you@example.com", "timeZone": "Local", "items": todays_events()})
        if m := re.fullmatch(r"/google/calendar/event/([\w-]+)", p):
            e = next((e for e in todays_events() if e["id"] == m[1]), None)
            if not e:
                return self.send(404, page("Not found", "Calendar", "<h1>No such event</h1>"), "text/html")
            who = ", ".join(a["displayName"] for a in e["attendees"])
            return self.send(200, page(e["summary"], "Calendar (demo)", f"<h1>{html.escape(e['summary'])}</h1><p>{e['start']['dateTime'][11:16]}–{e['end']['dateTime'][11:16]} · {html.escape(who)}</p><p>{html.escape(e.get('description', ''))}</p>"), "text/html")
        return self.send(404, {"error": "not found", "path": p})

    def do_POST(self):
        p = urlparse(self.path).path
        length = int(self.headers.get("Content-Length", 0) or 0)
        form = {k: v[0] for k, v in parse_qs(self.rfile.read(length).decode()).items()}
        if p == "/google/token":
            grant = form.get("grant_type")
            if grant == "authorization_code" and form.get("code") == "demo-code":
                return self.send(200, {"access_token": "demo-access", "refresh_token": "demo-refresh", "expires_in": 3600, "token_type": "Bearer"})
            if grant == "refresh_token":
                return self.send(200, {"access_token": "demo-access", "expires_in": 3600, "token_type": "Bearer"})
            return self.send(400, {"error": "invalid_grant", "error_description": "Bad demo code."})
        return self.send(404, {"error": "not found"})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"🌼 Bloom demo services on {BASE}  (Jira, Confluence, Google Calendar)")
    print(f"   Open {BASE}/ to see what's in them. Ctrl-C to stop.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
