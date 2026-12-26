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
 * 4. Ejecuta la función `configurarGmail` una vez y autoriza el permiso de lectura de Gmail.
 *    Revisa el registro de ejecución para copiar el TOKEN generado.
 * 5. Implementar → Nueva implementación → Aplicación web:
 *      - Ejecutar como: yo
 *      - Quién tiene acceso: Cualquier persona
 * 6. Copia la URL /exec y el TOKEN en ConteoPro → Ajustes → Manifiestos Gmail.
 */

var GMAIL_BRIDGE_NAME = 'ConteoPro Gmail';
var GMAIL_BRIDGE_VERSION = '1.0.4';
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
  Logger.log('========================================');
  Logger.log('  ConteoPro Gmail Bridge listo');
  Logger.log('  TOKEN: ' + token);
  Logger.log('  Hilos PDF detectados en prueba: ' + threads.length);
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
