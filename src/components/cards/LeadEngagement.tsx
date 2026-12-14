import { Clock, Eye, MessageCircle } from 'lucide-react';
import type { LeadEngagement as Engagement } from '@/lib/lead-engagement';

export function LeadEngagement({
  value,
  headerTime,
  showChatMeta = true,
}: {
  value?: Engagement | null;
  headerTime?: string | null;
  showChatMeta?: boolean;
}) {
  const reactions = value?.reactions.filter(reaction => reaction.image || reaction.emoji) || [];
  const visibleComments = showChatMeta ? value?.comments : undefined;
  const visibleTime = showChatMeta ? value?.time : undefined;
  if (!value?.show || (!reactions.length && !value.views && !visibleComments && !visibleTime)) return null;
  const timeDiffersFromHeader = Boolean(visibleTime && headerTime && visibleTime !== headerTime);
  return <div className="mb-4 flex flex-wrap items-center justify-between gap-2" aria-label="Статистика сообщения в MAX">
    {reactions.length > 0 && <div className="flex flex-wrap gap-1.5">
      {reactions.map((reaction, index) => <span key={index} className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-zinc-700">
        {reaction.image
          // Маленький PNG извлечён из canvas MAX; внешних запросов здесь нет.
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={reaction.image} width={20} height={20} alt="Реакция" />
          : <span className="text-base leading-none">{reaction.emoji}</span>}
        {reaction.count}
      </span>)}
    </div>}
    <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
      {visibleComments && <span className="inline-flex items-center gap-1.5"><MessageCircle size={14} />Комментарии: {visibleComments}</span>}
      {value.views && <span className="inline-flex items-center gap-1" title="Просмотры в MAX"><Eye size={14} />{value.views}</span>}
      {visibleTime && (
        <span className="inline-flex items-center gap-1" title="Время сообщения в исходном чате MAX">
          <Clock size={13} />
          {timeDiffersFromHeader ? `в чате ${visibleTime}` : visibleTime}
        </span>
      )}
    </div>
  </div>;
}
