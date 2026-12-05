import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, MapPin, Activity, Clock, Download, Signal, Thermometer, BarChart3, AlertTriangle } from 'lucide-react';
import {
  SensorReading,
  formatLastSyncDate,
  getDepthRiskLevel,
  getRiskColorClass,
  getRiskTextColorClass,
  isPumpConnectedDevice,
  sensorHistoryPointsToCsvRows,
  sensorsDashboardExportRows,
} from '@/lib/data';
import { supabase } from '@/lib/supabaseClient';
import {
  buildPumpRunSegments,
  computeDailyMedianDepths,
  dailyMediansToChartRows,
  DEFAULT_PUMP_RANGE,
  getRollingPumpWindow,
  isLongPumpRange,
  pumpDrawdownRangeHours,
  pumpDrawdownRangeLabel,
  pumpDrawdownRangeSpan,
  pumpRunSegmentsToChartRows,
  pumpWindowChartRows,
  rangeDaysForPreset,
  segmentIntoPumpEvents,
  summarize24h,
  summarizeNonPumpDepthRange,
  type NonPumpRangePreset,
  type PumpDrawdownRangePreset,
} from '@/lib/pumpEvents';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PumpDrawdownChart } from '@/components/PumpDrawdownChart';
import { DailyMedianDepthChart } from '@/components/DailyMedianDepthChart';
import { PumpRunSummaryTable } from '@/components/PumpRunSummaryTable';
import { downloadDataAsCsv } from '@/lib/csv';
import { fullHistoryForExport, useSensorWithHistory } from '@/hooks/useSensorWithHistory';
import { deviceStatusLabel } from '@/lib/deviceStatusLabel';

interface SensorDetailModalProps {
  sensor: SensorReading | null;
  isOpen: boolean;
  onClose: () => void;
  onViewHistory?: (sensor: SensorReading) => void;
}

export function SensorDetailModal({ sensor: loadedSensor, isOpen, onClose, onViewHistory }: SensorDetailModalProps) {
  const [nonPumpRange, setNonPumpRange] = useState<NonPumpRangePreset>('month');
  const [pumpRange, setPumpRange] = useState<PumpDrawdownRangePreset>(DEFAULT_PUMP_RANGE);
  const [locationDetails, setLocationDetails] = useState<{ villageCity: string | null; taluka: string | null } | null>(null);
  const [wellAlerts, setWellAlerts] = useState<
    { alertCode: string; alertName: string | null; triggerValue: string; status: string; triggeredAt: string }[]
  >([]);
  const [alertsLoading, setAlertsLoading] = useState(false);

  const pumpConnected = loadedSensor ? isPumpConnectedDevice(loadedSensor) : true;
  // Pump wells chart the selected 24h/48h/1-month/3-month window; other wells the selected 7/30/90 days.
  const sensor = useSensorWithHistory(
    loadedSensor,
    pumpConnected ? Math.ceil(pumpDrawdownRangeHours(pumpRange) / 24) : rangeDaysForPreset(nonPumpRange),
  );

  useEffect(() => {
    if (!sensor) {
      setLocationDetails(null);
      return;
    }
    let cancelled = false;
    setLocationDetails(null);
    const wellId = `WEL-${sensor.deviceId}`;
    supabase
      .from('well_master')
      .select('location_master(village_city, taluka)')
      .eq('well_id', wellId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        const location = (data as any)?.location_master ?? null;
        setLocationDetails({
          villageCity: location?.village_city ?? null,
          taluka: location?.taluka ?? null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [sensor?.deviceId]);

  useEffect(() => {
    if (!sensor) {
      setWellAlerts([]);
      return;
    }
    let cancelled = false;
    setAlertsLoading(true);
    const wellId = `WEL-${sensor.deviceId}`;
    supabase
      .from('alert_logs')
      .select('alert_code, trigger_value, status, triggered_at, alert_definitions(alert_name)')
      .eq('well_id', wellId)
      .order('triggered_at', { ascending: false })
      .limit(1)
      .then(({ data }) => {
        if (cancelled) return;
        setWellAlerts(
          (data || []).map((row: any) => ({
            alertCode: row.alert_code,
            alertName: row.alert_definitions?.alert_name ?? null,
            triggerValue: row.trigger_value,
            status: row.status,
            triggeredAt: row.triggered_at,
          }))
        );
        setAlertsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sensor?.deviceId]);

  const latestTimestamp = useMemo(() => {
    const history = sensor?.history ?? [];
    const historyMax = history.reduce((max, point) => Math.max(max, point.timestamp), Number.NEGATIVE_INFINITY);
    const syncMs = new Date(sensor?.lastSync ?? '').getTime();
    if (Number.isFinite(historyMax) && historyMax > 0) return historyMax;
    if (Number.isFinite(syncMs)) return syncMs;
    return Date.now();
  }, [sensor?.history, sensor?.lastSync]);

  const nonPumpMedianRows = useMemo(() => {
    if (!sensor || pumpConnected) return [];
    const sinceMs = latestTimestamp - rangeDaysForPreset(nonPumpRange) * 24 * 60 * 60 * 1000;
    const daily = computeDailyMedianDepths(sensor.history, sinceMs);
    return dailyMediansToChartRows(daily);
  }, [sensor, pumpConnected, nonPumpRange, latestTimestamp]);

  const nonPumpDepthSummary = useMemo(() => {
    if (!sensor || pumpConnected) return null;
    const sinceMs = latestTimestamp - rangeDaysForPreset(nonPumpRange) * 24 * 60 * 60 * 1000;
    return summarizeNonPumpDepthRange(sensor.history, sinceMs, sensor.depth);
  }, [sensor, pumpConnected, nonPumpRange, latestTimestamp]);

  const pumpChartData = useMemo(() => {
    if (!sensor || !pumpConnected) {
      return {
        rolling: null,
        points: [] as ReturnType<typeof getRollingPumpWindow>['points'],
        segments: [] as ReturnType<typeof buildPumpRunSegments>,
        chartRows: [] as ReturnType<typeof pumpRunSegmentsToChartRows>,
        medianRows: [] as ReturnType<typeof dailyMediansToChartRows>,
        summary: { currentWaterLevel: null, pumpRuns: 0, maxDrawdown: 0, avgDrawdownRate: 0, runsWithDuration: 0 },
        xDomain: [0, 0] as [number, number],
        rangeLabel: pumpDrawdownRangeLabel(pumpRange),
        hours: pumpDrawdownRangeHours(pumpRange),
      };
    }

    const rolling = getRollingPumpWindow(sensor, pumpRange);
    const points = rolling.points;
    const segments = buildPumpRunSegments(segmentIntoPumpEvents(points));
    const chartRows = pumpWindowChartRows(points, segments);
    const summary = summarize24h(points);
    // 1-month / 3-month views plot the daily median depth; per-run dots would be unreadable.
    const medianRows = isLongPumpRange(pumpRange)
      ? dailyMediansToChartRows(computeDailyMedianDepths(points, rolling.sinceMs))
      : [];

    return {
      rolling,
      points,
      segments,
      chartRows,
      medianRows,
      summary,
      xDomain: [rolling.sinceMs, rolling.anchorMs] as [number, number],
      rangeLabel: pumpDrawdownRangeLabel(pumpRange),
      hours: rolling.hours,
    };
  }, [sensor, pumpConnected, pumpRange]);

  if (!sensor) return null;

  const risk = getDepthRiskLevel(sensor.depth);
  const {
    points: points24h,
    segments: pumpSegments24h,
    chartRows: chartRows24h,
    medianRows: pumpMedianRows,
    summary: summary24h,
    xDomain: pumpChartXDomain,
    rangeLabel: pumpRangeLabel,
    rolling: rollingPump,
  } = pumpChartData;
  const hasReadingsInWindow = points24h.length > 0;
  const currentLevelDisplay =
    summary24h.currentWaterLevel !== null ? summary24h.currentWaterLevel : sensor.depth;
  const longPumpRange = isLongPumpRange(pumpRange);
  const pumpRangeSpan = pumpDrawdownRangeSpan(pumpRange);
  const hasPumpChartData = longPumpRange
    ? pumpMedianRows.length > 0
    : chartRows24h.some((r) => r.depth !== null);
  const hasNonPumpChartData = nonPumpMedianRows.length > 0;
  const lastSyncLabel = formatLastSyncDate(sensor);
  const validationNotes = sensor.validationFlags ?? [];
  const windowEndLabel = rollingPump
    ? new Date(rollingPump.anchorMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '—';
  const windowStartLabel = rollingPump
    ? new Date(rollingPump.sinceMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '—';
  const handleDownloadHistory = async () => {
    const history = await fullHistoryForExport(sensor);
    const rows =
      history.length > 0
        ? sensorHistoryPointsToCsvRows([...history].reverse())
        : sensorsDashboardExportRows([sensor]);

    downloadDataAsCsv(`${sensor.deviceId}-history.csv`, rows);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-foreground/30 backdrop-blur-sm z-50"
          />

          <div className="fixed inset-0 z-50 flex items-center justify-end px-4 py-6 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="w-full max-w-3xl bg-card rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] pointer-events-auto"
            >
              <div className="gradient-header p-5 text-white">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-lg bg-white/20 backdrop-blur-sm flex items-center justify-center">
                      <Signal className="w-6 h-6" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold">{sensor.deviceId}</h2>
                      <div className="flex items-center gap-2 text-sm text-white/80">
                        <MapPin className="w-3 h-3" />
                        <span>{sensor.district}</span>
                        {!pumpConnected && (
                          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] uppercase tracking-wide">
                            Non-pump
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={onClose}
                    className="text-white hover:bg-white/20"
                  >
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              <div className="p-5 space-y-5 overflow-y-auto" style={{ maxHeight: 'calc(92vh - 120px)' }}>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="jal-card text-center">
                    <Activity
                      className={cn(
                        'w-5 h-5 mx-auto mb-2',
                        sensor.status === 'active' ? 'text-depth-safe' : 'text-muted-foreground'
                      )}
                    />
                    <p className="text-xs text-muted-foreground mb-1">Status</p>
                    <p
                      className={cn(
                        'font-semibold text-sm',
                        sensor.status === 'active' ? 'text-depth-safe' : 'text-muted-foreground'
                      )}
                    >
                      {deviceStatusLabel(sensor.status)}
                    </p>
                  </div>

                  <div className="jal-card text-center">
                    <Thermometer className="w-5 h-5 mx-auto mb-2 text-accent" />
                    <p className="text-xs text-muted-foreground mb-1">Current Depth</p>
                    <p className={cn('font-bold text-lg', getRiskTextColorClass(risk))}>
                      {sensor.depth}m
                    </p>
                  </div>

                  <div className="jal-card text-center">
                    <Clock className="w-5 h-5 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-xs text-muted-foreground mb-1">Last sync</p>
                    <p className="font-semibold text-sm text-foreground">{lastSyncLabel}</p>
                  </div>

                  <div className="jal-card text-center">
                    <div
                      className={cn(
                        'w-5 h-5 mx-auto mb-2 rounded-full',
                        getRiskColorClass(risk)
                      )}
                    />
                    <p className="text-xs text-muted-foreground mb-1">Risk Level</p>
                    <p className={cn('font-semibold text-sm capitalize', getRiskTextColorClass(risk))}>
                      {risk}
                    </p>
                  </div>
                </div>

                <div className="jal-card">
                  <h3 className="font-semibold text-sm text-foreground mb-3 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-accent" />
                    Location Details
                  </h3>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-xs text-muted-foreground">Village</p>
                      <p className="font-medium">{locationDetails?.villageCity ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Taluka</p>
                      <p className="font-medium">{locationDetails?.taluka ?? '—'}</p>
                    </div>
                  </div>
                </div>

                <div className="jal-card">
                  <h3 className="font-semibold text-sm text-foreground mb-3 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-accent" />
                    Alerts
                  </h3>
                  {alertsLoading ? (
                    <p className="text-sm text-muted-foreground">Loading…</p>
                  ) : wellAlerts.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No alerts logged for this well.</p>
                  ) : (
                    <div className="space-y-2">
                      {wellAlerts.map((alert, idx) => (
                        <div
                          key={`${alert.alertCode}-${alert.triggeredAt}-${idx}`}
                          className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-sm"
                        >
                          <div>
                            <p className="font-medium text-foreground">{alert.alertName || alert.alertCode}</p>
                            <p className="text-xs text-muted-foreground">
                              {alert.triggerValue} · {new Date(alert.triggeredAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'badge-squared text-white shrink-0',
                              alert.status === 'active' ? 'bg-depth-warning' : 'bg-muted-foreground'
                            )}
                          >
                            {alert.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {pumpConnected ? (
                  <div className="jal-card">
                    <div className="mb-4 space-y-3">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                        <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-accent" />
                          Pump Draw Down and Depth Trend
                        </h3>
                        <span className="text-[11px] text-muted-foreground leading-snug max-w-md text-left">
                          {longPumpRange
                            ? `${pumpRangeLabel} depth trend: daily median depth while the pump ran. Pump runs below cover the whole window.`
                            : `${pumpRangeLabel} pump drawdown: every reading, with green dots at pump start and red dots at pump stop.`}{' '}
                          Window: {windowStartLabel} → {windowEndLabel} ({pumpRangeSpan}).
                        </span>
                      </div>
                      <Select
                        value={pumpRange}
                        onValueChange={(value) => setPumpRange(value as PumpDrawdownRangePreset)}
                      >
                        <SelectTrigger className="h-9 max-w-sm rounded-lg">
                          <SelectValue placeholder="Select range" />
                        </SelectTrigger>
                        <SelectContent className="z-[70]">
                          <SelectItem value="1m">Depth Trend (Last 1 Month)</SelectItem>
                          <SelectItem value="3m">Depth Trend (Last 3 Months)</SelectItem>
                          <SelectItem value="24h">24 Hours Pump Draw Down (Last 24 Hours)</SelectItem>
                          <SelectItem value="48h">48 Hours Pump Draw Down (Last 48 Hours)</SelectItem>
                        </SelectContent>
                      </Select>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Current depth</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {currentLevelDisplay}m
                            {!hasReadingsInWindow && (
                              <span className="block text-[10px] font-normal text-muted-foreground normal-case">
                                No samples in {pumpRangeSpan}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Pump runs</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">{summary24h.pumpRuns}</p>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Max drawdown</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {summary24h.pumpRuns ? `${summary24h.maxDrawdown.toFixed(2)}m` : '—'}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Avg drawdown rate</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {summary24h.runsWithDuration > 0
                              ? `${summary24h.avgDrawdownRate.toFixed(3)} m/min`
                              : '—'}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="w-full">
                      {hasPumpChartData && longPumpRange ? (
                        <DailyMedianDepthChart rows={pumpMedianRows} />
                      ) : hasPumpChartData ? (
                        <PumpDrawdownChart
                          rows={chartRows24h}
                          segments={pumpSegments24h}
                          xDomainMs={pumpChartXDomain}
                        />
                      ) : (
                        <div className="flex h-full min-h-[14rem] items-center justify-center rounded-lg border border-dashed border-border bg-muted/10 px-4 text-center text-sm text-muted-foreground">
                          No depth readings in the last {pumpRangeSpan}. Data appears only while the pump is powered on.
                        </div>
                      )}
                    </div>
                    <div className={cn('mt-4', longPumpRange && 'max-h-72 overflow-y-auto')}>
                      <PumpRunSummaryTable segments={pumpSegments24h} />
                    </div>
                  </div>
                ) : (
                  <div className="jal-card">
                    <div className="mb-4 space-y-3">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                        <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-accent" />
                          Groundwater Level Trend
                        </h3>
                        <span className="text-[11px] text-muted-foreground leading-snug max-w-md text-left">
                          Daily median depth for this non-pump installation. Select 7 days, 1 month, or 3 months.
                        </span>
                      </div>
                      <Select
                        value={nonPumpRange}
                        onValueChange={(value) => setNonPumpRange(value as NonPumpRangePreset)}
                      >
                        <SelectTrigger className="h-9 max-w-xs rounded-lg">
                          <SelectValue placeholder="Select range" />
                        </SelectTrigger>
                        <SelectContent className="z-[70]">
                          <SelectItem value="week">Last 7 days</SelectItem>
                          <SelectItem value="month">Last 1 month</SelectItem>
                          <SelectItem value="months3">Last 3 months</SelectItem>
                        </SelectContent>
                      </Select>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Current depth</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {nonPumpDepthSummary ? `${nonPumpDepthSummary.currentDepth.toFixed(2)}m` : `${sensor.depth}m`}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Min depth</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {nonPumpDepthSummary ? `${nonPumpDepthSummary.minDepth.toFixed(2)}m` : '—'}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Max depth</p>
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {nonPumpDepthSummary ? `${nonPumpDepthSummary.maxDepth.toFixed(2)}m` : '—'}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="w-full">
                      {hasNonPumpChartData ? (
                        <DailyMedianDepthChart rows={nonPumpMedianRows} />
                      ) : (
                        <div className="flex h-full min-h-[14rem] items-center justify-center rounded-lg border border-dashed border-border bg-muted/10 px-4 text-center text-sm text-muted-foreground">
                          No timestamped readings for the selected range yet.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="jal-card">
                  <h3 className="font-semibold text-sm text-foreground mb-3">Sensor Metadata</h3>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="text-xs text-muted-foreground">Device ID</p>
                      <p className="font-mono text-foreground">{sensor.deviceId}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Installation type</p>
                      <p className="text-foreground">{pumpConnected ? 'Pump-connected' : 'Non-pump (electrical)'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Collected Date</p>
                      <p className="text-foreground">{sensor.collectedDate}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Accuracy</p>
                      <p className="text-foreground">±0.05m</p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col md:flex-row gap-3">
                  <Button variant="outline" className="flex-1 gap-2" onClick={handleDownloadHistory}>
                    <Download className="w-4 h-4" />
                    Download CSV
                  </Button>
                  <Button
                    className="flex-1 bg-accent hover:bg-accent/90"
                    onClick={() => onViewHistory?.(sensor)}
                  >
                    View History
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
