import type { CatalogProduct, CountEvent, CountSession, PackageScan, StockMovement } from '../types';
import { eanCheckDigit } from './barcode';
import { formatPackageDateParts, parsePackageBarcode } from './packages';

function makeEan(prefix: string): string {
  const base = prefix.replace(/\D/g, '').padEnd(12, '0').slice(0, 12);
  return `${base}${eanCheckDigit(base)}`;
}

function makeSscc(serial: number): string {
  const base17 = `27792550000${String(serial).padStart(6, '0')}`;
  return `00${base17}${eanCheckDigit(base17)}`;
}

interface Seed {
  sku: string;
  name: string;
  barcode: string;
  extra?: string;
  expected: number;
  unit: string;
  category: string;
  location: string;
}

const SEEDS: Seed[] = [
  { sku: 'P-1001', name: 'Paracetamol 500 mg x 20 comprimidos', barcode: makeEan('780100000001'), expected: 24, unit: 'caja', category: 'Analgésicos', location: 'Mueble A' },
  { sku: 'P-1002', name: 'Ibuprofeno 400 mg x 20 comprimidos', barcode: makeEan('780100000002'), expected: 18, unit: 'caja', category: 'Antiinflamatorios', location: 'Mueble A' },
  { sku: 'P-1003', name: 'Loratadina 10 mg x 10 comprimidos', barcode: makeEan('780100000003'), expected: 16, unit: 'caja', category: 'Antialérgicos', location: 'Mueble A' },
  { sku: 'P-1004', name: 'Omeprazol 20 mg x 14 cápsulas', barcode: makeEan('780100000004'), expected: 10, unit: 'caja', category: 'Gastrointestinal', location: 'Mueble A' },
  { sku: 'P-1005', name: 'Diclofenaco gel 1% x 60 g', barcode: makeEan('780100000005'), expected: 6, unit: 'tubo', category: 'Antiinflamatorios', location: 'Mueble A' },
  { sku: 'P-1006', name: 'Betametasona crema 0,05% x 30 g', barcode: makeEan('780100000006'), expected: 8, unit: 'tubo', category: 'Dermatología', location: 'Mueble A' },
  { sku: 'P-1007', name: 'Termómetro digital punta flexible', barcode: makeEan('780100000007'), expected: 4, unit: 'unidad', category: 'Insumos', location: 'Mueble A' },
  { sku: 'P-1008', name: 'Vitamina C 1000 mg x 20 comprimidos', barcode: makeEan('780100000008'), expected: 15, unit: 'frasco', category: 'Vitaminas', location: 'Mueble A' },
  { sku: 'P-2001', name: 'Losartán 50 mg x 30 comprimidos', barcode: makeEan('780100000021'), expected: 12, unit: 'caja', category: 'Cardiovascular', location: 'Mueble B' },
  { sku: 'P-2002', name: 'Metformina 850 mg x 30 comprimidos', barcode: makeEan('780100000022'), expected: 9, unit: 'caja', category: 'Diabetes', location: 'Mueble B' },
  { sku: 'P-2003', name: 'Amoxicilina 500 mg x 21 cápsulas', barcode: makeEan('780100000023'), expected: 14, unit: 'caja', category: 'Antibióticos', location: 'Mueble B' },
  { sku: 'P-2004', name: 'Salbutamol aerosol 100 mcg', barcode: makeEan('780100000024'), expected: 7, unit: 'inhalador', category: 'Respiratorio', location: 'Mueble B' },
  { sku: 'P-2005', name: 'Suero fisiológico 0,9% x 500 ml', barcode: makeEan('780100000025'), expected: 20, unit: 'botella', category: 'Insumos', location: 'Mueble B' },
  { sku: 'P-2006', name: 'Alcohol gel 70% x 500 ml', barcode: makeEan('780100000026'), expected: 11, unit: 'botella', category: 'Higiene', location: 'Mueble B' },
  { sku: 'P-2007', name: 'Mascarilla quirúrgica x 50 unidades', barcode: makeEan('780100000027'), expected: 8, unit: 'caja', category: 'Higiene', location: 'Mueble B' },
  { sku: 'P-2008', name: 'Guantes nitrilo talla M x 100', barcode: makeEan('780100000028'), expected: 5, unit: 'caja', category: 'Insumos', location: 'Mueble B' },
  { sku: 'P-3001', name: 'Complejo B x 30 comprimidos', barcode: makeEan('780100000031'), expected: 22, unit: 'frasco', category: 'Vitaminas', location: 'Bodega' },
  { sku: 'P-3002', name: 'Ácido fólico 5 mg x 30 comprimidos', barcode: makeEan('780100000032'), expected: 19, unit: 'frasco', category: 'Vitaminas', location: 'Bodega' },
  { sku: 'P-3003', name: 'Zinc 50 mg x 30 comprimidos', barcode: makeEan('780100000033'), expected: 13, unit: 'frasco', category: 'Vitaminas', location: 'Bodega' },
  { sku: 'P-3004', name: 'Amoxicilina jarabe 250 mg/5 ml', barcode: makeEan('780100000034'), expected: 6, unit: 'frasco', category: 'Antibióticos', location: 'Bodega' },
  { sku: 'P-3005', name: 'Ibuprofeno pediátrico 100 mg/5 ml', barcode: makeEan('780100000035'), expected: 10, unit: 'frasco', category: 'Antiinflamatorios', location: 'Bodega' },
  { sku: 'P-3006', name: 'Solución Ringer lactato x 500 ml', barcode: makeEan('780100000036'), expected: 17, unit: 'botella', category: 'Insumos', location: 'Bodega' },
  { sku: 'P-3007', name: 'Jeringa insulina 1 ml x 10 unidades', barcode: makeEan('780100000037'), expected: 25, unit: 'caja', category: 'Insumos', location: 'Bodega' },
  { sku: 'P-3008', name: 'Tiras reactivas glucosa x 50', barcode: makeEan('780100000038'), expected: 9, unit: 'frasco', category: 'Diabetes', location: 'Bodega' },
  { sku: 'P-4001', name: 'Protector solar SPF 50 x 120 ml', barcode: makeEan('780100000041'), expected: 6, unit: 'tubo', category: 'Dermatología', location: 'Mostrador' },
  { sku: 'P-4002', name: 'Crema hidratante facial x 200 ml', barcode: makeEan('780100000042'), expected: 4, unit: 'pote', category: 'Dermatología', location: 'Mostrador' },
  { sku: 'P-4003', name: 'Cepillo dental suave', barcode: makeEan('780100000043'), expected: 12, unit: 'unidad', category: 'Higiene', location: 'Mostrador' },
  { sku: 'P-4004', name: 'Algodón hidrófilo x 100 g', barcode: makeEan('780100000044'), expected: 7, unit: 'bolsa', category: 'Insumos', location: 'Mostrador' },
  { sku: 'P-4005', name: 'Venda elástica 10 cm x 4 m', barcode: makeEan('780100000045'), expected: 3, unit: 'unidad', category: 'Insumos', location: 'Mostrador' },
  { sku: 'P-4006', name: 'Gasa estéril 10 x 10 cm x 10 sobres', barcode: makeEan('780100000046'), expected: 5, unit: 'caja', category: 'Insumos', location: 'Mostrador' },
];

export function demoProducts(): CatalogProduct[] {
  return SEEDS.map((seed) => ({
    sku: seed.sku,
    name: seed.name,
    barcodes: seed.extra ? [seed.barcode, seed.extra] : [seed.barcode],
    expectedQty: seed.expected,
    hasStock: true,
    unit: seed.unit,
    category: seed.category,
    location: seed.location,
  }));
}

export interface DemoDataset {
  products: CatalogProduct[];
  sessions: CountSession[];
  events: CountEvent[];
  movements: StockMovement[];
  packages: PackageScan[];
}

export function buildDemoDataset(now = Date.now()): DemoDataset {
  const products = demoProducts();
  const bySku = new Map(products.map((product) => [product.sku, product]));
  const minutes = (value: number) => now - value * 60_000;

  function scope(location: string): { expected: Record<string, number>; total: number } {
    const expected: Record<string, number> = {};
    let total = 0;
    for (const product of products) {
      if (product.location !== location) continue;
      expected[product.sku] = product.expectedQty;
      total += product.expectedQty;
    }
    return { expected, total };
  }

  const sessionA = scope('Mueble A');
  const sessionB = scope('Mostrador');
  const sessionC = scope('Bodega');

  const sessions: CountSession[] = [
    {
      id: 'demo-session-a',
      code: 'DEMOA1',
      name: 'Conteo Mueble A',
      mode: 'guided',
      status: 'open',
      location: 'Mueble A',
      notes: 'Conteo en curso durante atención en mostrador.',
      createdAt: minutes(185),
      createdBy: 'María González',
      updatedAt: minutes(6),
      expected: sessionA.expected,
      expectedTotal: sessionA.total,
      hasTheoretical: true,
      scopeLabel: 'Mueble A',
    },
    {
      id: 'demo-session-b',
      code: 'DEMOB2',
      name: 'Conteo ciego Mostrador',
      mode: 'blind',
      status: 'open',
      location: 'Mostrador',
      notes: 'Auditoría sin referencia de stock teórico.',
      createdAt: minutes(95),
      createdBy: 'Carlos Rojas',
      updatedAt: minutes(12),
      expected: sessionB.expected,
      expectedTotal: sessionB.total,
      hasTheoretical: true,
      scopeLabel: 'Mostrador',
    },
    {
      id: 'demo-session-c',
      code: 'DEMOC3',
      name: 'Conteo Bodega cierre',
      mode: 'guided',
      status: 'closed',
      location: 'Bodega',
      notes: 'Sesión cerrada y respaldada en Google Sheets.',
      createdAt: minutes(1_440),
      createdBy: 'Pedro Silva',
      updatedAt: minutes(1_390),
      closedAt: minutes(1_390),
      expected: sessionC.expected,
      expectedTotal: sessionC.total,
      hasTheoretical: true,
      scopeLabel: 'Bodega',
    },
  ];

  let eventCounter = 0;
  function event(
    sessionId: string,
    sku: string,
    delta: number,
    minutesAgo: number,
    userName: string,
    kind: CountEvent['kind'] = 'scan',
    barcode?: string,
  ): CountEvent {
    eventCounter += 1;
    const product = bySku.get(sku);
    return {
      id: `demo-event-${eventCounter}`,
      sessionId,
      sku,
      skuName: product?.name ?? 'Código no catalogado',
      barcode: barcode ?? product?.barcodes[0] ?? sku,
      delta,
      kind,
      userId: `demo-user-${userName.replace(/\s+/g, '-').toLowerCase()}`,
      userName,
      deviceId: 'demo-device',
      createdAt: minutes(minutesAgo),
    };
  }

  const events: CountEvent[] = [
    event('demo-session-a', 'P-1001', 24, 170, 'María González'),
    event('demo-session-a', 'P-1002', 18, 164, 'María González'),
    event('demo-session-a', 'P-1003', 16, 158, 'María González'),
    event('demo-session-a', 'P-1003', 3, 151, 'María González'),
    event('demo-session-a', 'P-1004', 10, 144, 'María González'),
    event('demo-session-a', 'P-1005', 6, 136, 'Carlos Rojas'),
    event('demo-session-a', 'P-1007', 4, 128, 'Carlos Rojas'),
    event('demo-session-a', 'P-1008', 13, 119, 'Carlos Rojas'),
    event('demo-session-a', 'NC-9999999999999', 1, 111, 'Carlos Rojas', 'manual', '9999999999999'),
    event('demo-session-a', 'P-1001', -2, 98, 'María González', 'adjust'),
    event('demo-session-a', 'P-1002', 1, 12, 'María González'),
    event('demo-session-a', 'P-1004', 1, 6, 'María González'),

    event('demo-session-b', 'P-4001', 6, 88, 'Carlos Rojas'),
    event('demo-session-b', 'P-4002', 4, 82, 'Carlos Rojas'),
    event('demo-session-b', 'P-4003', 9, 74, 'Carlos Rojas'),
    event('demo-session-b', 'P-4004', 7, 65, 'María González'),
    event('demo-session-b', 'P-4006', 5, 58, 'María González'),

    event('demo-session-c', 'P-3001', 22, 1_420, 'Pedro Silva'),
    event('demo-session-c', 'P-3002', 19, 1_414, 'Pedro Silva'),
    event('demo-session-c', 'P-3003', 12, 1_408, 'Pedro Silva'),
    event('demo-session-c', 'P-3004', 6, 1_402, 'Pedro Silva'),
    event('demo-session-c', 'P-3005', 10, 1_398, 'Pedro Silva'),
    event('demo-session-c', 'P-3006', 17, 1_396, 'Pedro Silva'),
    event('demo-session-c', 'P-3007', 24, 1_394, 'Pedro Silva'),
    event('demo-session-c', 'P-3008', 9, 1_392, 'Pedro Silva'),
  ];

  const movements: StockMovement[] = [
    {
      id: 'demo-movement-1',
      sessionId: 'demo-session-a',
      sku: 'P-1004',
      skuName: bySku.get('P-1004')?.name ?? 'P-1004',
      delta: -2,
      kind: 'venta',
      note: 'Venta en caja durante el conteo',
      userId: 'demo-user-maria-gonzalez',
      userName: 'María González',
      createdAt: minutes(54),
    },
  ];

  const packageSeeds: Array<{
    id: string;
    barcode: string;
    containerCode?: string;
    orderNumber?: string;
    minutesAgo: number;
  }> = [
    { id: 'demo-pkg-1', barcode: '11012434017880082121001001', minutesAgo: 2_920 },
    { id: 'demo-pkg-2', barcode: '11012434017880082121001002', minutesAgo: 2_916 },
    { id: 'demo-pkg-3', barcode: '11012434017880082121001003', minutesAgo: 2_912 },
    { id: 'demo-pkg-4', barcode: '11012434017880082121540001', minutesAgo: 1_510 },
    { id: 'demo-pkg-5', barcode: '11012434017880082121540002', minutesAgo: 1_506 },
    { id: 'demo-pkg-6', barcode: '11012434017880082121540004', minutesAgo: 1_502 },
    { id: 'demo-pkg-7', barcode: '11012434017880082121540005', minutesAgo: 1_497 },
    {
      id: 'demo-pkg-8',
      barcode: '11012434017880082122963001',
      containerCode: '00277925500000359291',
      minutesAgo: 48,
    },
    {
      id: 'demo-pkg-9',
      barcode: '11012434017880082122963002',
      containerCode: makeSscc(359293),
      orderNumber: '257077',
      minutesAgo: 45,
    },
    {
      id: 'demo-pkg-10',
      barcode: '11012434017880082122963003',
      containerCode: '00678025500004191136',
      orderNumber: '257077',
      minutesAgo: 41,
    },
    { id: 'demo-pkg-11', barcode: '11012434017880082122963006', minutesAgo: 18 },
    { id: 'demo-pkg-12', barcode: '11012434017880082122963002', minutesAgo: 12 },
  ];

  const packages: PackageScan[] = packageSeeds.map((seed) => {
    const createdAt = minutes(seed.minutesAgo);
    const { dateLabel, dayLabel, timeLabel } = formatPackageDateParts(createdAt);
    const parsed = parsePackageBarcode(seed.barcode);
    const containerCode = seed.containerCode || parsed.containerCode;
    const orderNumber = seed.orderNumber || parsed.orderNumber;
    return {
      id: seed.id,
      barcode: parsed.formatted,
      ...(parsed.routing ? { routing: parsed.routing } : {}),
      ...(parsed.shipment ? { shipment: parsed.shipment } : {}),
      ...(parsed.packageNumber ? { packageNumber: parsed.packageNumber } : {}),
      ...(containerCode ? { containerCode } : {}),
      ...(orderNumber ? { orderNumber } : {}),
      createdAt,
      dateLabel,
      dayLabel,
      timeLabel,
    };
  });

  return { products, sessions, events, movements, packages };
}
