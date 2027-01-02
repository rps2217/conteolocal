import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  buildCatalogIndex,
  codeVariants,
  eanCheckDigit,
  findProductByCode,
  isValidEan,
  normalizeCode,
  parseBarcodeList,
  searchProducts,
} from '../src/lib/barcode';
import {
  aggregateEvents,
  buildReconciliation,
  filterReconciliation,
  formatDelta,
  movementLabel,
  sessionSkuCount,
  sessionUnits,
} from '../src/lib/aggregation';
import {
  normalizeEvent,
  normalizeManifestShipment,
  normalizeMovement,
  normalizePackageScan,
  normalizeSession,
} from '../src/lib/api';
import { buildDemoDataset } from '../src/lib/demo';
import { escapeCsv, safeFilename, toCsv } from '../src/lib/format';
import { matchesManifestTarget, parseCorreosManifestPdf } from '../src/lib/manifestPdf';
import {
  extractSubjectManifestInfo,
  parseDriveOcrResponse,
  parseOcrLinesToShipments,
} from '../src/lib/manifestLocalOcr';
import {
  buildCorreosTrackingUrl,
  buildGmailSearchUrl,
  buildShipmentGmailLookupTokens,
  buildShipmentPrintDetails,
  extractReferenceSearchTokens,
  formatMissingPackageRanges,
  formatPackageDateParts,
  isValidSscc18,
  packageBarcodeKey,
  packageMatchesScanKey,
  packageReportCsv,
  parsePackageBarcode,
  resolveFullCarrierBarcode,
  resolveMissingPackageBarcode,
  summarizePackageShipments,
} from '../src/lib/packages';
import { dimensionReportCsv, operatorReportCsv, sessionReportCsv } from '../src/lib/reports';
import {
  buildDispatchManifestEntry,
  extractInvoiceNumbers,
  isOrderDispatchManifest,
  parseKnopDispatchPdf,
} from '../src/lib/knopDispatchPdf';
import { extractOrderNumberFromDispatch } from '../src/lib/knopDispatchShared';
import {
  compareManifestGroupsByDate,
  decodeBase64ToBytes,
  matchesFilterField,
  normalizeManifestMatchText,
  parseManifestDateMs,
} from '../src/lib/manifestText';
import { shallowEqual } from '../src/lib/shallowEqual';
import {
  buildGmailAttachmentKey,
  buildImportedManifestIndex,
  resolveAttachmentAnalysis,
  trimAnalyzedAttachments,
  type PersistedAttachmentAnalysis,
} from '../src/lib/analyzedAttachments';
import { buildLabelManifestEntry } from '../src/lib/labelOcr';
import {
  canCloseSession,
  canDeleteSession,
  canEditReconciliation,
  canEditSession,
  canManageConnection,
  canPublishCatalog,
} from '../src/lib/permissions';
import { normalizeJoinCode, sessionCode, uid } from '../src/lib/ids';
import {
  buildEmailAnalysisState,
  cleanSenderName,
  formatFileSize,
} from '../src/components/manifest/manifestAnalysis';
import {
  buildTransferGmailQuery,
  collectPendingTransferTokens,
  dedupeTransfers,
  findMissingTransferTokens,
  findPreloadedTransfersForTokens,
  matchTransferToTokens,
  mergePreloadedTransfers,
  parsePastedStockTransfer,
  parseStockTransferMessage,
  resolveShipmentTransferLookup,
  transferCacheKey,
  type ParsedStockTransfer,
} from '../src/lib/stockTransferEmail';
import {
  allocateCountAcrossGuides,
  buildThermalCountTicketData,
  compactSessionTransferSnapshot,
  createSnapshotFromTransfers,
  extractTransferHeaderFromSession,
  formatGuideAllocationHint,
  mergeSessionTransferSnapshot,
  parseSessionTransferSnapshot,
  resolveSessionTransferSnapshot,
} from '../src/lib/thermalCountTicket';
import {
  buildLinkedSessionFields,
  buildLinkedTransferSnapshot,
  findUnlinkedOpenSessionForShipment,
  sessionHasShipmentLink,
  setSessionSkuQuantity,
} from '../src/store/sessionsSlice';
import {
  DEFAULT_ADMIN_PIN,
  DEFAULT_CONFIG,
  DEFAULT_MANIFEST_SENDERS,
  DEFAULT_OPERATOR_PIN,
  buildGmailDispatchQuery,
  buildGmailManifestQuery,
  loadConfig,
  parseManifestSenders,
  resolveAccessPins,
} from '../src/lib/storage';
import { canCloseSession, canDeleteSession, canEditReconciliation, canEditSession } from '../src/lib/permissions';
import { normalizeJoinCode, sessionCode } from '../src/lib/ids';
import { parseCatalogRows } from '../src/lib/excelCatalog';
import {
  buildCuVc,
  EXPIRY_QUICK_YEARS,
  extractExistingCuVcSet,
  extractGuideTheoreticalExpiries,
  getEndOfMonthFormatted,
  invalidateExpiryRemoteContextCache,
  isSessionExpiryCaptureEnabled,
  isValidExpiryMonth,
  isValidExpiryYear,
  padExpiryMonth,
  parseCatalogSheetLookup,
  parsePoliciesSheetLookup,
  parseTheoreticalExpiry,
  resolveExpiryProductBarcode,
  resolvePolicyForCatalogItem,
  syncPendingExpiriesBatch,
  toVencimientosRow14,
} from '../src/lib/expiryBridge';
import type {
  CatalogProduct,
  CountEvent,
  CountSession,
  ManifestShipment,
  PackageScan,
  ReconciliationRow,
  SessionSkuExpiry,
  StockMovement,
} from '../src/types';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(error instanceof Error ? error.stack : error);
  }
}

function section(name: string): void {
  console.log(`\n${name}`);
}

/* ------------------------------------------------------------------ */
/* Códigos de barras                                                   */
/* ------------------------------------------------------------------ */

section('Códigos de barras');

test('normalizeCode limpia controles, espacios y prefijo GS1', () => {
  assert.equal(normalizeCode('  ]C1 7801234567894 \n'), '7801234567894');
  assert.equal(normalizeCode('\u0000780123\t'), '780123');
  assert.equal(normalizeCode(''), '');
});

test('codeVariants tolera ceros iniciales y mayúsculas', () => {
  const variants = codeVariants('000123');
  assert.ok(variants.includes('000123'));
  assert.ok(variants.includes('123'));
  assert.ok(variants.includes('0000000000123'));
  assert.ok(codeVariants('abc').includes('ABC'));
});

test('eanCheckDigit e isValidEan calculan el dígito verificador', () => {
  assert.equal(eanCheckDigit('780123456789'), 4);
  assert.equal(isValidEan('7801234567894'), true);
  assert.equal(isValidEan('7801234567891'), false);
  assert.equal(isValidEan('123'), false);
});

test('parseBarcodeList separa múltiples códigos y elimina duplicados', () => {
  assert.deepEqual(parseBarcodeList('123, 456;789 | 123'), ['123', '456', '789']);
  assert.deepEqual(parseBarcodeList(['111', '222,333']), ['111', '222', '333']);
  assert.deepEqual(parseBarcodeList(''), []);
});

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

const PRODUCTS: CatalogProduct[] = [
  {
    sku: 'P-1',
    name: 'Paracetamol 500 mg',
    barcodes: ['7801234567894', '000111'],
    expectedQty: 10,
    hasStock: true,
    unit: 'caja',
    category: 'Analgésicos',
    location: 'Mueble A',
  },
  {
    sku: 'P-2',
    name: 'Ibuprofeno 400 mg',
    barcodes: ['7809876543210'],
    expectedQty: 5,
    hasStock: true,
    unit: 'caja',
    category: 'Antiinflamatorios',
    location: 'Mueble B',
  },
  {
    sku: 'P-3',
    name: 'Suero fisiológico',
    barcodes: ['7805555555555'],
    expectedQty: 0,
    hasStock: true,
    unit: 'botella',
    location: 'Bodega',
  },
];

section('Catálogo');

test('buildCatalogIndex encuentra por SKU, código y variante de ceros', () => {
  const index = buildCatalogIndex(PRODUCTS);
  assert.equal(findProductByCode(index, 'P-1')?.sku, 'P-1');
  assert.equal(findProductByCode(index, '7801234567894')?.sku, 'P-1');
  assert.equal(findProductByCode(index, '111')?.sku, 'P-1');
  assert.equal(findProductByCode(index, 'NO-EXISTE'), undefined);
});

test('searchProducts puntúa coincidencias y respeta el límite', () => {
  assert.equal(searchProducts(PRODUCTS, 'paracetamol')[0]?.sku, 'P-1');
  assert.equal(searchProducts(PRODUCTS, '7809876543210')[0]?.sku, 'P-2');
  assert.equal(searchProducts(PRODUCTS, 'analgésicos')[0]?.sku, 'P-1');
  assert.equal(searchProducts(PRODUCTS, 'zzz').length, 0);
  assert.equal(searchProducts(PRODUCTS, '', 2).length, 2);
});

test('parseCatalogRows detecta encabezados alternativos sin incluir la fila de títulos', () => {
  const rows = [
    ['Reporte de Inventario', '', '', ''],
    ['', 'SKU', 'Descripción', 'Stock', 'Código de barras'],
    ['', '00123', 'Paracetamol 500mg', '1.250', '7801234567894, 7800000000001'],
    ['', '00456', 'Ibuprofeno 400mg', '', ''],
  ];
  const parsed = parseCatalogRows(rows, 'Stock');
  assert.equal(parsed.products.length, 2);
  assert.equal(parsed.products[0].sku, '00123');
  assert.equal(parsed.products[0].expectedQty, 1250);
  assert.deepEqual(parsed.products[0].barcodes, ['00123', '7801234567894', '7800000000001']);
  assert.equal(parsed.emptyStockRows, 1);
});

/* ------------------------------------------------------------------ */
/* Agregación y cuadratura                                             */
/* ------------------------------------------------------------------ */

function event(
  id: string,
  sku: string,
  delta: number,
  createdAt: number,
  userName = 'María',
): CountEvent {
  return {
    id,
    sessionId: 'ses-1',
    sku,
    skuName: `Producto ${sku}`,
    barcode: '',
    delta,
    kind: 'scan',
    userId: 'u1',
    userName,
    deviceId: 'd1',
    createdAt,
  };
}

function movement(id: string, sku: string, delta: number): StockMovement {
  return {
    id,
    sessionId: 'ses-1',
    sku,
    skuName: `Producto ${sku}`,
    delta,
    kind: delta < 0 ? 'venta' : 'ingreso',
    userId: 'u1',
    userName: 'María',
    createdAt: Date.now(),
  };
}

function session(): CountSession {
  return {
    id: 'ses-1',
    code: 'ABC123',
    name: 'Conteo de prueba',
    mode: 'guided',
    status: 'open',
    location: 'Bodega',
    notes: '',
    createdAt: 1,
    createdBy: 'María',
    updatedAt: 1,
    expected: { 'P-1': 10, 'P-2': 5 },
    expectedTotal: 15,
    hasTheoretical: true,
  };
}

section('Agregación y cuadratura');

test('aggregateEvents acumula deltas, contribuyentes y última lectura', () => {
  const totals = aggregateEvents([
    event('1', 'P-1', 3, 10, 'María'),
    event('2', 'P-1', 2, 20, 'Carlos'),
    event('3', 'P-1', -1, 15, 'María'),
    event('4', 'P-2', 4, 12, 'María'),
  ]);
  assert.equal(totals.get('P-1')?.qty, 4);
  assert.equal(totals.get('P-1')?.events, 3);
  assert.equal(totals.get('P-1')?.lastAt, 20);
  assert.deepEqual(totals.get('P-1')?.contributors.sort(), ['Carlos', 'María']);
  assert.equal(totals.get('P-2')?.qty, 4);
});

test('sessionUnits y sessionSkuCount resumen la sesión', () => {
  const events = [event('1', 'P-1', 3, 1), event('2', 'P-1', 2, 2), event('3', 'P-2', 4, 3)];
  assert.equal(sessionUnits(events), 9);
  assert.equal(sessionSkuCount(events), 2);
});

test('buildReconciliation aplica stock en movimiento y clasifica estados', () => {
  const events = [
    event('1', 'P-1', 8, 1),
    event('2', 'P-2', 4, 2),
    event('3', 'NC-999', 2, 3), // No catalogado → hallazgo
  ];
  const movements = [movement('m1', 'P-1', -2), movement('m2', 'P-2', 1)];
  const result = buildReconciliation({
    session: session(),
    products: PRODUCTS,
    events,
    movements,
  });

  const row = (sku: string) => result.rows.find((item) => item.sku === sku);
  // P-1: esperado 10 − 2 vendidos = 8; contado 8 → ok
  assert.equal(row('P-1')?.effectiveExpected, 8);
  assert.equal(row('P-1')?.counted, 8);
  assert.equal(row('P-1')?.diff, 0);
  assert.equal(row('P-1')?.status, 'ok');
  // P-2: esperado 5 + 1 ingreso = 6; contado 4 → faltante
  assert.equal(row('P-2')?.effectiveExpected, 6);
  assert.equal(row('P-2')?.status, 'faltante');
  // Hallazgo no catalogado
  assert.equal(row('NC-999')?.status, 'hallazgo');
  assert.equal(result.summary.hallazgo, 1);
  assert.equal(result.summary.faltante, 1);
  assert.equal(result.summary.ok, 1);
  assert.equal(result.summary.expectedSkus, 2);
  assert.equal(result.summary.countedUnits, 14);
});

test('buildReconciliation marca pendientes y no cuenta filas vacías', () => {
  const emptySession: CountSession = {
    ...session(),
    expected: { 'P-1': 10, 'P-2': 0 },
    expectedTotal: 10,
  };
  const result = buildReconciliation({
    session: emptySession,
    products: PRODUCTS,
    events: [],
    movements: [],
  });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].sku, 'P-1');
  assert.equal(result.rows[0].status, 'pendiente');
  assert.equal(result.summary.pendiente, 1);
  assert.equal(result.summary.coverage, 0);
});

test('filterReconciliation filtra por estado, diferencias y texto', () => {
  const result = buildReconciliation({
    session: session(),
    products: PRODUCTS,
    events: [event('1', 'P-1', 8, 1), event('2', 'P-2', 4, 2)],
    movements: [movement('m1', 'P-1', -2)],
  });
  assert.equal(filterReconciliation(result.rows, 'todos').length, result.rows.length);
  assert.equal(filterReconciliation(result.rows, 'faltante').every((row) => row.status === 'faltante'), true);
  assert.equal(filterReconciliation(result.rows, 'ok').every((row) => row.status === 'ok'), true);
  assert.equal(
    filterReconciliation(result.rows, 'diferencias').every(
      (row) => row.status !== 'ok' && row.status !== 'pendiente',
    ),
    true,
  );
  assert.equal(filterReconciliation(result.rows, 'todos', 'paracetamol')[0]?.sku, 'P-1');
});

test('filterReconciliation filtra por proveedor y ubicación', () => {
  const withProviders: CatalogProduct[] = [
    { ...PRODUCTS[0], provider: 'Lab Alfa' },
    { ...PRODUCTS[1], provider: 'Lab Beta' },
  ];
  const result = buildReconciliation({
    session: session(),
    products: withProviders,
    events: [event('1', 'P-1', 8, 1), event('2', 'P-2', 4, 2)],
    movements: [],
  });
  assert.equal(
    filterReconciliation(result.rows, 'todos', '', { provider: 'Lab Alfa' }).map((r) => r.sku).join(','),
    'P-1',
  );
  assert.equal(
    filterReconciliation(result.rows, 'todos', '', { location: 'Mueble B' }).map((r) => r.sku).join(','),
    'P-2',
  );
  assert.equal(result.rows.find((r) => r.sku === 'P-1')?.provider, 'Lab Alfa');
});

test('formatDelta y movementLabel son estables para la UI', () => {
  assert.equal(formatDelta(3), '+3');
  assert.equal(formatDelta(-2), '-2');
  assert.equal(formatDelta(0), '0');
  assert.equal(movementLabel('venta'), 'Venta');
  assert.equal(movementLabel('ingreso'), 'Ingreso');
  assert.equal(movementLabel('ajuste'), 'Ajuste');
});

/* ------------------------------------------------------------------ */
/* Normalización de la API                                             */
/* ------------------------------------------------------------------ */

section('Normalización de la API');

test('normalizeSession convierte tipos y esperados', () => {
  const parsed = normalizeSession({
    id: 'ses-9',
    code: ' abc123 ',
    name: 'Conteo',
    mode: 'blind',
    status: 'closed',
    expected: '{"P-1":"10","P-2":5}',
    expectedTotal: '15',
  });
  assert.ok(parsed);
  assert.equal(parsed?.code, 'ABC123');
  assert.equal(parsed?.mode, 'blind');
  assert.equal(parsed?.status, 'closed');
  assert.equal(parsed?.expected['P-1'], 10);
  assert.equal(parsed?.expectedTotal, 15);
  assert.equal(parsed?.hasTheoretical, true);
});

test('normalizeEvent y normalizeMovement rechazan registros sin claves', () => {
  assert.equal(normalizeEvent({ id: '', sessionId: 's', sku: 'x' }), null);
  assert.equal(normalizeMovement({ id: 'm', sku: 'x' }), null);
  const eventOk = normalizeEvent({
    id: 'e1',
    sessionId: 's1',
    sku: 'P-1',
    delta: '-2',
    kind: 'adjust',
    createdAt: '1000',
  });
  assert.equal(eventOk?.delta, -2);
  assert.equal(eventOk?.kind, 'adjust');
  assert.equal(eventOk?.createdAt, 1000);
  const movementOk = normalizeMovement({
    id: 'm1',
    sessionId: 's1',
    sku: 'P-1',
    delta: '1',
    kind: 'venta',
  });
  assert.equal(movementOk?.kind, 'venta');
});

test('normalizePackageScan, parsePackageBarcode y formatPackageDateParts procesan bultos desglosados', () => {
  assert.equal(normalizePackageScan({ id: '', codigo: '123' }), null);
  assert.equal(normalizePackageScan({ id: 'pkg_1', codigo: '' }), null);

  const parsed26 = parsePackageBarcode('11012434017880082122963001');
  assert.equal(parsed26.raw, '11012434017880082122963001');
  assert.equal(parsed26.formatted, '11012434017 + 880082122963 + 001');
  assert.equal(parsed26.routing, '11012434017');
  assert.equal(parsed26.shipment, '880082122963');
  assert.equal(parsed26.packageNumber, '001');
  assert.equal(packageBarcodeKey('11012434017 + 880082122963 + 001'), '11012434017880082122963001');

  const iso = '2026-12-16T15:30:45.000Z';
  const parsed = normalizePackageScan({
    id: 'pkg_1',
    timestamp: iso,
    fecha: '2026-12-16',
    dia: 'Miércoles',
    hora: '12:30:45',
    codigo: ' 11012434017880082122963001 ',
  });
  assert.ok(parsed);
  assert.equal(parsed?.barcode, '11012434017 + 880082122963 + 001');
  assert.equal(parsed?.routing, '11012434017');
  assert.equal(parsed?.shipment, '880082122963');
  assert.equal(parsed?.packageNumber, '001');
  assert.equal(parsed?.dateLabel, '2026-12-16');
  assert.equal(parsed?.dayLabel, 'Miércoles');
  assert.equal(parsed?.timeLabel, '12:30:45');
  assert.equal(parsed?.createdAt, Date.parse(iso));

  const parts = formatPackageDateParts(new Date(2026, 11, 16, 9, 5, 3).getTime());
  assert.equal(parts.dateLabel, '2026-12-16');
  assert.equal(parts.dayLabel, 'Miércoles');
  assert.equal(parts.timeLabel, '09:05:03');

  const active: PackageScan = {
    ...parsed!,
    containerCode: '00277925500000359291',
    orderNumber: '257077',
  };
  const deleted: PackageScan = { ...parsed!, id: 'pkg_2', barcode: 'ANULADO', deletedAt: 100 };
  const csv = packageReportCsv([active, deleted]);
  assert.match(csv, /Timestamp,Fecha,Día,Hora,Código,Encaminamiento,N° Envío,N° Bulto,Contenedor SSCC,Orden/);
  assert.match(csv, /11012434017 \+ 880082122963 \+ 001,11012434017,880082122963,001,00277925500000359291,257077/);
  assert.ok(!csv.includes('ANULADO'));
});

test('parsePackageBarcode e isValidSscc18 reconocen contenedores Farmacias Knop GS1-128', () => {
  assert.equal(isValidSscc18('277925500000359291'), true);
  assert.equal(isValidSscc18('277925500000359292'), false);
  assert.equal(isValidSscc18('678025500004191136'), true);
  assert.equal(isValidSscc18('12345'), false);

  const gs1 = parsePackageBarcode('00277925500000359291');
  assert.equal(gs1.kind, 'container');
  assert.equal(gs1.raw, '00277925500000359291');
  assert.equal(gs1.formatted, '(00) 277925500000359291');
  assert.equal(gs1.containerCode, '00277925500000359291');

  const labSscc = parsePackageBarcode('(00)678025500004191136');
  assert.equal(labSscc.kind, 'container');
  assert.equal(labSscc.containerCode, '00678025500004191136');

  const printed = parsePackageBarcode(']C1(00)277925500000359291');
  assert.equal(printed.kind, 'container');
  assert.equal(printed.containerCode, '00277925500000359291');

  const bareSscc = parsePackageBarcode('277925500000359291');
  assert.equal(bareSscc.kind, 'container');
  assert.equal(bareSscc.containerCode, '00277925500000359291');

  const order = parsePackageBarcode('257077');
  assert.equal(order.kind, 'order');
  assert.equal(order.raw, '257077');
  assert.equal(order.orderNumber, '257077');

  // EAN-8 no se confunde con Orden de Despacho (5–7 dígitos)
  assert.equal(parsePackageBarcode('78012345').kind, 'other');

  const linked: PackageScan = {
    id: 'pkg_link',
    barcode: '11012434017 + 880082122963 + 001',
    routing: '11012434017',
    shipment: '880082122963',
    packageNumber: '001',
    containerCode: '00277925500000359291',
    orderNumber: '257077',
    createdAt: 1000,
    dateLabel: '2026-12-18',
    dayLabel: 'Viernes',
    timeLabel: '10:00:00',
  };
  assert.equal(packageMatchesScanKey(linked, parsePackageBarcode('11012434017880082122963001')), true);
  assert.equal(packageMatchesScanKey(linked, gs1), true);
  // Una orden repetida entre varios bultos NO se bloquea como duplicado
  assert.equal(packageMatchesScanKey(linked, order), false);
  assert.equal(packageMatchesScanKey(linked, parsePackageBarcode('00277925500000359352')), false);

  const normalized = normalizePackageScan({
    id: 'pkg_remote',
    timestamp: '2026-12-18T12:00:00.000Z',
    codigo: '11012434017880082122963001',
    contenedor: '00277925500000359291',
    orden: '257077',
  });
  assert.equal(normalized?.containerCode, '00277925500000359291');
  assert.equal(normalized?.orderNumber, '257077');
  assert.equal(normalized?.shipment, '880082122963');
});

test('summarizePackageShipments y formatMissingPackageRanges detectan bultos faltantes en una serie', () => {
  assert.equal(formatMissingPackageRanges([7]), '007');
  assert.equal(formatMissingPackageRanges([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), '001–011');
  assert.equal(formatMissingPackageRanges([3, 7, 8, 9, 14]), '003, 007–009, 014');

  const mk = (
    id: string,
    num: string,
    shipment = '880082122963',
    ts = 1000,
    dateLabel = '2026-12-16',
  ): PackageScan => ({
    id,
    barcode: `11012434017 + ${shipment} + ${num}`,
    routing: '11012434017',
    shipment,
    packageNumber: num,
    createdAt: ts,
    dateLabel,
    dayLabel: 'Miércoles',
    timeLabel: '12:00:00',
  });

  // Caso 1: pistolear solo el bulto 012 → faltan 001–011
  const only12 = summarizePackageShipments([mk('p1', '012')]);
  assert.equal(only12.length, 1);
  assert.equal(only12[0].expectedTotal, 12);
  assert.equal(only12[0].missingNumbers.length, 11);
  assert.equal(only12[0].missingSummary, '001–011');

  // Caso 2: serie 001..016 con salto en el 007
  const withGap = Array.from({ length: 16 }, (_, idx) => idx + 1)
    .filter((n) => n !== 7)
    .map((n) => mk(`g_${n}`, String(n).padStart(3, '0'), '880082122963', n * 10));
  const gapSummary = summarizePackageShipments(withGap);
  assert.deepEqual(gapSummary[0].missingNumbers, [7]);
  assert.equal(gapSummary[0].missingSummary, '007');

  // Caso 3: llegaron 001..015 pero se fijó total de etiqueta 16 → falta 016
  const upTo15 = Array.from({ length: 15 }, (_, idx) => idx + 1).map((n) =>
    mk(`d_${n}`, String(n).padStart(3, '0'), '880099900001', n * 10),
  );
  const declaredSummary = summarizePackageShipments(upTo15, { '880099900001': 16 });
  assert.equal(declaredSummary[0].expectedTotal, 16);
  assert.deepEqual(declaredSummary[0].missingNumbers, [16]);
  assert.equal(declaredSummary[0].missingSummary, '016');

  // Caso 4: envío partido en dos días distintos (001 y 003 el día 21, 002 el día 22) → serie completa
  const splitAcrossDays = summarizePackageShipments([
    mk('m1', '001', '880077700001', 100, '2026-12-21'),
    mk('m2', '003', '880077700001', 200, '2026-12-21'),
    mk('m3', '002', '880077700001', 900, '2026-12-22'),
  ]);
  assert.equal(splitAcrossDays[0].missingNumbers.length, 0);
  assert.equal(splitAcrossDays[0].expectedTotal, 3);
  assert.deepEqual(splitAcrossDays[0].dates, ['2026-12-21', '2026-12-22']);
  assert.equal(splitAcrossDays[0].firstDate, '2026-12-21');
  assert.equal(splitAcrossDays[0].lastDate, '2026-12-22');
});

test('buildShipmentPrintDetails filtra envíos seleccionados y ordena sus bultos de menor a mayor', () => {
  const scans: PackageScan[] = [
    {
      id: 'p6',
      barcode: '14112715267 + 777003975508 + 006',
      routing: '14112715267',
      shipment: '777003975508',
      packageNumber: '006',
      containerCode: '00377925500001510261',
      createdAt: 100,
      dateLabel: '2026-12-24',
      dayLabel: 'Jueves',
      timeLabel: '10:44:58',
    },
    {
      id: 'p4',
      barcode: '14112715267 + 777003975508 + 004',
      routing: '14112715267',
      shipment: '777003975508',
      packageNumber: '004',
      orderNumber: '257077',
      createdAt: 300,
      dateLabel: '2026-12-24',
      dayLabel: 'Jueves',
      timeLabel: '10:45:32',
    },
    {
      id: 'p5',
      barcode: '14112715267 + 777003975508 + 005',
      routing: '14112715267',
      shipment: '777003975508',
      packageNumber: '005',
      createdAt: 200,
      dateLabel: '2026-12-24',
      dayLabel: 'Jueves',
      timeLabel: '10:45:05',
    },
    {
      id: 'other',
      barcode: '11012434017 + 880082122963 + 001',
      routing: '11012434017',
      shipment: '880082122963',
      packageNumber: '001',
      createdAt: 400,
      dateLabel: '2026-12-24',
      dayLabel: 'Jueves',
      timeLabel: '10:46:00',
    },
  ];
  const summaries = summarizePackageShipments(scans);
  const details = buildShipmentPrintDetails(scans, summaries, ['777003975508']);
  assert.equal(details.length, 1);
  assert.equal(details[0].summary.shipment, '777003975508');
  assert.equal(details[0].fullMissingSummary, '001–003');
  assert.deepEqual(
    details[0].items.map((item) => item.packageNumber),
    ['004', '005', '006'],
  );
  assert.equal(details[0].items[0].orderNumber, '257077');
  assert.equal(details[0].items[2].containerCode, '00377925500001510261');
});

test('normalizeManifestShipment y cruce de manifiestos en summarizePackageShipments y CSV', () => {
  const mf = normalizeManifestShipment({
    id: 'mf_17-12-2026_514130_0013_770003901853',
    numero_manifiesto: '17-12-2026_514130_0013',
    fecha_manifiesto: '17-12-2026 13:10:25',
    destinatario: 'FARMACIAS KNOP LOCAL 10',
    comuna: 'SANTIAGO',
    referencia: 'F2384/1299531',
    seguimiento: '770003901853',
    bultos: '4',
    fuente: 'gmail',
  });
  assert.ok(mf);
  assert.equal(mf?.shipment, '770003901853');
  assert.equal(mf?.expectedPackages, 4);
  assert.equal(mf?.recipient, 'FARMACIAS KNOP LOCAL 10');

  const scan: PackageScan = {
    id: 'pkg_mf_1',
    barcode: '11012434017 + 770003901853 + 001',
    routing: '11012434017',
    shipment: '770003901853',
    packageNumber: '001',
    createdAt: 1000,
    dateLabel: '2026-12-17',
    dayLabel: 'Jueves',
    timeLabel: '14:00:00',
  };
  const summaries = summarizePackageShipments([scan], undefined, [mf as ManifestShipment]);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].manifestRecipient, 'FARMACIAS KNOP LOCAL 10');
  assert.equal(summaries[0].manifestCommune, 'SANTIAGO');
  assert.equal(summaries[0].manifestReference, 'F2384/1299531');
  assert.equal(summaries[0].expectedTotal, 4);
  assert.deepEqual(summaries[0].missingNumbers, [2, 3, 4]);

  const csv = packageReportCsv([scan], [mf as ManifestShipment]);
  assert.match(csv, /Destinatario,Comuna,Referencia,Manifiesto/);
  assert.match(csv, /FARMACIAS KNOP LOCAL 10,SANTIAGO,F2384\/1299531,17-12-2026_514130_0013/);
});

test('extractReferenceSearchTokens y buildGmailSearchUrl desglosan referencias limpias para Gmail', () => {
  assert.deepEqual(extractReferenceSearchTokens('RT2496/1299991'), ['RT2496', '1299991']);
  assert.deepEqual(extractReferenceSearchTokens('597871-599980/2'), ['597871', '599980']);
  assert.deepEqual(extractReferenceSearchTokens('F2316 / 1299528'), ['F2316', '1299528']);
  assert.deepEqual(extractReferenceSearchTokens('600083'), ['600083']);
  assert.deepEqual(extractReferenceSearchTokens('597871-597871/1'), ['597871']);
  assert.deepEqual(extractReferenceSearchTokens(''), []);
  assert.equal(
    buildGmailSearchUrl('597871 OR 599980'),
    'https://mail.google.com/mail/u/0/#search/597871%20OR%20599980',
  );
});

test('resolveFullCarrierBarcode y buildCorreosTrackingUrl generan el código de 26 dígitos y URL para CorreosChile', () => {
  const scan1 = {
    barcode: '14012715267 + 770004039665 + 001',
    routing: '14012715267',
    shipment: '770004039665',
    packageNumber: '001',
  };
  assert.equal(resolveFullCarrierBarcode(scan1), '14012715267770004039665001');
  assert.equal(
    buildCorreosTrackingUrl(resolveFullCarrierBarcode(scan1)),
    'https://www.correos.cl/seguimiento-en-linea?codigos=14012715267770004039665001',
  );

  const scan2 = { barcode: '14112434017770003763597001' };
  assert.equal(resolveFullCarrierBarcode(scan2), '14112434017770003763597001');

  const entry = {
    shipment: '777003947317',
    routing: '14012715267',
  };
  assert.equal(resolveMissingPackageBarcode(entry, 3), '14012715267777003947317003');
  assert.equal(
    buildCorreosTrackingUrl(resolveMissingPackageBarcode(entry, 3)),
    'https://www.correos.cl/seguimiento-en-linea?codigos=14012715267777003947317003',
  );
});

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

section('Utilidades');

test('los reportes CSV agrupan sesiones, operadores y dimensiones', () => {
  const dataset = buildDemoDataset(1_700_000_000_000);
  const data = { ...dataset };
  const sessionsCsv = sessionReportCsv(data);
  const operatorsCsv = operatorReportCsv(data);
  const locationsCsv = dimensionReportCsv('location', data);
  assert.match(sessionsCsv, /Sesión,Código,Estado/);
  assert.match(operatorsCsv, /Operador,Lecturas,Unidades/);
  assert.match(locationsCsv, /Ubicación,Lecturas,Unidades contadas/);
  assert.match(locationsCsv, /Mueble A/);
});

test('toCsv escapa comas, comillas y saltos de línea', () => {
  assert.equal(escapeCsv('simple'), 'simple');
  assert.equal(escapeCsv('con, coma'), '"con, coma"');
  assert.equal(escapeCsv('dice "hola"'), '"dice ""hola"""');
  const csv = toCsv(['A', 'B'], [['1', 'x,y']]);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(csv.includes('"x,y"'));
});

test('safeFilename normaliza acentos y caracteres peligrosos', () => {
  assert.equal(safeFilename('Conteo Mueble A / 2026'), 'Conteo-Mueble-A-2026');
  assert.equal(safeFilename('ñandú'), 'nandu');
  assert.equal(safeFilename(''), 'conteo');
});

test('normalizeJoinCode limpia guiones y sessionCode evita colisiones', () => {
  assert.equal(normalizeJoinCode(' ab-c 12 '), 'ABC12');
  const code = sessionCode(['ABC123', 'ABC124']);
  assert.equal(code.length, 6);
  assert.ok(!['ABC123', 'ABC124'].includes(code));
});

test('DEFAULT_CONFIG está en español y sin conexión', () => {
  assert.match(DEFAULT_CONFIG.apiUrl, /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/);
  assert.equal(DEFAULT_CONFIG.demo, false);
  assert.equal(DEFAULT_CONFIG.onboarded, false);
  assert.equal(DEFAULT_CONFIG.theme, 'system');
  assert.equal(DEFAULT_CONFIG.cameraFacing, 'environment');
  assert.equal(DEFAULT_CONFIG.askQuantityOnScan, false);
  assert.equal(DEFAULT_CONFIG.manifestFilterRecipient, 'FARMACIAS KNOP LOCAL 121');
  assert.equal(DEFAULT_CONFIG.manifestFilterCommune, 'ANTOFAGASTA');
  assert.equal(DEFAULT_CONFIG.manifestRequireWord, false);
  assert.deepEqual(DEFAULT_CONFIG.manifestEmailSenders, DEFAULT_MANIFEST_SENDERS);
  assert.match(DEFAULT_CONFIG.gmailManifestQuery ?? '', /bodegamaquilas@farmaciasknop\.cl/);
  assert.match(DEFAULT_CONFIG.gmailManifestQuery ?? '', /recetario1@farmaciasknop\.cl/);
  assert.equal(
    (DEFAULT_CONFIG.gmailManifestQuery ?? '').includes('(manifiesto OR manifiestos)'),
    false,
  );
});

test('parseManifestSenders, buildGmailManifestQuery y loadConfig preservan remitentes agregados manualmente', () => {
  assert.deepEqual(
    parseManifestSenders(
      'from:BodegaMaquilas@farmaciasknop.cl, recetario1@farmaciasknop.cl\n nuevo@farmaciasknop.cl; invalid-token; recetario1@farmaciasknop.cl',
    ),
    [
      'bodegamaquilas@farmaciasknop.cl',
      'recetario1@farmaciasknop.cl',
      'nuevo@farmaciasknop.cl',
    ],
  );
  assert.equal(
    buildGmailManifestQuery([
      'bodegamaquilas@farmaciasknop.cl',
      'recetario1@farmaciasknop.cl',
      'tercero@farmaciasknop.cl',
    ]),
    '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl OR from:tercero@farmaciasknop.cl) has:attachment filename:pdf',
  );
  assert.equal(
    buildGmailManifestQuery(
      [
        'bodegamaquilas@farmaciasknop.cl',
        'recetario1@farmaciasknop.cl',
      ],
      true,
    ),
    '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl) (manifiesto OR manifiestos) has:attachment filename:pdf',
  );

  // Simular localStorage con un 3er correo agregado manualmente dentro del query antiguo
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const storeMap = new Map<string, string>();
  (globalThis as { localStorage?: Partial<Storage> }).localStorage = {
    getItem: (key: string) => storeMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storeMap.set(key, value);
    },
    removeItem: (key: string) => {
      storeMap.delete(key);
    },
  };
  try {
    storeMap.set(
      'conteopro.config.v1',
      JSON.stringify({
        gmailManifestQuery:
          '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl), extra.despacho@farmaciasknop.cl (subject:manifiesto OR subject:manifiestos)',
      }),
    );
    const loaded = loadConfig();
    assert.deepEqual(loaded.manifestEmailSenders, [
      'bodegamaquilas@farmaciasknop.cl',
      'recetario1@farmaciasknop.cl',
      'extra.despacho@farmaciasknop.cl',
    ]);
    assert.match(loaded.gmailManifestQuery ?? '', /OR from:extra\.despacho@farmaciasknop\.cl\)/);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  }
});

test('resolveAccessPins y permisos por rol distinguen admin y operador', () => {
  assert.deepEqual(resolveAccessPins({ adminPin: '', operatorPin: '' }), {
    adminPin: DEFAULT_ADMIN_PIN,
    operatorPin: DEFAULT_OPERATOR_PIN,
  });
  assert.deepEqual(resolveAccessPins({ adminPin: '9988', operatorPin: '9988' }), {
    adminPin: '9988',
    operatorPin: DEFAULT_OPERATOR_PIN,
  });
  assert.equal(canEditReconciliation('admin'), true);
  assert.equal(canEditReconciliation('operator'), false);
  assert.equal(canEditSession('operator'), false);
  assert.equal(canCloseSession('operator'), false);
  assert.equal(canDeleteSession('operator'), false);
});

/* ------------------------------------------------------------------ */
/* Datos de demostración                                               */
/* ------------------------------------------------------------------ */

section('Datos de demostración');

test('buildDemoDataset genera datos coherentes y códigos válidos', () => {
  const dataset = buildDemoDataset(1_700_000_000_000);
  assert.ok(dataset.products.length >= 24);
  assert.equal(dataset.sessions.length, 3);
  assert.ok(dataset.events.length > 10);
  assert.ok(dataset.movements.length >= 1);
  assert.ok(dataset.packages.length >= 10);

  const skus = new Set(dataset.products.map((product) => product.sku));
  for (const item of dataset.events) {
    assert.ok(item.delta !== 0);
    // Los hallazgos usan prefijo NC- y no están en el catálogo.
    if (!item.sku.startsWith('NC-')) assert.ok(skus.has(item.sku), `SKU desconocido: ${item.sku}`);
  }
  for (const item of dataset.movements) {
    assert.ok(skus.has(item.sku));
  }
  for (const pkg of dataset.packages) {
    assert.ok(pkg.id.length > 0);
    assert.ok(pkg.barcode.length > 0);
    assert.match(pkg.dateLabel, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(pkg.dayLabel.length > 0);
    assert.match(pkg.timeLabel, /^\d{2}:\d{2}:\d{2}$/);
  }
  for (const product of dataset.products) {
    assert.ok(product.barcodes.length > 0);
    for (const barcode of product.barcodes) {
      assert.equal(isValidEan(barcode), true, `EAN inválido: ${barcode}`);
    }
  }
  for (const item of dataset.sessions) {
    const expected = Object.values(item.expected).reduce((sum, value) => sum + value, 0);
    assert.equal(expected, item.expectedTotal);
  }
});

test('buildDemoDataset es determinista con la misma fecha base', () => {
  const a = buildDemoDataset(1_700_000_000_000);
  const b = buildDemoDataset(1_700_000_000_000);
  assert.deepEqual(a.products, b.products);
  assert.deepEqual(a.events, b.events);
  assert.deepEqual(a.sessions, b.sessions);
  assert.deepEqual(a.packages, b.packages);
});

/* ------------------------------------------------------------------ */

async function testAsync(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(error instanceof Error ? error.stack : error);
  }
}

async function runAsyncSuites(): Promise<void> {
  section('PDF de manifiestos CorreosChile');
  await testAsync('parseCorreosManifestPdf extrae las 13 filas y sus códigos Code-128 reales', async () => {
    const raw = readFileSync('public/assets/aistudio/Manifiesto_17.12.26_e6e0ca79.pdf');
    const sharedBytes = new Uint8Array(raw);
    const parsed = await parseCorreosManifestPdf(sharedBytes, {
      source: 'pdf',
      importedAt: 1_700_000_000_000,
    });
    assert.equal(sharedBytes.byteLength, raw.byteLength, 'parseCorreosManifestPdf no debe desconectar el ArrayBuffer original');
    assert.equal(new Uint8Array(sharedBytes).byteLength, raw.byteLength);
    assert.equal(parsed.meta.manifestNumber, '17-12-2026_514130_0013');
    assert.equal(parsed.meta.account, '514130');
    assert.equal(parsed.meta.communeOrigin, 'QUILPUE');
    assert.equal(parsed.rowsDetected, 13);
    assert.equal(parsed.decodedBarcodes, 13);
    assert.equal(parsed.entries.length, 13);
    assert.equal(parsed.warnings.length, 0);
    assert.equal(parsed.entries[0].shipment, '770003901853');
    assert.equal(parsed.entries[0].recipient, 'FARMACIAS KNOP LOCAL 10');
    assert.equal(parsed.entries[0].commune, 'SANTIAGO');
    assert.equal(parsed.entries[0].reference, 'F2384/1299531');
    assert.equal(parsed.entries[12].shipment, '770003901848');
    assert.equal(parsed.entries[12].recipient, 'FARMACIAS KNOP LOCAL 150');
    assert.equal(parsed.entries[12].commune, 'ARICA');
  });

  await testAsync('parseCorreosManifestPdf filtra por FARMACIAS KNOP LOCAL 121 · ANTOFAGASTA y decodifica solo su fila', async () => {
    const bytes = readFileSync('public/assets/aistudio/Manifiesto_17.12.26_e6e0ca79.pdf');
    const parsed = await parseCorreosManifestPdf(new Uint8Array(bytes), {
      source: 'pdf',
      importedAt: 1_700_000_000_000,
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(parsed.rowsDetected, 13);
    assert.equal(parsed.matchedRows, 1);
    assert.equal(parsed.filteredOutRows, 12);
    assert.equal(parsed.hasTargetCommuneInText, true);
    assert.equal(parsed.isLikelyScanned, false);
    assert.ok(parsed.pageTextSample.length > 10);
    assert.ok(parsed.sampleUnmatched.length > 0);
    assert.equal(parsed.decodedBarcodes, 1);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.warnings.length, 0);
    assert.equal(parsed.entries[0].rowNumber, 10);
    assert.equal(parsed.entries[0].recipient, 'FARMACIAS KNOP LOCAL 121');
    assert.equal(parsed.entries[0].commune, 'ANTOFAGASTA');
    assert.equal(parsed.entries[0].reference, 'F2316/1299528');
    assert.equal(parsed.entries[0].shipment, '770003901851');
    assert.equal(parsed.entries[0].expectedPackages, 1);

    // Si el destinatario no coincide, communeOnlyMatches avisa de la fila de ANTOFAGASTA y communeOnly la importa
    const mismatchRecipient = await parseCorreosManifestPdf(new Uint8Array(bytes), {
      source: 'pdf',
      importedAt: 1_700_000_000_000,
      recipientFilter: 'OTRO DESTINATARIO',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(mismatchRecipient.entries.length, 0);
    assert.equal(mismatchRecipient.communeOnlyMatches.length, 1);
    assert.equal(mismatchRecipient.communeOnlyMatches[0].commune, 'ANTOFAGASTA');

    const byCommuneOnly = await parseCorreosManifestPdf(new Uint8Array(bytes), {
      source: 'pdf',
      importedAt: 1_700_000_000_000,
      recipientFilter: 'OTRO DESTINATARIO',
      communeFilter: 'ANTOFAGASTA',
      communeOnly: true,
    });
    assert.equal(byCommuneOnly.entries.length, 1);
    assert.equal(byCommuneOnly.entries[0].shipment, '770003901851');

    assert.equal(
      matchesManifestTarget(
        { recipient: 'farmacias knop local 121', commune: 'Antofágasta' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      true,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIAS KNOP - LOCAL 121.', commune: 'ANTOFAGASTA:' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      true,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIA KNOP LOCAL 121', commune: 'ANTOFAGASTA' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      true,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIAS KNOP S.A. LOCAL 121', commune: 'ANTOFAGASTA' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      true,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIAS KNOP 121', commune: 'ANTOFAGASTA' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      true,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIAS KNOP LOCAL 1210', commune: 'ANTOFAGASTA' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      false,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIAS KNOP LOCAL 12', commune: 'ANTOFAGASTA' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      false,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIAS KNOP LOCAL 10', commune: 'SANTIAGO' },
        'FARMACIAS KNOP LOCAL 121',
        'ANTOFAGASTA',
      ),
      false,
    );
  });

  section('OCR local autónomo (Tesseract + códigos de barras)');

  test('extractSubjectManifestInfo extrae número y fecha del asunto del correo', () => {
    const info = extractSubjectManifestInfo('MANIFIESTO N°26119836 CORREOS DEL 21/12/2026');
    assert.equal(info.manifestNumber, '26119836');
    assert.equal(info.manifestDate, '21-12-2026');

    const fallback = extractSubjectManifestInfo(
      'MANIFIESTO 26118796',
      new Date('2026-12-21T16:55:00').getTime(),
    );
    assert.equal(fallback.manifestNumber, '26118796');
    assert.equal(fallback.manifestDate, '21-12-2026');
  });

  test('parseOcrLinesToShipments tolera errores OCR en ANTOFAGASTA y empareja código de barras por Y', () => {
    const result = parseOcrLinesToShipments(
      [
        { text: 'FARMACIAS KN0P LOCAL 10 SANTIAGO 770003901853', yCenter: 200 },
        { text: 'FARMACIAS KN0P LOCAL 121', yCenter: 480 },
        { text: 'ANT0FAGASTA F2316/1299528 7700 0390 1851 1', yCenter: 515 },
      ],
      [{ code: '770003901851', yCenter: 505 }],
      {
        pageHeight: 1600,
        manifestNumber: '26119836',
        manifestDate: '21-12-2026',
        filename: '20261221_170943.pdf',
        source: 'gmail',
        gmailMessageId: 'msg-1',
        recipientFilter: 'FARMACIAS KNOP LOCAL 121',
        communeFilter: 'ANTOFAGASTA',
      },
    );
    assert.equal(result.hasTargetCommune, true);
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].shipment, '770003901851');
    assert.equal(result.entries[0].reference, 'F2316/1299528');
    assert.equal(result.entries[0].manifestNumber, '26119836');
    assert.equal(result.entries[0].manifestDate, '21-12-2026');
    assert.equal(result.matchedLines.length, 1);
  });

  test('parseOcrLinesToShipments lee seguimiento del texto si no hubo código de barras y soporta communeOnly', () => {
    const baseLines = [
      { text: 'BODEGA NORTE ANT0FAGASTA F2316/1299599 7700 0390 1999', yCenter: 600 },
    ];
    const strict = parseOcrLinesToShipments(baseLines, [], {
      pageHeight: 1600,
      manifestNumber: '26118796',
      manifestDate: '21-12-2026',
      filename: '20261221_163623.pdf',
      source: 'gmail',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(strict.entries.length, 0);
    assert.equal(strict.hasTargetCommune, true);
    assert.equal(strict.communeOnlyMatches.length, 1);
    assert.equal(strict.communeOnlyMatches[0].shipment, '770003901999');

    const byCommune = parseOcrLinesToShipments(baseLines, [], {
      pageHeight: 1600,
      manifestNumber: '26118796',
      manifestDate: '21-12-2026',
      filename: '20261221_163623.pdf',
      source: 'gmail',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
      communeOnly: true,
    });
    assert.equal(byCommune.entries.length, 1);
    assert.equal(byCommune.entries[0].shipment, '770003901999');
    assert.equal(byCommune.entries[0].reference, 'F2316/1299599');
  });

  test('parseDriveOcrResponse procesa líneas de tabla devueltas por Google Drive OCR', () => {
    const driveLines = [
      'CORREOSCHILE MANIFIESTO DE CARGA',
      'N° Envío Destinatario Comuna Referencia Seguimiento Bultos',
      '1 FARMACIAS KNOP LOCAL 10 SANTIAGO F2384/1299531 770003901853 1',
      '10 FARMACIAS KNOP LOCAL 121 ANTOFAGASTA F2316/1299528 770003901851 2',
    ];
    const parsed = parseDriveOcrResponse(driveLines, {
      filename: '20261221_170943.pdf',
      subject: 'MANIFIESTO N°26119836 CORREOS DEL 21/12/2026',
      source: 'gmail',
      gmailMessageId: 'msg-drive-1',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(parsed.manifestNumber, '26119836');
    assert.equal(parsed.manifestDate, '21-12-2026');
    assert.equal(parsed.hasTargetCommune, true);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].shipment, '770003901851');
    assert.equal(parsed.entries[0].reference, 'F2316/1299528');
    assert.equal(parsed.entries[0].expectedPackages, 2);
  });

  test('parseDriveOcrResponse empareja filas cuando Google Drive separa cada columna en su propia línea', () => {
    const driveLines = [
      'MANIFIESTO RESUMEN Rut: 79781370-2 Número 26118796 Fecha Creación: 21/12/2026',
      'N° PRODUCTO DESTINATARIO Comuna: REFERENCIA SEGUIMIENTO',
      '1',
      'DISTRIBUCION',
      'FARMACIAS KNOP LOCAL 10',
      'SANTIAGO',
      'F2384/1299531',
      '770003901853',
      '2',
      'DISTRIBUCION',
      'FARMACIAS KNOP LOCAL 121',
      'ANTOFAGASTA',
      'F2316/1299528',
      '77O003901851',
    ];
    const parsed = parseDriveOcrResponse(driveLines, {
      filename: '20261221_163623.pdf',
      subject: 'MANIFIESTO N°26118796 CORREOS DEL 21/12/2026',
      source: 'gmail',
      gmailMessageId: 'msg-drive-2',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(parsed.hasTargetCommune, true);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].shipment, '770003901851');
    assert.equal(parsed.entries[0].reference, 'F2316/1299528');
    assert.ok(parsed.matchedLines[0].includes('FARMACIAS KNOP LOCAL 121'));
  });

  test('parseDriveOcrResponse empareja bloques por columna cuando las comunas y seguimientos tienen igual cantidad', () => {
    const driveLines = [
      'DESTINATARIO',
      'SANTIAGO',
      'ANTOFAGASTA',
      'ARICA',
      'REFERENCIA',
      'F2384 / 1299531',
      'F2316 / 1299528',
      'GD 1200/998877',
      'Fecha Creación: 21/12/2026',
      'SEGUIMIENTO',
      '770003901853',
      '770003901851',
      '770003901848',
    ];
    const parsed = parseDriveOcrResponse(driveLines, {
      filename: '20261221_170943.pdf',
      subject: 'MANIFIESTO N°26119836 CORREOS DEL 21/12/2026',
      source: 'gmail',
      gmailMessageId: 'msg-drive-3',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
      communeOnly: true,
    });
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].shipment, '770003901851');
    assert.equal(parsed.entries[0].reference, 'F2316/1299528');
    assert.deepEqual(parsed.candidateReferences, [
      'F2384/1299531',
      'F2316/1299528',
      'GD1200/998877',
    ]);
    assert.deepEqual(parsed.candidateTrackingNumbers, [
      '770003901853',
      '770003901851',
      '770003901848',
    ]);
  });

  test('parseDriveOcrResponse prioriza tabla HTML (<tr>/<td>) y bloquea cada fila sin mezclar envíos', () => {
    const htmlTableRows = [
      ['N°', 'PRODUCTO', 'DESTINATARIO', 'COMUNA', 'REFERENCIA', 'SEGUIMIENTO', 'BULTOS'],
      // Fila 1 sin seguimiento legible: NO debe desfasar la fila 2
      ['1', 'DISTRIBUCION', 'FARMACIAS KNOP LOCAL 10', 'SANTIAGO', 'F2384/1299531', '', '1'],
      // Fila 2 con dígito OCR confundido (O por 0) y referencia con espacios
      ['2', 'DISTRIBUCION', 'FARMACIAS KNOP LOCAL 121', 'ANTOFAGASTA', 'F2316 / 1299528', '77O003901851', '2'],
      ['3', 'DISTRIBUCION', 'FARMACIAS KNOP LOCAL 150', 'ARICA', 'GD 1200/998877', '770003901848', '1'],
    ];
    const parsed = parseDriveOcrResponse(['ANTOFAGASTA', '770003901848'], {
      filename: '20261221_163623.pdf',
      subject: 'MANIFIESTO N°26118796 CORREOS DEL 21/12/2026',
      source: 'gmail',
      gmailMessageId: 'msg-drive-html-1',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
      tableRows: htmlTableRows,
      tableSource: 'html',
    });
    assert.equal(parsed.tableSource, 'html');
    assert.equal(parsed.tableRowCount, 4);
    assert.equal(parsed.hasTargetCommune, true);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].shipment, '770003901851');
    assert.equal(parsed.entries[0].reference, 'F2316/1299528');
    assert.equal(parsed.entries[0].expectedPackages, 2);
    assert.equal(parsed.entries[0].recipient, 'FARMACIAS KNOP LOCAL 121');
    assert.equal(parsed.matchedRowCells.length, 1);
    assert.ok(parsed.matchedRowCells[0].includes('ANTOFAGASTA'));
    assert.ok(parsed.matchedRowCells[0].includes('77O003901851'));
  });

  test('parseDriveOcrResponse con tabla HTML conserva datos de la misma fila en communeOnlyMatches', () => {
    const htmlTableRows = [
      ['DESTINATARIO', 'COMUNA', 'REFERENCIA', 'SEGUIMIENTO'],
      ['OTRA BODEGA', 'SANTIAGO', 'F1000/111111', '770003901111'],
      ['KNOP NORTE', 'ANTOFAGASTA', 'F2316/1299528', '770003901851'],
    ];
    const parsed = parseDriveOcrResponse(['ANTOFAGASTA'], {
      filename: '20261221_170943.pdf',
      subject: 'MANIFIESTO N°26119836 CORREOS DEL 21/12/2026',
      source: 'gmail',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
      tableRows: htmlTableRows,
      tableSource: 'doc',
    });
    assert.equal(parsed.tableSource, 'doc');
    assert.equal(parsed.entries.length, 0);
    assert.equal(parsed.communeOnlyMatches.length, 1);
    assert.equal(parsed.communeOnlyMatches[0].reference, 'F2316/1299528');
    assert.equal(parsed.communeOnlyMatches[0].shipment, '770003901851');
  });

  test('parseDriveOcrResponse captura referencia 597871-599980/2, 7 bultos, seguimiento y N° de manifiesto real', () => {
    const driveLines = [
      'MANIFIESTO RESUMEN Rut: 79781370-2 Número 26113566 Razón FARMACIAS KNOP Fecha Creación: 18/12/2026 Cuenta 530968 Comuna: VINA DEL MAR CORREOSCHILE Usuario: _GTS037756',
      'REFERENCIA SEGUIMIENTO N° PRODUCTO DESTINATARIO Comuna:',
      '1 DISTRIBUCION EXPRESA FARMA',
      'FARMACIAS KNOP LOCAL 10',
      'SANTIAGO',
      '597800/1',
      '2',
      '777003947001',
      '34 DISTRIBUCION EXPRESA FARMA',
      'FKNOP LOCAL121',
      'ANTOFAGASTA',
      '597871-599980/2',
      '7',
      '777003947317',
    ];
    const parsed = parseDriveOcrResponse(driveLines, {
      filename: '20261218_155107.pdf',
      subject: 'MANIFIESTO CORREOS 18/12',
      source: 'gmail',
      gmailMessageId: 'msg-real-1',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(parsed.manifestNumber, '26113566');
    assert.equal(parsed.manifestDate, '18-12-2026');
    assert.equal(parsed.hasTargetCommune, true);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].shipment, '777003947317');
    assert.equal(parsed.entries[0].reference, '597871-599980/2');
    assert.equal(parsed.entries[0].expectedPackages, 7);
    assert.ok(!parsed.candidateReferences.includes('79781370-2'));
  });

  test('parseDriveOcrResponse captura referencia numérica simple de 6 dígitos (600083) dentro de la fila', () => {
    const driveLines = [
      'MANIFIESTO RESUMEN Rut: 79781370-2 Número 26119836 Fecha Creación: 21/12/2026 Cuenta 530968',
      'N° PRODUCTO DESTINATARIO Comuna: REFERENCIA SEGUIMIENTO',
      '15 DISTRIBUCION EXPRESA FARMA',
      'FKNOP LOCAL121',
      'ANTOFAGASTA',
      '600083',
      '1',
      '777004001952',
    ];
    const parsed = parseDriveOcrResponse(driveLines, {
      filename: '20261221_170943.pdf',
      subject: 'MANIFIESTO N°26119836 CORREOS DEL 21/12/2026',
      source: 'gmail',
      gmailMessageId: 'msg-real-2',
      recipientFilter: 'FARMACIAS KNOP LOCAL 121',
      communeFilter: 'ANTOFAGASTA',
    });
    assert.equal(parsed.manifestNumber, '26119836');
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].shipment, '777004001952');
    assert.equal(parsed.entries[0].reference, '600083');
    assert.equal(parsed.entries[0].expectedPackages, 1);
  });

  section('Avisos de despacho Knop (Orden → Factura)');

  await testAsync('parseKnopDispatchPdf extrae orden 257118, FACTURA/S 554409, contenedor y local desde el PDF real', async () => {
    const raw = readFileSync('public/assets/aistudio/export_1705271220261797278727750_9c4d2358.pdf');
    const sharedBytes = new Uint8Array(raw);
    const parsed = await parseKnopDispatchPdf(sharedBytes, {
      subject: 'Aviso de despacho de la orden Nro. 257118 - Código ERP: 499482 - Cliente: FK LOCAL 121',
    });
    assert.equal(sharedBytes.byteLength, raw.byteLength);
    assert.equal(parsed.isDispatchPdf, true);
    assert.equal(parsed.orderNumber, '257118');
    assert.equal(parsed.erpCode, '499482');
    assert.equal(parsed.dispatchDate, '14-12-2026');
    assert.deepEqual(parsed.invoices, ['554409']);
    assert.equal(parsed.recipient, 'FK LOCAL 121');
    assert.equal(parsed.commune, 'ANTOFAGASTA');
    assert.deepEqual(parsed.containerCodes, ['678025500004190665']);

    assert.deepEqual(extractInvoiceNumbers('FACTURA/S: 554409, 554410, (Total: $ 0)'), ['554409', '554410']);

    const entry = buildDispatchManifestEntry(parsed, { source: 'gmail', gmailMessageId: 'msg-ord-1' });
    assert.ok(entry);
    assert.equal(isOrderDispatchManifest(entry!), true);
    assert.equal(entry!.reference, '554409');

    const pkg: PackageScan = {
      id: 'pkg_ord_1',
      barcode: '14112434017 + 770003763597 + 001',
      routing: '14112434017',
      shipment: '770003763597',
      packageNumber: '001',
      containerCode: '00678025500004190665',
      orderNumber: '257118',
      createdAt: 1000,
      dateLabel: '2026-12-18',
      dayLabel: 'Viernes',
      timeLabel: '15:44:26',
    };
    const summaries = summarizePackageShipments([pkg], undefined, [entry!]);
    assert.equal(summaries.length, 1);
    assert.deepEqual(summaries[0].dispatchOrders, ['257118']);
    assert.deepEqual(summaries[0].dispatchInvoices, ['554409']);
    // El aviso de despacho NO debe contaminar el destinatario/referencia del manifiesto de CorreosChile
    assert.equal(summaries[0].manifestReference, undefined);
  });

  test('buildGmailDispatchQuery arma búsqueda exacta para aclientes@knop.cl', () => {
    assert.equal(
      buildGmailDispatchQuery(['257118', '257120']),
      'from:aclientes@knop.cl ("257118" OR "257120") has:attachment filename:pdf',
    );
    assert.equal(
      buildGmailDispatchQuery([]),
      'from:aclientes@knop.cl "Aviso de despacho de la orden Nro." has:attachment filename:pdf',
    );
  });

  test('manifestText: decodifica base64, normaliza texto y filtra por destinatario/comuna', () => {
    const encoded = `data:application/pdf;base64, ${Buffer.from('PDF-123').toString('base64')}\n`;
    const bytes = decodeBase64ToBytes(encoded);
    assert.equal(Buffer.from(bytes).toString('utf8'), 'PDF-123');

    assert.equal(normalizeManifestMatchText('  Farmácias_Knop, Local-121. '), 'farmacias knop local 121');
    assert.equal(matchesFilterField('FARMACIA KNOP 121', 'Farmacias Knop Local 121'), true);
    assert.equal(matchesFilterField('FARMACIA KNOP 121', 'Knop 122'), false);
    assert.equal(matchesFilterField('Antofagasta, II Región', 'antofagasta'), true);
    assert.equal(matchesFilterField('', 'antofagasta'), false);
    assert.equal(matchesFilterField('Cualquier valor', ''), true);
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIA KNOP 121', commune: 'Antofagasta' },
        'Farmacias Knop Local 121',
        'antofagasta',
      ),
      true,
    );
    assert.equal(
      matchesManifestTarget(
        { recipient: 'FARMACIA KNOP 121', commune: 'Calama' },
        'Farmacias Knop Local 121',
        'antofagasta',
      ),
      false,
    );
  });

  test('knopDispatchShared: extrae número de orden y omite entradas sin orderNumber', () => {
    assert.equal(
      extractOrderNumberFromDispatch({ id: 'ord_999', manifestNumber: 'ORD-257118', shipment: '' }),
      '257118',
    );
    assert.equal(
      extractOrderNumberFromDispatch({ id: 'ord_257120', manifestNumber: '', shipment: '' }),
      '257120',
    );
    assert.equal(
      extractOrderNumberFromDispatch({ id: 'invalid', manifestNumber: 'ORD-abc', shipment: '' }),
      '',
    );

    const emptyEntry = buildDispatchManifestEntry(
      {
        isDispatchPdf: true,
        orderNumber: '',
        erpCode: '',
        dispatchDate: '',
        invoices: [],
        recipient: '',
        commune: '',
        containerCodes: [],
        textSample: '',
      },
      { source: 'manual' },
    );
    assert.equal(emptyEntry, null);

    const built = buildDispatchManifestEntry(
      {
        isDispatchPdf: true,
        orderNumber: '257125',
        erpCode: '499482',
        dispatchDate: '20-12-2026',
        invoices: ['554411', '554412'],
        recipient: '',
        commune: 'ANTOFAGASTA',
        containerCodes: ['678025500004190665'],
        textSample: '',
      },
      { source: 'manual', importedAt: 12345 },
    );
    assert.ok(built);
    assert.equal(built!.id, 'ord_257125');
    assert.equal(built!.manifestNumber, 'ORD-257125');
    assert.equal(built!.recipient, 'FK LOCAL 121');
    assert.equal(built!.importedAt, 12345);
    assert.equal(built!.reference, '554411, 554412');
    assert.equal(isOrderDispatchManifest(built!), true);
  });

  test('shallowEqual: compara objetos planos correctamente incluyendo NaN', () => {
    const shared = { a: 1, b: 'x' };
    assert.equal(shallowEqual(shared, shared), true);
    assert.equal(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' }), true);
    assert.equal(shallowEqual({ a: Number.NaN }, { a: Number.NaN }), true);
    assert.equal(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'y' }), false);
    assert.equal(shallowEqual({ a: 1 }, { a: 1, b: undefined }), false);
    assert.equal(shallowEqual({ a: 1, b: 2 }, { a: 1, c: 2 }), false);
  });

  test('buildShipmentGmailLookupTokens: genera chips desde envío, orden y SSCC sin duplicados', () => {
    const tokens = buildShipmentGmailLookupTokens({
      shipment: '777003947317',
      orders: ['ORD-257118', '257118', '12'],
      containers: [
        '00678025500004190665',
        '678025500004190665',
        '00678025500004190777',
        '00678025500004190888',
      ],
    });
    assert.deepEqual(
      tokens.map((t) => t.query),
      ['777003947317', '257118', '678025500004190665', '678025500004190777'],
    );
    assert.equal(tokens[2].label, 'Cont. …190665');

    const onlyOrder = buildShipmentGmailLookupTokens({
      shipment: '777003947317',
      orders: ['257118'],
      includeShipment: false,
      includeContainers: false,
    });
    assert.deepEqual(
      onlyOrder.map((t) => ({ label: t.label, query: t.query })),
      [{ label: 'Ord. 257118', query: '257118' }],
    );
  });

  test('analyzedAttachments: distingue por messageId+índice+nombre, cruza importados y recorta historial', () => {
    const itemA = { messageId: 'msg-1', attachmentIndex: 0, filename: 'manifiesto.pdf' };
    const itemB = { messageId: 'msg-2', attachmentIndex: 0, filename: 'manifiesto.pdf' };
    const keyA = buildGmailAttachmentKey(itemA);
    assert.notEqual(keyA, buildGmailAttachmentKey(itemB));

    const persisted: Record<string, PersistedAttachmentAnalysis> = {
      [keyA]: {
        key: keyA,
        ...itemA,
        status: 'no_commune',
        label: 'Sin ANTOFAGASTA',
        tone: 'neutral',
        summary: 'Revisado',
        rowsDetected: 5,
        entriesAdded: 0,
        alreadyLoaded: 0,
        hasTargetCommuneInText: false,
        isLikelyScanned: false,
        analyzedAt: 1000,
      },
    };
    const importedIndex = buildImportedManifestIndex([
      {
        id: 'mf_1',
        manifestNumber: '26102631',
        manifestDate: '16-12-2026',
        recipient: 'FARMACIAS KNOP LOCAL 121',
        shipment: '777003947317',
        reference: '597871',
        expectedPackages: 2,
        source: 'gmail',
        gmailMessageId: 'msg-2',
        importedAt: 2000,
      },
      {
        id: 'mf_del',
        manifestNumber: '26100000',
        manifestDate: '01-12-2026',
        recipient: 'FARMACIAS KNOP LOCAL 121',
        shipment: '777000000001',
        expectedPackages: 1,
        source: 'gmail',
        gmailMessageId: 'msg-3',
        importedAt: 500,
        deletedAt: 600,
      },
    ]);

    assert.equal(resolveAttachmentAnalysis(itemA, persisted, importedIndex)?.status, 'no_commune');
    const resolvedImported = resolveAttachmentAnalysis(itemB, persisted, importedIndex);
    assert.equal(resolvedImported?.label, 'Ya importado');
    assert.equal(resolvedImported?.importedShipments?.[0].shipment, '777003947317');
    assert.equal(
      resolveAttachmentAnalysis(
        { messageId: 'msg-3', attachmentIndex: 0, filename: 'otro.pdf' },
        persisted,
        importedIndex,
      ),
      null,
    );

    const trimmed = trimAnalyzedAttachments(
      {
        old: { ...persisted[keyA], key: 'old', analyzedAt: 100 },
        mid: { ...persisted[keyA], key: 'mid', analyzedAt: 200 },
        newest: { ...persisted[keyA], key: 'newest', analyzedAt: 300 },
      },
      2,
    );
    assert.deepEqual(Object.keys(trimmed).sort(), ['mid', 'newest']);
  });

  await test('buildLabelManifestEntry: normaliza envío/referencia y valida obligatorios', () => {
    assert.equal(buildLabelManifestEntry({ shipment: '', reference: '597871' }), null);
    assert.equal(buildLabelManifestEntry({ shipment: '777003947317', reference: '   ' }), null);

    const entry = buildLabelManifestEntry({
      shipment: '7770-0394-7317',
      reference: ' ref-597871 ',
      expectedPackages: 16.8,
      recipient: 'FARMACIAS KNOP LOCAL 121',
      commune: 'ANTOFAGASTA',
      importedAt: 123456,
    });
    assert.ok(entry);
    assert.equal(entry.id, 'mf_lbl_777003947317');
    assert.equal(entry.shipment, '777003947317');
    assert.equal(entry.manifestNumber, 'ETIQUETA-947317');
    assert.equal(entry.reference, 'REF-597871');
    assert.equal(entry.expectedPackages, 16);
    assert.equal(entry.commune, 'ANTOFAGASTA');
    assert.equal(entry.source, 'manual');
    assert.equal(entry.importedAt, 123456);

    const clamped = buildLabelManifestEntry({
      shipment: '777003947317',
      reference: '597871',
      expectedPackages: 5000,
    });
    assert.equal(clamped?.expectedPackages, 999);

    const defaulted = buildLabelManifestEntry({
      shipment: '777003947317',
      reference: '597871',
      expectedPackages: 0,
    });
    assert.equal(defaulted?.expectedPackages, 1);
  });

  await test('manifestText: parseManifestDateMs y compareManifestGroupsByDate ordenan por fecha de manifiesto', () => {
    assert.equal(parseManifestDateMs(''), null);
    assert.equal(parseManifestDateMs('99-99-2026'), null);
    assert.equal(parseManifestDateMs('31-02-2026'), null);

    const dec16 = parseManifestDateMs('16-12-2026');
    const dec11 = parseManifestDateMs('11/12/2026');
    const dec04 = parseManifestDateMs('2026-12-04');
    const dec20Text = parseManifestDateMs('20 dic 2026');
    assert.ok(dec16 && dec11 && dec04 && dec20Text);
    assert.ok(dec20Text > dec16 && dec16 > dec11 && dec11 > dec04);

    // Un manifiesto más antiguo importado más tarde debe quedar debajo del más reciente
    const sorted = [
      { id: 'old-late-import', manifestDate: '11-12-2026', importedAt: 9_000_000_000_000 },
      { id: 'same-day-early', manifestDate: '16-12-2026', importedAt: 1000 },
      { id: 'same-day-late', manifestDate: '16-12-2026', importedAt: 2000 },
      { id: 'newest', manifestDate: '2026-12-20', importedAt: 500 },
      { id: 'no-date-recent', manifestDate: '', importedAt: Date.UTC(2026, 11, 25) },
    ].sort(compareManifestGroupsByDate);

    assert.deepEqual(
      sorted.map((x) => x.id),
      ['no-date-recent', 'newest', 'same-day-late', 'same-day-early', 'old-late-import'],
    );
  });

  section('Transferencia de Stock (conteo desde bulto)');

  test('parseStockTransferMessage extrae cabecera, tabla HTML y suma lotes repetidos', () => {
    const html = `
      <div>
        <h2>Transferencia de Stock</h2>
        <p><strong>Numero de Guía:</strong> 607672 &nbsp;&nbsp; <strong>Documento Base:</strong> 606467</p>
        <p><strong>Fecha:</strong> 29-12-2026 &nbsp; <strong>Local Destino:</strong> 121</p>
        <p><strong>Bodega Origen:</strong> 080 &nbsp; <strong>Estado:</strong> En tránsito</p>
        <p><strong>Operador Bodega:</strong> JCANSINO</p>
        <table>
          <thead>
            <tr>
              <th>Línea</th><th>Código</th><th>Descripción</th><th>Cantidad</th><th>Origen</th><th>Lote</th><th>Vencimiento</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>0</td><td>2690000005525</td><td>GUATERO DE SEMILLA ALGODON PREMIUM 450 G</td><td>5</td><td>080</td><td>22122026</td><td>30-12-2031</td></tr>
            <tr><td>1</td><td>2690000005525</td><td>GUATERO DE SEMILLA ALGODON PREMIUM 450 G</td><td>2</td><td>080</td><td>23122026</td><td>30-12-2032</td></tr>
            <tr><td>2</td><td>2690000006188</td><td>TOALLAS DESMAQUILLANTES 25 UND, ROSA MOSQUETA P.</td><td>16</td><td>080</td><td>A61</td><td>30-09-2028</td></tr>
            <tr><td>3</td><td>INVALIDO</td><td>FILA SIN CANTIDAD</td><td>0</td><td>080</td><td>-</td><td>-</td></tr>
          </tbody>
        </table>
      </div>
    `;
    const parsed = parseStockTransferMessage({
      messageId: 'msg-ts-1',
      subject: 'Transferencia de Stock 606467',
      from: 'bodega@farmaciasknop.cl',
      dateMs: 1_700_000_000_000,
      bodyHtml: html,
      bodyText: '',
    });
    assert.ok(parsed);
    assert.equal(parsed.guideNumber, '607672');
    assert.equal(parsed.baseDocument, '606467');
    assert.equal(parsed.transferDate, '29-12-2026');
    assert.equal(parsed.originWarehouse, '080');
    assert.equal(parsed.destinationStore, '121');
    assert.equal(parsed.status, 'En tránsito');
    assert.equal(parsed.operator, 'JCANSINO');
    assert.equal(parsed.lines.length, 3);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0].code, '2690000005525');
    assert.equal(parsed.items[0].quantity, 7);
    assert.equal(parsed.items[0].lots.length, 2);
    assert.equal(parsed.items[1].quantity, 16);
    assert.equal(parsed.totalUnits, 23);
  });

  test('parsePastedStockTransfer lee texto tabulado pegado desde el correo', () => {
    const pasted = [
      'Numero de Guía: 607672  Documento Base: 606467',
      'Línea\tCódigo\tDescripción\tCantidad\tOrigen\tLote\tVencimiento',
      '0\t2690000006690\tJABON BARRA AVENA AFRECHO 100 G, PROCALEN\t2\t080\t17201225\t30-12-2027',
      '1\t4001638098083\tPASTA DENTAL RATANIA (MIRRA) 75 G, WELEDA\t1\t080\tN0212\t30-07-2028',
    ].join('\n');
    const parsed = parsePastedStockTransfer(pasted);
    assert.ok(parsed);
    assert.equal(parsed.guideNumber, '607672');
    assert.equal(parsed.baseDocument, '606467');
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.totalUnits, 3);
  });

  test('resolveShipmentTransferLookup cruza etiqueta Correos, manifiesto y sesiones abiertas', () => {
    const manifests: ManifestShipment[] = [
      {
        id: 'mf_606467',
        manifestNumber: '26120001',
        manifestDate: '29-12-2026',
        recipient: 'FARMACIAS KNOP LOCAL 121',
        commune: 'ANTOFAGASTA',
        reference: '606467-607672/1',
        shipment: '777003975508',
        expectedPackages: 2,
        source: 'gmail',
        importedAt: 1000,
      },
    ];
    const openSession: CountSession = {
      ...session(),
      id: 'ses-guia',
      name: 'Guía 607672 · Doc. 606467',
      status: 'open',
      scopeLabel: 'Guía 607672 · Doc. 606467',
    };

    const byCarrier = resolveShipmentTransferLookup(
      '14112715267777003975508001',
      manifests,
      [],
      [session(), openSession],
    );
    assert.equal(byCarrier.inputKind, 'carrier');
    assert.equal(byCarrier.shipment, '777003975508');
    assert.equal(byCarrier.packageNumber, '001');
    assert.equal(byCarrier.referenceRaw, '606467-607672/1');
    assert.deepEqual(byCarrier.searchTokens, ['606467', '607672']);
    assert.equal(buildTransferGmailQuery(byCarrier.searchTokens), '(606467 OR 607672)');
    assert.equal(byCarrier.matchingSessions.length, 1);
    assert.equal(byCarrier.matchingSessions[0].id, 'ses-guia');

    const byDirectRef = resolveShipmentTransferLookup('606467', manifests, [], [openSession]);
    assert.equal(byDirectRef.inputKind, 'reference');
    assert.deepEqual(byDirectRef.searchTokens, ['606467']);
    assert.equal(buildTransferGmailQuery(byDirectRef.searchTokens), '606467');
    assert.equal(byDirectRef.matchingSessions[0].id, 'ses-guia');
  });

  test('transferCacheKey, mergePreloadedTransfers y findPreloadedTransfersForTokens gestionan caché local', () => {
    const base: ParsedStockTransfer = {
      guideNumber: '607672',
      baseDocument: '606467',
      transferDate: '29-12-2026',
      originWarehouse: '080',
      destinationStore: '121',
      operator: 'JCANSINO',
      status: 'En tránsito',
      subject: 'Transferencia de Stock 606467',
      messageId: 'msg-1',
      dateMs: 1000,
      lines: [{ code: '2690000005525', description: 'GUATERO', quantity: 7 }],
      items: [{ code: '2690000005525', description: 'GUATERO', quantity: 7, lots: [] }],
      totalUnits: 7,
    };
    const second: ParsedStockTransfer = {
      ...base,
      guideNumber: '607699',
      baseDocument: '606500',
      subject: 'Transferencia de Stock 606500',
      messageId: 'msg-2',
      dateMs: 2000,
    };

    assert.equal(transferCacheKey(base), 'm:msg-1');
    assert.equal(transferCacheKey({ ...base, messageId: undefined }), 'g:607672|d:606467');

    let cache = mergePreloadedTransfers({}, [base], { matchedTokens: ['597871'], now: 1000 });
    cache = mergePreloadedTransfers(cache, [second], { matchedTokens: ['606500'], now: 2000 });
    assert.equal(Object.keys(cache).length, 2);

    assert.equal(findPreloadedTransfersForTokens(cache, ['607672']).length, 1);
    assert.equal(findPreloadedTransfersForTokens(cache, ['606467']).length, 1);
    assert.equal(findPreloadedTransfersForTokens(cache, ['597871']).length, 1);
    assert.equal(findPreloadedTransfersForTokens(cache, ['999999']).length, 0);

    // Recorta al máximo dejando los más recientes
    const trimmed = mergePreloadedTransfers(
      cache,
      [{ ...second, messageId: 'msg-3', guideNumber: '607700', baseDocument: '606501' }],
      { maxItems: 2, now: 3000 },
    );
    assert.equal(Object.keys(trimmed).length, 2);
    assert.equal(findPreloadedTransfersForTokens(trimmed, ['607672']).length, 0);
    assert.equal(findPreloadedTransfersForTokens(trimmed, ['607700']).length, 1);
  });

  test('collectPendingTransferTokens prioriza recientes, omite precargados y respeta cooldown', () => {
    const pkgs: PackageScan[] = [
      {
        id: 'p1',
        barcode: '14112715267777003975508001',
        shipment: '777003975508',
        packageNumber: '001',
        createdAt: 1000,
        dateLabel: '2026-12-29',
        dayLabel: 'Martes',
        timeLabel: '10:00:00',
      },
      {
        id: 'p2',
        barcode: '14112715267777003999999001',
        shipment: '777003999999',
        packageNumber: '001',
        orderNumber: '257118',
        createdAt: 2000,
        dateLabel: '2026-12-29',
        dayLabel: 'Martes',
        timeLabel: '10:05:00',
      },
    ];
    const manifests: ManifestShipment[] = [
      {
        id: 'mf1',
        manifestNumber: '26120001',
        manifestDate: '29-12-2026',
        recipient: 'FARMACIAS KNOP LOCAL 121',
        reference: '606467-607672/1',
        shipment: '777003975508',
        expectedPackages: 1,
        source: 'gmail',
        importedAt: 1000,
      },
      {
        id: 'ord_257118',
        manifestNumber: 'ORD-257118',
        manifestDate: '29-12-2026',
        recipient: 'FK LOCAL 121',
        reference: '554409',
        shipment: '',
        expectedPackages: 1,
        source: 'gmail',
        importedAt: 1000,
      },
    ];
    const preloaded = mergePreloadedTransfers(
      {},
      [
        {
          guideNumber: '607672',
          baseDocument: '606467',
          transferDate: '29-12-2026',
          originWarehouse: '080',
          destinationStore: '121',
          operator: 'OP',
          status: 'En tránsito',
          subject: 'Transferencia',
          messageId: 'm-1',
          lines: [{ code: '12345', description: 'TEST', quantity: 1 }],
          items: [{ code: '12345', description: 'TEST', quantity: 1, lots: [] }],
          totalUnits: 1,
        },
      ],
      { now: 5000 },
    );

    const pending = collectPendingTransferTokens(pkgs, manifests, preloaded, {}, { now: 10_000 });
    assert.deepEqual(pending, ['554409']);

    const withCooldown = collectPendingTransferTokens(
      pkgs,
      manifests,
      {},
      { '554409': 9_000 },
      { now: 10_000, missingCooldownMs: 60_000 },
    );
    assert.deepEqual(withCooldown, ['606467', '607672']);

    const forced = collectPendingTransferTokens(
      pkgs,
      manifests,
      {},
      { '554409': 9_000 },
      { now: 10_000, missingCooldownMs: 60_000, force: true },
    );
    assert.deepEqual(forced, ['554409', '606467', '607672']);

    const skipKnownSessions = collectPendingTransferTokens(
      pkgs,
      manifests,
      {},
      {},
      { now: 10_000, force: true, knownTokens: ['606467', '607672'] },
    );
    assert.deepEqual(skipKnownSessions, ['554409']);
  });

  test('matchTransferToTokens, findMissingTransferTokens y dedupeTransfers soportan lotes OR y caché parcial', () => {
    const tA: ParsedStockTransfer = {
      guideNumber: '607672',
      baseDocument: '606467',
      transferDate: '29-12-2026',
      originWarehouse: '080',
      destinationStore: '121',
      operator: 'JCANSINO',
      status: 'En tránsito',
      subject: 'Transferencia de Stock 606467',
      messageId: 'msg-a',
      dateMs: 2000,
      lines: [],
      items: [{ code: '111111', description: 'A', quantity: 2, lots: [] }],
      totalUnits: 2,
    };
    const tB: ParsedStockTransfer = {
      ...tA,
      guideNumber: '607699',
      baseDocument: '606490',
      subject: 'Transferencia de Stock 606490',
      messageId: 'msg-b',
      dateMs: 3000,
    };

    assert.deepEqual(matchTransferToTokens(tA, ['606467', '606490', '999999']), ['606467']);
    assert.deepEqual(findMissingTransferTokens([tA], ['606467', '606490']), ['606490']);
    assert.deepEqual(findMissingTransferTokens([tA, tB], ['606467', '606490']), []);

    const merged = dedupeTransfers([tA, tB, { ...tA }]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].messageId, 'msg-b');
    assert.equal(merged[1].messageId, 'msg-a');
  });

  test('thermalCountTicket: reconstruye encabezado, cruza líneas precargadas y arma ticket POS 80mm', () => {
    const transferSession: CountSession = {
      ...session(),
      id: 'ses-t-607672',
      name: 'Guía 607672 · Doc. 606467',
      scopeLabel: 'Guía 607672 · Doc. 606467 · Envío 777003975508',
      notes: 'Origen bodega: 080 · Destino: Local 121 · Fecha guía: 29-12-2026 · Operador bodega: JCANSINO',
      status: 'closed',
    };

    const parsedHeader = extractTransferHeaderFromSession(transferSession);
    assert.equal(parsedHeader.guideNumber, '607672');
    assert.equal(parsedHeader.baseDocument, '606467');
    assert.equal(parsedHeader.transferDate, '29-12-2026');
    assert.equal(parsedHeader.operator, 'JCANSINO');

    const preloaded = mergePreloadedTransfers(
      {},
      [
        {
          guideNumber: '607672',
          baseDocument: '606467',
          transferDate: '29-12-2026',
          originWarehouse: '080',
          destinationStore: '121',
          operator: 'JCANSINO',
          status: 'En tránsito',
          subject: 'Transferencia de Stock 606467',
          messageId: 'm-607672',
          lines: [
            { line: '0', code: '2690000005525', description: 'GUATERO SEMILLA', quantity: 5, lot: 'L1', expiry: '30-12-2031' },
            { line: '1', code: '2690000005525', description: 'GUATERO SEMILLA', quantity: 2, lot: 'L2', expiry: '30-12-2032' },
            { line: '2', code: '2690000006188', description: 'TOALLAS 25 UND', quantity: 16, lot: 'A61', expiry: '30-09-2028' },
          ],
          items: [
            { code: '2690000005525', description: 'GUATERO SEMILLA', quantity: 7, lots: [] },
            { code: '2690000006188', description: 'TOALLAS 25 UND', quantity: 16, lots: [] },
          ],
          totalUnits: 23,
        },
      ],
      { now: 5000 },
    );

    const snapshot = resolveSessionTransferSnapshot(transferSession, {}, preloaded);
    assert.ok(snapshot);
    assert.equal(snapshot.lines.length, 3);

    const rows: ReconciliationRow[] = [
      {
        sku: '2690000005525',
        name: 'GUATERO SEMILLA',
        barcode: '2690000005525',
        expected: 7,
        movements: 0,
        effectiveExpected: 7,
        counted: 6,
        diff: -1,
        status: 'faltante',
        inSnapshot: true,
        events: 2,
        contributors: ['Ana'],
        lastAt: 1000,
      },
      {
        sku: '2690000006188',
        name: 'TOALLAS 25 UND',
        barcode: '2690000006188',
        expected: 16,
        movements: 0,
        effectiveExpected: 16,
        counted: 16,
        diff: 0,
        status: 'ok',
        inSnapshot: true,
        events: 1,
        contributors: ['Ana'],
        lastAt: 1000,
      },
    ];

    const guideTicket = buildThermalCountTicketData({
      session: transferSession,
      rows,
      snapshot,
      qtyMode: 'guide',
    });
    assert.equal(guideTicket.title, 'TRANSFERENCIA DE STOCK');
    assert.equal(guideTicket.items.length, 3);
    assert.equal(guideTicket.items[0].line, '0');
    assert.equal(guideTicket.items[0].lot, 'L1');
    assert.equal(guideTicket.items[0].quantity, 5);
    assert.equal(guideTicket.headerLines[0].value, '607672');
    assert.equal(guideTicket.headerLines[3].value, 'JCANSINO');

    const countTicket = buildThermalCountTicketData({
      session: transferSession,
      rows,
      snapshot,
      qtyMode: 'counted',
      onlyDifferences: true,
    });
    assert.equal(countTicket.items.length, 1);
    assert.equal(countTicket.items[0].quantity, 6);
    assert.equal(countTicket.items[0].diff, -1);
    assert.equal(countTicket.items[0].lot, 'L1/L2');
    assert.equal(countTicket.totalExpected, 23);
    assert.equal(countTicket.totalCounted, 22);
    assert.equal(countTicket.totalDiff, -1);

    const regularTicket = buildThermalCountTicketData({
      session: session(),
      rows,
      snapshot: null,
    });
    assert.equal(regularTicket.title, 'CONTEO DE INVENTARIO');
    assert.equal(regularTicket.docType, 'inventario');
  });

  test('multi-guía: asigna SKUs únicos, llena en orden los compartidos, envía sobrante a la última guía y genera tickets 80mm separados', () => {
    const g1 = {
      guideNumber: '607672',
      baseDocument: '606467',
      transferDate: '29-12-2026',
      originWarehouse: '080',
      destinationStore: '121',
      operator: 'JCANSINO',
      status: 'En tránsito',
      subject: 'Transferencia de Stock 606467',
      messageId: 'm-1',
      lines: [
        { line: '0', code: '111111', description: 'SOLO GUIA 1', quantity: 4, lot: 'LA1', expiry: '30-12-2028' },
        { line: '1', code: '222222', description: 'COMPARTIDO', quantity: 3, lot: 'LC1', expiry: '30-06-2029' },
      ],
      items: [
        { code: '111111', description: 'SOLO GUIA 1', quantity: 4, lots: [] },
        { code: '222222', description: 'COMPARTIDO', quantity: 3, lots: [] },
      ],
      totalUnits: 7,
    };
    const g2 = {
      guideNumber: '607699',
      baseDocument: '606490',
      transferDate: '30-12-2026',
      originWarehouse: '080',
      destinationStore: '121',
      operator: 'MPEREZ',
      status: 'En tránsito',
      subject: 'Transferencia de Stock 606490',
      messageId: 'm-2',
      lines: [
        { line: '0', code: '222222', description: 'COMPARTIDO', quantity: 2, lot: 'LC2', expiry: '31-12-2029' },
        { line: '1', code: '333333', description: 'SOLO GUIA 2', quantity: 5, lot: 'LB1', expiry: '30-09-2030' },
      ],
      items: [
        { code: '222222', description: 'COMPARTIDO', quantity: 2, lots: [] },
        { code: '333333', description: 'SOLO GUIA 2', quantity: 5, lots: [] },
      ],
      totalUnits: 7,
    };

    const snapshot = createSnapshotFromTransfers([g1, g2], {
      shipment: '777003975508',
      reference: '606467/606490',
      codeToSku: { '111111': 'SKU-A' },
    });
    assert.equal(snapshot.guides?.length, 2);
    assert.equal(snapshot.guides?.[0].expectedByCode['SKU-A'], 4);
    assert.equal(snapshot.guides?.[1].guideNumber, '607699');

    const rows: ReconciliationRow[] = [
      {
        sku: 'SKU-A',
        name: 'SOLO GUIA 1',
        barcode: '111111',
        expected: 4,
        movements: 0,
        effectiveExpected: 4,
        counted: 4,
        diff: 0,
        status: 'ok',
        inSnapshot: true,
        events: 1,
        contributors: ['Ana'],
        lastAt: 1000,
      },
      {
        // Compartido: G1 espera 3, G2 espera 2 (total 5), pero se contaron 6 -> G1=3 (OK), G2=3 (+1 sobrante)
        sku: '222222',
        name: 'COMPARTIDO',
        barcode: '222222',
        expected: 5,
        movements: 0,
        effectiveExpected: 5,
        counted: 6,
        diff: 1,
        status: 'sobrante',
        inSnapshot: true,
        events: 2,
        contributors: ['Ana'],
        lastAt: 1100,
      },
      {
        sku: '333333',
        name: 'SOLO GUIA 2',
        barcode: '333333',
        expected: 5,
        movements: 0,
        effectiveExpected: 5,
        counted: 0,
        diff: -5,
        status: 'pendiente',
        inSnapshot: true,
        events: 0,
        contributors: [],
        lastAt: 0,
      },
      {
        sku: 'NC-999',
        name: 'HALLAZGO EXTRA',
        barcode: '999999',
        expected: 0,
        movements: 0,
        effectiveExpected: 0,
        counted: 1,
        diff: 1,
        status: 'hallazgo',
        inSnapshot: false,
        events: 1,
        contributors: ['Ana'],
        lastAt: 1200,
      },
    ];

    const alloc = allocateCountAcrossGuides(snapshot, rows);
    assert.equal(alloc.guides.length, 2);
    assert.equal(alloc.unassignedRows.length, 1);
    assert.equal(alloc.unassignedRows[0].sku, 'NC-999');

    // Guía 1: SKU-A (4/4 OK) + 222222 (3/3 OK) => 7/7
    assert.equal(alloc.guides[0].expectedUnits, 7);
    assert.equal(alloc.guides[0].countedUnits, 7);
    assert.equal(alloc.guides[0].diffUnits, 0);
    assert.equal(alloc.guides[0].okCount, 2);

    // Guía 2: 222222 (3/2 sobrante +1) + 333333 (0/5 pendiente) => 3/7
    assert.equal(alloc.guides[1].expectedUnits, 7);
    assert.equal(alloc.guides[1].countedUnits, 3);
    assert.equal(alloc.guides[1].diffUnits, -4);
    assert.equal(alloc.guides[1].sobranteCount, 1);
    assert.equal(alloc.guides[1].pendienteCount, 1);

    // Suma asignada (7 + 3 = 10) == suma contada en guías (4 + 6 + 0 = 10)
    assert.equal(alloc.guides[0].countedUnits + alloc.guides[1].countedUnits, 10);

    // Etiqueta inline legible para SKU compartido
    assert.equal(
      formatGuideAllocationHint(alloc.bySku.get('222222')),
      'G. 607672 OK · G. 607699 (3/2, +1)',
    );

    // Tickets 80mm individuales por guía
    const multiSession: CountSession = {
      ...session(),
      id: 'ses-multi',
      name: '2 Guías · 607672 + 607699',
      status: 'closed',
    };
    const t1 = buildThermalCountTicketData({
      session: multiSession,
      rows,
      snapshot,
      selectedGuideId: snapshot.guides![0].id,
      qtyMode: 'counted',
    });
    assert.equal(t1.headerLines[0].value, '607672');
    assert.equal(t1.headerLines[1].value, '606467');
    assert.equal(t1.headerLines[3].value, 'JCANSINO');
    assert.equal(t1.items.length, 2);
    assert.equal(t1.totalCounted, 7);
    assert.equal(t1.items.find((i) => i.code === '222222')?.quantity, 3);
    assert.equal(t1.items.find((i) => i.code === '222222')?.lot, 'LC1');

    const t2 = buildThermalCountTicketData({
      session: multiSession,
      rows,
      snapshot,
      selectedGuideId: snapshot.guides![1].id,
      qtyMode: 'counted',
    });
    assert.equal(t2.headerLines[0].value, '607699');
    assert.equal(t2.headerLines[1].value, '606490');
    assert.equal(t2.headerLines[3].value, 'MPEREZ');
    assert.equal(t2.items.length, 2);
    assert.equal(t2.totalCounted, 3);
    assert.equal(t2.items.find((i) => i.code === '222222')?.quantity, 3);
    assert.equal(t2.items.find((i) => i.code === '222222')?.diff, 1);
    assert.equal(t2.items.find((i) => i.code === '222222')?.lot, 'LC2');
  });

  test('sessionTransferMeta: compacta, parsea, fusiona sin perder lotes y viaja en normalizeSession', () => {
    const bigLines = Array.from({ length: 120 }, (_, i) => ({
      line: String(i + 1),
      code: `1000${i}`,
      description: `Producto muy largo de farmacia para probar recorte seguro #${i} `.repeat(3),
      quantity: 2,
      expiry: '31-12-2027',
      lot: `L${i}`,
    }));
    const fullSnap = {
      guideNumber: '607672',
      baseDocument: '606467',
      transferDate: '21-12-2026',
      originWarehouse: 'BODEGA CENTRAL',
      destinationStore: '121',
      operator: 'JCANSINO',
      status: 'EN TRANSITO',
      shipment: '777004001952',
      lines: bigLines,
      guides: [
        {
          id: '607672-606467-0',
          guideNumber: '607672',
          baseDocument: '606467',
          transferDate: '21-12-2026',
          originWarehouse: 'BODEGA CENTRAL',
          destinationStore: '121',
          operator: 'JCANSINO',
          status: 'EN TRANSITO',
          lines: bigLines,
          expectedByCode: { '10000': 2 },
          expectedTotal: 2,
        },
      ],
      savedAt: 2000,
    };

    const compacted = compactSessionTransferSnapshot(fullSnap, 4000);
    assert.ok(compacted);
    assert.ok(JSON.stringify(compacted).length <= 4000);
    assert.equal(compacted!.guideNumber, '607672');
    assert.equal(compacted!.guides?.length, 1);
    assert.equal(compacted!.guides![0].expectedByCode['10000'], 2);

    // parseSessionTransferSnapshot tolera JSON inválido o vacío
    assert.equal(parseSessionTransferSnapshot(''), null);
    assert.equal(parseSessionTransferSnapshot('{corrupto'), null);
    const roundTrip = parseSessionTransferSnapshot(JSON.stringify(compacted));
    assert.ok(roundTrip);
    assert.equal(roundTrip!.baseDocument, '606467');

    // Fusionar conserva el snapshot local con líneas completas frente a uno remoto compactado
    const mergedKeepRich = mergeSessionTransferSnapshot(fullSnap, compacted!);
    assert.equal(mergedKeepRich.guides![0].lines.length, 120);

    // normalizeSession preserva transferMeta cuando viene como string JSON desde Google Sheets
    const normalized = normalizeSession({
      id: 'ses_sync_1',
      code: 'ABC123',
      name: 'Guía 607672',
      mode: 'guided',
      status: 'open',
      location: 'Local 121',
      notes: '',
      createdAt: 1000,
      createdBy: 'Ana',
      updatedAt: 2000,
      expected: { '10000': 2 },
      expectedTotal: 2,
      hasTheoretical: true,
      transferMeta: JSON.stringify(compacted),
    });
    assert.ok(normalized);
    assert.ok(normalized!.transferMeta);
    assert.equal(normalized!.transferMeta!.guideNumber, '607672');
    assert.equal(normalized!.transferMeta!.shipment, '777004001952');
  });

  section('Permisos, identificadores y análisis UI de manifiestos');

  test('permissions: distingue privilegios entre admin, supervisor y operador', () => {
    assert.equal(canPublishCatalog('admin'), true);
    assert.equal(canPublishCatalog('supervisor'), true);
    assert.equal(canPublishCatalog('operator'), false);

    assert.equal(canManageConnection('admin'), true);
    assert.equal(canManageConnection('supervisor'), true);
    assert.equal(canManageConnection('operator'), false);

    assert.equal(canCloseSession('supervisor'), true);
    assert.equal(canCloseSession('operator'), false);
    assert.equal(canEditReconciliation('supervisor'), true);
    assert.equal(canEditReconciliation('operator'), false);
    assert.equal(canEditSession('supervisor'), true);
    assert.equal(canEditSession('operator'), false);

    assert.equal(canDeleteSession('admin'), true);
    assert.equal(canDeleteSession('supervisor'), false);
    assert.equal(canDeleteSession('operator'), false);
  });

  test('ids: uid, sessionCode sin colisiones y normalizeJoinCode', () => {
    assert.ok(uid('ses_').startsWith('ses_'));
    assert.equal(normalizeJoinCode(' ab-12_cd99xx '), 'AB12CD99');

    const first = sessionCode();
    assert.equal(first.length, 6);
    assert.ok(/^[A-Z0-9]{6}$/.test(first));
    const second = sessionCode([first]);
    assert.notEqual(second, first);
  });

  test('manifestAnalysis: formatFileSize, cleanSenderName y buildEmailAnalysisState', () => {
    assert.equal(formatFileSize(0), '');
    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(2048), '2 KB');
    assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');

    assert.equal(
      cleanSenderName('Bodega Central <bodegamaquilas@farmaciasknop.cl>'),
      'bodegamaquilas@farmaciasknop.cl',
    );
    assert.equal(cleanSenderName('noreply@knop.cl'), 'noreply@knop.cl');

    const emailItem = {
      messageId: 'msg-x',
      attachmentIndex: 0,
      filename: 'Manifiesto_101.pdf',
      mimeType: 'application/pdf',
      size: 12000,
      date: '2026-12-29',
      from: 'bodega@knop.cl',
      subject: 'Manifiesto 101',
    };

    const okState = buildEmailAnalysisState(
      {
        ok: true,
        entriesAdded: 2,
        alreadyLoaded: 0,
        rowsDetected: 5,
        hasTargetCommuneInText: true,
        isLikelyScanned: false,
        pageTextSample: '',
        communeOnlyMatches: [],
        warnings: [],
        importedShipments: [{ shipment: '777001', reference: '600001' }],
        usedDriveOcr: true,
      },
      emailItem,
      { activeCommuneFilter: 'ANTOFAGASTA', activeRecipientFilter: 'LOCAL 121' },
    );
    assert.equal(okState.status, 'loaded');
    assert.equal(okState.tone, 'success');
    assert.equal(okState.label, 'Drive OCR: Cargados 2');
    assert.ok(okState.summary.includes('Se importaron 2 envío(s)'));

    const errState = buildEmailAnalysisState(
      {
        ok: false,
        entriesAdded: 0,
        alreadyLoaded: 0,
        rowsDetected: 0,
        hasTargetCommuneInText: false,
        isLikelyScanned: false,
        pageTextSample: '',
        communeOnlyMatches: [],
        warnings: [],
        message: 'Timeout Drive',
      },
      emailItem,
      { activeCommuneFilter: 'ANTOFAGASTA', activeRecipientFilter: 'LOCAL 121' },
    );
    assert.equal(errState.status, 'error');
    assert.equal(errState.tone, 'danger');
    assert.equal(errState.summary, 'Timeout Drive');
  });

  section('Vinculación retroactiva de cubetas y conteos en proceso');

  test('sessionHasShipmentLink, buildLinkedSessionFields y buildLinkedTransferSnapshot preservan datos existentes', () => {
    const manualTransferSession: CountSession = {
      id: 'ses_manual_1',
      code: 'M12345',
      name: 'Guía 607672 · Doc. Base 607626',
      mode: 'guided',
      status: 'open',
      location: 'Local 121',
      notes: 'Origen: BODEGA CENTRAL · Ref. 607626',
      createdAt: 1000,
      createdBy: 'Auxiliar',
      updatedAt: 1500,
      expected: { '10000': 3 },
      expectedTotal: 3,
      hasTheoretical: true,
      scopeLabel: 'Guía 607672 · Doc. 607626',
    };

    assert.equal(sessionHasShipmentLink(manualTransferSession, undefined), false);

    const fields = buildLinkedSessionFields(manualTransferSession, {
      shipment: '880082122963',
      reference: '607626',
      manifestNumber: 'MAN-42',
    });
    assert.ok(fields.notes.includes('Envío 880082122963'));
    assert.ok(fields.notes.includes('Manifiesto: MAN-42'));
    assert.equal((fields.notes.match(/Ref\.\s*607626/g) ?? []).length, 1);
    assert.ok(fields.scopeLabel.includes('Envío 880082122963'));

    const existingSnap = {
      guideNumber: '607672',
      baseDocument: '607626',
      transferDate: '21-12-2026',
      originWarehouse: 'BODEGA CENTRAL',
      destinationStore: '121',
      operator: 'JCANSINO',
      status: 'EN TRANSITO',
      lines: [{ code: '10000', description: 'Paracetamol', quantity: 3 }],
      savedAt: 2000,
    };
    const linkedSnap = buildLinkedTransferSnapshot(
      manualTransferSession,
      existingSnap,
      { shipment: '880082122963', reference: '607626', manifestNumber: 'MAN-42' },
      3000,
    );
    assert.equal(linkedSnap.shipment, '880082122963');
    assert.equal(linkedSnap.manifestNumber, 'MAN-42');
    assert.equal(linkedSnap.lines.length, 1);

    // mergeSessionTransferSnapshot conserva líneas ricas locales y el envío nuevo al sincronizar
    const mergedWithNewShipment = mergeSessionTransferSnapshot(existingSnap, {
      ...linkedSnap,
      lines: [],
    });
    assert.equal(mergedWithNewShipment.lines.length, 1);
    assert.equal(mergedWithNewShipment.shipment, '880082122963');

    const linkedSession: CountSession = {
      ...manualTransferSession,
      notes: fields.notes,
      scopeLabel: fields.scopeLabel,
    };
    assert.equal(sessionHasShipmentLink(linkedSession, linkedSnap), true);
  });

  test('findUnlinkedOpenSessionForShipment enlaza únicamente cuando hay coincidencia inequívoca', () => {
    const manifest: ManifestShipment = {
      id: 'man_880',
      shipment: '880082122963',
      recipient: 'LOCAL 121',
      commune: 'ANTOFAGASTA',
      reference: '607626/607672',
      manifestNumber: '9001',
      importedAt: 5000,
    };
    const openUnlinked: CountSession = {
      id: 'ses_open_unlinked',
      code: 'A11111',
      name: 'Guía 607672',
      mode: 'guided',
      status: 'open',
      location: 'Local 121',
      notes: 'Ref. 607626',
      createdAt: 1000,
      createdBy: 'Auxiliar',
      updatedAt: 2000,
      expected: { '10000': 2 },
      expectedTotal: 2,
      hasTheoretical: true,
    };
    const closedMatch: CountSession = {
      ...openUnlinked,
      id: 'ses_closed',
      status: 'closed',
    };

    const matched = findUnlinkedOpenSessionForShipment({
      shipment: '11012434017 + 880082122963 + 001',
      manifest,
      sessions: [closedMatch, openUnlinked],
      sessionTransferMeta: {},
    });
    assert.equal(matched?.id, 'ses_open_unlinked');

    // Si ya tiene envío vinculado, no vuelve a tomarse como pendiente
    const alreadyLinked = findUnlinkedOpenSessionForShipment({
      shipment: '880082122963',
      manifest,
      sessions: [openUnlinked],
      sessionTransferMeta: {
        ses_open_unlinked: {
          guideNumber: '607672',
          baseDocument: '607626',
          transferDate: '',
          originWarehouse: '',
          destinationStore: '',
          operator: '',
          status: '',
          shipment: '880082122963',
          lines: [],
          savedAt: 3000,
        },
      },
    });
    assert.equal(alreadyLinked, null);

    // Si hay 2 sesiones abiertas distintas con la misma referencia, evita adivinar
    const duplicateOpen: CountSession = {
      ...openUnlinked,
      id: 'ses_open_dup',
      code: 'B22222',
    };
    const ambiguous = findUnlinkedOpenSessionForShipment({
      shipment: '880082122963',
      manifest,
      sessions: [openUnlinked, duplicateOpen],
      sessionTransferMeta: {},
    });
    assert.equal(ambiguous, null);
  });

  section('Captura de vencimientos y puente a VENCIMIENTOS');

  test('validación MM/YYYY, años rápidos 2027/2028, CU_VC, fin de mes y fila de 14 columnas', () => {
    assert.deepEqual([...EXPIRY_QUICK_YEARS], ['2027', '2028']);
    assert.equal(padExpiryMonth(3), '03');
    assert.equal(padExpiryMonth('12'), '12');
    assert.equal(padExpiryMonth('13'), '');
    assert.equal(isValidExpiryMonth('01'), true);
    assert.equal(isValidExpiryMonth('00'), false);
    assert.equal(isValidExpiryYear('2027'), true);
    assert.equal(isValidExpiryYear('27'), false);

    assert.equal(buildCuVc('7803504404106', 2027, 3), '7803504404106202703');
    assert.equal(getEndOfMonthFormatted(2028, 2), '29/02/2028');
    assert.equal(getEndOfMonthFormatted(2027, 10), '31/10/2027');

    assert.deepEqual(parseTheoreticalExpiry('31-10-2027'), { mm: '10', yyyy: '2027' });
    assert.deepEqual(parseTheoreticalExpiry('2028-02-15'), { mm: '02', yyyy: '2028' });
    assert.deepEqual(parseTheoreticalExpiry('05/27'), { mm: '05', yyyy: '2027' });
    assert.deepEqual(parseTheoreticalExpiry('2027-08'), { mm: '08', yyyy: '2027' });
    assert.equal(parseTheoreticalExpiry('sin fecha'), null);

    const fixedDate = new Date(2027, 4, 15, 9, 30, 5);
    const row = toVencimientosRow14({
      sku: '7803504404106',
      mm: '2',
      yyyy: '2028',
      producto: 'PALTOMIEL JARABE',
      rutProveedor: '76123456-7',
      politica: 'CANJE 90 DIAS',
      diasRetiro: 90,
      mundo: 'RESPIRATORIO',
      pm: 'ANA',
      now: fixedDate,
    });
    assert.equal(row.length, 14);
    assert.ok(String(row[0]).startsWith('VC-'));
    assert.equal(row[1], '7803504404106');
    assert.equal(row[2], 'PALTOMIEL JARABE');
    assert.equal(row[3], '02');
    assert.equal(row[4], '2028');
    assert.equal(row[5], '29/02/2028');
    assert.equal(row[6], '76123456-7');
    assert.equal(row[7], 'CANJE 90 DIAS');
    assert.equal(row[8], 90);
    assert.equal(row[9], 'RESPIRATORIO');
    assert.equal(row[10], 'ANA');
    assert.equal(row[11], '2027-05-15 09:30:05');
    assert.equal(row[12], '7803504404106202802');
    assert.equal(row[13], 'VENCIMIENTO');
  });

  test('resolveExpiryProductBarcode y extractGuideTheoreticalExpiries extraen código de caja y fechas de guía', () => {
    const prod: CatalogProduct = {
      sku: 'SKU-100',
      name: 'Producto Caja',
      barcodes: ['7801112223334', '7809998887776'],
    };
    assert.equal(resolveExpiryProductBarcode(prod, '7809998887776'), '7809998887776');
    assert.equal(resolveExpiryProductBarcode(prod, ''), '7801112223334');
    assert.equal(
      resolveExpiryProductBarcode({ sku: 'NC-7804445556667', name: 'NC', barcodes: [] }, ''),
      '7804445556667',
    );

    const options = extractGuideTheoreticalExpiries({
      sku: '00100',
      barcode: '7801112223334',
      transferSnapshot: {
        guideNumber: '607672',
        baseDocument: '607626',
        transferDate: '01-01-2027',
        originWarehouse: 'CENTRAL',
        destinationStore: '121',
        operator: 'OP',
        status: 'OK',
        lines: [{ code: '100', description: 'Prod', quantity: 5, expiry: '31-10-2027' }],
        guides: [
          {
            guideNumber: '607672',
            baseDocument: '607626',
            transferDate: '01-01-2027',
            originWarehouse: 'CENTRAL',
            destinationStore: '121',
            operator: 'OP',
            status: 'OK',
            lines: [
              { code: '100', description: 'Prod', quantity: 5, expiry: '31-10-2027' },
              { code: '7801112223334', description: 'Prod', quantity: 2, expiry: '15/06/2028' },
            ],
            savedAt: 1000,
          },
        ],
        savedAt: 1000,
      },
    });
    assert.deepEqual(
      options.map((o) => `${o.mm}/${o.yyyy}`),
      ['10/2027', '06/2028'],
    );
  });

  test('isSessionExpiryCaptureEnabled aplica alcance predeterminado y permite activar/desactivar en cualquier ámbito', () => {
    const baseSession: CountSession = {
      id: 'ses_scope',
      code: 'ABC123',
      name: 'Inventario General',
      mode: 'blind',
      status: 'open',
      location: 'Local 121',
      notes: '',
      createdAt: 1000,
      createdBy: 'Admin',
      updatedAt: 1000,
      expected: {},
      expectedTotal: 0,
      hasTheoretical: false,
    };
    const guideSession: CountSession = {
      ...baseSession,
      id: 'ses_guide',
      name: 'Guía 607672 · Doc. Base 607626',
      mode: 'guided',
      hasTheoretical: true,
    };
    const invoiceSession: CountSession = {
      ...baseSession,
      id: 'ses_invoice',
      name: 'Factura 45120',
      mode: 'guided',
      hasTheoretical: true,
      scopeLabel: 'Factura proveedor',
    };

    assert.equal(isSessionExpiryCaptureEnabled({ session: baseSession }), false);
    assert.equal(isSessionExpiryCaptureEnabled({ session: guideSession }), true);
    assert.equal(isSessionExpiryCaptureEnabled({ session: invoiceSession }), true);

    // Override explícito permite activar en ciego/general y desactivar en guías/facturas
    assert.equal(
      isSessionExpiryCaptureEnabled({
        session: baseSession,
        overrides: { ses_scope: true },
      }),
      true,
    );
    assert.equal(
      isSessionExpiryCaptureEnabled({
        session: guideSession,
        overrides: { ses_guide: false },
      }),
      false,
    );
    assert.equal(
      isSessionExpiryCaptureEnabled({
        session: invoiceSession,
        overrides: { ses_invoice: false },
      }),
      false,
    );
    assert.equal(
      isSessionExpiryCaptureEnabled({
        session: guideSession,
        bridgeEnabled: false,
      }),
      false,
    );
  });

  test('catálogo, políticas jerárquicas y extracción de CU_VC desde VENCIMIENTOS', () => {
    const cuSet = extractExistingCuVcSet([
      ['ID_VC', 'SKU_VC', 'PRODUCTO_VC', 'MM', 'YYYY', 'FECHA_VC', 'G', 'H', 'I', 'J', 'K', 'L', 'CU_VC'],
      ['VC-1', '780001', 'A', '05', '2027', '31/05/2027', '', '', '', '', '', '', '780001202705'],
      ['VC-2', '780002', 'B', '9', '2028', '30/09/2028', '', '', '', '', '', '', ''],
    ]);
    assert.equal(cuSet.has('780001202705'), true);
    assert.equal(cuSet.has('780002202809'), true);

    const catMap = parseCatalogSheetLookup([
      ['COD_PRODUCTO', 'DESCRIPCION', 'RUT_PROVEEDOR', 'PROVEEDOR', 'FAMILIA', 'MUNDO', 'PM'],
      ['7801234', 'REMEDIO A', '76111222-3', 'LAB KNOP', 'FITOTERAPIA', 'NATURAL', 'CARLA'],
      ['7805678', 'REMEDIO B', '76111222-3', 'LAB KNOP', 'DERMO', 'PIEL', 'LUIS'],
    ]);
    const policies = parsePoliciesSheetLookup([
      ['COD_PRODUCTO', 'RUT_PROVEEDOR', 'PROVEEDOR', 'FAMILIA', 'POLITICA', 'DIAS RETIRO_VC'],
      ['', '76111222-3', '', 'FITOTERAPIA', 'CANJE 120', '120'],
      ['7805678', '', '', '', 'SIN CANJE', '30'],
    ]);

    const fitItem = catMap.get('7801234');
    assert.deepEqual(
      resolvePolicyForCatalogItem({ skuCandidates: ['7801234'], catalogItem: fitItem, policies }),
      { policy: 'CANJE 120', daysRetiro: 120 },
    );

    const overrideItem = catMap.get('7805678');
    assert.deepEqual(
      resolvePolicyForCatalogItem({
        skuCandidates: ['7805678'],
        catalogItem: overrideItem,
        policies,
      }),
      { policy: 'SIN CANJE', daysRetiro: 30 },
    );
  });

  await testAsync(
    'syncPendingExpiriesBatch omite >2028, deduplica CU_VC y envía text/plain sin token por defecto',
    async () => {
      invalidateExpiryRemoteContextCache();
      const requests: Array<{ url: string; contentType: string; body: Record<string, unknown> }> = [];

      const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        requests.push({
          url: String(input),
          contentType: String((init?.headers as Record<string, string> | undefined)?.['Content-Type'] ?? ''),
          body: parsed,
        });

        if (parsed.action === 'getAllSheetsData') {
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                VENCIMIENTOS: [
                  ['ID_VC', 'SKU_VC', 'PRODUCTO_VC', 'MM', 'YYYY', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'CU_VC', 'TIPO'],
                  ['VC-9', '780999', 'EXISTENTE', '04', '2027', '30/04/2027', '', '', '', '', '', '', '780999202704', 'VENCIMIENTO'],
                ],
                CATALOGO: [
                  ['COD_PRODUCTO', 'DESCRIPCION', 'RUT_PROVEEDOR', 'PROVEEDOR', 'FAMILIA', 'MUNDO', 'PM'],
                  ['780111', 'JARABE TEST', '99888777-6', 'KNOP', 'JARABES', 'RESPIRATORIO', 'MARIA'],
                ],
                POLITICAS: [
                  ['COD_PRODUCTO', 'RUT_PROVEEDOR', 'PROVEEDOR', 'FAMILIA', 'POLITICA', 'DIAS RETIRO_VC'],
                  ['', '99888777-6', '', '', 'RETIRO 60', '60'],
                ],
              },
            }),
            { status: 200 },
          );
        }

        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }) as typeof fetch;

      const entries: Array<{ sessionId: string; entry: SessionSkuExpiry }> = [
        {
          sessionId: 'ses_1',
          entry: {
            sku: 'SKU-SKIP',
            barcode: '780000',
            productName: 'Omitido 2030',
            skipped: true,
            syncStatus: 'skipped',
            updatedAt: 1000,
          },
        },
        {
          sessionId: 'ses_1',
          entry: {
            sku: 'SKU-DUP',
            barcode: '780999',
            productName: 'Duplicado',
            mm: '04',
            yyyy: '2027',
            cuVc: '780999202704',
            skipped: false,
            syncStatus: 'pending',
            updatedAt: 1001,
          },
        },
        {
          sessionId: 'ses_1',
          entry: {
            sku: 'SKU-NEW',
            barcode: '780111',
            productName: 'Jarabe',
            mm: '11',
            yyyy: '2028',
            cuVc: '780111202811',
            skipped: false,
            syncStatus: 'pending',
            updatedAt: 1002,
          },
        },
      ];

      const result = await syncPendingExpiriesBatch({
        entries,
        connection: {
          url: 'https://script.google.com/macros/s/demo/exec',
          spreadsheetId: 'sheet_123',
        },
        forceRefreshContext: true,
        fetcher: mockFetch,
      });

      assert.equal(result.uploadedCount, 1);
      assert.equal(result.duplicateCount, 1);
      assert.equal(result.failedIds.length, 0);
      assert.equal(result.syncedIds.length, 2);

      assert.equal(requests.length, 2);
      assert.equal(requests[0].contentType, 'text/plain;charset=utf-8');
      assert.equal('securityToken' in requests[0].body, false);
      assert.equal(requests[1].body.action, 'appendRows');
      assert.equal(requests[1].body.sheetName, 'VENCIMIENTOS');
      const sentRows = requests[1].body.rows as Array<Array<string | number>>;
      assert.equal(sentRows.length, 1);
      assert.equal(sentRows[0].length, 14);
      assert.equal(sentRows[0][1], '780111');
      assert.equal(sentRows[0][2], 'JARABE TEST');
      assert.equal(sentRows[0][7], 'RETIRO 60');
      assert.equal(sentRows[0][8], 60);
      assert.equal(sentRows[0][12], '780111202811');
      assert.equal(sentRows[0][13], 'VENCIMIENTO');
    },
  );

  await testAsync(
    'setSessionSkuQuantity permite nota personalizada (ej. Completar teórico) y calcula delta exacto',
    async () => {
      let recordedInput: any = null;
      const fakeHost: any = {
        getState: () => ({
          events: [
            {
              id: 'ev_1',
              sessionId: 'ses_test',
              sku: '7801234',
              skuName: 'Producto 50',
              barcode: '7801234',
              delta: 1,
              kind: 'scan',
              createdAt: 1000,
            },
          ],
        }),
        addCount: async (input: any) => {
          recordedInput = input;
          return { id: 'ev_2', ...input, createdAt: 2000 };
        },
      };

      const res = await setSessionSkuQuantity(
        fakeHost,
        'ses_test',
        { sku: '7801234', skuName: 'Producto 50', barcode: '7801234' },
        50,
        'Completar teórico',
      );

      assert.ok(res);
      assert.equal(recordedInput.delta, 49);
      assert.equal(recordedInput.kind, 'adjust');
      assert.equal(recordedInput.note, 'Completar teórico');
    },
  );

  test('appsscript/Code.gs: persiste y recupera transferMeta en CONTEO_SESIONES preservando respaldo', () => {
    const code = readFileSync('appsscript/Code.gs', 'utf8');
    const context = vm.createContext({
      console,
      Date,
      JSON,
      Math,
      Number,
      String,
      Object,
      Array,
      isFinite,
      RegExp,
      parseInt,
    });
    vm.runInContext(code, context, { filename: 'appsscript/Code.gs' });

    const headers = Array.from(context.HEADERS.sessions as string[]);
    assert.equal(headers[headers.length - 1], 'transferMeta');

    const meta = {
      guideNumber: '607672',
      baseDocument: '607626',
      transferDate: '21-12-2026',
      originWarehouse: 'BODEGA CENTRAL',
      destinationStore: '121',
      operator: 'JCANSINO',
      status: 'EN TRANSITO',
      lines: [{ code: '780111', description: 'Jarabe', quantity: 5, expiry: '31-10-2027' }],
      savedAt: 123456,
    };

    const row = Array.from(
      context.sessionToRow_(
        {
          id: 'ses_g1',
          code: 'AB12CD',
          name: 'Guía 607672',
          mode: 'guided',
          status: 'open',
          location: 'Local 121',
          notes: 'Ref. 607626',
          createdAt: 1000,
          createdBy: 'Admin',
          updatedAt: 2000,
          expected: { '780111': 5 },
          expectedTotal: 5,
          hasTheoretical: true,
          scopeLabel: 'Guía 607672',
          transferMeta: meta,
        },
        7,
        '',
      ) as unknown[],
    );
    assert.equal(row.length, headers.length);

    const record: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      record[h] = row[i];
    });
    const parsed = context.sessionFromRow_(record);
    assert.equal(parsed.transferMeta.guideNumber, '607672');
    assert.equal(parsed.transferMeta.lines[0].expiry, '31-10-2027');

    // Si una actualización llega sin transferMeta o con JSON > 49.000 chars, conserva el existente
    const fallbackRow = Array.from(
      context.sessionToRow_(
        {
          id: 'ses_g1',
          code: 'AB12CD',
          name: 'Guía 607672',
          mode: 'guided',
          status: 'open',
          expected: { '780111': 5 },
          expectedTotal: 5,
          hasTheoretical: true,
        },
        8,
        JSON.stringify(meta),
      ) as unknown[],
    );
    assert.equal(JSON.parse(String(fallbackRow[headers.length - 1])).guideNumber, '607672');

    const oversized = { ...meta, filler: 'x'.repeat(50_000) };
    const oversizedRow = Array.from(
      context.sessionToRow_(
        {
          id: 'ses_g1',
          code: 'AB12CD',
          name: 'Guía 607672',
          mode: 'guided',
          status: 'open',
          expected: { '780111': 5 },
          expectedTotal: 5,
          hasTheoretical: true,
          transferMeta: oversized,
        },
        9,
        JSON.stringify(meta),
      ) as unknown[],
    );
    assert.equal(JSON.parse(String(oversizedRow[headers.length - 1])).guideNumber, '607672');
  });

  console.log(`\n${passed} pruebas aprobadas, ${failed} fallidas.`);
  if (failed > 0) process.exit(1);
}

void runAsyncSuites();
