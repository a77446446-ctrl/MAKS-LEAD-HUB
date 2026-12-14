// Один контейнер MAX — одна публикация. Счётчики и цитаты не становятся отдельными лидами.
() => {
  const history = document.querySelector('.history');
  if (!history) return null;
  const norm = value => String(value || '').replace(/\s+/g, ' ').trim();
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Moscow' }));
  const dateLabel = text => {
    text = norm(text).toLowerCase();
    if (text === 'сегодня' || text === 'вчера') {
      const date = new Date(today); date.setDate(date.getDate() - Number(text === 'вчера'));
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()];
    }
    const match = text.match(/^(\d{1,2})\s+([а-я]+)(?:\s+(\d{4}))?$/);
    if (!match || !months.includes(match[2])) return null;
    let year = Number(match[3] || today.getFullYear());
    if (!match[3] && months.indexOf(match[2]) > today.getMonth()) year--;
    return [year, months.indexOf(match[2]) + 1, Number(match[1])];
  };
  let day = null;
  let firstDivider = null;
  const rows = [];
  for (const node of history.querySelectorAll('.capsuleSeparator, .messageWrapper')) {
    if (node.matches('.capsuleSeparator')) {
      day = dateLabel(node.textContent) || day;
      if (day && !firstDivider) firstDivider = day;
      continue;
    }
    const body = node.querySelector('.bubbleContent > .text');
    const hasMedia = !!node.querySelector('.bubbleContent > .media');
    const text = (body?.innerText || body?.textContent || '').trim();
    if (!text && !hasMedia) continue;
    const time = norm(node.querySelector('.bubbleContent > .meta')?.textContent).match(/\b((?:[01]?\d|2[0-3]):[0-5]\d)\b/)?.[1];
    const publishedAt = day && time ? new Date(`${day[0]}-${String(day[1]).padStart(2, '0')}-${String(day[2]).padStart(2, '0')}T${time.padStart(5, '0')}:00+03:00`).toISOString() : undefined;
    const links = [...new Set(Array.from(body?.querySelectorAll('a[href]') || [])
      .map(a => a.href)
      .filter(url => /^https?:\/\//i.test(url) && !/(?:t\.me\/(?:\+|joinchat|c\/|share)|t\.me\/[a-zA-Z0-9_]+\/\d+)/i.test(url)))];
    const content = (text || 'Медиапубликация') + (links.length ? '\n\nКонтакты (ссылки): ' + links.join(' , ') : '');
    const ancestorIdNode = node.closest('[data-mid], [data-id], [data-message-id]');
    const idNode = node.matches('[data-mid], [data-id], [data-message-id]')
      ? node
      : node.querySelector('[data-mid], [data-id], [data-message-id]');
    const messageId = node.getAttribute('data-mid')
      || node.getAttribute('data-id')
      || node.getAttribute('data-message-id')
      || idNode?.getAttribute('data-mid')
      || idNode?.getAttribute('data-id')
      || idNode?.getAttribute('data-message-id')
      || ancestorIdNode?.getAttribute('data-mid')
      || ancestorIdNode?.getAttribute('data-id')
      || ancestorIdNode?.getAttribute('data-message-id')
      || undefined;
    rows.push({
      text: content,
      id: messageId,
      domIndex: node.closest('[data-index]')?.getAttribute('data-index'),
      engagement: { body: content, reactions: [], time, publishedAt },
    });
  }
  const cleanAnchor = (value) => norm(String(value || '').split('\n\nКонтакты (ссылки): ')[0]).slice(0, 140);
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) rows[i].prevText = cleanAnchor(rows[i - 1].text);
    if (i + 1 < rows.length) rows[i].nextText = cleanAnchor(rows[i + 1].text);
  }
  // При виртуализации начало списка бывает без разделителя даты.
  if (firstDivider) {
    const startDay = new Date(firstDivider[0], firstDivider[1] - 1, firstDivider[2] - 1);
    for (const row of rows) {
      if (row.engagement.publishedAt) break;
      const time = row.engagement.time;
      if (time) {
        row.engagement.publishedAt = new Date(
          [startDay.getFullYear(), String(startDay.getMonth() + 1).padStart(2, '0'), String(startDay.getDate()).padStart(2, '0')].join('-')
          + 'T' + time.padStart(5, '0') + ':00+03:00',
        ).toISOString();
      }
    }
  }
  return rows.slice(-100);
}
