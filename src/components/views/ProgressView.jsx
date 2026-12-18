import React, { memo, useState, useEffect } from 'react';
import { useRouter } from '../../hooks/useRouter.js';

const ProgressView = memo(function ProgressView() {
  const { currentView } = useRouter();
  const [hasActivated, setHasActivated] = useState(() => currentView === 'progress-view');
  const [initialHash] = useState(() => {
    if (typeof window !== 'undefined' && window.__pendingProgressHash) {
      const h = window.__pendingProgressHash;
      delete window.__pendingProgressHash;
      return h;
    }
    return '#dashboard';
  });

  useEffect(() => {
    if (currentView === 'progress-view' && !hasActivated) {
      setHasActivated(true);
    }
  }, [currentView, hasActivated]);

  const resolvedSrc = `static/progress.html${(typeof window !== 'undefined' && window.__pendingProgressHash) ? window.__pendingProgressHash : initialHash}`;

  return (
    <div id="progress-view" className={`view ${currentView === 'progress-view' ? 'active' : ''}`} style={{"padding":"0"}}>
      {hasActivated && (
        <iframe id="progress-iframe" src={resolvedSrc} style={{"width":"100%","height":"100%","border":"none"}}></iframe>
      )}
    </div>
  );
});

export default ProgressView;
