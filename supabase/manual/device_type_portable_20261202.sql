-- 2026-12-02: fixed/portable flag on device_master (the device_type part of
-- migrations/20260925010000_survey_related_columns.sql, which was never applied to the live DB),
-- and mark the portable units. The dashboard's Well Insights, district stats, KPIs and alerts
-- show only fixed devices.
--
-- Portable units: Porta-01, Portable Device ID 1, WEL-578F1C-001 (portable firmware keyed by
-- well ID), and Test / Test2 / TestNew (portable units used for testing).

ALTER TABLE public.device_master ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'fixed'
    CHECK (device_type IN ('fixed', 'portable'));

INSERT INTO public.device_master (device_id, device_serial_number, status, device_type)
VALUES
    ('Porta-01',             'Porta-01',             'Active', 'portable'),
    ('Portable Device ID 1', 'Portable Device ID 1', 'Active', 'portable'),
    ('WEL-578F1C-001',       'WEL-578F1C-001',       'Active', 'portable'),
    ('Test',                 'Test',                 'Active', 'portable'),
    ('Test2',                'Test2',                'Active', 'portable'),
    ('TestNew',              'TestNew',              'Active', 'portable')
ON CONFLICT (device_id) DO UPDATE SET device_type = 'portable', updated_at = NOW();

-- Test units: kept out of the dashboard device list entirely. A separate flag rather than
-- status = 'Inactive', because the sync resets status to 'Active' for every device it sees.
ALTER TABLE public.device_master ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;
UPDATE public.device_master SET is_test = true, updated_at = NOW() WHERE device_id IN ('Test', 'Test2', 'TestNew');

-- Correction (confirmed with the user, 2026-12-02): Test / Test2 / TestNew are fixed sensors used for
-- testing (same reading format as fixed devices), not portable units. They stay is_test = true.
UPDATE public.device_master SET device_type = 'fixed', updated_at = NOW() WHERE device_id IN ('Test', 'Test2', 'TestNew');
