-- ============================================================================
-- Financeiro — pedido de alteração de valor em movimentações compartilhadas
-- Rode no SQL Editor do Supabase depois do sharing.sql e do shared_payments.sql.
-- É idempotente: pode rodar mais de uma vez.
--
-- Quem foi associado a uma movimentação (e aceitou o compartilhamento) não pode
-- editá-la, mas pode PEDIR para mudar o valor da sua parte. O pedido vira uma
-- notificação para quem criou a movimentação, que aceita (o valor é alterado
-- na hora, nas duas pontas) ou recusa (nada muda e a pessoa é avisada).
-- ============================================================================

create table if not exists public.value_change_requests (
  id uuid primary key default gen_random_uuid(),
  -- A movimentação que o solicitante enxerga (a receita vinculada ou a própria despesa).
  "transactionId" uuid not null references public.transactions(id) on delete cascade,
  "ownerId" uuid not null references auth.users(id) on delete cascade,      -- quem criou (decide)
  "requesterId" uuid not null references auth.users(id) on delete cascade,  -- quem pediu a mudança
  "currentAmount" numeric not null,
  "proposedAmount" numeric not null check ("proposedAmount" > 0),
  note text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  "createdAt" timestamptz not null default now(),
  "resolvedAt" timestamptz
);

-- Pedido de mudar o valor TOTAL da compra (a parte de quem pediu acompanha na mesma proporção).
alter table public.value_change_requests add column if not exists "currentTotal" numeric;
alter table public.value_change_requests add column if not exists "proposedTotal" numeric check ("proposedTotal" is null or "proposedTotal" > 0);

create index if not exists value_change_requests_owner_idx on public.value_change_requests ("ownerId", "createdAt" desc);
create index if not exists value_change_requests_requester_idx on public.value_change_requests ("requesterId", "createdAt" desc);
create index if not exists value_change_requests_tx_idx on public.value_change_requests ("transactionId");

alter table public.value_change_requests enable row level security;

-- Só leitura direta: criar, aceitar, recusar e cancelar passam pelas funções abaixo.
drop policy if exists "value_change_requests_read" on public.value_change_requests;
create policy "value_change_requests_read" on public.value_change_requests
  for select using ("ownerId" = auth.uid() or "requesterId" = auth.uid());

-- Notificação aponta para o pedido; novos tipos de aviso.
alter table public.notifications add column if not exists "requestId" uuid references public.value_change_requests(id) on delete cascade;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('consent_request', 'assigned', 'consent_response', 'payment_signal', 'payment_rejected',
                  'due_reminder', 'card_reminder', 'budget_alert',
                  'value_change_request', 'value_change_accepted', 'value_change_rejected'));

-- ----------------------------------------------------------------------------
-- Pedir a alteração (quem foi associado)
-- ----------------------------------------------------------------------------

-- Versão anterior (3 parâmetros): sai para não haver duas funções com o mesmo nome.
drop function if exists public.request_value_change(uuid, numeric, text);

-- new_amount = nova parte de quem pede; new_total (opcional) = novo valor total da compra.
create or replace function public.request_value_change(tx uuid, new_amount numeric, reason text default null, new_total numeric default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.transactions;
  p public.people;
  current_share numeric;
  current_total numeric;
  is_child boolean;
  has_assignment boolean;
  req_id uuid;
  requester_name text;
  cleaned_reason text;
begin
  select * into t from public.transactions where id = tx;
  if t.id is null or t."userId" = auth.uid()
     or not public.tx_shared_with_me(t."userId", t."payerPayee", t.assignments) then
    raise exception 'Movimentação não encontrada';
  end if;
  if t.status = 'actual' or t."sharedPaidAt" is not null then
    raise exception 'Esta movimentação já foi paga. Não dá mais para pedir alteração.';
  end if;

  new_amount := round(new_amount, 2);
  if new_amount is null or new_amount <= 0 then
    raise exception 'Informe um valor maior que zero';
  end if;

  -- Minha parte: a atribuição em meu nome, ou o valor todo quando a movimentação é só minha.
  select pe.* into p
  from public.people pe
  where pe."userId" = t."userId" and pe."linkedUserId" = auth.uid()
    and (pe.id::text = t."payerPayee"
         or exists (select 1 from jsonb_array_elements(coalesce(t.assignments, '[]'::jsonb)) a where a->>'personId' = pe.id::text))
  limit 1;

  select coalesce((a->>'amount')::numeric, t.amount) into current_share
  from jsonb_array_elements(coalesce(t.assignments, '[]'::jsonb)) a
  where p.id is not null and a->>'personId' = p.id::text
  limit 1;

  -- Compra dividida: o total é o da despesa original. Sem divisão, o total é a própria parte.
  is_child := t."linkedToCard" and t."linkedTransactionId" is not null;
  select x.amount into current_total from public.transactions x
    where x.id = case when is_child then t."linkedTransactionId" else t.id end;
  -- A receita de reembolso (filha) não tem divisão própria: a parte dela é o próprio valor.
  has_assignment := is_child or current_share is not null;
  current_share := coalesce(current_share, t.amount);
  if not has_assignment or current_total is null then
    -- Receita/despesa só da pessoa: não existe "total" separado da parte.
    new_total := null;
    current_total := null;
  end if;

  new_total := round(new_total, 2);
  if new_total is not null then
    if new_total <= 0 then raise exception 'Informe um valor total maior que zero'; end if;
    if new_total < new_amount then raise exception 'O total da compra não pode ser menor que a sua parte'; end if;
    if new_total = current_total then new_total := null; end if;
  end if;

  if new_amount = current_share and new_total is null then
    raise exception 'O valor novo é igual ao atual';
  end if;

  -- Só um pedido aberto por vez para a mesma movimentação: o anterior é substituído.
  update public.value_change_requests set status = 'cancelled', "resolvedAt" = now()
    where "transactionId" = tx and "requesterId" = auth.uid() and status = 'pending';
  update public.notifications set read = true
    where "userId" = t."userId" and type = 'value_change_request' and "transactionId" = tx and "fromUserId" = auth.uid();

  cleaned_reason := nullif(btrim(coalesce(reason, '')), '');

  insert into public.value_change_requests ("transactionId", "ownerId", "requesterId", "currentAmount", "proposedAmount", "currentTotal", "proposedTotal", note)
  values (tx, t."userId", auth.uid(), current_share, new_amount, current_total, new_total, cleaned_reason)
  returning id into req_id;

  select coalesce(nullif(pr.nickname, ''), pr."firstName", 'Alguém') into requester_name
  from public.profiles pr where pr.id = auth.uid();

  insert into public.notifications ("userId", "fromUserId", type, title, body, "transactionId", "requestId", "groupKey")
  values (
    t."userId", auth.uid(), 'value_change_request',
    coalesce(requester_name, 'Alguém') || ' pediu para alterar um valor',
    t.description
      || case when new_total is not null
              then ' — total de R$ ' || translate(to_char(current_total, 'FM999G999G990D00'), ',.', '.,')
                   || ' para R$ ' || translate(to_char(new_total, 'FM999G999G990D00'), ',.', '.,')
                   || ' (parte dele(a): R$ ' || translate(to_char(new_amount, 'FM999G999G990D00'), ',.', '.,') || ')'
              else ' — de R$ ' || translate(to_char(current_share, 'FM999G999G990D00'), ',.', '.,')
                   || ' para R$ ' || translate(to_char(new_amount, 'FM999G999G990D00'), ',.', '.,') end
      || coalesce(' · ' || cleaned_reason, ''),
    tx, req_id, 'valuechange:' || req_id::text
  );

  return req_id;
end;
$$;

grant execute on function public.request_value_change(uuid, numeric, text, numeric) to authenticated;

-- ----------------------------------------------------------------------------
-- Responder (quem criou a movimentação)
-- ----------------------------------------------------------------------------

create or replace function public.respond_value_change(req uuid, accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.value_change_requests;
  t public.transactions;
  parent_id uuid;
  pids text[];
  owner_name text;
  amount_text text;
begin
  select * into r from public.value_change_requests where id = req for update;
  if r.id is null or r."ownerId" <> auth.uid() then
    raise exception 'Pedido não encontrado';
  end if;
  if r.status <> 'pending' then
    raise exception 'Este pedido já foi respondido';
  end if;

  if accept then
    select * into t from public.transactions where id = r."transactionId";
    if t.id is null then
      raise exception 'A movimentação não existe mais';
    end if;
    if t.status = 'actual' or t."sharedPaidAt" is not null then
      raise exception 'Esta movimentação já foi paga. Recuse o pedido.';
    end if;

    -- Cadastros (no meu) que apontam para quem pediu.
    pids := array(select pe.id::text from public.people pe
                  where pe."userId" = auth.uid() and pe."linkedUserId" = r."requesterId");

    -- A despesa original: a própria movimentação, ou aquela de que ela é o reembolso.
    parent_id := case when t."linkedToCard" and t."linkedTransactionId" is not null
                      then t."linkedTransactionId" else t.id end;

    if exists (
      select 1 from public.transactions x, jsonb_array_elements(coalesce(x.assignments, '[]'::jsonb)) a
      where x.id = parent_id and a->>'personId' = any (pids)
    ) then
      -- Despesa dividida: muda só a parte da pessoa (o total da despesa continua o mesmo)...
      update public.transactions x set assignments = (
        select coalesce(jsonb_agg(
          case when a.elem->>'personId' = any (pids)
               then jsonb_set(a.elem, '{amount}', to_jsonb(r."proposedAmount"))
               else a.elem end
          order by a.ord), '[]'::jsonb)
        from jsonb_array_elements(coalesce(x.assignments, '[]'::jsonb)) with ordinality as a(elem, ord)
      )
      where x.id = parent_id and x."userId" = auth.uid();
      -- Pedido de mudar o total da compra: a despesa passa a ter o novo valor (as outras partes ficam como estão).
      if r."proposedTotal" is not null then
        update public.transactions set amount = r."proposedTotal" where id = parent_id and "userId" = auth.uid();
      end if;
      -- ...e a receita de reembolso vinculada.
      update public.transactions set amount = r."proposedAmount"
        where "userId" = auth.uid() and "linkedToCard" and "linkedTransactionId" = parent_id
          and "payerPayee" = any (pids);
    else
      -- Movimentação inteira da pessoa (sem divisão): o valor é o da própria movimentação.
      update public.transactions set amount = r."proposedAmount"
        where id = t.id and "userId" = auth.uid();
    end if;
  end if;

  update public.value_change_requests
    set status = case when accept then 'accepted' else 'rejected' end, "resolvedAt" = now()
    where id = req;
  update public.notifications set read = true
    where "userId" = auth.uid() and "requestId" = req and type = 'value_change_request';

  -- Mudar o valor dispara o aviso "associou uma movimentação a você"; aqui o aviso certo é o de resposta.
  if accept then
    delete from public.notifications
      where "userId" = r."requesterId" and type = 'assigned'
        and "transactionId" in (r."transactionId", parent_id) and "createdAt" >= now();
  end if;

  select coalesce(nullif(pr.nickname, ''), pr."firstName", 'Alguém') into owner_name
  from public.profiles pr where pr.id = auth.uid();
  amount_text := 'R$ ' || translate(to_char(r."proposedAmount", 'FM999G999G990D00'), ',.', '.,');

  insert into public.notifications ("userId", "fromUserId", type, title, body, "transactionId", "requestId", "groupKey")
  values (
    r."requesterId", auth.uid(),
    case when accept then 'value_change_accepted' else 'value_change_rejected' end,
    coalesce(owner_name, 'Alguém') || case when accept then ' aceitou a alteração de valor' else ' recusou a alteração de valor' end,
    case when accept then 'O valor da sua parte agora é ' || amount_text
         else 'O valor continua R$ ' || translate(to_char(r."currentAmount", 'FM999G999G990D00'), ',.', '.,') end,
    r."transactionId", req, 'valuechange-answer:' || req::text
  );
end;
$$;

grant execute on function public.respond_value_change(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- Cancelar o próprio pedido (enquanto ninguém respondeu)
-- ----------------------------------------------------------------------------

create or replace function public.cancel_value_change(req uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.value_change_requests;
begin
  select * into r from public.value_change_requests where id = req for update;
  if r.id is null or r."requesterId" <> auth.uid() then
    raise exception 'Pedido não encontrado';
  end if;
  if r.status <> 'pending' then
    raise exception 'Este pedido já foi respondido';
  end if;
  update public.value_change_requests set status = 'cancelled', "resolvedAt" = now() where id = req;
  update public.notifications set read = true where "requestId" = req and type = 'value_change_request';
end;
$$;

grant execute on function public.cancel_value_change(uuid) to authenticated;

-- Faz a API do Supabase enxergar as funções novas na hora.
notify pgrst, 'reload schema';
