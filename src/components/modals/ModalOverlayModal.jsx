import React, { useEffect, useState } from 'react';
export default function ModalOverlayModal() {
  const [autoBackup, setAutoBackup] = useState(() => {
    return localStorage.getItem('autoBackup12am') === 'true';
  });
  
  const [backupTime, setBackupTime] = useState(() => {
    return localStorage.getItem('autoBackupTime') || '00:00';
  });

  const [folderPathInput, setFolderPathInput] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [showPathInput, setShowPathInput] = useState(false);

  const handleAddFolderPath = async (e) => {
    e.preventDefault();
    if (!folderPathInput.trim()) return;
    setIsScanning(true);
    try {
      const res = await fetch('/api/courses/add-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: folderPathInput.trim() })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof window.showToast === 'function') {
          window.showToast(`Course "${data.course.title}" added (${data.course.videoCount} videos)!`, false);
        }
        setFolderPathInput('');
        setShowPathInput(false);
        const modal = document.getElementById('modal-overlay');
        if (modal) modal.classList.add('hidden');
        if (typeof window.loadCoursesFromDB === 'function') {
          window.loadCoursesFromDB();
        }
      } else {
        if (typeof window.showToast === 'function') {
          window.showToast(data.error || 'Failed to add folder', true);
        }
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast('Network error adding folder', true);
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleAutoScanHost = async (e) => {
    e.preventDefault();
    setIsScanning(true);
    try {
      const res = await fetch('/api/courses/auto-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: 'F:\\GATE LECTURES' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof window.showToast === 'function') {
          window.showToast(`Auto-discovered ${data.addedCount} new courses (Total: ${data.total})!`, false);
        }
        const modal = document.getElementById('modal-overlay');
        if (modal) modal.classList.add('hidden');
        if (typeof window.loadCoursesFromDB === 'function') {
          window.loadCoursesFromDB();
        }
      } else {
        if (typeof window.showToast === 'function') {
          window.showToast(data.error || 'Failed to auto-scan', true);
        }
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast('Error during auto-scan', true);
      }
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    localStorage.setItem('autoBackup12am', autoBackup);
  }, [autoBackup]);
  
  useEffect(() => {
    localStorage.setItem('autoBackupTime', backupTime);
  }, [backupTime]);

  const setTimeToNow = (e) => {
    e.stopPropagation();
    
    // Instead of changing the auto-backup time, trigger export immediately
    const exportBtn = document.getElementById('export-btn');
    if (exportBtn && !exportBtn.disabled) {
        exportBtn.click();
        
        // Use the global showToast if available (legacy.js), or fallback to simple alert
        if (typeof window.showToast === 'function') {
            window.showToast("Backup exported manually!", false);
        } else {
            console.log("Backup exported manually!");
        }
        
        // Optional: you can visually show success on the button itself temporarily
        const btn = e.currentTarget;
        const originalText = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-check"></i> Exported';
        btn.style.background = 'var(--accent-primary)';
        btn.style.color = 'white';
        
        setTimeout(() => {
            btn.innerHTML = originalText;
            btn.style.background = 'var(--bg-secondary)';
            btn.style.color = 'var(--text-primary)';
        }, 2000);
    }
  };

  return (
    <div id="modal-overlay" className="modal-overlay hidden">
        <div className="modal-content">
            <button className="close-modal-btn" title="Close">&times;</button>
            <h2>Manage Courses</h2>
            <div id="add-subcourse-container" style={{display: 'none', width: '100%', marginBottom: '0.6rem'}}>
                <button 
                    id="add-subcourse-btn" 
                    className="primary-btn" 
                    onClick={(e) => {
                        e.preventDefault();
                        if (typeof window.triggerAddSubcourse === 'function') window.triggerAddSubcourse();
                    }}
                    style={{width: '100%', justifyContent: 'center', background: 'var(--brand-gradient, linear-gradient(135deg, var(--accent-primary) 0%, var(--accent-hover) 100%))', padding: '10px 14px', borderRadius: '10px', fontSize: '0.88rem'}}
                >
                    <i className="fas fa-folder-plus"></i> <span id="add-subcourse-btn-text">Add Sub-Course in this location</span>
                </button>
            </div>
            <button 
                id="add-folder-btn" 
                className="secondary-btn"
                onClick={(e) => {
                    e.preventDefault();
                    if (typeof window.triggerAddCourseFolder === 'function') window.triggerAddCourseFolder();
                }}
            >
                <i className="fas fa-folder-plus"></i> Add Course Folder (Picker)
            </button>
            <button 
                className="secondary-btn"
                onClick={(e) => {
                    e.preventDefault();
                    setShowPathInput(!showPathInput);
                }}
                style={{ borderColor: 'var(--accent-primary)', color: 'var(--accent-primary)' }}
            >
                <i className="fas fa-terminal"></i> Add Host Folder Path (Tailscale)
            </button>
            {showPathInput && (
                <div style={{
                    margin: '8px 0',
                    padding: '12px',
                    background: 'var(--bg-tertiary, #1e293b)',
                    borderRadius: '10px',
                    border: '1px solid var(--border-secondary, #334155)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                }}>
                    <input 
                        type="text" 
                        placeholder="e.g. F:\GATE LECTURES\DBMS or E:\projects\..." 
                        value={folderPathInput}
                        onChange={(e) => setFolderPathInput(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '8px 12px',
                            borderRadius: '6px',
                            background: 'var(--bg-primary, #0f172a)',
                            border: '1px solid var(--border-primary, #475569)',
                            color: 'var(--text-primary, #f8fafc)',
                            fontSize: '0.85rem'
                        }}
                    />
                    <div style={{display: 'flex', gap: '8px'}}>
                        <button 
                            className="primary-btn" 
                            disabled={isScanning || !folderPathInput.trim()}
                            onClick={handleAddFolderPath}
                            style={{flex: 1, padding: '8px 12px', fontSize: '0.82rem'}}
                        >
                            {isScanning ? <i className="fas fa-spinner fa-spin"></i> : <i className="fas fa-plus"></i>} Scan & Add Folder
                        </button>
                        <button 
                            className="secondary-btn" 
                            disabled={isScanning}
                            onClick={handleAutoScanHost}
                            title="Auto-scan all courses inside F:\GATE LECTURES"
                            style={{padding: '8px 12px', fontSize: '0.82rem'}}
                        >
                            <i className="fas fa-sync"></i> Scan GATE
                        </button>
                    </div>
                </div>
            )}
            <button id="add-custom-course-btn" className="secondary-btn" onClick={() => window.dispatchEvent(new Event('open-custom-course-creator'))}><i className="fas fa-plus"></i> Add Custom Course</button>
            <button
                id="add-youtube-course-btn"
                className="secondary-btn"
                onClick={(e) => {
                    e.preventDefault();
                    const subContainer = document.getElementById('add-subcourse-container');
                    const isInsideSub = subContainer && subContainer.style.display !== 'none' && subContainer.dataset.courseId;
                    const detail = isInsideSub
                        ? {
                            parentCourseId: subContainer.dataset.courseId,
                            parentSubPath: subContainer.dataset.subPath || ''
                        }
                        : undefined;
                    window.dispatchEvent(new CustomEvent('open-youtube-course-creator', { detail }));
                }}
                style={{ borderColor: 'rgba(239, 68, 68, 0.45)', color: '#f87171' }}
            >
                <i className="fab fa-youtube" style={{ color: '#ef4444' }}></i> YouTube Course
            </button>
            <hr style={{"width":"100%","border":"none","borderTop":"1px solid var(--border-primary)"}} />
            <button id="import-btn" className="secondary-btn"><i className="fas fa-file-import"></i> Import Backup</button>
            <button id="export-btn" className="secondary-btn" onClick={(e) => {
                e.preventDefault();
                if (typeof window.triggerExportBackup === 'function') {
                    window.triggerExportBackup(e.currentTarget);
                }
            }}><i className="fas fa-file-export"></i> Export Backup</button>
            <button id="purge-btn" className="secondary-btn" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.4)', fontWeight: '700' }}><i className="fas fa-trash-alt"></i> Purge Orphan Data</button>
            <div style={{
                marginTop: '1.2rem', 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'space-between',
                padding: '14px 16px', 
                background: 'var(--bg-tertiary)', 
                borderRadius: '12px', 
                border: '1px solid var(--border-secondary)',
                gap: '12px'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <input 
                        type="checkbox" 
                        id="auto-backup-checkbox" 
                        checked={autoBackup}
                        onChange={(e) => setAutoBackup(e.target.checked)}
                        style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: 'var(--accent-primary)', margin: '0' }}
                    />
                    <label htmlFor="auto-backup-checkbox" style={{ cursor: 'pointer', color: 'var(--text-primary)', fontWeight: '600', fontSize: '0.88rem', whiteSpace: 'nowrap' }}>
                        Auto trigger backups at
                    </label>
                </div>
                
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input 
                        type="time" 
                        value={backupTime}
                        onChange={(e) => setBackupTime(e.target.value)}
                        style={{
                            background: 'var(--bg-secondary)', 
                            color: 'var(--text-primary)', 
                            border: '1px solid var(--border-secondary)', 
                            borderRadius: '8px',
                            padding: '6px 10px',
                            cursor: 'pointer',
                            outline: 'none',
                            fontFamily: 'inherit',
                            fontSize: '0.88rem',
                            fontWeight: '600'
                        }}
                    />
                    <button 
                        type="button"
                        onClick={setTimeToNow}
                        style={{
                            background: 'var(--bg-secondary)', 
                            color: 'var(--text-primary)', 
                            border: '1px solid var(--border-secondary)', 
                            borderRadius: '8px',
                            padding: '6px 12px',
                            cursor: 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: '600',
                            transition: 'all 0.2s ease'
                        }}
                    >
                        Now
                    </button>
                </div>
            </div>
        </div>
    </div>
  );
}
