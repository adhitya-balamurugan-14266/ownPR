import { useEffect, useRef, useState } from 'react';
import { fetchPlan, importPlan } from '../api.js';
import { saveJson, todayLocalStr } from './DownloadMenu.jsx';
import PlanEditor from './PlanEditor.jsx';
import { WEEKDAYS, emptyPlan } from '../plan.js';

const JS_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function isEmptyPlan(plan) {
  return WEEKDAYS.every(d => !plan[d]?.rest && !(plan[d]?.exercises || []).length);
}

// Catalyst timestamps look like "2026-11-25 11:17:29:804"
function prettyUpdated(ts) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ts || '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

export default function PlanPage({ onGoToday }) {
  const [plan, setPlan]           = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState('');
  const [editing, setEditing]     = useState(false);
  const [importOpen, setImportOpen]   = useState(false);
  const [importing, setImporting]     = useState(false);
  const [importResult, setImportResult] = useState(null); // { count } | { error }
  const scrollerRef = useRef(null);
  const todayRef    = useRef(null);

  const todayName = JS_DAY_NAMES[new Date().getDay()];

  useEffect(() => {
    fetchPlan()
      .then(res => { setPlan(res.plan || emptyPlan()); setUpdatedAt(res.updated_at || null); })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  // Coming back to the app: pull the latest saved plan (e.g. saved on another device),
  // but never while the editor is open, so unsaved edits are not overwritten.
  useEffect(() => {
    if (editing) return;
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      fetchPlan()
        .then(res => { setPlan(res.plan || emptyPlan()); setUpdatedAt(res.updated_at || null); setError(''); })
        .catch(() => {}); // keep showing what we have; the first load already reports errors
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [editing]);

  // Bring today's column into view on narrow screens without scrolling the page
  useEffect(() => {
    const scroller = scrollerRef.current;
    const th = todayRef.current;
    if (!scroller || !th || scroller.scrollWidth <= scroller.clientWidth) return;
    scroller.scrollLeft = Math.max(0, th.offsetLeft - (scroller.clientWidth - th.offsetWidth) / 2);
  }, [plan]);

  function handleExport() {
    saveJson({
      exported_at: new Date().toISOString(),
      plan: WEEKDAYS.map(day => ({
        day,
        rest: !!plan[day].rest,
        exercises: plan[day].rest ? [] : [...plan[day].exercises]
      }))
    }, `hypertrophymax-plan-${todayLocalStr()}.json`);
  }

  async function handleImport(e) {
    e.stopPropagation();
    setImporting(true);
    setImportResult(null);
    try {
      const log = await importPlan(todayLocalStr(), todayName);
      setImportResult({ count: (log.planned_exercises || []).length });
    } catch (err) {
      setImportResult({ error: err.message });
    } finally {
      setImporting(false);
    }
  }

  function toggleImport() {
    setImportOpen(o => !o);
    setImportResult(null);
  }

  function handleSaved(res) {
    setPlan(res.plan);
    setUpdatedAt(res.updated_at || null);
    setEditing(false);
  }

  if (loading) return <div className="loading">Loading plan…</div>;
  if (error && !plan) return <p className="empty" style={{ color: '#ff6b6b' }}>Couldn't load your plan: {error}</p>;

  const empty = isEmptyPlan(plan);
  const updatedLabel = prettyUpdated(updatedAt);

  return (
    <div className="plan-page">
      <div className="plan-head">
        <div className="plan-title-row">
          <h2 className="plan-title">The Plan</h2>
          <div className="plan-actions">
            <button className="plan-edit-btn" onClick={() => setEditing(true)}>Edit Plan</button>
            <button className="pr-sync-btn" onClick={handleExport}>⬇ Export JSON</button>
          </div>
        </div>
        <p className="plan-sub">
          {empty
            ? 'No plan yet. Tap Edit Plan to build your week.'
            : `${updatedLabel ? `Updated ${updatedLabel}` : 'Your week at a glance'} · Tap today's gold column to import it into your workout`}
        </p>
      </div>

      <div className="plan-scroller" ref={scrollerRef}>
        <table className="plan-table">
          <thead>
            <tr>
              {WEEKDAYS.map(day => (
                <th
                  key={day}
                  ref={day === todayName ? todayRef : null}
                  className={day === todayName ? 'plan-today plan-today-click' : ''}
                  onClick={day === todayName ? toggleImport : undefined}
                >
                  <span>{day}</span>
                  {day === todayName && <span className="plan-today-tag">TODAY</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {WEEKDAYS.map(day => {
                const d = plan[day];
                const isToday = day === todayName;
                const importable = !d.rest && d.exercises.length > 0;
                return (
                  <td
                    key={day}
                    className={isToday ? 'plan-today plan-today-click' : ''}
                    onClick={isToday ? toggleImport : undefined}
                    title={isToday ? 'Tap to import today\'s plan' : undefined}
                  >
                    {d.rest
                      ? <span className="plan-rest">REST DAY</span>
                      : d.exercises.length
                        ? <ol className="plan-list">{d.exercises.map(x => <li key={x}>{x}</li>)}</ol>
                        : <span className="plan-none">—</span>}

                    {isToday && importOpen && (
                      <div className="plan-import" onClick={e => e.stopPropagation()}>
                        {!importable ? (
                          <p className="plan-import-note">Nothing to import today</p>
                        ) : importResult?.count !== undefined ? (
                          <>
                            <p className="plan-import-ok">✓ {importResult.count} exercise{importResult.count === 1 ? '' : 's'} loaded into today&apos;s workout</p>
                            {onGoToday && (
                              <button className="plan-import-go" onClick={onGoToday}>Go to Power Through Now →</button>
                            )}
                          </>
                        ) : (
                          <>
                            <button className="plan-import-btn" onClick={handleImport} disabled={importing}>
                              {importing ? 'Importing…' : 'Import Plan'}
                            </button>
                            {importResult?.error && <p className="plan-import-err">{importResult.error}</p>}
                          </>
                        )}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>

      {editing && (
        <PlanEditor
          initialPlan={plan}
          onCancel={() => setEditing(false)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
