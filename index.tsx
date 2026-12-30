
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary'; // Import ErrorBoundary
import './index.css'; 
import { installSafeStorageGlobalPolyfill } from './utils/safeStorage';
import { installGlobalApiFetchInterceptor } from './services/apiService';
import { initFrontendDiagnostics } from './utils/diagnosticLogger';
import { perfTelemetry } from './services/perfTelemetry';
import { invisibleSyncEngine } from './services/invisibleSyncEngine';

// Protect against localStorage QuotaExceededError crashes everywhere
installSafeStorageGlobalPolyfill();
// Capture crashes, chunk-load failures, and slow-zone timings
initFrontendDiagnostics();
// Start real Invisible Performance telemetry & isolated background sync engine
perfTelemetry.init();
invisibleSyncEngine.init();
// Ensure relative API calls resolve to real server domain on Tauri Desktop and Capacitor Android
installGlobalApiFetchInterceptor();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);

(window as any).__APP_MOUNTED__ = true;

// Defer legacy PDF/canvas globals strictly to deep idle so login & initial route load have zero JS/bandwidth contention
const scheduleLegacyPdfHydration = () => {
  const load = () => {
    if (!(window as any).html2canvas) {
      import('html2canvas').then((m) => {
        (window as any).html2canvas = m.default || m;
      }).catch(() => {});
    }
    if (!(window as any).jspdf) {
      import('jspdf').then((m) => {
        (window as any).jspdf = { jsPDF: m.jsPDF };
      }).catch(() => {});
    }
  };
  if (typeof (window as any).requestIdleCallback === 'function') {
    (window as any).requestIdleCallback(load, { timeout: 15000 });
  } else {
    setTimeout(load, 9000);
  }
};
setTimeout(scheduleLegacyPdfHydration, 8000);
