/**
 * @module domains/inbox/hooks/useInboxOnYouCount
 *
 * The ONE "waiting on you" count (Direction C, D6): the Inbox tab badge,
 * Today's NeedsAttentionCard and the Inbox "On you" segment all read it, so
 * they can never disagree. `undefined` while the inbox is loading or
 * errored — a count is a fact, and an ungated one invites acting on nothing.
 */
import { useInboxItems } from '@/src/domains/inbox/hooks/useInboxItems';
import { bucketOf } from '@/src/domains/inbox/utils/buildInboxItems';

export function useInboxOnYouCount(): number | undefined {
  const { items, isLoading, isError } = useInboxItems();
  if (isLoading || isError) return undefined;
  return items.filter(item => bucketOf(item) === 'on_you').length;
}
