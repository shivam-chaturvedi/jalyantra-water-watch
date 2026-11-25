-- 2026-11-25: village_city corrections requested by the field team.
UPDATE public.location_master SET village_city = 'Alibaug'             WHERE location_id = 'LOC-BHOIR';
UPDATE public.location_master SET village_city = 'Ziradpada'           WHERE location_id = 'LOC-ZIRADPADA';
UPDATE public.location_master SET village_city = 'Nagpur(Gorewada)'    WHERE location_id = 'LOC-GOREWADA';
UPDATE public.location_master SET village_city = 'Nagpur(Shakardhara)' WHERE location_id = 'LOC-SHAKARDHARA';
