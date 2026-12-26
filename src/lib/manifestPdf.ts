import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as zxingNs from '@zxing/library';
import type { ManifestShipment } from '../types';

const zxing = (
  'BinaryBitmap' in zxingNs
    ? zxingNs
    : ((Reflect.get(zxingNs, 'default') as typeof zxingNs | undefined) ?? zxingNs)
) as typeof zxingNs;

const {
  BinaryBitmap,
  Code128Reader,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatOneDReader,
  RGBLuminanceSource,
} = zxing;

if (typeof window !== 'undefined' && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
}

export interface ManifestPdfMeta {
  manifestNumber: string;
  manifestDate: string;
  account?: string;
  communeOrigin?: string;
}

export interface ParsedManifestPdf {
  meta: ManifestPdfMeta;
  entries: ManifestShipment[];
  totalPages: number;
  rowsDetected: number;
  matchedRows: number;
  filteredOutRows: number;
  sampleUnmatched: Array<{ recipient: string; commune?: string }>;
  communeOnlyMatches: Array<{ rowNumber?: number; recipient: string; commune: string; reference?: string }>;
  hasTargetCommuneInText: boolean;
  isLikelyScanned: boolean;
  pageTextSample: string;
  decodedBarcodes: number;
  warnings: string[];
}

interface PdfTextBox {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface PdfBarcodeCandidate {
  code: string;
  centerX: number;
  centerY: number;
}

function mulMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function toLuminanceBand(
  img: { width: number; height: number; kind?: number; data: Uint8ClampedArray | Uint8Array },
  yStartRatio: number,
  yEndRatio: number,
): { lum: Uint8ClampedArray; width: number; height: number } {
  const w = img.width;
  const h = img.height;
  const y0 = Math.max(0, Math.floor(h * yStartRatio));
  const y1 = Math.min(h, Math.ceil(h * yEndRatio));
  const cropH = Math.max(1, y1 - y0);
  const lum = new Uint8ClampedArray(w * cropH);
  const kind = img.kind ?? 3;

  if (kind === 1) {
    // GRAYSCALE_1BPP (1 bit por píxel empaquetado MSB primero)
    const rowBytes = Math.ceil(w / 8);
    for (let y = 0; y < cropH; y += 1) {
      const srcRow = y0 + y;
      for (let x = 0; x < w; x += 1) {
        const byte = img.data[srcRow * rowBytes + (x >> 3)] ?? 255;
        const bit = (byte >> (7 - (x & 7))) & 1;
        lum[y * w + x] = bit ? 255 : 0;
      }
    }
    return { lum, width: w, height: cropH };
  }

  if (kind === 2) {
    // RGB_24BPP
    for (let y = 0; y < cropH; y += 1) {
      const srcRow = y0 + y;
      for (let x = 0; x < w; x += 1) {
        const p = (srcRow * w + x) * 3;
        const r = img.data[p] ?? 255;
        const g = img.data[p + 1] ?? 255;
        const b = img.data[p + 2] ?? 255;
        lum[y * w + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      }
    }
    return { lum, width: w, height: cropH };
  }

  // RGBA_32BPP sobre fondo blanco
  for (let y = 0; y < cropH; y += 1) {
    const srcRow = y0 + y;
    for (let x = 0; x < w; x += 1) {
      const p = (srcRow * w + x) * 4;
      const a = (img.data[p + 3] ?? 255) / 255;
      const r = (img.data[p] ?? 255) * a + 255 * (1 - a);
      const g = (img.data[p + 1] ?? 255) * a + 255 * (1 - a);
      const b = (img.data[p + 2] ?? 255) * a + 255 * (1 - a);
      lum[y * w + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return { lum, width: w, height: cropH };
}

interface PdfImageLike {
  width: number;
  height: number;
  kind?: number;
  data?: Uint8ClampedArray | Uint8Array | null;
  bitmap?: ImageBitmap | null;
}

function normalizePdfImage(img: PdfImageLike | null): {
  width: number;
  height: number;
  kind?: number;
  data: Uint8ClampedArray | Uint8Array;
} | null {
  if (!img || !img.width || !img.height) return null;
  if (img.data && img.data.length > 0) {
    return {
      width: img.width,
      height: img.height,
      kind: img.kind,
      data: img.data,
    };
  }
  if (img.bitmap) {
    try {
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(img.width, img.height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img.bitmap, 0, 0);
          const imageData = ctx.getImageData(0, 0, img.width, img.height);
          return {
            width: img.width,
            height: img.height,
            kind: 3,
            data: imageData.data,
          };
        }
      } else if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img.bitmap, 0, 0);
          const imageData = ctx.getImageData(0, 0, img.width, img.height);
          return {
            width: img.width,
            height: img.height,
            kind: 3,
            data: imageData.data,
          };
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

function decodeBarcodeImage(rawImg: PdfImageLike | null): string | null {
  const img = normalizePdfImage(rawImg);
  if (!img) return null;
  const hints = new Map();
  hints.set(DecodeHintType.TRY_HARDER, true);
  const code128 = new Code128Reader();
  const fallbackReader = new MultiFormatOneDReader(hints);

  // Recortes pensados para evitar los dígitos impresos debajo de las barras
  const bands: Array<[number, number]> = [
    [0.05, 0.65],
    [0.0, 0.72],
    [0.0, 1.0],
  ];

  for (const [start, end] of bands) {
    const { lum, width, height } = toLuminanceBand(img, start, end);
    const source = new RGBLuminanceSource(lum, width, height);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    try {
      const decoded = code128.decode(bitmap, hints);
      const clean = decoded.getText().replace(/\D+/g, '');
      if (clean.length >= 6) return clean;
    } catch {
      try {
        const decoded = fallbackReader.decode(bitmap, hints);
        const clean = decoded.getText().replace(/\D+/g, '');
        if (clean.length >= 6) return clean;
      } catch {
        // Siguiente recorte
      }
    }
  }
  return null;
}

function extractRightValue(boxes: PdfTextBox[], labelRegex: RegExp): string {
  const label = boxes.find((b) => labelRegex.test(b.str.trim()));
  if (!label) return '';
  const candidates = boxes
    .filter(
      (b) =>
        b !== label &&
        Math.abs(b.y - label.y) <= 8 &&
        b.x > label.x + 10 &&
        !labelRegex.test(b.str.trim()),
    )
    .sort((a, b) => a.x - b.x);
  return candidates[0]?.str.trim() ?? '';
}

function extractManifestMeta(headerBoxes: PdfTextBox[], fallbackName = ''): ManifestPdfMeta {
  const joined = headerBoxes.map((b) => b.str).join(' ');
  const manifestNumber =
    extractRightValue(headerBoxes, /^N[uú]mero\s+Manifiesto$/i) ||
    joined.match(/\b\d{2}-\d{2}-\d{4}_\d+_\d+\b/)?.[0] ||
    fallbackName.replace(/\.pdf$/i, '').trim() ||
    `MAN-${Date.now()}`;

  const manifestDate =
    extractRightValue(headerBoxes, /^Fecha\s+Creaci[oó]n$/i) ||
    joined.match(/\b\d{2}-\d{2}-\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?\b/)?.[0] ||
    '';

  const account =
    extractRightValue(headerBoxes, /^Cuenta\s+Cliente$/i) || undefined;

  const communeOrigin =
    extractRightValue(headerBoxes, /^Comuna$/i) || undefined;

  return {
    manifestNumber,
    manifestDate,
    ...(account ? { account } : {}),
    ...(communeOrigin ? { communeOrigin } : {}),
  };
}

function joinColumnLines(items: PdfTextBox[]): string {
  if (items.length === 0) return '';
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });
  return sorted
    .map((item) => item.str.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = globalThis.atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function normalizeManifestMatchText(value?: string): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_,.;:/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesFilterField(entryValue: string | undefined, filterValue: string | undefined): boolean {
  const normFilter = normalizeManifestMatchText(filterValue);
  if (!normFilter) return true;
  const normEntry = normalizeManifestMatchText(entryValue);
  if (!normEntry) return false;
  if (` ${normEntry} `.includes(` ${normFilter} `)) return true;

  const entryTokens = normEntry.split(' ').filter(Boolean);
  const filterTokens = normFilter.split(' ').filter(Boolean);
  if (filterTokens.length <= 1) {
    if (/^\d+$/.test(normFilter)) return entryTokens.includes(normFilter);
    return normEntry.includes(normFilter);
  }

  const hasKnopAndNumber =
    filterTokens.includes('knop') && filterTokens.some((tok) => /^\d+$/.test(tok));

  for (const token of filterTokens) {
    if (hasKnopAndNumber && token === 'local') {
      continue;
    }
    if (/^\d+$/.test(token)) {
      if (!entryTokens.includes(token)) return false;
      continue;
    }
    if (token === 'farmacias' || token === 'farmacia') {
      const hasFarmacia = entryTokens.some(
        (et) => et === 'farmacia' || et === 'farmacias',
      );
      if (!hasFarmacia) return false;
      continue;
    }
    const found = entryTokens.some((et) => et === token || et.includes(token));
    if (!found) return false;
  }

  return true;
}

export function matchesManifestTarget(
  entry: { recipient?: string; commune?: string },
  recipientFilter?: string,
  communeFilter?: string,
): boolean {
  return (
    matchesFilterField(entry.recipient, recipientFilter) &&
    matchesFilterField(entry.commune, communeFilter)
  );
}

export async function parseCorreosManifestPdf(
  input: Uint8Array | ArrayBuffer,
  options: {
    source?: ManifestShipment['source'];
    gmailMessageId?: string;
    filename?: string;
    importedAt?: number;
    recipientFilter?: string;
    communeFilter?: string;
    communeOnly?: boolean;
  } = {},
): Promise<ParsedManifestPdf> {
  const bytes =
    input instanceof Uint8Array
      ? input.slice()
      : new Uint8Array(input).slice();
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    verbosity: 0,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });
  const doc = await loadingTask.promise;
  const warnings: string[] = [];
  const entries: ManifestShipment[] = [];
  const importedAt = options.importedAt ?? Date.now();
  const source = options.source ?? 'pdf';
  const effectiveRecipientFilter = options.communeOnly ? '' : options.recipientFilter;
  const effectiveCommuneFilter = options.communeFilter;
  const normCommuneCheck = normalizeManifestMatchText(options.communeFilter || 'ANTOFAGASTA');
  const hasTargetFilter = Boolean(
    normalizeManifestMatchText(effectiveRecipientFilter) ||
      normalizeManifestMatchText(effectiveCommuneFilter),
  );

  let meta: ManifestPdfMeta = {
    manifestNumber: options.filename?.replace(/\.pdf$/i, '').trim() || `MAN-${importedAt}`,
    manifestDate: '',
  };
  let rowsDetected = 0;
  let matchedRows = 0;
  let filteredOutRows = 0;
  const sampleUnmatched: Array<{ recipient: string; commune?: string }> = [];
  const sampleUnmatchedKeys = new Set<string>();
  const communeOnlyMatches: Array<{ rowNumber?: number; recipient: string; commune: string; reference?: string }> = [];
  let hasTargetCommuneInText = false;
  let totalExtractedChars = 0;
  let page1HasImages = false;
  let pageTextSample = '';
  let decodedBarcodes = 0;

  try {
    for (let pageIndex = 1; pageIndex <= doc.numPages; pageIndex += 1) {
      const page = await doc.getPage(pageIndex);
      const textContent = await page.getTextContent();
      const boxes: PdfTextBox[] = [];
      for (const item of textContent.items) {
        if ('str' in item && item.str.trim()) {
          boxes.push({
            str: item.str,
            x: item.transform[4],
            y: item.transform[5],
            width: item.width ?? 0,
          });
        }
      }

      const pageJoinedText = boxes.map((b) => b.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
      totalExtractedChars += pageJoinedText.length;
      if (pageIndex === 1 && pageJoinedText) {
        pageTextSample = pageJoinedText.slice(0, 220);
      }
      if (normCommuneCheck && normalizeManifestMatchText(pageJoinedText).includes(normCommuneCheck)) {
        hasTargetCommuneInText = true;
      }

      if (pageIndex === 1 && pageJoinedText.length < 40) {
        try {
          const opsCheck = await page.getOperatorList();
          page1HasImages = opsCheck.fnArray.some(
            (fn) => fn === pdfjsLib.OPS.paintImageXObject || fn === pdfjsLib.OPS.paintInlineImageXObject,
          );
        } catch {
          // ignore operator check failure
        }
      }

      // Buscar encabezados de tabla en esta página
      const hdrRecipient =
        boxes.find((b) => /^DESTINATARIO:?$/i.test(b.str.trim())) ||
        boxes.find((b) => /\b(DESTINATARIO|DESTINO)\b/i.test(b.str.trim()));
      const hdrTracking =
        boxes.find((b) => /^SEGUIMIENTO:?$/i.test(b.str.trim())) ||
        boxes.find((b) => /\b(SEGUIMIENTO|TRACKING|N[°º]?\s*ENV[IÍ]O)\b/i.test(b.str.trim()));
      const hdrAnchor = hdrRecipient || hdrTracking;
      if (!hdrAnchor) continue;

      const headerY = hdrAnchor.y;
      if (pageIndex === 1) {
        meta = extractManifestMeta(
          boxes.filter((b) => b.y > headerY + 12),
          options.filename,
        );
      }

      const headerRowItems = boxes
        .filter((b) => Math.abs(b.y - headerY) <= 10)
        .sort((a, b) => a.x - b.x);

      const colPos = {
        rowNum: headerRowItems.find((b) => /^(N[°ºo]?\.?|ITEM|#)$/i.test(b.str.trim()))?.x ?? 60,
        product:
          headerRowItems.find((b) => /^(PRODUCTO|SERVICIO)\b/i.test(b.str.trim()))?.x ?? 90,
        recipient:
          headerRowItems.find((b) => /\b(DESTINATARIO|DESTINO)\b/i.test(b.str.trim()))?.x ?? 203,
        commune: headerRowItems.find((b) => /\b(COMUNA|CIUDAD)\b/i.test(b.str.trim()))?.x ?? 350,
        reference: headerRowItems.find((b) => /\b(REFERENCIA|ORDEN|REF)\b/i.test(b.str.trim()))?.x ?? 461,
        tracking:
          headerRowItems.find((b) => /\b(SEGUIMIENTO|TRACKING|ENV[IÍ]O)\b/i.test(b.str.trim()))?.x ?? 583,
        packages: headerRowItems.find((b) => /\b(BULTOS?|PIEZAS?|CANT)\b/i.test(b.str.trim()))?.x ?? 704,
      };

      const footerTopY = boxes
        .filter(
          (b) =>
            b.y < headerY - 20 &&
            (/^(ADMISI[ÓO]N CORREOS|Nombre,\s*RUT)/i.test(b.str.trim()) ||
              (b.y < Math.min(headerY - 40, 280) &&
                /^(CLIENTE|TRANSPORTE)$/i.test(b.str.trim()))),
        )
        .reduce((maxY, b) => Math.max(maxY, b.y + 18), 0);

      // Filas ancla por columna N°
      const numColRightLimit =
        colPos.product > colPos.rowNum + 6
          ? Math.max(colPos.rowNum + 18, (colPos.rowNum + colPos.product) / 2)
          : colPos.rowNum + 24;
      const rowAnchors = boxes
        .filter(
          (b) =>
            b.y < headerY - 12 &&
            b.y > footerTopY &&
            b.x <= numColRightLimit &&
            /^\d{1,4}\.?$/.test(b.str.trim()),
        )
        .sort((a, b) => b.y - a.y);

      if (rowAnchors.length === 0) continue;
      rowsDetected += rowAnchors.length;

      // Límites horizontales de columnas usando puntos medios con margen seguro
      const bProdLeft = colPos.rowNum + 18;
      const bRecipLeft = Math.min(colPos.recipient - 35, (colPos.product + colPos.recipient) / 2);
      const bCommLeft = Math.min(colPos.commune - 35, (colPos.recipient + colPos.commune) / 2);
      const bRefLeft = Math.min(colPos.reference - 30, (colPos.commune + colPos.reference) / 2);
      const bTrackLeft = (colPos.reference + colPos.tracking) / 2;
      const bPkgLeft = (colPos.tracking + colPos.packages) / 2;

      const avgRowGap =
        rowAnchors.length > 1
          ? Math.min(
              60,
              Math.max(
                28,
                (rowAnchors[0].y - rowAnchors[rowAnchors.length - 1].y) /
                  (rowAnchors.length - 1),
              ),
            )
          : 44;

      interface ParsedPageRow {
        anchor: PdfTextBox;
        topY: number;
        bottomY: number;
        rowNumber: number;
        product: string;
        recipient: string;
        commune: string;
        reference: string;
        textTracking: string;
        expectedPackages: number;
      }

      const parsedRows: ParsedPageRow[] = [];
      for (let r = 0; r < rowAnchors.length; r += 1) {
        const anchor = rowAnchors[r];
        const prevAnchor = rowAnchors[r - 1];
        const nextAnchor = rowAnchors[r + 1];

        const topY = prevAnchor
          ? (prevAnchor.y + anchor.y) / 2 - 4.5
          : Math.min(headerY - 6, anchor.y + avgRowGap / 2);
        const bottomY = nextAnchor
          ? (anchor.y + nextAnchor.y) / 2 - 4.5
          : Math.max(footerTopY, anchor.y - avgRowGap / 2 - 8);

        const rowItems = boxes.filter((b) => b.y <= topY && b.y >= bottomY);

        const product = joinColumnLines(
          rowItems.filter((b) => b.x >= bProdLeft && b.x < bRecipLeft),
        );
        const recipient = joinColumnLines(
          rowItems.filter((b) => b.x >= bRecipLeft && b.x < bCommLeft),
        );
        const commune = joinColumnLines(
          rowItems.filter((b) => b.x >= bCommLeft && b.x < bRefLeft),
        );
        const reference = joinColumnLines(
          rowItems.filter((b) => b.x >= bRefLeft && b.x < bTrackLeft),
        );
        const textTracking = joinColumnLines(
          rowItems.filter((b) => b.x >= bTrackLeft && b.x < bPkgLeft),
        ).replace(/\D+/g, '');
        const bultosRaw = joinColumnLines(rowItems.filter((b) => b.x >= bPkgLeft));
        const expectedPackages = Math.max(
          1,
          Number.parseInt(bultosRaw.replace(/\D+/g, ''), 10) || 1,
        );

        const rowNumberParsed = Number.parseInt(anchor.str.trim(), 10) || r + 1;
        const rawRowJoined = joinColumnLines(rowItems);
        const matchesCommuneColumnOrRow =
          Boolean(normCommuneCheck) &&
          (matchesFilterField(commune, options.communeFilter || 'ANTOFAGASTA') ||
            normalizeManifestMatchText(rawRowJoined).includes(normCommuneCheck));

        if (
          hasTargetFilter &&
          !matchesManifestTarget(
            {
              recipient,
              commune:
                !commune && matchesCommuneColumnOrRow
                  ? options.communeFilter || 'ANTOFAGASTA'
                  : commune,
            },
            effectiveRecipientFilter,
            effectiveCommuneFilter,
          ) &&
          !(options.communeOnly && matchesCommuneColumnOrRow)
        ) {
          filteredOutRows += 1;
          if (matchesCommuneColumnOrRow && communeOnlyMatches.length < 10) {
            communeOnlyMatches.push({
              rowNumber: rowNumberParsed,
              recipient: recipient || 'Sin destinatario',
              commune: commune || options.communeFilter || 'ANTOFAGASTA',
              ...(reference ? { reference } : {}),
            });
          }
          if (recipient && sampleUnmatched.length < 4) {
            const key = `${recipient}|${commune}`;
            if (!sampleUnmatchedKeys.has(key)) {
              sampleUnmatchedKeys.add(key);
              sampleUnmatched.push({ recipient, ...(commune ? { commune } : {}) });
            }
          }
          continue;
        }

        matchedRows += 1;
        parsedRows.push({
          anchor,
          topY,
          bottomY,
          rowNumber: Number.parseInt(anchor.str.trim(), 10) || r + 1,
          product,
          recipient,
          commune,
          reference,
          textTracking,
          expectedPackages,
        });
      }

      if (parsedRows.length === 0) continue;

      const rowsNeedingBarcode = parsedRows.filter((row) => row.textTracking.length < 8);
      const barcodeCandidates: PdfBarcodeCandidate[] = [];

      if (rowsNeedingBarcode.length > 0) {
        // Extraer y decodificar solo las imágenes de códigos de barra cercanas a filas objetivo
        const ops = await page.getOperatorList();
        const ctmStack: number[][] = [];
        let ctm = [1, 0, 0, 1, 0, 0];

        for (let i = 0; i < ops.fnArray.length; i += 1) {
          const fn = ops.fnArray[i];
          const args = ops.argsArray[i];
          if (fn === pdfjsLib.OPS.save) {
            ctmStack.push([...ctm]);
          } else if (fn === pdfjsLib.OPS.restore) {
            ctm = ctmStack.pop() ?? [1, 0, 0, 1, 0, 0];
          } else if (fn === pdfjsLib.OPS.transform && Array.isArray(args)) {
            ctm = mulMatrix(ctm, args as number[]);
          } else if (
            (fn === pdfjsLib.OPS.paintImageXObject || fn === pdfjsLib.OPS.paintInlineImageXObject) &&
            Array.isArray(args)
          ) {
            const centerX = ctm[4] + Math.abs(ctm[0]) / 2;
            const centerY = ctm[5] + Math.abs(ctm[3]) / 2;
            if (centerY >= headerY) continue;
            if (centerX < (colPos.reference + colPos.tracking) / 2 - 40) continue;

            const bandPad = rowAnchors.length === 1 ? 12 : 4;
            const maxBarcodeFilterGap =
              rowAnchors.length === 1 ? Math.max(55, avgRowGap * 1.2) : avgRowGap * 0.85;
            if (
              hasTargetFilter &&
              !rowsNeedingBarcode.some(
                (row) =>
                  (centerY <= row.topY + bandPad && centerY >= row.bottomY - bandPad) ||
                  Math.abs(centerY - row.anchor.y) <= maxBarcodeFilterGap,
              )
            ) {
              continue;
            }

            let img: PdfImageLike | null = null;
            if (fn === pdfjsLib.OPS.paintInlineImageXObject) {
              img = (args[0] as PdfImageLike | undefined) ?? null;
            } else {
              const imgId = String(args[0] ?? '');
              img = await new Promise<PdfImageLike | null>((resolve) => {
                const timer = setTimeout(() => resolve(null), 1000);
                try {
                  const targetPool =
                    imgId.startsWith('g_') &&
                    (page as unknown as { commonObjs?: typeof page.objs }).commonObjs
                      ? (page as unknown as { commonObjs: typeof page.objs }).commonObjs
                      : page.objs;
                  targetPool.get(
                    imgId,
                    (val: unknown) => {
                      clearTimeout(timer);
                      resolve((val as PdfImageLike | null) ?? null);
                    },
                    () => {
                      clearTimeout(timer);
                      resolve(null);
                    },
                  );
                } catch {
                  clearTimeout(timer);
                  resolve(null);
                }
              });
            }
            if (!img || img.width < 100 || img.height < 35) continue;

            const decoded = decodeBarcodeImage(img);
            if (decoded) {
              decodedBarcodes += 1;
              barcodeCandidates.push({ code: decoded, centerX, centerY });
            }
          }
        }
      }

      const usedBarcodes = new Set<number>();

      for (const row of parsedRows) {
        // Emparejar código de barras decodificado más cercano a esta fila
        let matchedBarcode = row.textTracking.length >= 8 ? row.textTracking : '';
        if (!matchedBarcode) {
          let bestIdx = -1;
          let bestDist = Infinity;
          const bandPad = rowAnchors.length === 1 ? 12 : 4;
          const maxBarcodePairGap =
            rowAnchors.length === 1 ? Math.max(55, avgRowGap * 1.2) : avgRowGap * 0.85;
          for (let bi = 0; bi < barcodeCandidates.length; bi += 1) {
            if (usedBarcodes.has(bi)) continue;
            const candidate = barcodeCandidates[bi];
            const insideRowBand =
              candidate.centerY <= row.topY + bandPad &&
              candidate.centerY >= row.bottomY - bandPad;
            const dist = Math.abs(candidate.centerY - row.anchor.y);
            if ((insideRowBand || dist <= maxBarcodePairGap) && dist < bestDist) {
              bestDist = dist;
              bestIdx = bi;
            }
          }
          if (bestIdx >= 0) {
            usedBarcodes.add(bestIdx);
            matchedBarcode = barcodeCandidates[bestIdx].code;
          }
        }

        if (!matchedBarcode) {
          warnings.push(
            `Fila ${row.anchor.str.trim()} (${row.recipient || 'sin destinatario'}): no se pudo leer el código de barras.`,
          );
          continue;
        }

        entries.push({
          id: `mf_${meta.manifestNumber}_${matchedBarcode}`,
          manifestNumber: meta.manifestNumber,
          manifestDate: meta.manifestDate,
          ...(meta.account ? { account: meta.account } : {}),
          ...(meta.communeOrigin ? { communeOrigin: meta.communeOrigin } : {}),
          rowNumber: row.rowNumber,
          ...(row.product ? { product: row.product } : {}),
          recipient: row.recipient || `Envío ${matchedBarcode}`,
          ...(row.commune ? { commune: row.commune } : {}),
          ...(row.reference ? { reference: row.reference } : {}),
          shipment: matchedBarcode,
          expectedPackages: row.expectedPackages,
          source,
          ...(options.gmailMessageId ? { gmailMessageId: options.gmailMessageId } : {}),
          importedAt,
        });
      }
    }
  } finally {
    await loadingTask.destroy?.();
  }

  return {
    meta,
    entries,
    totalPages: doc.numPages,
    rowsDetected,
    matchedRows,
    filteredOutRows,
    sampleUnmatched,
    communeOnlyMatches,
    hasTargetCommuneInText,
    isLikelyScanned: totalExtractedChars < 30 && page1HasImages,
    pageTextSample,
    decodedBarcodes,
    warnings,
  };
}
