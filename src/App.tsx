import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import { shallowEqual, store, useAppSelector } from './store/appStore';
import { useRoute, go } from './lib/router';
import { AppShell } from './components/AppShell';
import { SessionShell } from './components/SessionShell';
import { Logo } from './components/ui/Logo';
import { Button } from './components/ui/Button';
import { PinScreen } from './components/PinScreen';
import { isDeviceUnlocked, subscribeAuthLock, unlockDevice } from './lib/authLock';
import { resolveAccessPins } from './lib/storage';

const SetupScreen = lazy(() => import('./components/SetupScreen').then((module) => ({ default: module.SetupScreen })));
const SessionsScreen = lazy(() => import('./components/screens/SessionsScreen').then((module) => ({ default: module.SessionsScreen })));
const PackagesScreen = lazy(() => import('./components/screens/PackagesScreen').then((module) => ({ default: module.PackagesScreen })));
const SettingsScreen = lazy(() => import('./components/screens/SettingsScreen').then((module) => ({ default: module.SettingsScreen })));
const CountScreen = lazy(() => import('./components/screens/CountScreen').then((module) => ({ default: module.CountScreen })));
const ReadingsScreen = lazy(() => import('./components/screens/ReadingsScreen').then((module) => ({ default: module.ReadingsScreen })));
const ReconcileScreen = lazy(() => import('./components/screens/ReconcileScreen').then((module) => ({ default: module.ReconcileScreen })));
const SessionSettingsScreen = lazy(() => import('./components/screens/SessionSettingsScreen').then((module) => ({ default: module.SessionSettingsScreen })));

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ConteoPro', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-full items-center justify-center bg-canvas p-5">
        <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 text-center shadow-[var(--shadow-lift)]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-soft text-danger">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-ink">Algo salió mal</h1>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            La app encontró un error inesperado. Tus datos siguen guardados en este dispositivo.
          </p>
          <pre className="mt-3 max-h-32 overflow-auto rounded-xl border border-line bg-surface-2 p-2 text-left text-[10px] text-muted">
            {this.state.error.message}
          </pre>
          <div className="mt-4 flex justify-center gap-2">
            <Button
              onClick={() => {
                this.setState({ error: null });
                window.location.reload();
              }}
              icon={<RefreshCw className="h-4 w-4" />}
            >
              Recargar app
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

function Splash() {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
      <div className="relative">
        <Logo size={64} />
        <span className="absolute -inset-3 -z-10 rounded-3xl bg-brand/10 blur-xl" />
      </div>
      <div>
        <p className="text-xl font-black tracking-tight text-ink">
          Conteo<span className="text-brand">Pro</span>
        </p>
        <p className="mt-1 text-[11px] text-muted">Preparando tu inventario local…</p>
      </div>
      <Loader2 className="h-5 w-5 animate-spin text-brand" />
    </div>
  );
}

function SessionScreen({ sessionId }: { sessionId: string }) {
  const session = useAppSelector((s) =>
    s.sessions.find((item) => item.id === sessionId && !item.deletedAt),
  );
  const route = useRoute();
  const tab = route.name === 'session' ? route.tab : 'count';

  if (!session) {
    return (
      <AppShell route={{ name: 'sessions' }} title="Sesión no encontrada">
        <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-[var(--shadow-card)]">
          <p className="text-sm font-semibold text-ink">Esta sesión no existe o fue eliminada.</p>
          <p className="mt-1 text-xs text-muted">
            Vuelve a la lista de conteos o sincroniza para traer cambios de otros equipos.
          </p>
          <Button className="mt-4" onClick={() => go('/')} icon={<ArrowLeft className="h-4 w-4" />}>
            Volver a conteos
          </Button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      route={{ name: 'session', sessionId, tab }}
      title={session.name}
      subtitle={`${session.code} · ${session.location || 'Sin ubicación'} · ${
        session.mode === 'blind' ? 'Conteo a ciegas' : 'Conteo guiado'
      }`}
    >
      <SessionShell session={session} active={tab}>
        {tab === 'count' ? <CountScreen session={session} /> : null}
        {tab === 'readings' ? <ReadingsScreen session={session} /> : null}
        {tab === 'reconcile' ? <ReconcileScreen session={session} /> : null}
        {tab === 'settings' ? <SessionSettingsScreen session={session} /> : null}
      </SessionShell>
    </AppShell>
  );
}

export default function App() {
  const state = useAppSelector(
    (s) => ({ ready: s.ready, config: s.config }),
    shallowEqual,
  );
  const route = useRoute();
  const [deviceUnlocked, setDeviceUnlocked] = useState<boolean>(isDeviceUnlocked);

  useEffect(() => {
    void store.init();
    return subscribeAuthLock(setDeviceUnlocked);
  }, []);

  if (!state.ready) return <Splash />;

  if (!deviceUnlocked) {
    const { adminPin, operatorPin } = resolveAccessPins(state.config);
    return (
      <PinScreen
        adminPin={adminPin}
        operatorPin={operatorPin}
        onUnlock={(role) => {
          store.updateConfig({ role });
          unlockDevice();
        }}
      />
    );
  }
  return (
    <Suspense fallback={<Splash />}>
      {!state.config.onboarded ? <SetupScreen /> : null}
      {state.config.onboarded && route.name === 'packages' ? <PackagesScreen /> : null}
      {state.config.onboarded && route.name === 'settings' ? <SettingsScreen /> : null}
      {state.config.onboarded && route.name === 'session' ? (
        <SessionScreen sessionId={route.sessionId} />
      ) : null}
      {state.config.onboarded &&
      route.name !== 'packages' &&
      route.name !== 'settings' &&
      route.name !== 'session' ? (
        <SessionsScreen />
      ) : null}
    </Suspense>
  );
}

export { ErrorBoundary };
