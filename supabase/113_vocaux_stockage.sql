-- 113 · Messages vocaux (26/11/2026) : le stockage « dossier-docs » refusait l'audio (seulement PDF et images) → aucun vocal ne partait.
-- On ajoute les formats audio des navigateurs (Chrome : webm, iPhone/Safari : mp4, Firefox : ogg).
update storage.buckets
   set allowed_mime_types = (select array(select distinct unnest(coalesce(allowed_mime_types, '{}') || array['audio/webm','audio/mp4','audio/ogg','audio/mpeg','audio/x-m4a','audio/aac'])))
 where id = 'dossier-docs';
