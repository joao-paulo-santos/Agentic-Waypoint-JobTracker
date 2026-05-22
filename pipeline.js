const { DatabaseSync } = require("node:sqlite");
const path = require("path");

const DB_PATH = path.join(__dirname, "pipeline.db");

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS applications (
    task_id INTEGER PRIMARY KEY,
    company TEXT NOT NULL,
    role TEXT NOT NULL,
    source TEXT DEFAULT '',
    recruiter TEXT DEFAULT '',
    tech_stack TEXT DEFAULT '',
    current_bucket TEXT NOT NULL DEFAULT 'Applied',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS application_labels (
    task_id INTEGER NOT NULL,
    label_title TEXT NOT NULL,
    PRIMARY KEY (task_id, label_title),
    FOREIGN KEY (task_id) REFERENCES applications(task_id)
  );

  CREATE TABLE IF NOT EXISTS transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    from_bucket TEXT,
    to_bucket TEXT NOT NULL,
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (task_id) REFERENCES applications(task_id)
  );

  CREATE INDEX IF NOT EXISTS idx_transitions_task_id ON transitions(task_id);
  CREATE INDEX IF NOT EXISTS idx_applications_current_bucket ON applications(current_bucket);
`;

let _db;
function db() {
  if (!_db) {
    _db = new DatabaseSync(DB_PATH);
    _db.exec(SCHEMA);
  }
  return _db;
}

function addApplication({ task_id, company, role, labels, source, recruiter, tech_stack }) {
  const d = db();
  d.prepare(
    `INSERT INTO applications (task_id, company, role, source, recruiter, tech_stack)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(task_id, company, role, source || "", recruiter || "", tech_stack || "");

  if (Array.isArray(labels) && labels.length > 0) {
    const stmt = d.prepare("INSERT OR IGNORE INTO application_labels (task_id, label_title) VALUES (?, ?)");
    for (const label of labels) {
      stmt.run(task_id, label);
    }
  }

  d.prepare(
    `INSERT INTO transitions (task_id, from_bucket, to_bucket, notes)
     VALUES (?, NULL, 'Applied', 'Application created')`
  ).run(task_id);

  return getApplication(task_id);
}

function transition({ task_id, from_bucket, to_bucket, notes }) {
  const d = db();
  d.prepare(
    `INSERT INTO transitions (task_id, from_bucket, to_bucket, notes)
     VALUES (?, ?, ?, ?)`
  ).run(task_id, from_bucket || null, to_bucket, notes || "");

  d.prepare(
    `UPDATE applications SET current_bucket = ?, updated_at = datetime('now') WHERE task_id = ?`
  ).run(to_bucket, task_id);

  return getApplication(task_id);
}

function getApplication(task_id) {
  const app = db().prepare("SELECT * FROM applications WHERE task_id = ?").get(task_id);
  if (app) {
    app.labels = db().prepare("SELECT label_title FROM application_labels WHERE task_id = ?").all(task_id).map(r => r.label_title);
  }
  return app;
}

function listApplications({ label, bucket } = {}) {
  let sql;
  const params = [];
  if (label) {
    sql = `
      SELECT DISTINCT a.task_id, a.company, a.role, a.current_bucket, a.created_at
      FROM applications a
      JOIN application_labels al ON a.task_id = al.task_id
      WHERE al.label_title = ?
    `;
    params.push(label);
    if (bucket) { sql += " AND a.current_bucket = ?"; params.push(bucket); }
  } else {
    sql = "SELECT task_id, company, role, current_bucket, created_at FROM applications WHERE 1=1";
    if (bucket) { sql += " AND current_bucket = ?"; params.push(bucket); }
  }
  sql += " ORDER BY created_at DESC";
  return db().prepare(sql).all(...params);
}

function getHistory(task_id) {
  return db().prepare(
    "SELECT id, from_bucket, to_bucket, notes, created_at FROM transitions WHERE task_id = ? ORDER BY created_at"
  ).all(task_id);
}

function getStats() {
  return db().prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN current_bucket = 'Applied' THEN 1 ELSE 0 END) as applied,
      SUM(CASE WHEN current_bucket = 'Interviewing' THEN 1 ELSE 0 END) as interviewing,
      SUM(CASE WHEN current_bucket = 'Offer Made' THEN 1 ELSE 0 END) as offer,
      SUM(CASE WHEN current_bucket = 'Rejected' THEN 1 ELSE 0 END) as rejected
    FROM applications
  `).get();
}

function getFunnel() {
  return db().prepare(`
    SELECT
      al.label_title as label,
      COUNT(DISTINCT a.task_id) as total_applied,
      SUM(CASE WHEN reached_interview THEN 1 ELSE 0 END) as total_interviewed,
      SUM(CASE WHEN reached_offer THEN 1 ELSE 0 END) as total_offers,
      ROUND(100.0 * SUM(CASE WHEN reached_interview THEN 1 ELSE 0 END) / COUNT(DISTINCT a.task_id), 1) as pct_applied_to_interview,
      ROUND(100.0 * SUM(CASE WHEN reached_offer THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN reached_interview THEN 1 ELSE 0 END), 0), 1) as pct_interview_to_offer
    FROM application_labels al
    JOIN (
      SELECT
        a.*,
        EXISTS(SELECT 1 FROM transitions t WHERE t.task_id = a.task_id AND t.to_bucket = 'Interviewing') as reached_interview,
        EXISTS(SELECT 1 FROM transitions t WHERE t.task_id = a.task_id AND t.to_bucket = 'Offer Made') as reached_offer
      FROM applications a
    ) a ON al.task_id = a.task_id
    GROUP BY al.label_title
  `).all();
}

module.exports = { addApplication, transition, getApplication, listApplications, getHistory, getStats, getFunnel };
