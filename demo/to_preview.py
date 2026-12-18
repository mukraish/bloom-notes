"""Turns a Bloom garden folder into preview data: seeds + meta JSON for the
browser preview's localStorage. Usage: python3 to_preview.py <garden> <out.json>"""

import json
import os
import re
import sys

GARDEN, OUT = sys.argv[1], sys.argv[2]


def front(text):
    m = re.match(r"---\n(.*?)\n---\n?(.*)", text, re.S)
    if not m:
        return {}, text
    fm, body = {}, m.group(2).lstrip("\n")
    key = None
    for line in m.group(1).split("\n"):
        if re.match(r"^[a-z_]+:", line):
            key, _, v = line.partition(":")
            v = v.strip()
            if v.startswith('"') and v.endswith('"'):
                v = json.loads(v)
            fm[key] = v if v else []
        elif line.startswith("- ") and isinstance(fm.get(key), list):
            fm[key].append(line[2:].strip())
    return fm, body


seeds, beds = [], {}
for root, dirs, files in os.walk(GARDEN):
    dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
    for f in files:
        path = os.path.join(root, f)
        rel = os.path.relpath(path, GARDEN)
        if f == "_bed.md":
            fm, _ = front(open(path).read())
            plot, bed = rel.split("/")[1:3]
            beds[f"{plot}/{bed}"] = {"title": fm.get("title"), "kind": fm.get("kind"), "description": fm.get("description")}
            continue
        if not f.endswith(".md") or f.startswith("_") or f == "README.md":
            continue
        fm, body = front(open(path).read())
        s = {
            "id": fm["id"], "title": fm.get("title", ""), "title_from": "you",
            "created": fm["created"], "updated": fm["updated"],
            "plot": fm.get("plot") or None, "bed": fm.get("bed") or None,
            "markers": fm.get("markers") or [],
            "soil": {"event": None, "jira": sorted(set(re.findall(r"\(jira:([A-Z]+-\d+)\)", body))), "confluence": [],
                     "people": [{"name": n, "email": None, "source": "note"} for n in dict.fromkeys(re.findall(r"\[@([^\]]+)\]\(person:", body))]},
            "vines": [], "suggested_sprouts": [], "tended": fm["updated"], "composted": rel.startswith("compost/"),
            "path": rel, "body": body,
        }
        for k in ("priority", "remind", "color"):
            if fm.get(k):
                s[k] = fm[k]
        for k in ("practice", "kept", "pinned"):
            if fm.get(k) == "true":
                s[k] = True
        if rel.startswith("harvests/"):
            s["plot"] = "harvests"
        seeds.append(s)

templates = []
tdir = os.path.join(GARDEN, "_templates")
for f in sorted(os.listdir(tdir)):
    fm, body = front(open(os.path.join(tdir, f)).read())
    templates.append((int(fm.get("order", 100)), {"name": fm["name"], "icon": json.loads(fm["icon"]) if fm["icon"].startswith('"') else fm["icon"], "body": body}))
templates = [t for _, t in sorted(templates, key=lambda x: x[0])]

by_title = {s["title"]: s["id"] for s in seeds}

plots = {
    "shipping": {"title": "Shipping", "description": "The few things delivering value right now. Keep it to about three.",
                 "summary": "**In short:** Snowflake spend is down ~14% month over month and on track for the March renewal; ingestion reliability is the open risk (96.8% on-time vs 99.5%).\n\n**What's happening**\n- Auto-suspend shipped; resource monitors finishing this week\n- Lag and connector alerts land before the Dec 21 freeze\n- 4 of 6 Astro deployments on Runtime 12; transform-prod on Dec 22\n\n**Watch**\n- `TRANSFORM_XL` right-sizing needs Elena's sign-off by Dec 21"},
    "next-up": {"title": "Next Up", "description": "Valuable work queued to ship next, most valuable first.",
                "summary": "**In short:** the FY27 budget ($1.52M, −11%) and three renewals lead the queue; Terraform standardization and data contracts start in January."},
    "blocked": {"title": "Blocked", "description": "Stuck on someone or something else: chase it or drop it.",
                "summary": "**In short:** PrivateLink has waited on the network security review since Dec 3. Escalate to Carla if there's no date by Friday."},
    "parked": {"title": "Parked", "description": "Not worth doing now: ideas, nice-to-haves and reference.",
               "summary": "**In short:** Iceberg and self-serve ingestion wait until after the Snowflake renewal and data contracts."},
    "team": {"title": "Team", "description": "1:1s with your managers and the weekly staff meeting.",
             "summary": "**In short:** on-call load is the recurring theme: Dana wants a second infra engineer, Raj loses his contractor in March."},
    "operations": {"title": "Operations", "description": "Incidents, outages and support.",
                   "summary": "**In short:** 3 incidents this month; detection time (4h20m on the orders outage) is the biggest gap. Connector alerting fixes most of it."},
}

routes = [
    {"chunk": "jess called - rollover ok up to 25% if we renew at 120k, wants answer by jan 15",
     "formatted": "- Rollover: up to **25%** of unused credits if we renew at **120k** ([@Jessica Moore](person:jessica-moore))\n- [ ] Answer Jess on the renewal [Jan 15](date:2027-01-15)",
     "action": "append", "seed_id": by_title["Snowflake renewal scenarios"], "seed_title": "Snowflake renewal scenarios", "title": "Snowflake rollover terms",
     "plot": "next-up", "bed": "fy27-budget-and-renewals", "bed_title": "FY27 Budget & Renewals", "new_bed": False,
     "reason": "Same subject: the Snowflake renewal, and it names Jess.",
     "candidates": [{"id": by_title["Snowflake renewal scenarios"], "title": "Snowflake renewal scenarios", "score": 0.91}, {"id": by_title["Snowflake QBR with Jess"], "title": "Snowflake QBR with Jess", "score": 0.84}]},
    {"chunk": "kenji: 640 topics w/ no consumer in 30d, can drop to 3 eCKU ~$2.9k/mo saving",
     "formatted": "- [@Kenji Watanabe](person:kenji-watanabe): **640 topics** with no consumer in 30 days\n- Dropping to **3 eCKU** saves ~**$2.9k/month**\n- [ ] Plan the partition clean-up ([DING-150](jira:DING-150))",
     "action": "append", "seed_id": by_title["Confluent cost and usage review"], "seed_title": "Confluent cost and usage review", "title": "Idle Confluent topics",
     "plot": "shipping", "bed": "kafka-ingestion-reliability", "bed_title": "Kafka Ingestion Reliability", "new_bed": False,
     "reason": "It answers the open to-do in the Confluent cost review.",
     "candidates": [{"id": by_title["Confluent cost and usage review"], "title": "Confluent cost and usage review", "score": 0.93}]},
    {"chunk": "owen wants a freshness badge on every looker dashboard",
     "formatted": "**Value:** analysts see at a glance whether a dashboard's data is fresh\n\n- Ask from [@Owen Clarke](person:owen-clarke)\n- [ ] Scope a freshness badge with [@Elena Vasquez](person:elena-vasquez)",
     "action": "new", "seed_id": None, "title": "Freshness badge on Looker dashboards",
     "plot": "shipping", "bed": "kafka-ingestion-reliability", "bed_title": "Kafka Ingestion Reliability", "new_bed": False,
     "reason": "New idea about data freshness: it belongs with the reliability work.", "candidates": []},
    {"chunk": "dana 4yr anniversary jan 12 - order cake",
     "formatted": "- [ ] Order a cake for [@Dana Whitfield](person:dana-whitfield)'s 4-year anniversary [Jan 12](date:2027-01-12)",
     "action": "append", "seed_id": by_title["Team birthdays and anniversaries"], "seed_title": "Team birthdays and anniversaries", "title": "Dana's anniversary",
     "plot": None, "bed": None, "bed_title": None, "new_bed": False,
     "reason": "Goes on your Team birthdays cutting.",
     "candidates": [{"id": by_title["Team birthdays and anniversaries"], "title": "Team birthdays and anniversaries", "score": 0.88}]},
]

json.dump({"seeds": seeds, "meta": {"plots": plots, "beds": beds, "routes": routes, "templates": templates}}, open(OUT, "w"))
print(len(seeds), "seeds", len(beds), "beds", len(templates), "templates")
