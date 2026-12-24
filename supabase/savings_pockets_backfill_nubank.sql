-- ============================================================================
-- OPCIONAL — cria as caixinhas do Nubank a partir da importação e vincula os registros.
-- Rode DEPOIS de supabase/savings_pockets.sql. Idempotente.
-- O nome da caixinha vem da observação dos registros importados: tira os prefixos
-- "Rendimento · ", "Saldo inicial · ", "Ajuste · ", "Caixinha · " e o sufixo entre parênteses;
-- "Saldo separado 1/2" vira "Saldo separado". Registros sem nome ficam sem caixinha.
-- Só mexe no banco "Nu" do usuário abaixo.
-- ============================================================================

-- 1) Cria as caixinhas que ainda não existem.
with named as (
  select b.id as bank_id, b."userId" as user_id,
         nullif(regexp_replace(btrim(regexp_replace(regexp_replace(coalesce(s.note, ''),
           '^((Rendimento|Saldo inicial|Ajuste) · )?(Caixinha · )?', ''), '\s*\(.*\)\s*$', '')),
           '^(Saldo separado)\s+\d+$', '\1'), '') as pocket_name
  from public.savings s
  join public.savings_banks b on b.id = s."bankId"
  where b."userId" = '7276e8e8-fc90-4dd1-a5c6-2fe0916b2594' and b.name = 'Nu'
)
insert into public.savings_pockets ("userId", "bankId", name)
select distinct n.user_id, n.bank_id, n.pocket_name
from named n
where n.pocket_name is not null
  and not exists (select 1 from public.savings_pockets p where p."bankId" = n.bank_id and lower(p.name) = lower(n.pocket_name));

-- 2) Liga cada registro à sua caixinha (só os que ainda não têm).
with named as (
  select s.id as saving_id, b.id as bank_id,
         nullif(regexp_replace(btrim(regexp_replace(regexp_replace(coalesce(s.note, ''),
           '^((Rendimento|Saldo inicial|Ajuste) · )?(Caixinha · )?', ''), '\s*\(.*\)\s*$', '')),
           '^(Saldo separado)\s+\d+$', '\1'), '') as pocket_name
  from public.savings s
  join public.savings_banks b on b.id = s."bankId"
  where b."userId" = '7276e8e8-fc90-4dd1-a5c6-2fe0916b2594' and b.name = 'Nu' and s."pocketId" is null
)
update public.savings s
set "pocketId" = p.id
from named n
join public.savings_pockets p on p."bankId" = n.bank_id and lower(p.name) = lower(n.pocket_name)
where s.id = n.saving_id;
