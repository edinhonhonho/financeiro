-- ============================================================================
-- Financeiro — Caixinhas da Poupança (várias caixinhas dentro de um mesmo banco)
-- Rode no SQL Editor do Supabase. Idempotente (pode rodar mais de uma vez).
-- Pré-requisito: supabase/savings.sql já rodado (tabelas savings e savings_banks).
-- ============================================================================

create table if not exists public.savings_pockets (
  id uuid primary key default gen_random_uuid(),
  "userId" uuid not null references auth.users(id) on delete cascade,
  "bankId" uuid not null references public.savings_banks(id) on delete cascade,
  name text not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists savings_pockets_user_idx on public.savings_pockets ("userId");
create index if not exists savings_pockets_bank_idx on public.savings_pockets ("bankId");

-- Em qual caixinha o registro foi feito (vazio = direto no banco, sem caixinha).
-- Apagar a caixinha NÃO apaga os registros: eles voltam para "sem caixinha".
alter table public.savings add column if not exists "pocketId" uuid references public.savings_pockets(id) on delete set null;
create index if not exists savings_pocket_idx on public.savings ("pocketId");

drop trigger if exists set_updated_at on public.savings_pockets;
create trigger set_updated_at before update on public.savings_pockets
  for each row execute function public.set_updated_at();

alter table public.savings_pockets enable row level security;
drop policy if exists "savings_pockets_owner" on public.savings_pockets;
create policy "savings_pockets_owner" on public.savings_pockets
  for all using ("userId" = auth.uid()) with check ("userId" = auth.uid());

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'savings_pockets'
  ) then
    alter publication supabase_realtime add table public.savings_pockets;
  end if;
end;
$$;
