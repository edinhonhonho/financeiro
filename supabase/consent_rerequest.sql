-- Corrige: depois que alguém recusava a associação, o dono nunca mais conseguia
-- enviar um novo pedido. Agora uma nova associação reabre o pedido recusado.
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).

create or replace function public.notify_person_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  person record;
  consent_row public.person_consents;
  owner_name text;
  person_amount numeric;
  group_key text;
  person_ids text[];
  created boolean;
begin
  -- A receita de reembolso automática não gera aviso próprio: a despesa que a originou já gerou.
  if new."linkedToCard" then
    return new;
  end if;

  -- Em edição, só avisa se algo relevante mudou.
  if tg_op = 'UPDATE' and
     new.amount is not distinct from old.amount and
     new.description is not distinct from old.description and
     new.date is not distinct from old.date and
     new."payerPayee" is not distinct from old."payerPayee" and
     new.assignments is not distinct from old.assignments then
    return new;
  end if;

  person_ids := array(
    select distinct x from (
      select new."payerPayee" as x
      union all
      select a->>'personId' from jsonb_array_elements(coalesce(new.assignments, '[]'::jsonb)) a
    ) s where x is not null and x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );

  if coalesce(array_length(person_ids, 1), 0) = 0 then
    return new;
  end if;

  select coalesce(nullif(pr.nickname, ''), pr."firstName", 'Alguém') into owner_name
  from public.profiles pr where pr.id = new."userId";
  owner_name := coalesce(owner_name, 'Alguém');

  group_key := coalesce(new."seriesId"::text, new.id::text);

  for person in
    select p.id, p."linkedUserId"
    from public.people p
    where p."userId" = new."userId"
      and p."linkedUserId" is not null
      and p."linkedUserId" <> new."userId"
      and p.id::text = any (person_ids)
  loop
    created := false;
    consent_row := null;
    insert into public.person_consents ("ownerId", "targetUserId")
    values (new."userId", person."linkedUserId")
    on conflict ("ownerId", "targetUserId") do nothing
    returning * into consent_row;

    if consent_row.id is not null then
      created := true;
    else
      select * into consent_row from public.person_consents
      where "ownerId" = new."userId" and "targetUserId" = person."linkedUserId";

      -- Quem recusou antes pode ser consultado de novo: uma nova associação reabre
      -- o pedido (volta para "pendente") e a pessoa decide outra vez. Enquanto o
      -- pedido estiver pendente, as próximas associações não repetem a pergunta.
      if consent_row.status = 'declined' then
        update public.person_consents set status = 'pending', "updatedAt" = now()
        where id = consent_row.id
        returning * into consent_row;
        created := true;
      end if;
    end if;

    if created then
      insert into public.notifications ("userId", "fromUserId", type, title, body, "consentId", "groupKey")
      values (
        person."linkedUserId", new."userId", 'consent_request',
        owner_name || ' quer associar movimentações a você',
        'Aceitando, você passa a ver as despesas e receitas em que ' || owner_name || ' marcar você. Você pode mudar de ideia depois.',
        consent_row.id, 'consent:' || consent_row.id::text || ':' || extract(epoch from now())::bigint
      );
    end if;

    -- Toda movimentação vinculada avisa a pessoa (inclusive enquanto o pedido
    -- de compartilhamento está pendente).
    if consent_row.status <> 'declined' then
      -- Uma série (parcelas / recorrência) gera um único aviso.
      if tg_op = 'INSERT' and exists (
        select 1 from public.notifications n
        where n."userId" = person."linkedUserId" and n."groupKey" = group_key and n.type = 'assigned'
      ) then
        continue;
      end if;
      if tg_op = 'UPDATE' and exists (
        select 1 from public.notifications n
        where n."userId" = person."linkedUserId" and n."groupKey" = group_key and n.type = 'assigned'
          and n."createdAt" > now() - interval '1 minute'
      ) then
        continue;
      end if;

      person_amount := new.amount;
      select coalesce((a->>'amount')::numeric, new.amount) into person_amount
      from jsonb_array_elements(coalesce(new.assignments, '[]'::jsonb)) a
      where a->>'personId' = person.id::text
      limit 1;

      insert into public.notifications ("userId", "fromUserId", type, title, body, "transactionId", "groupKey")
      values (
        person."linkedUserId", new."userId", 'assigned',
        owner_name || ' associou uma movimentação a você',
        new.description || ' — R$ ' || translate(to_char(coalesce(person_amount, new.amount), 'FM999G999G990D00'), ',.', '.,')
          || case when consent_row.status = 'accepted' then '' else ' · Aceite o pedido de compartilhamento para ver no app.' end,
        new.id, group_key
      );
    end if;
  end loop;

  return new;
end;
$$;

notify pgrst, 'reload schema';
