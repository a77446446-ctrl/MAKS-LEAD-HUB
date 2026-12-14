// Читаем только DOM одного сообщения. Анимации реакций MAX представлены canvas.
async ({ messages, budgetMs }) => {
  const norm = value => String(value || '').replace(/\s+/g, ' ').trim();
  const hasEmojiGlyph = value => /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u2600-\u27BF])/u.test(value);
  let iconBytes = 0;
  const images = new Set();
  const results = new Array(messages.length).fill(null);
  const deadline = Date.now() + Math.min(12000, budgetMs);
  const wrapperTime = wrapper => norm(wrapper.querySelector('.bubbleContent > .meta')?.textContent).match(/\b((?:[01]?\d|2[0-3]):[0-5]\d)\b/)?.[1] || '';
  const wrapperHasId = (node, id) => {
    if (!id) return false;
    const hit = el => [el?.getAttribute('data-mid'), el?.getAttribute('data-id'), el?.getAttribute('data-message-id')].includes(id);
    if (hit(node) || hit(node.closest('[data-mid], [data-id], [data-message-id]'))) return true;
    try {
      return Boolean(node.querySelector(`[data-mid="${CSS.escape(id)}"], [data-id="${CSS.escape(id)}"], [data-message-id="${CSS.escape(id)}"]`));
    } catch { return false; }
  };
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const wrappers = Array.from(document.querySelectorAll('.messageWrapper'));
    const original = norm(message.text.split('\n\nКонтакты (ссылки): ')[0]);
    const isMediaOnly = original === 'Медиапубликация';
    const matchesWrapper = node => {
      const body = node.querySelector('.bubbleContent > .text');
      const text = body && norm(body.innerText || body.textContent);
      if (isMediaOnly) return !text && Boolean(node.querySelector('.bubbleContent > .media'));
      if (!text) return false;
      return text === original || norm(node.innerText) === original;
    };
    const matches = wrappers.filter(matchesWrapper);
    const indexed = matches.filter(node => message.domIndex != null
      && node.closest('[data-index]')?.getAttribute('data-index') === message.domIndex);
    const byId = message.id ? matches.filter(node => wrapperHasId(node, message.id)) : [];
    let matched = byId.length === 1 ? byId : indexed.length === 1 ? indexed : matches;
    if (matched.length > 1 && message.engagement?.time) {
      const byTime = matched.filter(node => wrapperTime(node) === message.engagement.time);
      if (byTime.length >= 1) matched = byTime;
    }
    if (matched.length > 1 && (message.prevText || message.nextText)) {
      const byNeighbor = matched.filter(node => {
        const pos = wrappers.indexOf(node);
        if (pos < 0) return false;
        const prev = pos > 0 ? norm(wrappers[pos - 1].querySelector('.bubbleContent > .text')?.innerText || wrappers[pos - 1].innerText).slice(0, 140) : '';
        const next = pos + 1 < wrappers.length ? norm(wrappers[pos + 1].querySelector('.bubbleContent > .text')?.innerText || wrappers[pos + 1].innerText).slice(0, 140) : '';
        const prevOk = !message.prevText || (message.prevText === 'Медиапубликация' ? !prev : prev === message.prevText);
        const nextOk = !message.nextText || (message.nextText === 'Медиапубликация' ? !next : next === message.nextText);
        return prevOk && nextOk;
      });
      if (byNeighbor.length === 1) matched = byNeighbor;
    }
    if (matched.length !== 1) continue;
    let root = matched[0];
    const icon = button => {
      const labelCandidate = button.querySelector('img[alt]')?.getAttribute('alt')
        ?? button.querySelector('img[aria-label]')?.getAttribute('aria-label')
        ?? button.querySelector('.animoji')?.getAttribute('aria-label')
        ?? button.getAttribute('aria-label');
      const trimmedLabel = labelCandidate ? norm(labelCandidate) : '';
      if (trimmedLabel && trimmedLabel.length <= 32 && hasEmojiGlyph(trimmedLabel)) return { emoji: trimmedLabel };
      const clone = button.cloneNode(true);
      clone.querySelectorAll('.counter').forEach(el => el.remove());
      const inlineEmoji = norm(clone.textContent);
      if (inlineEmoji && inlineEmoji.length <= 16 && hasEmojiGlyph(inlineEmoji)) return { emoji: inlineEmoji };
      const source = button.querySelector('canvas') || button.querySelector('img');
      try {
        const isCanvas = source?.tagName === 'CANVAS';
        const w = isCanvas ? source.width : source?.naturalWidth;
        const h = isCanvas ? source.height : source?.naturalHeight;
        if (source && (isCanvas || source.complete) && w > 0 && h > 0 && w <= 512 && h <= 512) {
          // Прозрачный кадр не подменяет реакцию пустым изображением.
          const copy = document.createElement('canvas');
          copy.width = 32; copy.height = 32;
          const context = copy.getContext('2d');
          context.drawImage(source, 0, 0, 32, 32);
          const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
          if (pixels && pixels.some((value, idx) => idx % 4 === 3 && value > 0)) {
            const image = copy.toDataURL('image/png');
            if (image.length <= 12000 && (images.has(image) || iconBytes + image.length <= 512000)) {
              if (!images.has(image)) { images.add(image); iconBytes += image.length; }
              return { image };
            }
          }
        }
      } catch { /* Недоступный кадр оставляем без выдуманного эмодзи. */ }
      return {};
    };
    const readReactions = target => Array.from(target.querySelectorAll('button.reaction')).slice(0, 16).map(button => ({
      count: norm(button.querySelector('.counter')?.textContent), ...icon(button),
    }));
    let reactions = readReactions(root);
    if (reactions.some(item => !item.emoji && !item.image) && Date.now() < deadline) {
      root.querySelector('button.reaction')?.scrollIntoView({ block: 'center', behavior: 'instant' });
      const until = Math.min(deadline, Date.now() + 1000);
      while (Date.now() < until && reactions.some(item => !item.emoji && !item.image)) {
        await new Promise(resolve => setTimeout(resolve, 100));
        // После прокрутки виртуальный список MAX мог перерисовать узел — повторно проверяем текст.
        if (!document.contains(root) || !matchesWrapper(root)) {
          const refreshed = Array.from(document.querySelectorAll('.messageWrapper')).filter(matchesWrapper);
          if (refreshed.length !== 1) { root = null; break; }
          root = refreshed[0];
        }
        reactions = readReactions(root);
      }
    }
    if (!root || !matchesWrapper(root)) continue;
    const body = root.querySelector('.bubbleContent > .text');
    const meta = root.querySelector('.bubbleContent > .meta');
    const time = norm(meta?.querySelector('time, .time')?.textContent || meta?.textContent).match(/(?:^|[^\d])((?:[01]?\d|2[0-3]):[0-5]\d)(?!\d)/)?.[1];
    const comments = Array.from(root.querySelectorAll('.inlineKeyboard button')).map(button =>
      (button.getAttribute('aria-label') || button.textContent).match(/Комментарии\s*\(([\d\s]+)\)/i)?.[1]).find(Boolean);
    const links = message.text.includes('\n\nКонтакты (ссылки): ')
      ? '\n\nКонтакты (ссылки): ' + message.text.split('\n\nКонтакты (ссылки): ').slice(1).join('\n\nКонтакты (ссылки): ') : '';
    const views = meta?.querySelector('.views, [aria-label*="просмотр" i], [title*="просмотр" i]');
    const viewCount = norm(views?.textContent || views?.getAttribute('aria-label') || views?.getAttribute('title'))
      .match(/\d[\d\s]*(?:[.,]\d{1,2})?\s*[KКMМ]?/iu)?.[0].trim();
    results[index] = { body: body ? (body.innerText || body.textContent).trim() + links : original, reactions,
      views: viewCount, ...(time ? { time } : {}), comments };
  }
  return results;
}
