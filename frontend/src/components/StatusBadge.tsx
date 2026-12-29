import { cn } from '@/lib/utils';

const STATUS_STYLE_MAP: Record<string, string> = {
  // Positive / Active / Paid
  ACTIVE: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  OCCUPIED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  PAID: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  COMPLETED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  CLOSED: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  FINALIZED: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  HELD: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  APPROVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  POSTED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  RECORDED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  OPEN: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
  // Pending / Warning
  DRAFT: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  PENDING: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  ISSUED: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  PARTIALLY_PAID: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  EXPIRING: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  ASSIGNED: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300',
  IN_PROGRESS: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  UNDER_MAINTENANCE: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  VACANT: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  HIGH: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
  MEDIUM: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  LOW: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  // Danger / Negative / Finalized Reverse
  OVERDUE: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  EMERGENCY: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  VOID: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  REVERSED: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  TERMINATED: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  EXPIRED: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  CANCELLED: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  DISABLED: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  REJECTED: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
};

export function formatStatusLabel(status: string): string {
  return status.replace(/_/g, ' ');
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const styles =
    STATUS_STYLE_MAP[status] ?? 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200';
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        styles,
        className,
      )}
    >
      {formatStatusLabel(status)}
    </span>
  );
}
