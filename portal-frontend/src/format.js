// Small formatting helpers shared across views - these were previously copy-pasted
// with slightly different (and inconsistently null-safe) implementations in
// SyncHistory, SystemStatus, ManagementDashboard, and EmployeeDashboard.

/** "38 ms" / "1.7 s" / "—" for a null/undefined duration. */
export function fmtMs(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Compact "Aug 13, 4:33 AM" form - the full toLocaleString() (with year and
    seconds) is long enough to wrap inside a narrow rail's stat-list value
    column, leaving an orphaned "AM" on its own line. */
export function fmtTime(iso) {
  return iso
    ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : 'never';
}
