"""Builds a demo Bloom garden for a Data Platform Director: a full rolling
year of notes, ending today.

Usage: python3 demo/make_garden.py <output dir> [--as-of YYYY-MM-DD]

Writes plots/, seedbed/, harvests/, compost/, _templates/, _farmers.toml,
_scratchpad.md and README.md. Everything is fictional.

The notes are written as of a fixed day (ANCHOR) and then every date in them
(frontmatter, titles like "Dana 1:1 · Mar 4", due dates, file names) is moved
to the day you run this. Run it in January 2027 and the garden covers
January 2026 to that day: always the last 12 months.
Quarter and fiscal-year labels (Q1, FY27) are part of the story and don't move.
"""

import os
import random
import re
import sys
from datetime import datetime, timedelta

OUT = sys.argv[1]
random.seed(2026_12_17)
TZ = "-08:00"
# Notes are written as of this day; see shift_text for how they move to today.
TODAY = datetime(2026, 12, 17, 16, 0)
AS_OF = datetime.strptime(sys.argv[sys.argv.index("--as-of") + 1], "%Y-%m-%d") if "--as-of" in sys.argv else datetime.now()
SHIFT = timedelta(days=(AS_OF.date() - TODAY.date()).days)
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

# ------------------------------------------------------------------ people

PEOPLE = {
    "dana": ("Dana Whitfield", "Manager, Data Infrastructure"),
    "raj": ("Raj Malhotra", "Manager, Data Ingestion"),
    "elena": ("Elena Vasquez", "Manager, Data Transformation"),
    "tom": ("Tom Becker", "Senior Engineer, Data Infrastructure"),
    "aisha": ("Aisha Grant", "Engineer, Data Infrastructure"),
    "kenji": ("Kenji Watanabe", "Senior Engineer, Data Ingestion"),
    "laura": ("Laura Mills", "Engineer, Data Ingestion"),
    "sam": ("Sam Ortiz", "Senior Analytics Engineer, Data Transformation"),
    "nina": ("Nina Patel", "Analytics Engineer, Data Transformation"),
    "carla": ("Carla Ruiz", "VP, Data & Analytics (my manager)"),
    "ben": ("Ben Foster", "FinOps partner"),
    "owen": ("Owen Clarke", "Head of Analytics (biggest internal customer)"),
    "hannah": ("Hannah Lee", "Security Architect"),
    "marco": ("Marco Silva", "Network Engineering lead"),
    "jess": ("Jessica Moore", "Snowflake account executive"),
    "greg": ("Greg Lin", "Astronomer customer success manager"),
    "priya": ("Priya Shah", "Confluent account executive"),
    "olivia": ("Olivia Chen", "Procurement"),
}


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def P(key):
    name = PEOPLE[key][0]
    return f"[@{name}](person:{slug(name)})"


def T(theme):
    return f"[#{theme}](theme:{theme})"


def J(key):
    return f"[{key}](jira:{key})"


def D(iso):
    d = datetime.strptime(iso, "%Y-%m-%d")
    return f"[{d.strftime('%b')} {d.day}](date:{iso})"


def ulid(when):
    ms = int(when.timestamp() * 1000)
    head = ""
    for _ in range(10):
        head = CROCK[ms % 32] + head
        ms //= 32
    return head + "".join(random.choice(CROCK) for _ in range(16))


def stamp(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S") + TZ


def yaml_str(s):
    if re.search(r"[:#\[\]{}&*!|>'\"%@`,]|^\s|\s$|^(yes|no|true|false|null|~)$", s, re.I) or s[:1].isdigit():
        return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return s


def _move(d):
    return d + SHIFT


def shift_text(text):
    """Every date in `text`, moved by SHIFT: ISO dates and times, "Dec 11, 2026",
    "Dec 11", and month labels like "Mar 2026"."""
    if not SHIFT:
        return text

    def iso(m):
        return _move(datetime.strptime(m.group(0), "%Y-%m-%d")).strftime("%Y-%m-%d")

    def mdy(m):
        mon, day, year = m.group(1), int(m.group(2)), m.group(3)
        y = int(year) if year else (TODAY.year if MONTHS.index(mon) + 1 <= TODAY.month + 1 else TODAY.year - 1)
        try:
            d = _move(datetime(y, MONTHS.index(mon) + 1, day))
        except ValueError:
            return m.group(0)
        return f"{MONTHS[d.month - 1]} {d.day}" + (f", {d.year}" if year else "")

    def my(m):
        d = _move(datetime(int(m.group(2)), MONTHS.index(m.group(1)) + 1, 15))
        return f"{MONTHS[d.month - 1]} {d.year}"

    text = re.sub(r"(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)", iso, text)
    text = re.sub(r"\b(" + "|".join(MONTHS) + r") (\d{1,2})(?:, (\d{4}))?(?![\d:])", mdy, text)
    text = re.sub(r"\b(" + "|".join(MONTHS) + r") (\d{4})\b", my, text)
    return text


def write(path, text):
    path = shift_text(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(shift_text(text))


def bed(plot, key, title, kind, description, person=None):
    lines = ["---", f"title: {yaml_str(title)}", f"kind: {kind}", f"description: {yaml_str(description)}"]
    if person:
        name, _ = PEOPLE[person]
        lines += ["person:", f"  name: {yaml_str(name)}", f"  email: {slug(name).split('-')[0]}@example.com"]
    lines += ["---", "", f"# {title}", "", description, ""]
    write(f"{OUT}/plots/{plot}/{key}/_bed.md", "\n".join(lines))


NOTES = []


def tables_to_charts(body):
    """Markdown tables become ```chart table blocks (the editor draws those)."""
    out, block = [], []
    def flush():
        if block:
            rows = [r for r in block if not re.match(r"^\|?\s*:?-{2,}", r)]
            cells = [" | ".join(c.strip() for c in r.strip().strip("|").split("|")) for r in rows]
            out.extend(["```chart", "table", *cells, "```"])
            block.clear()
    for line in body.split("\n"):
        if line.strip().startswith("|"):
            block.append(line)
        else:
            flush()
            out.append(line)
    flush()
    return "\n".join(out)


def note(title, body, *, days_ago, updated_days_ago=None, plot=None, bed=None, folder=None, kept=False, color=None, pinned=False,
         practice=False, remind=None, priority=None, markers=None, hour=9):
    created = (TODAY - timedelta(days=days_ago)).replace(hour=hour, minute=random.randint(0, 59))
    updated = created if updated_days_ago is None else (TODAY - timedelta(days=updated_days_ago)).replace(hour=min(hour + 2, 18), minute=random.randint(0, 59))
    if updated < created:
        updated = created
    nid = ulid(created + SHIFT)
    body = tables_to_charts(body.strip("\n"))
    jira = list(dict.fromkeys(re.findall(r"\(jira:([A-Z][A-Z0-9]+-\d+)\)", body)))
    people = list(dict.fromkeys(re.findall(r"\[@([^\]]+)\]\(person:", body)))
    fm = ["---", f"id: {nid}", f"title: {yaml_str(title)}", "title_from: you", f"created: {stamp(created)}", f"updated: {stamp(updated)}"]
    if plot:
        fm.append(f"plot: {plot}")
    if bed:
        fm.append(f"bed: {bed}")
    if markers:
        fm.append("markers:")
        fm += [f"- {m}" for m in markers]
    if jira or people:
        fm.append("soil:")
        if jira:
            fm.append("  jira:")
            fm += [f"  - {k}" for k in jira]
        if people:
            fm.append("  people:")
            for p in people:
                fm += [f"  - name: {yaml_str(p)}", "    source: note"]
    if priority:
        fm.append(f"priority: {priority}")
    if remind:
        fm.append(f"remind: {yaml_str(remind)}")
    if practice:
        fm.append("practice: true")
    if kept:
        fm.append("kept: true")
    if color:
        fm.append(f"color: {color}")
    if pinned:
        fm.append("pinned: true")
    fm.append("---")
    where = folder or (f"plots/{plot}/{bed}" if plot and bed else "seedbed")
    fname = f"{created.strftime('%Y-%m-%d')}-{slug(shift_text(title))[:48].strip('-')}-{nid[-6:].lower()}.md"
    write(f"{OUT}/{where}/{fname}", "\n".join(fm) + "\n\n" + body + "\n")
    NOTES.append(title)


# ------------------------------------------------------------------ beds

bed("shipping", "snowflake-cost-optimization", "Snowflake Cost Optimization", "project",
    "Cut Snowflake spend ~20% before the March capacity renewal, without slowing dashboards.")
bed("shipping", "kafka-ingestion-reliability", "Kafka Ingestion Reliability", "project",
    "Stop Confluent connector failures from breaking the morning dashboards. Target: 99.5% on-time loads.")
bed("shipping", "astronomer-runtime-upgrade", "Astronomer Runtime Upgrade", "project",
    "Every Astro deployment on Runtime 12 (Airflow 2.10) before the January end of support.")
bed("next-up", "terraform-standardization", "Terraform Standardization", "project",
    "One set of Terraform modules for Snowflake, Confluent and Astro, applied only from CI.")
bed("next-up", "fy27-budget-and-renewals", "FY27 Budget & Renewals", "topic",
    "The FY27 platform budget and the three vendor renewals: Snowflake (Mar), Confluent (Jun), Astronomer (Aug).")
bed("next-up", "data-contracts", "Data Contracts", "project",
    "Schema contracts between source teams and the platform, enforced at the Schema Registry.")
bed("blocked", "snowflake-privatelink", "Snowflake PrivateLink", "project",
    "Move Snowflake traffic off the public internet. Blocked on the network security review.")
bed("parked", "iceberg-evaluation", "Iceberg Tables Evaluation", "topic",
    "Would Iceberg tables on our own S3 cut storage cost and lock-in? Parked until after the renewal.")
bed("parked", "self-serve-ingestion", "Self-Serve Ingestion", "topic",
    "Let source teams add a pipeline from a form instead of a ticket. Parked: needs data contracts first.")
# Every 1:1 lives in one bed, apart from the strategy's fields (see garden.rs).
bed("one-on-ones", "one-on-ones", "1:1s", "one-on-one", "Every 1:1 conversation, kept apart from your projects.")
bed("team", "staff-meeting", "Platform Staff Meeting", "meeting", "Tuesdays: me, Dana, Raj, Elena. Priorities, risks, cost, hiring.")
bed("operations", "incidents", "Incidents & Outages", "topic", "Live logs and postmortems for platform incidents.")
bed("operations", "support", "Support & Escalations", "topic", "Escalations from data consumers and vendor support cases.")

# ------------------------------------------------------------------ Snowflake cost (shipping)

S, B = "shipping", "snowflake-cost-optimization"
note("Snowflake cost plan", f"""
**Value:** ~$410k/yr back in the budget before the March renewal, and a smaller commit to negotiate.
**Done when:** monthly credits ≤ 9,500 (from 12,100) for two months running, with dashboard p95 unchanged.

**Where the money goes (Nov)**
- Transformation warehouses (`TRANSFORM_XL`, `DBT_PROD`): 46%
- BI / Looker (`BI_L`): 27%
- Ingestion + Snowpipe: 14%
- Ad hoc / sandboxes: 9%
- Serverless (clustering, MV refresh, search optimization): 4%

**Plan**
1. Auto-suspend 60s everywhere, 300s only for BI ({J('DINF-212')})
2. Resource monitors on every warehouse, alert at 80%, suspend sandboxes at 100% ({J('DINF-214')})
3. Query tags from dbt + Airflow so cost lands on a team ({J('DTRN-301')})
4. Right-size `TRANSFORM_XL` → L with multi-cluster for the 6am rush ({J('DTRN-305')})
5. Kill the 3 materialized views nobody reads ({J('DTRN-309')})

**Next action**
- [ ] Review warehouse sizing results with {P('elena')} and {P('sam')} {D('2026-12-18')}
- [ ] Send {P('ben')} the November attribution by team {D('2026-12-19')}

**Blocked by:** nothing yet; query tags need the dbt macro merged.

Later: Snowflake budgets feature, per-team chargeback. {T('cost')} {T('snowflake')}
""", days_ago=34, updated_days_ago=1, plot=S, bed=B, priority="high", markers=["cost", "snowflake"])

note("DINF-212 · Auto-suspend and warehouse defaults in Terraform", f"""
{J('DINF-212')} · Story · 3 pts · Owner {P('tom')} · **Done** ✅

**As a** platform owner **I want** every warehouse created with auto-suspend 60s and auto-resume on **so that** idle warehouses stop burning credits.

**Acceptance criteria**
- [x] `snowflake_warehouse` module defaults: `auto_suspend = 60`, `auto_resume = true`, `initially_suspended = true`
- [x] BI warehouse overrides to 300s (cache warm for Looker)
- [x] Drift check in CI fails if a warehouse is changed by hand
- [x] Applied to prod via Atlantis

**Result:** −610 credits in the first full week (≈ −5%). {T('cost')}
""", days_ago=27, updated_days_ago=12, plot=S, bed=B)

note("DINF-214 · Resource monitors on every warehouse", f"""
{J('DINF-214')} · Story · 5 pts · Owner {P('aisha')} · In progress

**As a** director **I want** each warehouse to have a monthly credit quota with alerts **so that** a runaway query can't eat a month of budget in a weekend.

**Acceptance criteria**
- [x] Monitor per warehouse, quota = Nov usage + 15%
- [x] Notify at 80% and 95% to #data-platform-alerts
- [ ] Sandboxes suspend at 100%; prod warehouses only notify
- [ ] Account-level monitor at 10,500 credits/month

**Notes**
- The 3am `DEV_SANDBOX` spike on Nov 29 (1,140 credits) is why this exists: a cross join left running over the holiday.
- Monitors only see warehouse compute, not serverless: track that separately.

- [ ] {P('aisha')} to finish the sandbox suspend rule {D('2026-12-18')}
""", days_ago=20, updated_days_ago=2, plot=S, bed=B)

note("DTRN-305 · Right-size TRANSFORM_XL", f"""
{J('DTRN-305')} · Story · 5 pts · Owner {P('sam')} · In review

**As the** transformation team **we want** `TRANSFORM_XL` sized for the 6am load, not the worst model **so that** we stop paying for an XL all day.

**What we found**
- 80% of queries finish < 2 min on an L; the 4 slow ones are the `fct_orders` incremental merges
- Spilling to remote storage on `fct_orders` → fix with clustering on `order_date`, not a bigger warehouse
- Peak concurrency 6am–8am only

**Proposal:** L, multi-cluster max 3, scaling policy standard. Run `fct_orders` on its own M with clustering.

**Expected:** −1,900 credits/month (~$4.9k/month at our $2.60 rate).

- [ ] {P('elena')} sign-off on the change window {D('2026-12-21')}
- [ ] Compare p95 model runtimes for a week after the change {T('performance')}
""", days_ago=14, updated_days_ago=1, plot=S, bed=B)

note("Snowflake QBR with Jess", f"""
**Why we met:** quarterly business review with {P('jess')} (Snowflake), {P('ben')} and {P('dana')}.

**Notes**
- We're on pace to use **118k of 140k** contracted credits: ~$57k would roll over or be lost
- Jess pushing a 3-year deal at **$2.45/credit** (now $2.60) if we commit 150k/yr
- Our cost work brings us to ~114k/yr: committing to 150k would be buying shelf-ware
- She mentioned Gen2 standard warehouses: ~"up to 2x faster" on DML-heavy work; worth a test on `fct_orders`
- Capacity rollover: allowed if we renew at ≥ current commit

**Decisions**
- No multi-year until we have two months of post-optimization usage

**Action items**
- [ ] Ask Jess for rollover terms in writing {D('2026-12-22')}
- [ ] {P('dana')} test a Gen2 warehouse on `fct_orders` ({J('DINF-220')})
- [ ] Model 3 renewal scenarios with {P('ben')}: 110k, 125k, 140k → [[FY27 platform budget]]
""", days_ago=9, plot=S, bed=B, markers=["meeting", "vendor"])

# ------------------------------------------------------------------ Kafka ingestion (shipping)

S, B = "shipping", "kafka-ingestion-reliability"
note("Ingestion reliability plan", f"""
**Value:** dashboards fresh by 7am every day: finance and ops stop asking "is the data right?"
**Done when:** 99.5% of daily loads on time for 30 days (Nov: 96.8%).

**What's breaking**
- Debezium Postgres connector for `orders-db` loses its replication slot after failovers → full re-snapshot (6–9h)
- Snowflake Sink connector task restarts under backpressure; no alert until the freshness check at 7am
- Two topics still on `cleanup.policy=delete` with 3-day retention: a long outage loses data

**Plan**
- Alert on connector task state + consumer lag, not just freshness ({J('DING-140')})
- Heartbeat table + `slot.drop.on.stop=false` for Debezium ({J('DING-141')})
- Retention 7 days on every source topic ({J('DING-145')})
- Runbook for "connector failed" that support can follow ({J('DING-147')})

**Next action**
- [ ] {P('raj')} to demo the new lag alerts at staff meeting {D('2026-12-22')}

{T('reliability')} {T('confluent')}
""", days_ago=30, updated_days_ago=3, plot=S, bed=B, priority="high")

note("DING-140 · Alert on connector state and consumer lag", f"""
{J('DING-140')} · Story · 5 pts · Owner {P('kenji')} · In progress

**As the** on-call engineer **I want** to be paged when a connector task fails or lag passes 15 minutes **so that** I can fix it before anyone sees stale data.

**Acceptance criteria**
- [x] Confluent Cloud metrics API → Datadog for `connector_status` and `consumer_lag_offsets`
- [x] Monitor per connector; P2 page if any task FAILED > 5 min
- [ ] Lag in *time* (not offsets) for the Snowflake sink: page at 15 min, warn at 5
- [ ] Silence during planned maintenance via Terraform-managed downtimes

**Notes:** offsets lag is useless across topics with different volumes; time lag needs the sink's `kafka_ts` vs now. {T('reliability')}
""", days_ago=21, updated_days_ago=2, plot=S, bed=B)

note("DING-141 · Stop Debezium re-snapshots after DB failover", f"""
{J('DING-141')} · Story · 8 pts · Owner {P('laura')} · To do

**As the** ingestion team **we want** the `orders-db` connector to survive a primary failover **so that** we don't re-snapshot 400M rows (6–9h of stale orders).

**Acceptance criteria**
- [ ] Logical replication slot preserved on the new primary (RDS failover slots, PG 16)
- [ ] Heartbeat table so the slot advances when there's no traffic
- [ ] Failover drill in staging: connector resumes in < 10 min with no gaps
- [ ] Runbook updated

Depends on the DBA team upgrading `orders-db` to PG 16 ({D('2026-01-12')}). {T('reliability')}
""", days_ago=18, plot=S, bed=B)

note("Confluent cost and usage review", f"""
**Value:** know what we'd commit to in June, and stop paying for idle partitions.

**Numbers (Nov)**
- Dedicated cluster, 4 eCKU · $11.8k/month
- Connectors: 14 managed, ~$4.1k/month (task-hours + throughput)
- Networking: $1.9k/month (PrivateLink + egress to Snowflake's region)
- Partitions: 2,140 of which ~600 on topics with no consumer in 30 days

**Ideas**
- Delete or compact the 600 idle partitions → may let us drop to 3 eCKU ({J('DING-150')})
- Self-managed Snowflake sink on our own Connect cluster? saves ~$2k/month, costs on-call time. Probably not.
- Ask {P('priya')} about the committed-use discount at 12 months vs month-to-month

- [ ] {P('kenji')} list topics with no consumer for 30 days {D('2026-12-19')}
- [ ] Prep questions for the Confluent renewal → [[Vendor renewal questions]]

{T('cost')} {T('confluent')}
""", days_ago=11, updated_days_ago=4, plot=S, bed=B)

# ------------------------------------------------------------------ Astronomer upgrade (shipping)

S, B = "shipping", "astronomer-runtime-upgrade"
note("Astro Runtime 12 upgrade plan", f"""
**Value:** stay supported (Runtime 9 ends support in January) and get deferrable sensors, which cut worker cost ~30%.
**Done when:** all 6 deployments on Runtime 12, no DAG failures from the upgrade for a week.

**Deployments**
| Deployment | Owner | DAGs | Status |
|---|---|---|---|
| ingestion-prod | Raj | 84 | ✅ upgraded Dec 9 |
| ingestion-dev | Raj | 84 | ✅ |
| transform-prod | Elena | 212 | 🟡 Dec 22 window |
| transform-dev | Elena | 212 | ✅ |
| platform-ops | Dana | 19 | ✅ |
| sandbox | Dana | 40 | ⏸ deleting instead |

**Risks**
- `transform-prod` uses the old `SnowflakeOperator` in 31 DAGs → needs `SQLExecuteQueryOperator` ({J('DTRN-318')})
- Two DAGs pin `pendulum<3`

- [ ] {P('elena')} confirm the Dec 22 window with {P('owen')} (Analytics freeze?) {D('2026-12-18')}
- [ ] {P('greg')} to confirm Runtime 9 end-of-support date in writing

{T('airflow')} {T('astronomer')}
""", days_ago=25, updated_days_ago=2, plot=S, bed=B)

note("DTRN-318 · Replace SnowflakeOperator in transform-prod", f"""
{J('DTRN-318')} · Story · 5 pts · Owner {P('nina')} · In progress

**As the** transformation team **we want** every DAG on `SQLExecuteQueryOperator` **so that** the Runtime 12 upgrade doesn't break 31 DAGs.

**Acceptance criteria**
- [x] Codemod script rewrites imports + params
- [x] 31 DAGs updated, unit tests pass
- [ ] Run all 31 in `transform-dev` for 3 days with no new failures
- [ ] Query tags still set (cost attribution, see [[Snowflake cost plan]])
""", days_ago=12, updated_days_ago=1, plot=S, bed=B)

note("Deferrable sensors: worker cost", f"""
**Value:** ~30% fewer worker hours on ingestion-prod (sensors stop holding a worker slot while waiting).

- 41 `S3KeySensor` + `ExternalTaskSensor` in poke mode, avg 22 min waiting each
- Switched 12 on ingestion-prod: workers dropped from A10 x4 to A10 x3 at peak
- Astro bill effect: ~$1.1k/month on ingestion-prod alone

- [ ] {P('raj')} roll out the rest after the Runtime upgrade {D('2026-01-08')}

{T('cost')} {T('performance')} {T('airflow')}
""", days_ago=7, plot=S, bed=B)

# ------------------------------------------------------------------ Terraform (next up)

S, B = "next-up", "terraform-standardization"
note("Terraform standardization brief", f"""
**Value:** no more hand-made grants or warehouses; every change reviewed, and an audit trail Security keeps asking for.
**Done when:** Snowflake, Confluent and Astro are 100% in Terraform and console changes are detected within an hour.

**Today**
- Snowflake: ~70% in Terraform (roles/grants mostly manual)
- Confluent: topics + connectors in Terraform; ACLs manual
- Astro: deployments via the Astro provider, env vars by hand

**Plan**
- Shared modules repo `platform-terraform-modules`, semver'd ({J('DINF-230')})
- Atlantis for plan/apply on PRs; no local applies to prod ({J('DINF-231')})
- Import existing roles/grants with `terraform import` blocks ({J('DINF-233')})
- Nightly drift detection → Slack ({J('DINF-235')})

**Next action**
- [ ] {P('dana')} to pick module owners from each team {D('2026-01-06')}

**Blocked by:** snowflake provider 1.x migration (breaking grant resources).
{T('terraform')} {T('governance')}
""", days_ago=29, updated_days_ago=6, plot=S, bed=B)

note("DINF-233 · Import Snowflake roles and grants", f"""
{J('DINF-233')} · Story · 13 pts · Owner {P('tom')} · To do

**As** Security **we want** every Snowflake role and grant defined in Terraform **so that** access changes are reviewed and auditable.

**Acceptance criteria**
- [ ] Inventory: 212 roles, ~4,800 grants (script ready)
- [ ] Functional roles per team; access roles per schema (RBAC model agreed with {P('hannah')})
- [ ] `import` blocks generated; plan shows zero changes
- [ ] Console grant changes alerted by drift job

**Risk:** future grants and ownership transfers are where the provider is weakest. Spike first ({J('DINF-234')}).
""", days_ago=16, plot=S, bed=B)

# ------------------------------------------------------------------ Budget & renewals (next up)

S, B = "next-up", "fy27-budget-and-renewals"
note("FY27 platform budget", f"""
**Value:** a budget {P('carla')} can defend, tied to the cost work, with no surprise renewals.

**Run rate today (annualized)**
- Snowflake: $1.21M (→ ~$0.98M after optimization)
- Confluent: $214k
- Astronomer: $168k
- Datadog (platform share): $62k
- Terraform Cloud/Atlantis: ~$0 (self-hosted)

**FY27 ask**
- Platform total: **$1.52M** (FY26: $1.71M) → −11% while data volume grows ~30%
- Headcount: +1 ingestion engineer (backfill for the contractor ending Mar)

**Renewal calendar**
- Snowflake: **Mar 31** (capacity, 3-yr offer on the table)
- Confluent: **Jun 30**
- Astronomer: **Aug 15**

- [ ] Draft to {P('ben')} for review {D('2026-12-23')}
- [ ] Present to {P('carla')} {D('2027-01-09')}

{T('budget')} {T('cost')}
""", days_ago=19, updated_days_ago=1, plot=S, bed=B, priority="high")

note("Snowflake renewal scenarios", f"""
Working with {P('ben')} and {P('olivia')} (procurement).

| Scenario | Credits/yr | Rate | Annual | Notes |
|---|---|---|---|---|
| Hold | 140k | $2.60 | $364k credit commit | shelf-ware risk ~$60k |
| Right-size | 120k | $2.55 | $306k | needs 2 months of proof |
| 3-year | 150k | $2.45 | $367k/yr | Jess's offer; only if growth is real |

**Leaning:** right-size, 1 year, with rollover. Revisit 3-year next renewal.

- [ ] Ask procurement whether we can renew early to lock rollover {D('2027-01-15')}

{T('budget')} {T('snowflake')}
""", days_ago=6, plot=S, bed=B)

# ------------------------------------------------------------------ Data contracts (next up)

S, B = "next-up", "data-contracts"
note("Data contracts proposal", f"""
**Value:** source teams can't silently break pipelines; we stop finding out from a broken dashboard.

**Idea**
- Contracts as Avro/Protobuf schemas in the Confluent Schema Registry, `BACKWARD` compatibility enforced
- Owner + SLA + PII flags in the contract metadata
- CI check in the source team's repo: a breaking change fails their build, not our pipeline

**Start with:** `orders`, `customers`, `payments` (60% of incidents last quarter)

- [ ] {P('raj')} and {P('kenji')} write the RFC {D('2027-01-15')}
- [ ] Find a source-team champion (payments?)

{T('governance')} {T('reliability')}
""", days_ago=15, plot=S, bed=B)

# ------------------------------------------------------------------ PrivateLink (blocked)

S, B = "blocked", "snowflake-privatelink"
note("Snowflake PrivateLink", f"""
**Value:** Snowflake traffic stays off the public internet: closes the top finding in the SOC 2 audit.
**Blocked by:** network security review with {P('marco')} and {P('hannah')} (DNS design for `privatelink.snowflakecomputing.com`).

**Status**
- AWS PrivateLink endpoint ready in staging ({J('DINF-240')})
- Need Route 53 private zones in 3 VPCs + Looker's egress path
- Astro needs its own endpoint (Astro dedicated cluster supports it)

**Chase**
- [ ] Ping {P('marco')} for the review date: asked Dec 3, no answer {D('2026-12-10')}
- [ ] Escalate to {P('carla')} if no date by Friday

{T('security')} {T('snowflake')}
""", days_ago=40, updated_days_ago=14, plot=S, bed=B)

# ------------------------------------------------------------------ Parked

note("Iceberg tables: worth it?", f"""
**Value:** maybe 30–40% lower storage cost and an exit from lock-in. Unproven.

- Snowflake-managed Iceberg on our S3: we pay S3, not Snowflake storage
- Storage is only 6% of the Snowflake bill: compute is the real cost
- Would let Spark/Trino read the same tables (no one is asking yet)

Parked until after the March renewal. {T('snowflake')} {T('cost')}
""", days_ago=45, plot="parked", bed="iceberg-evaluation")

note("Self-serve ingestion portal", f"""
**Value:** source teams add a pipeline in a day instead of a 2-week ticket queue.

- Form → generates the Terraform for the topic + connector + Snowflake schema
- Needs [[Data contracts proposal]] first, or we'll automate the chaos

Parked. {T('governance')}
""", days_ago=38, plot="parked", bed="self-serve-ingestion")

# ------------------------------------------------------------------ 1:1s

note("Dana 1:1 · Dec 10", f"""
**Their topics**
- {P('tom')} is burned out from the Snowflake grant clean-up: rotate him onto Terraform modules
- Wants a second infra engineer req for FY27 (on-call is 2 people)
- Gen2 warehouse test looks promising: 35% faster on `fct_orders` merges

**My topics**
- PrivateLink stuck on Network: I'll escalate
- Need her drift-detection plan for the audit by mid-Jan

**Feedback / growth**
- Great job on the auto-suspend rollout; share the numbers at the all-hands

**Follow-ups**
- [ ] Write up the case for a second infra engineer {D('2026-12-20')}
- [x] Escalate PrivateLink to {P('carla')}
""", days_ago=7, plot="one-on-ones", bed="one-on-ones", markers=["one-on-one"])

note("Dana 1:1 · Dec 17", f"""
**Their topics**
- Resource monitors: prod on, sandboxes suspend next week
- Wants to move on-call from weekly to follow-the-sun with the contractor in Lisbon

**My topics**
- QBR takeaways: no multi-year until we have proof
- Ask: one slide on infra cost per TB for the budget deck

**Follow-ups**
- [ ] {P('dana')} cost-per-TB slide {D('2026-12-23')}
- [ ] Think about the on-call proposal: who covers APAC?
""", days_ago=0, hour=10, plot="one-on-ones", bed="one-on-ones", markers=["one-on-one"])

note("Raj 1:1 · Dec 11", f"""
**Their topics**
- `orders-db` failover re-snapshot again on Tuesday (see [[Incident · Orders data 9h stale]])
- {P('laura')} wants to lead the Debezium fix: good stretch
- Contractor ends in March: worried about coverage

**My topics**
- Lag alerting must be live before the holiday freeze
- Confluent renewal: I want his view on self-managed Connect

**Feedback / growth**
- Communication during the outage was excellent; status updates every 30 min

**Follow-ups**
- [ ] {P('raj')} share the idle-topic list {D('2026-12-19')}
- [ ] Back-fill req for the contractor in the budget
""", days_ago=6, plot="one-on-ones", bed="one-on-ones", markers=["one-on-one"])

note("Elena 1:1 · Dec 12", f"""
**Their topics**
- dbt Cloud vs dbt Core on Astro: team wants to stay on Core (cost), I agree
- `transform-prod` upgrade window Dec 22: Analytics has a freeze Dec 21–Jan 3?
- {P('nina')} ready for a promotion case next cycle

**My topics**
- `TRANSFORM_XL` right-sizing: want it live before renewal talks
- Model runtime p95 needs to be on the platform dashboard

**Follow-ups**
- [ ] {P('elena')} check the freeze with {P('owen')} {D('2026-12-18')}
- [ ] Start {P('nina')}'s promo doc with Elena {D('2027-01-20')}
""", days_ago=5, plot="one-on-ones", bed="one-on-ones", markers=["one-on-one"])

note("Platform staff · Dec 15", f"""
**Why we met:** weekly staff with {P('dana')}, {P('raj')}, {P('elena')}.

**Notes**
- Spend: Nov **12,100 credits**, Dec trending **10,400** (auto-suspend + monitors)
- Freshness SLA Nov: 96.8% (target 99.5%): 2 incidents caused 80% of misses
- Upgrade: 4 of 6 Astro deployments done
- Hiring: infra req approved for Q1 posting

**Decisions**
- Holiday change freeze **Dec 21 – Jan 3** except the `transform-prod` upgrade (already planned, with rollback)
- On-call over holidays: Raj's team primary, Dana's secondary

**Action items**
- [ ] {P('raj')} lag alerts live before the freeze {D('2026-12-19')}
- [ ] {P('elena')} rollback plan for the upgrade {D('2026-12-21')}
- [ ] Me: holiday on-call schedule to {P('carla')} {D('2026-12-18')}
""", days_ago=2, plot="team", bed="staff-meeting", markers=["meeting"])

note("Platform staff · Dec 8", f"""
**Notes**
- {P('jess')} QBR set for Dec 8; Ben joining
- Snowflake `DEV_SANDBOX` spike: 1,140 credits on Nov 29; resource monitors now top priority
- Elena: dbt test failures down 40% after the contract tests on `orders`

**Decisions**
- Every new warehouse via Terraform only, starting now

**Action items**
- [x] {P('dana')} resource monitors design
- [ ] {P('raj')} topic retention to 7 days ({J('DING-145')})
""", days_ago=9, plot="team", bed="staff-meeting", markers=["meeting"])

# ------------------------------------------------------------------ Incidents & support

S, B = "operations", "incidents"
note("Incident · Orders data 9h stale", f"""
**Severity:** SEV2 · **Duration:** 9h 10m (Dec 9, 02:40 → 11:50) · **Lead:** {P('raj')}

**Impact**
- Orders and revenue dashboards stale until noon; finance close report delayed
- ~40 analysts affected; {P('owen')} escalated at 8:15

**Timeline**
- 02:40 RDS failover on `orders-db` (planned maintenance, not announced to us)
- 02:41 Debezium connector loses its replication slot → task FAILED
- 07:00 Freshness check fails → first page (4h 20m after the fact)
- 07:30 Decision: re-snapshot (400M rows)
- 11:50 Caught up, dashboards green

**Root cause:** replication slot not preserved across failover; no alert on connector state.

**What went well:** clear comms every 30 min in #data-incidents.
**What didn't:** 4h20m to detect. DBA maintenance not on our calendar.

**Actions**
- [ ] Alert on connector task state ({J('DING-140')}) {D('2026-12-19')}
- [ ] Failover-safe slots ({J('DING-141')})
- [ ] DBA maintenance calendar shared with data on-call {D('2026-12-18')}
- [x] Status update template for analysts

{T('reliability')} {T('outage')}
""", days_ago=8, updated_days_ago=3, plot=S, bed=B, markers=["incident"])

note("Incident · Snowflake warehouse queueing", f"""
**Severity:** SEV3 · **Duration:** 1h 40m (Dec 2, 08:05 → 09:45) · **Lead:** {P('elena')}

**Impact:** Looker dashboards slow (p95 38s vs 4s); month-start reporting.

**Cause:** `BI_L` at max clusters (2) during month-start; queued queries piled up. A backfill was running on the same warehouse.

**Actions**
- [x] Backfills never on BI warehouses (Terraform-enforced warehouse per workload)
- [ ] `BI_L` max clusters 2 → 4 for the first 3 business days of each month ({J('DINF-218')})
- [ ] Query acceleration service test on the 5 worst dashboards

{T('performance')} {T('outage')}
""", days_ago=15, plot=S, bed=B, markers=["incident"])

note("Incident · Confluent sink backpressure", f"""
**Severity:** SEV3 · **Duration:** 3h (Nov 21) · **Lead:** {P('kenji')}

- Snowflake Sink tasks restarting every ~10 min under a 4x traffic spike (Black Friday prep load test nobody told us about)
- Lag peaked at 2h on `clickstream`
- Fixed by raising `buffer.flush.time` and tasks 4 → 8

**Actions**
- [x] Load tests announced in #data-platform
- [ ] Autoscaling plan for sink tasks ({J('DING-152')})

{T('reliability')}
""", days_ago=26, plot=S, bed=B, markers=["incident"])

S, B = "operations", "support"
note("Support · Finance can't see November revenue", f"""
**From:** {P('owen')} via #data-help · Dec 3 · **Priority:** high

- `fct_revenue` missing Nov 30 rows → late-arriving payments from the payments CDC
- Root cause: the incremental model filters on `loaded_at` > max, but rows arrived with older timestamps
- Fix: 3-day lookback window in the incremental ({J('DTRN-322')})

- [x] Backfill Nov 30
- [ ] {P('sam')} add the lookback + a test for late rows {D('2026-12-18')}
""", days_ago=14, updated_days_ago=5, plot=S, bed=B)

note("Support · Snowflake case: login failures for SSO users", f"""
Snowflake case #01234567 (sev 2) · opened Dec 14 by {P('aisha')}

- ~30 analysts getting "SAML response invalid" after Okta cert rotation
- Workaround: re-upload the IdP cert to the security integration (Terraform: `snowflake_saml2_integration`)
- Snowflake support confirmed: cert rotation needs a manual update; they'll add a doc note

- [x] Rotated cert via Terraform
- [ ] Calendar reminder for the next Okta rotation (Jun) {D('2027-06-01')}
""", days_ago=3, plot=S, bed=B)

note("Support · Astronomer case: scheduler restarts", f"""
Astro support ticket with {P('greg')} · ingestion-prod scheduler restarting every few hours since the upgrade

- Scheduler memory hitting the limit: 84 DAGs + large `dag_bag` imports
- Astro suggestion: scheduler size Small → Medium (+$180/month) or move heavy imports inside tasks
- We'll fix imports first; resize only if needed

- [ ] {P('laura')} move top-level imports into tasks for the 10 heaviest DAGs {D('2026-12-22')}
""", days_ago=4, plot=S, bed=B)

# ------------------------------------------------------------------ Seedbed (unsorted)

note("Thoughts after the all-hands", f"""
- Carla wants a "cost per insight" story: credits per dashboard view? per active user?
- Could we publish a monthly platform report card: freshness, cost, incidents, adoption
- Owen's team doubled Looker users this quarter: BI warehouse growth is good growth
- [ ] Sketch the report card with {P('elena')}
""", days_ago=1, hour=15)

note("Idea: chargeback by team", f"""
- Query tags + warehouse-per-team → we can show each department its Snowflake cost
- Showback first (no budget transfer), chargeback FY28
- Ask {P('ben')} how finance did it for AWS {T('cost')}
""", days_ago=3, hour=17)

note("Hiring: ingestion engineer req", f"""
- Kafka Connect + Debezium experience; Terraform; Python for Airflow
- Panel: {P('raj')}, {P('kenji')}, me, someone from Infra
- Need the req approved before the contractor leaves (Mar)
- [ ] Draft the JD with {P('raj')} {D('2027-01-08')} {T('hiring')}
""", days_ago=4, hour=11)

# ------------------------------------------------------------------ Cuttings (kept, unsorted)

note("Snowflake pricing cheat sheet", f"""
**Credits per hour by warehouse size**
- XS 1 · S 2 · M 4 · L 8 · XL 16 · 2XL 32 · 3XL 64 · 4XL 128
- Billed per second, 60-second minimum each time it resumes

**Our contract (Enterprise, AWS us-west-2)**
- **$2.60 / credit** (on-demand would be ~$3.00)
- Storage **$23 / TB / month** (capacity)
- Commit: 140k credits/yr, renewal **Mar 31**

**Watch out for**
- Serverless (Snowpipe, clustering, MV refresh, search optimization) bills separately and isn't caught by resource monitors
- Cloud services only billed above 10% of daily warehouse usage
- Multi-cluster: each extra cluster bills like another warehouse

{T('snowflake')} {T('pricing')}
""", days_ago=33, updated_days_ago=5, kept=True, color="yellow", pinned=True)

note("Confluent pricing cheat sheet", f"""
- **Dedicated cluster:** priced per eCKU per hour; we run 4 → ~$11.8k/month
- **Partitions:** included up to a limit per eCKU; idle partitions still count
- **Throughput:** $/GB in and out (ingress and egress priced separately)
- **Managed connectors:** per task-hour + per GB through
- **Networking:** PrivateLink endpoints + cross-region egress add ~15%
- Renewal **Jun 30** · contact {P('priya')}

{T('confluent')} {T('pricing')}
""", days_ago=28, kept=True, color="orange")

note("Astronomer pricing cheat sheet", f"""
- Billed per **deployment** (scheduler size) + **worker** hours by type (A5, A10, A20…)
- Our 6 deployments ≈ $14k/month; ingestion-prod is 40% of it
- Deferrable operators run on the triggerer: cheaper than holding a worker
- Dev deployments can **hibernate** off-hours: ~$1.5k/month back
- Renewal **Aug 15** · CSM {P('greg')}

{T('astronomer')} {T('pricing')}
""", days_ago=27, kept=True, color="teal")

note("Platform SLOs", f"""
| What | Target | Nov |
|---|---|---|
| Daily loads on time (by 7am PT) | 99.5% | ⚠️ 96.8% |
| Kafka → Snowflake lag | < 15 min p95 | 6 min |
| Dashboard query p95 (BI_L) | < 5 s | 4.1 s |
| Airflow DAG success | 99% | 98.7% |
| Snowflake credits / month | ≤ 9,500 by Mar | 12,100 |

{T('reliability')} {T('performance')}
""", days_ago=31, updated_days_ago=2, kept=True, color="green", pinned=True)

note("When something breaks", f"""
1. **Declare it.** Post in #data-incidents with a severity, even if unsure: downgrading is free
2. **One lead, one scribe.** The lead decides; the scribe keeps the timeline
3. **Tell consumers early.** First update in 15 min, then every 30 min, even "no news"
4. **Stop the bleeding before the root cause.** Pause the DAG, roll back, fail over
5. **Blameless postmortem within 5 business days**, actions as tickets with owners

**Severity**
- SEV1: revenue/finance data wrong or > 4h stale, exec-visible
- SEV2: a major domain stale > 2h, or a vendor outage
- SEV3: degraded performance, workaround exists
""", days_ago=60, updated_days_ago=20, kept=True, color="red", pinned=True, practice=True)

note("Vendor support and escalation", f"""
- **Snowflake:** [Support portal](https://community.snowflake.com/s/article/How-To-Submit-a-Support-Case-in-Snowflake-Lodge) · sev 1 by phone · AE {P('jess')}
- **Confluent:** [Support](https://support.confluent.io/) · [Status](https://status.confluent.cloud/) · AE {P('priya')}
- **Astronomer:** [Support](https://support.astronomer.io/) · [Status](https://status.astronomer.io/) · CSM {P('greg')}
- **Snowflake status:** [status.snowflake.com](https://status.snowflake.com/)
- Internal: #data-incidents · PagerDuty "Data Platform"
""", days_ago=50, updated_days_ago=10, kept=True, color="blue")

note("Docs I keep opening", f"""
- [Snowflake warehouse considerations](https://docs.snowflake.com/en/user-guide/warehouses-considerations)
- [Snowflake resource monitors](https://docs.snowflake.com/en/user-guide/resource-monitors)
- [Terraform Snowflake provider](https://registry.terraform.io/providers/Snowflake-Labs/snowflake/latest/docs)
- [Confluent Cloud billing](https://docs.confluent.io/cloud/current/billing/overview.html)
- [Astro docs](https://www.astronomer.io/docs/astro/)
- [Airflow deferrable operators](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/deferring.html)
""", days_ago=44, kept=True, color="gray")

note("Vendor renewal questions", f"""
- What's our real usage trend, and what would *you* commit to in our place?
- Rollover of unused capacity: how much, for how long, in writing?
- Price protection on renewal (cap the increase)?
- Can we ramp the commit (lower year 1, higher year 3)?
- What's included: support tier, TAM, training credits, professional services?
- Exit terms: data export, notice period
- Are there new features (Gen2, serverless) that change the math?
""", days_ago=22, kept=True, color="purple", practice=True)

note("How I want to lead", f"""
- **Cost is a feature.** Every design review asks what it costs to run
- **Page with intent.** If an alert doesn't need a human now, it isn't a page
- **Managers own the how.** I own the why and the what by when
- **Say the number.** Status updates lead with the metric, not the activity
- **Protect focus.** No more than 3 things shipping per team
""", days_ago=58, kept=True, color="green", practice=True)

note("Acronyms and terms", f"""
- **eCKU**: Confluent's elastic capacity unit
- **CDC**: change data capture (Debezium reads the DB log)
- **SCD2**: slowly changing dimension, keeps history rows
- **DAG**: an Airflow workflow
- **Gen2**: Snowflake's newer standard warehouse generation
- **QAS**: Snowflake query acceleration service
- **RBAC**: role-based access control (functional vs access roles)
""", days_ago=55, kept=True, color="brown")

note("Team birthdays and anniversaries", f"""
- {P('dana')}: 4 years on Jan 12 🎉
- {P('raj')}: birthday Feb 3
- {P('elena')}: 2 years on Mar 1
- {P('kenji')}: birthday Dec 28
- [ ] Order something for Kenji before the holidays {D('2026-12-22')}
""", days_ago=40, kept=True, color="pink", remind="2026-12-22")

note("Holiday on-call", f"""
- Dec 21–27: {P('kenji')} primary, {P('tom')} secondary
- Dec 28–Jan 3: {P('laura')} primary, {P('aisha')} secondary
- Escalation: managers, then me
- [ ] Send the schedule to {P('carla')} {D('2026-12-18')}
""", days_ago=2, kept=True, color="red", remind="2026-12-18")

# ------------------------------------------------------------------ compost (archived)

note("Old Hevo pipeline notes", """
Replaced by Confluent connectors in Q3. Kept for reference.
- 11 pipelines, $3.2k/month
- [x] Turned off Sep 30
""", days_ago=110, folder="compost")

# ------------------------------------------------------------------ a weekly harvest

F = "```"
harvest = f"""**In short:** Snowflake spend is trending down 14% after auto-suspend and resource monitors; the orders outage made connector alerting the top reliability fix before the holiday freeze.

{F}chart
stats At a glance
Notes: 18
New: 7
Meetings: 5
To-dos done: 9
Open: 21
Overdue: 2 !
Decisions: 4
{F}

{F}chart
columns Notes written, by day
Fri 11: 3
Sat 12: 0
Sun 13: 0
Mon 14: 4
Tue 15: 5
Wed 16: 2
Thu 17: 4
{F}

{F}chart
split To-dos
Done: 9
Open: 19
Overdue: 2
{F}

{F}chart
bars Where the work went
Snowflake Cost Optimization: 5
Incidents & Outages: 3
Kafka Ingestion Reliability: 3
Astronomer Runtime Upgrade: 3
FY27 Budget & Renewals: 2
Other: 2
{F}

## Highlights
- Dec credits trending 10,400 vs 12,100 in Nov
- 4 of 6 Astro deployments on Runtime 12
- Snowflake QBR: no multi-year commit until usage settles

## Blockers & risks
- PrivateLink still waiting on Network review (since Dec 3)
- Freshness SLA 96.8% vs 99.5% target

{F}chart
table Decisions
Decision | From | Date
Holiday change freeze Dec 21 – Jan 3, except the transform-prod upgrade | Platform staff · Dec 15 | 2026-12-15
No multi-year Snowflake deal until two months of post-optimization usage | Snowflake QBR with Jess | 2026-12-08
Every new warehouse via Terraform only | Platform staff · Dec 8 | 2026-12-08
{F}

{F}chart
table Open to-dos
To-do | From | Due
Ping Marco for the PrivateLink review date | Snowflake PrivateLink | 2026-12-10 !
Holiday on-call schedule to Carla | Platform staff · Dec 15 | 2026-12-18
Lag alerts live before the freeze | Platform staff · Dec 15 | 2026-12-19
Send Ben the November attribution by team | Snowflake cost plan | 2026-12-19
{F}

_Written by the Gardener from 18 notes about everything._"""
note("Weekly summary · Dec 11, 2026", harvest, days_ago=6, hour=15, folder="harvests", markers=["report", "report-weekly"])

# ------------------------------------------------------------------ the year before

# Everything above is the last two months. This is the ten before: 1:1s every
# other week, staff meetings, vendor reviews, incidents, projects that shipped,
# and a monthly summary, so the Recap and reports have a whole year to show.


def day(days_ago):
    return TODAY - timedelta(days=days_ago)


def label(d):
    return f"{MONTHS[d.month - 1]} {d.day}"


def iso(d):
    return d.strftime("%Y-%m-%d")


def on_weekday(days_ago, weekday):
    """The day on or just before `days_ago` that falls on `weekday` (Mon=0)."""
    d = day(days_ago)
    back = (d.weekday() - weekday) % 7
    return days_ago + back


# The year, as the director lived it (oldest first). Each month: what the
# platform was busy with, Snowflake credits, freshness SLA, and what each
# manager brought to their 1:1s.
YEAR = [
    dict(m="Dec", credits=7900, sla=98.7, focus="Year-end freeze; FY26 retro and Q1 planning",
         dana=["Freeze went quietly: no prod changes for two weeks", "Wants Q1 to be about the Airflow move, nothing else"],
         raj=["Debezium lag spikes during the holiday sale", "Asks for a second on-call for ingestion"],
         elena=["dbt docs site finally public to Analytics", "Contractor starts in January for the style guide"],
         decision="Q1 focus: move every DAG to Astronomer"),
    dict(m="Jan", credits=8000, sla=98.8, focus="Astronomer migration kickoff; Snowflake renewal talks start",
         dana=["Astro trial account set up; first 5 DAGs moved", "Snowflake wants a 3-year prepay: she says no"],
         raj=["Laura joins the team on the 12th", "Connector restarts down to twice a week"],
         elena=["Contractor onboarded; style guide outline done", "Owen asks for a metrics glossary"],
         decision="Renewal: 1 year only until usage is predictable"),
    dict(m="Feb", credits=8200, sla=98.9, focus="Q1 kickoff: Airflow 2 → Astronomer migration, Snowflake renewal prep",
         dana=["Astro migration: 22 of 140 DAGs moved; KubernetesPodOperator ones are the hard part", "Wants a sandbox account per team so experiments stop landing in prod"],
         raj=["Debezium connectors restart nightly; suspects heap size", "Laura onboarding well: paired on the `payments` topic"],
         elena=["dbt project at 900 models; CI takes 41 min", "Asked for a style guide before more contractors start"],
         decision="Astronomer is the target for every DAG; no new DAGs on the old Airflow"),
    dict(m="Mar", credits=8500, sla=98.6, focus="Snowflake renewal signed (1 year, no prepay); migration halfway",
         dana=["Renewal: 1-year term, rollover kept; wants usage alerts before next year", "Migration at 70 of 140 DAGs"],
         raj=["Schema change on `orders` broke 3 connectors: no warning from the app team", "Wants a schema registry rule for breaking changes"],
         elena=["Slim CI pilot: 41 min → 12 min on PRs", "Analytics asking for hourly `fct_orders`"],
         decision="Breaking schema changes need a 2-week notice to #data-platform"),
    dict(m="Apr", credits=8900, sla=97.9, focus="Q2 planning; two incidents from upstream schema changes",
         dana=["Terraform drift: 14 warehouses created by hand in Q1", "On-call is 2 people; asks to add Tom to the rotation"],
         raj=["Postmortem actions from the `orders` incident: 3 of 5 done", "Kenji ready to lead the connector monitoring work"],
         elena=["Hourly `fct_orders` shipped; cost +6% on TRANSFORM_XL", "Nina wants to own the semantic layer pilot"],
         decision="Q2 outcomes: migration done, freshness SLA ≥ 99%, slim CI for every repo"),
    dict(m="May", credits=9300, sla=98.4, focus="Astronomer migration finished; old Airflow turned off",
         dana=["Old Airflow cluster off on the 20th: ~$9k/month saved", "Wants a blameless review of the migration for the wiki"],
         raj=["Lag dashboard in Grafana; still no paging on lag", "Contractor extension through March approved"],
         elena=["Semantic layer pilot: 12 metrics defined with Owen's team", "dbt test failures mostly freshness, not logic"],
         decision="Celebrate the migration at the all-hands; write the case study"),
    dict(m="Jun", credits=9800, sla=98.1, focus="Confluent renewal (2 years, 18% off); Kafka broker incident",
         dana=["Snowflake credits up 15% since Feb: mostly new BI users", "Proposes resource monitors; parked until after renewals"],
         raj=["Confluent renewal: 2-year term, 18% discount, Tableflow trial included", "Broker rebalance incident on the 12th: 2h of lag"],
         elena=["Contractor wrapped; style guide done", "Wants dbt Core upgrade before Q3"],
         decision="Confluent: sign the 2-year deal; revisit self-managed Connect next year"),
    dict(m="Jul", credits=10300, sla=98.8, focus="Q3 planning and team offsite; hiring for infra",
         dana=["Offsite: team wants fewer meetings, more written updates", "Infra req open; 40 applicants, 6 phone screens"],
         raj=["Data contracts idea came up at the offsite: he wants to own it", "Laura's promo case: strong"],
         elena=["dbt Core 1.8 upgrade done in a day", "Owen's team asking for a freshness badge on dashboards"],
         decision="Written weekly updates replace the Thursday sync"),
    dict(m="Aug", credits=10800, sla=97.6, focus="Astronomer renewal; late-arriving data quality incident",
         dana=["Astronomer renewal: 1 year, added a second region for DR", "Aisha accepted the infra offer; starts Sep 8"],
         raj=["Late rows in `events` broke daily revenue for 2 days", "Wants lookback windows as a standard"],
         elena=["Revenue model fix: 3-day lookback + test", "Nina presenting the semantic layer to Carla"],
         decision="Every incremental model gets a lookback and a late-row test"),
    dict(m="Sep", credits=11300, sla=98.3, focus="Aisha starts; Terraform modules first draft; FY27 budget kickoff",
         dana=["Aisha onboarding: owns the Snowflake Terraform modules", "Drift report: 9 hand-made warehouses left"],
         raj=["Data contracts RFC drafted; 2 source teams agreed to pilot", "Debezium upgrade planned for Q4"],
         elena=["`TRANSFORM_XL` running 20h/day; needs right-sizing", "Semantic layer: Owen wants it for the board deck"],
         decision="FY27 budget: flat headcount except one infra engineer"),
    dict(m="Oct", credits=11800, sla=97.9, focus="Q4 plan; Snowflake spend becomes the top risk",
         dana=["Credits up 44% since Feb; renewal in March; we need a plan", "Proposes auto-suspend + monitors + right-sizing as one project"],
         raj=["Connector failures caused 3 late mornings this month", "Wants reliability to be the Q4 project for ingestion"],
         elena=["Runtime upgrade needed before January end of support", "Gen2 warehouses worth a test?"],
         decision="Q4 projects: Snowflake cost, Kafka reliability, Astro Runtime upgrade"),
]
MONTH_START = {}  # month label -> days_ago of its first day, as of TODAY


def month_days(mon):
    """days_ago for the 1st and the last day of `mon` in the year before TODAY."""
    mi = MONTHS.index(mon) + 1
    first = datetime(TODAY.year if mi < TODAY.month else TODAY.year - 1, mi, 1, 16, 0)
    nxt = datetime(first.year + (mi == 12), mi % 12 + 1, 1, 16, 0)
    return (TODAY - first).days, (TODAY - nxt).days + 1


ONE = dict(plot="one-on-ones", bed="one-on-ones", markers=["one-on-one"])
STAFF = dict(plot="team", bed="staff-meeting", markers=["meeting"])
SHIPPED = "shipped"
FOLLOW = {
    "dana": ["Share the drift report with Carla", "Pick module owners", "Write up the DR test results", "Book a Snowflake office hours session"],
    "raj": ["Send the connector restart runbook", "Ask Confluent about Tableflow pricing", "Draft the lag paging policy", "Review Laura's promo doc"],
    "elena": ["Share the CI timing numbers", "Set up the semantic layer demo for Owen", "Price a smaller TRANSFORM warehouse", "Start the style guide"],
}
GROWTH = {
    "dana": ["Clear written updates this month; keep it up", "Delegate more of the vendor calls to Tom", "Great call on parking resource monitors until after renewals"],
    "raj": ["Calm, fast incident comms", "Push back earlier on upstream schema changes", "Good mentoring of Laura"],
    "elena": ["Strong cost awareness on the hourly model", "Bring Nina into the Owen meetings", "Nice job keeping CI fast"],
}

hist = 0
for i, mon in enumerate(YEAR):
    start, end = month_days(mon["m"])
    if start < 62:  # the last two months are written above
        continue
    # 1:1s every other week, each manager on their own weekday.
    for who, wd, first_off in (("dana", 3, 0), ("raj", 4, 7), ("elena", 0, 3)):
        for k, off in enumerate(range(first_off + 2, start - end + 1, 14)):
            da = on_weekday(start - off, wd)
            if da < end or da < 62 or da > 364:
                continue
            d = day(da)
            name = PEOPLE[who][0].split()[0]
            theirs = mon[who][k % len(mon[who])]
            other = mon[who][(k + 1) % len(mon[who])]
            fu = FOLLOW[who][(i + k) % len(FOLLOW[who])]
            done = "x" if da > 75 else " "
            body = f"""**Their topics**
- {theirs}
- {other if k % 2 else "Team health: fine, a bit stretched"}

**My topics**
- {mon["focus"].split(";")[0]}: where does {name}'s team stand?

**Feedback / growth**
- {GROWTH[who][(i + k) % len(GROWTH[who])]}

**Follow-ups**
- [{done}] {P(who)} {fu.lower()} {D(iso(d + timedelta(days=7)))}
"""
            note(f"{name} 1:1 · {label(d)}", body, days_ago=da, hour=10 + k % 3, **ONE)
            hist += 1
    # Staff meeting every other Tuesday.
    for k, off in enumerate(range(1, start - end + 1, 14)):
        da = on_weekday(start - off, 1)
        if da < end or da < 62 or da > 364:
            continue
        d = day(da)
        prev = YEAR[i - 1]["credits"] if i else mon["credits"] - 300
        credits = prev + (mon["credits"] - prev) * (k + 1) // 2
        body = f"""**Why we met:** staff with {P('dana')}, {P('raj')}, {P('elena')}.

**Notes**
- Snowflake: **{credits:,} credits** this month so far ({T('snowflake')})
- Freshness SLA: {mon["sla"]}% (target 99.5%)
- {mon["focus"]}

**Decisions**
- {mon["decision"] if k == 0 else "No change to priorities"}

**Action items**
- [x] {P(['dana', 'raj', 'elena'][k % 3])} update the platform dashboard
"""
        note(f"Platform staff · {label(d)}", body, days_ago=da, hour=11, **STAFF)
        hist += 1
    # A monthly summary at the end of each month.
    d = day(end)
    body = f"""**In short:** {mon["focus"]}.

{F}chart
stats {mon["m"]} at a glance
Credits: {mon["credits"]:,}
Freshness SLA: {mon["sla"]}%
1:1s: 6
Staff meetings: 2
{F}

## Highlights
- {mon["dana"][0]}
- {mon["raj"][0]}
- {mon["elena"][0]}

## Decided
- {mon["decision"]}

_Written by the Gardener._"""
    note(f"Monthly summary · {mon['m']} {d.year}", body, days_ago=end, hour=16, folder="harvests", markers=["report", "report-monthly"])
    hist += 1

# Projects that shipped during the year.
bed(SHIPPED, "astronomer-migration", "Astronomer Migration", "project", "Every DAG off the self-hosted Airflow and onto Astronomer. Shipped in May.")
bed(SHIPPED, "slim-ci", "dbt Slim CI", "project", "Build only changed models in CI. 41 min → 9 min. Shipped in April.")
bed(SHIPPED, "confluent-renewal", "Confluent Renewal", "topic", "The 2-year Confluent deal, signed in June.")
for title, body, ago, b in [
    ("Astronomer migration plan", f"""**Value:** turn off the self-hosted Airflow (~$9k/month) and stop patching it ourselves.
**Done when:** all 140 DAGs on Astro, old cluster off.

- Wave 1: simple Python DAGs (60)
- Wave 2: KubernetesPodOperator (45): needs new images
- Wave 3: the rest, with owners signing off

- [x] {P('dana')} inventory every DAG with an owner
- [x] {P('laura')} image build for KPO DAGs
""", 300, "astronomer-migration"),
    ("Astro migration · wave 2 notes", f"""- KPO DAGs need the `data-tools` image: built and pushed
- 3 DAGs depend on a local file share: rewrite to S3
- {P('tom')} found 11 DAGs nobody owns: proposing to retire them

- [x] Retire the 11 orphan DAGs after a 2-week notice
""", 260, "astronomer-migration"),
    ("Astro migration · done 🎉", f"""Old Airflow cluster turned off. **~$9k/month** saved, no patching, Astro handles upgrades.

**What went well**
- Waves kept risk small
- Owners signed off on every DAG

**What we'd change**
- Start the image work earlier

{T('wins')}
""", 212, "astronomer-migration"),
    ("Slim CI pilot", f"""PR builds only changed models and their children.

- Before: **41 min** per PR, ~$1.8k/month in CI credits
- After: **9 min**, ~$400/month

- [x] {P('elena')} roll out to the other two repos
""", 255, "slim-ci"),
    ("Confluent renewal notes", f"""**Offer:** 2 years, 18% discount, Tableflow trial included. {P('priya')} wants an answer by end of June.

- Usage up 30% YoY; committed spend covers it
- Self-managed Connect would save ~$40k but costs a person

**Decision:** sign the 2-year deal; revisit self-managed Connect next year.
""", 185, "confluent-renewal"),
]:
    note(title, body, days_ago=ago, updated_days_ago=max(62, ago - 20), plot=SHIPPED, bed=b)
    hist += 1

# Incidents during the year.
for title, ago, body in [
    ("Postmortem · orders connector broken by schema change", 270, f"""**Severity:** SEV2 · **Duration:** 6h · **Lead:** {P('raj')}

**Impact:** morning revenue dashboard 6h late.
**Root cause:** the orders team renamed a column with no notice; 3 Debezium connectors failed.

**Actions**
- [x] Schema registry compatibility rule: BACKWARD ({J('DING-88')})
- [x] 2-week notice for breaking changes, in the platform handbook
"""),
    ("Postmortem · Kafka broker rebalance", 185, f"""**Severity:** SEV2 · **Duration:** 2h · **Lead:** {P('kenji')}

**Impact:** ingestion lag up to 2h; dashboards stale until 10am.
**Root cause:** a broker replaced during business hours triggered a full rebalance.

**Actions**
- [x] Maintenance only in the Sunday window
- [ ] Page on lag > 30 min (this became [[Lag alerting]])
"""),
    ("Postmortem · late rows broke daily revenue", 125, f"""**Severity:** SEV2 · **Duration:** 2 days · **Lead:** {P('elena')}

**Impact:** daily revenue under-reported by 4% for two days.
**Root cause:** `events` rows arriving up to 3 days late; the model only looked back 1 day.

**Actions**
- [x] {P('sam')} 3-day lookback on `fct_revenue`
- [x] Late-row test on every incremental model
"""),
]:
    note(title, body, days_ago=ago, plot="operations", bed="incidents", markers=["incident"])
    hist += 1

# Vendor reviews.
for title, ago, who, body in [
    ("Snowflake renewal · signed", 285, "jess", "1-year term, rollover kept, no prepay. Next renewal in March: start usage alerts well before."),
    ("Astronomer renewal", 140, "greg", "1 year; added a second region for DR. Runtime 12 required by January."),
    ("Snowflake QBR · Q3", 95, "jess", "Credits up ~40% YoY. Jess suggests Gen2 warehouses and resource monitors. We'll plan Q4 around cost."),
]:
    note(title, f"**With:** {P(who)}\n\n- {body}\n", days_ago=ago, plot="next-up", bed="fy27-budget-and-renewals", markers=["meeting", "vendor"])
    hist += 1

print(f"{hist} notes from the year before")


# ------------------------------------------------------------------ templates

TEMPLATES = [
    ("incident-live-log", "Outage · live log", "🚨", 1, """**Severity:** SEV? · **Started:** · **Lead:** · **Scribe:**
**Impact:** who can't do what

**Timeline**
- HH:MM detected by …
- HH:MM

**Current status:** investigating / mitigated / resolved
**Next update at:**

**Actions now**
- [ ] Post in #data-incidents
- [ ] Tell affected consumers
"""),
    ("postmortem", "Postmortem", "🔥", 2, """**Severity:** · **Duration:** · **Lead:**

**Impact**
-

**Timeline**
-

**Root cause:**

**What went well**
-

**What didn't**
-

**Actions**
- [ ] ticket, owner, date
"""),
    ("story", "Jira story", "🎫", 3, """KEY-123 · Story · ? pts · Owner @ · To do

**As a** … **I want** … **so that** …

**Acceptance criteria**
- [ ]
- [ ]

**Notes**
-
"""),
    ("epic-brief", "Project brief", "🛠️", 4, """**Value:** who benefits, and how
**Done when:** a number and a date

**Today**
-

**Plan**
-

**Risks**
-

**Next action**
- [ ]

**Blocked by:**
"""),
    ("cost-review", "Cost review", "💰", 5, """**Period:** · **Platform:** Snowflake / Confluent / Astronomer

**Spend**
- Total: $ (vs last period: )
- Top drivers:
  -

**Waste found**
-

**Changes**
- [ ] change, expected saving, owner

**Watch next period**
-
"""),
    ("vendor-meeting", "Vendor meeting / renewal", "🤝", 6, """**Vendor:** · **Who:** · **Renewal date:**

**Usage vs commit**
-

**Their asks**
-

**Our asks**
- Rollover, price protection, ramp, support tier

**Decisions**
-

**Action items**
- [ ]
"""),
    ("performance-investigation", "Performance investigation", "🐢", 7, """**Symptom:** what's slow, for whom, since when
**Measure:** p50 / p95 before

**Suspects**
- Warehouse size / queueing
- Spilling / pruning / clustering
- Concurrency with other jobs

**Findings**
-

**Fix + result:** p95 after
- [ ]
"""),
    ("support-escalation", "Support escalation", "🆘", 8, """**From:** @ via #data-help · **Priority:**
**Ask:**

**What we found**
-

**Fix**
- [ ]

**Vendor case:** (link / number)
"""),
    ("manager-1-1", "1:1 with a manager", "🧑‍💼", 9, """**Their topics**
-

**Team health:** on-call load, morale, hiring

**Metrics:** cost, freshness, incidents this week

**My topics**
-

**Feedback / growth**
-

**Follow-ups**
- [ ]
"""),
    ("staff-meeting", "Staff meeting", "📋", 10, """**Spend:** credits this week / month to date
**Reliability:** freshness %, incidents
**Delivery:** what shipped, what's next

**Notes**
-

**Decisions**
-

**Action items**
- [ ]
"""),
    ("change-request", "Change request (RFC)", "📐", 11, """**Change:** · **Owner:** · **Window:**
**Why:**

**Plan**
1.

**Rollback:**

**Risk:** low / medium / high, and why
**Who to tell:**
- [ ] Approved by
"""),
    ("on-call-handoff", "On-call handoff", "📟", 12, """**Week of:** · **From:** @ · **To:** @

**Open incidents / watch items**
-

**Noisy alerts to tune**
-

**Planned maintenance this week**
-
"""),
    ("quarterly-plan", "Quarterly plan", "🗺️", 13, """**Quarter:**

**Outcomes (with numbers)**
1.

**Per team**
- Infrastructure:
- Ingestion:
- Transformation:

**Not doing**
-

**Risks**
-
"""),
]
for fname, name, icon, order, body in TEMPLATES:
    write(f"{OUT}/_templates/{fname}.md", f"---\nname: {yaml_str(name)}\nicon: \"{icon}\"\norder: {order}\n---\n\n{body}")

# ------------------------------------------------------------------ people, scratchpad, readme

farm = ["# Bloom Notes: the people in your garden. Edit freely; Bloom keeps it tidy.", ""]
for key, (name, role) in PEOPLE.items():
    first = name.split()[0].lower()
    farm += ["[[farmer]]", f'id = "{slug(name)}"', f'name = "{name}"', f'aliases = ["{name.split()[0]}"]', f'role = "{role}"', "",
             "[farmer.handles]", f'email = "{first}@example.com"', ""]
write(f"{OUT}/_farmers.toml", "\n".join(farm))

write(f"{OUT}/_scratchpad.md", """- ask Jess: does Gen2 change the credit rate or just speed?
- Owen wants a freshness badge on every Looker dashboard
- dbt slim CI: only build changed models → fewer credits in CI
- Kenji mentioned Tableflow (Kafka topics as Iceberg tables): look at it after renewal
""")

write(f"{OUT}/README.md", """# 🌼 Bloom Garden

Notes kept by Bloom Notes.

- `seedbed/`: seeds not sorted yet (and Cuttings with no bed)
- `plots/<plot>/<bed>/`: organized seeds; `_bed.md` says what a bed is about
- `harvests/`: summaries written by the Gardener
- `compost/`: archived seeds
- `_templates/`: your templates: edit them, or add your own `.md` with a `name` and `icon`

Every seed is plain Markdown. The YAML frontmatter holds its soil (meeting, people, tickets) and how it was organized.
""")
os.makedirs(f"{OUT}/attachments", exist_ok=True)
print(f"{len(NOTES)} notes, {len(TEMPLATES)} templates, {len(PEOPLE)} people")
