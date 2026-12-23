import React from 'react';

export function ToastContainer({ toasts = [], onDismiss }) {
  if (!toasts.length) return null;
  return (
    <div className="cv-toast-stack" role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`cv-toast cv-toast-${t.type || 'info'}`}>
          <span className="cv-toast-icon">
            {t.type === 'success' ? '✅' : t.type === 'error' ? '❌' : '✨'}
          </span>
          <span className="cv-toast-msg">{t.message}</span>
          {t.undoAction && (
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => {
                try { t.undoAction(); } catch {}
                onDismiss(t.id);
              }}
            >
              ↩ Undo
            </button>
          )}
          <button
            type="button"
            className="cv-toast-close"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
