import React, { useState, useEffect } from 'react';
import { useRouter } from '../../hooks/useRouter.js';

export default function GoalsView() {
  const { currentView } = useRouter();
  const [hasActivated, setHasActivated] = useState(() => currentView === 'goals-view');

  useEffect(() => {
    if (currentView === 'goals-view' && !hasActivated) {
      setHasActivated(true);
    }
  }, [currentView, hasActivated]);

  return (
    <div id="goals-view" className={`view ${currentView === 'goals-view' ? 'active' : ''}`} style={{"padding":"0"}}>
      {hasActivated && (
        <iframe id="goals-iframe" src="static/goals.html" style={{"width":"100%","height":"100%","border":"none"}}></iframe>
      )}
    </div>
  );
}
