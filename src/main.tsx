import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App, { ErrorBoundary } from './App';
import { ConfirmProvider } from './components/ui/Confirm';
import { ToastHost } from './components/ui/ToastHost';
import { store } from './store/appStore';
import './index.css';

void store.init();

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    void updateSW(true);
  },
});

const container = document.getElementById('root');
if (!container) throw new Error('No se encontró el contenedor #root');

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <ConfirmProvider>
        <App />
        <ToastHost />
      </ConfirmProvider>
    </ErrorBoundary>
  </StrictMode>,
);
