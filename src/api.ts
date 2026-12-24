import { supabase, handleSupabaseError, OperationType } from './supabaseClient';
import { Transaction, Card, Person, Category, UserProfile, PublicProfile, AppNotification, PersonConsent, ValueChangeRequest } from './types';

// ----------------------------------------------------------------------------
// Realtime
// ----------------------------------------------------------------------------

/**
 * Assina mudanças em tempo real de uma tabela e chama `onChange` (debounced)
 * para recarregar os dados. O debounce evita que uma operação em lote (ex:
 * criar 24 parcelas de uma vez) dispare uma refetch completa para cada linha
 * alterada — sem isso a UI fica visivelmente mais lenta em séries longas.
 */
export function subscribeToTable(table: string, userId: string, onChange: () => void, debounceMs = 200) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const debounced = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, debounceMs);
  };

  const channel = supabase
    .channel(`${table}-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter: `userId=eq.${userId}` },
      debounced
    )
    .subscribe();

  return () => {
    if (timer) clearTimeout(timer);
    supabase.removeChannel(channel);
  };
}

// ----------------------------------------------------------------------------
// Profile
// ----------------------------------------------------------------------------

export async function fetchProfile(userId: string): Promise<UserProfile | null> {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
  if (error) handleSupabaseError(error, OperationType.GET, 'profiles');
  return data as UserProfile | null;
}

export async function saveProfile(userId: string, patch: Partial<UserProfile>) {
  const { error } = await supabase.from('profiles').upsert({ id: userId, ...patch });
  if (error) handleSupabaseError(error, OperationType.WRITE, 'profiles');
}

// Perfis de outras pessoas vêm da view public_profiles (sem e-mail, ver
// supabase/profiles_privacy.sql). Enquanto o SQL não for rodado, cai na tabela.
const PUBLIC_PROFILE_COLUMNS = 'id, nickname, firstName, lastName, username, "photoURL"';
let publicProfilesSource: 'public_profiles' | 'profiles' = 'public_profiles';

async function queryPublicProfiles(
  build: (q: ReturnType<ReturnType<typeof supabase.from>['select']>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<PublicProfile[]> {
  let { data, error } = await build(supabase.from(publicProfilesSource).select(PUBLIC_PROFILE_COLUMNS));
  if (error && publicProfilesSource === 'public_profiles' && /public_profiles|schema cache|does not exist/i.test(error.message)) {
    publicProfilesSource = 'profiles';
    ({ data, error } = await build(supabase.from('profiles').select(PUBLIC_PROFILE_COLUMNS)));
  }
  if (error) handleSupabaseError(error, OperationType.LIST, 'profiles');
  return (data ?? []) as PublicProfile[];
}

/** Busca usuários já cadastrados no app pelo nome de usuário (para vincular a uma pessoa). */
export async function searchProfilesByUsername(query: string, excludeUserId?: string): Promise<PublicProfile[]> {
  const cleaned = query.trim().replace(/^@+/, '');
  if (!cleaned) return [];
  return queryPublicProfiles(q => {
    let request = q.ilike('username', `%${cleaned}%`).limit(10);
    if (excludeUserId) request = request.neq('id', excludeUserId);
    return request;
  });
}

export async function fetchPublicProfile(userId: string): Promise<PublicProfile | null> {
  const rows = await queryPublicProfiles(q => q.eq('id', userId).limit(1));
  return rows[0] ?? null;
}

// ----------------------------------------------------------------------------
// Categories
// ----------------------------------------------------------------------------

export async function fetchCategories(userId: string): Promise<Category[]> {
  const { data, error } = await supabase.from('categories').select('*').eq('userId', userId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'categories');
  return (data ?? []) as Category[];
}

export async function seedDefaultCategories(userId: string, categories: Omit<Category, 'id'>[]) {
  const { error } = await supabase.from('categories').insert(categories.map(c => ({ ...c, userId })));
  if (error) handleSupabaseError(error, OperationType.CREATE, 'categories');
}

export async function createCategory(userId: string, data: Omit<Category, 'id'>) {
  const { error } = await supabase.from('categories').insert({ ...data, userId });
  if (error) handleSupabaseError(error, OperationType.CREATE, 'categories');
}

export async function updateCategory(id: string, data: Partial<Category>) {
  const { error } = await supabase.from('categories').update(data).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'categories');
}

export async function deleteCategory(id: string) {
  const { error } = await supabase.from('categories').delete().eq('id', id);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'categories');
}

// ----------------------------------------------------------------------------
// People
// ----------------------------------------------------------------------------

export async function fetchPeople(userId: string): Promise<Person[]> {
  const { data, error } = await supabase.from('people').select('*').eq('userId', userId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'people');
  return (data ?? []) as Person[];
}

export async function createPerson(userId: string, data: Omit<Person, 'id'>) {
  const { error } = await supabase.from('people').insert({ ...data, userId });
  if (error) handleSupabaseError(error, OperationType.CREATE, 'people');
}

export async function updatePerson(id: string, data: Partial<Person>) {
  const { error } = await supabase.from('people').update(data).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'people');
}

export async function deletePerson(id: string) {
  const { error } = await supabase.from('people').delete().eq('id', id);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'people');
}

// ----------------------------------------------------------------------------
// Cards
// ----------------------------------------------------------------------------

export async function fetchCards(userId: string): Promise<Card[]> {
  const { data, error } = await supabase.from('cards').select('*').eq('userId', userId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'cards');
  return (data ?? []) as Card[];
}

export async function createCard(userId: string, data: Omit<Card, 'id'>) {
  const { error } = await supabase.from('cards').insert({ ...data, userId });
  if (error) handleSupabaseError(error, OperationType.CREATE, 'cards');
}

export async function updateCard(id: string, data: Partial<Card>) {
  const { error } = await supabase.from('cards').update(data).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'cards');
}

export async function deleteCard(id: string) {
  const { error } = await supabase.from('cards').delete().eq('id', id);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'cards');
}

// ----------------------------------------------------------------------------
// Transactions
// ----------------------------------------------------------------------------

export async function fetchTransactions(userId: string): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('userId', userId)
    .order('date', { ascending: false });
  if (error) handleSupabaseError(error, OperationType.LIST, 'transactions');
  return (data ?? []) as Transaction[];
}

export function newTransactionId() {
  return crypto.randomUUID();
}

/** Insere várias transações novas (linhas com id já preenchido) em uma única chamada atômica. */
export async function insertTransactions(rows: Array<Transaction & { userId: string }>) {
  const { error } = await supabase.from('transactions').insert(rows);
  if (error) handleSupabaseError(error, OperationType.CREATE, 'transactions');
}

/** Envia a fila de lançamentos feitos sem internet; linhas que já chegaram antes são ignoradas. */
export async function insertTransactionsIgnoringDuplicates(rows: Array<Transaction & { userId: string }>) {
  const clean = rows.map(({ pendingSync, ...row }) => row);
  const { error } = await supabase.from('transactions').upsert(clean, { onConflict: 'id', ignoreDuplicates: true });
  if (error) handleSupabaseError(error, OperationType.CREATE, 'transactions');
}

export async function updateTransaction(id: string, data: Partial<Transaction>) {
  const { error } = await supabase.from('transactions').update(data).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'transactions');
}

/** Renomeia a categoria em todos os lançamentos que a usam (a categoria é guardada pelo nome). */
export async function renameTransactionCategory(userId: string, oldName: string, newName: string) {
  const { error } = await supabase
    .from('transactions')
    .update({ category: newName })
    .eq('userId', userId)
    .eq('category', oldName);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'transactions');
}

export async function deleteTransactions(ids: string[]) {
  if (ids.length === 0) return;
  const { error } = await supabase.from('transactions').delete().in('id', ids);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'transactions');
}

export async function deleteAllTransactions(userId: string) {
  const { error } = await supabase.from('transactions').delete().eq('userId', userId);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'transactions');
}

/** Apaga TODOS os dados financeiros do usuário: lançamentos, cartões, categorias e pessoas. */
export async function deleteAllUserData(userId: string) {
  const { error: transactionsError } = await supabase.from('transactions').delete().eq('userId', userId);
  if (transactionsError) handleSupabaseError(transactionsError, OperationType.DELETE, 'transactions');

  const { error: cardsError } = await supabase.from('cards').delete().eq('userId', userId);
  if (cardsError) handleSupabaseError(cardsError, OperationType.DELETE, 'cards');

  const { error: categoriesError } = await supabase.from('categories').delete().eq('userId', userId);
  if (categoriesError) handleSupabaseError(categoriesError, OperationType.DELETE, 'categories');

  const { error: peopleError } = await supabase.from('people').delete().eq('userId', userId);
  if (peopleError) handleSupabaseError(peopleError, OperationType.DELETE, 'people');

  // Poupança: se a tabela ainda não existe (SQL não rodado), segue sem erro.
  const { error: savingsError } = await supabase.from('savings').delete().eq('userId', userId);
  if (savingsError && !isMissingSavingsTable(savingsError)) handleSupabaseError(savingsError, OperationType.DELETE, 'savings');
  const { error: banksError } = await supabase.from('savings_banks').delete().eq('userId', userId);
  if (banksError && !isMissingBankColumn(banksError)) handleSupabaseError(banksError, OperationType.DELETE, 'savings_banks');
}

// ----------------------------------------------------------------------------
// Poupança (tabela "savings", ver supabase/savings.sql)
// ----------------------------------------------------------------------------

export type SavingsRow = { id: string; kind: 'deposit' | 'withdraw' | 'yield'; amount: number; date: string; note: string | null; bankId?: string | null; pocketId?: string | null };
export type SavingsPocketRow = { id: string; bankId: string; name: string };
export type SavingsBankRow = { id: string; name: string; color: string };

/** A tabela ainda não existe (SQL não rodado)? */
export const isMissingSavingsTable = (err: unknown) => {
  const m = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  return /could not find the table 'public\.savings'|relation "(public\.)?savings" does not exist/i.test(m);
};
/** Falta a coluna/tabela de bancos (SQL de poupança antigo)? */
const isMissingBankColumn = (err: unknown) => {
  const m = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  return /bankId|savings_banks/i.test(m);
};

/** Falta a coluna/tabela de caixinhas (supabase/savings_pockets.sql não rodado)? */
export const isMissingPocketColumn = (err: unknown) => {
  const m = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  return /pocketId|savings_pockets/i.test(m);
};

/** Devolve os registros e se os SQLs de bancos e de caixinhas já foram rodados. */
export async function fetchSavings(userId: string): Promise<{ rows: SavingsRow[]; banksReady: boolean; pocketsReady: boolean }> {
  const attempts: Array<{ cols: string; banks: boolean; pockets: boolean }> = [
    { cols: 'id, kind, amount, date, note, bankId, pocketId', banks: true, pockets: true },
    { cols: 'id, kind, amount, date, note, bankId', banks: true, pockets: false },
    { cols: 'id, kind, amount, date, note', banks: false, pockets: false },
  ];
  let lastError: unknown = null;
  for (const a of attempts) {
    const res = await supabase.from('savings').select(a.cols).eq('userId', userId).order('date', { ascending: true });
    if (!res.error) return { rows: (res.data ?? []) as unknown as SavingsRow[], banksReady: a.banks, pocketsReady: a.pockets };
    lastError = res.error;
    const missing = a.pockets ? isMissingPocketColumn(res.error) : isMissingBankColumn(res.error);
    if (!missing || isMissingSavingsTable(res.error)) break;
  }
  handleSupabaseError(lastError, OperationType.LIST, 'savings');
  return { rows: [], banksReady: false, pocketsReady: false };
}

export async function insertSaving(userId: string, row: Omit<SavingsRow, 'id'>) {
  const payload: Record<string, unknown> = { userId, kind: row.kind, amount: row.amount, date: row.date, note: row.note };
  if (row.bankId) payload.bankId = row.bankId;
  if (row.pocketId) payload.pocketId = row.pocketId;
  const { data, error } = await supabase.from('savings').insert(payload).select('id, kind, amount, date, note').single();
  if (error) handleSupabaseError(error, OperationType.CREATE, 'savings');
  return data as SavingsRow;
}

export async function updateSaving(id: string, patch: Partial<Omit<SavingsRow, 'id'>>) {
  const { error } = await supabase.from('savings').update(patch).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'savings');
}

export async function deleteSaving(id: string) {
  const { error } = await supabase.from('savings').delete().eq('id', id);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'savings');
}

export async function fetchSavingsBanks(userId: string): Promise<SavingsBankRow[]> {
  const { data, error } = await supabase.from('savings_banks').select('id, name, color').eq('userId', userId).order('createdAt', { ascending: true });
  if (error) handleSupabaseError(error, OperationType.LIST, 'savings_banks');
  return (data ?? []) as SavingsBankRow[];
}

export async function insertSavingsBank(userId: string, bank: Omit<SavingsBankRow, 'id'>) {
  const { data, error } = await supabase.from('savings_banks').insert({ userId, ...bank }).select('id, name, color').single();
  if (error) handleSupabaseError(error, OperationType.CREATE, 'savings_banks');
  return data as SavingsBankRow;
}

export async function updateSavingsBank(id: string, patch: Partial<Omit<SavingsBankRow, 'id'>>) {
  const { error } = await supabase.from('savings_banks').update(patch).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'savings_banks');
}

export async function fetchSavingsPockets(userId: string): Promise<SavingsPocketRow[]> {
  const { data, error } = await supabase.from('savings_pockets').select('id, bankId, name').eq('userId', userId).order('createdAt', { ascending: true });
  if (error) handleSupabaseError(error, OperationType.LIST, 'savings_pockets');
  return (data ?? []) as SavingsPocketRow[];
}

export async function insertSavingsPocket(userId: string, pocket: Omit<SavingsPocketRow, 'id'>) {
  const { data, error } = await supabase.from('savings_pockets').insert({ userId, ...pocket }).select('id, bankId, name').single();
  if (error) handleSupabaseError(error, OperationType.CREATE, 'savings_pockets');
  return data as SavingsPocketRow;
}

export async function updateSavingsPocket(id: string, patch: Partial<Omit<SavingsPocketRow, 'id' | 'bankId'>>) {
  const { error } = await supabase.from('savings_pockets').update(patch).eq('id', id);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'savings_pockets');
}

/** Apagar uma caixinha não apaga os registros: eles voltam para "sem caixinha" (set null no banco de dados). */
export async function deleteSavingsPocket(id: string) {
  const { error } = await supabase.from('savings_pockets').delete().eq('id', id);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'savings_pockets');
}

/** Apagar um banco apaga também os registros dele (cascata no banco de dados). */
export async function deleteSavingsBank(id: string) {
  const { error } = await supabase.from('savings_banks').delete().eq('id', id);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'savings_banks');
}

// ----------------------------------------------------------------------------
// Categoria escolhida para movimentações compartilhadas (supabase/shared_categories.sql)
// ----------------------------------------------------------------------------

export const isMissingSharedCategories = (err: unknown) => {
  const m = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  return /shared_categories/i.test(m) && /schema cache|does not exist|could not find the table/i.test(m);
};

export async function fetchSharedCategories(userId: string): Promise<Record<string, string>> {
  const { data, error } = await supabase.from('shared_categories').select('sourceKey, category').eq('userId', userId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'shared_categories');
  const map: Record<string, string> = {};
  (data ?? []).forEach((r: { sourceKey: string; category: string }) => { map[r.sourceKey] = r.category; });
  return map;
}

/** category = null volta ao automático. */
export async function saveSharedCategory(userId: string, sourceKey: string, category: string | null) {
  if (category === null) {
    const { error } = await supabase.from('shared_categories').delete().eq('userId', userId).eq('sourceKey', sourceKey);
    if (error) handleSupabaseError(error, OperationType.DELETE, 'shared_categories');
    return;
  }
  const { error } = await supabase.from('shared_categories').upsert({ userId, sourceKey, category, updatedAt: new Date().toISOString() }, { onConflict: 'userId,sourceKey' });
  if (error) handleSupabaseError(error, OperationType.WRITE, 'shared_categories');
}

export async function fetchSeriesSiblings(userId: string, seriesId: string): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('userId', userId)
    .eq('seriesId', seriesId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'transactions');
  return (data ?? []) as Transaction[];
}

export async function fetchByDescriptionAndAmount(
  userId: string,
  description: string,
  amount: number
): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('userId', userId)
    .eq('description', description)
    .eq('amount', amount);
  if (error) handleSupabaseError(error, OperationType.LIST, 'transactions');
  return (data ?? []) as Transaction[];
}

export async function fetchLinkedToCard(userId: string, seriesId: string): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('userId', userId)
    .eq('seriesId', seriesId)
    .eq('linkedToCard', true);
  if (error) handleSupabaseError(error, OperationType.LIST, 'transactions');
  return (data ?? []) as Transaction[];
}

export async function fetchLinkedTransactions(userId: string, linkedTransactionId: string): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('userId', userId)
    .eq('linkedTransactionId', linkedTransactionId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'transactions');
  return (data ?? []) as Transaction[];
}

// ----------------------------------------------------------------------------
// Compartilhamento com pessoas vinculadas (ver supabase/sharing.sql)
// ----------------------------------------------------------------------------

/** Movimentações de outros usuários em que fui associado (a RLS só devolve as compartilhadas comigo). */
export async function fetchSharedTransactions(userId: string): Promise<Array<Transaction & { userId: string }>> {
  const { data, error } = await supabase.from('transactions').select('*').neq('userId', userId);
  if (error) handleSupabaseError(error, OperationType.LIST, 'transactions');
  return (data ?? []) as Array<Transaction & { userId: string }>;
}

/** Ids das "pessoas" (nos cadastros de outros usuários) que apontam para mim. */
export async function fetchMySharedPeople(): Promise<Array<{ id: string; userId: string }>> {
  const { data, error } = await supabase.rpc('my_shared_people');
  if (error) handleSupabaseError(error, OperationType.LIST, 'people');
  return (data ?? []) as Array<{ id: string; userId: string }>;
}

export async function fetchPublicProfiles(ids: string[]): Promise<PublicProfile[]> {
  if (ids.length === 0) return [];
  return queryPublicProfiles(q => q.in('id', ids));
}

export async function fetchNotifications(userId: string): Promise<AppNotification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('userId', userId)
    .order('createdAt', { ascending: false })
    .limit(50);
  if (error) handleSupabaseError(error, OperationType.LIST, 'notifications');
  return (data ?? []) as AppNotification[];
}

export async function markNotificationsRead(ids: string[]) {
  if (ids.length === 0) return;
  const { error } = await supabase.from('notifications').update({ read: true }).in('id', ids);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'notifications');
}

export async function fetchConsent(consentId: string): Promise<PersonConsent | null> {
  const { data, error } = await supabase.from('person_consents').select('*').eq('id', consentId).maybeSingle();
  if (error) handleSupabaseError(error, OperationType.GET, 'person_consents');
  return data as PersonConsent | null;
}

export async function respondConsent(consentId: string, status: 'accepted' | 'declined') {
  const { error } = await supabase.from('person_consents').update({ status }).eq('id', consentId);
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'person_consents');
}

/** Aviso a quem criou a movimentação compartilhada que eu já paguei (ver supabase/shared_payments.sql). */
export async function signalSharedPayment(transactionId: string) {
  const { error } = await supabase.rpc('signal_shared_payment', { tx: transactionId });
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'transactions');
}

/** Quem criou a movimentação não reconhece o "já paguei": volta a ficar em aberto e a pessoa é avisada. */
export async function rejectSharedPayment(transactionId: string, payerUserId: string) {
  const { error } = await supabase.rpc('reject_shared_payment', { tx: transactionId, payer: payerUserId });
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'transactions');
}

/** Pedidos de alteração de valor em que sou quem criou a movimentação ou quem pediu (a RLS só devolve os meus). */
export async function fetchValueChangeRequests(): Promise<ValueChangeRequest[]> {
  const { data, error } = await supabase
    .from('value_change_requests')
    .select('*')
    .order('createdAt', { ascending: false })
    .limit(200);
  if (error) handleSupabaseError(error, OperationType.LIST, 'value_change_requests');
  return ((data ?? []) as ValueChangeRequest[]).map(r => ({ ...r, currentAmount: Number(r.currentAmount), proposedAmount: Number(r.proposedAmount), currentTotal: r.currentTotal == null ? null : Number(r.currentTotal), proposedTotal: r.proposedTotal == null ? null : Number(r.proposedTotal) }));
}

/** Quem foi associado pede para mudar o valor da sua parte; quem criou decide (ver supabase/value_change_requests.sql). */
export async function requestValueChange(transactionId: string, amount: number, reason?: string, total?: number | null) {
  const { error } = await supabase.rpc('request_value_change', { tx: transactionId, new_amount: amount, reason: reason?.trim() || null, new_total: total ?? null });
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'value_change_requests');
}

export async function respondValueChange(requestId: string, accept: boolean) {
  const { error } = await supabase.rpc('respond_value_change', { req: requestId, accept });
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'value_change_requests');
}

export async function cancelValueChange(requestId: string) {
  const { error } = await supabase.rpc('cancel_value_change', { req: requestId });
  if (error) handleSupabaseError(error, OperationType.UPDATE, 'value_change_requests');
}

export async function deleteNotifications(ids: string[]) {
  if (ids.length === 0) return;
  const { error } = await supabase.from('notifications').delete().in('id', ids);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'notifications');
}

// ----------------------------------------------------------------------------
// Notificações no celular (ver supabase/push_notifications.sql)
// ----------------------------------------------------------------------------

export async function savePushSubscription(userId: string, sub: PushSubscriptionJSON) {
  const { error } = await supabase.from('push_subscriptions').upsert({
    userId,
    endpoint: sub.endpoint,
    p256dh: sub.keys?.p256dh,
    auth: sub.keys?.auth,
    userAgent: navigator.userAgent
  }, { onConflict: 'endpoint' });
  if (error) handleSupabaseError(error, OperationType.WRITE, 'push_subscriptions');
}

export async function deletePushSubscription(endpoint: string) {
  const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) handleSupabaseError(error, OperationType.DELETE, 'push_subscriptions');
}
