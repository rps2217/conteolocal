import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { copyText } from '../lib/format';
import { toast } from '../lib/toast';

interface CodeViewerModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  filename: string;
  url: string;
}

export function CodeViewerModal({
  open,
  onClose,
  title,
  subtitle,
  filename,
  url,
}: CodeViewerModalProps) {
  const [code, setCode] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    setLoading(true);
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error('No se pudo cargar el archivo');
        return res.text();
      })
      .then((text) => setCode(text))
      .catch((err) => {
        setCode(`// Error al cargar el archivo: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => setLoading(false));
  }, [open, url]);

  const handleCopy = async () => {
    if (!code) return;
    const ok = await copyText(code);
    if (ok) {
      setCopied(true);
      toast.success(`${filename} copiado al portapapeles`);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('No se pudo copiar automáticamente');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={title}
      subtitle={subtitle || `Código fuente de ${filename}`}
      icon={<FileCode className="h-5 w-5" />}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">
            {loading ? 'Cargando código…' : `${code.split('\n').length} líneas`}
          </span>
          <div className="flex items-center gap-2">
            <a
              href={url}
              download={filename}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-surface-2"
            >
              <Download className="h-4 w-4" />
              Descargar archivo
            </a>
            <Button
              variant="primary"
              size="sm"
              onClick={handleCopy}
              disabled={loading || !code}
              icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            >
              {copied ? '¡Copiado!' : 'Copiar todo el código'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-muted">
          Puedes presionar el botón <strong>Copiar todo el código</strong> para pegarlo en{' '}
          <span className="font-mono text-ink">script.google.com</span>, o seleccionarlo directamente desde la caja inferior:
        </p>
        <div className="relative">
          <pre className="thin-scrollbar max-h-[55vh] overflow-x-auto overflow-y-auto rounded-xl border border-line bg-surface-2 p-4 font-mono text-xs leading-relaxed text-ink selection:bg-brand-soft selection:text-brand-strong">
            {loading ? 'Cargando script…' : code}
          </pre>
        </div>
      </div>
    </Modal>
  );
}
