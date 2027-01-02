import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Database,
  Download,
  FlaskConical,
  Hand,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  LockKeyhole,
  ScanLine,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  WifiOff,
} from 'lucide-react';
import { Logo } from './ui/Logo';
import { Button } from './ui/Button';
import { Input, Select } from './ui/Input';
import { Badge } from './ui/Badge';
import { fetchCatalog, listSheets, ping } from '../lib/api';
import { go } from '../lib/router';
import { shallowEqual, store, useAppSelector } from '../store/appStore';
import { toast } from '../lib/toast';
import { lockDevice } from '../lib/authLock';

interface ConnectionResult {
  spreadsheet: string;
  version: string;
  tokenRequired: boolean;
  sheets: Array<{ name: string; rows: number }>;
  sheet: string;
  catalog: Awaited<ReturnType<typeof fetchCatalog>>;
}

const FEATURES = [
  {
    icon: ScanLine,
    title: 'Cámara o pistola',
    text: 'Escanea con la cámara del móvil o con el lector láser de tu PDA.',
  },
  {
    icon: WifiOff,
    title: 'Local-first',
    text: 'Cuenta sin señal. Todo se guarda en IndexedDB y se sincroniza al volver.',
  },
  {
    icon: Users,
    title: 'Multiusuario',
    text: 'Varios operarios suman lecturas a la misma sesión con trazabilidad.',
  },
  {
    icon: ShieldCheck,
    title: 'Auditoría real',
    text: 'Cada suma o resta es un evento inmutable con usuario, equipo y hora.',
  },
];

export function SetupScreen() {
  const config = useAppSelector(
    (state) => ({
      apiUrl: state.config.apiUrl,
      token: state.config.token,
      userName: state.config.userName,
      role: state.config.role,
    }),
    shallowEqual,
  );
  const [url] = useState(config.apiUrl);
  const [token, setToken] = useState(config.token);
  const [userName, setUserName] = useState(config.userName);
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ConnectionResult | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);

  const scriptUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL ?? '/';
    return `${base}Code.gs`.replace(/\/+/g, '/').replace(':/', '://');
  }, []);

  const connect = async () => {
    setError(null);
    const cleanUrl = url.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/i.test(cleanUrl)) {
      setError('La URL debe ser la implementación /exec de Google Apps Script.');
      return;
    }
    if (!userName.trim()) {
      setError('Escribe el nombre del operario.');
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const connection = { url: cleanUrl, token: token.trim() };
      const pingResult = await ping(connection);
      if (pingResult.tokenRequired && !token.trim()) {
        throw new Error('Esta implementación exige TOKEN. Pégalo en el campo correspondiente.');
      }
      const sheets = await listSheets(connection);
      const visibleSheets = sheets.filter(
        (sheet) =>
          !sheet.name.startsWith('_') &&
          !sheet.name.startsWith('CONTEO_'),
      );
      const pool = visibleSheets.length ? visibleSheets : sheets;
      const candidate =
        pool.find((sheet) => sheet.name === 'CONTEOPRO_CATALOGO')?.name ??
        pool.find((sheet) => sheet.rows > 0)?.name ??
        pool[0]?.name ??
        '';
      if (!candidate) throw new Error('La planilla no tiene pestañas disponibles.');
      const catalog = await fetchCatalog(connection, candidate);
      setResult({
        spreadsheet: pingResult.spreadsheet || 'Google Sheets',
        version: pingResult.version,
        tokenRequired: pingResult.tokenRequired,
        sheets: pool,
        sheet: catalog.info.sheet || candidate,
        catalog,
      });
      toast.success('Conexión verificada', `${catalog.products.length} productos en el catálogo.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const changeSheet = async (sheet: string) => {
    if (!result) return;
    setCatalogBusy(true);
    setError(null);
    try {
      const catalog = await fetchCatalog(
        { url: url.trim(), token: token.trim() },
        sheet,
      );
      setResult({ ...result, sheet, catalog });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCatalogBusy(false);
    }
  };

  const finish = async () => {
    if (!result) return;
    setBusy(true);
    try {
      await store.applySetup(
        {
          apiUrl: url.trim(),
          token: token.trim(),
          userName: userName.trim(),
          catalogSheet: result.sheet,
        },
        { products: result.catalog.products, info: result.catalog.info },
      );
      toast.success('Todo listo', 'Tu catálogo está disponible incluso sin conexión.');
      go('/');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const startDemo = async () => {
    setDemoBusy(true);
    try {
      await store.loadDemo(userName.trim() || 'Operador Demo');
      go('/');
    } finally {
      setDemoBusy(false);
    }
  };

  const detected = result?.catalog.info.mapping ?? {};
  const detectedEntries = Object.entries(detected).filter(([, value]) => Boolean(value));

  return (
    <main className="min-h-full bg-[#09090b] text-white">
      <div className="mx-auto grid min-h-[100dvh] max-w-[1500px] lg:grid-cols-[1.02fr_0.98fr]">
        <section className="relative overflow-hidden px-6 py-8 sm:px-10 lg:flex lg:flex-col lg:justify-between lg:py-10">
          <div className="pointer-events-none absolute -left-24 -top-32 h-80 w-80 rounded-full bg-teal-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -right-20 top-1/3 h-72 w-72 rounded-full bg-emerald-400/10 blur-3xl" />
          <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.06]" />

          <div className="relative">
            <div className="flex items-center gap-2.5">
              <Logo size={40} />
              <span className="text-[19px] font-bold tracking-tight">
                Conteo<span className="text-teal-300">Pro</span>
              </span>
              <Badge tone="brand" className="ml-1 border-white/15 bg-white/5 text-teal-200">
                Local-first
              </Badge>
            </div>

            <div className="mt-10 max-w-xl lg:mt-16">
              <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-teal-300/80">
                Conteo de existencias · Google Sheets
              </p>
              <h1 className="mt-3 text-3xl font-black leading-[1.08] tracking-tight sm:text-4xl lg:text-[44px]">
                El inventario se cuenta mejor{' '}
                <span className="bg-gradient-to-r from-teal-300 to-emerald-200 bg-clip-text text-transparent">
                  en movimiento.
                </span>
              </h1>
              <p className="mt-4 max-w-lg text-sm leading-relaxed text-neutral-300 sm:text-[15px]">
                Escanea, suma y resta con precisión quirúrgica. Varios operarios, una sola
                verdad. Sin señal no se detiene: se sincroniza cuando vuelve la conexión.
              </p>
            </div>

            <div className="mt-8 grid max-w-xl gap-3 sm:grid-cols-2">
              {FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <div
                    key={feature.title}
                    className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5 backdrop-blur-sm"
                  >
                    <div className="flex items-center gap-2 text-teal-200">
                      <Icon className="h-4 w-4" />
                      <p className="text-xs font-bold">{feature.title}</p>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-neutral-400">{feature.text}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="relative mt-10 hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.07] to-white/[0.02] p-4 backdrop-blur-md lg:block">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                  Sesión en vivo
                </p>
                <p className="mt-1 text-sm font-bold">Conteo Mueble A</p>
              </div>
              <Badge tone="success" dot>
                Sincronizado
              </Badge>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-black/35 px-3 py-2">
                <p className="text-[10px] text-neutral-400">Unidades</p>
                <p className="tabular text-lg font-bold text-teal-200">1.248</p>
              </div>
              <div className="rounded-xl bg-black/35 px-3 py-2">
                <p className="text-[10px] text-neutral-400">SKUs</p>
                <p className="tabular text-lg font-bold">312</p>
              </div>
              <div className="rounded-xl bg-black/35 px-3 py-2">
                <p className="text-[10px] text-neutral-400">Cobertura</p>
                <p className="tabular text-lg font-bold text-emerald-300">86%</p>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full w-[86%] rounded-full bg-gradient-to-r from-teal-400 to-emerald-300" />
            </div>
          </div>
        </section>

        <section className="relative flex items-center justify-center bg-canvas px-4 py-6 text-ink sm:px-8 lg:px-10">
          <div className="w-full max-w-[520px]">
            <div className="rounded-3xl border border-line bg-surface p-5 shadow-[var(--shadow-lift)] sm:p-7">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Badge tone="brand" icon={<Sparkles className="h-3 w-3" />}>
                    Configuración inicial
                  </Badge>
                  <h2 className="mt-3 text-xl font-bold tracking-tight">Conecta tu planilla</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Pega la URL de tu implementación de Apps Script y el token de acceso. Tus
                    credenciales quedan solo en este dispositivo.
                  </p>
                </div>
                <div className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-strong dark:text-brand sm:flex">
                  <Database className="h-5 w-5" />
                </div>
              </div>

              {config.role === 'operator' ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
                  <span>
                    Ingresaste como <strong>Operador</strong>. Para conectar la planilla inicial cambia al PIN de Administrador.
                  </span>
                  <Button size="sm" variant="secondary" onClick={lockDevice} icon={<LockKeyhole className="h-3.5 w-3.5" />}>
                    Ingresar como Admin
                  </Button>
                </div>
              ) : null}

              <div className="mt-5 space-y-3.5">
                <Input
                  label="Conexión integrada"
                  placeholder="https://script.google.com/macros/s/…/exec"
                  value={url}
                  readOnly
                  hint="La URL de tu Apps Script ya está integrada. Solo necesitas el token de acceso."
                  icon={<Link2 className="h-4 w-4" />}
                  className="bg-surface-2 text-muted"
                />
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Input
                    label="Token de acceso"
                    placeholder="Token de la planilla"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    icon={<KeyRound className="h-4 w-4" />}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <Input
                    label="Tu nombre de operario"
                    placeholder="Ej. María González"
                    value={userName}
                    onChange={(event) => setUserName(event.target.value)}
                    icon={<UserRound className="h-4 w-4" />}
                    autoComplete="name"
                  />
                </div>

                {error ? (
                  <div className="flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-3 text-xs text-danger">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="leading-relaxed">{error}</span>
                  </div>
                ) : null}

                {!result ? (
                  <Button
                    size="lg"
                    block
                    loading={busy}
                    onClick={() => void connect()}
                    icon={!busy ? <Cloud className="h-4 w-4" /> : undefined}
                    iconRight={!busy ? <ArrowRight className="h-4 w-4" /> : undefined}
                  >
                    {busy ? 'Verificando conexión…' : 'Conectar y cargar catálogo'}
                  </Button>
                ) : (
                  <div className="rise space-y-3 rounded-2xl border border-success/25 bg-success-soft p-3.5">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-success">Conexión verificada</p>
                        <p className="truncate text-[11px] text-muted">
                          {result.spreadsheet} · Apps Script v{result.version}
                        </p>
                      </div>
                      <Badge tone="success">{result.catalog.products.length} productos</Badge>
                    </div>

                    <div className="rounded-xl border border-line bg-surface p-3">
                      <Select
                        label="Pestaña del catálogo"
                        value={result.sheet}
                        onChange={(value) => void changeSheet(value)}
                        options={result.sheets.map((sheet) => ({
                          value: sheet.name,
                          label: `${sheet.name} · ${sheet.rows} filas`,
                        }))}
                        hint="Detectamos SKU, código de barras, descripción y stock por encabezados."
                      />
                      {catalogBusy ? (
                        <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-muted">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Leyendo catálogo…
                        </p>
                      ) : null}
                      {detectedEntries.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {detectedEntries.map(([key, value]) => (
                            <span
                              key={key}
                              className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted"
                            >
                              <span className="font-semibold text-ink/80">{key}</span> → {value}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-[11px] text-warning">
                          No se detectaron columnas estándar. Revisa los encabezados o configura
                          CATALOG_MAP en Apps Script.
                        </p>
                      )}
                    </div>

                    <Button
                      size="lg"
                      block
                      loading={busy}
                      onClick={() => void finish()}
                      icon={<ArrowRight className="h-4 w-4" />}
                    >
                      Empezar a contar
                    </Button>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-line" />
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                    o pruébalo sin conectar
                  </span>
                  <div className="h-px flex-1 bg-line" />
                </div>

                <Button
                  variant="secondary"
                  size="lg"
                  block
                  loading={demoBusy}
                  onClick={() => void startDemo()}
                  icon={!demoBusy ? <FlaskConical className="h-4 w-4" /> : undefined}
                >
                  Explorar con datos de demostración
                </Button>
              </div>
            </div>

            <details className="group mt-4 rounded-2xl border border-line bg-surface px-4 py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-ink">
                <span className="inline-flex items-center gap-2">
                  <Layers className="h-4 w-4 text-brand" />
                  Cómo instalar el backend en 4 pasos
                </span>
                <ChevronDown className="h-4 w-4 text-muted transition group-open:rotate-180" />
              </summary>
              <div className="mt-3 space-y-2.5 text-[11px] leading-relaxed text-muted">
                <p>
                  <span className="font-bold text-ink">1.</span> Abre tu planilla de Google Sheets
                  → <span className="font-medium text-ink">Extensiones → Apps Script</span>.
                </p>
                <p>
                  <span className="font-bold text-ink">2.</span> Pega el archivo{' '}
                  <a
                    href={scriptUrl}
                    download="Code.gs"
                    className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
                  >
                    Code.gs <Download className="h-3 w-3" />
                  </a>{' '}
                  y ejecuta la función <code className="rounded bg-surface-2 px-1">configurar</code>.
                </p>
                <p>
                  <span className="font-bold text-ink">3.</span> Implementa como{' '}
                  <span className="font-medium text-ink">Aplicación web</span>, acceso «Cualquier
                  persona» y copia la URL <code className="rounded bg-surface-2 px-1">/exec</code>.
                </p>
                <p>
                  <span className="font-bold text-ink">4.</span> Pega aquí la URL y el token que
                  te muestra el instalador. Listo.
                </p>
                <div className="flex items-start gap-2 rounded-xl border border-info/20 bg-info-soft px-3 py-2 text-info">
                  <Barcode className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    El catálogo puede ser cualquier pestaña: detectamos los encabezados de SKU,
                    código de barras, descripción, stock y ubicación.
                  </span>
                </div>
              </div>
            </details>

            <p className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] text-muted">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" /> Datos cifrados en tránsito
              </span>
              <span className="inline-flex items-center gap-1">
                <WifiOff className="h-3 w-3" /> Offline real
              </span>
              <span className="inline-flex items-center gap-1">
                <Hand className="h-3 w-3" /> Hecho para bodega
              </span>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
