import { useState } from 'react';
import { BODY_PARTS } from '../bodyParts.js';

// "Select body part" step: body part + preworkout, optionally listing exercises imported from The Plan.
// onSubmit(bodyPart, preworkoutTaken, preworkoutQty) must return a promise; errors are shown inline.
export default function StartSessionForm({ planned = [], compact = false, onSubmit }) {
  const [bodyPart, setBodyPart]               = useState('');
  const [preworkoutTaken, setPreworkoutTaken] = useState(false);
  const [preworkoutQty, setPreworkoutQty]     = useState('');
  const [submitting, setSubmitting]           = useState(false);
  const [error, setError]                     = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onSubmit(bodyPart, preworkoutTaken, preworkoutTaken ? parseFloat(preworkoutQty) || 0 : 0);
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  return (
    <form className={compact ? 'start-form activate-form' : 'start-form'} onSubmit={handleSubmit}>
      {planned.length > 0 && (
        <div className="planned-box">
          <span className="planned-box-label">From your plan · {planned.length} exercise{planned.length === 1 ? '' : 's'} loaded</span>
          <ol className="planned-list">
            {planned.map(n => <li key={n}>{n}</li>)}
          </ol>
        </div>
      )}

      <div className="field">
        <label className="start-form-label">Select body part</label>
        <select value={bodyPart} onChange={e => setBodyPart(e.target.value)} required aria-label="Select body part">
          <option value="">Select body part…</option>
          {BODY_PARTS.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>

      <div className="field">
        <label className="checkbox-label">
          <input type="checkbox" checked={preworkoutTaken} onChange={e => setPreworkoutTaken(e.target.checked)} />
          Preworkout taken?
        </label>
      </div>

      {preworkoutTaken && (
        <div className="field">
          <label>Scoops</label>
          <input
            type="number"
            placeholder="1"
            value={preworkoutQty}
            onChange={e => setPreworkoutQty(e.target.value)}
            min="0.5"
            step="0.5"
          />
        </div>
      )}

      {error && <p className="activate-error">{error}</p>}

      <button type="submit" disabled={submitting}>
        {submitting ? 'Starting…' : 'Start Session'}
      </button>
    </form>
  );
}
