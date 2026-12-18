import React, { useState, useEffect } from 'react';
import { useRouter } from '../../hooks/useRouter.js';

export default function PlanView() {
  const { currentView } = useRouter();
  const [hasActivated, setHasActivated] = useState(() => currentView === 'plan-view');

  useEffect(() => {
    if (currentView === 'plan-view' && !hasActivated) {
      setHasActivated(true);
    }
  }, [currentView, hasActivated]);

  return (
    <div id="plan-view" className={`view ${currentView === 'plan-view' ? 'active' : ''}`} style={{"padding":"0"}}>
      {hasActivated && (
        <iframe id="plan-iframe" src="static/plan.html" style={{"width":"100%","height":"100%","border":"none"}}></iframe>
      )}
    </div>
  );
}
