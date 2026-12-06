-- ============================================================================
-- Financeiro — categoria das despesas que outras pessoas associam a você
-- Rode no SQL Editor do Supabase. Idempotente (pode rodar mais de uma vez).
--
-- Guarda a categoria que você escolheu para uma movimentação compartilhada
-- (ou para a série inteira: parcelas/repetições). Sem escolha, o app usa a sua
-- categoria de mesmo nome ou "Outras".
-- ============================================================================

create table if not exists public.shared_categories (
  "userId" uuid not null references auth.users(id) on delete cascade,
  -- Série (ou lançamento) de quem criou a movimentação.
  "sourceKey" text not null,
  category text not null,
  "updatedAt" timestamptz not null default now(),
  primary key ("userId", "sourceKey")
);

alter table public.shared_categories enable row level security;
drop policy if exists "shared_categories_owner" on public.shared_categories;
create policy "shared_categories_owner" on public.shared_categories
  for all using ("userId" = auth.uid()) with check ("userId" = auth.uid());
