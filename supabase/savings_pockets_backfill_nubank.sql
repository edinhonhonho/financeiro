-- ============================================================================
-- OPCIONAL — cria as caixinhas do Nubank a partir da importação e vincula os registros.
-- Rode DEPOIS de supabase/savings_pockets.sql. Idempotente.
-- O nome da caixinha vem da observação dos registros importados: tira os prefixos
-- "Rendimento · ", "Saldo inicial · ", "Ajuste · " e o sufixo entre parênteses.
-- Só mexe no banco "Nu" do usuário abaixo.
-- ============================================================================
with target as (
  select b.id as bank_id, b."userId" as user_id
  from public.savings_banks b
  where b."userId" = '7276e8e8-fc90-4dd1-a5c6-2fe0916b2594' and b.name = 'Nu'
),
named as (
  select s.id as saving_id, t.bank_id, t.user_id,
         nullif(btrim(regexp_replace(regexp_replace(coalesce(s.note, ''), '^(Rendimento|Saldo inicial|Ajuste) · ', ''), '\s*\(.*\)\s*$', '')), '') as pocket_name
  from public.savings s join target t on s."bankId" = t.bank_id
  where s."pocketId" is null
)
, created as (
  insert into public.savings_pockets ("userId", "bankId", name)
  select distinct n.user_id, n.bank_id, n.pocket_name
  from named n
  where n.pocket_name is not null
    and not exists (select 1 from public.savings_pockets p where p."bankId" = n.bank_id and lower(p.name) = lower(n.pocket_name))
  returning id
)
update public.savings s
set "pocketId" = p.id
from named n join public.savings_pockets p on p."bankId" = n.bank_id and lower(p.name) = lower(n.pocket_name)
where s.id = n.saving_id;
