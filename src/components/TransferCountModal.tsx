import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Mail,
  PackageCheck,
  PackageOpen,
  RefreshCw,
  Search,
  Sparkles,
  Unlink,
  X,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { Toggle } from './ui/Toggle';
import { InlineScanner } from './InlineScanner';
import { searchGmailMessages, type GmailMessageItem } from '../lib/api';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../lib/barcode';
import { cn } from '../lib/cn';
import { feedback } from '../lib/feedback';
import { formatNumber } from '../lib/format';
import {
  buildGmailSearchUrl,
  packageMatchesScanKey,
  parsePackageBarcode,
} from '../lib/packages';
import {
  buildTransferGmailQuery,
  dedupeTransfers,
  findMissingTransferTokens,
  findPreloadedTransfersForTokens,
  matchTransferToTokens,
  parsePastedStockTransfer,
  parseStockTransferMessage,
  resolveShipmentTransferLookup,
  type ParsedStockTransfer,
} from '../lib/stockTransferEmail';
import { toast } from '../lib/toast';
import { shallowEqual, store, useAppSelector } from '../store/appStore';
import type { CountSession, SessionMode } from '../types';

export function TransferCountModal({
  open,
  initialCode,
  onClose,
  onCreated,
  onOpenExisting,
}: {
  open: boolean;
  initialCode?: string;
  onClose: () => void;
  onCreated: (session: CountSession) => void;
  onOpenExisting: (session: CountSession) => void;
}) {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      manifests: s.manifests,
      packages: s.packages,
      preloadedTransfers: s.preloadedTransfers,
      products: s.products,
      sessions: s.sessions,
      online: s.online,
    }),
    shallowEqual,
  );
  const { config, manifests, packages, preloadedTransfers, products, sessions } = state;
  const inputRef = useRef<HTMLInputElement>(null);

  const [scanInput, setScanInput] = useState('');
  const [activeQueryInput, setActiveQueryInput] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [pinnedPackageContext, setPinnedPackageContext] = useState<{
    shipment: string;
    packageNumber?: string;
    manifestNumber?: string;
    recipient?: string;
    justAutoRegistered?: boolean;
  } | null>(null);

  const [searchingGmail, setSearchingGmail] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [needsBridgeUpgrade, setNeedsBridgeUpgrade] = useState(false);
  const [gmailRawCount, setGmailRawCount] = useState<number | null>(null);
  const [gmailTransfers, setGmailTransfers] = useState<ParsedStockTransfer[]>([]);
  const [fromPreload, setFromPreload] = useState(false);
  const [selectedTransferIdx, setSelectedTransferIdx] = useState(0);
  const [combineAll, setCombineAll] = useState(true);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const [mode, setMode] = useState<SessionMode>('guided');
  const [trackExpiry, setTrackExpiry] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const gmailReady = Boolean(
    config.gmailManifestsEnabled &&
      (config.gmailBridgeUrl ?? '').trim() &&
      !config.demo &&
      state.online,
  );

  const autoResolvedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      autoResolvedRef.current = null;
      setPinnedPackageContext(null);
      return;
    }
    setScanInput('');
    setActiveQueryInput('');
    setCameraOpen(false);
    setPinnedPackageContext(null);
    setSearchingGmail(false);
    setGmailError(null);
    setNeedsBridgeUpgrade(false);
    setGmailRawCount(null);
    setGmailTransfers([]);
    setFromPreload(false);
    setSelectedTransferIdx(0);
    setCombineAll(true);
    setPasteOpen(false);
    setPasteText('');
    setMode('guided');
    setTrackExpiry(config.expiryBridgeEnabled !== false);
    setCreating(false);
    setCreateError(null);
  }, [config.expiryBridgeEnabled, open]);

  const lookup = useMemo(
    () => resolveShipmentTransferLookup(activeQueryInput, manifests, packages, sessions),
    [activeQueryInput, manifests, packages, sessions],
  );

  const effectiveShipment = lookup.shipment || pinnedPackageContext?.shipment;
  const effectivePackageNumber = lookup.shipment
    ? lookup.packageNumber
    : pinnedPackageContext?.packageNumber;
  const effectiveManifestNumber =
    lookup.manifest?.manifestNumber || pinnedPackageContext?.manifestNumber;
  const effectiveRecipient = lookup.recipient || pinnedPackageContext?.recipient;

  const effectiveMatchingSessions = useMemo(() => {
    if (lookup.matchingSessions.length > 0 || !pinnedPackageContext?.shipment) {
      return lookup.matchingSessions;
    }
    const ship = pinnedPackageContext.shipment;
    return sessions
      .filter(
        (s) =>
          !s.deletedAt && `${s.name} ${s.scopeLabel ?? ''} ${s.notes}`.includes(ship),
      )
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }, [lookup.matchingSessions, pinnedPackageContext?.shipment, sessions]);

  const catalogIndex = useMemo(() => buildCatalogIndex(products), [products]);

  const pastedTransfer = useMemo(
    () => (pasteText.trim() ? parsePastedStockTransfer(pasteText) : null),
    [pasteText],
  );

  const usingCombined = Boolean(
    gmailTransfers.length > 1 && combineAll && !(pasteOpen && pastedTransfer),
  );

  const activeTransfers = useMemo<ParsedStockTransfer[]>(() => {
    if (pasteOpen && pastedTransfer) return [pastedTransfer];
    if (gmailTransfers.length > 1 && combineAll) return gmailTransfers;
    const single = gmailTransfers[selectedTransferIdx] ?? pastedTransfer;
    return single ? [single] : [];
  }, [combineAll, gmailTransfers, pasteOpen, pastedTransfer, selectedTransferIdx]);

  const selectedTransfer: ParsedStockTransfer | null = activeTransfers[0] ?? null;

  const previewItems = useMemo(() => {
    const byCode = new Map<
      string,
      {
        code: string;
        description: string;
        quantity: number;
        lots: ParsedStockTransfer['items'][number]['lots'];
        guideTags: string[];
      }
    >();

    for (const guide of activeTransfers) {
      const gTag = guide.guideNumber
        ? `G. ${guide.guideNumber}`
        : guide.baseDocument
          ? `Doc. ${guide.baseDocument}`
          : 'Guía';
      for (const item of guide.items) {
        const cleanCode = normalizeCode(item.code).replace(/\s+/g, '');
        if (!cleanCode) continue;
        const existing = byCode.get(cleanCode);
        if (existing) {
          existing.quantity += item.quantity;
          existing.lots = [...existing.lots, ...item.lots];
          if (!existing.guideTags.includes(gTag)) existing.guideTags.push(gTag);
        } else {
          byCode.set(cleanCode, {
            code: cleanCode,
            description: item.description,
            quantity: item.quantity,
            lots: [...item.lots],
            guideTags: [gTag],
          });
        }
      }
    }

    return [...byCode.values()];
  }, [activeTransfers]);

  const combinedTotalUnits = useMemo(
    () => activeTransfers.reduce((sum, g) => sum + g.totalUnits, 0),
    [activeTransfers],
  );

  const sharedSkuCount = useMemo(
    () => (usingCombined ? previewItems.filter((item) => item.guideTags.length > 1).length : 0),
    [previewItems, usingCombined],
  );

  const newCatalogCount = useMemo(() => {
    let missing = 0;
    for (const item of previewItems) {
      if (!findProductByCode(catalogIndex, item.code)) missing += 1;
    }
    return missing;
  }, [catalogIndex, previewItems]);

  const runGmailSearch = useCallback(
    async (tokens: string[], options?: { existing?: ParsedStockTransfer[] }) => {
      const existing = options?.existing ?? [];
      const q = buildTransferGmailQuery(tokens);
      if (!q) return;
      if (!config.gmailManifestsEnabled || !(config.gmailBridgeUrl ?? '').trim()) {
        if (existing.length === 0) setPasteOpen(true);
        return;
      }
      if (config.demo || !state.online) {
        if (existing.length === 0) {
          setGmailError(
            config.demo
              ? 'En modo demo no se consulta Gmail en vivo. Puedes pegar la tabla del correo abajo.'
              : 'Sin conexión a internet. Puedes pegar la tabla del correo abajo.',
          );
          setPasteOpen(true);
        }
        return;
      }

      setSearchingGmail(true);
      setGmailError(null);
      setNeedsBridgeUpgrade(false);
      setGmailRawCount(null);
      if (existing.length === 0) {
        setGmailTransfers([]);
        setFromPreload(false);
        setSelectedTransferIdx(0);
      }

      try {
        const res = await searchGmailMessages(
          {
            url: (config.gmailBridgeUrl ?? '').trim(),
            token: (config.gmailBridgeToken ?? '').trim(),
          },
          { q, days: 90, limit: Math.min(16, Math.max(8, tokens.length * 3)) },
        );
        setGmailRawCount(res.items.length);
        const parsed = res.items
          .map((item: GmailMessageItem) => parseStockTransferMessage(item))
          .filter((item): item is ParsedStockTransfer => item !== null);
        const mergedList = dedupeTransfers([...existing, ...parsed]);
        setGmailTransfers(mergedList);
        setSelectedTransferIdx(0);
        setCombineAll(mergedList.length > 1);
        setFromPreload(existing.length > 0 && parsed.length === 0);
        if (parsed.length > 0) {
          for (const transfer of parsed) {
            const matched = matchTransferToTokens(transfer, tokens);
            await store.savePreloadedTransfers([transfer], matched);
          }
        } else if (mergedList.length === 0) {
          setPasteOpen(true);
        }
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        if (/no soportada|unsupported|gmail_messages/i.test(message)) {
          setNeedsBridgeUpgrade(true);
          setGmailError(
            'Tu script GmailBridge.gs aún no incluye la acción «gmail_messages» (v1.3.0). Actualiza GmailBridge en Apps Script o pega la tabla del correo aquí abajo.',
          );
        } else {
          setGmailError(message);
        }
        if (existing.length === 0) setPasteOpen(true);
      } finally {
        setSearchingGmail(false);
      }
    },
    [config.demo, config.gmailBridgeToken, config.gmailBridgeUrl, config.gmailManifestsEnabled, state.online],
  );

  const handleResolveCode = useCallback(
    (rawCode: string) => {
      const clean = normalizeCode(rawCode);
      if (!clean) return;
      setScanInput(clean);
      setActiveQueryInput(clean);
      setCreateError(null);
      setGmailError(null);
      setNeedsBridgeUpgrade(false);
      setGmailRawCount(null);
      setPasteOpen(false);
      feedback('ok', { sound: config.sound, vibrate: config.vibrate });

      const parsed = parsePackageBarcode(clean);
      const resolved = resolveShipmentTransferLookup(clean, manifests, packages, sessions);
      let justAutoRegistered = false;

      if (parsed.kind === 'carrier' && parsed.formatted) {
        const alreadyRegistered = packages.some(
          (pkg) => !pkg.deletedAt && packageMatchesScanKey(pkg, parsed),
        );
        if (!alreadyRegistered) {
          justAutoRegistered = true;
          void store
            .addPackageScan(parsed.formatted)
            .then((saved) => {
              if (saved) {
                toast.success(
                  'Bulto registrado en Bultos cerrados',
                  `Envío ${parsed.shipment ?? ''}${parsed.packageNumber ? ` · Bulto #${parsed.packageNumber}` : ''}`,
                );
              }
            })
            .catch(() => {});
        }
      }

      if (resolved.shipment) {
        setPinnedPackageContext({
          shipment: resolved.shipment,
          packageNumber: resolved.packageNumber,
          manifestNumber: resolved.manifest?.manifestNumber,
          recipient: resolved.recipient,
          justAutoRegistered,
        });
      }

      if (resolved.searchTokens.length > 0) {
        const cached = findPreloadedTransfersForTokens(preloadedTransfers, resolved.searchTokens);
        const missingTokens = findMissingTransferTokens(cached, resolved.searchTokens);
        if (cached.length > 0) {
          setGmailTransfers(cached);
          setSelectedTransferIdx(0);
          setCombineAll(cached.length > 1);
          setFromPreload(true);
          // Si el envío tiene 2+ referencias y solo parte está precargada, buscar únicamente las faltantes.
          if (missingTokens.length > 0) {
            void runGmailSearch(missingTokens, { existing: cached });
          }
          return;
        }
        setGmailTransfers([]);
        setFromPreload(false);
        void runGmailSearch(resolved.searchTokens);
      } else {
        setGmailTransfers([]);
        setFromPreload(false);
      }
    },
    [config.sound, config.vibrate, manifests, packages, preloadedTransfers, runGmailSearch, sessions],
  );

  useEffect(() => {
    if (!open || !initialCode?.trim()) return;
    const clean = normalizeCode(initialCode);
    if (!clean || autoResolvedRef.current === clean) return;
    autoResolvedRef.current = clean;
    handleResolveCode(clean);
  }, [handleResolveCode, initialCode, open]);

  const submitScanForm = () => {
    const clean = normalizeCode(scanInput);
    if (!clean) return;
    handleResolveCode(clean);
  };

  const handleCreateSession = async () => {
    if (activeTransfers.length === 0) return;
    setCreateError(null);
    setCreating(true);
    try {
      const session = await store.createTransferSession({
        transfer: activeTransfers[0],
        transfers: activeTransfers,
        mode,
        shipment: effectiveShipment,
        reference: lookup.referenceRaw,
        manifestNumber: effectiveManifestNumber,
        trackExpiry,
      });
      toast.success(
        usingCombined ? `Conteo multi-guía listo (${activeTransfers.length})` : 'Conteo de guía listo',
        `${formatNumber(previewItems.length)} productos · ${formatNumber(combinedTotalUnits)} un.`,
      );
      onClose();
      onCreated(session);
    } catch (caught) {
      setCreateError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Contar desde bulto o guía"
      subtitle="Pistolea la etiqueta de CorreosChile o ingresa la referencia para cargar los productos de la Transferencia de Stock."
      icon={<PackageOpen className="h-5 w-5" />}
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={creating}
            disabled={activeTransfers.length === 0 || creating}
            onClick={() => void handleCreateSession()}
            icon={<Sparkles className="h-4 w-4" />}
          >
            {activeTransfers.length === 0
              ? 'Crear y contar'
              : usingCombined
                ? `Crear y contar (${activeTransfers.length} guías · ${formatNumber(combinedTotalUnits)} un.)`
                : `Crear y contar (${formatNumber(combinedTotalUnits)} un.)`}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {createError ? (
          <div className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger lg:text-sm">
            {createError}
          </div>
        ) : null}

        {/* Barra de escaneo / búsqueda */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitScanForm();
          }}
          className="space-y-2.5"
        >
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Barcode className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand" />
              <input
                ref={inputRef}
                type="text"
                inputMode="numeric"
                enterKeyHint="search"
                value={scanInput}
                onChange={(event) => setScanInput(event.target.value)}
                placeholder="Etiqueta Correos (26 dígitos), envío o referencia…"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-11 w-full rounded-xl border border-line bg-surface pl-9 pr-9 font-mono text-sm text-ink outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/20 dark:border-[#525260] dark:bg-[#101013]"
              />
              {scanInput ? (
                <button
                  type="button"
                  onClick={() => {
                    setScanInput('');
                    inputRef.current?.focus();
                  }}
                  aria-label="Limpiar código ingresado"
                  title="Limpiar"
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>
            <Button
              type="button"
              variant={cameraOpen ? 'soft' : 'secondary'}
              onClick={() => setCameraOpen((prev) => !prev)}
              aria-label={cameraOpen ? 'Cerrar cámara' : 'Escanear con cámara'}
              title={cameraOpen ? 'Cerrar cámara' : 'Escanear con cámara'}
              className="h-11 shrink-0 px-3"
              icon={<Camera className="h-4 w-4" />}
            >
              <span className="hidden sm:inline">{cameraOpen ? 'Ocultar' : 'Cámara'}</span>
            </Button>
            <Button
              type="submit"
              disabled={!scanInput.trim() || searchingGmail}
              loading={searchingGmail}
              className="h-11 shrink-0"
              icon={<Search className="h-4 w-4" />}
            >
              Buscar
            </Button>
          </div>

          {cameraOpen ? (
            <InlineScanner
              enabled={open && cameraOpen}
              initialFacing={config.cameraFacing}
              onScan={(code) => {
                setCameraOpen(false);
                handleResolveCode(code);
              }}
            />
          ) : null}
        </form>

        {/* Resultado del cruce con Bultos cerrados / Manifiestos */}
        {lookup.inputKind !== 'empty' ? (
          <div className="rounded-2xl border border-line bg-surface-2/70 p-3.5 dark:border-[#4b4b58]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">
                  Cruce de bulto y manifiesto
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-ink">
                  {effectiveShipment
                    ? `Envío ${effectiveShipment}${effectivePackageNumber ? ` · Bulto ${effectivePackageNumber}` : ''}`
                    : `Referencia ${lookup.rawInput}`}
                </p>
                {!lookup.shipment && pinnedPackageContext ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span>
                      Búsqueda actual: <strong className="font-mono text-ink">{lookup.rawInput}</strong> (quedará vinculada a este envío)
                    </span>
                    <button
                      type="button"
                      onClick={() => setPinnedPackageContext(null)}
                      className="inline-flex items-center gap-1 font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
                    >
                      <Unlink className="h-3 w-3" />
                      Desvincular envío
                    </button>
                  </div>
                ) : null}
                <p className="mt-1 text-xs text-muted">
                  {lookup.referenceRaw ? (
                    <>
                      Referencia: <strong className="text-ink">{lookup.referenceRaw}</strong>
                    </>
                  ) : (
                    'Sin referencia de manifiesto cargada aún para este envío.'
                  )}
                  {effectiveManifestNumber ? ` · Manifiesto ${effectiveManifestNumber}` : ''}
                  {effectiveRecipient ? ` · ${effectiveRecipient}` : ''}
                  {lookup.dispatchOrders.length > 0
                    ? ` · Orden ${lookup.dispatchOrders.join(', ')}`
                    : ''}
                </p>
                {pinnedPackageContext?.justAutoRegistered ? (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-success">
                    <PackageCheck className="h-3.5 w-3.5 shrink-0" />
                    Bulto {pinnedPackageContext.packageNumber ? `#${pinnedPackageContext.packageNumber} ` : ''}registrado automáticamente en Bultos cerrados.
                  </p>
                ) : null}
              </div>
              {lookup.searchTokens.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {gmailReady ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={searchingGmail}
                      onClick={() => void runGmailSearch(lookup.searchTokens)}
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                    >
                      {fromPreload ? 'Actualizar de Gmail' : 'Buscar en Gmail'}
                    </Button>
                  ) : null}
                  {lookup.searchTokens.slice(0, 2).map((token) => (
                    <a
                      key={token}
                      href={buildGmailSearchUrl(token)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-brand-strong transition hover:border-brand/45 dark:border-[#525260] dark:text-brand"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      {token}
                      <ExternalLink className="h-3 w-3 opacity-70" />
                    </a>
                  ))}
                </div>
              ) : null}
            </div>

            {effectiveMatchingSessions.length > 0 ? (
              <div className="mt-3 rounded-xl border border-brand/35 bg-brand-soft/60 p-2.5">
                <p className="text-xs font-bold text-brand-strong dark:text-brand">
                  Ya existe un conteo asociado ({effectiveMatchingSessions[0].name})
                </p>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted">
                    #{effectiveMatchingSessions[0].code} ·{' '}
                    {effectiveMatchingSessions[0].status === 'open' ? 'Sesión abierta' : 'Sesión cerrada'} ·{' '}
                    {formatNumber(effectiveMatchingSessions[0].expectedTotal)} un. esperadas
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      onClose();
                      onOpenExisting(effectiveMatchingSessions[0]);
                    }}
                    iconRight={<ArrowRight className="h-3.5 w-3.5" />}
                  >
                    Abrir conteo existente
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Estado de la consulta a Gmail */}
        {searchingGmail ? (
          <div className="flex items-center gap-2.5 rounded-2xl border border-info/25 bg-info-soft px-3.5 py-3 text-xs text-info">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
            <span>Buscando el correo «Transferencia de Stock» en Gmail…</span>
          </div>
        ) : null}

        {gmailError ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-warning/30 bg-warning-soft px-3.5 py-3 text-xs text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex-1 space-y-1">
              <p className="font-semibold">{gmailError}</p>
              {needsBridgeUpgrade ? (
                <p className="opacity-90">
                  Puedes copiar el código actualizado desde{' '}
                  <strong>Ajustes → GmailBridge.gs</strong> e implementarlo en Apps Script para
                  descargar guías automáticamente.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {!searchingGmail &&
        !gmailError &&
        gmailRawCount !== null &&
        gmailTransfers.length === 0 ? (
          <div className="rounded-2xl border border-line bg-surface-2 px-3.5 py-3 text-xs text-muted">
            {gmailRawCount === 0
              ? 'No se encontraron correos recientes en Gmail con esa referencia.'
              : `Se encontraron ${gmailRawCount} correo(s), pero ninguno contenía la tabla de productos de Transferencia de Stock.`}{' '}
            Puedes abrir el correo en Gmail arriba o pegar su tabla aquí abajo.
          </div>
        ) : null}

        {/* Selector cuando el envío o referencia tiene más de una guía */}
        {gmailTransfers.length > 1 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted">
                Guías encontradas ({gmailTransfers.length})
              </p>
              <span className="text-[11px] text-muted">
                El sistema asigna cada producto a su guía al contar
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setCombineAll(true);
                setPasteOpen(false);
              }}
              className={cn(
                'flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition',
                usingCombined
                  ? 'border-brand/60 bg-brand-soft/65 ring-1 ring-brand/25'
                  : 'border-line bg-surface hover:bg-surface-2',
              )}
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink">
                  Todas juntas ({gmailTransfers.length} guías en un solo conteo)
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Ideal si el bulto viene mezclado · llena cada guía en orden hasta su esperado
                </p>
              </div>
              <span className="tabular shrink-0 text-xs font-bold text-brand-strong dark:text-brand">
                {formatNumber(gmailTransfers.reduce((sum, g) => sum + g.totalUnits, 0))} un.
              </span>
            </button>

            <div className="grid gap-2 sm:grid-cols-2">
              {gmailTransfers.map((item, idx) => {
                const active = !usingCombined && idx === selectedTransferIdx;
                return (
                  <button
                    key={`${item.messageId ?? idx}-${item.guideNumber}-${item.baseDocument}`}
                    type="button"
                    onClick={() => {
                      setCombineAll(false);
                      setSelectedTransferIdx(idx);
                      setPasteOpen(false);
                    }}
                    className={cn(
                      'rounded-xl border p-2.5 text-left transition',
                      active
                        ? 'border-brand/55 bg-brand-soft/60 ring-1 ring-brand/25'
                        : 'border-line bg-surface hover:bg-surface-2',
                    )}
                  >
                    <p className="text-xs font-bold text-ink">
                      {item.guideNumber ? `Solo Guía ${item.guideNumber}` : 'Solo esta guía'}
                      {item.baseDocument ? ` · Doc. ${item.baseDocument}` : ''}
                    </p>
                    <p className="tabular mt-0.5 text-[11px] text-muted">
                      {formatNumber(item.items.length)} SKU · {formatNumber(item.totalUnits)} un.
                      {item.transferDate ? ` · ${item.transferDate}` : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Opción manual: pegar tabla o texto del correo */}
        <div className="rounded-2xl border border-line bg-surface">
          <button
            type="button"
            onClick={() => setPasteOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-ink transition hover:bg-surface-2/60"
          >
            <span className="inline-flex items-center gap-2">
              <ClipboardPaste className="h-4 w-4 text-brand" />
              Pegar tabla o texto del correo manualmente
            </span>
            <span className="text-[11px] text-muted">{pasteOpen ? 'Ocultar' : 'Mostrar'}</span>
          </button>
          {pasteOpen ? (
            <div className="space-y-2 border-t border-line p-3.5">
              <textarea
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                rows={4}
                placeholder="Copia el contenido del correo Transferencia de Stock (encabezado y tabla de productos) y pégalo aquí…"
                className="w-full rounded-xl border border-line bg-surface-2/50 px-3 py-2 font-mono text-xs text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 dark:border-[#525260] dark:bg-[#101013]"
              />
              {pasteText.trim() && !pastedTransfer ? (
                <p className="text-[11px] text-warning">
                  No se reconocieron filas con Código y Cantidad. Asegúrate de copiar también los encabezados o filas de la tabla.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Vista previa de la(s) guía(s) lista(s) para contar */}
        {selectedTransfer ? (
          <div className="space-y-3 rounded-2xl border border-brand/35 bg-surface p-3.5 shadow-2xs">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                  <h3 className="text-sm font-bold text-ink">
                    {usingCombined
                      ? `${activeTransfers.length} Guías combinadas · ${activeTransfers
                          .map((g) => g.guideNumber)
                          .filter(Boolean)
                          .join(' + ')}`
                      : selectedTransfer.guideNumber
                        ? `Guía ${selectedTransfer.guideNumber}`
                        : 'Transferencia de Stock'}
                    {!usingCombined && selectedTransfer.baseDocument
                      ? ` · Doc. Base ${selectedTransfer.baseDocument}`
                      : ''}
                  </h3>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {usingCombined
                    ? activeTransfers
                        .map((g) =>
                          [
                            g.guideNumber ? `G. ${g.guideNumber}` : 'Guía',
                            g.baseDocument ? `Doc. ${g.baseDocument}` : '',
                            `${formatNumber(g.totalUnits)} un.`,
                          ]
                            .filter(Boolean)
                            .join(' · '),
                        )
                        .join('  |  ')
                    : [
                        selectedTransfer.transferDate ? `Fecha: ${selectedTransfer.transferDate}` : '',
                        selectedTransfer.originWarehouse
                          ? `Origen ${selectedTransfer.originWarehouse}`
                          : '',
                        selectedTransfer.destinationStore
                          ? `Local ${selectedTransfer.destinationStore}`
                          : '',
                        selectedTransfer.operator ? `Op. ${selectedTransfer.operator}` : '',
                        selectedTransfer.status || '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Productos listos para recepción'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {fromPreload ? (
                  <Badge tone="success">Precargada</Badge>
                ) : null}
                <Badge tone="brand">
                  {formatNumber(previewItems.length)} SKU ·{' '}
                  {formatNumber(combinedTotalUnits)} un.
                </Badge>
              </div>
            </div>

            {sharedSkuCount > 0 ? (
              <p className="rounded-xl bg-brand-soft/60 px-3 py-2 text-[11px] text-brand-strong dark:text-brand">
                {sharedSkuCount} producto{sharedSkuCount === 1 ? '' : 's'} se repite
                {sharedSkuCount === 1 ? '' : 'n'} en más de una guía: al escanear se completa
                primero la primera guía hasta su cantidad esperada y el resto pasa a la siguiente.
              </p>
            ) : null}

            {newCatalogCount > 0 ? (
              <p className="flex items-center gap-1.5 rounded-xl bg-info-soft px-3 py-2 text-[11px] text-info">
                <FileText className="h-3.5 w-3.5 shrink-0" />
                {newCatalogCount} código{newCatalogCount === 1 ? '' : 's'} de la guía aún no
                estaba{newCatalogCount === 1 ? '' : 'n'} en el catálogo local; se registrará
                {newCatalogCount === 1 ? '' : 'n'} automáticamente para poder pistolearlo
                {newCatalogCount === 1 ? '' : 's'}.
              </p>
            ) : null}

            {/* Modalidad */}
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    value: 'guided' as const,
                    icon: Eye,
                    label: 'Conteo guiado (muestra esperado)',
                  },
                  {
                    value: 'blind' as const,
                    icon: EyeOff,
                    label: 'Conteo a ciegas',
                  },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = mode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setMode(opt.value)}
                    className={cn(
                      'flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition',
                      active
                        ? 'border-brand/50 bg-brand-soft text-brand-strong dark:text-brand'
                        : 'border-line bg-surface-2 text-muted hover:text-ink',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Toma de vencimientos (activada por defecto en guías/facturas, desactivable aquí) */}
            {config.expiryBridgeEnabled !== false ? (
              <div className="rounded-xl border border-line bg-surface-2/60 px-3">
                <Toggle
                  checked={trackExpiry}
                  onChange={setTrackExpiry}
                  label="Registrar vencimientos (mes / año)"
                  description="Pide mes y año en el primer escaneo de cada producto y los envía a VENCIMIENTOS."
                />
              </div>
            ) : null}

            {/* Tabla previa */}
            <div className="thin-scrollbar max-h-56 overflow-y-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-line bg-surface-2 text-[10px] font-bold uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-2.5 py-2">Código</th>
                    <th className="px-2.5 py-2">Descripción</th>
                    <th className="px-2.5 py-2 text-right">Cant.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {previewItems.map((item) => (
                    <tr key={item.code} className="bg-surface">
                      <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11px] font-semibold text-ink">
                        {item.code}
                      </td>
                      <td className="px-2.5 py-2 text-ink">
                        <p className="line-clamp-2 leading-snug">{item.description}</p>
                        {usingCombined ? (
                          <p className="mt-0.5 text-[10px] font-semibold text-brand-strong dark:text-brand">
                            {item.guideTags.join(' + ')}
                          </p>
                        ) : null}
                        {item.lots.length > 0 ? (
                          <p className="mt-0.5 text-[10px] text-muted">
                            {item.lots
                              .map(
                                (l) =>
                                  `Lote ${l.lot}${l.expiry ? ` · Venc. ${l.expiry}` : ''} (${formatNumber(l.quantity)})`,
                              )
                              .join(' · ')}
                          </p>
                        ) : null}
                      </td>
                      <td className="tabular whitespace-nowrap px-2.5 py-2 text-right font-bold text-ink">
                        {formatNumber(item.quantity)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
