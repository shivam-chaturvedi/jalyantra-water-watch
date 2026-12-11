-- 2026-12-11: survey data clean-up requested by Taniya (meeting, 2026-12-11).
-- Run in the Supabase SQL Editor. Part 1 and Part 2 are separate: run Part 1 first, check, then Part 2.
--
-- BEFORE RUNNING: replace the coordinates marked "APPROXIMATE" with the location data Taniya sent.
-- They decide where each survey well's diamond appears on the dashboard map.
--
-- Well IDs (WEL-DEMO0001..3) are NOT renamed: Porta-01's readings in Firebase refer to them. The public
-- dashboard no longer shows well IDs, so "DEMO" no longer appears on screen.

-- ============================================================================
-- PART 1: names, villages, districts, map positions (renames only, nothing deleted)
-- ============================================================================
BEGIN;

-- Locations: Well 1 -> Ganpatipule (Ratnagiri), Well 2 -> Mahim (Palghar), Well 3 -> Pune (Pune).
-- LOC-DEMO0001 is reused for Pune (the partner row also points at it).
UPDATE public.location_master
SET village_city = 'Pune', taluka = 'Pune City', district = 'Pune',
    latitude = 18.5204, longitude = 73.8567,          -- APPROXIMATE (Pune city centre)
    updated_at = NOW()
WHERE location_id = 'LOC-DEMO0001';

INSERT INTO public.location_master (location_id, village_city, taluka, district, state, latitude, longitude, status)
VALUES
  ('LOC-GANPATIPULE', 'Ganpatipule', 'Ratnagiri', 'Ratnagiri', 'Maharashtra', 17.1447, 73.2653, 'Active'),  -- APPROXIMATE
  ('LOC-MAHIM',       'Mahim',       'Palghar',   'Palghar',   'Maharashtra', 19.6610, 72.7390, 'Active')   -- APPROXIMATE
ON CONFLICT (location_id) DO UPDATE
SET village_city = EXCLUDED.village_city, taluka = EXCLUDED.taluka, district = EXCLUDED.district,
    latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude;

-- Wells: drop "Demo" from the names and point each at its own village.
UPDATE public.well_master SET well_name = 'Well 1', location_id = 'LOC-GANPATIPULE', updated_at = NOW() WHERE well_id = 'WEL-DEMO0001';
UPDATE public.well_master SET well_name = 'Well 2', location_id = 'LOC-MAHIM',       updated_at = NOW() WHERE well_id = 'WEL-DEMO0002';
UPDATE public.well_master SET well_name = 'Well 3', location_id = 'LOC-DEMO0001',    updated_at = NOW() WHERE well_id = 'WEL-DEMO0003';

-- Partner: drop "(Demo)".
UPDATE public.partner_master SET partner_name = 'Krushivikas', updated_at = NOW() WHERE partner_id = 'PRT-DEMO0001';

-- Surveys: Pre Monsoon (the March one) and Post Monsoon (Porta-01's October readings).
UPDATE public.survey_master
SET survey_name = 'Pre Monsoon Survey 2026', surveyor_name = 'Surveyor', updated_at = NOW()
WHERE survey_id = 'SUR-DEMO0001';

UPDATE public.survey_master
SET survey_name = 'Post Monsoon Survey 2026', survey_type = 'seasonal', season = 'post_monsoon', updated_at = NOW()
WHERE survey_id = 'SUR-EF2E84BA';

-- Readings: the village name typed on the device, and the March readings' GPS (Pune points), which
-- would otherwise keep those wells' map markers in Pune. NULL makes the map use the village location.
UPDATE public.survey_reading SET site_name = 'Ganpatipule' WHERE well_id = 'WEL-DEMO0001' AND site_name = 'Demo Village';
UPDATE public.survey_reading SET site_name = 'Mahim'       WHERE well_id = 'WEL-DEMO0002' AND site_name = 'Demo Village';
UPDATE public.survey_reading SET site_name = 'Pune'        WHERE well_id = 'WEL-DEMO0003' AND site_name = 'Demo Village';
UPDATE public.survey_reading SET latitude = NULL, longitude = NULL WHERE survey_id = 'SUR-DEMO0001';

COMMIT;

-- Check (should show Well 1/2/3 with Ganpatipule/Mahim/Pune, and the two survey names):
SELECT w.well_id, w.well_name, l.village_city, l.district, l.latitude, l.longitude
FROM public.well_master w JOIN public.location_master l USING (location_id)
WHERE w.well_id LIKE 'WEL-DEMO%' ORDER BY w.well_id;
SELECT survey_id, survey_name, season, surveyor_name FROM public.survey_master ORDER BY actual_start_date;

-- ============================================================================
-- PART 2 (optional): remove the two duplicate test surveys "dem123" and "Sach".
-- Each holds a copy of a Porta-01 reading that is already in "Post Monsoon Survey 2026" (same time,
-- same depth), so the Portable Device Readings table lists those readings twice. Deleting the survey
-- also deletes its survey_well and survey_reading rows (ON DELETE CASCADE); nothing else is touched.
-- ============================================================================
-- BEGIN;
-- DELETE FROM public.survey_master WHERE survey_id IN ('SUR-2A29ABFF', 'SUR-87F1CF07') AND survey_name IN ('dem123', 'Sach');
-- COMMIT;

-- ============================================================================
-- PART 3: the Pre Monsoon readings' notes say "Demo reading 1/2/3" and show in the survey history
-- pop-up's Notes column. Clears only those seeded notes.
-- ============================================================================
UPDATE public.survey_reading
SET surveyor_notes = NULL
WHERE survey_id = 'SUR-DEMO0001' AND surveyor_notes LIKE 'Demo reading%'
RETURNING well_id, depth_meters, surveyor_notes;
