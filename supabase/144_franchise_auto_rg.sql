-- 144 (09/12/2026) : la franchise se remplit toute seule depuis la messagerie.
-- Quand Réseau Glace écrit dans un dossier « Franchise : 80 € » (compte rendu de la vérification bris de glace),
-- dossiers.franchise prend ce montant (le dernier message fait foi). Montants acceptés : 0 à 5 000 €.
create or replace function public.franchise_depuis_message(p_body text) returns numeric language sql immutable as
$$ select case when m is null then null else replace(replace(m[1], ' ', ''), ',', '.')::numeric end
   from (select regexp_match(coalesce(p_body, ''), 'franchise\s*:?\s*([0-9][0-9 ]{0,5}(?:[.,][0-9]{1,2})?)\s*(?:€|euros?)', 'i') m) x $$;

create or replace function public.franchise_auto_message() returns trigger language plpgsql security definer set search_path = public as
$$ declare v numeric; begin
  if new.author_role = 'reseauglace' then
    v := public.franchise_depuis_message(new.body);
    if v is not null and v between 0 and 5000 then
      update public.dossiers set franchise = v where id = new.dossier_id and franchise is distinct from v;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists franchise_auto_message on public.dossier_messages;
create trigger franchise_auto_message after insert on public.dossier_messages for each row execute function public.franchise_auto_message();

-- dossiers déjà là : la dernière franchise annoncée par Réseau Glace
update public.dossiers d set franchise = x.v
  from (select distinct on (dossier_id) dossier_id, public.franchise_depuis_message(body) v
          from public.dossier_messages
         where author_role = 'reseauglace' and public.franchise_depuis_message(body) between 0 and 5000
         order by dossier_id, created_at desc) x
 where d.id = x.dossier_id and d.franchise is distinct from x.v;

select count(*) filter (where franchise is not null) as dossiers_avec_franchise from public.dossiers;
