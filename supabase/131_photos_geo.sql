-- 131 · 28/11/2026 : photos du technicien géolocalisées (en silence : le technicien ne voit ni l'horodatage ni le lieu).
-- Le CRM montre l'heure et le lieu ; au téléchargement, il imprime sur la photo l'horodatage, avec ou sans le lieu.
alter table public.tech_photos add column if not exists geo_lat double precision check (geo_lat between -90 and 90);
alter table public.tech_photos add column if not exists geo_lon double precision check (geo_lon between -180 and 180);
alter table public.tech_photos add column if not exists geo_precision real check (geo_precision >= 0);
