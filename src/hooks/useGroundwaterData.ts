import { useCallback, useEffect, useMemo, useState } from 'react';
import { get, onValue, ref } from 'firebase/database';
import {
  Alert,
  District,
  KPIStats,
  SensorReading,
  SensorHistoryPoint,
  FirebaseDeviceBatch,
  FirebaseReadings,
  FirebaseDevicesTree,
  transformFirebaseReadings,
  mergeReadingsWithDeviceRegistry,
  calculateDistrictStats,
  generateAlerts,
  calculateKPIStats,
} from '@/lib/data';
import { database } from '@/lib/firebaseClient';
import {
  DEVICES_PATH,
  dashboardWindowStartMs,
  fetchDashboardReadings,
  fetchReadingDeviceIds,
  latestReadingQuery,
  readingsSinceQuery,
} from '@/lib/firebaseReadings';
import { fetchAllDeviceMasterData, type DeviceMasterData } from '@/lib/siteAdmin';
import { supabase } from '@/lib/supabaseClient';
import { DEVICE_ONLINE_MAX_AGE_MS } from '../../supabase/functions/_shared/sensorLogic';
import { saveDashboardCache, loadDashboardCache, isCacheValid, DASHBOARD_CACHE_VERSION } from '@/lib/dashboardCache';

const SUPABASE_DASHBOARD_RAW_LIMIT = 5000;

type RawSensorDataRow = {
  id: string;
  device_id: string;
  well_id: string | null;
  depth_meters: number;
  timestamp: string;
  uptime: number | null;
  online_since: string | null;
};

type DeviceMasterRow = {
  device_id: string;
  well_id: string | null;
  device_type?: 'fixed' | 'portable' | null;
  is_test?: boolean | null;
  status?: 'Active' | 'Inactive' | null;
};

type WellMasterRow = {
  well_id: string;
  location_id: string | null;
  well_name: string | null;
};

type LocationMasterRow = {
  location_id: string;
  village_city: string | null;
  district: string | null;
  latitude: number | null;
  longitude: number | null;
};

function applyDeviceMasterFlags(
  sensors: SensorReading[],
  masterById: Map<string, DeviceMasterData>,
): SensorReading[] {
  return sensors.map((sensor) => {
    const master = masterById.get(sensor.deviceId);
    if (!master) return sensor;
    return {
      ...sensor,
      isPumpConnected: master.is_pump_connected,
    };
  });
}

function calculateAndPublish(
  sensorData: SensorReading[],
  setRawSensors: (sensors: SensorReading[]) => void,
  setDistricts: (districts: District[]) => void,
  setAlerts: (alerts: Alert[]) => void,
  setKpiStats: (stats: KPIStats) => void,
  setLastUpdated: (date: Date) => void,
  setAvailableLocations: (locations: string[]) => void,
  setAvailableDates: (dates: string[]) => void,
) {
  const districtData = calculateDistrictStats(sensorData);
  const alertData = generateAlerts(districtData, sensorData);
  const kpiData = calculateKPIStats(sensorData, districtData);

  setRawSensors(sensorData);
  setDistricts(districtData);
  setAlerts(alertData);
  setKpiStats(kpiData);
  setLastUpdated(new Date());

  const locationSet = new Set(sensorData.map((sensor) => sensor.district));
  setAvailableLocations(Array.from(locationSet).sort());

  const dateSet = new Set<string>();
  sensorData.forEach((sensor) => {
    sensor.history.forEach((point) => {
      if (point.collectedDate) dateSet.add(point.collectedDate);
    });
  });
  setAvailableDates(
    Array.from(dateSet).sort((a, b) => new Date(a).getTime() - new Date(b).getTime()),
  );
}

async function fetchSupabaseDashboardSensors(): Promise<SensorReading[]> {
  const [rawResult, deviceResult, wellResult, locationResult] = await Promise.all([
    supabase
      .from('raw_sensor_data')
      .select('id,device_id,well_id,depth_meters,timestamp,uptime,online_since')
      .order('timestamp', { ascending: false })
      .limit(SUPABASE_DASHBOARD_RAW_LIMIT),
    supabase.from('device_master').select('device_id,well_id'),
    supabase.from('well_master').select('well_id,location_id,well_name'),
    supabase.from('location_master').select('location_id,village_city,district,latitude,longitude'),
  ]);

  if (rawResult.error) throw rawResult.error;
  if (deviceResult.error) throw deviceResult.error;
  if (wellResult.error) throw wellResult.error;
  if (locationResult.error) throw locationResult.error;

  const rawRows = (rawResult.data ?? []) as RawSensorDataRow[];
  const deviceById = new Map(
    ((deviceResult.data ?? []) as DeviceMasterRow[]).map((row) => [row.device_id, row]),
  );
  const wellById = new Map(
    ((wellResult.data ?? []) as WellMasterRow[]).map((row) => [row.well_id, row]),
  );
  const locationById = new Map(
    ((locationResult.data ?? []) as LocationMasterRow[]).map((row) => [row.location_id, row]),
  );

  const byDevice = new Map<string, RawSensorDataRow[]>();
  for (const row of rawRows) {
    const rows = byDevice.get(row.device_id) ?? [];
    rows.push(row);
    byDevice.set(row.device_id, rows);
  }

  return Array.from(byDevice.entries())
    .map(([deviceId, rows]) => {
      const sorted = [...rows].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      const latest = sorted[sorted.length - 1];
      if (!latest) return null;

      const wellId = latest.well_id ?? deviceById.get(deviceId)?.well_id ?? null;
      const well = wellId ? wellById.get(wellId) : null;
      const location = well?.location_id ? locationById.get(well.location_id) : null;
      const lat = Number(location?.latitude);
      const long = Number(location?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(long)) return null;

      const history: SensorHistoryPoint[] = sorted.map((row) => {
        const timestamp = new Date(row.timestamp).getTime();
        return {
          id: row.id,
          depth: Number(row.depth_meters),
          collectedDate: row.timestamp.slice(0, 10),
          collectedDateTime: row.timestamp,
          timestamp,
          ...(row.online_since ? { deviceOnlineSince: row.online_since } : {}),
          ...(row.uptime != null ? { uptimeSeconds: Number(row.uptime) } : {}),
        };
      });
      const latestTimestamp = new Date(latest.timestamp).getTime();

      return {
        id: deviceId,
        deviceId,
        depth: Math.round(Number(latest.depth_meters) * 100) / 100,
        collectedDate: latest.timestamp.slice(0, 10),
        lastCollectedDateTime: latest.timestamp,
        lat,
        long,
        village: location?.village_city || 'Unknown',
        district: location?.district || 'Unknown',
        status: Date.now() - latestTimestamp <= DEVICE_ONLINE_MAX_AGE_MS ? 'active' : 'offline',
        lastSync: latest.timestamp,
        history,
      } satisfies SensorReading;
    })
    .filter((sensor): sensor is SensorReading => sensor !== null)
    .sort((a, b) => a.deviceId.localeCompare(b.deviceId, undefined, { numeric: true }));
}

type DeviceLocation = { village: string | null; district: string | null };

/**
 * Display villages for the test units (fixed sensors used for testing; their placeholder GPS places
 * them in Ratnagiri). A Supabase location, once linked, takes precedence over these.
 */
const VILLAGE_OVERRIDES: Record<string, string> = {
  Test: 'Ganapatipule',
  Test2: 'Jaigad',
  TestNew: 'Bhatye',
};

type DeviceRegistry = {
  /** Village and district per device (device_master → well_master → location_master). */
  locationByDeviceId: Map<string, DeviceLocation>;
  /** device_master.device_type = 'portable': survey units, kept off the fixed-device dashboard. */
  portableDeviceIds: Set<string>;
  /** device_master.is_test: test units, never counted in the dashboard's stats. */
  testDeviceIds: Set<string>;
  /** device_master.status = 'Inactive': retired units (stolen, removed). Hidden from the dashboard; their data is kept. */
  inactiveDeviceIds: Set<string>;
};

/**
 * Known test and portable units, mirroring device_master (supabase/manual/device_type_portable_20261202.sql).
 * Seeded before the Supabase lookup so they stay off the fixed-device dashboard even when Supabase
 * is unreachable (e.g. the project is paused or over quota).
 */
export const KNOWN_TEST_DEVICE_IDS = [
  'Test',
  'Test2',
  'TestNew',
  // Marked portable in device_master on 2026-12-02, but Porta-01 is the only real portable unit
  // (2026-12-11). Listed here so they stay hidden until device_master sets is_test for them.
  'Portable Device ID 1',
  'WEL-578F1C-001',
];
export const KNOWN_PORTABLE_DEVICE_IDS = ['Porta-01'];
/**
 * Retired units hidden from the dashboard, mirroring device_master.status = 'Inactive'.
 * Empty for now: 13 (Buldhana, stolen 2026-12-11) stays listed so the dashboard shows all 9 installed devices;
 * it shows as offline and has no effect on trends (wellDepthChange30Days skips wells without recent readings).
 */
export const KNOWN_INACTIVE_DEVICE_IDS: string[] = [];

/** Location and fixed/portable type per device from Supabase. */
async function fetchDeviceRegistry(): Promise<DeviceRegistry> {
  const locationByDeviceId = new Map<string, DeviceLocation>();
  const portableDeviceIds = new Set<string>(KNOWN_PORTABLE_DEVICE_IDS);
  const testDeviceIds = new Set<string>(KNOWN_TEST_DEVICE_IDS);
  const inactiveDeviceIds = new Set<string>(KNOWN_INACTIVE_DEVICE_IDS);

  try {
    const [deviceResult, wellResult, locationResult] = await Promise.all([
      supabase.from('device_master').select('device_id,well_id,device_type,is_test,status'),
      supabase.from('well_master').select('well_id,location_id'),
      supabase.from('location_master').select('location_id,village_city,district'),
    ]);

    if (deviceResult.error || wellResult.error || locationResult.error) {
      console.warn('Failed to fetch device registry, using fallback');
      return { locationByDeviceId, portableDeviceIds, testDeviceIds, inactiveDeviceIds };
    }

    const deviceRows = (deviceResult.data ?? []) as DeviceMasterRow[];
    const wellById = new Map(
      ((wellResult.data ?? []) as WellMasterRow[]).map((row) => [row.well_id, row]),
    );
    const locationById = new Map(
      ((locationResult.data ?? []) as Pick<LocationMasterRow, 'location_id' | 'village_city' | 'district'>[])
        .map((row) => [row.location_id, row]),
    );

    for (const deviceRow of deviceRows) {
      if (deviceRow.device_type === 'portable') portableDeviceIds.add(deviceRow.device_id);
      if (deviceRow.is_test) testDeviceIds.add(deviceRow.device_id);
      if (deviceRow.status === 'Inactive') inactiveDeviceIds.add(deviceRow.device_id);

      const wellId = deviceRow.well_id;
      if (!wellId) continue;

      const well = wellById.get(wellId);
      if (!well?.location_id) continue;

      const location = locationById.get(well.location_id);
      if (location) {
        locationByDeviceId.set(deviceRow.device_id, {
          village: location.village_city?.trim() || null,
          district: location.district?.trim() || null,
        });
      }
    }
  } catch (error) {
    console.error('Error fetching device registry:', error);
  }

  return { locationByDeviceId, portableDeviceIds, testDeviceIds, inactiveDeviceIds };
}

interface UseGroundwaterDataReturn {
  sensors: SensorReading[];
  /** Test units (device_master.is_test), kept apart from `sensors` and every stat built from it. */
  testSensors: SensorReading[];
  districts: District[];
  alerts: Alert[];
  kpiStats: KPIStats | null;
  totalReadings: number;
  totalWaterMonitored: number;
  isLoading: boolean;
  isLive: boolean;
  lastUpdated: Date | null;
  availableLocations: string[];
  availableDates: string[];
  setIsLive: (live: boolean) => void;
  refreshData: () => void;
}

export function useGroundwaterData(): UseGroundwaterDataReturn {
  const [rawSensors, setRawSensors] = useState<SensorReading[]>([]);
  const [testSensors, setTestSensors] = useState<SensorReading[]>([]);
  const [deviceMasterById, setDeviceMasterById] = useState<Map<string, DeviceMasterData>>(new Map());
  const [districts, setDistricts] = useState<District[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [kpiStats, setKpiStats] = useState<KPIStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLive, setIsLive] = useState(true);
  const [supabaseLoaded, setSupabaseLoaded] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [availableLocations, setAvailableLocations] = useState<string[]>([]);
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [isCached, setIsCached] = useState(false);

  // ✅ Load cached data immediately on component mount for instant display
  useEffect(() => {
    const cache = loadDashboardCache();
    if (isCacheValid(cache)) {
      // Display cached data instantly
      setRawSensors(cache.sensors);
      setDistricts(cache.districts);
      setAlerts(cache.alerts);
      setKpiStats(cache.kpiStats);
      setLastUpdated(new Date(cache.timestamp));
      setIsLoading(false);
      setIsCached(true);
    }
  }, []);

  const sensors = useMemo(
    () => applyDeviceMasterFlags(rawSensors, deviceMasterById),
    [rawSensors, deviceMasterById],
  );

  const processSnapshot = useCallback(
    async (readings: FirebaseReadings, devices: FirebaseDevicesTree) => {
      const sensorData = mergeReadingsWithDeviceRegistry(
        transformFirebaseReadings(readings),
        devices,
      );

      // Supabase is the source of truth for village and district; the GPS-based district guess
      // is only a fallback for devices not yet linked to a location. For those, the site name the
      // installer typed (latest reading, then device meta) stands in for the village.
      // Portable survey units are left out: this dashboard (table, districts, KPIs, alerts, map)
      // covers fixed devices only.
      // Inactive (retired) units are hidden everywhere on the dashboard; nothing is deleted.
      const { locationByDeviceId, portableDeviceIds, testDeviceIds, inactiveDeviceIds } = await fetchDeviceRegistry();
      const withLocation = (sensor: SensorReading): SensorReading => {
        const location = locationByDeviceId.get(sensor.deviceId);
        const readingSiteName = sensor.latestRtdbExport?.siteName;
        const siteName =
          (typeof readingSiteName === 'string' ? readingSiteName.trim() : '') ||
          devices?.[sensor.deviceId]?.meta?.siteName?.trim() ||
          '';
        return {
          ...sensor,
          village:
            location?.village || VILLAGE_OVERRIDES[sensor.deviceId] || siteName || sensor.village || 'Unknown',
          district: location?.district || sensor.district,
        };
      };
      const visibleSensorData = sensorData.filter((sensor) => !inactiveDeviceIds.has(sensor.deviceId));
      const sensorsWithVillage = visibleSensorData
        .filter((sensor) => !portableDeviceIds.has(sensor.deviceId) && !testDeviceIds.has(sensor.deviceId))
        .map(withLocation);
      // Test units are kept for checking reading accuracy from the device dropdown, outside every stat.
      setTestSensors(visibleSensorData.filter((sensor) => testDeviceIds.has(sensor.deviceId)).map(withLocation));

      calculateAndPublish(
        sensorsWithVillage,
        setRawSensors,
        setDistricts,
        setAlerts,
        setKpiStats,
        setLastUpdated,
        setAvailableLocations,
        setAvailableDates,
      );

      // ✅ Save fresh data to cache for instant loading on next refresh
      const districtData = calculateDistrictStats(sensorsWithVillage);
      const kpiData = calculateKPIStats(sensorsWithVillage, districtData);
      const alertData = generateAlerts(districtData, sensorsWithVillage);

      // Cache WITHOUT history to reduce size (50-100KB vs 5-10MB)
      const sensorsWithoutHistory = sensorsWithVillage.map((sensor) => ({
        ...sensor,
        history: [],
      }));

      saveDashboardCache({
        sensors: sensorsWithoutHistory,
        districts: districtData,
        alerts: alertData,
        kpiStats: kpiData,
        timestamp: Date.now(),
        version: DASHBOARD_CACHE_VERSION,
      });

      setIsLoading(false);
      setIsCached(false);
    },
    [],
  );

  // Disabled Supabase bootstrap - using only Firebase for consistent real-time data
  // This ensures same data on initial load and hard refresh
  // useEffect(() => {
  //   let cancelled = false;
  //   fetchSupabaseDashboardSensors()
  //     .then((sensorData) => {
  //       if (cancelled || sensorData.length === 0) return;
  //       calculateAndPublish(
  //         sensorData,
  //         setRawSensors,
  //         setDistricts,
  //         setAlerts,
  //         setKpiStats,
  //         setLastUpdated,
  //         setAvailableLocations,
  //         setAvailableDates,
  //       );
  //       setIsLoading(false);
  //     })
  //     .catch((error) => {
  //       console.error('Failed to bootstrap dashboard from Supabase', error);
  //     });
  //   return () => {
  //     cancelled = true;
  //   };
  // }, []);

  useEffect(() => {
    fetchAllDeviceMasterData()
      .then((rows) => {
        setDeviceMasterById(new Map(rows.map((row) => [row.device_id, row])));
      })
      .catch((error) => {
        console.error('Failed to fetch device master data', error);
      });
  }, []);

  // Both paths load only the last DASHBOARD_WINDOW_DAYS of readings per device (see firebaseReadings.ts).
  const fetchLatest = useCallback(async () => {
    try {
      const [readings, devicesSnapshot] = await Promise.all([
        fetchDashboardReadings(),
        get(ref(database, DEVICES_PATH)),
      ]);
      processSnapshot(readings, (devicesSnapshot.val() ?? {}) as FirebaseDevicesTree);
    } catch (error) {
      console.error('Failed to fetch Firebase readings', error);
      setIsLoading(false);
    }
  }, [processSnapshot]);

  useEffect(() => {
    if (!isLive) return;
    const sinceMs = dashboardWindowStartMs();
    const latestReadings: Record<string, FirebaseDeviceBatch> = {};
    let latestDevices: FirebaseDevicesTree = null;
    let hasDevicesSnapshot = false;
    let devicesAwaitingFirstSnapshot = Number.POSITIVE_INFINITY;
    let cancelled = false;
    const unsubscribers: (() => void)[] = [];

    // Wait until every device has reported once, so the first render isn't recomputed per device.
    const publish = () => {
      if (cancelled || !hasDevicesSnapshot || devicesAwaitingFirstSnapshot > 0) return;
      if (Object.keys(latestReadings).length === 0) return;
      processSnapshot({ ...latestReadings }, latestDevices);
      setIsLoading(false);
    };

    fetchReadingDeviceIds()
      .then((deviceIds) => {
        if (cancelled) return;
        devicesAwaitingFirstSnapshot = deviceIds.length;
        for (const deviceId of deviceIds) {
          let isFirstSnapshot = true;
          unsubscribers.push(
            onValue(
              readingsSinceQuery(deviceId, sinceMs),
              async (snapshot) => {
                if (snapshot.exists()) {
                  latestReadings[deviceId] = snapshot.val();
                } else {
                  // Quiet device: show its newest reading instead of nothing.
                  const latest = await get(latestReadingQuery(deviceId)).catch(() => null);
                  if (latest?.exists()) latestReadings[deviceId] = latest.val();
                }
                if (isFirstSnapshot) {
                  isFirstSnapshot = false;
                  devicesAwaitingFirstSnapshot -= 1;
                }
                publish();
              },
              (error) => console.error(`Realtime readings subscription error (${deviceId})`, error),
            ),
          );
        }
      })
      .catch((error) => {
        console.error('Failed to list Firebase devices', error);
        setIsLoading(false);
      });

    unsubscribers.push(
      onValue(
        ref(database, DEVICES_PATH),
        (snapshot) => {
          latestDevices = (snapshot.val() ?? {}) as FirebaseDevicesTree;
          hasDevicesSnapshot = true;
          publish();
        },
        (error) => console.error('Realtime devices subscription error', error),
      ),
    );

    return () => {
      cancelled = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [isLive, processSnapshot]);

  const refreshData = useCallback(() => {
    fetchLatest();
  }, [fetchLatest]);

  return {
    sensors,
    testSensors,
    districts,
    alerts,
    kpiStats,
    totalReadings: kpiStats?.totalReadings ?? 0,
    totalWaterMonitored: kpiStats?.totalWaterMonitored ?? 0,
    isLoading,
    isLive,
    lastUpdated,
    availableLocations,
    availableDates,
    setIsLive,
    refreshData,
  };
}
