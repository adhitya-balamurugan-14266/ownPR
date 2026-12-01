import { useState } from 'react';
import LandingPage from './components/LandingPage.jsx';
import TodayLog from './components/TodayLog.jsx';
import HistoryAccordion from './components/HistoryAccordion.jsx';
import PlanPage from './components/PlanPage.jsx';
import { signOut } from './api.js';

const VERSION = 'v17';

export default function App({ sessionUser }) {
  const [screen, setScreen] = useState('landing');
  const [tab, setTab]       = useState('today');
  const user = sessionUser;

  if (screen === 'landing') {
    return (
      <LandingPage
        onStart={() => { setTab('today'); setScreen('app'); }}
        onHistory={() => { setTab('history'); setScreen('app'); }}
        onPlan={() => setScreen('plan')}
        user={user}
      />
    );
  }

  const versionTag = <span style={{fontSize:'10px',color:'#444',padding:'0 6px',alignSelf:'center'}}>{VERSION}</span>;

  if (screen === 'plan') {
    return (
      <div className="app">
        <header>
          <img src="/hm-mark.png" alt="HypertrophyMAX" className="header-logo" />
          <nav>
            <button onClick={() => setScreen('landing')}>← Home</button>
            <button className="nav-logout" onClick={signOut} title={user?.email_id || ''}>Log out</button>
            {versionTag}
          </nav>
        </header>
        <main>
          <PlanPage />
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <header>
        <img src="/hm-mark.png" alt="HypertrophyMAX" className="header-logo" />
        <nav>
          <button className={tab === 'today'   ? 'active' : ''} onClick={() => setTab('today')}>Today</button>
          <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>History</button>
          <button className="nav-logout" onClick={signOut} title={user?.email_id || ''}>Log out</button>
          {versionTag}
        </nav>
      </header>
      <main>
        {tab === 'today'   && <TodayLog />}
        {tab === 'history' && <HistoryAccordion />}
      </main>
    </div>
  );
}
