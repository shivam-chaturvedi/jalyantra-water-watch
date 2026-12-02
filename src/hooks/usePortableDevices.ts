import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';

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
          console.error('Failed to fetch portable devices', error);
          return;
        }
        setDeviceIds(
          ((data ?? []) as { device_id: string }[])
            .map((row) => row.device_id)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return deviceIds;
}
