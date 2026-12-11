import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavBar } from '@/components/NavBar';
import { KPICards } from '@/components/KPICards';
import { AlertsStrip } from '@/components/AlertsStrip';
import { GroundwaterMap } from '@/components/GroundwaterMap';
import { DistrictPanel } from '@/components/DistrictPanel';
import { SensorDetailModal } from '@/components/SensorDetailModal';
import { Footer } from '@/components/Footer';
import { useGroundwaterData } from '@/hooks/useGroundwaterData';
import { useSurveyWells } from '@/hooks/useSurveyWells';
import { usePortableDevices } from '@/hooks/usePortableDevices';
import {
  SensorReading,
  District,
  Alert,
  sensorsDashboardExportRows,
  isPumpConnectedDevice,
  getDepthRiskLevel,
  getRiskTextColorClass,
  describeWaterLevelChange,
} from '@/lib/data';
import { SurveyWellPoint } from '@/lib/surveyData';
import { downloadDataAsCsv } from '@/lib/csv';
import { SensorHistoryModal } from '@/components/SensorHistoryModal';
import { SurveyWellDetailModal } from '@/components/SurveyWellDetailModal';
import { SurveyHistoryModal } from '@/components/SurveyHistoryModal';
import { SurveySnapshotCards } from '@/components/SurveySnapshotCards';
import { motion } from 'framer-motion';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { deviceStatusLabel } from '@/lib/deviceStatusLabel';

const LOCATION_ALL_KEY = 'all-locations';
const WELL_ALL_KEY = 'all-wells';

/**
 * Test units (device_master.is_test: fixed sensors used for testing) in the device dropdown's Fixed
 * group and in Well Insights, for checking reading accuracy. They are never part of the KPIs,
 * district stats, alerts or map. Hidden since the 2026-12-04 review (Test/Test2/TestNew are being
 * retired); set back to true to show them again — their data is not deleted.
 */
const SHOW_TEST_DEVICES = false;

/** Heading that separates the fixed-device and portable-device parts of the dashboard. */
function DeviceSectionHeading({ kind, title, note }: { kind: 'fixed' | 'portable'; title: string; note: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-2">
      <span
        className={`text-xs font-bold uppercase tracking-wider ${kind === 'fixed' ? 'text-teal-700' : 'text-violet-700'}`}
      >
        {kind === 'fixed' ? '● ' : '◆ '}
        {title}
      </span>
      <span className="text-xs text-muted-foreground">{note}</span>
    </div>
  );
}
const Index = () => {
  const {
    sensors,
    testSensors: allTestSensors,
    districts,
    alerts,
    kpiStats,
    isLoading,
    isLive,
    lastUpdated,
    availableLocations,
    setIsLive,
    refreshData,
  } = useGroundwaterData();
  const { surveyWells, snapshot: surveySnapshot, allReadings: surveyReadings, isLoading: isSurveyLoading } = useSurveyWells();
  const portableDeviceIds = usePortableDevices();
  const testSensors = useMemo(() => (SHOW_TEST_DEVICES ? allTestSensors : []), [allTestSensors]);
  const testDeviceIds = useMemo(
    () => testSensors.map((s) => s.deviceId).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [testSensors],
  );

  const [selectedDistrict, setSelectedDistrict] = useState<District | null>(null);
  const [selectedSensor, setSelectedSensor] = useState<SensorReading | null>(null);
  const [isDistrictPanelOpen, setIsDistrictPanelOpen] = useState(false);
  const [isSensorModalOpen, setIsSensorModalOpen] = useState(false);
  const [historySensor, setHistorySensor] = useState<SensorReading | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [selectedSurveyWell, setSelectedSurveyWell] = useState<SurveyWellPoint | null>(null);
  const [isSurveyWellModalOpen, setIsSurveyWellModalOpen] = useState(false);
  const [surveyHistoryWell, setSurveyHistoryWell] = useState<SurveyWellPoint | null>(null);
  const [isSurveyHistoryOpen, setIsSurveyHistoryOpen] = useState(false);
  const [selectedDistrictName, setSelectedDistrictName] = useState<string>(LOCATION_ALL_KEY);
  const [selectedWell, setSelectedWell] = useState<string>(WELL_ALL_KEY);
  const mapSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selectedDistrictName === LOCATION_ALL_KEY) return;
    if (!availableLocations.includes(selectedDistrictName)) setSelectedDistrictName(LOCATION_ALL_KEY);
  }, [availableLocations, selectedDistrictName]);

  useEffect(() => {
    if (selectedWell === WELL_ALL_KEY) return;
    const sensor = [...sensors, ...testSensors].find((item) => item.deviceId === selectedWell);
    if (!sensor) return;
    setSelectedSensor(sensor);
    setIsSensorModalOpen(true);
  }, [sensors, testSensors, selectedWell]);

  const handleSensorClick = (sensor: SensorReading) => {
    setSelectedSensor(sensor);
    setIsSensorModalOpen(true);
  };

  const handleViewHistory = useCallback((sensor: SensorReading) => {
    setHistorySensor(sensor);
    setIsHistoryOpen(true);
  }, []);

  const handleSurveyWellClick = (well: SurveyWellPoint) => {
    setSelectedSurveyWell(well);
    setIsSurveyWellModalOpen(true);
  };

  const handleViewSurveyHistory = useCallback((well: SurveyWellPoint) => {
    setSurveyHistoryWell(well);
    setIsSurveyHistoryOpen(true);
  }, []);

  const handleDistrictClick = (district: District) => {
    setSelectedDistrict(district);
    setIsDistrictPanelOpen(true);
  };

  const locationLabel = selectedDistrictName === LOCATION_ALL_KEY ? 'All Districts' : selectedDistrictName;

  const handleAlertClick = (alert: Alert) => {
    if (alert.surveyWellId) {
      const well = surveyWells.find((w) => w.wellId === alert.surveyWellId);
      if (well) handleSurveyWellClick(well);
      return;
    }
    // Find the district associated with the alert
    const district = districts.find(d => d.name === alert.district);
    if (district) {
      setSelectedDistrictName(alert.district);
      handleDistrictClick(district);
    }
  };

  const locationFilter = selectedDistrictName === LOCATION_ALL_KEY ? null : selectedDistrictName;
  const wellFilter = selectedWell === WELL_ALL_KEY ? null : selectedWell;
  const selectedTestDevice = wellFilter && testDeviceIds.includes(wellFilter) ? wellFilter : null;
  const filteredSensors = useMemo(() => {
    // A test unit is shown on its own (table row, depth trend) and is never part of any stat.
    if (selectedTestDevice) return testSensors.filter((sensor) => sensor.deviceId === selectedTestDevice);
    return sensors.filter((sensor) => {
      const matchesLocation = locationFilter ? sensor.district === locationFilter : true;
      const matchesWell = wellFilter ? sensor.deviceId === wellFilter : true;
      return matchesLocation && matchesWell;
    });
  }, [sensors, testSensors, selectedTestDevice, locationFilter, wellFilter]);

  const filteredDistricts = useMemo(() => {
    if (!locationFilter) return districts;
    return districts.filter((district) => district.name === locationFilter);
  }, [districts, locationFilter]);

  // The device dropdown holds both kinds: a fixed device filters the live-sensor sections, a portable
  // device filters the survey sections (readings it took, and the wells it measured).
  const selectedPortableDevice = wellFilter && portableDeviceIds.includes(wellFilter) ? wellFilter : null;
  const selectedFixedDevice = wellFilter && !selectedPortableDevice && !selectedTestDevice ? wellFilter : null;

  // Every stored survey reading (all surveys), newest first — not just each well's latest.
  const surveyRows = useMemo(() => {
    if (selectedFixedDevice || selectedTestDevice) return [];
    return surveyReadings.filter(
      (r) =>
        (!locationFilter || r.district === locationFilter) &&
        (!selectedPortableDevice || r.portableDeviceId === selectedPortableDevice),
    );
  }, [surveyReadings, locationFilter, selectedPortableDevice, selectedFixedDevice, selectedTestDevice]);

  const filteredSurveyWells = useMemo(() => {
    if (selectedFixedDevice || selectedTestDevice) return [];
    const wellIdsForDevice = selectedPortableDevice ? new Set(surveyRows.map((r) => r.wellId)) : null;
    return surveyWells.filter(
      (well) =>
        (!locationFilter || well.district === locationFilter) &&
        (!wellIdsForDevice || wellIdsForDevice.has(well.wellId)),
    );
  }, [surveyWells, locationFilter, selectedPortableDevice, selectedFixedDevice, selectedTestDevice, surveyRows]);

  // Survey alerts: only one kind — Critical Water Level, depth to water > 20 m at a well's latest survey reading.
  const surveyAlerts = useMemo<Alert[]>(() => {
    return filteredSurveyWells
      .filter((well) => well.lastDepthMeters != null && well.lastDepthMeters > 20)
      .sort((a, b) => (b.lastDepthMeters ?? 0) - (a.lastDepthMeters ?? 0))
      .map((well) => ({
        id: `survey-critical-${well.wellId}`,
        type: 'survey_critical_depth' as const,
        district: well.district,
        label: well.wellName,
        surveyWellId: well.wellId,
        message: `Water level at ${well.lastDepthMeters!.toFixed(1)} m - Critical`,
        severity: 'critical' as const,
        timestamp: well.lastSurveyedOn ?? new Date().toISOString(),
      }));
  }, [filteredSurveyWells]);

  const filteredAlerts = useMemo(() => {
    const sensorAlerts = locationFilter ? alerts.filter((alert) => alert.district === locationFilter) : alerts;
    return [...sensorAlerts, ...surveyAlerts];
  }, [alerts, locationFilter, surveyAlerts]);

  const openSurveyWell = (wellId: string) => {
    const well = surveyWells.find((w) => w.wellId === wellId);
    if (well) handleSurveyWellClick(well);
  };

  const handleViewAllSensors = useCallback(() => {
    setSelectedDistrictName(LOCATION_ALL_KEY);
    setSelectedWell(WELL_ALL_KEY);
    setSelectedDistrict(null);
    setIsDistrictPanelOpen(false);
    mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  // Well Insights lists the fixed devices plus the test units (tagged TEST). Test units are added only
  // here, not to filteredSensors, so they stay out of the stats, depth trend and map.
  const insightSensors = useMemo(() => {
    if (wellFilter) return filteredSensors;
    const tests = locationFilter ? testSensors.filter((s) => s.district === locationFilter) : testSensors;
    return [...filteredSensors, ...tests];
  }, [filteredSensors, testSensors, wellFilter, locationFilter]);

  const wellRows = useMemo(() => {
    return insightSensors.map((sensor) => ({
      well: sensor.deviceId,
      village: sensor.village,
      district: sensor.district,
      health: sensor.depth > 20 ? 'Critical' : sensor.depth > 10 ? 'Stressed' : 'Healthy',
      trend: `${sensor.depth.toFixed(1)}m`,
      waterLeft: `${Math.max(1, Math.round(30 - sensor.depth))} days`,
      device: deviceStatusLabel(sensor.status, 'Inactive'),
    }));
  }, [insightSensors]);

  // Build time-series chart data: last 14 unique dates, one value per sensor
  const depthTrendData = useMemo(() => {
    const dateSet = new Set<string>();
    filteredSensors.forEach((s) => {
      s.history.forEach((p) => { if (p.collectedDate) dateSet.add(p.collectedDate); });
    });
    const dates = Array.from(dateSet).sort().slice(-14);
    const displaySensors = filteredSensors;
    return dates.map((date) => {
      const row: Record<string, string | number> = { date };
      displaySensors.forEach((s) => {
        const pts = s.history.filter((p) => p.collectedDate === date);
        if (pts.length) {
          const depths = pts.map((p) => p.depth);
          if (isPumpConnectedDevice(s)) {
            row[s.deviceId] = Math.round((depths.reduce((sum, p) => sum + p, 0) / depths.length) * 10) / 10;
          } else {
            const sorted = [...depths].sort((a, b) => a - b);
            const mid = Math.floor(sorted.length / 2);
            const median =
              sorted.length % 2 === 1
                ? sorted[mid]!
                : (sorted[mid - 1]! + sorted[mid]!) / 2;
            row[s.deviceId] = Math.round(median * 10) / 10;
          }
        }
      });
      return row;
    });
  }, [filteredSensors]);
  // Days with a value per device: a device with a single day can't draw a line, so it gets a dot.
  const depthTrendPointCount = useMemo(() => {
    const counts = new Map<string, number>();
    depthTrendData.forEach((row) =>
      Object.keys(row).forEach((key) => {
        if (key !== 'date') counts.set(key, (counts.get(key) ?? 0) + 1);
      }),
    );
    return counts;
  }, [depthTrendData]);
  const depthTrendMax = useMemo(() => {
    const depths = depthTrendData.flatMap((row) =>
      Object.entries(row)
        .filter(([key, value]) => key !== 'date' && typeof value === 'number' && Number.isFinite(value))
        .map(([, value]) => value as number),
    );
    return depths.length ? Math.max(...depths) : 16;
  }, [depthTrendData]);
  const depthTrendUpperBound = Math.max(16, Math.ceil(depthTrendMax / 2) * 2);
  const depthTrendTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let value = 0; value <= depthTrendUpperBound; value += 2) ticks.push(value);
    if (ticks.length === 0) ticks.push(2, depthTrendUpperBound);
    return ticks;
  }, [depthTrendUpperBound]);

  const chartColors = ['#0f766e', '#0ea5e9', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#6366f1', '#ec4899', '#84cc16', '#f97316'];

  const handleExportAllSensors = useCallback(() => {
    if (!filteredSensors.length) return;

    downloadDataAsCsv('jalyantra-sensor-readings.csv', sensorsDashboardExportRows(filteredSensors));
  }, [filteredSensors]);

  return (
    <>
      <div className="h-[32px] w-full bg-background" aria-hidden="true" />
      <div className="min-h-screen bg-background">
        {/* Navigation Bar */}
        <NavBar
          selectedDistrict={selectedDistrictName}
          selectedWell={selectedWell}
          districtOptions={availableLocations}
          wellOptions={[
            ...Array.from(new Set(sensors.map((s) => s.deviceId))).sort((a, b) =>
              a.localeCompare(b, undefined, { numeric: true }),
            ),
            ...testDeviceIds,
          ]}
          portableWellOptions={portableDeviceIds}
          isLive={isLive}
          lastUpdated={lastUpdated}
          onLocationChange={setSelectedDistrictName}
          onWellChange={setSelectedWell}
          onLiveToggle={setIsLive}
          onRefresh={refreshData}
          onExport={handleExportAllSensors}
          activeSensors={kpiStats?.activeSensors ?? 0}
        />

      {/* Main Content */}
      <main className="container mx-auto px-4 pt-24 pb-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Header */}
          <div className="mb-6">
            <div className="flex items-center gap-3 mb-1">
              <h1 className="text-xl md:text-2xl font-bold text-foreground tracking-tight">
                Groundwater Monitoring Dashboard
              </h1>
              <span className="badge-squared bg-accent text-accent-foreground text-[10px]">
                BETA
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Real-time IoT sensor analytics for <span className="font-semibold text-foreground">{locationLabel}</span>
            </p>
          </div>

          {/* KPI Cards */}
          <DeviceSectionHeading
            kind="fixed"
            title="Fixed devices"
            note="Installed sensors sending live readings"
          />
          <KPICards stats={kpiStats} isLoading={isLoading} />

          {/* Latest Survey Snapshot — most recently completed portable survey */}
          <DeviceSectionHeading
            kind="portable"
            title="Portable devices"
            note="Handheld units used for periodic well surveys"
          />
          <SurveySnapshotCards snapshot={surveySnapshot} isLoading={isSurveyLoading} />

          {/* Alerts Strip */}
          <AlertsStrip 
            alerts={filteredAlerts} 
            onAlertClick={handleAlertClick}
          />

          {/* Main Map Section */}
          <div ref={mapSectionRef} className="jal-card-elevated overflow-visible">
            <div className="p-4 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide">Interactive Sensor Map</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Click markers for readings • Zoom to expand clusters
                </p>
              </div>
              <div className="text-[10px] text-muted-foreground font-mono uppercase tracking-wider">
                <span className="text-teal-700">● Fixed</span> · <span className="text-violet-700">◆ Portable</span>
              </div>
            </div>
        <div className="overflow-hidden">
          <GroundwaterMap
            sensors={selectedTestDevice ? [] : filteredSensors}
            districts={filteredDistricts}
            surveyWells={filteredSurveyWells}
            onSensorClick={handleSensorClick}
            onDistrictClick={handleDistrictClick}
            onSurveyWellClick={handleSurveyWellClick}
            zoomTarget={selectedDistrict ? { lat: selectedDistrict.lat, long: selectedDistrict.long } : null}
          />
        </div>
        </div>

      {/* Depth Trends Chart */}
      <div className="jal-card">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide">Depth Trends</h2>
            <p className="text-xs text-muted-foreground mt-0.5">Groundwater depth over time — fixed devices, last 14 days</p>
          </div>
        </div>
        {depthTrendData.length > 0 ? (
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={depthTrendData} margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
                  <XAxis
                    dataKey="date"
                tick={{ fontSize: 10, fill: '#94a3b8' }}
                tickFormatter={(v: string) => v.slice(5)}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    width={46}
                    domain={[0, depthTrendUpperBound]}
                    ticks={depthTrendTicks}
                    tickFormatter={(v: number) => `${v}m`}
                  />
                  <Tooltip
                    formatter={(value: number, name: string) => [`${value}m`, name]}
                    labelFormatter={(label: string) => `Date: ${label}`}
                  />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {filteredSensors.map((s, i) => (
                <Line
                  key={s.deviceId}
                  type="monotone"
                  dataKey={s.deviceId}
                  stroke={chartColors[i % chartColors.length]}
                  strokeWidth={2}
                  dot={(depthTrendPointCount.get(s.deviceId) ?? 0) <= 1 ? { r: 4, strokeWidth: 2 } : false}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-[260px] items-center justify-center text-sm text-muted-foreground">
            {selectedPortableDevice
              ? 'Portable devices take survey readings, not a live series — see Portable Device Readings below.'
              : 'No historical data available for the current selection.'}
          </div>
        )}
      </div>

      <div className="jal-card overflow-x-auto">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide">Well Insights for Fixed Devices</h2>
          <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
            Click a well in the dropdown or map for details
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="professional-table">
            <thead>
              <tr>
                <th>Well Tag/Name</th>
                <th className="text-center">Village</th>
                <th className="text-center">District</th>
                <th className="text-center">Health</th>
                <th className="text-center">Trend</th>
                <th className="text-center">Water Left</th>
                <th className="text-center">Device</th>
              </tr>
            </thead>
            <tbody>
              {wellRows.map((row) => (
                <tr
                  key={row.well}
                  onClick={() => {
                    const sensor = insightSensors.find((item) => item.deviceId === row.well) ?? null;
                    if (!sensor) return;
                    setSelectedSensor(sensor);
                    setIsSensorModalOpen(true);
                  }}
                  className="cursor-pointer"
                >
                  <td className="font-medium text-foreground">
                    {row.well}
                  </td>
                  <td className="text-center text-muted-foreground">{row.village}</td>
                  <td className="text-center text-muted-foreground">{row.district}</td>
                  <td className="text-center">{row.health}</td>
                  <td className="text-center font-mono">{row.trend}</td>
                  <td className="text-center font-mono">{row.waterLeft}</td>
                  <td className="text-center">{row.device}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {wellRows.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {selectedPortableDevice
                ? `${selectedPortableDevice} is a portable device — its readings are in Portable Device Readings below.`
                : 'No fixed devices for the current selection.'}
            </p>
          )}
        </div>
      </div>

      <div className="jal-card overflow-x-auto">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide">District Overview</h2>
          <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
            Click row for details
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="professional-table">
            <thead>
              <tr>
                <th>District</th>
                <th className="text-center">Avg Depth</th>
                <th className="text-center">Sensors</th>
                <th className="text-center">30-Day Water Level Change</th>
                <th className="text-center">30-Day Trend</th>
                <th className="text-center">Critical Wells</th>
                <th className="text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredDistricts.slice(0, 8).map((district) => (
                <tr
                  key={district.name}
                  onClick={() => handleDistrictClick(district)}
                  className="cursor-pointer"
                >
                  <td className="font-medium text-foreground">{district.name}</td>
                  <td className="text-center">
                    <span
                      className={`font-bold font-mono ${
                        district.riskLevel === 'critical'
                          ? 'text-depth-critical'
                          : district.riskLevel === 'warning'
                            ? 'text-depth-warning'
                            : district.riskLevel === 'moderate'
                              ? 'text-depth-moderate'
                              : 'text-depth-safe'
                      }`}
                    >
                      {district.avgDepth}m
                    </span>
                  </td>
                  <td className="text-center text-muted-foreground font-mono">
                    {district.sensorCount}
                  </td>
                  {(() => {
                    // Water-level change: depth going down means the water came up (improving).
                    const { waterLevelChange, trend } = describeWaterLevelChange(district.change30Days);
                    const hasTrend = (district.change30DaysWellCount ?? 0) > 0;
                    const colorClass = !hasTrend
                      ? 'text-muted-foreground'
                      : trend === 'rising' ? 'text-depth-safe' : trend === 'falling' ? 'text-depth-critical' : 'text-muted-foreground';
                    return (
                      <>
                        <td className={`text-center font-mono ${colorClass}`}>
                          {hasTrend ? `${waterLevelChange > 0 ? '+' : ''}${waterLevelChange.toFixed(1)}m` : '—'}
                        </td>
                        <td className={`text-center font-mono ${colorClass}`}>
                          {!hasTrend ? 'No trend yet' : trend === 'rising' ? '↑ Rising' : trend === 'falling' ? '↓ Falling' : 'Stable'}
                        </td>
                      </>
                    );
                  })()}
                  <td className="text-center font-mono">{district.criticalPercentage}%</td>
                  <td className="text-center">
                    <button
                      className="text-teal-600 font-semibold uppercase text-xs"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleDistrictClick(district);
                      }}
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="jal-card overflow-x-auto">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide">Portable Device Readings</h2>
          <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
            {selectedPortableDevice ?? 'All surveys'} · {surveyRows.length} reading{surveyRows.length === 1 ? '' : 's'}
          </span>
        </div>
        {surveyRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="professional-table">
              <thead>
                <tr>
                  <th>Well Name</th>
                  <th className="text-center">Village</th>
                  <th className="text-center">District</th>
                  <th className="text-center">Depth to Water</th>
                  <th className="text-center">Survey Date</th>
                  <th className="text-center">Survey Name</th>
                  <th className="text-center">Surveyor</th>
                  <th className="text-center">Device</th>
                  <th className="text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {surveyRows.map((row) => {
                  const risk = row.depthMeters != null ? getDepthRiskLevel(row.depthMeters) : null;
                  return (
                    <tr key={row.id} onClick={() => openSurveyWell(row.wellId)} className="cursor-pointer">
                      <td className="font-medium text-foreground">
                        {/* Internal well IDs (e.g. WEL-DEMO0001) are not shown publicly; the name is enough. */}
                        {row.wellName}
                      </td>
                      <td className="text-center text-muted-foreground">{row.village}</td>
                      <td className="text-center text-muted-foreground">{row.district}</td>
                      <td className="text-center">
                        <span className={`font-bold font-mono ${risk ? getRiskTextColorClass(risk) : 'text-muted-foreground'}`}>
                          {row.depthMeters != null ? `${row.depthMeters.toFixed(2)}m` : '—'}
                        </span>
                      </td>
                      <td className="text-center font-mono">
                        {new Date(row.readingTimestamp).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                      </td>
                      <td className="text-center text-muted-foreground">{row.surveyName}</td>
                      <td className="text-center text-muted-foreground">{row.surveyorName ?? '—'}</td>
                      <td className="text-center text-muted-foreground whitespace-nowrap">
                        {row.portableDeviceId ?? '—'}
                      </td>
                      <td className="text-center">
                        <button
                          className="text-teal-600 font-semibold uppercase text-xs"
                          onClick={(event) => {
                            event.stopPropagation();
                            openSurveyWell(row.wellId);
                          }}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {selectedTestDevice
              ? `${selectedTestDevice} is a fixed test device — its readings are in Well Insights and Depth Trends above.`
              : selectedFixedDevice
              ? `${selectedFixedDevice} is a fixed device — choose a portable device or All Devices to see survey readings.`
              : 'No survey readings for the current selection.'}
          </p>
        )}
      </div>
    </motion.div>
  </main>

      <Footer />

      <DistrictPanel
        district={selectedDistrict}
        isOpen={isDistrictPanelOpen}
        onClose={() => setIsDistrictPanelOpen(false)}
        onViewAllSensors={handleViewAllSensors}
      />

      <SensorDetailModal
        sensor={selectedSensor}
        isOpen={isSensorModalOpen}
        onClose={() => setIsSensorModalOpen(false)}
        onViewHistory={() => {
          if (!selectedSensor) return;
          handleViewHistory(selectedSensor);
        }}
      />
      <SensorHistoryModal
        sensor={historySensor}
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
      />

      <SurveyWellDetailModal
        well={selectedSurveyWell}
        isOpen={isSurveyWellModalOpen}
        onClose={() => setIsSurveyWellModalOpen(false)}
        onViewHistory={handleViewSurveyHistory}
      />
      <SurveyHistoryModal
        well={surveyHistoryWell}
        isOpen={isSurveyHistoryOpen}
        onClose={() => setIsSurveyHistoryOpen(false)}
      />
    </div>
    </>
  );
};

export default Index;
