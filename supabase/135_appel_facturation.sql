-- 135 · 01/12/2026 : « Appel à facturation ». Quand le dossier attend la facturation (paiement de l'assurance), le bureau clique :
-- le technicien reçoit « Vous pouvez nous facturer ce client » (notification + e-mail) et le voit dans son app. tech_facturation_at = dernier envoi.
alter table public.dossiers add column if not exists tech_facturation_at timestamptz;
