import type { PackageScan } from '../types';
import { safeFilename, toCsv } from './format';

const WEEKDAYS_ES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatPackageDateParts(createdAt: number): {
  dateLabel: string;
  dayLabel: string;
  timeLabel: string;
} {
  const date = new Date(Number.isFinite(createdAt) ? createdAt : Date.now());
  const dateLabel = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  const dayLabel = WEEKDAYS_ES[date.getDay()] ?? 'Día';
  const timeLabel = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  return { dateLabel, dayLabel, timeLabel };
}

export function todayDateLabel(): string {
  return formatPackageDateParts(Date.now()).dateLabel;
}

export function formatPackageDayHeading(dateLabel: string): string {
  const match = dateLabel.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateLabel;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  const today = todayDateLabel();
  const formatted = new Intl.DateTimeFormat('es-CL', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  return dateLabel === today ? `Hoy (${formatted})` : formatted;
}

export function packageReportCsv(packages: PackageScan[]): string {
  const rows = packages
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((item) => [
      new Date(item.createdAt).toISOString(),
      item.dateLabel,
      item.dayLabel,
      item.timeLabel,
      item.barcode,
    ]);
  return toCsv(['Timestamp', 'Fecha', 'Día', 'Hora', 'Código'], rows);
}

export function packageReportFilename(dateFilter: string): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const scope = dateFilter === 'all' ? 'historico' : safeFilename(dateFilter || stamp);
  return `bultos-cerrados-${scope}.csv`;
}
