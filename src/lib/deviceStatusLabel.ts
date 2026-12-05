/**
 * Display-only device status wording (2026-12 post-monsoon maintenance, per Taniya). The database
 * is untouched — sensors are still 'active' / 'offline' underneath; only the text shown changes.
 * Set MAINTENANCE_LABEL to null to go back to the old "Inactive"/"Offline" text, and
 * OFFLINE_ALERT_NOTE to null to drop the extra line under the "wells offline" alert.
 */
export const MAINTENANCE_LABEL: string | null = 'Under Maintenance';

/** Temporary line shown under the "X of Y wells offline" dashboard alert. */
export const OFFLINE_ALERT_NOTE: string | null =
  'Devices temporarily offline for post-monsoon inspection and repairs. Monitoring will resume soon.';

export function deviceStatusLabel(status: string | undefined, fallback: 'Inactive' | 'Offline' = 'Offline'): string {
  if (status === 'active') return 'Active';
  return MAINTENANCE_LABEL ?? fallback;
}
