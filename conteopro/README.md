# ConteoPro

Aplicación web para **conteo de inventario por código de barras**, pensada para usarse desde el móvil o una PDA de bodega. Es **local-first**: cada lectura se guarda al instante en el dispositivo (IndexedDB) y se respalda en **Google Sheets** mediante Google Apps Script.

- Interfaz en español, mobile-first.
- Cámara del móvil + lector láser de PDA (teclado) + búsqueda manual.
- Sumas, restas y fijado de cantidades con auditoría inmutable.
- Conteo **guiado** o **a ciego**.
- **Stock en movimiento**: ventas, ingresos y ajustes mientras se cuenta.
- Multiusuario con código de sesión, sincronización incremental y resolución de conflictos.
- Funciona sin señal y sincroniza al recuperar la conexión.
- Exportación CSV/JSON, impresión y archivado de resultados en Google Sheets.
- Carga de catálogo Excel desde el PC y publicación automática para los móviles conectados.
- Instalable como PWA (Android, iPhone/iPad y escritorio).

---

## 1. Requisitos

- Node.js 20 o superior.
- Una cuenta de Google con acceso a Google Sheets.
- HTTPS para usar la cámara (localhost también funciona en desarrollo).

## 2. Desarrollo local

```bash
npm install
npm run dev
```

Abre `http://localhost:5173`.

Para probar la cámara desde otro dispositivo de la red local necesitas HTTPS; en su lugar puedes usar la pistola lectora o el ingreso manual.

### Scripts

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Servidor de desarrollo. |
| `npm run build` | Compila TypeScript y genera `dist/`. |
| `npm run preview` | Sirve la compilación de producción. |
| `npm run lint` | Verifica tipos (`tsc -b`). |
| `npm test` | Pruebas de lógica (códigos, cuadratura, normalización). |
| `npm run verify` | Lint + pruebas + build. |

### Publicación

El resultado queda en `dist/`. Puedes publicarlo en Vercel, Netlify, GitHub Pages o cualquier hosting estático.

Si lo publicas en un subdirectorio:

```bash
BASE_PATH=/mi-app/ npm run build
```

---

## 3. Instalar el backend en Google Sheets

1. Abre (o crea) tu planilla de inventario en Google Sheets.
2. Ve a **Extensiones → Apps Script**.
3. Reemplaza el contenido de `Code.gs` con el archivo [`appsscript/Code.gs`](appsscript/Code.gs) (también está disponible como descarga desde la propia app: `public/Code.gs`).
4. Ejecuta una vez la función **`configurar`** y autoriza los permisos.
   - En el registro de ejecución verás el **TOKEN** de acceso.
   - Se crean automáticamente las hojas `CONTEO_SESIONES`, `CONTEO_LECTURAS`, `CONTEO_MOVIMIENTOS`, `CONTEO_RESULTADOS` y `_CONTEOPRO_META`.
5. **Implementar → Nueva implementación → Aplicación web**:
   - Ejecutar como: **Yo**.
   - Quién tiene acceso: **Cualquier persona**.
6. Copia la URL que termina en `/exec`.
7. En ConteoPro → **Ajustes**, pega la URL y el token, prueba la conexión y sincroniza el catálogo.

> El token es la única credencial de escritura. No lo compartas fuera de tu equipo. Puedes rotarlo con `rotarToken()` y volver a mostrarlo con `mostrarToken()`.

### Verificar la detección de columnas

Ejecuta `probarCatalogo()` en Apps Script. Verás la hoja detectada, los encabezados y el mapeo. Si tu planilla usa nombres poco comunes, ajusta `ALIASES` al inicio de `Code.gs` o renombra los encabezados.

### Columnas del catálogo

La app detecta encabezados con o sin acentos y en distintos órdenes. Ejemplo:

| Código SKU | Descripción | Proveedor | Stock | Código de barras | Unidad | Categoría | Ubicación |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P-1001 | Paracetamol 500 mg | Laboratorio Demo | 24 | 7801234567894 | caja | Analgésicos | Mueble A |
| P-1002 | Ibuprofeno 400 mg | Laboratorio Demo | 18 | 7809876543210 | caja | Antiinflamatorios | Mueble A |

- **SKU** es obligatorio (si falta, se usa el primer código de barras).
- Para un archivo como `balance-productos`, las columnas **B:E** (`Código SKU`, `Descripción`, `Proveedor`, `Stock`) son suficientes. La columna **Proveedor** se conserva en el catálogo.
- **Código de barras** admite varios códigos separados por coma, punto y coma, barra o tabulación.
- **Stock** es opcional: si la columna no existe, la app trabaja en modo conteo puro sin comparación teórica.
- Los códigos se leen como texto para **preservar ceros iniciales**.
- El catálogo puede estar en cualquier pestaña; en Ajustes puedes elegirla.

---

## 4. Uso diario

1. **Conteos → Nuevo conteo**: define nombre, ubicación, alcance (por ubicación, categoría o nombre) y modalidad.
2. **Conteo**: escanea con la cámara, la pistola o busca el producto.
   - `+1` / `−1`, **Fijar** (cantidad total) o **Cantidad** (sumar/restar un valor).
   - **Venta / ingreso** registra stock en movimiento y ajusta el teórico de la sesión.
   - **Deshacer última** agrega un evento compensatorio (nunca borra historial).
3. **Lecturas**: historial completo, filtros, búsqueda, anulación auditada y exportación CSV.
4. **Cuadratura**: comparación teórico vs. contado, diferencias, cobertura, hallazgos y cierre.
5. **Sesión**: edición, código de unión, cierre/reapertura, archivado y eliminación.

### Multiusuario

- Comparte el **código de 6 caracteres** de la sesión.
- En el otro equipo: **Conteos → Unirme por código**.
- Ambos dispositivos deben apuntar a la **misma planilla/backend**.
- Las lecturas se suman por evento y se sincronizan de forma incremental; las sesiones usan *last-write-wins* por `updatedAt`.

### Publicar el catálogo desde el PC

Desde **Ajustes → Cargar catálogo desde Excel**, selecciona el archivo de stock. Si el equipo tiene
configurada la URL y el token de Apps Script, ConteoPro publica automáticamente los productos en la
pestaña `CONTEOPRO_CATALOGO`. Los demás móviles pueden cargar esa pestaña desde **Sincronizar catálogo**;
no es necesario repetir la importación en cada dispositivo.

Si estás en modo demo o sin token, el archivo queda solamente en ese dispositivo.
El catálogo conserva una versión y fecha de publicación; los equipos conectados comprueban si cambió
cada cinco minutos y descargan la nueva versión automáticamente. En Ajustes se muestra si el catálogo
está local, sincronizado desde Sheets o publicado en la nube. Las filas con SKU duplicado o stock vacío
se informan al terminar la importación para poder revisar el Excel original.
Cada publicación conserva hasta 10 versiones anteriores ocultas en la planilla. Desde **Ajustes →
Probar conexión** puedes consultar el historial y restaurar una versión anterior.

> Para habilitar esta publicación, el Web App debe tener la versión actual de `Code.gs` (v1.1.0).
> Copia el archivo actualizado desde Ajustes, guarda el proyecto en Apps Script y crea una nueva
> versión de la misma implementación. La URL `/exec` no cambia.

### Conteo a ciego

Oculta el stock teórico y las diferencias hasta la cuadratura. Reduce el sesgo del conteo y mejora la confiabilidad de la auditoría.

### Modo demostración

Desde la pantalla inicial o desde Ajustes puedes cargar un catálogo y sesiones de ejemplo para explorar la app sin conectar Google Sheets. No se sincroniza.

### Roles operativos

En **Ajustes → Operario y dispositivo** puedes seleccionar:

- **Administrador**: configuración, catálogo, conteos, cierre y eliminación de sesiones.
- **Supervisor**: catálogo, conteos, movimientos, cierre y archivado.
- **Operador**: lecturas, conteos y sincronización.

Los roles actuales son ayudas operativas guardadas en cada dispositivo. No son un sistema de
seguridad y cualquier persona con acceso a Ajustes puede cambiarlos. ConteoPro está diseñado para
este escenario de uso local compartido y no implementará autenticación individual ni permisos
adicionales en Apps Script.

---

## 5. Arquitectura

```
src/
  components/        UI (shells, modales, pantallas)
  lib/
    db.ts            IndexedDB (catálogo, sesiones, eventos, movimientos, outbox, meta)
    storage.ts       Configuración local
    api.ts           Cliente del Web App de Apps Script
    aggregation.ts   Agregación y cuadratura
    barcode.ts       Normalización, variantes, EAN, búsqueda
    demo.ts          Datos de demostración
  store/appStore.ts  Estado global, outbox, sincronización y acciones
appsscript/Code.gs   Backend de Google Apps Script
tests/run.ts         Pruebas de lógica
```

### Modelo de datos

- **`CountEvent`**: evento inmutable con `delta` firmado, SKU, usuario, equipo y hora. Las correcciones son eventos nuevos.
- **`StockMovement`**: venta/ingreso/ajuste que modifica el stock teórico durante el conteo.
- **`CountSession`**: fotografía del stock teórico (`expected`), modalidad, alcance y estado.
- **Outbox**: cola local con reintentos y *backoff* exponencial.

### Sincronización

1. Cada cambio local se guarda en IndexedDB y en la cola `outbox`.
2. Al sincronizar, se envía el lote a Apps Script (`push`).
3. El servidor asigna un `rev` monotónico y confirma IDs.
4. El cliente elimina lo confirmado y trae cambios nuevos (`pull?sinceRev=`).
5. Los eventos y movimientos se deduplican por `id`; las sesiones se resuelven por `updatedAt`.

### Seguridad

- Token en el Web App; las escrituras usan `LockService` para evitar condiciones de carrera.
- Las celdas se sanean contra inyección de fórmulas.
- El token se guarda solo en el dispositivo y no se incluye en los respaldos.
- La app no elimina datos de Google Sheets al borrar datos locales.

---

## 6. Limitaciones conocidas

- La cámara requiere HTTPS (excepto `localhost`).
- El lector de cámara usa `html5-qrcode`; algunos códigos lineales muy pequeños pueden requerir más luz o distancia.
- Google Apps Script tiene cuotas diarias de ejecución; para volúmenes muy altos conviene un backend dedicado.
- El archivo de catálogo se lee completo en cada sincronización de catálogo; para catálogos de decenas de miles de filas puede tardar.
- No hay autenticación por usuario en el backend: el control de acceso es el token compartido. Para equipos grandes, rota el token al salir un operario.

---

## 7. Marca

**ConteoPro** — conteo de inventario local-first con Google Sheets.
