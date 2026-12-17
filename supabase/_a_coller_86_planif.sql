-- À coller APRÈS le déploiement des fonctions ringover et rappels : tâches chaque minute (contacts + appels dans la messagerie ; rappels 15 min avant)
select public.schedule_ringover('https://gbzzhhdoxynjwwpxzvff.supabase.co/functions/v1/ringover');
select public.schedule_rappels('https://gbzzhhdoxynjwwpxzvff.supabase.co/functions/v1/rappels');
