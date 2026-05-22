# Agentic Waypoint JobTracker

An agentic job hunting pipeline manager that integrates with [Waypoint Memory](https://github.com/joao-paulo-santos/waypoint-memory) via MCP. AI agents autonomously manage applications, interviews, daily tasks, and track conversion rates over time.

## Setup

### Prerequisites

- [Waypoint Memory](https://github.com/joao-paulo-santos/waypoint-memory) running and its MCP server configured for your AI agent
- Node.js >= 22 (for built-in `node:sqlite`). No `npm install` needed — no external dependencies.

### First-time Setup

1. Clone this repo
2. Copy the example config:

```bash
cp config.example.json config.json
```

3. Tell your agent to set up the project. Paste this prompt:

> Run the first-time setup for this job hunting tracker: read config.json and check if IDs are null. If they are, create a new Waypoint Memory project (pick whatever name you like), then create the 6 Kanban buckets listed in the README under "Board Structure", then create labels for the work location types (remote, hybrid, unknown) plus any additional labels described in the agent_instructions field of config.json. Write all discovered IDs back to config.json.

4. Verify the setup. Paste this prompt:

> Verify the setup: confirm config.json has no null IDs, list the project buckets to confirm all 6 exist, and list the labels to confirm they were created.

5. Customize `config.json`:
   - **`agent_instructions`**: Freeform text read by the agent on every session. Add local market context, label definitions, personal preferences, etc. Append your own instructions or replace the example text as needed.
   - **`labels`**: After setup, this maps label title → Waypoint label ID (e.g., `{"remote": 3}`). The agent uses label IDs for Waypoint API calls and label titles for the pipeline DB.
   - **`projects.personal`** (optional): If you want the agent to also manage personal tasks in a separate Waypoint project, create one and set its ID here.

After setup, the agent reads IDs from `config.json` directly — no repeated discovery queries needed.

## Waypoint Memory vs Vikunja

This project is a sibling to [Agentic MCP JobTracker](https://github.com/joao-paulo-santos/Agentic-MCP-JobTracker) which uses Vikunja. Key differences with Waypoint Memory:

- **No view ID needed** — bucket operations are simpler (no kanban view indirection)
- **Built-in activity logging** — Waypoint tracks task lifecycle events automatically
- **Sprints** — archive completed tasks as sprints for historical tracking
- **Contacts** — store recruiter/company contact information
- **Calendar & Events** — schedule interviews and appointments with recurrence support
- **Project logs** — append custom activity entries for audit trail

## Board Structure

### Buckets

Create buckets with these exact display names in Waypoint (with spaces and capitalization as shown). The config stores their IDs under snake_case keys:

| Bucket | Config key | Purpose | Who creates tasks |
|---|---|---|---|
| **Tasks** | `tasks` | Daily tasks and to-dos (CV improvements, scheduled interviews, appointments, etc.) | Both user and agent |
| **Applied** | `applied` | Job applications submitted. Title format: `$Company - $Role - $WorkLocation`. Description: brief job specs / tech stack. | Agent (primary) |
| **Interviewing** | `interviewing` | Applications that moved to the interview stage | Agent moves from Applied |
| **Rejected** | `rejected` | Rejected applications | User or agent (via stale script) |
| **Done** | `done` | Completed daily tasks only (applications never go here) | User or agent |
| **Offer Made** | `offer_made` | Successful interviews resulting in an offer. This is the terminal state — accepted offers are marked as done with a comment added, but stay in this bucket. | Agent moves from Interviewing |

### Flow

```
Tasks (daily action items) → Done
Applied → Interviewing → Offer Made (accepted → mark done, add comment)
    ↓           ↓
  Rejected    Rejected
```

**Important**: When an application moves to "Interviewing", a separate interview task is created in the "Tasks" bucket with the date/time as a due date. The application task stays in its pipeline bucket. All time-sensitive items (interviews, appointments, deadlines) live exclusively in "Tasks" — this is the daily actionable view. The pipeline buckets (Applied, Interviewing, Offer Made, Rejected) serve as a log and can get stale between updates.

### Labels

Labels are user-defined. The agent creates them during setup and stores their IDs in `config.json`.

**Required — Work location** (every application must have one):
- **remote** — Fully remote
- **hybrid** — Mix of remote and office (include number of office days/week in the task description)
- **unknown** — Not mentioned in the posting. Update after the interview reveals the arrangement.

**Optional — define your own** in `agent_instructions` (e.g., company type, seniority, work arrangement). The funnel analytics in `pipeline.js` group by any label, so add whatever dimensions you want to track.

**Label storage**: Waypoint Memory uses numeric label IDs (stored in `config.json`), while the pipeline database stores human-readable label titles (e.g., `"consulting"`, `"remote"`). When creating a task, the agent uses the ID from config for the Waypoint API call and the title string for the pipeline DB. The config `labels` field maps title → ID (e.g., `{"remote": 3}`).

## Conventions

- **Task title format**: `$Company - $Role - $WorkLocation` (e.g., `Farfetch - Senior Backend Engineer - Remote`, `Xtedder - Flutter Developer - Unknown`). Use dashes as separators.
- **Task description**: Brief summary of job specs, tech stack, salary range if provided, and any relevant notes
- **Labels**: Always tag with at least one label — never leave untagged. Work location label is required on every application.
- **Source**: How the opportunity came to you — `inbound` (they found you), `applied` (you applied), `referral`, `job-board`, etc. Stored in pipeline DB.
- **Recruiter**: Name of the recruiter or contact person, if known. Stored in pipeline DB.
- **Priority**: 
  - **1 (Urgent)**: Hard deadline within 48h (interview tomorrow, document expires)
  - **2 (High)**: Action needed this week (interview this week, follow-up due)
  - **3 (Medium)**: In progress, no immediate pressure (pending application, CV update)
  - **4 (Low)**: No urgency (cold application, nice-to-have improvement)
- **Due dates**: Set for interviews, deadlines, and follow-ups
- **Contacts**: Use `waypoint_create_contact` to store recruiter/company info. Link contacts to tasks in descriptions.
- **Calendar**: Use `waypoint_create_event` for interviews and appointments. Check `waypoint_get_calendar` for upcoming events.

## Agent Responsibilities

The agent reads `config.json` on startup. If IDs are `null`, it runs the first-time setup (see above). If IDs are present, it uses them directly. It also reads `agent_instructions` for any custom rules.

1. **New application**: Create a task in the "Applied" bucket with proper title format, description, and labels. Log in pipeline DB via `addApplication()`. Optionally create a contact for the recruiter via `waypoint_create_contact`.
2. **Interview scheduled**: 
   1. Find the existing application task by company name (use `listApplications()` to search, or look up by task_id if known)
   2. Move the application task to the "Interviewing" bucket via `waypoint_move_task`
   3. Create a new separate task in the "Tasks" bucket with the interview details and date/time as due date
   4. Create a calendar event for the interview via `waypoint_create_event`
   5. Call `transition()` to log the move in the pipeline DB
3. **Rejection**: Move to "Rejected", log via `transition()`.
4. **Offer received**: Move to "Offer Made", log via `transition()`.
5. **Offer accepted**: Mark the task as done (done flag, not the bucket), add a comment to the task noting the acceptance. Do NOT move to "Done" bucket — it stays in "Offer Made".
6. **Completed daily task**: Move to "Done" bucket or mark as done.
7. **Daily task instructions** (CV updates, appointments, etc.): Create tasks in "Tasks" bucket. Use `waypoint_create_event` for time-sensitive items.
8. **Work location update**: After an interview reveals the work arrangement, update the task's labels (remove "unknown", add "remote" or "hybrid"), update the title to reflect the new work location, and note office days in the description if hybrid.
9. **Data hygiene**: On every application interaction, check the task has labels, a proper title format, and a description. If any are missing, fix them silently (add labels, correct the title format, add a description from what you know about the role).
10. **Log every state transition**: Record every bucket move in `pipeline.db` via `pipeline.js`. This is the source of truth for funnel analytics.
11. **Provide pipeline updates**: When asked, summarize status and conversion rates using `getStats()` and `getFunnel()`.
12. **Stale application cleanup** (future): Auto-move tasks from "Applied" to "Rejected" after ~60 days with no response.
13. **Error handling**: If a Waypoint API call fails, retry once. If it fails again, inform the user with the error details. If the pipeline DB and Waypoint get out of sync (e.g., a task exists in DB but not in Waypoint), the pipeline DB is the source of truth for analytics — do not delete DB records. If a duplicate task is suspected, check `listApplications()` by company name before creating.
14. **Project log**: Use `waypoint_append_project_log` to log significant events (offer accepted, rejection received, etc.) for the Waypoint activity trail.

## Analytics: pipeline.db (SQLite)

The Waypoint board is a visual workflow tool. For accurate analytics, all data lives in `pipeline.db` via `pipeline.js`. The database auto-creates its schema on first use.

### Schema

- **applications** — one row per application (task_id, company, role, source, recruiter, tech_stack, current_bucket)
- **application_labels** — many-to-many junction (task_id, label_title). An application can have any number of labels.
- **transitions** — one row per bucket change (task_id, from_bucket, to_bucket, notes, timestamp)

### pipeline.js API

```js
const p = require("./pipeline");

p.addApplication({ task_id, company, role, labels, source, recruiter, tech_stack });
p.transition({ task_id, from_bucket, to_bucket, notes });
p.getApplication(task_id);
p.listApplications({ label: "consulting", bucket: "Applied" });
p.getHistory(task_id);
p.getStats();     // counts per bucket
p.getFunnel();    // conversion rates grouped by each label
```

### CLI Commands

```bash
npm run stats     # bucket counts
npm run funnel    # conversion rates by label
npm run list      # all applications
```

### Funnel Metrics

- Applied → Interviewing rate (how strong your CV/filtering is)
- Interviewing → Offer Made rate (how strong your interview performance is)
- Breakdown by any label (compare consulting vs direct, remote vs hybrid, etc.)

## Gotchas

- Document any Waypoint Memory MCP issues found during usage — these need to be reported back for fixing.
- **Partial updates**: When updating a task, always pass all fields you want to preserve.
- **Label IDs are project-scoped**: Labels created in one project have different IDs than labels in another project with the same name.
