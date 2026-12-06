-- ============================================================================
-- Financeiro — Poupança (valor guardado, retirado e rendimento)
-- Rode no SQL Editor do Supabase. Idempotente (pode rodar mais de uma vez).
--
-- Cria a tabela "savings" e leva para ela os registros de poupança que o app
-- guardava, provisoriamente, na tabela de lançamentos (categoria "__poupanca").
-- ============================================================================

create table if not exists public.savings (
  id uuid primary key default gen_random_uuid(),
  "userId" uuid not null references auth.users(id) on delete cascade,
  -- deposit = guardei · withdraw = retirei · yield = rendimento (juros)
  kind text not null check (kind in ('deposit', 'withdraw', 'yield')),
  amount numeric not null check (amount >= 0),
  date date not null,
  note text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);

create index if not exists savings_user_date_idx on public.savings ("userId", date);

drop trigger if exists set_updated_at on public.savings;
create trigger set_updated_at before update on public.savings
  for each row execute function public.set_updated_at();

-- Cada usuário só acessa os próprios registros.
alter table public.savings enable row level security;
drop policy if exists "savings_owner" on public.savings;
create policy "savings_owner" on public.savings
  for all using ("userId" = auth.uid()) with check ("userId" = auth.uid());

-- Atualização em tempo real (outro aparelho vê na hora).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'savings'
  ) then
    alter publication supabase_realtime add table public.savings;
  end if;
end;
$$;

-- Move o que já foi registrado: receita = guardei, despesa = retirei.
-- (Só roda se ainda houver registros antigos; depois disso não faz nada.)
with moved as (
  delete from public.transactions
  where category = '__poupanca'
  returning "userId", type, description, amount, date, "createdAt"
)
insert into public.savings ("userId", kind, amount, date, note, "createdAt")
select
  "userId",
  case when type = 'expense' then 'withdraw' else 'deposit' end,
  amount,
  date,
  case when description in ('Poupança', 'Retirada da poupança') then null else description end,
  "createdAt"
from moved;
