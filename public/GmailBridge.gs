/**
 * ConteoPro — Lector opcional e independiente de Manifiestos en Gmail
 * -------------------------------------------------------------------
 * Este script es OPCIONAL y va separado de Code.gs para que tu planilla
 * principal nunca pida permisos de correo a menos que tú quieras usar Gmail.
 *
 * Cómo instalarlo (cuando decidas probarlo):
 * 1. Entra a https://script.google.com con la cuenta donde llegan los manifiestos.
 * 2. Crea un "Nuevo proyecto" (ej. ConteoPro Gmail).
 * 3. Pega este código completo.
 * 4. (Recomendado para PDFs escaneados / fotos) En el menú izquierdo de Apps Script:
 *    Servicios (+) → Drive API → Agregar.
 * 5. Ejecuta la función `configurarGmail` una vez y autoriza Gmail (y Drive si lo activaste).
 *    Revisa el registro de ejecución para copiar el TOKEN generado.
 * 6. Implementar → Nueva implementación (o Administrar implementaciones → Editar → Nueva versión):
 *      - Tipo: Aplicación web
 *      - Ejecutar como: yo
 *      - Quién tiene acceso: Cualquier persona
 * 7. Copia la URL /exec y el TOKEN en ConteoPro → Ajustes → Configuración avanzada y administrador.
 */

var GMAIL_BRIDGE_NAME = 'ConteoPro Gmail';
var GMAIL_BRIDGE_VERSION = '1.3.0';
var GMAIL_TOKEN_PROP = 'CONTEOPRO_GMAIL_TOKEN';

function configurarGmail() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty(GMAIL_TOKEN_PROP);
  if (!token) {
    token = generateGmailToken_();
    props.setProperty(GMAIL_TOKEN_PROP, token);
  }
  // Fuerza el diálogo de autorización de solo lectura para buscar PDFs.
  var threads = GmailApp.search('has:attachment filename:pdf', 0, 1);
  var driveReady = hasDriveOcr_();
  Logger.log('========================================');
  Logger.log('  ConteoPro Gmail Bridge v' + GMAIL_BRIDGE_VERSION + ' listo');
  Logger.log('  TOKEN: ' + token);
  Logger.log('  Hilos PDF detectados en prueba: ' + threads.length);
  Logger.log('  OCR Google Drive (Drive API): ' + (driveReady ? 'ACTIVO' : 'NO ACTIVADO (agrega Servicio Drive API)'));
  Logger.log('========================================');
  return token;
}

function mostrarTokenGmail() {
  var token = PropertiesService.getScriptProperties().getProperty(GMAIL_TOKEN_PROP) || '';
  Logger.log('TOKEN Gmail Bridge: ' + (token || '(sin token, ejecuta configurarGmail)'));
  return token;
}

function doGet(e) {
  var params = (e && e.parameter) || {};
  return handleGmailRequest_(params.action || 'ping', params, null);
}

function doPost(e) {
  var body = {};
  try {
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
  } catch (error) {
    return jsonGmail_({ ok: false, error: 'El cuerpo JSON no es válido.' });
  }
  var params = (e && e.parameter) || {};
  return handleGmailRequest_(body.action || params.action || 'gmail_manifests', params, body);
}

function handleGmailRequest_(action, params, body) {
  try {
    var expectedToken = PropertiesService.getScriptProperties().getProperty(GMAIL_TOKEN_PROP) || '';
    var provided = String((body && body.token) || params.token || '');
    if (expectedToken && !safeEqualGmail_(provided, expectedToken)) {
      return jsonGmail_({
        ok: false,
        error: 'Token inválido o ausente en GmailBridge.',
        detail: 'Copia el token que muestra configurarGmail() en Apps Script.',
      });
    }

    if (action === 'ping') {
      return jsonGmail_({
        ok: true,
        name: GMAIL_BRIDGE_NAME,
        version: GMAIL_BRIDGE_VERSION,
        spreadsheet: 'Gmail (solo lectura)',
        serverTime: Date.now(),
        tokenRequired: Boolean(expectedToken),
        supportsGmailManifests: true,
        supportsGmailList: true,
        supportsGmailMessages: true,
        supportsDriveOcr: hasDriveOcr_(),
      });
    }

    if (action === 'gmail_manifests') {
      return jsonGmail_(searchManifestAttachments_(params, body || {}));
    }

    if (action === 'gmail_list') {
      return jsonGmail_(listManifestEmails_(params, body || {}));
    }

    if (action === 'gmail_attachment') {
      return jsonGmail_(getSingleManifestAttachment_(params, body || {}));
    }

    if (action === 'gmail_ocr') {
      return jsonGmail_(ocrManifestAttachmentWithDrive_(params, body || {}));
    }

    if (action === 'gmail_messages') {
      return jsonGmail_(searchEmailMessages_(params, body || {}));
    }

    return jsonGmail_({ ok: false, error: 'Acción no soportada por GmailBridge: ' + action });
  } catch (error) {
    return jsonGmail_({
      ok: false,
      error: error && error.message ? error.message : String(error),
    });
  }
}

function searchManifestAttachments_(params, body) {
  var rawQuery = String((body && body.q) || params.q || '').trim();
  var daysNum = Number((body && body.days) || params.days || 60);
  var days = isFinite(daysNum) ? Math.min(365, Math.max(1, Math.floor(daysNum))) : 60;
  var limitNum = Number((body && body.limit) || params.limit || 5);
  var limit = isFinite(limitNum) ? Math.min(10, Math.max(1, Math.floor(limitNum))) : 5;
  var includeProcessedRaw = (body && body.includeProcessed) !== undefined ? body.includeProcessed : params.includeProcessed;
  var includeProcessed = includeProcessedRaw === true || String(includeProcessedRaw) === '1' || String(includeProcessedRaw).toLowerCase() === 'true';

  var baseQuery =
    rawQuery ||
    '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl) has:attachment filename:pdf';
  var query = /\bnewer_than:/i.test(baseQuery) ? baseQuery : baseQuery + ' newer_than:' + days + 'd';

  var processedIds = {};
  if (!includeProcessed && body && Array.isArray(body.excludeMessageIds)) {
    for (var i = 0; i < body.excludeMessageIds.length; i += 1) {
      var id = String(body.excludeMessageIds[i] || '').trim();
      if (id) processedIds[id] = true;
    }
  }

  var attachments = [];
  var skippedProcessed = 0;
  var hasMore = false;
  var threadPageSize = 50;
  var maxThreadsToScan = 300;
  var startOffset = Number((body && body.threadStart) || params.threadStart || 0);
  if (!isFinite(startOffset) || startOffset < 0) startOffset = 0;

  for (var start = startOffset; start < maxThreadsToScan; start += threadPageSize) {
    var threads = GmailApp.search(query, start, threadPageSize);
    if (!threads || !threads.length) break;

    for (var t = 0; t < threads.length; t += 1) {
      var messages = threads[t].getMessages();
      for (var m = messages.length - 1; m >= 0; m -= 1) {
        var message = messages[m];
        var messageId = String(message.getId() || '').trim();
        if (!includeProcessed && processedIds[messageId]) {
          skippedProcessed += 1;
          continue;
        }
        var files = message.getAttachments({ includeInlineImages: false, includeAttachments: true });
        var messagePdfs = [];
        for (var f = 0; f < files.length; f += 1) {
          var file = files[f];
          var name = String(file.getName() || '');
          var contentType = String(file.getContentType() || '').toLowerCase();
          var isPdf = contentType.indexOf('pdf') !== -1 || /\.pdf$/i.test(name);
          if (!isPdf) continue;
          var bytes = file.getBytes();
          if (!bytes || bytes.length === 0 || bytes.length > 6 * 1024 * 1024) continue;
          messagePdfs.push({ name: name, bytes: bytes });
        }
        if (!messagePdfs.length) continue;
        if (attachments.length >= limit) {
          hasMore = true;
          break;
        }
        for (var p = 0; p < messagePdfs.length; p += 1) {
          attachments.push({
            messageId: messageId,
            threadId: String(threads[t].getId() || ''),
            subject: String(message.getSubject() || ''),
            from: String(message.getFrom() || ''),
            dateMs: message.getDate() ? message.getDate().getTime() : Date.now(),
            filename: messagePdfs[p].name,
            size: messagePdfs[p].bytes.length,
            base64: Utilities.base64Encode(messagePdfs[p].bytes),
          });
        }
      }
      if (hasMore) break;
    }

    if (hasMore || threads.length < threadPageSize) break;
  }

  return {
    ok: true,
    query: query,
    attachments: attachments,
    skippedProcessed: skippedProcessed,
    hasMore: hasMore,
  };
}

function listManifestEmails_(params, body) {
  var rawQuery = String((body && body.q) || params.q || '').trim();
  var daysNum = Number((body && body.days) || params.days || 60);
  var days = isFinite(daysNum) ? Math.min(365, Math.max(1, Math.floor(daysNum))) : 60;
  var limitNum = Number((body && body.limit) || params.limit || 60);
  var limit = isFinite(limitNum) ? Math.min(100, Math.max(1, Math.floor(limitNum))) : 60;

  var baseQuery =
    rawQuery ||
    '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl) has:attachment filename:pdf';
  var query = /\bnewer_than:/i.test(baseQuery) ? baseQuery : baseQuery + ' newer_than:' + days + 'd';

  var items = [];
  var hasMore = false;
  var threadPageSize = 50;
  var maxThreadsToScan = 300;

  for (var start = 0; start < maxThreadsToScan; start += threadPageSize) {
    var threads = GmailApp.search(query, start, threadPageSize);
    if (!threads || !threads.length) break;

    for (var t = 0; t < threads.length; t += 1) {
      var messages = threads[t].getMessages();
      for (var m = messages.length - 1; m >= 0; m -= 1) {
        var message = messages[m];
        var messageId = String(message.getId() || '').trim();
        var files = message.getAttachments({ includeInlineImages: false, includeAttachments: true });
        for (var f = 0; f < files.length; f += 1) {
          var file = files[f];
          var name = String(file.getName() || '');
          var contentType = String(file.getContentType() || '').toLowerCase();
          var isPdf = contentType.indexOf('pdf') !== -1 || /\.pdf$/i.test(name);
          if (!isPdf) continue;
          var size = 0;
          try {
            size = file.getSize ? Number(file.getSize()) : 0;
          } catch (ignoreSize) {
            size = 0;
          }
          items.push({
            messageId: messageId,
            threadId: String(threads[t].getId() || ''),
            subject: String(message.getSubject() || ''),
            from: String(message.getFrom() || ''),
            dateMs: message.getDate() ? message.getDate().getTime() : Date.now(),
            filename: name,
            attachmentIndex: f,
            size: size,
          });
          if (items.length >= limit) {
            hasMore = true;
            break;
          }
        }
        if (hasMore) break;
      }
      if (hasMore) break;
    }

    if (hasMore || threads.length < threadPageSize) break;
  }

  items.sort(function (a, b) {
    return (b.dateMs || 0) - (a.dateMs || 0);
  });

  return {
    ok: true,
    version: GMAIL_BRIDGE_VERSION,
    query: query,
    items: items,
    hasMore: hasMore,
  };
}

function getSingleManifestAttachment_(params, body) {
  var messageId = String((body && body.messageId) || params.messageId || '').trim();
  var targetIndex = Number((body && body.attachmentIndex) !== undefined ? body.attachmentIndex : params.attachmentIndex);
  var targetFilename = String((body && body.filename) || params.filename || '').trim().toLowerCase();

  if (!messageId) {
    return { ok: false, error: 'Falta messageId.' };
  }

  var message = GmailApp.getMessageById(messageId);
  if (!message) {
    return { ok: false, error: 'No se encontró el correo en Gmail.' };
  }

  var files = message.getAttachments({ includeInlineImages: false, includeAttachments: true });
  var chosen = null;
  var chosenIndex = -1;

  if (isFinite(targetIndex) && targetIndex >= 0 && targetIndex < files.length) {
    var candidate = files[targetIndex];
    var candName = String(candidate.getName() || '');
    var candType = String(candidate.getContentType() || '').toLowerCase();
    if (candType.indexOf('pdf') !== -1 || /\.pdf$/i.test(candName)) {
      chosen = candidate;
      chosenIndex = targetIndex;
    }
  }

  if (!chosen) {
    for (var f = 0; f < files.length; f += 1) {
      var file = files[f];
      var name = String(file.getName() || '');
      var contentType = String(file.getContentType() || '').toLowerCase();
      var isPdf = contentType.indexOf('pdf') !== -1 || /\.pdf$/i.test(name);
      if (!isPdf) continue;
      if (targetFilename && name.toLowerCase() === targetFilename) {
        chosen = file;
        chosenIndex = f;
        break;
      }
      if (!chosen) {
        chosen = file;
        chosenIndex = f;
      }
    }
  }

  if (!chosen) {
    return { ok: false, error: 'No se encontró el PDF adjunto en ese correo.' };
  }

  var bytes = chosen.getBytes();
  if (!bytes || bytes.length === 0) {
    return { ok: false, error: 'El PDF adjunto está vacío.' };
  }
  if (bytes.length > 8 * 1024 * 1024) {
    return { ok: false, error: 'El PDF adjunto supera el límite de 8 MB.' };
  }

  return {
    ok: true,
    attachment: {
      messageId: messageId,
      threadId: String(message.getThread() ? message.getThread().getId() : ''),
      subject: String(message.getSubject() || ''),
      from: String(message.getFrom() || ''),
      dateMs: message.getDate() ? message.getDate().getTime() : Date.now(),
      filename: String(chosen.getName() || 'manifiesto.pdf'),
      attachmentIndex: chosenIndex,
      size: bytes.length,
      base64: Utilities.base64Encode(bytes),
    },
  };
}

function searchEmailMessages_(params, body) {
  var rawQuery = String((body && body.q) || params.q || '').trim();
  if (!rawQuery) {
    return { ok: false, error: 'Falta el criterio de búsqueda q para consultar Gmail.' };
  }
  var daysNum = Number((body && body.days) || params.days || 90);
  var days = isFinite(daysNum) ? Math.min(365, Math.max(1, Math.floor(daysNum))) : 90;
  var limitNum = Number((body && body.limit) || params.limit || 8);
  var limit = isFinite(limitNum) ? Math.min(20, Math.max(1, Math.floor(limitNum))) : 8;

  var query = /\bnewer_than:/i.test(rawQuery) ? rawQuery : rawQuery + ' newer_than:' + days + 'd';
  var threads = GmailApp.search(query, 0, Math.min(30, Math.max(limit * 2, 10)));
  var items = [];

  for (var t = 0; t < threads.length; t += 1) {
    var messages = threads[t].getMessages();
    for (var m = messages.length - 1; m >= 0; m -= 1) {
      var message = messages[m];
      var messageId = String(message.getId() || '').trim();
      var bodyHtml = String(message.getBody() || '');
      if (bodyHtml.length > 250000) bodyHtml = bodyHtml.slice(0, 250000);
      var bodyText = String(message.getPlainBody() || '');
      if (bodyText.length > 80000) bodyText = bodyText.slice(0, 80000);
      var tableRows = parseHtmlTableRows_(bodyHtml);

      items.push({
        messageId: messageId,
        threadId: String(threads[t].getId() || ''),
        subject: String(message.getSubject() || ''),
        from: String(message.getFrom() || ''),
        dateMs: message.getDate() ? message.getDate().getTime() : Date.now(),
        bodyHtml: bodyHtml,
        bodyText: bodyText,
        tableRows: tableRows,
      });

      if (items.length >= limit) break;
    }
    if (items.length >= limit) break;
  }

  items.sort(function (a, b) {
    return (b.dateMs || 0) - (a.dateMs || 0);
  });

  return {
    ok: true,
    version: GMAIL_BRIDGE_VERSION,
    query: query,
    items: items,
  };
}

function hasDriveOcr_() {
  try {
    return (
      typeof Drive !== 'undefined' &&
      Boolean(Drive.Files) &&
      (typeof Drive.Files.create === 'function' || typeof Drive.Files.insert === 'function')
    );
  } catch (ignoreDriveCheck) {
    return false;
  }
}

function ocrManifestAttachmentWithDrive_(params, body) {
  if (!hasDriveOcr_()) {
    return {
      ok: false,
      needsDriveApi: true,
      error:
        'Drive API no está activado en Apps Script. En GmailBridge.gs haz clic en Servicios (+) → Drive API → Agregar, y vuelve a implementar una nueva versión.',
    };
  }

  var messageId = String((body && body.messageId) || params.messageId || '').trim();
  var targetIndex = Number(
    (body && body.attachmentIndex) !== undefined ? body.attachmentIndex : params.attachmentIndex,
  );
  var targetFilename = String((body && body.filename) || params.filename || '')
    .trim()
    .toLowerCase();

  if (!messageId) {
    return { ok: false, error: 'Falta messageId.' };
  }

  var message = GmailApp.getMessageById(messageId);
  if (!message) {
    return { ok: false, error: 'No se encontró el correo en Gmail.' };
  }

  var files = message.getAttachments({ includeInlineImages: false, includeAttachments: true });
  var chosen = null;
  var chosenIndex = -1;

  if (isFinite(targetIndex) && targetIndex >= 0 && targetIndex < files.length) {
    var candidate = files[targetIndex];
    var candName = String(candidate.getName() || '');
    var candType = String(candidate.getContentType() || '').toLowerCase();
    if (candType.indexOf('pdf') !== -1 || /\.pdf$/i.test(candName)) {
      chosen = candidate;
      chosenIndex = targetIndex;
    }
  }

  if (!chosen) {
    for (var f = 0; f < files.length; f += 1) {
      var file = files[f];
      var name = String(file.getName() || '');
      var contentType = String(file.getContentType() || '').toLowerCase();
      var isPdf = contentType.indexOf('pdf') !== -1 || /\.pdf$/i.test(name);
      if (!isPdf) continue;
      if (targetFilename && name.toLowerCase() === targetFilename) {
        chosen = file;
        chosenIndex = f;
        break;
      }
      if (!chosen) {
        chosen = file;
        chosenIndex = f;
      }
    }
  }

  if (!chosen) {
    return { ok: false, error: 'No se encontró el PDF adjunto en ese correo.' };
  }

  var bytes = chosen.getBytes();
  if (!bytes || bytes.length === 0) {
    return { ok: false, error: 'El PDF adjunto está vacío.' };
  }
  if (bytes.length > 8 * 1024 * 1024) {
    return { ok: false, error: 'El PDF adjunto supera el límite de 8 MB para OCR.' };
  }

  var tempTitle = '_tmp_ocr_' + Date.now() + '_' + String(chosen.getName() || 'manifiesto');
  var blob = Utilities.newBlob(bytes, 'application/pdf', chosen.getName() || 'manifiesto.pdf');
  var ocrResult = extractTextWithDriveOcr_(blob, tempTitle);

  return {
    ok: true,
    version: GMAIL_BRIDGE_VERSION,
    driveVersion: ocrResult.driveVersion,
    ocrText: ocrResult.text,
    ocrLines: ocrResult.lines,
    ocrTableRows: ocrResult.tableRows,
    ocrTableSource: ocrResult.tableSource,
    attachment: {
      messageId: messageId,
      threadId: String(message.getThread() ? message.getThread().getId() : ''),
      subject: String(message.getSubject() || ''),
      from: String(message.getFrom() || ''),
      dateMs: message.getDate() ? message.getDate().getTime() : Date.now(),
      filename: String(chosen.getName() || 'manifiesto.pdf'),
      attachmentIndex: chosenIndex,
      size: bytes.length,
    },
  };
}

function decodeHtmlEntities_(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&aacute;/g, 'á')
    .replace(/&Aacute;/g, 'Á')
    .replace(/&eacute;/g, 'é')
    .replace(/&Eacute;/g, 'É')
    .replace(/&iacute;/g, 'í')
    .replace(/&Iacute;/g, 'Í')
    .replace(/&oacute;/g, 'ó')
    .replace(/&Oacute;/g, 'Ó')
    .replace(/&uacute;/g, 'ú')
    .replace(/&Uacute;/g, 'Ú')
    .replace(/&ntilde;/g, 'ñ')
    .replace(/&Ntilde;/g, 'Ñ')
    .replace(/&deg;/gi, '°')
    .replace(/&ordm;/gi, 'º')
    .replace(/&#x([0-9a-f]+);/gi, function (_, hex) {
      var code = parseInt(hex, 16);
      return isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#(\d+);/g, function (_, dec) {
      var code = parseInt(dec, 10);
      return isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function parseHtmlTableRows_(html) {
  if (!html) return [];
  var clean = String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '');

  var rows = [];
  var trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  var trMatch;
  while ((trMatch = trRegex.exec(clean)) !== null) {
    var trBody = trMatch[1];
    var cells = [];
    var cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    var cellMatch;
    while ((cellMatch = cellRegex.exec(trBody)) !== null) {
      var rawCell = cellMatch[1]
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/(p|div|li)>/gi, ' ')
        .replace(/<[^>]+>/g, '');
      var cellText = decodeHtmlEntities_(rawCell).replace(/\s+/g, ' ').trim();
      cells.push(cellText);
    }
    var hasAny = false;
    for (var c = 0; c < cells.length; c += 1) {
      if (cells[c]) {
        hasAny = true;
        break;
      }
    }
    if (hasAny && cells.length >= 2) {
      rows.push(cells);
    }
  }
  return rows;
}

function exportDocHtmlTableRows_(fileId) {
  var html = '';
  try {
    if (typeof Drive !== 'undefined' && Drive.Files && typeof Drive.Files.export === 'function') {
      var exported = Drive.Files.export(fileId, 'text/html');
      if (typeof exported === 'string') {
        html = exported;
      } else if (exported && typeof exported.getDataAsString === 'function') {
        html = exported.getDataAsString('UTF-8');
      }
    }
  } catch (ignoreExport) {
    html = '';
  }

  if (!html) {
    try {
      html = DriveApp.getFileById(fileId).getAs('text/html').getDataAsString('UTF-8');
    } catch (ignoreDriveAppHtml) {
      html = '';
    }
  }

  return parseHtmlTableRows_(html);
}

function scoreTableRows_(rows) {
  if (!rows || !rows.length) return 0;
  var score = rows.length;
  for (var i = 0; i < rows.length; i += 1) {
    var joined = rows[i].join(' ').toUpperCase();
    if (joined.indexOf('SEGUIMIENTO') !== -1 || joined.indexOf('REFERENCIA') !== -1) score += 20;
    if (joined.indexOf('ANTOFAGASTA') !== -1) score += 15;
    if (rows[i].length >= 4) score += 2;
  }
  return score;
}

function extractTextWithDriveOcr_(blob, tempTitle) {
  var tempFileId = '';
  var driveVersion = 'unknown';

  try {
    if (typeof Drive.Files.create === 'function') {
      // Drive API v3 (predeterminado en proyectos nuevos de Apps Script)
      driveVersion = 'v3';
      var created = Drive.Files.create(
        {
          name: tempTitle,
          mimeType: 'application/vnd.google-apps.document',
        },
        blob,
        { fields: 'id' },
      );
      tempFileId = created && created.id ? String(created.id) : '';
    } else if (typeof Drive.Files.insert === 'function') {
      // Drive API v2 (compatibilidad con proyectos antiguos)
      driveVersion = 'v2';
      var inserted = Drive.Files.insert(
        {
          title: tempTitle,
          mimeType: 'application/vnd.google-apps.document',
        },
        blob,
        { ocr: true, ocrLanguage: 'es' },
      );
      tempFileId = inserted && inserted.id ? String(inserted.id) : '';
    } else {
      throw new Error('Drive API no expone Files.create ni Files.insert.');
    }

    if (!tempFileId) {
      throw new Error('Google Drive no devolvió un ID de documento temporal para OCR.');
    }

    var doc = DocumentApp.openById(tempFileId);
    var body = doc.getBody();
    var lines = [];
    var docTableRows = [];
    var numChildren = body.getNumChildren();

    for (var i = 0; i < numChildren; i += 1) {
      var child = body.getChild(i);
      var type = child.getType();

      if (type === DocumentApp.ElementType.TABLE) {
        var table = child.asTable();
        var numRows = table.getNumRows();
        for (var r = 0; r < numRows; r += 1) {
          var row = table.getRow(r);
          var numCells = row.getNumCells();
          var rowCells = [];
          var rowParts = [];
          for (var c = 0; c < numCells; c += 1) {
            var cellText = String(row.getCell(c).getText() || '')
              .replace(/\s+/g, ' ')
              .trim();
            rowCells.push(cellText);
            if (cellText) rowParts.push(cellText);
          }
          if (rowParts.length > 0 && rowCells.length >= 2) {
            docTableRows.push(rowCells);
          }
          var joinedRow = rowParts.join(' ');
          if (joinedRow) lines.push(joinedRow);
        }
      } else if (
        type === DocumentApp.ElementType.PARAGRAPH ||
        type === DocumentApp.ElementType.LIST_ITEM
      ) {
        var rawText = String(child.asText ? child.asText().getText() : '');
        var splitLines = rawText.split(/\r?\n/);
        for (var s = 0; s < splitLines.length; s += 1) {
          var cleaned = splitLines[s].replace(/\s+/g, ' ').trim();
          if (cleaned) lines.push(cleaned);
        }
      }
    }

    // Exportar HTML de Google Docs para conservar filas <tr>/<td> intactas
    var htmlTableRows = exportDocHtmlTableRows_(tempFileId);
    var tableRows = [];
    var tableSource = 'none';
    if (scoreTableRows_(htmlTableRows) >= scoreTableRows_(docTableRows) && htmlTableRows.length > 0) {
      tableRows = htmlTableRows;
      tableSource = 'html';
    } else if (docTableRows.length > 0) {
      tableRows = docTableRows;
      tableSource = 'doc';
    }

    // Respaldo por si algún bloque quedó fuera de párrafos/tablas
    if (!lines.length) {
      var fullText = String(body.getText() || '');
      var fallbackSplit = fullText.split(/\r?\n/);
      for (var k = 0; k < fallbackSplit.length; k += 1) {
        var fb = fallbackSplit[k].replace(/\s+/g, ' ').trim();
        if (fb) lines.push(fb);
      }
    }

    return {
      driveVersion: driveVersion,
      text: lines.join('\n'),
      lines: lines,
      tableRows: tableRows,
      tableSource: tableSource,
    };
  } finally {
    if (tempFileId) {
      try {
        if (typeof Drive.Files.remove === 'function') {
          Drive.Files.remove(tempFileId);
        } else if (typeof Drive.Files.update === 'function') {
          Drive.Files.update({ trashed: true }, tempFileId);
        } else {
          DriveApp.getFileById(tempFileId).setTrashed(true);
        }
      } catch (ignoreDelete) {
        try {
          DriveApp.getFileById(tempFileId).setTrashed(true);
        } catch (ignoreTrash) {
          // Nada más que hacer; el usuario puede limpiar manualmente si falla el borrado.
        }
      }
    }
  }
}

function jsonGmail_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function safeEqualGmail_(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a.length !== b.length) return false;
  var result = 0;
  for (var i = 0; i < a.length; i += 1) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function generateGmailToken_() {
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  var bytes = Utilities.getUuid().replace(/-/g, '');
  var token = '';
  for (var i = 0; i < 32; i += 1) {
    token += alphabet.charAt(parseInt(bytes.charAt(i % bytes.length), 16) % alphabet.length);
  }
  return token;
}
