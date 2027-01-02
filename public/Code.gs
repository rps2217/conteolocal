/**
 * ConteoPro — Backend para Google Apps Script + Google Sheets
 * -----------------------------------------------------------
 * 1. Abre tu planilla de inventario en Google Sheets.
 * 2. Extensiones → Apps Script. Pega este archivo como Code.gs.
 * 3. Ejecuta la función `configurar` una vez (autoriza los permisos).
 *    La consola mostrará el TOKEN de acceso.
 * 4. Implementar → Nueva implementación → Aplicación web.
 *      - Ejecutar como: yo
 *      - Quién tiene acceso: Cualquier persona
 * 5. Copia la URL /exec y el token en ConteoPro → Ajustes.
 *
 * Hojas que crea automáticamente:
 *   CONTEO_SESIONES, CONTEO_LECTURAS, CONTEO_MOVIMIENTOS,
 *   CONTEO_RESULTADOS, CONTEO_BULTOS y _CONTEOPRO_META
 */

var APP_NAME = 'ConteoPro';
var APP_VERSION = '1.6.3';
var TOKEN_PROP = 'CONTEOPRO_TOKEN';
var REV_PROP = 'CONTEOPRO_REV';

var SHEETS = {
  sessions: 'CONTEO_SESIONES',
  events: 'CONTEO_LECTURAS',
  movements: 'CONTEO_MOVIMIENTOS',
  results: 'CONTEO_RESULTADOS',
  packages: 'CONTEO_BULTOS',
  manifests: 'CONTEO_MANIFIESTOS',
  meta: '_CONTEOPRO_META',
};

var HEADERS = {
  sessions: [
    'id', 'code', 'name', 'mode', 'status', 'location', 'notes',
    'createdAt', 'createdBy', 'updatedAt', 'closedAt', 'deletedAt',
    'expected', 'expectedTotal', 'hasTheoretical', 'scopeLabel', 'rev',
    'transferMeta',
  ],
  events: [
    'id', 'sessionId', 'sku', 'skuName', 'barcode', 'delta', 'kind',
    'userId', 'userName', 'deviceId', 'createdAt', 'note', 'rev',
  ],
  movements: [
    'id', 'sessionId', 'sku', 'skuName', 'delta', 'kind', 'note',
    'userId', 'userName', 'createdAt', 'rev',
  ],
  results: [
    'archivedAt', 'sessionId', 'code', 'sessionName', 'location', 'closedAt',
    'sku', 'name', 'barcode', 'expected', 'movements', 'effectiveExpected',
    'counted', 'diff', 'status', 'contributors',
  ],
  packages: [
    'id', 'timestamp', 'fecha', 'dia', 'hora', 'codigo', 'deletedAt', 'rev',
    'encaminamiento', 'envio', 'bulto', 'contenedor', 'orden',
  ],
  manifests: [
    'id', 'manifestNumber', 'manifestDate', 'account', 'communeOrigin',
    'rowNumber', 'product', 'recipient', 'commune', 'reference',
    'shipment', 'expectedPackages', 'source', 'gmailMessageId',
    'importedAt', 'deletedAt', 'rev',
  ],
  meta: ['key', 'value'],
};

var ALIASES = {
  sku: ['sku', 'codigo sku', 'codigo', 'codigo interno', 'cod interno', 'cod', 'id', 'id producto', 'referencia', 'ref', 'clave', 'item', 'articulo'],
  barcode: ['codigo de barras', 'codigo barras', 'cod barras', 'codigo barra', 'barras', 'barcode', 'ean', 'ean13', 'upc', 'cod barra', 'codigo ean'],
  name: ['nombre', 'producto', 'descripcion', 'detalle', 'articulo', 'nombre producto', 'descripcion producto', 'glosa', 'item'],
  stock: ['stock', 'stock actual', 'cantidad', 'cantidad actual', 'existencia', 'existencias', 'saldo', 'inventario', 'qty', 'unidades', 'stock teórico', 'stock teorico'],
  unit: ['unidad', 'unidad de medida', 'um', 'medida', 'formato', 'presentacion', 'presentación'],
  provider: ['proveedor', 'provider', 'laboratorio', 'marca proveedor', 'fabricante'],
  category: ['categoria', 'rubro', 'familia', 'grupo', 'tipo', 'linea', 'línea', 'departamento'],
  location: ['ubicacion', 'bodega', 'pasillo', 'estante', 'posicion', 'posición', 'sector', 'almacen', 'almacén', 'mueble', 'rack'],
};

/* ------------------------------------------------------------------ */
/* Instalación                                                         */
/* ------------------------------------------------------------------ */

function configurar() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!spreadsheet) {
      throw new Error('Abre este script desde la planilla donde quieres guardar el conteo.');
    }
    ensureAllSheets_(spreadsheet);

    var props = PropertiesService.getScriptProperties();
    var token = props.getProperty(TOKEN_PROP);
    if (!token) {
      token = generateToken_();
      props.setProperty(TOKEN_PROP, token);
    }
    setMeta_(spreadsheet, 'token', token);
    setMeta_(spreadsheet, 'version', APP_VERSION);
    setMeta_(spreadsheet, 'installedAt', new Date().toISOString());
    setRev_(0);

    var message = [
      '',
      '========================================',
      '  ConteoPro instalado correctamente',
      '========================================',
      '',
      'Planilla: ' + spreadsheet.getName(),
      'TOKEN:    ' + token,
      '',
      'Siguiente paso:',
      '1. Implementar → Nueva implementación → Aplicación web.',
      '2. Ejecutar como: yo.',
      '3. Quién tiene acceso: Cualquier persona.',
      '4. Copia la URL que termina en /exec.',
      '',
      'Pega la URL y el TOKEN en ConteoPro → Ajustes.',
      '========================================',
      '',
    ].join('\n');

    Logger.log(message);
    try {
      spreadsheet.toast('ConteoPro listo. Revisa el registro de ejecución para ver el token.', 'ConteoPro', 12);
    } catch (ignored) {}
    return token;
  } finally {
    lock.releaseLock();
  }
}

/** Vuelve a mostrar el token actual (por si se perdió). */
function mostrarToken() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty(TOKEN_PROP);
  if (!token) {
    Logger.log('No hay token. Ejecuta configurar() primero.');
    return null;
  }
  Logger.log('TOKEN de ConteoPro: ' + token);
  return token;
}

/** Rota el token y obliga a actualizarlo en todos los equipos. */
function rotarToken() {
  var token = generateToken_();
  PropertiesService.getScriptProperties().setProperty(TOKEN_PROP, token);
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (spreadsheet) setMeta_(spreadsheet, 'token', token);
  Logger.log('Nuevo TOKEN de ConteoPro: ' + token);
  return token;
}

/** Prueba rápida de lectura del catálogo detectado. */
function probarCatalogo(nombreHoja) {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var result = getCatalog_(spreadsheet, nombreHoja || '');
  Logger.log('Hoja: ' + result.sheet);
  Logger.log('Encabezados: ' + result.headers.join(' | '));
  Logger.log('Mapeo: ' + JSON.stringify(result.mapping));
  Logger.log('Productos: ' + result.total);
  if (result.products.length) {
    Logger.log('Primer producto: ' + JSON.stringify(result.products[0]));
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Endpoints HTTP                                                      */
/* ------------------------------------------------------------------ */

function doGet(e) {
  var params = (e && e.parameter) || {};
  return handle_(params.action || 'ping', params, null);
}

function doPost(e) {
  var body = {};
  try {
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
  } catch (error) {
    return json_({ ok: false, error: 'El cuerpo de la solicitud no es JSON válido.' });
  }
  var params = (e && e.parameter) || {};
  return handle_(body.action || params.action || 'push', params, body);
}

function handle_(action, params, body) {
  try {
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!spreadsheet) throw new Error('El script no está vinculado a una planilla.');

    var tokenRequired = Boolean(getToken_());
    var provided = String((body && body.token) || params.token || '');
    if (tokenRequired && !safeEqual_(provided, getToken_())) {
      return json_({
        ok: false,
        error: 'Token inválido o ausente.',
        detail: 'Copia el token que muestra configurar() en Apps Script.',
      });
    }

    switch (action) {
      case 'ping':
        return json_({
          ok: true,
          name: APP_NAME,
          version: APP_VERSION,
          spreadsheet: spreadsheet.getName(),
          serverTime: Date.now(),
          tokenRequired: tokenRequired,
          supportsCatalogUpload: true,
          supportsPackages: true,
          supportsManifests: true,
        });

      case 'sheets':
        return json_({ ok: true, sheets: listSheets_(spreadsheet) });

      case 'catalog':
        return json_(getCatalog_(spreadsheet, String(params.sheet || (body && body.sheet) || '')));

      case 'catalog_meta':
        return json_(getCatalogMeta_(spreadsheet, String(params.sheet || (body && body.sheet) || '')));

      case 'catalog_history':
        return json_(getCatalogHistory_(spreadsheet, String(params.sheet || (body && body.sheet) || '')));

      case 'catalog_restore':
        return json_(restoreCatalog_(spreadsheet, body || {}));

      case 'catalog_aliases':
        return json_(publishCatalogAliases_(spreadsheet, body || {}));

      case 'catalog_upload':
        return json_(uploadCatalog_(spreadsheet, body || {}));

      case 'pull':
        return json_(pull_(spreadsheet, Number(params.sinceRev || (body && body.sinceRev) || 0)));

      case 'session':
        return json_({ ok: true, session: findSessionByCode_(spreadsheet, String(params.code || (body && body.code) || '')) });

      case 'push':
        return json_(push_(spreadsheet, body || {}));

      case 'archive':
        return json_(archive_(spreadsheet, body || {}));

      default:
        return json_({ ok: false, error: 'Acción desconocida: ' + action });
    }
  } catch (error) {
    return json_({
      ok: false,
      error: error && error.message ? error.message : String(error),
      detail: error && error.stack ? String(error.stack).slice(0, 600) : undefined,
    });
  }
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

function listSheets_(spreadsheet) {
  return spreadsheet.getSheets().map(function (sheet) {
    var name = sheet.getName();
    return {
      name: name,
      rows: Math.max(0, sheet.getLastRow() - 1),
      hidden: isInternalSheet_(name),
    };
  }).filter(function (item) {
    return !item.hidden;
  }).map(function (item) {
    return { name: item.name, rows: item.rows };
  });
}

function getCatalog_(spreadsheet, requestedSheet) {
  var sheet = null;
  if (requestedSheet && !isInternalSheet_(requestedSheet)) {
    sheet = spreadsheet.getSheetByName(requestedSheet);
  }
  if (!sheet) {
    sheet = spreadsheet.getSheetByName('CONTEOPRO_CATALOGO');
  }
  if (!sheet) {
    var candidates = spreadsheet.getSheets().filter(function (item) {
      return !isInternalSheet_(item.getName()) && item.getLastRow() >= 1;
    });
    sheet = candidates.length ? candidates[0] : null;
  }
  if (!sheet) {
    return {
      ok: true,
      sheet: 'CONTEOPRO_CATALOGO',
      headers: [],
      mapping: emptyMapping_(),
      total: 0,
      products: [],
      fetchedAt: Date.now(),
      version: 0,
      publishedAt: 0,
    };
  }

  var values = sheet.getDataRange().getDisplayValues();
  var catalogMeta = getCatalogMetaValues_(spreadsheet, sheet.getName());
  if (!values.length) {
    return {
      ok: true,
      sheet: sheet.getName(),
      headers: [],
      mapping: emptyMapping_(),
      total: 0,
      products: [],
      fetchedAt: Date.now(),
      version: catalogMeta.version,
      publishedAt: catalogMeta.publishedAt,
    };
  }

  var detection = detectHeader_(values);
  var headers = detection.headers;
  var mapping = detection.mapping;
  var products = [];

  if (mapping.sku !== null || mapping.barcode !== null) {
    for (var r = detection.headerRow + 1; r < values.length; r += 1) {
      var row = values[r];
      var sku = cell_(row, mapping.sku).trim();
      var barcodeRaw = cell_(row, mapping.barcode).trim();
      if (!sku && !barcodeRaw) continue;
      if (!sku) sku = barcodeRaw.split(/[,;|/\s]+/)[0];
      if (!sku) continue;
      var name = cell_(row, mapping.name).trim() || sku;
      var stockRaw = cell_(row, mapping.stock).trim();
      var expectedQty = parseNumber_(stockRaw);
      var hasStock = mapping.stock !== null && stockRaw !== '';
      products.push({
        sku: sku,
        name: name,
        barcodes: parseBarcodeList_(barcodeRaw || sku),
        expectedQty: expectedQty,
        hasStock: hasStock,
        unit: cell_(row, mapping.unit).trim() || undefined,
        provider: cell_(row, mapping.provider).trim() || undefined,
        category: cell_(row, mapping.category).trim() || undefined,
        location: cell_(row, mapping.location).trim() || undefined,
      });
    }
  }

  return {
    ok: true,
    sheet: sheet.getName(),
    headers: headers,
    mapping: mapping,
    total: products.length,
    products: products,
    fetchedAt: Date.now(),
    version: catalogMeta.version,
    publishedAt: catalogMeta.publishedAt,
  };
}

function getCatalogMeta_(spreadsheet, requestedSheet) {
  var catalog = getCatalog_(spreadsheet, requestedSheet);
  return {
    ok: true,
    sheet: catalog.sheet,
    total: catalog.total,
    version: catalog.version || 0,
    publishedAt: catalog.publishedAt,
  };
}

function getCatalogMetaValues_(spreadsheet, sheetName) {
  return {
    version: toNumber_(getMeta_(spreadsheet, 'catalogVersion:' + sheetName)),
    publishedAt: toNumber_(getMeta_(spreadsheet, 'catalogPublishedAt:' + sheetName)),
  };
}

function uploadCatalog_(spreadsheet, body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var requested = String(body.sheet || 'CONTEOPRO_CATALOGO').trim() || 'CONTEOPRO_CATALOGO';
    var name = requested.replace(/[\\/?*\\[\\]:]/g, '_').slice(0, 99);
    var products = Array.isArray(body.products) ? body.products.slice(0, 50000) : [];
    if (!products.length) throw new Error('El catálogo no contiene productos para publicar.');
    var headers = ['Código SKU', 'Descripción', 'Proveedor', 'Stock', 'Códigos de barras'];
    var sheet = ensureSheet_(spreadsheet, name, headers);
    var history = archiveCatalog_(spreadsheet, sheet, name);
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).clearContent();
    }
    var rows = products.map(function (product) {
      return [
        sanitizeCell_(product.sku),
        sanitizeCell_(product.name || product.sku),
        sanitizeCell_(product.provider),
        toNumber_(product.expectedQty),
        sanitizeCell_(Array.isArray(product.barcodes) ? product.barcodes.join(', ') : ''),
      ];
    });
    appendRows_(sheet, headers, rows);
    var version = Date.now();
    setMeta_(spreadsheet, 'catalogVersion:' + name, version);
    setMeta_(spreadsheet, 'catalogPublishedAt:' + name, version);
    saveCatalogHistory_(spreadsheet, name, history);
    return {
      ok: true,
      sheet: name,
      headers: headers,
      mapping: { sku: 'Código SKU', name: 'Descripción', provider: 'Proveedor', stock: 'Stock' },
      total: rows.length,
      fetchedAt: Date.now(),
      version: version,
      publishedAt: version,
      historyCount: getCatalogHistory_(spreadsheet, name).history.length,
    };
  } finally {
    lock.releaseLock();
  }
}

function getCatalogHistory_(spreadsheet, requestedSheet) {
  var name = String(requestedSheet || 'CONTEOPRO_CATALOGO').trim() || 'CONTEOPRO_CATALOGO';
  var raw = getMeta_(spreadsheet, 'catalogHistory:' + name);
  var history = [];
  try {
    history = raw ? JSON.parse(String(raw)) : [];
  } catch (ignored) {
    history = [];
  }
  return { ok: true, sheet: name, history: Array.isArray(history) ? history : [] };
}

function saveCatalogHistory_(spreadsheet, name, newEntry) {
  if (!newEntry) return;
  var current = getCatalogHistory_(spreadsheet, name).history;
  current.unshift(newEntry);
  var kept = current.slice(0, 10);
  for (var i = 10; i < current.length; i += 1) {
    var old = current[i];
    if (old && old.historySheet) {
      var oldSheet = spreadsheet.getSheetByName(old.historySheet);
      if (oldSheet) spreadsheet.deleteSheet(oldSheet);
    }
  }
  setMeta_(spreadsheet, 'catalogHistory:' + name, JSON.stringify(kept));
}

function archiveCatalog_(spreadsheet, sheet, name) {
  if (!sheet || sheet.getLastRow() < 2) return null;
  var historySheetName = ('CONTEO_CATALOGO_HIST_' + Date.now()).slice(0, 99);
  var copy = sheet.copyTo(spreadsheet);
  copy.setName(historySheetName);
  copy.hideSheet();
  return {
    version: toNumber_(getMeta_(spreadsheet, 'catalogVersion:' + name)) || Date.now(),
    publishedAt: toNumber_(getMeta_(spreadsheet, 'catalogPublishedAt:' + name)) || Date.now(),
    sheet: name,
    historySheet: historySheetName,
    total: Math.max(0, sheet.getLastRow() - 1),
  };
}

function restoreCatalog_(spreadsheet, body) {
  var name = String(body.sheet || 'CONTEOPRO_CATALOGO').trim() || 'CONTEOPRO_CATALOGO';
  var wanted = String(body.historySheet || '').trim();
  if (!wanted) throw new Error('Indica la versión del catálogo que quieres restaurar.');
  var source = spreadsheet.getSheetByName(wanted);
  if (!source || !isInternalSheet_(wanted)) throw new Error('La versión histórica no existe.');
  var target = ensureSheet_(spreadsheet, name, ['Código SKU', 'Descripción', 'Proveedor', 'Stock', 'Códigos de barras']);
  var history = archiveCatalog_(spreadsheet, target, name);
  var values = source.getDataRange().getValues();
  if (target.getLastRow() > 1) {
    target.getRange(2, 1, target.getLastRow() - 1, 4).clearContent();
  }
  if (values.length) {
    target.getRange(1, 1, values.length, values[0].length).setValues(values);
  }
  var version = Date.now();
  setMeta_(spreadsheet, 'catalogVersion:' + name, version);
  setMeta_(spreadsheet, 'catalogPublishedAt:' + name, version);
  saveCatalogHistory_(spreadsheet, name, history);
  return {
    ok: true,
    sheet: name,
    total: Math.max(0, values.length - 1),
    version: version,
    publishedAt: version,
    restoredFrom: wanted,
  };
}

function publishCatalogAliases_(spreadsheet, body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var name = String(body.sheet || 'CONTEOPRO_CATALOGO').trim() || 'CONTEOPRO_CATALOGO';
    var aliases = Array.isArray(body.aliases) ? body.aliases : [];
    if (!aliases.length) throw new Error('No hay códigos aprendidos para publicar.');
    var sheet = spreadsheet.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) throw new Error('No existe un catálogo publicado para actualizar.');
    var headers = ['Código SKU', 'Descripción', 'Proveedor', 'Stock', 'Códigos de barras'];
    ensureSheet_(spreadsheet, name, headers);
    var history = archiveCatalog_(spreadsheet, sheet, name);
    var values = sheet.getRange(1, 1, sheet.getLastRow(), Math.max(sheet.getLastColumn(), 5)).getDisplayValues();
    var skuColumn = 0;
    var barcodeColumn = 4;
    var rowBySku = {};
    for (var r = 1; r < values.length; r += 1) {
      var sku = String(values[r][skuColumn] || '').trim();
      if (sku) rowBySku[sku] = r + 1;
    }
    var updated = 0;
    for (var i = 0; i < aliases.length; i += 1) {
      var item = aliases[i] || {};
      var itemSku = String(item.sku || '').trim();
      var rowNumber = rowBySku[itemSku];
      if (!itemSku || !rowNumber) continue;
      var incoming = Array.isArray(item.barcodes) ? item.barcodes : [];
      var existing = String(values[rowNumber - 1][barcodeColumn] || '')
        .split(/[,;|/\s]+/)
        .map(function (code) { return code.trim(); })
        .filter(Boolean);
      var merged = existing.slice();
      for (var b = 0; b < incoming.length; b += 1) {
        var barcode = String(incoming[b] || '').trim();
        if (barcode && merged.indexOf(barcode) === -1) merged.push(barcode);
      }
      sheet.getRange(rowNumber, barcodeColumn + 1).setValue(sanitizeCell_(merged.join(', ')));
      updated += 1;
    }
    var version = Date.now();
    setMeta_(spreadsheet, 'catalogVersion:' + name, version);
    setMeta_(spreadsheet, 'catalogPublishedAt:' + name, version);
    saveCatalogHistory_(spreadsheet, name, history);
    return {
      ok: true,
      sheet: name,
      updated: updated,
      total: Math.max(0, sheet.getLastRow() - 1),
      version: version,
      publishedAt: version,
    };
  } finally {
    lock.releaseLock();
  }
}

function emptyMapping_() {
  return {
    sku: null,
    barcode: null,
    name: null,
    stock: null,
    unit: null,
    provider: null,
    category: null,
    location: null,
  };
}

function detectHeader_(values) {
  var best = { headerRow: 0, headers: [], mapping: emptyMapping_(), score: -1 };
  var limit = Math.min(values.length, 25);
  for (var r = 0; r < limit; r += 1) {
    var row = values[r];
    if (!row || row.join('').trim() === '') continue;
    var mapping = emptyMapping_();
    for (var c = 0; c < row.length; c += 1) {
      var normalized = normalizeHeader_(row[c]);
      if (!normalized) continue;
      for (var key in ALIASES) {
        if (mapping[key] !== null) continue;
        if (ALIASES[key].indexOf(normalized) !== -1) {
          mapping[key] = c;
        }
      }
    }
    var score = 0;
    if (mapping.sku !== null) score += 4;
    if (mapping.name !== null) score += 3;
    if (mapping.barcode !== null) score += 3;
    if (mapping.stock !== null) score += 2;
    if (mapping.unit !== null) score += 1;
    if (mapping.provider !== null) score += 1;
    if (mapping.category !== null) score += 1;
    if (mapping.location !== null) score += 1;
    if (score > best.score) {
      best = { headerRow: r, headers: row.map(function (h) { return String(h); }), mapping: mapping, score: score };
    }
  }
  return best;
}

function normalizeHeader_(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cell_(row, index) {
  if (index === null || index === undefined || index < 0) return '';
  var value = row[index];
  return value === null || value === undefined ? '' : String(value);
}

function parseBarcodeList_(raw) {
  var text = String(raw || '').trim();
  if (!text) return [];
  var parts = text.split(/[,;|/\n\r\t]+|\s{2,}/);
  var result = [];
  for (var i = 0; i < parts.length; i += 1) {
    var code = parts[i].replace(/^\]C1/, '').trim();
    if (code && code.length <= 64 && result.indexOf(code) === -1) result.push(code);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Sincronización                                                      */
/* ------------------------------------------------------------------ */

function pull_(spreadsheet, sinceRev) {
  var since = Number(sinceRev) || 0;
  var sessions = readTable_(spreadsheet, SHEETS.sessions, ['expected', 'hasTheoretical', 'closedAt', 'deletedAt'])
    .filter(function (row) { return toNumber_(row.rev) > since; })
    .map(sessionFromRow_);
  var events = readTable_(spreadsheet, SHEETS.events, [])
    .filter(function (row) { return toNumber_(row.rev) > since; })
    .map(eventFromRow_);
  var movements = readTable_(spreadsheet, SHEETS.movements, [])
    .filter(function (row) { return toNumber_(row.rev) > since; })
    .map(movementFromRow_);
  var packages = readTable_(spreadsheet, SHEETS.packages, [])
    .filter(function (row) { return toNumber_(row.rev) > since; })
    .map(packageFromRow_);
  var manifests = readTable_(spreadsheet, SHEETS.manifests, [])
    .filter(function (row) { return toNumber_(row.rev) > since; })
    .map(manifestFromRow_);

  var manifestSenders = parseManifestSendersMeta_(getMeta_(spreadsheet, 'manifestSenders'));
  var payload = {
    ok: true,
    rev: getRev_(),
    sessions: sessions,
    events: events,
    movements: movements,
    packages: packages,
    manifests: manifests,
  };
  if (manifestSenders.length) {
    payload.manifestSenders = manifestSenders;
  }
  return payload;
}

function findSessionByCode_(spreadsheet, code) {
  var wanted = String(code || '').trim().toUpperCase();
  if (!wanted) return null;
  var rows = readTable_(spreadsheet, SHEETS.sessions, ['expected', 'hasTheoretical', 'closedAt', 'deletedAt']);
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i].code || '').trim().toUpperCase() === wanted) {
      return sessionFromRow_(rows[i]);
    }
  }
  return null;
}

function push_(spreadsheet, body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sessions = Array.isArray(body.sessions) ? body.sessions : [];
    var counts = Array.isArray(body.counts) ? body.counts : [];
    var movements = Array.isArray(body.movements) ? body.movements : [];
    var packages = Array.isArray(body.packages) ? body.packages : [];
    var manifests = Array.isArray(body.manifests) ? body.manifests : [];

    var acked = { sessions: [], counts: [], movements: [], packages: [], manifests: [] };
    var rev = getRev_();
    var sessionsSheet = ensureSheet_(spreadsheet, SHEETS.sessions, HEADERS.sessions);
    var eventsSheet = ensureSheet_(spreadsheet, SHEETS.events, HEADERS.events);
    var movementsSheet = ensureSheet_(spreadsheet, SHEETS.movements, HEADERS.movements);
    var packagesSheet = packages.length
      ? ensureSheet_(spreadsheet, SHEETS.packages, HEADERS.packages)
      : spreadsheet.getSheetByName(SHEETS.packages);
    var manifestsSheet = manifests.length
      ? ensureSheet_(spreadsheet, SHEETS.manifests, HEADERS.manifests)
      : spreadsheet.getSheetByName(SHEETS.manifests);

    var existingSessions = indexRows_(readTable_(spreadsheet, SHEETS.sessions, []), 'id');
    var existingEvents = indexRows_(readTable_(spreadsheet, SHEETS.events, []), 'id');
    var existingMovements = indexRows_(readTable_(spreadsheet, SHEETS.movements, []), 'id');
    var existingPackages = packages.length
      ? indexRows_(readTable_(spreadsheet, SHEETS.packages, []), 'id')
      : {};
    var existingManifests = manifests.length
      ? indexRows_(readTable_(spreadsheet, SHEETS.manifests, []), 'id')
      : {};

    for (var s = 0; s < sessions.length; s += 1) {
      var session = sessions[s];
      var sessionId = String(session.id || '').trim();
      if (!sessionId) continue;
      var current = existingSessions[sessionId];
      var incomingUpdatedAt = toNumber_(session.updatedAt) || toNumber_(session.createdAt) || Date.now();
      // Last-write-wins: una sesión más nueva en el servidor no se pisa.
      if (current && toNumber_(current.updatedAt) > incomingUpdatedAt) {
        acked.sessions.push(sessionId);
        continue;
      }
      rev += 1;
      var sessionRow = sessionToRow_(session, rev);
      writeRow_(sessionsSheet, HEADERS.sessions, current ? toNumber_(current.__row) : 0, sessionRow);
      acked.sessions.push(sessionId);
    }

    for (var c = 0; c < counts.length; c += 1) {
      var event = counts[c];
      var eventId = String(event.id || '').trim();
      if (!eventId || existingEvents[eventId]) {
        if (eventId) acked.counts.push(eventId);
        continue;
      }
      rev += 1;
      writeRow_(eventsSheet, HEADERS.events, 0, eventToRow_(event, rev));
      existingEvents[eventId] = true;
      acked.counts.push(eventId);
    }

    for (var m = 0; m < movements.length; m += 1) {
      var movement = movements[m];
      var movementId = String(movement.id || '').trim();
      if (!movementId || existingMovements[movementId]) {
        if (movementId) acked.movements.push(movementId);
        continue;
      }
      rev += 1;
      writeRow_(movementsSheet, HEADERS.movements, 0, movementToRow_(movement, rev));
      existingMovements[movementId] = true;
      acked.movements.push(movementId);
    }

    var tz = spreadsheet.getSpreadsheetTimeZone() || Session.getScriptTimeZone() || 'UTC';
    var newPackageRows = [];
    for (var p = 0; p < packages.length; p += 1) {
      var pkg = packages[p];
      var pkgId = String(pkg.id || '').trim();
      if (!pkgId) continue;
      var currentPkg = existingPackages[pkgId];
      var incomingDeletedAt = pkg.deletedAt ? toNumber_(pkg.deletedAt) : 0;
      var existingDeletedAt = currentPkg && currentPkg.deletedAt ? toNumber_(currentPkg.deletedAt) : 0;
      var parsedIncoming = parsePackageBarcode_(pkg.barcode);
      var incomingCodigo = String(parsedIncoming.formatted || pkg.barcode || '').trim();
      var incomingContenedor = normalizeContainerCode_(
        pkg.containerCode || pkg.contenedor || parsedIncoming.containerCode || '',
      );
      var incomingOrden = normalizeOrderNumber_(
        pkg.orderNumber || pkg.orden || parsedIncoming.orderNumber || '',
      );
      var existingCodigo = currentPkg ? String(currentPkg.codigo || currentPkg.barcode || '').trim() : '';
      var existingContenedor = currentPkg
        ? normalizeContainerCode_(currentPkg.contenedor || currentPkg.containerCode || '')
        : '';
      var existingOrden = currentPkg
        ? normalizeOrderNumber_(currentPkg.orden || currentPkg.orderNumber || '')
        : '';
      var metadataChanged = Boolean(
        currentPkg &&
          (existingContenedor !== incomingContenedor ||
            existingOrden !== incomingOrden ||
            existingCodigo !== incomingCodigo),
      );
      if (
        currentPkg &&
        (!incomingDeletedAt || existingDeletedAt >= incomingDeletedAt) &&
        !metadataChanged
      ) {
        acked.packages.push(pkgId);
        continue;
      }
      rev += 1;
      var pkgRow = packageToRow_(pkg, rev, tz);
      if (currentPkg) {
        writeRow_(packagesSheet, HEADERS.packages, toNumber_(currentPkg.__row), pkgRow);
        existingPackages[pkgId] = {
          __row: currentPkg.__row,
          deletedAt: incomingDeletedAt,
          codigo: incomingCodigo,
          contenedor: incomingContenedor,
          orden: incomingOrden,
        };
      } else {
        newPackageRows.push(pkgRow);
        existingPackages[pkgId] = {
          __row: 0,
          deletedAt: incomingDeletedAt,
          codigo: incomingCodigo,
          contenedor: incomingContenedor,
          orden: incomingOrden,
        };
      }
      acked.packages.push(pkgId);
    }
    if (newPackageRows.length) {
      appendRows_(packagesSheet, HEADERS.packages, newPackageRows);
    }

    var newManifestRows = [];
    for (var mf = 0; mf < manifests.length; mf += 1) {
      var manifest = manifests[mf];
      var mfId = String(manifest.id || '').trim();
      if (!mfId) continue;
      var currentMf = existingManifests[mfId];
      var mfDeletedAt = manifest.deletedAt ? toNumber_(manifest.deletedAt) : 0;
      var existingMfDeletedAt = currentMf && currentMf.deletedAt ? toNumber_(currentMf.deletedAt) : 0;
      var mfChanged = Boolean(
        currentMf &&
          ((existingMfDeletedAt > 0 && !mfDeletedAt) ||
            toNumber_(currentMf.expectedPackages) !== toNumber_(manifest.expectedPackages) ||
            String(currentMf.recipient || '') !== String(manifest.recipient || '') ||
            String(currentMf.reference || '') !== String(manifest.reference || '')),
      );
      if (
        currentMf &&
        (!mfDeletedAt || existingMfDeletedAt >= mfDeletedAt) &&
        !mfChanged
      ) {
        acked.manifests.push(mfId);
        continue;
      }
      rev += 1;
      var mfRow = manifestToRow_(manifest, rev);
      if (currentMf) {
        writeRow_(manifestsSheet, HEADERS.manifests, toNumber_(currentMf.__row), mfRow);
        existingManifests[mfId] = {
          __row: currentMf.__row,
          deletedAt: mfDeletedAt,
          expectedPackages: manifest.expectedPackages,
          recipient: manifest.recipient,
          reference: manifest.reference,
        };
      } else {
        newManifestRows.push(mfRow);
        existingManifests[mfId] = {
          __row: 0,
          deletedAt: mfDeletedAt,
          expectedPackages: manifest.expectedPackages,
          recipient: manifest.recipient,
          reference: manifest.reference,
        };
      }
      acked.manifests.push(mfId);
    }
    if (newManifestRows.length) {
      appendRows_(manifestsSheet, HEADERS.manifests, newManifestRows);
    }

    if (Array.isArray(body.manifestSenders)) {
      var incomingSenders = parseManifestSendersMeta_(body.manifestSenders);
      var existingSendersJson = JSON.stringify(
        parseManifestSendersMeta_(getMeta_(spreadsheet, 'manifestSenders')),
      );
      var nextSendersJson = JSON.stringify(incomingSenders);
      if (incomingSenders.length && existingSendersJson !== nextSendersJson) {
        setMeta_(spreadsheet, 'manifestSenders', nextSendersJson);
        rev += 1;
      }
      acked.manifestSenders = true;
    }

    setRev_(rev);
    return { ok: true, rev: rev, acked: acked };
  } finally {
    lock.releaseLock();
  }
}

function archive_(spreadsheet, body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var session = body.session || {};
    var rows = Array.isArray(body.rows) ? body.rows : [];
    var sheet = ensureSheet_(spreadsheet, SHEETS.results, HEADERS.results);
    var now = new Date();
    var values = rows.map(function (row) {
      return HEADERS.results.map(function (key) {
        if (key === 'archivedAt') return now;
        if (key === 'sessionId') return sanitizeCell_(session.id);
        if (key === 'code') return sanitizeCell_(session.code);
        if (key === 'sessionName') return sanitizeCell_(session.name);
        if (key === 'location') return sanitizeCell_(session.location);
        if (key === 'closedAt') {
          var closedAt = toNumber_(session.closedAt) || Date.now();
          return new Date(closedAt);
        }
        return sanitizeCell_(row[key]);
      });
    });
    appendRows_(sheet, HEADERS.results, values);
    return { ok: true, rows: values.length, sheet: sheet.getName() };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Hojas                                                               */
/* ------------------------------------------------------------------ */

function ensureAllSheets_(spreadsheet) {
  ensureSheet_(spreadsheet, SHEETS.sessions, HEADERS.sessions);
  ensureSheet_(spreadsheet, SHEETS.events, HEADERS.events);
  ensureSheet_(spreadsheet, SHEETS.movements, HEADERS.movements);
  ensureSheet_(spreadsheet, SHEETS.results, HEADERS.results);
  ensureSheet_(spreadsheet, SHEETS.packages, HEADERS.packages);
  ensureSheet_(spreadsheet, SHEETS.manifests, HEADERS.manifests);
  ensureSheet_(spreadsheet, SHEETS.meta, HEADERS.meta);
}

function ensureSheet_(spreadsheet, name, headers) {
  var sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
  }
  var firstRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var needsHeaders = headers.some(function (header, index) {
    return String(firstRow[index] || '').trim() !== header;
  });
  if (needsHeaders) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#0b1220')
    .setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  // Texto para preservar ceros iniciales en SKU, códigos e IDs.
  sheet.getRange(1, 1, Math.max(sheet.getMaxRows(), 2), headers.length).setNumberFormat('@');
  return sheet;
}

function readTable_(spreadsheet, name, jsonFields) {
  var sheet = spreadsheet.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
  var headers = values[0].map(function (header) { return String(header).trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r += 1) {
    var record = { __row: r + 1 };
    var empty = true;
    for (var c = 0; c < headers.length; c += 1) {
      if (!headers[c]) continue;
      var value = values[r][c];
      if (value !== '' && value !== null && value !== undefined) empty = false;
      record[headers[c]] = value instanceof Date ? value.getTime() : value;
    }
    if (!empty) rows.push(record);
  }
  return rows;
}

function indexRows_(rows, key) {
  var index = {};
  for (var i = 0; i < rows.length; i += 1) {
    var id = String(rows[i][key] || '').trim();
    if (id) index[id] = rows[i];
  }
  return index;
}

function writeRow_(sheet, headers, rowNumber, values) {
  if (!rowNumber) rowNumber = sheet.getLastRow() + 1;
  if (rowNumber < 2) rowNumber = 2;
  sheet.getRange(rowNumber, 1, 1, headers.length).setValues([values]);
}

function appendRows_(sheet, headers, rows) {
  if (!rows.length) return;
  var start = sheet.getLastRow() + 1;
  if (start < 2) start = 2;
  sheet.getRange(start, 1, rows.length, headers.length).setValues(rows);
}

/* ------------------------------------------------------------------ */
/* Conversión de filas                                                 */
/* ------------------------------------------------------------------ */

function sessionToRow_(session, rev) {
  var rawMeta = '';
  if (session.transferMeta) {
    try {
      rawMeta = typeof session.transferMeta === 'string'
        ? session.transferMeta
        : JSON.stringify(session.transferMeta);
      if (rawMeta.length > 45000) rawMeta = '';
    } catch (ignored) {
      rawMeta = '';
    }
  }
  return [
    sanitizeCell_(session.id),
    sanitizeCell_(session.code),
    sanitizeCell_(session.name),
    session.mode === 'blind' ? 'blind' : 'guided',
    session.status === 'closed' ? 'closed' : 'open',
    sanitizeCell_(session.location),
    sanitizeCell_(session.notes),
    toNumber_(session.createdAt),
    sanitizeCell_(session.createdBy),
    toNumber_(session.updatedAt),
    session.closedAt ? toNumber_(session.closedAt) : '',
    session.deletedAt ? toNumber_(session.deletedAt) : '',
    JSON.stringify(session.expected || {}),
    toNumber_(session.expectedTotal),
    session.hasTheoretical ? 'true' : 'false',
    sanitizeCell_(session.scopeLabel),
    rev,
    rawMeta ? sanitizeCell_(rawMeta) : '',
  ];
}

function sessionFromRow_(row) {
  var expected = {};
  var raw = row.expected;
  if (typeof raw === 'string' && raw.trim()) {
    try { expected = JSON.parse(raw) || {}; } catch (ignored) { expected = {}; }
  } else if (raw && typeof raw === 'object') {
    expected = raw;
  }
  var transferMeta = undefined;
  var rawMeta = row.transferMeta;
  if (typeof rawMeta === 'string' && rawMeta.trim()) {
    try {
      var parsedMeta = JSON.parse(rawMeta);
      if (parsedMeta && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)) {
        transferMeta = parsedMeta;
      }
    } catch (ignored) {
      transferMeta = undefined;
    }
  } else if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    transferMeta = rawMeta;
  }
  var expectedTotal = toNumber_(row.expectedTotal);
  if (!expectedTotal) {
    for (var key in expected) expectedTotal += toNumber_(expected[key]);
  }
  var result = {
    id: String(row.id || '').trim(),
    code: String(row.code || '').trim().toUpperCase(),
    name: String(row.name || 'Conteo').trim() || 'Conteo',
    mode: row.mode === 'blind' ? 'blind' : 'guided',
    status: row.status === 'closed' ? 'closed' : 'open',
    location: String(row.location || '').trim(),
    notes: String(row.notes || '').trim(),
    createdAt: toNumber_(row.createdAt) || Date.now(),
    createdBy: String(row.createdBy || 'Operador').trim() || 'Operador',
    updatedAt: toNumber_(row.updatedAt) || toNumber_(row.createdAt) || Date.now(),
    closedAt: row.closedAt ? toNumber_(row.closedAt) : undefined,
    deletedAt: row.deletedAt ? toNumber_(row.deletedAt) : undefined,
    expected: expected,
    expectedTotal: expectedTotal,
    hasTheoretical: parseBool_(row.hasTheoretical, expectedTotal !== 0),
    scopeLabel: String(row.scopeLabel || '').trim() || undefined,
    rev: toNumber_(row.rev),
  };
  if (transferMeta) result.transferMeta = transferMeta;
  return result;
}

function eventToRow_(event, rev) {
  return [
    sanitizeCell_(event.id),
    sanitizeCell_(event.sessionId),
    sanitizeCell_(event.sku),
    sanitizeCell_(event.skuName),
    sanitizeCell_(event.barcode),
    toNumber_(event.delta),
    event.kind === 'manual' || event.kind === 'adjust' ? event.kind : 'scan',
    sanitizeCell_(event.userId),
    sanitizeCell_(event.userName),
    sanitizeCell_(event.deviceId),
    toNumber_(event.createdAt),
    sanitizeCell_(event.note),
    rev,
  ];
}

function eventFromRow_(row) {
  return {
    id: String(row.id || '').trim(),
    sessionId: String(row.sessionId || '').trim(),
    sku: String(row.sku || '').trim(),
    skuName: String(row.skuName || row.sku || '').trim(),
    barcode: String(row.barcode || '').trim(),
    delta: toNumber_(row.delta),
    kind: row.kind === 'manual' || row.kind === 'adjust' ? row.kind : 'scan',
    userId: String(row.userId || '').trim(),
    userName: String(row.userName || 'Operador').trim() || 'Operador',
    deviceId: String(row.deviceId || '').trim(),
    createdAt: toNumber_(row.createdAt) || Date.now(),
    note: String(row.note || '').trim() || undefined,
    rev: toNumber_(row.rev),
  };
}

function movementToRow_(movement, rev) {
  return [
    sanitizeCell_(movement.id),
    sanitizeCell_(movement.sessionId),
    sanitizeCell_(movement.sku),
    sanitizeCell_(movement.skuName),
    toNumber_(movement.delta),
    movement.kind === 'venta' || movement.kind === 'ingreso' ? movement.kind : 'ajuste',
    sanitizeCell_(movement.note),
    sanitizeCell_(movement.userId),
    sanitizeCell_(movement.userName),
    toNumber_(movement.createdAt),
    rev,
  ];
}

function movementFromRow_(row) {
  return {
    id: String(row.id || '').trim(),
    sessionId: String(row.sessionId || '').trim(),
    sku: String(row.sku || '').trim(),
    skuName: String(row.skuName || row.sku || '').trim(),
    delta: toNumber_(row.delta),
    kind: row.kind === 'venta' || row.kind === 'ingreso' ? row.kind : 'ajuste',
    note: String(row.note || '').trim() || undefined,
    userId: String(row.userId || '').trim(),
    userName: String(row.userName || 'Operador').trim() || 'Operador',
    createdAt: toNumber_(row.createdAt) || Date.now(),
    rev: toNumber_(row.rev),
  };
}

var WEEKDAYS_ES_ = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function isValidSscc18_(digits) {
  if (!/^\d{18}$/.test(digits)) return false;
  var sum = 0;
  for (var i = 0; i < 17; i += 1) {
    var d = Number(digits.charAt(16 - i));
    sum += d * (i % 2 === 0 ? 3 : 1);
  }
  var check = (10 - (sum % 10)) % 10;
  return check === Number(digits.charAt(17));
}

function normalizeContainerCode_(raw) {
  var clean = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (clean.indexOf(']C1') === 0) clean = clean.slice(3).trim();
  if (!clean) return '';
  var gs1 = clean.match(/^\(?00\)?[\s-]*(\d{18})$/);
  if (gs1) return '00' + gs1[1];
  if (isValidSscc18_(clean)) return '00' + clean;
  return '';
}

function normalizeOrderNumber_(raw) {
  var clean = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (clean.indexOf(']C1') === 0) clean = clean.slice(3).trim();
  if (/^\d{5,7}$/.test(clean)) return clean;
  return '';
}

function parsePackageBarcode_(raw) {
  var clean = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (clean.indexOf(']C1') === 0) clean = clean.slice(3).trim();
  var seg = clean.match(/^(\d{11})[\s+\-/]+(\d{12})[\s+\-/]+(\d{3})$/);
  if (seg) {
    return {
      formatted: seg[1] + ' + ' + seg[2] + ' + ' + seg[3],
      routing: seg[1],
      shipment: seg[2],
      packageNumber: seg[3],
      containerCode: '',
      orderNumber: '',
    };
  }
  var compact = clean.match(/^(\d{11})(\d{12})(\d{3})$/);
  if (compact) {
    return {
      formatted: compact[1] + ' + ' + compact[2] + ' + ' + compact[3],
      routing: compact[1],
      shipment: compact[2],
      packageNumber: compact[3],
      containerCode: '',
      orderNumber: '',
    };
  }
  var gs1 = clean.match(/^\(?00\)?[\s-]*(\d{18})$/);
  if (gs1) {
    return {
      formatted: '(00) ' + gs1[1],
      routing: '',
      shipment: '',
      packageNumber: '',
      containerCode: '00' + gs1[1],
      orderNumber: '',
    };
  }
  if (isValidSscc18_(clean)) {
    return {
      formatted: '(00) ' + clean,
      routing: '',
      shipment: '',
      packageNumber: '',
      containerCode: '00' + clean,
      orderNumber: '',
    };
  }
  if (/^\d{5,7}$/.test(clean)) {
    return {
      formatted: clean,
      routing: '',
      shipment: '',
      packageNumber: '',
      containerCode: '',
      orderNumber: clean,
    };
  }
  return {
    formatted: clean,
    routing: '',
    shipment: '',
    packageNumber: '',
    containerCode: '',
    orderNumber: '',
  };
}

function packageToRow_(pkg, rev, tz) {
  var ts = toNumber_(pkg.createdAt) || Date.now();
  var dateObj = new Date(ts);
  var fecha = String(pkg.dateLabel || '').trim() || Utilities.formatDate(dateObj, tz, 'yyyy-MM-dd');
  var hora = String(pkg.timeLabel || '').trim() || Utilities.formatDate(dateObj, tz, 'HH:mm:ss');
  var dia = String(pkg.dayLabel || '').trim();
  if (!dia) {
    var dow = Number(Utilities.formatDate(dateObj, tz, 'u')) % 7;
    dia = WEEKDAYS_ES_[dow] || 'Día';
  }
  var parsed = parsePackageBarcode_(pkg.barcode);
  var routing = String(pkg.routing || parsed.routing || '').trim();
  var shipment = String(pkg.shipment || parsed.shipment || '').trim();
  var packageNumber = String(pkg.packageNumber || parsed.packageNumber || '').trim();
  var contenedor = normalizeContainerCode_(
    pkg.containerCode || pkg.contenedor || parsed.containerCode || '',
  );
  var orden = normalizeOrderNumber_(
    pkg.orderNumber || pkg.orden || parsed.orderNumber || '',
  );
  var codigo = parsed.formatted || String(pkg.barcode || '').trim();
  return [
    sanitizeCell_(pkg.id),
    dateObj.toISOString(),
    sanitizeCell_(fecha),
    sanitizeCell_(dia),
    sanitizeCell_(hora),
    sanitizeCell_(codigo),
    pkg.deletedAt ? toNumber_(pkg.deletedAt) : '',
    rev,
    sanitizeCell_(routing),
    sanitizeCell_(shipment),
    sanitizeCell_(packageNumber),
    sanitizeCell_(contenedor),
    sanitizeCell_(orden),
  ];
}

function packageFromRow_(row) {
  var rawTs = row.timestamp;
  var parsedTs = 0;
  if (typeof rawTs === 'number' && isFinite(rawTs)) {
    parsedTs = rawTs;
  } else if (rawTs !== null && rawTs !== undefined && String(rawTs).trim() !== '') {
    var isoMs = Date.parse(String(rawTs).trim());
    parsedTs = isFinite(isoMs) ? isoMs : toNumber_(rawTs);
  }
  var createdAt = parsedTs || Date.now();
  var rawCodigo = String(row.codigo || row.barcode || '').trim();
  var parsed = parsePackageBarcode_(rawCodigo);
  var routing = String(row.encaminamiento || row.routing || parsed.routing || '').trim() || undefined;
  var shipment = String(row.envio || row.shipment || parsed.shipment || '').trim() || undefined;
  var packageNumber = String(row.bulto || row.packageNumber || parsed.packageNumber || '').trim() || undefined;
  var containerCode =
    normalizeContainerCode_(row.contenedor || row.containerCode || parsed.containerCode || '') ||
    undefined;
  var orderNumber =
    normalizeOrderNumber_(row.orden || row.orderNumber || parsed.orderNumber || '') ||
    undefined;
  return {
    id: String(row.id || '').trim(),
    barcode: parsed.formatted || rawCodigo,
    routing: routing,
    shipment: shipment,
    packageNumber: packageNumber,
    containerCode: containerCode,
    orderNumber: orderNumber,
    createdAt: createdAt,
    dateLabel: String(row.fecha || row.dateLabel || '').trim(),
    dayLabel: String(row.dia || row.dayLabel || '').trim(),
    timeLabel: String(row.hora || row.timeLabel || '').trim(),
    deletedAt: row.deletedAt ? toNumber_(row.deletedAt) : undefined,
    rev: toNumber_(row.rev),
  };
}

function manifestToRow_(manifest, rev) {
  return [
    sanitizeCell_(manifest.id),
    sanitizeCell_(manifest.manifestNumber),
    sanitizeCell_(manifest.manifestDate),
    sanitizeCell_(manifest.account),
    sanitizeCell_(manifest.communeOrigin),
    manifest.rowNumber ? toNumber_(manifest.rowNumber) : '',
    sanitizeCell_(manifest.product),
    sanitizeCell_(manifest.recipient),
    sanitizeCell_(manifest.commune),
    sanitizeCell_(manifest.reference),
    sanitizeCell_(manifest.shipment),
    Math.max(1, toNumber_(manifest.expectedPackages) || 1),
    sanitizeCell_(manifest.source || 'pdf'),
    sanitizeCell_(manifest.gmailMessageId),
    toNumber_(manifest.importedAt) || Date.now(),
    manifest.deletedAt ? toNumber_(manifest.deletedAt) : '',
    rev,
  ];
}

function manifestFromRow_(row) {
  return {
    id: String(row.id || '').trim(),
    manifestNumber: String(row.manifestNumber || '').trim(),
    manifestDate: String(row.manifestDate || '').trim(),
    account: String(row.account || '').trim() || undefined,
    communeOrigin: String(row.communeOrigin || '').trim() || undefined,
    rowNumber: row.rowNumber ? toNumber_(row.rowNumber) : undefined,
    product: String(row.product || '').trim() || undefined,
    recipient: String(row.recipient || '').trim(),
    commune: String(row.commune || '').trim() || undefined,
    reference: String(row.reference || '').trim() || undefined,
    shipment: String(row.shipment || '').trim(),
    expectedPackages: Math.max(1, toNumber_(row.expectedPackages) || 1),
    source: row.source === 'gmail' || row.source === 'manual' ? row.source : 'pdf',
    gmailMessageId: String(row.gmailMessageId || '').trim() || undefined,
    importedAt: toNumber_(row.importedAt) || Date.now(),
    deletedAt: row.deletedAt ? toNumber_(row.deletedAt) : undefined,
    rev: toNumber_(row.rev),
  };
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function isInternalSheet_(name) {
  return (
    name === SHEETS.meta ||
    name.indexOf('_CONTEOPRO') === 0 ||
    name.indexOf('CONTEO_') === 0
  );
}

function getToken_() {
  return PropertiesService.getScriptProperties().getProperty(TOKEN_PROP) || '';
}

function getRev_() {
  return toNumber_(PropertiesService.getScriptProperties().getProperty(REV_PROP)) || 0;
}

function setRev_(value) {
  PropertiesService.getScriptProperties().setProperty(REV_PROP, String(Math.max(0, Math.floor(value))));
}

function setMeta_(spreadsheet, key, value) {
  var sheet = ensureSheet_(spreadsheet, SHEETS.meta, HEADERS.meta);
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r += 1) {
    if (String(values[r][0]) === key) {
      sheet.getRange(r + 1, 2).setValue(value === null || value === undefined ? '' : String(value));
      return;
    }
  }
  sheet.appendRow([key, value === null || value === undefined ? '' : String(value)]);
}

function parseManifestSendersMeta_(raw) {
  if (!raw) return [];
  try {
    var list = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(list)) return [];
    var seen = {};
    var result = [];
    for (var i = 0; i < list.length; i += 1) {
      var email = String(list[i] || '').trim().toLowerCase();
      if (!email || email.indexOf('@') === -1 || seen[email]) continue;
      seen[email] = true;
      result.push(email);
    }
    return result;
  } catch (ignored) {
    return [];
  }
}

function getMeta_(spreadsheet, key) {
  var sheet = spreadsheet.getSheetByName(SHEETS.meta);
  if (!sheet || sheet.getLastRow() < 2) return '';
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r += 1) {
    if (String(values[r][0]) === key) return values[r][1];
  }
  return '';
}

function toNumber_(value) {
  if (typeof value === 'number' && isFinite(value)) return value;
  if (value === null || value === undefined || value === '') return 0;
  var text = String(value).trim().replace(/\s/g, '');
  // Formato local: 1.234,56 → 1234.56
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) {
    text = text.replace(/\./g, '').replace(',', '.');
  } else {
    text = text.replace(',', '.');
  }
  var parsed = Number(text);
  return isFinite(parsed) ? parsed : 0;
}

function parseNumber_(value) {
  return toNumber_(value);
}

function parseBool_(value, fallback) {
  if (typeof value === 'boolean') return value;
  var text = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
  if (text === 'true' || text === '1' || text === 'si' || text === 'sí' || text === 'yes') return true;
  if (text === 'false' || text === '0' || text === 'no' || text === '') return fallback;
  return fallback;
}

function sanitizeCell_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) return value;
  var text = String(value);
  // Evita inyección de fórmulas en la planilla.
  if (/^[=+\-@\t\r]/.test(text)) return "'" + text;
  return text;
}

function safeEqual_(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a.length !== b.length) return false;
  var result = 0;
  for (var i = 0; i < a.length; i += 1) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function generateToken_() {
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  var bytes = Utilities.getUuid().replace(/-/g, '');
  var token = '';
  for (var i = 0; i < 32; i += 1) {
    token += alphabet.charAt(parseInt(bytes.charAt(i % bytes.length), 16) % alphabet.length);
  }
  return token;
}
