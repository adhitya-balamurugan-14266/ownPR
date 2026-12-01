import { useState } from 'react';
import CurrentPRsModal from './CurrentPRsModal.jsx';
import { signOut } from '../api.js';

const svgProps = {
  width: 26, height: 26, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', className: 'landing-tile-icon'
};

const TrophyIcon = () => (
  <svg {...svgProps}>
    <path d="M8 4h8v5a4 4 0 0 1-8 0V4z" />
    <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4" />
    <path d="M12 13v4M9 20h6M10 17h4v3h-4z" />
  </svg>
);

const ClockIcon = () => (
  <svg {...svgProps}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

const CalendarIcon = () => (
  <svg {...svgProps}>
    <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
    <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    <path d="M8 14h2M11 14h2M14 14h2M8 17h2M11 17h2" />
  </svg>
);

export default function LandingPage({ onStart, onHistory, onPlan, user }) {
  const [showCurrentPRs, setShowCurrentPRs] = useState(false);

  const tiles = [
    { label: 'Current PRs', Icon: TrophyIcon,   onClick: () => setShowCurrentPRs(true) },
    { label: 'History',     Icon: ClockIcon,    onClick: onHistory },
    { label: 'The Plan',    Icon: CalendarIcon, onClick: onPlan }
  ];

  return (
    <div className="landing">
      <div className="landing-logo-wrap">
        <img src="/hypertrophymax-logo.png" alt="HypertrophyMAX" className="landing-logo" />
      </div>
      <div className="landing-actions">
        <button className="landing-cta" onClick={onStart}>
          Power Through Now
        </button>
        <div className="landing-tiles">
          {tiles.map(({ label, Icon, onClick }) => (
            <button key={label} className="landing-tile" onClick={onClick}>
              <Icon />
              <span className="landing-tile-label">{label}</span>
            </button>
          ))}
        </div>
      </div>
      {user && (
        <p className="landing-user">
          Signed in as {user.email_id || 'you'} · <button className="link-btn" onClick={signOut}>Log out</button>
        </p>
      )}
      {showCurrentPRs && <CurrentPRsModal onClose={() => setShowCurrentPRs(false)} />}
    </div>
  );
}
