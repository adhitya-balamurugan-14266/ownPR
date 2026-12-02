'use strict';
const catalyst = require('zcatalyst-sdk-node');

function sendJson(res, statusCode, data) {
  // no-store: never let the browser or the Slate edge replay an old reply (e.g. an empty plan)
  res.writeHead(statusCode, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function getBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (req.body && typeof req.body === 'string') {
      try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); }
    }
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function boolVal(val) {
  return val === 'true' || val === true;
}

function flatRow(row, tableName) {
  return row[tableName] || row;
}

// ── Weekly plan ──────────────────────────────────────────────────────────────
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const PLAN_MAX_EXERCISES = 30;
const PLAN_MAX_NAME_LEN = 80;
const PLAN_MAX_STORED_LEN = 10000; // WeeklyPlan.plan is a text column capped at 10,000 chars

function emptyPlan() {
  return Object.fromEntries(WEEKDAYS.map(d => [d, { rest: false, exercises: [] }]));
}

// Returns { plan } with a cleaned plan, or { error } describing what's wrong
function normalizePlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'plan must be an object keyed by weekday' };
  const keys = Object.keys(input);
  const extra = keys.filter(k => !WEEKDAYS.includes(k));
  if (extra.length) return { error: `Unknown day(s): ${extra.join(', ')}` };
  const plan = {};
  for (const day of WEEKDAYS) {
    const d = input[day] || {};
    if (typeof d !== 'object' || Array.isArray(d)) return { error: `${day} must be an object` };
    const rest = d.rest === true;
    if (d.exercises !== undefined && !Array.isArray(d.exercises)) return { error: `${day}.exercises must be a list` };
    const seen = new Set();
    const exercises = [];
    for (const raw of d.exercises || []) {
      if (typeof raw !== 'string') return { error: `${day} has an exercise that isn't text` };
      const name = raw.trim();
      if (!name) continue;
      if (name.length > PLAN_MAX_NAME_LEN) return { error: `"${name.slice(0, 20)}…" is longer than ${PLAN_MAX_NAME_LEN} characters` };
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      exercises.push(name);
    }
    if (exercises.length > PLAN_MAX_EXERCISES) return { error: `${day} has more than ${PLAN_MAX_EXERCISES} exercises` };
    plan[day] = { rest, exercises: rest ? [] : exercises };
  }
  if (JSON.stringify(plan).length > PLAN_MAX_STORED_LEN) return { error: 'The plan is too long to save. Remove a few exercises and try again.' };
  return { plan };
}

function parseStoredPlan(text) {
  try {
    const { plan } = normalizePlan(JSON.parse(text));
    return plan || emptyPlan();
  } catch {
    return emptyPlan();
  }
}

// ── Imported plan on a session (WorkoutLog.planned_exercises, JSON array) ────
function parsePlanned(text) {
  if (Array.isArray(text)) return text.filter(x => typeof x === 'string' && x.trim());
  try {
    const arr = JSON.parse(text || '[]');
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

// Union of two name lists, keeping order and dropping case-insensitive duplicates
function mergePlanned(existing, incoming) {
  const seen = new Set();
  const out = [];
  for (const n of [...existing, ...incoming]) {
    const key = n.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(n.trim());
  }
  return out;
}

function shapeLog(row) {
  return {
    ...row,
    body_part:         row.body_part || '',
    preworkout_taken:  boolVal(row.preworkout_taken),
    bcaa_taken:        boolVal(row.bcaa_taken),
    is_closed:         boolVal(row.is_closed),
    planned_exercises: parsePlanned(row.planned_exercises)
  };
}

const LOG_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Exercises where LESS weight means MORE strength (assisted machines)
const INVERTED_WEIGHT_EXERCISES = new Set(['Assisted Dips', 'Assisted Pullups']);

function aggregateWeight(entries, inverted) {
  const weights = entries.map(e => parseFloat(e.weight)).filter(w => !isNaN(w));
  if (weights.length === 0) return inverted ? Infinity : 0;
  return inverted ? Math.min(...weights) : Math.max(...weights);
}

function isWeightImprovement(curr, hist, inverted) {
  return inverted ? curr < hist : curr > hist;
}

async function fetchAll(zcql, baseQuery, tableName) {
  const rows = [];
  let offset = 0;
  const pageSize = 200;
  // Paging without a stable order can repeat or skip rows across pages
  const query = /order by/i.test(baseQuery) ? `${baseQuery}, ROWID ASC` : `${baseQuery} ORDER BY ROWID ASC`;
  while (true) {
    const result = await zcql.executeZCQLQuery(`${query} LIMIT ${offset}, ${pageSize}`);
    const page = result.map(r => r[tableName]).filter(Boolean);
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return rows;
}

async function resolveUser(req) {
  try {
    const user = await catalyst.initialize(req).userManagement().getCurrentUser();
    if (user && /^\d+$/.test(String(user.user_id))) {
      return { user_id: String(user.user_id), email_id: user.email_id };
    }
  } catch (err) {
    console.log('getCurrentUser failed:', err.message);
  }
  console.log('Unauthenticated request; x-zc headers present:',
    Object.keys(req.headers).filter(k => k.startsWith('x-zc')).join(','),
    'user-type:', req.headers['x-zc-user-type']);
  return null;
}

async function ownsRow(zcql, table, rowId, uid) {
  const rows = await zcql.executeZCQLQuery(
    `SELECT ROWID FROM ${table} WHERE ROWID = '${rowId}' AND owner_id = '${uid}'`
  );
  return rows.length > 0;
}

async function registerExercise(zcql, datastore, name, uid) {
  try {
    const safe = name.replace(/'/g, "''");
    const rows = await zcql.executeZCQLQuery(
      `SELECT ROWID FROM ExerciseLibrary WHERE name = '${safe}' AND owner_id = '${uid}'`
    );
    if (rows.length === 0) await datastore.table('ExerciseLibrary').insertRow({ name, owner_id: uid });
  } catch (err) {
    console.error('ExerciseLibrary register error:', err.message);
  }
}

async function checkPR(zcql, datastore, exerciseName, logId, uid) {
  const safeName = exerciseName.replace(/'/g, "''");
  const inverted = INVERTED_WEIGHT_EXERCISES.has(exerciseName);

  const closedLogs = await fetchAll(
    zcql,
    `SELECT ROWID FROM WorkoutLog WHERE is_closed = 'true' AND owner_id = '${uid}'`,
    'WorkoutLog'
  );
  const closedIds = new Set(closedLogs.map(r => String(r.ROWID)));

  if (closedIds.size === 0) return { pr_hit: false, pr_metric: null };

  const allEntries = await fetchAll(
    zcql,
    `SELECT * FROM ExerciseEntry WHERE exercise_name = '${safeName}' AND owner_id = '${uid}'`,
    'ExerciseEntry'
  );
  const pastEntries = allEntries
    .filter(e => String(e.log_id) !== String(logId) && closedIds.has(String(e.log_id)));

  if (pastEntries.length === 0) return { pr_hit: false, pr_metric: null };

  const pastBySession = {};
  for (const e of pastEntries) {
    const lid = String(e.log_id);
    if (!pastBySession[lid]) pastBySession[lid] = [];
    pastBySession[lid].push(e);
  }

  let histBestWeight = inverted ? Infinity : 0, histBestReps = 0, histBestSets = 0;
  for (const entries of Object.values(pastBySession)) {
    const maxW = aggregateWeight(entries, inverted);
    const maxR = Math.max(...entries.map(e => parseInt(e.reps) || 0));
    const setCount = entries.length;
    if (isWeightImprovement(maxW, histBestWeight, inverted)) histBestWeight = maxW;
    if (maxR > histBestReps)   histBestReps   = maxR;
    if (setCount > histBestSets) histBestSets  = setCount;
  }

  const currRows = await zcql.executeZCQLQuery(
    `SELECT * FROM ExerciseEntry WHERE log_id = '${logId}' AND exercise_name = '${safeName}' AND owner_id = '${uid}' LIMIT 0, 300`
  );
  const currEntries = currRows.map(r => r.ExerciseEntry).filter(Boolean);
  if (currEntries.length === 0) return { pr_hit: false, pr_metric: null };

  const currWeight = aggregateWeight(currEntries, inverted);
  const currReps   = Math.max(...currEntries.map(e => parseInt(e.reps) || 0));
  const currSets   = currEntries.length;

  // Collect ALL PRs hit in this set (can be multiple)
  const prs = [];
  if (isWeightImprovement(currWeight, histBestWeight, inverted)) prs.push({ metric: 'weight', previous_best: histBestWeight, new_best: currWeight });
  if (currReps   > histBestReps)   prs.push({ metric: 'reps',   previous_best: histBestReps,   new_best: currReps });
  if (currSets   > histBestSets)   prs.push({ metric: 'sets',   previous_best: histBestSets,   new_best: currSets });

  if (prs.length === 0) return { pr_hit: false, pr_metric: null };

  // Persist each PR to PRRecord table (deduplicate: skip if same log+exercise+metric exists)
  for (const pr of prs) {
    try {
      await datastore.table('PRRecord').insertRow({
        log_id:        logId,
        exercise_name: exerciseName,
        metric:        pr.metric,
        previous_best: pr.previous_best,
        new_best:      pr.new_best,
        owner_id:      uid
      });
    } catch (e) {
      // Non-fatal: log but continue
      console.error('PRRecord insert error:', e.message);
    }
  }

  return { pr_hit: true, pr_metric: prs[0].metric, previous_best: prs[0].previous_best, new_best: prs[0].new_best };
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  if (/^http:\/\/localhost(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }

  try {
    const adminApp = catalyst.initialize(req, { scope: 'admin' });
    const datastore = adminApp.datastore();
    const zcql = adminApp.zcql();

    const parsedUrl = new URL(req.url, `https://${req.headers.host}`);
    const path = parsedUrl.pathname;
    const method = req.method;

    const user = await resolveUser(req);
    if (!user) return sendJson(res, 401, { error: 'Not signed in' });
    const uid = user.user_id;

    // GET /whoami
    if (method === 'GET' && path.endsWith('/whoami')) {
      return sendJson(res, 200, user);
    }

    // POST /log
    if (method === 'POST' && path.endsWith('/log')) {
      const body = await getBody(req);
      const { log_date, body_part, preworkout_taken, preworkout_qty } = body;
      const inserted = await datastore.table('WorkoutLog').insertRow({
        log_date,
        body_part,
        preworkout_taken: preworkout_taken ? 'true' : 'false',
        preworkout_qty:   preworkout_qty || 0,
        bcaa_taken:       'false',
        bcaa_qty:         0,
        is_closed:        'false',
        owner_id:         uid
      });
      const row = flatRow(inserted, 'WorkoutLog');
      return sendJson(res, 201, {
        ...row,
        preworkout_taken: boolVal(row.preworkout_taken),
        bcaa_taken:       boolVal(row.bcaa_taken),
        is_closed:        boolVal(row.is_closed)
      });
    }

    // POST /entry
    if (method === 'POST' && path.endsWith('/entry')) {
      const body = await getBody(req);
      const { log_id, exercise_name, set_number, reps, weight } = body;
      if (!/^\d+$/.test(String(log_id)) || !(await ownsRow(zcql, 'WorkoutLog', log_id, uid))) {
        return sendJson(res, 404, { error: 'Log not found' });
      }
      const inserted = await datastore.table('ExerciseEntry').insertRow({
        log_id,
        exercise_name,
        set_number,
        reps,
        weight,
        owner_id: uid
      });
      const entry = flatRow(inserted, 'ExerciseEntry');
      await registerExercise(zcql, datastore, exercise_name, uid);
      const { pr_hit, pr_metric, previous_best, new_best } = await checkPR(zcql, datastore, exercise_name, log_id, uid);
      return sendJson(res, 201, { entry, pr_hit, pr_metric, previous_best, new_best });
    }

    // GET /logs
    if (method === 'GET' && path.endsWith('/logs')) {
      const result = await zcql.executeZCQLQuery(
        `SELECT * FROM WorkoutLog WHERE owner_id = '${uid}' ORDER BY log_date DESC LIMIT 0, 300`
      );
      const rows = result.map(r => r.WorkoutLog).filter(Boolean).map(shapeLog);
      return sendJson(res, 200, rows);
    }

    // GET /log/:id/entries
    const entriesMatch = path.match(/\/log\/(\d+)\/entries$/);
    if (method === 'GET' && entriesMatch) {
      const logId = entriesMatch[1];
      const result = await zcql.executeZCQLQuery(
        `SELECT * FROM ExerciseEntry WHERE log_id = '${logId}' AND owner_id = '${uid}' ORDER BY ROWID ASC LIMIT 0, 300`
      );
      const entries = result.map(r => r.ExerciseEntry).filter(Boolean);
      return sendJson(res, 200, entries);
    }

    // POST /log/import-plan  (load a weekday's planned exercises into that date's session)
    if (method === 'POST' && path.endsWith('/log/import-plan')) {
      const { log_date, day } = await getBody(req);
      if (!LOG_DATE_RE.test(String(log_date || ''))) return sendJson(res, 400, { error: 'log_date must be YYYY-MM-DD' });
      if (!WEEKDAYS.includes(day)) return sendJson(res, 400, { error: 'day must be a weekday name' });

      const planRows = await zcql.executeZCQLQuery(`SELECT * FROM WeeklyPlan WHERE owner_id = '${uid}' LIMIT 0, 1`);
      const planRow = planRows.map(r => r.WeeklyPlan).filter(Boolean)[0];
      const dayPlan = (planRow ? parseStoredPlan(planRow.plan) : emptyPlan())[day];
      if (dayPlan.rest || !dayPlan.exercises.length) return sendJson(res, 400, { error: `Nothing planned for ${day}` });

      const logRows = await zcql.executeZCQLQuery(
        `SELECT * FROM WorkoutLog WHERE owner_id = '${uid}' AND log_date = '${log_date}' LIMIT 0, 50`
      );
      const logs = logRows.map(r => r.WorkoutLog).filter(Boolean);
      const open = logs.find(l => !boolVal(l.is_closed));
      if (!open && logs.length) return sendJson(res, 409, { error: "Today's session is already closed" });

      let saved;
      if (open) {
        const merged = mergePlanned(parsePlanned(open.planned_exercises), dayPlan.exercises);
        saved = await datastore.table('WorkoutLog').updateRow({ ROWID: open.ROWID, planned_exercises: JSON.stringify(merged) });
        saved = { ...open, ...flatRow(saved, 'WorkoutLog') };
      } else {
        saved = flatRow(await datastore.table('WorkoutLog').insertRow({
          log_date,
          body_part:         '',
          preworkout_taken:  'false',
          preworkout_qty:    0,
          bcaa_taken:        'false',
          bcaa_qty:          0,
          is_closed:         'false',
          owner_id:          uid,
          planned_exercises: JSON.stringify(mergePlanned([], dayPlan.exercises))
        }), 'WorkoutLog');
      }
      return sendJson(res, open ? 200 : 201, shapeLog(saved));
    }

    // PUT /log/:id/start  (choose body part + preworkout for a session created by Import Plan)
    const startMatch = path.match(/\/log\/(\d+)\/start$/);
    if (method === 'PUT' && startMatch) {
      const logId = startMatch[1];
      if (!(await ownsRow(zcql, 'WorkoutLog', logId, uid))) return sendJson(res, 404, { error: 'Log not found' });
      const { body_part, preworkout_taken, preworkout_qty } = await getBody(req);
      const bp = String(body_part || '').trim();
      if (!bp) return sendJson(res, 400, { error: 'Select a body part' });
      const updated = await datastore.table('WorkoutLog').updateRow({
        ROWID:            logId,
        body_part:        bp,
        preworkout_taken: preworkout_taken ? 'true' : 'false',
        preworkout_qty:   preworkout_taken ? (Number(preworkout_qty) || 0) : 0
      });
      return sendJson(res, 200, shapeLog(flatRow(updated, 'WorkoutLog')));
    }

    // PUT /log/:id/close
    const closeMatch = path.match(/\/log\/(\d+)\/close$/);
    if (method === 'PUT' && closeMatch) {
      const logId = closeMatch[1];
      if (!(await ownsRow(zcql, 'WorkoutLog', logId, uid))) return sendJson(res, 404, { error: 'Log not found' });
      const body = await getBody(req);
      const { bcaa_taken, bcaa_qty } = body;
      const updated = await datastore.table('WorkoutLog').updateRow({
        ROWID:      logId,
        bcaa_taken: bcaa_taken ? 'true' : 'false',
        bcaa_qty:   bcaa_qty || 0,
        is_closed:  'true'
      });
      const row = flatRow(updated, 'WorkoutLog');
      return sendJson(res, 200, {
        ...row,
        preworkout_taken: boolVal(row.preworkout_taken),
        bcaa_taken:       boolVal(row.bcaa_taken),
        is_closed:        boolVal(row.is_closed)
      });
    }

    // GET /exercises  (alphabetical list from ExerciseLibrary)
    if (method === 'GET' && path.endsWith('/exercises')) {
      const result = await zcql.executeZCQLQuery(
        `SELECT * FROM ExerciseLibrary WHERE owner_id = '${uid}' ORDER BY name ASC LIMIT 0, 300`
      );
      const names = [...new Set(result.map(r => r.ExerciseLibrary?.name).filter(Boolean))];
      return sendJson(res, 200, names);
    }

    // PUT /entry/:id  (edit a single set)
    const editEntryMatch = path.match(/\/entry\/(\d+)$/);
    if (method === 'PUT' && editEntryMatch) {
      const entryId = editEntryMatch[1];
      if (!(await ownsRow(zcql, 'ExerciseEntry', entryId, uid))) return sendJson(res, 404, { error: 'Set not found' });
      const body = await getBody(req);
      const { exercise_name, set_number, reps, weight } = body;
      const updated = await datastore.table('ExerciseEntry').updateRow({
        ROWID:         entryId,
        exercise_name,
        set_number,
        reps,
        weight
      });
      if (exercise_name) await registerExercise(zcql, datastore, exercise_name, uid);
      return sendJson(res, 200, flatRow(updated, 'ExerciseEntry'));
    }

    // DELETE /entry/:id  (delete a single set)
    const deleteEntryMatch = path.match(/\/entry\/(\d+)$/);
    if (method === 'DELETE' && deleteEntryMatch) {
      const entryId = deleteEntryMatch[1];
      if (!(await ownsRow(zcql, 'ExerciseEntry', entryId, uid))) return sendJson(res, 404, { error: 'Set not found' });
      await datastore.table('ExerciseEntry').deleteRow(entryId);
      return sendJson(res, 200, { deleted: true });
    }

    // POST /backfill-prs  (one-time: compute PRs for all historical sessions)
    if (method === 'POST' && path.endsWith('/backfill-prs')) {
      // Fetch all closed logs in chronological order (paginated)
      const closedLogs = await fetchAll(
        zcql,
        `SELECT * FROM WorkoutLog WHERE is_closed = 'true' AND owner_id = '${uid}' ORDER BY log_date ASC`,
        'WorkoutLog'
      );

      // Fetch all entries (paginated)
      const allEntries = await fetchAll(zcql, `SELECT * FROM ExerciseEntry WHERE owner_id = '${uid}'`, 'ExerciseEntry');
      const entriesByLog = {};
      for (const e of allEntries) {
        const key = String(e.log_id);
        if (!entriesByLog[key]) entriesByLog[key] = [];
        entriesByLog[key].push(e);
      }

      // Clear existing PR records to avoid duplicates (paginated)
      const oldPrs = await fetchAll(zcql, `SELECT * FROM PRRecord WHERE owner_id = '${uid}'`, 'PRRecord');
      for (const p of oldPrs) {
        await datastore.table('PRRecord').deleteRow(p.ROWID);
      }

      // Walk sessions chronologically, tracking running bests per exercise
      const runningBests = {};
      let prCount = 0;

      for (const log of closedLogs) {
        const logId = String(log.ROWID);
        const entries = entriesByLog[logId] || [];

        const byExercise = {};
        for (const e of entries) {
          if (!byExercise[e.exercise_name]) byExercise[e.exercise_name] = [];
          byExercise[e.exercise_name].push(e);
        }

        for (const [name, exEntries] of Object.entries(byExercise)) {
          const inverted = INVERTED_WEIGHT_EXERCISES.has(name);
          const maxW = aggregateWeight(exEntries, inverted);
          const maxR = Math.max(...exEntries.map(e => parseInt(e.reps) || 0));
          const sets = exEntries.length;
          const prev = runningBests[name];

          if (!prev) {
            // First-ever session for this exercise — no PR to record
            runningBests[name] = { weight: maxW, reps: maxR, sets };
            continue;
          }

          if (isWeightImprovement(maxW, prev.weight, inverted)) {
            await datastore.table('PRRecord').insertRow({ log_id: logId, exercise_name: name, metric: 'weight', previous_best: prev.weight, new_best: maxW, owner_id: uid });
            prev.weight = maxW;
            prCount++;
          }
          if (maxR > prev.reps) {
            await datastore.table('PRRecord').insertRow({ log_id: logId, exercise_name: name, metric: 'reps',   previous_best: prev.reps,   new_best: maxR, owner_id: uid });
            prev.reps = maxR;
            prCount++;
          }
          if (sets > prev.sets) {
            await datastore.table('PRRecord').insertRow({ log_id: logId, exercise_name: name, metric: 'sets',   previous_best: prev.sets,   new_best: sets, owner_id: uid });
            prev.sets = sets;
            prCount++;
          }
        }
      }

      return sendJson(res, 200, { backfilled: prCount });
    }

    // GET /prs  (all PR records, enriched with log_date for reliable client-side matching)
    if (method === 'GET' && path.endsWith('/prs')) {
      const prs  = await fetchAll(zcql, `SELECT * FROM PRRecord WHERE owner_id = '${uid}'`, 'PRRecord');
      const logs = await fetchAll(zcql, `SELECT * FROM WorkoutLog WHERE owner_id = '${uid}'`, 'WorkoutLog');
      const logDateById = {};
      for (const l of logs) {
        logDateById[String(l.ROWID)] = l.log_date;
      }
      const enriched = prs.map(pr => ({
        ...pr,
        log_date: logDateById[String(pr.log_id)] || null
      }));
      return sendJson(res, 200, enriched);
    }

    // GET /current-prs  (one row per exercise: current standing best weight/reps/sets)
    if (method === 'GET' && path.endsWith('/current-prs')) {
      const allEntries = await fetchAll(zcql, `SELECT * FROM ExerciseEntry WHERE owner_id = '${uid}'`, 'ExerciseEntry');
      const entriesByLog = {};
      for (const e of allEntries) {
        const key = String(e.log_id);
        if (!entriesByLog[key]) entriesByLog[key] = [];
        entriesByLog[key].push(e);
      }

      const bestByExercise = {};
      for (const entries of Object.values(entriesByLog)) {
        const byExercise = {};
        for (const e of entries) {
          if (!byExercise[e.exercise_name]) byExercise[e.exercise_name] = [];
          byExercise[e.exercise_name].push(e);
        }
        for (const [name, exEntries] of Object.entries(byExercise)) {
          const inverted = INVERTED_WEIGHT_EXERCISES.has(name);
          const sessionWeight = aggregateWeight(exEntries, inverted);
          const sessionReps   = Math.max(...exEntries.map(e => parseInt(e.reps) || 0));
          const sessionSets   = exEntries.length;
          const prev = bestByExercise[name];
          if (!prev) {
            bestByExercise[name] = { exercise_name: name, weight: sessionWeight, reps: sessionReps, sets: sessionSets };
            continue;
          }
          if (isWeightImprovement(sessionWeight, prev.weight, inverted)) prev.weight = sessionWeight;
          if (sessionReps > prev.reps) prev.reps = sessionReps;
          if (sessionSets > prev.sets) prev.sets = sessionSets;
        }
      }

      const currentPRs = Object.values(bestByExercise).sort((a, b) => a.exercise_name.localeCompare(b.exercise_name));
      return sendJson(res, 200, currentPRs);
    }

    // GET /export  (full data export: all logs with nested entries, plus all PR records)
    if (method === 'GET' && path.endsWith('/export')) {
      const [logs, entries, prs] = await Promise.all([
        fetchAll(zcql, `SELECT * FROM WorkoutLog WHERE owner_id = '${uid}'`, 'WorkoutLog'),
        fetchAll(zcql, `SELECT * FROM ExerciseEntry WHERE owner_id = '${uid}'`, 'ExerciseEntry'),
        fetchAll(zcql, `SELECT * FROM PRRecord WHERE owner_id = '${uid}'`, 'PRRecord')
      ]);

      const entriesByLog = {};
      for (const e of entries) {
        const key = String(e.log_id);
        if (!entriesByLog[key]) entriesByLog[key] = [];
        entriesByLog[key].push(e);
      }

      const logDateById = {};
      const exportedLogs = logs.map(l => {
        logDateById[String(l.ROWID)] = l.log_date;
        return {
          ...l,
          preworkout_taken: boolVal(l.preworkout_taken),
          bcaa_taken:       boolVal(l.bcaa_taken),
          is_closed:        boolVal(l.is_closed),
          planned_exercises: parsePlanned(l.planned_exercises),
          entries:          entriesByLog[String(l.ROWID)] || []
        };
      });

      const exportedPrs = prs.map(pr => ({
        ...pr,
        log_date: logDateById[String(pr.log_id)] || null
      }));

      return sendJson(res, 200, {
        exported_at: new Date().toISOString(),
        logs: exportedLogs,
        prs: exportedPrs
      });
    }

    // GET /plan  (the user's weekly plan; empty week if none saved yet)
    if (method === 'GET' && path.endsWith('/plan')) {
      const rows = await zcql.executeZCQLQuery(
        `SELECT * FROM WeeklyPlan WHERE owner_id = '${uid}' LIMIT 0, 1`
      );
      const row = rows.map(r => r.WeeklyPlan).filter(Boolean)[0];
      return sendJson(res, 200, row
        ? { plan: parseStoredPlan(row.plan), updated_at: row.MODIFIEDTIME || row.CREATEDTIME || null }
        : { plan: emptyPlan(), updated_at: null });
    }

    // PUT /plan  (replace the user's weekly plan)
    if (method === 'PUT' && path.endsWith('/plan')) {
      const body = await getBody(req);
      const { plan, error } = normalizePlan(body.plan);
      if (error) return sendJson(res, 400, { error });
      const rows = await zcql.executeZCQLQuery(
        `SELECT ROWID FROM WeeklyPlan WHERE owner_id = '${uid}' LIMIT 0, 1`
      );
      const existing = rows.map(r => r.WeeklyPlan).filter(Boolean)[0];
      const saved = existing
        ? await datastore.table('WeeklyPlan').updateRow({ ROWID: existing.ROWID, plan: JSON.stringify(plan) })
        : await datastore.table('WeeklyPlan').insertRow({ owner_id: uid, plan: JSON.stringify(plan) });
      const row = flatRow(saved, 'WeeklyPlan');
      return sendJson(res, 200, { plan, updated_at: row.MODIFIEDTIME || row.CREATEDTIME || null });
    }

    // DELETE /log/:id
    const deleteMatch = path.match(/\/log\/(\d+)$/);
    if (method === 'DELETE' && deleteMatch) {
      const logId = deleteMatch[1];
      if (!(await ownsRow(zcql, 'WorkoutLog', logId, uid))) return sendJson(res, 404, { error: 'Log not found' });
      const entryRows = await zcql.executeZCQLQuery(
        `SELECT * FROM ExerciseEntry WHERE log_id = '${logId}' AND owner_id = '${uid}' LIMIT 0, 300`
      );
      const entries = entryRows.map(r => r.ExerciseEntry).filter(Boolean);
      for (const e of entries) {
        await datastore.table('ExerciseEntry').deleteRow(e.ROWID);
      }
      // Also delete PR records for this log (best-effort — never block the log deletion)
      try {
        const prRows = await zcql.executeZCQLQuery(
          `SELECT * FROM PRRecord WHERE log_id = '${logId}' AND owner_id = '${uid}' LIMIT 0, 300`
        );
        const prs = prRows.map(r => r.PRRecord).filter(Boolean);
        for (const p of prs) {
          await datastore.table('PRRecord').deleteRow(p.ROWID);
        }
      } catch { /* PR records may not exist for this log — continue */ }
      await datastore.table('WorkoutLog').deleteRow(logId);
      return sendJson(res, 200, { deleted: true });
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('pr_trail_api error:', err.message);
    sendJson(res, 500, { error: err.message });
  }
};
