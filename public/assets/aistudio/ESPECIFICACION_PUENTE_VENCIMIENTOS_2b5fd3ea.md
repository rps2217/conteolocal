# Especificación Técnica del Puente de Integración — Registro de Vencimientos (`VENCIMIENTOS`)

> **Propósito de este documento:** Servir como especificación técnica completa para que una **aplicación externa de conteo de inventario** pueda capturar mes y año de vencimiento (`MM` + `YYYY`) por SKU cuando se requiera y enviar esos registros directamente a la hoja **`VENCIMIENTOS`** en Google Sheets de la aplicación **Gestor de Vencimientos e Incidencias**, garantizando compatibilidad total, cero errores de formato y cero duplicados.

---

## 1. Resumen Ejecutivo: ¿Es posible la integración?

**Sí, 100% compatible.**  
La aplicación **Gestor de Vencimientos e Incidencias** lee y procesa los registros directamente desde Google Sheets (hoja `VENCIMIENTOS`). Cualquier aplicación externa puede escribir en esa hoja usando el mismo endpoint Web App de **Google Apps Script (`Code.gs`)** siempre que respete:

1. El **orden posicional exacto de las 14 columnas físicas** (`A` → `N`) de la hoja `VENCIMIENTOS`.
2. Las **reglas de cálculo de fecha fin de mes (`FECHA_VC`)** y **clave única de negocio (`CU_VC`)**.
3. El valor de dominio fijo **`TIPO_EVENTO = "VENCIMIENTO"`**.
4. La **deduplicación previa por `CU_VC`** (ya que `VENCIMIENTOS` no almacena stock/cantidad por fila).

---

## 2. Datos de Conexión del Libro y Backend (Apps Script)

| Parámetro | Valor |
|---|---|
| **Spreadsheet ID** | `1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o` |
| **Hoja destino de vencimientos** | `VENCIMIENTOS` |
| **Hoja maestra de productos** | `CATALOGO` |
| **Hoja maestra de políticas** | `POLITICAS` |
| **URL Web App (Apps Script `doPost`)** | `https://script.google.com/macros/s/AKfycbwg4ajjgx-fU2pjqY9HPqGMKI08LGtlZRabSfe0ONT1EX64yirG44FM4Oi6NTUTkeAD/exec` |
| **Seguridad opcional** | Si `SECURITY_PIN` o `SECURITY_TOKEN` está configurado en `ScriptProperties`, incluir `"securityToken": "<token>"` en cada `POST`. |

---

## 3. Cómo trabaja internamente esta aplicación para registrar vencimientos

En el código fuente actual, el registro de un vencimiento sigue **6 etapas bien definidas**:

### Etapa 1 — Captura y normalización del código (`SKU` / `GS1`)
* **Módulos de referencia:** `src/components/modals/itemForm/mobileQuickCaptureUtils.ts` (`resolveScannedOrTypedSku`) y `src/utils/gs1Parser.ts` (`parseGs1Barcode`).
* Si el código leído es un código de barras estándar (EAN-13 / interno), se limpia con `.trim()` y al construir claves se eliminan espacios (`replace(/\s+/g, '')`).
* Si es un código **GS1-128 / DataMatrix**, la app extrae:
  * **AI `01`:** GTIN-14 y candidato EAN-13 (prioridad: `ean13Candidate || gtin14 || raw`).
  * **AI `17`:** Fecha de vencimiento `YYMMDD` (si el día es `00`, se interpreta como fin de mes).
  * **AI `10`:** Lote (solo aplica si la hoja destino tiene columna `LOTE`; **`VENCIMIENTOS` no tiene columna `LOTE`**).

### Etapa 2 — De-referenciación automática (`CATALOGO` y `POLITICAS`)
* **Módulos de referencia:** `src/utils/masterCatalogResolver.ts`, `src/utils/policyResolver.ts` y `src/utils/itemFormResolver.ts` (`autoCalculateItemFormData`).
* Con el SKU normalizado:
  1. Consulta **`CATALOGO`** (columna llave `COD PRODUCTO`, tolerante también a `SKU`, `Código`, `EAN`) y copia:
     * `DESCRIPCION` → `PRODUCTO_VC`
     * `RUT PROVEEDOR` → `RUT_PROVEEDOR_VC`
     * `MUNDO` → `MUNDO`
     * `PM` → `PM`
  2. Consulta **`POLITICAS`** en cascada jerárquica para resolver **`POLITICA`** y **`DIAS RETIRO_VC`**:
     * Prioridad: `Override por SKU` → `RUT + Familia` → `RUT` → `Proveedor + Familia` → `Proveedor` → `Familia` → respaldo del catálogo.
     * Si no hay coincidencia, aplica el **respaldo por defecto: 30 días** y clasifica la acción operativa como `MERMA_DIRECTA`.

### Etapa 3 — Cálculo de fin de mes (`FECHA_VC`) y clave única (`CU_VC`)
* **Módulos de referencia:** `src/utils/pureCalculations.ts` (`getEndOfMonthDateForYm`, `parseAnyDate`) y `src/utils/cuVcConsolidator.ts` (`extractCuVcFromRow`).
* Dado un mes `MM` (`1..12`) y un año `YYYY` (4 dígitos):
  * **`FECHA_VC`** se calcula siempre como el **último día del mes**:
    ```ts
    // mm = 1..12 (no 0-based)
    const endOfMonth = new Date(yyyy, mm, 0);
    ```
  * **`CU_VC`** se construye siempre como:
    ```text
    CU_VC = SKU_SIN_ESPACIOS + YYYY(4 dígitos) + MM(2 dígitos con cero a la izquierda)
    ```
    Ejemplo: SKU `2690000007130`, Mes `10`, Año `2027` → `CU_VC = "2690000007130202710"`.

### Etapa 4 — Control de colisiones y duplicados por `CU_VC`
* **Módulos de referencia:** `src/utils/cuVcConsolidator.ts` (`findExistingItemByCuVc`), `src/features/inventory/hooks/useInventoryMutations.ts` y `src/utils/entityIdentityResolver.ts`.
* Antes de insertar una fila nueva, se busca si ya existe ese **`CU_VC`** (o la combinación `SKU + YYYY + MM`):
  * En hojas con columna `CANTIDAD`, suma cantidades.
  * En **`VENCIMIENTOS`** (que **no tiene** columna física de cantidad), actualiza o omite el duplicado en vez de duplicar la fila.
* **Resolución de identidad en servidor (`Code.gs`):** al actualizar o borrar filas, la app envía `entityKey` + `entityKeyCol` (`CU_VC` tiene prioridad sobre `ID_VC` y `_rowIndex`) para que Apps Script re-localice la fila exacta incluso si otras terminales movieron la hoja.

### Etapa 5 — Cola Offline y deduplicación antes de subir
* **Módulos de referencia:** `src/db/indexedDbService.ts`, `src/hooks/useOfflineSync.ts` y `src/utils/offlineQueueUtils.ts`.
* Las capturas rápidas móviles se guardan local-first en IndexedDB y se vacían en cola FIFO.
* Antes de ejecutar un `appendRow` en la cola, `getAppendCuVcDedupKey` comprueba si el `CU_VC` ya existe en los datos actuales de la hoja (en hojas sin cantidad) y **omite la subida si ya está registrado**.

### Etapa 6 — Escritura en bloque y exclusión de columnas virtuales
* **Módulos de referencia:** `src/features/inventory/hooks/useInventoryMutations.ts`, `src/lib/sheetsClient.ts` y `src/lib/appsScriptTemplate.ts`.
* Toda columna virtual configurada en la interfaz (ej. `FECHA_RETIRO_CALC`, `NOMBRE_PROVEEDOR`) se calcula en runtime en el navegador y **NUNCA se escribe a Google Sheets**.
* Solo se envía un arreglo posicional que coincide exactamente con los encabezados físicos de la fila 1 de la hoja.

---

## 4. Esquema Exacto de la Hoja `VENCIMIENTOS` (14 Columnas Físicas)

La hoja `VENCIMIENTOS` en producción contiene exactamente **14 columnas (`A`–`N`)** en este orden estricto.  
**Importante:** No existe columna física `CANTIDAD`, `LOTE` ni `FECHA_RETIRO`.

| Índice | Col | Encabezado exacto | Requisito | Formato y reglas | Ejemplo real de producción |
|---:|---|---|---|---|---|
| `0` | **A** | `ID_VC` | **Recomendado** | Identificador único del registro (ej. `"VC-482910"`, UUID, o el SKU/`CU_VC`). No repetir si es posible. | `2690000007130` o `"VC-482910"` |
| `1` | **B** | `SKU_VC` | **OBLIGATORIO** | Código SKU limpio (`trim`, sin espacios). Si viene de GS1, extraer EAN-13/GTIN-14. | `"2690000007130"` |
| `2` | **C** | `PRODUCTO_VC` | **Recomendado** *(acepta `""`)* | Nombre/descripción desde `CATALOGO`. Si va `""`, no se muestra nombre salvo columna virtual. | `"SH. SOLIDO CARBON 55 G PACK 2 UND, BEAT"` |
| `3` | **D** | `MM` | **OBLIGATORIO** | Mes `"01"` a `"12"` (o número `1` a `12`; preferir `"01"`..`"12"`). | `"10"` (o `10`) |
| `4` | **E** | `YYYY` | **OBLIGATORIO** | Año de 4 dígitos (`2000`–`2100`). | `"2027"` (o `2027`) |
| `5` | **F** | `FECHA_VC` | **OBLIGATORIO** *(en práctica)* | Último día del mes `(MM, YYYY)` en `"DD/MM/YYYY"` o `"YYYY-MM-DD"`. Indispensable para orden/agrupamiento y fórmulas. | `"31/10/2027"` |
| `6` | **G** | `RUT_PROVEEDOR_VC` | Opcional *(enriquecible)* | RUT del proveedor desde `CATALOGO` (o `""`). | `"19"` o `""` |
| `7` | **H** | `POLITICA` | Opcional *(enriquecible)* | Regla comercial desde `POLITICAS` (ej. `"60 DÍAS"`, `"SIN CANJE"`, o `""`). | `""` o `"60 DÍAS"` |
| `8` | **I** | `DIAS RETIRO_VC` | Opcional *(enriquecible)* | Días numéricos de anticipación desde `POLITICAS` (ej. `60`, `30`, o `""`). | `""` o `60` |
| `9` | **J** | `MUNDO` | Opcional *(enriquecible)* | Departamento / mundo desde `CATALOGO` (ej. `"CON"`, `"FAR"`, o `""`). | `"CON"` |
| `10` | **K** | `PM` | Opcional *(enriquecible)* | Responsable / Product Manager desde `CATALOGO` (o `""`). | `""` |
| `11` | **L** | `timestamp` | **Recomendado** | Fecha/hora de captura (`"DD/MM/YYYY"` o `"YYYY-MM-DD HH:mm:ss"`). | `"31/12/2026"` o `"2027-01-01 18:30:00"` |
| `12` | **M** | `CU_VC` | **OBLIGATORIO** | Clave única exacta: `SKU_VC + YYYY + MM(2 dígitos)`. | `"2690000007130202710"` |
| `13` | **N** | `TIPO_EVENTO` | **OBLIGATORIO** | Valor fijo exacto: `"VENCIMIENTO"`. | `"VENCIMIENTO"` |

### Ejemplo de fila real verificada en producción:
```json
[
  2690000007130,
  2690000007130,
  "SH. SOLIDO CARBON 55 G PACK 2 UND, BEAT",
  10,
  2027,
  "31/10/2027",
  19,
  "",
  "",
  "CON",
  "",
  "31/12/2026",
  "2690000007130202710",
  "VENCIMIENTO"
]
```

---

## 5. Impacto de Enviar Campos de Enriquecimiento vs. Dejarlos Vacíos (`""`)

Si tu aplicación de conteo solo captura **SKU + MM + YYYY**:

1. **Mínimo técnico indispensable que SIEMPRE debe generar tu app:**
   * `SKU_VC` (col B)
   * `MM` (col D)
   * `YYYY` (col E)
   * `FECHA_VC` (col F — calculada como último día de `MM/YYYY`)
   * `CU_VC` (col M — `SKU_VC + YYYY + MM(2 dígitos)`)
   * `TIPO_EVENTO` (col N — `"VENCIMIENTO"`)
   * Más `ID_VC` (col A) y `timestamp` (col L) para trazabilidad e identidad de fila.

2. **Qué pasa si dejas `C, G, H, I, J, K` vacíos (`""`):**
   * La aplicación **NO falla** y procesa el vencimiento correctamente.
   * Sin embargo, en `computeItemRawStatus` (`src/utils/pureCalculations.ts`), al no existir `FECHA_RETIRO` ni política explícita, el sistema asumirá **30 días antes de `FECHA_VC`** como fecha de retiro preventivo y clasificará la acción por defecto como **`MERMA_DIRECTA`** en lugar de `CANJE_PROVEEDOR`.
   * Tampoco mostrará el nombre del producto en `PRODUCTO_VC` salvo que tu app lo rellene desde `CATALOGO` (o exista una columna virtual con `LOOKUP`).

3. **Cómo enriquecer automáticamente (muy recomendado):**
   * Al momento de sincronizar hacia `VENCIMIENTOS`, tu app de conteo puede leer en una sola llamada `CATALOGO`, `POLITICAS` y `VENCIMIENTOS` usando `action: "getAllSheetsData"` y cruzar por SKU (`COD PRODUCTO`) y proveedor (`RUT` / `NOMBRE`).

---

## 6. Lógica de Estado y Procesamiento Posterior en el Gestor

Una vez que la fila llega a `VENCIMIENTOS`, esta aplicación calcula automáticamente (en el Web Worker `src/workers/inventoryWorker.ts` y `src/utils/pureCalculations.ts`) lo siguiente:

1. **Validación de dominio (`getEventCategory`):** al tener `TIPO_EVENTO = "VENCIMIENTO"` y/o `FECHA_VC` válido sin marcas de incidencia FRC, la fila entra al **Radar de Vencimientos** y a los **Slices de Vencimiento** (*Retiro Inmediato*, *Canje Proveedor*, *Merma Directa*, *Radar PM (Drenaje)*, *Próximos a Vencer*, *Inventario en Regla*).
2. **Cálculo de días restantes (`computeItemRawStatus`):**
   * `daysToExpiry = ceil((FECHA_VC - hoy) / 86400000)`
   * `daysToRetire`: usa `FECHA_RETIRO` si existe (o virtual/calculada) y en su defecto `FECHA_VC - 30 días`.
   * **Semáforo de estado:**
     * `daysToExpiry <= 0` → `EXPIRED` (Vencido)
     * `daysToRetire <= 0` → `RETIRE_NOW` (Retiro Inmediato)
     * `daysToRetire <= 30` → `UPCOMING` (Próximo a vencer)
     * `daysToRetire <= 90` → `DRAINAGE_PM` (Radar PM / Drenaje)
     * `> 90` → `NORMAL` (En regla)
3. **Acción comercial (`detectPolicyActionType`):**
   * Evalúa `POLITICA`: palabras como `canje`, `devolución`, `retorno`, `garantía`, `1x1`, `nota de crédito` o plazos en días (`60`, `90 días`) → **`CANJE_PROVEEDOR`**.
   * Frases como `sin canje`, `merma`, `destrucción`, `baja directa`, `no`, `-` o campo vacío → **`MERMA_DIRECTA`**.

---

## 7. Contrato HTTP Exacto con Google Apps Script (`Code.gs`)

### Regla crítica de red / CORS (Navegador / SPA / PWA)
* Método: `POST`
* **Header obligatorio:**
  ```http
  Content-Type: text/plain;charset=utf-8
  ```
  > **Nunca** uses `application/json` en `Content-Type` si llamas desde navegador web, porque provoca una petición preflight `OPTIONS` que Google Apps Script no responde y bloquea por CORS. Envía el JSON como string dentro del `body` usando `text/plain;charset=utf-8`.

### 7.1 Leer datos existentes antes de subir (para deduplicar y enriquecer)

**Leer múltiples hojas en un solo viaje (`getAllSheetsData`):**
```json
{
  "action": "getAllSheetsData",
  "spreadsheetId": "1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o",
  "sheetNames": ["VENCIMIENTOS", "CATALOGO", "POLITICAS"]
}
```
*Respuesta esperada:*
```json
{
  "success": true,
  "data": {
    "VENCIMIENTOS": [
      ["ID_VC", "SKU_VC", "PRODUCTO_VC", "..."],
      [...]
    ],
    "CATALOGO": [[...]],
    "POLITICAS": [[...]]
  }
}
```
*(Nota: `Code.gs` devuelve automáticamente todas las celdas de fecha de Google Sheets formateadas como `"DD/MM/YYYY"`).*

**O leer solo `VENCIMIENTOS` (`getSheetData`):**
```json
{
  "action": "getSheetData",
  "spreadsheetId": "1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o",
  "sheetName": "VENCIMIENTOS"
}
```

### 7.2 Subir registros nuevos en lote (`appendRows` — recomendado)

```json
{
  "action": "appendRows",
  "spreadsheetId": "1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o",
  "sheetName": "VENCIMIENTOS",
  "rows": [
    [
      "VC-482910",
      "7804635392379",
      "PRODUCTO EJEMPLO 500ML",
      "10",
      "2027",
      "31/10/2027",
      "76123456-7",
      "60 DÍAS",
      60,
      "FAR",
      "NOMBRE PM",
      "2027-01-01 18:30:00",
      "7804635392379202710",
      "VENCIMIENTO"
    ]
  ]
}
```
*Respuesta exitosa:*
```json
{
  "success": true,
  "newRow": 820,
  "appendedCount": 1
}
```

### 7.3 Subir un registro individual con idempotencia (`appendRow`)

```json
{
  "action": "appendRow",
  "spreadsheetId": "1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o",
  "sheetName": "VENCIMIENTOS",
  "clientMutationId": "conteo-7804635392379202710-1735756200000",
  "values": [
    "VC-482910",
    "7804635392379",
    "PRODUCTO EJEMPLO 500ML",
    "10",
    "2027",
    "31/10/2027",
    "",
    "",
    "",
    "",
    "",
    "2027-01-01 18:30:00",
    "7804635392379202710",
    "VENCIMIENTO"
  ]
}
```
*`clientMutationId` es cacheado en `CacheService.getScriptCache()` por **6 horas (21.600 s)** en `Code.gs` para evitar duplicación ante reintentos de red.*

---

## 8. Implementación de Referencia para el Puente (TypeScript)

Este bloque resume exactamente la transformación que debe hacer tu aplicación de conteo al exportar/sincronizar sus ítems con vencimiento:

```ts
export interface ExternalExpiryCapture {
  sku: string;       // Ej: "7804635392379"
  mm: number | string; // 1..12 o "01".."12"
  yyyy: number | string; // Ej: 2027
  // Opcionales si tu app ya los conoce desde CATALOGO/POLITICAS:
  producto?: string;
  rutProveedor?: string;
  politica?: string;
  diasRetiro?: number | string;
  mundo?: string;
  pm?: string;
}

export function buildCuVc(sku: string, yyyy: number | string, mm: number | string): string {
  const cleanSku = String(sku).trim().replace(/\s+/g, '');
  const cleanY = String(yyyy).trim();
  const cleanM = String(parseInt(String(mm), 10)).padStart(2, '0');
  return `${cleanSku}${cleanY}${cleanM}`;
}

export function getEndOfMonthFormatted(yyyy: number, mm: number): string {
  const d = new Date(yyyy, mm, 0); // último día calendario del mes mm (1..12)
  const dd = String(d.getDate()).padStart(2, '0');
  const monthStr = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${monthStr}/${d.getFullYear()}`; // DD/MM/YYYY
}

export function formatTimestampNow(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mi}:${ss}`;
}

export function toVencimientosRow14(item: ExternalExpiryCapture): (string | number)[] {
  const cleanSku = String(item.sku).trim().replace(/\s+/g, '');
  const mNum = parseInt(String(item.mm), 10);
  const yNum = parseInt(String(item.yyyy), 10);

  if (!cleanSku || isNaN(mNum) || mNum < 1 || mNum > 12 || isNaN(yNum) || yNum < 2000 || yNum > 2100) {
    throw new Error(`Registro de vencimiento inválido: ${JSON.stringify(item)}`);
  }

  const mmStr = String(mNum).padStart(2, '0');
  const yyyyStr = String(yNum);
  const cuVc = buildCuVc(cleanSku, yyyyStr, mmStr);
  const fechaVc = getEndOfMonthFormatted(yNum, mNum);
  const idVc = `VC-${Math.floor(100000 + Math.random() * 900000)}`;

  // Orden posicional EXACTO de las 14 columnas (A..N) de VENCIMIENTOS
  return [
    idVc,                         // A: ID_VC
    cleanSku,                     // B: SKU_VC
    item.producto ?? '',          // C: PRODUCTO_VC
    mmStr,                        // D: MM
    yyyyStr,                      // E: YYYY
    fechaVc,                      // F: FECHA_VC
    item.rutProveedor ?? '',      // G: RUT_PROVEEDOR_VC
    item.politica ?? '',          // H: POLITICA
    item.diasRetiro ?? '',        // I: DIAS RETIRO_VC
    item.mundo ?? '',             // J: MUNDO
    item.pm ?? '',                // K: PM
    formatTimestampNow(),         // L: timestamp
    cuVc,                         // M: CU_VC
    'VENCIMIENTO',                // N: TIPO_EVENTO
  ];
}
```

### Regla de Deduplicación Recomendada antes de llamar a `appendRows`:
1. **Dentro del conteo actual:** usar un `Map<string, ExternalExpiryCapture>` indexado por `cuVc` para colapsar si el mismo producto + mes + año fue contado en dos pasillos o estantes distintos.
2. **Contra la nube (`VENCIMIENTOS`):**
   * Llamar a `getAllSheetsData` con `["VENCIMIENTOS", "CATALOGO", "POLITICAS"]`.
   * Construir un `Set<string>` con los `CU_VC` existentes en `VENCIMIENTOS` (columna `CU_VC` o reconstruyendo `SKU_VC + YYYY + MM(2 dígitos)` por si alguna fila antigua no tuviera `CU_VC` escrito).
   * Filtrar solo los registros cuyo `cuVc` **no esté** en ese `Set`.
   * Si hay filas nuevas, enriquecer opcionalmente con `CATALOGO`/`POLITICAS` y enviar en un único bloque mediante `action: "appendRows"`.
