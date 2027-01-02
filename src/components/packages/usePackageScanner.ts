import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScannerFlashSignal } from '../InlineScanner';
import type { ScanFeedbackAlert } from './ScanFeedbackOverlay';
import { store } from '../../store/appStore';
import { feedback } from '../../lib/feedback';
import { formatNumber } from '../../lib/format';
import {
  formatContainerShort,
  packageMatchesScanKey,
  parsePackageBarcode,
  resolvePackageParts,
  summarizePackageShipments,
  todayDateLabel,
} from '../../lib/packages';

const CONTAINER_PAIRING_WINDOW_MS = 3 * 60_000;

export type PackageInputSource = 'camera' | 'pda';

interface UsePackageScannerOptions {
  isTouchDevice: boolean;
  blockDuplicates: boolean;
  sound: boolean;
  vibrate: boolean;
  dateFilter: string;
  onDateFilterChange: (next: string) => void;
}

export function usePackageScanner({
  isTouchDevice,
  blockDuplicates,
  sound,
  vibrate,
  dateFilter,
  onDateFilterChange,
}: UsePackageScannerOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const demoSeqRef = useRef(0);
  const scanAlertTimerRef = useRef<number | null>(null);

  const [inputSource, setInputSource] = useState<PackageInputSource>(() =>
    isTouchDevice ? 'camera' : 'pda',
  );
  const [manualOpen, setManualOpen] = useState(() => !isTouchDevice);
  const [keyboardEnabled, setKeyboardEnabled] = useState(() => !isTouchDevice);
  const [codeInput, setCodeInput] = useState('');
  const [scannerPaused, setScannerPaused] = useState(false);
  const [flash, setFlash] = useState<ScannerFlashSignal | null>(null);
  const [scanAlert, setScanAlert] = useState<ScanFeedbackAlert | null>(null);

  const triggerScanAlert = useCallback((payload: Omit<ScanFeedbackAlert, 'key'>) => {
    if (scanAlertTimerRef.current !== null) {
      window.clearTimeout(scanAlertTimerRef.current);
    }
    const durationMs =
      payload.durationMs ??
      (payload.size === 'compact' ? 1500 : payload.tone === 'warning' ? 2300 : 1750);
    setScanAlert({ ...payload, key: Date.now(), durationMs });
    scanAlertTimerRef.current = window.setTimeout(() => {
      setScanAlert(null);
      scanAlertTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (scanAlertTimerRef.current !== null) {
        window.clearTimeout(scanAlertTimerRef.current);
      }
    };
  }, []);

  const focusInput = useCallback(
    (forceShow = false) => {
      if (inputSource === 'camera' && !manualOpen && !forceShow) return;
      window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 60);
    },
    [inputSource, manualOpen],
  );

  useEffect(() => {
    if (inputSource === 'camera') return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [inputSource]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const handleScan = useCallback(
    async (raw: string) => {
      const parsed = parsePackageBarcode(raw);
      if (!parsed.formatted) return;
      const currentDay = todayDateLabel();
      const todayLive = store
        .getSnapshot()
        .packages.filter((item) => !item.deletedAt && item.dateLabel === currentDay);
      const isDuplicate = todayLive.some((item) => packageMatchesScanKey(item, parsed));
      const shortCode =
        parsed.shipment && parsed.packageNumber
          ? `${parsed.shipment} · bulto ${parsed.packageNumber}`
          : parsed.kind === 'container' && parsed.containerCode
            ? `Contenedor ${formatContainerShort(parsed.containerCode)}`
            : parsed.kind === 'order' && parsed.orderNumber
              ? `Orden ${parsed.orderNumber}`
              : parsed.formatted;

      if (isDuplicate && blockDuplicates) {
        const headline =
          parsed.kind === 'container'
            ? 'Contenedor ya pisteado'
            : parsed.kind === 'order'
              ? 'Orden ya pisteada'
              : 'Bulto ya pisteado';
        triggerScanAlert({
          tone: 'duplicate',
          headline,
          subtitle: 'Bloqueado · no se volvió a sumar',
          code: shortCode,
          flash: 'double',
          size: 'prominent',
        });
        setFlash({
          key: Date.now(),
          kind: 'duplicate',
          title: `Ya pisteado hoy · ${shortCode}`,
        });
        feedback('duplicate', { sound, vibrate });
        if (dateFilter !== 'all' && dateFilter !== currentDay) {
          onDateFilterChange(currentDay);
        }
        focusInput();
        return;
      }

      const sortedDesc = [...todayLive].sort((a, b) => b.createdAt - a.createdAt);
      const previousScan = sortedDesc[0];
      const latestParts = previousScan ? resolvePackageParts(previousScan) : null;
      const elapsedSinceLast = previousScan ? Date.now() - previousScan.createdAt : Infinity;
      const withinPairingWindow = Boolean(
        previousScan && elapsedSinceLast <= CONTAINER_PAIRING_WINDOW_MS,
      );

      // Vinculación automática hasta 3 etiquetas en un solo bulto (sin contar doble):
      // A) Orden de Despacho Knop Laboratorios (ej. 257077) -> se repite entre bultos del mismo pedido
      if (parsed.kind === 'order' && parsed.orderNumber) {
        const isLatestOrderOnly = Boolean(
          previousScan &&
            latestParts &&
            !latestParts.shipment &&
            !latestParts.containerCode &&
            latestParts.orderNumber,
        );
        if (
          withinPairingWindow &&
          previousScan &&
          latestParts?.orderNumber === parsed.orderNumber &&
          (isLatestOrderOnly || elapsedSinceLast <= 5_000)
        ) {
          triggerScanAlert({
            tone: 'warning',
            headline: isLatestOrderOnly ? 'Orden lista' : 'Orden ya vinculada',
            subtitle: isLatestOrderOnly
              ? 'Escanea el contenedor o envío para vincular'
              : 'Este bulto ya tiene esta orden',
            code: `Orden ${parsed.orderNumber}`,
            flash: 'single',
            size: 'compact',
          });
          setFlash({
            key: Date.now(),
            kind: 'warn',
            title: isLatestOrderOnly
              ? `Orden ${parsed.orderNumber} lista · escanea el contenedor o envío`
              : `Este bulto ya tiene la Orden ${parsed.orderNumber}`,
          });
          feedback('warn', { sound, vibrate });
          focusInput();
          return;
        }
        if (
          withinPairingWindow &&
          previousScan &&
          latestParts &&
          !latestParts.orderNumber &&
          (latestParts.shipment || latestParts.containerCode)
        ) {
          const linked = await store.linkPackageOrder(previousScan.id, parsed.orderNumber);
          if (linked) {
            const targetLabel = latestParts.packageNumber
              ? `Bulto ${latestParts.packageNumber}`
              : latestParts.containerCode
                ? `Contenedor ${formatContainerShort(latestParts.containerCode)}`
                : `Envío ${latestParts.shipment}`;
            triggerScanAlert({
              tone: 'info',
              headline: 'Orden vinculada',
              subtitle: `Asociada a ${targetLabel}`,
              code: `Orden ${parsed.orderNumber}`,
              flash: 'none',
              size: 'compact',
            });
            setFlash({
              key: Date.now(),
              kind: 'match',
              title: `Orden ${parsed.orderNumber} vinculada a ${targetLabel}`,
            });
            feedback('match', { sound, vibrate });
            if (dateFilter !== 'all' && dateFilter !== linked.dateLabel) {
              onDateFilterChange(linked.dateLabel);
            }
            focusInput();
            return;
          }
        }
      }

      // B) Contenedor Knop (00...) leído después de CorreosChile o después de una Orden suelta
      if (
        !isDuplicate &&
        parsed.kind === 'container' &&
        parsed.containerCode &&
        withinPairingWindow &&
        previousScan &&
        !latestParts?.containerCode &&
        (latestParts?.shipment || latestParts?.orderNumber)
      ) {
        const linked = await store.linkPackageContainer(previousScan.id, parsed.containerCode);
        if (linked) {
          const targetLabel = latestParts?.packageNumber
            ? `Bulto ${latestParts.packageNumber}`
            : latestParts?.shipment
              ? `Envío ${latestParts.shipment}`
              : `Orden ${latestParts?.orderNumber}`;
          triggerScanAlert({
            tone: 'info',
            headline: 'Contenedor vinculado',
            subtitle: `Asociado a ${targetLabel}`,
            code: formatContainerShort(parsed.containerCode),
            flash: 'none',
            size: 'compact',
          });
          setFlash({
            key: Date.now(),
            kind: 'match',
            title: `Vinculado a ${targetLabel} · Contenedor ${formatContainerShort(parsed.containerCode)}`,
          });
          feedback('match', { sound, vibrate });
          if (dateFilter !== 'all' && dateFilter !== linked.dateLabel) {
            onDateFilterChange(linked.dateLabel);
          }
          focusInput();
          return;
        }
      }

      // C) CorreosChile leído después de un Contenedor Knop o de una Orden suelta
      if (
        !isDuplicate &&
        parsed.kind === 'carrier' &&
        withinPairingWindow &&
        previousScan &&
        !latestParts?.shipment &&
        (latestParts?.containerCode || latestParts?.orderNumber)
      ) {
        const prevCarrier = sortedDesc.find(
          (item) => item.id !== previousScan.id && resolvePackageParts(item).shipment,
        );
        const prevCarrierShipment = prevCarrier
          ? resolvePackageParts(prevCarrier).shipment
          : undefined;
        const attached = await store.attachCarrierToPackage(previousScan.id, parsed.raw);
        if (attached) {
          const snapshot = store.getSnapshot();
          const allLive = snapshot.packages.filter((item) => !item.deletedAt);
          const liveMf = snapshot.manifests.filter((item) => !item.deletedAt);
          const allSummaries = summarizePackageShipments(
            allLive,
            snapshot.config.packageExpectedByShipment,
            liveMf,
          );
          const activeShipment = parsed.shipment
            ? allSummaries.find((entry) => entry.shipment === parsed.shipment)
            : undefined;

          let prevIncomplete: {
            shipment: string;
            missingCount: number;
            missingSummary: string;
          } | null = null;
          if (
            prevCarrierShipment &&
            parsed.shipment &&
            prevCarrierShipment !== parsed.shipment
          ) {
            const prevSummary = allSummaries.find(
              (entry) => entry.shipment === prevCarrierShipment,
            );
            if (prevSummary && prevSummary.missingNumbers.length > 0) {
              prevIncomplete = {
                shipment: prevSummary.shipment,
                missingCount: prevSummary.missingNumbers.length,
                missingSummary: prevSummary.missingSummary,
              };
            }
          }

          const isCompleted = Boolean(
            activeShipment &&
              activeShipment.missingNumbers.length === 0 &&
              activeShipment.expectedTotal > 1,
          );
          const kind: 'ok' | 'match' = isCompleted ? 'match' : 'ok';

          const pairedSuffix = latestParts?.containerCode
            ? formatContainerShort(latestParts.containerCode)
            : `Orden ${latestParts?.orderNumber}`;

          let flashTitle: string;
          if (activeShipment && activeShipment.missingNumbers.length > 0) {
            const missingCount = activeShipment.missingNumbers.length;
            const faltaLabel =
              missingCount === 1
                ? `Falta 1 (${activeShipment.missingSummary})`
                : `Faltan ${missingCount} (${activeShipment.missingSummary})`;
            flashTitle =
              `Bulto ${parsed.packageNumber ?? ''} + ${pairedSuffix} · ${faltaLabel}`.trim();
          } else if (isCompleted && activeShipment) {
            const spanNote =
              activeShipment.dates.length > 1
                ? ` en ${activeShipment.dates.length} días`
                : '';
            flashTitle = `Envío ${activeShipment.shipment} completo${spanNote} (${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal})`;
          } else {
            flashTitle = `Bulto ${parsed.packageNumber ?? ''} vinculado a ${pairedSuffix}`.trim();
          }

          if (prevIncomplete) {
            triggerScanAlert({
              tone: 'warning',
              headline: 'Envío anterior incompleto',
              subtitle:
                prevIncomplete.missingCount === 1
                  ? `Faltó 1 bulto: ${prevIncomplete.missingSummary}`
                  : `Faltaron ${prevIncomplete.missingCount} bultos: ${prevIncomplete.missingSummary}`,
              code: `Envío ${prevIncomplete.shipment}`,
              flash: 'single',
              size: 'prominent',
            });
          } else if (isCompleted && activeShipment) {
            const spanNote =
              activeShipment.dates.length > 1
                ? ` (${activeShipment.dates.length} días)`
                : '';
            triggerScanAlert({
              tone: 'success',
              headline: 'Envío completo',
              subtitle: `${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal} bultos registrados${spanNote}`,
              code: activeShipment.shipment,
              flash: 'single',
              size: 'prominent',
            });
          } else {
            triggerScanAlert({
              tone: 'info',
              headline: 'Etiqueta vinculada',
              subtitle: `Bulto ${parsed.packageNumber ?? ''} unido a ${pairedSuffix}`.trim(),
              code: parsed.shipment || undefined,
              flash: 'none',
              size: 'compact',
            });
          }

          setFlash({
            key: Date.now(),
            kind,
            title: flashTitle,
          });
          feedback(prevIncomplete ? 'warn' : kind, { sound, vibrate });
          if (dateFilter !== 'all' && dateFilter !== attached.dateLabel) {
            onDateFilterChange(attached.dateLabel);
          }
          focusInput();
          return;
        }
      }

      const prevShipment = previousScan ? resolvePackageParts(previousScan).shipment : undefined;

      const created = await store.addPackageScan(parsed.raw || parsed.formatted);
      if (!created) return;

      const snapshot = store.getSnapshot();
      const allLive = snapshot.packages.filter((item) => !item.deletedAt);
      const liveMf = snapshot.manifests.filter((item) => !item.deletedAt);
      const dayPackages = allLive.filter((item) => item.dateLabel === created.dateLabel);
      const nextCount = dayPackages.length;
      const allSummaries = summarizePackageShipments(
        allLive,
        snapshot.config.packageExpectedByShipment,
        liveMf,
      );
      const activeShipment = parsed.shipment
        ? allSummaries.find((entry) => entry.shipment === parsed.shipment)
        : undefined;

      let prevIncomplete: {
        shipment: string;
        missingCount: number;
        missingSummary: string;
      } | null = null;
      if (prevShipment && parsed.shipment && prevShipment !== parsed.shipment) {
        const prevSummary = allSummaries.find((entry) => entry.shipment === prevShipment);
        if (prevSummary && prevSummary.missingNumbers.length > 0) {
          prevIncomplete = {
            shipment: prevSummary.shipment,
            missingCount: prevSummary.missingNumbers.length,
            missingSummary: prevSummary.missingSummary,
          };
        }
      }

      const isCompleted = Boolean(
        !isDuplicate &&
          activeShipment &&
          activeShipment.missingNumbers.length === 0 &&
          activeShipment.expectedTotal > 1,
      );
      const kind: 'ok' | 'duplicate' | 'match' = isDuplicate
        ? 'duplicate'
        : isCompleted
          ? 'match'
          : 'ok';

      if (isDuplicate) {
        const headline =
          parsed.kind === 'container'
            ? 'Contenedor ya pisteado'
            : parsed.kind === 'order'
              ? 'Orden ya pisteada'
              : 'Bulto ya pisteado';
        triggerScanAlert({
          tone: 'duplicate',
          headline,
          subtitle: `Se registró repetido (#${formatNumber(nextCount)})`,
          code: shortCode,
          flash: 'double',
          size: 'prominent',
        });
      } else if (prevIncomplete) {
        triggerScanAlert({
          tone: 'warning',
          headline: 'Envío anterior incompleto',
          subtitle:
            prevIncomplete.missingCount === 1
              ? `Faltó 1 bulto: ${prevIncomplete.missingSummary}`
              : `Faltaron ${prevIncomplete.missingCount} bultos: ${prevIncomplete.missingSummary}`,
          code: `Envío ${prevIncomplete.shipment}`,
          flash: 'single',
          size: 'prominent',
        });
      } else if (isCompleted && activeShipment) {
        const spanNote =
          activeShipment.dates.length > 1
            ? ` (${activeShipment.dates.length} días)`
            : '';
        triggerScanAlert({
          tone: 'success',
          headline: 'Envío completo',
          subtitle: `${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal} bultos registrados${spanNote}`,
          code: activeShipment.shipment,
          flash: 'single',
          size: 'prominent',
        });
      }

      const recipientPrefix = activeShipment?.manifestRecipient
        ? `${activeShipment.manifestRecipient} · `
        : '';
      let flashTitle: string;
      if (isDuplicate) {
        flashTitle = `Repetido hoy · ${shortCode} (#${formatNumber(nextCount)})`;
      } else if (activeShipment && activeShipment.missingNumbers.length > 0) {
        const missingCount = activeShipment.missingNumbers.length;
        const faltaLabel =
          missingCount === 1
            ? `Falta 1 (${activeShipment.missingSummary})`
            : `Faltan ${missingCount} (${activeShipment.missingSummary})`;
        flashTitle = `${recipientPrefix}Bulto ${parsed.packageNumber ?? ''} · ${faltaLabel}`.trim();
      } else if (isCompleted && activeShipment) {
        const spanNote =
          activeShipment.dates.length > 1 ? ` en ${activeShipment.dates.length} días` : '';
        flashTitle = `${recipientPrefix}Envío ${activeShipment.shipment} completo${spanNote} (${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal})`;
      } else if (activeShipment?.manifestRecipient) {
        flashTitle = `${activeShipment.manifestRecipient} · Bulto #${formatNumber(nextCount)}`;
      } else if (parsed.kind === 'container') {
        flashTitle = `Contenedor #${formatNumber(nextCount)} · ${parsed.formatted}`;
      } else if (parsed.kind === 'order') {
        flashTitle = `Orden ${parsed.orderNumber} · escanea contenedor o envío`;
      } else {
        flashTitle = `Bulto #${formatNumber(nextCount)} · ${shortCode}`;
      }

      setFlash({
        key: Date.now(),
        kind,
        title: flashTitle,
      });
      feedback(prevIncomplete && !isDuplicate ? 'warn' : kind, { sound, vibrate });
      if (dateFilter !== 'all' && dateFilter !== created.dateLabel) {
        onDateFilterChange(created.dateLabel);
      }
      focusInput();
    },
    [blockDuplicates, dateFilter, focusInput, onDateFilterChange, sound, triggerScanAlert, vibrate],
  );

  const submitInput = useCallback(() => {
    const value = codeInput;
    setCodeInput('');
    if (value.trim()) void handleScan(value);
    else focusInput(true);
  }, [codeInput, focusInput, handleScan]);

  const toggleManualKeyboard = useCallback(() => {
    if (inputSource === 'camera') {
      const next = !manualOpen;
      setManualOpen(next);
      setKeyboardEnabled(next);
      if (next) {
        window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
      }
    } else {
      setKeyboardEnabled((prev) => !prev);
      focusInput(true);
    }
  }, [focusInput, inputSource, manualOpen]);

  const switchToCamera = useCallback(() => {
    setInputSource('camera');
    setManualOpen(false);
    setKeyboardEnabled(false);
  }, []);

  const switchToPda = useCallback(() => {
    setInputSource('pda');
    setManualOpen(true);
    setKeyboardEnabled(false);
    window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
  }, []);

  const simulateDemoScan = useCallback(() => {
    demoSeqRef.current += 1;
    const n = demoSeqRef.current;
    // Secuencia: bulto 004 + contenedor Knop + orden 257077 (vinculación en 3 pasos) + serie 008, 005, 002, 007
    const sequence = [
      '11012434017880082122963004',
      '00277925500000359352',
      '257077',
      '11012434017880082122963008',
      '11012434017880082122963005',
      '11012434017880082122963002',
      '11012434017880082122963007',
    ];
    const code =
      n <= sequence.length
        ? sequence[n - 1]
        : `11012434017880082122963${String(1 + n).padStart(3, '0')}`;
    void handleScan(code);
  }, [handleScan]);

  return {
    inputRef,
    inputSource,
    manualOpen,
    keyboardEnabled,
    codeInput,
    setCodeInput,
    scannerPaused,
    setScannerPaused,
    flash,
    scanAlert,
    focusInput,
    handleScan,
    submitInput,
    toggleManualKeyboard,
    switchToCamera,
    switchToPda,
    simulateDemoScan,
  };
}
