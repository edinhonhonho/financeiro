/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type TransactionType = 'income' | 'expense' | 'card_purchase';

export type RecurrenceType = 'none' | 'monthly' | 'weekly' | 'yearly';

export interface TransactionAssignment {
  personId: string;
  amount: number;
  // true/ausente = a pessoa te deve essa parte; false = você deve a ela.
  owedByPerson?: boolean | null;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  description: string;
  amount: number;
  date: string; // ISO format
  category: string;
  recurrence: RecurrenceType;
  recurrenceEndDate?: string | null; // ISO format
  installments?: {
    total: number;
    current: number;
  } | null;
  status: 'planned' | 'actual';
  cardId?: string | null;
  payerPayee: string; // Keep for simple cases/compatibility
  assignments?: TransactionAssignment[];
  linkedToCard?: boolean;
  linkedTransactionId?: string | null;
  seriesId?: string | null;
  actualDate?: string | null; // ISO format for when it was actually paid/received
  // Direção do vínculo com a pessoa em payerPayee/assignments: false = eu pago
  // pra ela (aparece em Pessoas como algo que eu devo); null/undefined/true =
  // ela me deve (comportamento padrão, receita vinculada é criada).
  owedByPerson?: boolean | null;
  // Quando quem foi associado avisou que já pagou (movimentação compartilhada).
  sharedPaidAt?: string | null;
  categoryId?: string | null;
  // Só no aparelho: criado sem internet e ainda não enviado (nunca vai para o banco).
  pendingSync?: boolean;
  // Quando o registro foi criado no banco (usado para desempatar a ordem).
  createdAt?: string;
  // Só nas movimentações que outra pessoa associou a mim (somente leitura): categoria que a
  // pessoa usou e a chave (série ou lançamento) para guardar a categoria que eu escolher.
  sharedOwnerCategory?: string | null;
  sharedKey?: string | null;
  // Nas movimentações espelhadas: valor total da compra dividida (a minha parte é `amount`); null quando não há divisão.
  sharedTotal?: number | null;
}

export interface Person {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  image?: string;
  visible?: boolean;
  // Pessoa temporária: só tem nome, não existe no cadastro e aparece em Pessoas apenas nos meses com valores.
  temporary?: boolean;
  linkedUserId?: string | null;
  color?: string | null;
}

export interface UserProfile {
  id: string;
  nickname: string;
  email: string;
  photoURL?: string;
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  notificationPrefs?: Partial<Record<NotificationPrefKey, boolean>> | null;
}

export type NotificationPrefKey = 'shared' | 'payments' | 'due' | 'cards' | 'budget';

export interface PublicProfile {
  id: string;
  nickname: string | null;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  photoURL?: string | null;
}

export interface Card {
  id: string;
  name: string;
  limit: number;
  closingDay: number;
  dueDay: number;
  color: string;
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
  monthlyBudget?: number | null;
}

export interface PersonConsent {
  id: string;
  ownerId: string;
  targetUserId: string;
  status: 'pending' | 'accepted' | 'declined';
}

export interface AppNotification {
  id: string;
  userId: string;
  fromUserId?: string | null;
  type: 'consent_request' | 'assigned' | 'consent_response' | 'payment_signal' | 'payment_rejected' | 'due_reminder' | 'card_reminder' | 'budget_alert' | 'value_change_request' | 'value_change_accepted' | 'value_change_rejected';
  title: string;
  body?: string | null;
  transactionId?: string | null;
  consentId?: string | null;
  // Pedido de alteração de valor a que o aviso se refere (ver supabase/value_change_requests.sql).
  requestId?: string | null;
  read: boolean;
  createdAt: string;
}

/** Pedido de quem foi associado a uma movimentação para mudar o valor da sua parte. */
export interface ValueChangeRequest {
  id: string;
  transactionId: string;
  ownerId: string;
  requesterId: string;
  currentAmount: number;
  proposedAmount: number;
  // Quando o pedido é para mudar o total da compra (a parte acompanha na mesma proporção).
  currentTotal?: number | null;
  proposedTotal?: number | null;
  note?: string | null;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt: string;
  resolvedAt?: string | null;
}
