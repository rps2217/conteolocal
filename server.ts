import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB por página
const MAX_PAGE_IMAGES = 6;
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

interface ManifestOcrEntry {
  rowNumber: number;
  recipient: string;
  commune: string;
  reference: string;
  shipment: string;
  expectedPackages: number;
}

interface ManifestOcrResponse {
  isManifest: boolean;
  documentType: string;
  manifestNumber: string;
  manifestDate: string;
  hasTargetCommune: boolean;
  summary: string;
  entries: ManifestOcrEntry[];
}

interface PageImageInput {
  data: string;
  mimeType: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function stripDataPrefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '').trim();
}

function estimateBase64Bytes(cleanBase64: string): number {
  const padding = cleanBase64.endsWith('==') ? 2 : cleanBase64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleanBase64.length * 3) / 4) - padding);
}

function safeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function safeDigits(value: unknown, maxLen = 30): string {
  return safeString(value, maxLen).replace(/\D+/g, '');
}

function mapGeminiError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const upper = raw.toUpperCase();

  if (upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID') || upper.includes('403')) {
    return {
      status: 403,
      message: 'La clave de Gemini no es válida o no tiene permiso. Revísala en Settings > Secrets.',
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA')) {
    return {
      status: 429,
      message: 'Se alcanzó el límite temporal de solicitudes de lectura IA. Espera unos segundos e intenta de nuevo.',
    };
  }
  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return {
      status: 502,
      message: 'El servicio de visión IA no está disponible para este modelo.',
    };
  }
  if (upper.includes('PAYLOAD') || upper.includes('TOO LARGE') || upper.includes('413')) {
    return {
      status: 413,
      message: 'El archivo PDF es demasiado grande para analizarlo por visión.',
    };
  }
  return {
    status: 502,
    message: 'No se pudo completar la lectura por visión IA. Intenta nuevamente en unos segundos.',
  };
}

function isRetryableError(error: unknown): boolean {
  const raw = (error instanceof Error ? error.message : String(error ?? '')).toUpperCase();
  return (
    raw.includes('429') ||
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('OVERLOADED') ||
    raw.includes('DEADLINE')
  );
}

async function runWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts - 1 && isRetryableError(error)) {
        const waitMs = 900 * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

const OCR_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isManifest: {
      type: 'boolean',
      description: 'True si el documento es un manifiesto, planilla de despacho o listado de envíos de CorreosChile o encomiendas.',
    },
    documentType: {
      type: 'string',
      description: 'Tipo corto del documento en español (ej. Manifiesto CorreosChile, Guía de despacho, Factura, Orden, Foto ilegible, Otro).',
    },
    manifestNumber: {
      type: 'string',
      description: 'Número de manifiesto o folio si aparece en el documento; vacío si no aparece.',
    },
    manifestDate: {
      type: 'string',
      description: 'Fecha (y hora si aparece) del documento tal como figura; vacío si no aparece.',
    },
    hasTargetCommune: {
      type: 'boolean',
      description: 'True si aparece la comuna objetivo (por ejemplo ANTOFAGASTA) en cualquier parte legible del documento.',
    },
    summary: {
      type: 'string',
      description: 'Resumen breve en una oración en español de qué contiene el documento.',
    },
    entries: {
      type: 'array',
      description: 'Filas de envíos/bultos encontradas en el documento.',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer', description: 'Número de fila en la tabla (1, 2, ...).' },
          recipient: { type: 'string', description: 'Nombre completo del destinatario o local (ej. FARMACIAS KNOP LOCAL 121).' },
          commune: { type: 'string', description: 'Comuna o ciudad de destino (ej. ANTOFAGASTA).' },
          reference: { type: 'string', description: 'Referencia, factura u orden si existe; vacío si no.' },
          shipment: { type: 'string', description: 'Solo dígitos del número de seguimiento/tracking de CorreosChile o código de barras. Vacío si es ilegible.' },
          expectedPackages: { type: 'integer', description: 'Cantidad de bultos o piezas (mínimo 1).' },
        },
        required: ['rowNumber', 'recipient', 'commune', 'reference', 'shipment', 'expectedPackages'],
      },
    },
  },
  required: [
    'isManifest',
    'documentType',
    'manifestNumber',
    'manifestDate',
    'hasTargetCommune',
    'summary',
    'entries',
  ],
};

function sanitizeOcrPayload(parsed: unknown): ManifestOcrResponse {
  const rec = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
  const rawEntries = Array.isArray(rec.entries) ? rec.entries : [];
  const entries: ManifestOcrEntry[] = rawEntries
    .slice(0, 150)
    .map((item, idx) => {
      const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const rawPkg = Number(row.expectedPackages);
      const rawRow = Number(row.rowNumber);
      return {
        rowNumber: Number.isFinite(rawRow) && rawRow > 0 ? Math.floor(rawRow) : idx + 1,
        recipient: safeString(row.recipient, 160),
        commune: safeString(row.commune, 80),
        reference: safeString(row.reference, 100),
        shipment: safeDigits(row.shipment, 32),
        expectedPackages: Number.isFinite(rawPkg) && rawPkg >= 1 ? Math.min(999, Math.floor(rawPkg)) : 1,
      };
    })
    .filter((entry) => entry.recipient || entry.commune || entry.shipment);

  return {
    isManifest: Boolean(rec.isManifest),
    documentType: safeString(rec.documentType, 80) || 'Documento',
    manifestNumber: safeString(rec.manifestNumber, 80),
    manifestDate: safeString(rec.manifestDate, 60),
    hasTargetCommune: Boolean(rec.hasTargetCommune),
    summary: safeString(rec.summary, 280),
    entries,
  };
}

interface LabelOcrResponse {
  reference: string;
  orderNumber: string;
  pedidoNumber: string;
  containerCode: string;
  boxNumber: number;
  expectedPackages: number;
  shipment: string;
  recipient: string;
  commune: string;
  notes: string;
}

const LABEL_OCR_SCHEMA = {
  type: 'object',
  properties: {
    reference: {
      type: 'string',
      description:
        'Número de referencia, folio, guía o factura impreso en la etiqueta (ej. 597871, 597871-599980/2, RT2496/1299991). Vacío si no es legible o no aparece.',
    },
    orderNumber: {
      type: 'string',
      description: 'Solo dígitos del campo Orden si aparece (ej. 257786). Vacío si no aparece.',
    },
    pedidoNumber: {
      type: 'string',
      description: 'Solo dígitos del campo Pedido si aparece (ej. 500406). Vacío si no aparece.',
    },
    containerCode: {
      type: 'string',
      description:
        'Solo dígitos del código GS1-128 SSCC de etiqueta Knop Laboratorios (ej. 00678025500004204140). Vacío si no aparece.',
    },
    boxNumber: {
      type: 'integer',
      description:
        'Número de bulto individual de la etiqueta si aparece (ej. 2 si dice "Bulto Nro 2"). Usar 0 si no aparece.',
    },
    expectedPackages: {
      type: 'integer',
      description:
        'Total de bultos del envío si aparece como fracción o total (ej. 16 si dice "1/16", "2/16" o "Bultos: 16"). NO confundir con "Bulto Nro 2". Usar 0 si no aparece.',
    },
    shipment: {
      type: 'string',
      description: 'Solo dígitos del número de seguimiento/envío CorreosChile si es legible. Vacío si no aparece.',
    },
    recipient: {
      type: 'string',
      description: 'Destinatario o cliente si es legible (ej. FK LOCAL 121). Vacío si no aparece.',
    },
    commune: {
      type: 'string',
      description: 'Comuna, localidad o planta destino si es legible (ej. ANTOFAGASTA). Vacío si no aparece.',
    },
    notes: {
      type: 'string',
      description: 'Resumen breve en una oración en español de lo que se leyó en la etiqueta (o si está borrosa/cortada).',
    },
  },
  required: [
    'reference',
    'orderNumber',
    'pedidoNumber',
    'containerCode',
    'boxNumber',
    'expectedPackages',
    'shipment',
    'recipient',
    'commune',
    'notes',
  ],
};

function sanitizeLabelOcrPayload(parsed: unknown): LabelOcrResponse {
  const rec = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
  const rawPkg = Number(rec.expectedPackages);
  const rawBox = Number(rec.boxNumber);
  return {
    reference: safeString(rec.reference, 100),
    orderNumber: safeDigits(rec.orderNumber, 20),
    pedidoNumber: safeDigits(rec.pedidoNumber, 20),
    containerCode: safeDigits(rec.containerCode, 24),
    boxNumber: Number.isFinite(rawBox) && rawBox >= 1 ? Math.min(999, Math.floor(rawBox)) : 0,
    expectedPackages:
      Number.isFinite(rawPkg) && rawPkg >= 1 ? Math.min(999, Math.floor(rawPkg)) : 0,
    shipment: safeDigits(rec.shipment, 32),
    recipient: safeString(rec.recipient, 160),
    commune: safeString(rec.commune, 80),
    notes: safeString(rec.notes, 240),
  };
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      visionConfigured: Boolean((process.env.GEMINI_API_KEY ?? '').trim()),
    });
  });

  app.post('/api/manifest-ocr', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error: 'El servicio de visión IA no está configurado en el servidor. Revisa GEMINI_API_KEY en Settings > Secrets.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const filename = safeString(body.filename, 120) || 'documento.pdf';
    const communeFilter = safeString(body.communeFilter, 80) || 'ANTOFAGASTA';
    const recipientFilter = safeString(body.recipientFilter, 120);
    const decodedBarcodes = Array.isArray(body.decodedBarcodes)
      ? body.decodedBarcodes
          .map((item) => safeDigits(item, 32))
          .filter((code) => code.length >= 6)
          .slice(0, 80)
      : [];

    const rawPdf = typeof body.pdfBase64 === 'string' ? stripDataPrefix(body.pdfBase64) : '';
    const rawImages = Array.isArray(body.pageImages) ? body.pageImages.slice(0, MAX_PAGE_IMAGES) : [];

    type ContentBlock =
      | { type: 'document'; mime_type: string; data: string }
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string };

    const inputBlocks: ContentBlock[] = [];

    if (rawPdf) {
      if (!BASE64_PATTERN.test(rawPdf)) {
        res.status(400).json({ ok: false, error: 'El PDF enviado no tiene formato base64 válido.' });
        return;
      }
      if (estimateBase64Bytes(rawPdf) > MAX_PDF_BYTES) {
        res.status(413).json({ ok: false, error: 'El PDF supera el límite de 10 MB para análisis por visión.' });
        return;
      }
      inputBlocks.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: rawPdf,
      });
    } else if (rawImages.length > 0) {
      for (const item of rawImages) {
        const img = (item && typeof item === 'object' ? item : {}) as Partial<PageImageInput>;
        const mimeType = safeString(img.mimeType, 40).toLowerCase();
        const data = typeof img.data === 'string' ? stripDataPrefix(img.data) : '';
        if (!ALLOWED_IMAGE_MIME.has(mimeType) || !data || !BASE64_PATTERN.test(data)) {
          res.status(400).json({ ok: false, error: 'Una de las imágenes de página no es válida.' });
          return;
        }
        if (estimateBase64Bytes(data) > MAX_IMAGE_BYTES) {
          res.status(413).json({ ok: false, error: 'Una página renderizada supera el límite permitido.' });
          return;
        }
        inputBlocks.push({
          type: 'image',
          mime_type: mimeType,
          data,
        });
      }
    } else {
      res.status(400).json({ ok: false, error: 'Falta enviar el PDF o las imágenes de página para analizar.' });
      return;
    }

    const barcodeHint =
      decodedBarcodes.length > 0
        ? `Además, el lector local de códigos de barras detectó estos códigos en las páginas: ${decodedBarcodes.join(', ')}. Si corresponden a una fila, úsalos para verificar exactamente los dígitos del campo shipment.`
        : 'Si no puedes leer claramente el código de barras o el número de seguimiento de una fila, deja shipment vacío en vez de inventar dígitos.';

    const targetHint = recipientFilter
      ? `Nos interesa especialmente verificar si aparece el destinatario "${recipientFilter}" y la comuna "${communeFilter}". Extrae TODAS las filas legibles del documento para que la app pueda filtrarlas correctamente.`
      : `Nos interesa especialmente verificar si aparece la comuna "${communeFilter}". Extrae TODAS las filas legibles del documento.`;

    inputBlocks.push({
      type: 'text',
      text: [
        `Analiza visualmente este archivo "${filename}" (puede ser una foto o PDF escaneado).`,
        'Si es un manifiesto o planilla de CorreosChile / envíos, extrae el número de manifiesto, fecha y cada fila (rowNumber, recipient, commune, reference, shipment, expectedPackages).',
        'Si NO es un manifiesto (por ejemplo, una factura, guía individual, comprobante o foto ilegible), indícalo con isManifest: false y describe brevemente qué es en documentType y summary.',
        `Revisa cuidadosamente si aparece "${communeFilter}" en cualquier parte legible del documento para marcar hasTargetCommune.`,
        targetHint,
        barcodeHint,
      ].join('\n'),
    });

    try {
      const interaction = await runWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          store: false,
          system_instruction:
            'Eres un extractor experto de manifiestos de transporte chilenos (especialmente CorreosChile para Farmacias Knop), incluso cuando están escaneados, inclinados, con timbres o fotografiados con celular. Nunca inventes números de seguimiento ni datos que no sean legibles.',
          generation_config: {
            thinking_level: 'low',
          },
          input: inputBlocks,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: OCR_RESPONSE_SCHEMA,
          },
        }),
      );

      const rawText = (interaction.output_text ?? '').trim();
      if (!rawText) {
        res.status(502).json({
          ok: false,
          error: 'El análisis de visión no devolvió texto legible. Intenta nuevamente.',
        });
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          ok: false,
          error: 'La respuesta del análisis no tuvo formato JSON válido.',
        });
        return;
      }

      const result = sanitizeOcrPayload(parsedJson);
      res.json({ ok: true, result });
    } catch (error) {
      const mapped = mapGeminiError(error);
      res.status(mapped.status).json({ ok: false, error: mapped.message });
    }
  });

  app.post('/api/label-ocr', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error: 'El servicio de visión IA no está configurado en el servidor.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const mimeType = safeString(body.mimeType, 40).toLowerCase() || 'image/jpeg';
    const data = typeof body.imageBase64 === 'string' ? stripDataPrefix(body.imageBase64) : '';
    const shipmentHint = safeDigits(body.shipment, 32);

    if (!ALLOWED_IMAGE_MIME.has(mimeType) || !data || !BASE64_PATTERN.test(data)) {
      res.status(400).json({ ok: false, error: 'La imagen enviada no es válida (usa JPG, PNG o WebP).' });
      return;
    }
    if (estimateBase64Bytes(data) > MAX_IMAGE_BYTES) {
      res.status(413).json({ ok: false, error: 'La fotografía supera el límite permitido de 5 MB.' });
      return;
    }

    const promptLines = [
      'Analiza esta fotografía de una etiqueta de bulto (CorreosChile y/o Preparación de Knop Laboratorios).',
      'Extrae con máxima precisión los textos legibles, SIN inventar dígitos si está borrosa, arrugada o cortada:',
      '- reference: número de referencia, folio o factura pequeño (ej. Ref., Referencia, Doc., Factura, RT2496/1299991, 597871-599980/2). NO pongas el número de Orden ni el Pedido aquí.',
      '- orderNumber: solo dígitos junto a "Orden:" si aparece (ej. 257786).',
      '- pedidoNumber: solo dígitos junto a "Pedido:" si aparece (ej. 500406).',
      '- containerCode: solo dígitos del código SSCC-18 bajo el código de barras de Knop Laboratorios (ej. (00)678025500004204140 -> 00678025500004204140).',
      '- boxNumber: número de bulto individual si ves "Bulto Nro 2" (devuelve 2). Si no se ve, devuelve 0.',
      '- expectedPackages: total de bultos del envío si ves fracción como "1/16" o "3/16" (devuelve 16) o texto "Total bultos". NO confundas "Bulto Nro 2" ni "Total unidades: 6" con el total de bultos. Si no se ve, devuelve 0.',
      '- shipment: número de envío/seguimiento de CorreosChile si es legible.',
      '- recipient y commune: destinatario/cliente/local y comuna/localidad destino si aparecen.',
      '- notes: breve frase en español resumiendo lo leído o si la etiqueta no se lee bien.',
    ];
    if (shipmentHint) {
      promptLines.push(`Contexto: el operador está revisando el envío pisteado ${shipmentHint}.`);
    }

    try {
      const interaction = await runWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          store: false,
          system_instruction:
            'Eres un lector experto de etiquetas logísticas chilenas (CorreosChile y Farmacias Knop / Knop Laboratorios). Priorizas exactitud sobre suposiciones: si un carácter es dudoso o ilegible, deja el campo vacío.',
          generation_config: {
            thinking_level: 'low',
          },
          input: [
            { type: 'image', mime_type: mimeType, data },
            { type: 'text', text: promptLines.join('\n') },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: LABEL_OCR_SCHEMA,
          },
        }),
      );

      const rawText = (interaction.output_text ?? '').trim();
      if (!rawText) {
        res.status(502).json({
          ok: false,
          error: 'No se pudo leer texto de la fotografía. Intenta con una toma más nítida.',
        });
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          ok: false,
          error: 'La lectura de la etiqueta no devolvió un formato válido.',
        });
        return;
      }

      res.json({ ok: true, result: sanitizeLabelOcrPayload(parsedJson) });
    } catch (error) {
      const mapped = mapGeminiError(error);
      res.status(mapped.status).json({ ok: false, error: mapped.message });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((req, res, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ConteoPro server listening on http://0.0.0.0:${PORT}`);
  });
}

void createApp();
