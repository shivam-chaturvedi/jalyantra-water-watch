import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { KNOWN_PORTABLE_DEVICE_IDS, KNOWN_TEST_DEVICE_IDS } from '@/hooks/useGroundwaterData';

/**
 * Portable survey units from device_master (device_type = 'portable'), excluding test units.
 * Their readings are survey readings (survey_reading.portable_device_id), not live sensor data.
 */
export function usePortableDevices(): string[] {
  const [deviceIds, setDeviceIds] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('device_master')
      .select('device_id')
      .eq('device_type', 'portable')
      .eq('is_test', false)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          // Supabase unreachable (e.g. over quota): fall back to the known portable units so the
          // dropdown still lists them.
          console.error('Failed to fetch portable devices; using known list', error);
          setDeviceIds([...KNOWN_PORTABLE_DEVICE_IDS].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
          return;
        }
        setDeviceIds(
          ((data ?? []) as { device_id: string }[])
            .map((row) => row.device_id)
            // Known test units stay hidden even if device_master does not mark them is_test yet.
            .filter((deviceId) => !KNOWN_TEST_DEVICE_IDS.includes(deviceId))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return deviceIds;
}
