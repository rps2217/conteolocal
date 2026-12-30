import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronUp,
  FileJson,
  FlaskConical,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Button } from '../ui/Button';

interface BackupMaintenanceSectionProps {
  demo: boolean;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onStartDemo: () => void;
  onClearData: () => void;
}

export function BackupMaintenanceSection({
  demo,
  onExportBackup,
  onImportBackup,
  onStartDemo,
  onClearData,
}: BackupMaintenanceSectionProps) {
  const [dangerOpen, setDangerOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-3 border-t border-line pt-5">
      <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
        <FileJson className="h-4 w-4 text-brand" />
        Respaldo y mantenimiento
      </h3>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={onExportBackup}
          icon={<ArrowDownToLine className="h-4 w-4" />}
        >
          Exportar respaldo JSON
        </Button>
        <Button
          variant="secondary"
          onClick={() => fileRef.current?.click()}
          icon={<ArrowUpFromLine className="h-4 w-4" />}
        >
          Restaurar respaldo
        </Button>
        <Button
          variant="ghost"
          onClick={async () => {
            try {
              if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                for (const reg of regs) await reg.unregister();
              }
              if ('caches' in window) {
                const keys = await caches.keys();
                for (const key of keys) await caches.delete(key);
              }
            } finally {
              window.location.reload();
            }
          }}
          icon={<RefreshCw className="h-4 w-4" />}
        >
          Limpiar caché y recargar
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onImportBackup(file);
          }}
        />
      </div>

      <div className="pt-1">
        <button
          type="button"
          onClick={() => setDangerOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
        >
          <AlertTriangle className="h-3.5 w-3.5 text-warning" />
          <span>Opciones de reinicio y demo</span>
          {dangerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {dangerOpen ? (
          <div className="mt-2.5 flex flex-wrap gap-2 rounded-xl border border-danger/25 bg-danger-soft/30 p-3">
            {!demo ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={onStartDemo}
                icon={<FlaskConical className="h-4 w-4" />}
              >
                Cargar modo demo
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="danger"
              onClick={onClearData}
              icon={<Trash2 className="h-4 w-4" />}
            >
              Borrar datos locales
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
