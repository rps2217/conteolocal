import { useRef } from 'react';
import { Cloud, Download, FileSpreadsheet } from 'lucide-react';
import { Button } from '../ui/Button';
import type { CatalogHistoryEntry } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { canManageConnection } from '../../lib/permissions';
import type { AppConfig, CatalogSyncInfo } from '../../types';

interface CatalogExcelSectionProps {
  config: AppConfig;
  catalogInfo: CatalogSyncInfo | null;
  catalogHistory: CatalogHistoryEntry[];
  syncing: boolean;
  onImportExcelCatalog: (file: File) => void;
  onExportLearnedBarcodes: () => void;
  onPublishLearnedBarcodes: () => void;
  onRestoreCatalogVersion: (entry: CatalogHistoryEntry) => void;
}

export function CatalogExcelSection({
  config,
  catalogInfo,
  catalogHistory,
  syncing,
  onImportExcelCatalog,
  onExportLearnedBarcodes,
  onPublishLearnedBarcodes,
  onRestoreCatalogVersion,
}: CatalogExcelSectionProps) {
  const excelRef = useRef<HTMLInputElement>(null);
  const canManage = canManageConnection(config.role);

  return (
    <div className="space-y-3 border-t border-line pt-5">
      <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
        <FileSpreadsheet className="h-4 w-4 text-brand" />
        Cargar catálogo desde Excel
      </h3>
      <div className="rounded-xl border border-dashed border-brand/30 bg-brand-soft/50 p-3.5 text-xs text-muted lg:text-sm">
        Se leen <strong className="text-ink">Código SKU</strong>, <strong className="text-ink">Descripción</strong>, <strong className="text-ink">Proveedor</strong> y <strong className="text-ink">Stock</strong>. Al cargarlo con Google Sheets conectado, se publica automáticamente para los móviles.
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          loading={syncing}
          onClick={() => excelRef.current?.click()}
          icon={<FileSpreadsheet className="h-4 w-4" />}
        >
          Seleccionar archivo Excel
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onExportLearnedBarcodes}
          icon={<Download className="h-4 w-4" />}
        >
          Exportar códigos aprendidos
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!canManage || !config.apiUrl || config.demo || syncing}
          onClick={onPublishLearnedBarcodes}
          icon={<Cloud className="h-4 w-4" />}
        >
          Publicar códigos aprendidos
        </Button>
        <input
          ref={excelRef}
          type="file"
          accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onImportExcelCatalog(file);
          }}
        />
      </div>
      {catalogInfo ? (
        <p className="text-xs text-muted lg:text-sm">
          Catálogo actual: <strong className="text-ink">{catalogInfo.total} productos</strong> · {catalogInfo.sheet}
          {catalogInfo.version ? ` · v${catalogInfo.version}` : ''}
          {catalogInfo.publishedAt ? ` · ${formatDateTime(catalogInfo.publishedAt)}` : ''}
        </p>
      ) : null}
      {catalogHistory.length > 0 ? (
        <div className="rounded-xl border border-line bg-surface-2 p-3.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">
            Historial en Sheets ({catalogHistory.length})
          </p>
          <div className="mt-2 space-y-1.5">
            {catalogHistory.slice(0, 5).map((entry) => (
              <div key={entry.historySheet} className="flex items-center gap-2 text-xs lg:text-sm">
                <span className="min-w-0 flex-1 truncate text-muted">
                  {formatDateTime(entry.publishedAt)} · {entry.total} productos
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canManage || syncing}
                  onClick={() => onRestoreCatalogVersion(entry)}
                >
                  Restaurar
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
