import { useEffect, useRef, useState } from 'react';
import { fetchExercises, savePlan } from '../api.js';
import ConfirmModal from './ConfirmModal.jsx';
import { WEEKDAYS } from '../plan.js';

const REVIEW = WEEKDAYS.length; // step index after Sunday
const MAX_NAME = 80;
const MAX_PER_DAY = 30;

function clonePlan(plan) {
  return Object.fromEntries(WEEKDAYS.map(d => [d, { rest: !!plan[d]?.rest, exercises: [...(plan[d]?.exercises || [])] }]));
}

export default function PlanEditor({ initialPlan, onCancel, onSaved }) {
  const [initial]               = useState(() => clonePlan(initialPlan));
  const [draft, setDraft]       = useState(() => clonePlan(initialPlan));
  const [step, setStep]         = useState(0);
  const [name, setName]         = useState('');
  const [inputMsg, setInputMsg] = useState('');
  const [options, setOptions]   = useState([]);
  const [undo, setUndo]         = useState(null); // { day, exercises } after REST DAY
  const [saving, setSaving]     = useState(false);
  const [saveError, setSaveError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => { fetchExercises().then(setOptions).catch(() => setOptions([])); }, []);
  useEffect(() => { setName(''); setInputMsg(''); if (step < REVIEW) inputRef.current?.focus(); }, [step]);

  const day = WEEKDAYS[step];
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  function updateDay(d, fn) {
    setDraft(prev => ({ ...prev, [d]: fn(prev[d]) }));
  }

  function addExercise(e) {
    e?.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (n.length > MAX_NAME) { setInputMsg(`Keep names under ${MAX_NAME} characters.`); return; }
    const list = draft[day].exercises;
    if (list.some(x => x.toLowerCase() === n.toLowerCase())) { setInputMsg(`${n} is already on ${day}.`); return; }
    if (list.length >= MAX_PER_DAY) { setInputMsg(`${day} already has ${MAX_PER_DAY} exercises.`); return; }
    updateDay(day, d => ({ rest: false, exercises: [...d.exercises, n] }));
    setName('');
    setInputMsg('');
    inputRef.current?.focus();
  }

  function removeExercise(x) {
    updateDay(day, d => ({ ...d, exercises: d.exercises.filter(y => y !== x) }));
  }

  function markRest() {
    setUndo({ day, exercises: draft[day].exercises });
    updateDay(day, () => ({ rest: true, exercises: [] }));
    setStep(s => s + 1); // REST DAY moves straight on to the next day (or review after Sunday)
  }

  function makeTrainingDay(d) {
    const restore = undo && undo.day === d ? undo.exercises : [];
    updateDay(d, () => ({ rest: false, exercises: restore }));
    if (undo?.day === d) setUndo(null);
  }

  function goNext() {
    if (name.trim()) addExercise(); // don't lose a typed-but-not-added name
    setStep(s => Math.min(REVIEW, s + 1));
  }

  async function handleSave() {
    setSaving(true);
    setSaveError('');
    try {
      onSaved(await savePlan(draft));
    } catch (err) {
      setSaveError(err.message);
      setSaving(false);
    }
  }

  function requestCancel() {
    if (dirty) setConfirmDiscard(true); else onCancel();
  }

  const undoBanner = undo && step === WEEKDAYS.indexOf(undo.day) + 1 && draft[undo.day].rest && (
    <p className="pe-undo">
      {undo.day} marked as REST DAY · <button className="link-btn" onClick={() => { makeTrainingDay(undo.day); setStep(WEEKDAYS.indexOf(undo.day)); }}>Undo</button>
    </p>
  );

  return (
    <div className="modal-backdrop" onClick={requestCancel}>
      <div className="modal-card plan-editor-card" onClick={e => e.stopPropagation()} role="dialog" aria-label="Edit Plan">
        <div className="pe-pills">
          {WEEKDAYS.map((d, i) => (
            <button
              key={d}
              className={[
                'pe-pill',
                i === step ? 'current' : '',
                draft[d].rest ? 'rest' : draft[d].exercises.length ? 'done' : ''
              ].join(' ').trim()}
              onClick={() => setStep(i)}
              title={d}
              aria-label={d}
            >
              {d[0]}
            </button>
          ))}
        </div>

        {step < REVIEW ? (
          <>
            <h3 className="modal-title pe-day">{day} <span className="pe-count">{step + 1}/7</span></h3>
            {undoBanner}

            {draft[day].rest ? (
              <div className="pe-rest-box">
                <span className="plan-rest">REST DAY</span>
                <button className="link-btn" onClick={() => makeTrainingDay(day)}>Make it a training day</button>
              </div>
            ) : (
              <>
                <form className="pe-add" onSubmit={addExercise}>
                  <input
                    ref={inputRef}
                    list="pe-exercise-options"
                    value={name}
                    onChange={e => { setName(e.target.value); setInputMsg(''); }}
                    placeholder="Exercise name"
                    maxLength={MAX_NAME + 20}
                    aria-label="Exercise name"
                  />
                  <button type="submit" className="pe-add-btn" disabled={!name.trim()}>Add</button>
                  <datalist id="pe-exercise-options">
                    {options.map(o => <option key={o} value={o} />)}
                  </datalist>
                </form>
                {inputMsg && <p className="pe-msg">{inputMsg}</p>}
                {draft[day].exercises.length ? (
                  <ol className="pe-list">
                    {draft[day].exercises.map(x => (
                      <li key={x}>
                        <span>{x}</span>
                        <button className="pe-remove" onClick={() => removeExercise(x)} aria-label={`Remove ${x}`}>✕</button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="pe-hint">No exercises yet for {day}.</p>
                )}
              </>
            )}

            <div className="pe-nav">
              <button className="btn-secondary" onClick={() => setStep(s => s - 1)} disabled={step === 0}>← Prev</button>
              {!draft[day].rest && <button className="pe-rest-btn" onClick={markRest}>REST DAY</button>}
              <button className="modal-confirm-btn" onClick={goNext}>{step === WEEKDAYS.length - 1 ? 'Review →' : 'Next →'}</button>
            </div>
          </>
        ) : (
          <>
            <h3 className="modal-title pe-day">Review your week</h3>
            {undoBanner}
            <ul className="pe-review">
              {WEEKDAYS.map((d, i) => (
                <li key={d}>
                  <button className="pe-review-day" onClick={() => setStep(i)}>{d}</button>
                  <span className={draft[d].rest ? 'plan-rest' : 'pe-review-ex'}>
                    {draft[d].rest ? 'REST DAY' : draft[d].exercises.length ? draft[d].exercises.join(', ') : '—'}
                  </span>
                </li>
              ))}
            </ul>
            {saveError && <p className="pe-msg">Couldn't save: {saveError}</p>}
            <div className="pe-nav">
              <button className="btn-secondary" onClick={() => setStep(WEEKDAYS.length - 1)}>← Back</button>
              <button className="modal-confirm-btn" onClick={handleSave} disabled={saving}>{saving ? 'Saving…' : 'Save Plan'}</button>
            </div>
          </>
        )}

        <button className="pe-cancel link-btn" onClick={requestCancel}>Cancel</button>
      </div>

      {confirmDiscard && (
        <div onClick={e => e.stopPropagation()}>
          <ConfirmModal
            title="Discard changes?"
            message="Your edits to the plan haven't been saved."
            confirmLabel="Discard"
            onConfirm={onCancel}
            onCancel={() => setConfirmDiscard(false)}
          />
        </div>
      )}
    </div>
  );
}
