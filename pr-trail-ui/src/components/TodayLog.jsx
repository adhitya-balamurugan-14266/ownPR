import { useState, useEffect } from 'react';
import { createLog, fetchLogs, deleteLog, startLog } from '../api.js';
import ConfirmModal from './ConfirmModal.jsx';
import ExerciseTable from './ExerciseTable.jsx';
import PRBanner from './PRBanner.jsx';
import CloseLog from './CloseLog.jsx';
import StartSessionForm from './StartSessionForm.jsx';


function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function TodayLog() {
  const today = todayStr();

  const [todayLog, setTodayLog]       = useState(null);
  const [loading, setLoading]         = useState(true);
  const [prInfo, setPrInfo]           = useState(null);   // { exerciseName, prMetric }
  const [showClose, setShowClose]     = useState(false);
  const [closed, setClosed]           = useState(false);
  const [error, setError]             = useState('');
  const [deleting, setDeleting]       = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    fetchLogs()
      .then(logs => {
        const open = logs.find(l => l.log_date === today && !l.is_closed);
        setTodayLog(open || null);
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [today]);

  async function handleCreate(bodyPart, preworkoutTaken, preworkoutQty) {
    const log = await createLog(today, bodyPart, preworkoutTaken, preworkoutQty);
    setTodayLog(log);
  }

  // Session created by Import Plan: choose the body part + preworkout now
  async function handleStart(bodyPart, preworkoutTaken, preworkoutQty) {
    const log = await startLog(todayLog.ROWID, bodyPart, preworkoutTaken, preworkoutQty);
    setTodayLog(prev => ({ ...prev, ...log }));
  }

  function handlePR(exerciseName, prMetric) {
    setPrInfo({ exerciseName, prMetric });
  }

  function handleClosed(updatedLog) {
    setClosed(true);
    setTodayLog(updatedLog);
    setShowClose(false);
  }

  async function handleDeleteLog() {
    setDeleting(true);
    try {
      await deleteLog(todayLog.ROWID);
      setTodayLog(null);
      setDeleting(false);
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  }

  if (loading) return <div className="loading">Loading…</div>;

  if (error) return <p className="empty" style={{ color: '#ff6b6b' }}>{error}</p>;

  if (closed) {
    return (
      <div className="summary">
        <h2>Session Closed ✓</h2>
        <p>Great workout! Log for {today} saved.</p>
        {todayLog && <p><strong>Body part:</strong> {todayLog.body_part}</p>}
      </div>
    );
  }

  if (!todayLog) {
    return (
      <div className="new-log">
        <h2>New Session</h2>
        <StartSessionForm onSubmit={handleCreate} />
      </div>
    );
  }

  const planned = todayLog.planned_exercises || [];

  if (!todayLog.body_part) {
    return (
      <div className="new-log">
        <h2>Today&apos;s Plan Is Loaded</h2>
        <StartSessionForm planned={planned} onSubmit={handleStart} />
        <button className="link-btn start-form-delete" onClick={() => setConfirmDelete(true)} disabled={deleting}>
          {deleting ? 'Deleting…' : 'Discard imported session'}
        </button>
        {confirmDelete && (
          <ConfirmModal
            title="Discard Session"
            message="Remove today's imported session? You can import the plan again later."
            onConfirm={() => { setConfirmDelete(false); handleDeleteLog(); }}
            onCancel={() => setConfirmDelete(false)}
          />
        )}
      </div>
    );
  }

  if (showClose) {
    return (
      <CloseLog
        logId={todayLog.ROWID}
        onClose={handleClosed}
        onCancel={() => setShowClose(false)}
      />
    );
  }

  return (
    <div className="today-session">
      {prInfo && (
        <PRBanner
          exerciseName={prInfo.exerciseName}
          prMetric={prInfo.prMetric}
          onDismiss={() => setPrInfo(null)}
        />
      )}

      <div className="session-header">
        <span className="session-date">{today}</span>
        <span className="session-body-part">{todayLog.body_part}</span>
      </div>

      <ExerciseTable logId={todayLog.ROWID} onPR={handlePR} plannedExercises={planned} />

      {confirmDelete && (
        <ConfirmModal
          title="Delete Session"
          message={"Delete today's entire session? All sets will be permanently removed."}
          onConfirm={() => { setConfirmDelete(false); handleDeleteLog(); }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
      <div className="log-action-row">
        <button className="close-log-btn" onClick={() => setShowClose(true)}>
          Close Today&apos;s Log
        </button>
        <button className="btn-icon btn-del delete-session-btn" onClick={() => setConfirmDelete(true)} disabled={deleting}>
          {deleting ? '…' : '🗑 Delete Session'}
        </button>
      </div>
    </div>
  );
}
