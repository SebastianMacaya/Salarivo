export type TelegramState =
  | { status: 'disconnected' }
  | { status: 'pending'; username: string; link?: string }
  | { status: 'connected'; username: string; photos?: boolean; ticketAi?: boolean; paymentDetails?: boolean; activationPending?: boolean;
      phone?: 'unset' | 'required' | 'verified' };

// Only expose the expected bot and its one-time invitation to the view.
export function telegramState(data: unknown): TelegramState {
  if (!data || typeof data !== 'object') throw new Error();
  const { status, username, link } = data as Record<string, unknown>;
  if (status === 'disconnected') return { status };
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{5,32}$/.test(username)) throw new Error();
  if (status === 'connected') {
    const { photos, ticketAi, paymentDetails, activationPending, phone } = data as Record<string, unknown>;
    if ((photos !== undefined && typeof photos !== 'boolean')
      || (ticketAi !== undefined && typeof ticketAi !== 'boolean')
      || (paymentDetails !== undefined && typeof paymentDetails !== 'boolean')
      || (activationPending !== undefined && typeof activationPending !== 'boolean')
      || (phone !== undefined && phone !== 'unset' && phone !== 'required' && phone !== 'verified')) throw new Error();
    return { status, username, ...(photos !== undefined && { photos }),
      ...(ticketAi !== undefined && { ticketAi }),
      ...(paymentDetails !== undefined && { paymentDetails }),
      ...(activationPending !== undefined && { activationPending }), ...(phone !== undefined && { phone }) };
  }
  if (status !== 'pending') throw new Error();
  if (link === undefined) return { status, username };
  const prefix = 'https://t.me/' + username + '?start=';
  if (typeof link !== 'string' || !link.startsWith(prefix) || !/^[a-zA-Z0-9_-]{32}$/.test(link.slice(prefix.length))) {
    throw new Error();
  }
  return { status, username, link };
}
