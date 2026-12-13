// Дополняет уже найденный текст: не меняет селекторы и правила основного парсера.
async (input) => {
  const messages = Array.isArray(input) ? input : input.messages;
  const budgetMs = Array.isArray(input) ? 30000 : Math.max(0, Math.min(30000, input.budgetMs));
  const textSelector = '[class*="MessageText"], [class*="messageText"], .text-content, [class*="text-content"]';
  const boundarySelector = '[data-mid], [role="article"], article, div[data-id], .MessageList .Message, .messageWrapper, [class*="messageItem"], [class*="MessageItem"], [class*="message-item"]';
  const candidateSelector = '[data-mid], [role="article"], article, div[data-id], .MessageList .Message, [class*="Message"], [class*="message"], ' + textSelector;
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const textOf = node => normalize(node.innerText || node.textContent);
  const visible = node => { const box = node.getBoundingClientRect(); return box.width > 150 && box.height > 0; };
  const baseExcluded = '[class*="avatar" i], [class*="sticker" i], [class*="emoji" i], [class*="link-preview" i], [class*="linkPreview" i], [class*="urlPreview" i]';
  const excluded = baseExcluded + ', .video, video';
  const isRemoteOrBlob = url => typeof url === 'string' && /^(https:\/\/|blob:)/.test(url);
  const inspect = container => {
    const entries = [];
    // В MAX img появляется внутри image-placeholder только после прокрутки к фото.
    // Миниатюрный data:image фон заглушки не является исходной фотографией.
    for (const node of container.querySelectorAll('*')) {
      if (entries.length >= 6) break;
      if (node.closest(excluded)) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 100 || box.height < 60) continue;
      if (node.matches('.image-placeholder') || node.tagName === 'IMG') {
        if (node.tagName === 'IMG' && node.closest('.image-placeholder')) continue;
        const img = node.tagName === 'IMG' ? node : node.querySelector('img');
        const url = img && img.complete && img.naturalWidth >= 120 && img.naturalHeight >= 80 ? img.currentSrc || img.src : null;
        entries.push({ target: node, url });
      } else {
        const background = getComputedStyle(node).backgroundImage;
        for (const match of background.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g)) {
          const url = match[1] ?? match[2] ?? match[3].trim();
          if (isRemoteOrBlob(url) && entries.length < 6) entries.push({ target: node, url });
        }
      }
    }
    return { urls: [...new Set(entries.map(entry => entry.url).filter(Boolean))], pending: entries.filter(entry => !entry.url).map(entry => entry.target) };
  };
  const inspectVideo = container => {
    const videos = Array.from(container.querySelectorAll('.video, video')).filter(node => {
      if (node.closest(baseExcluded)) return false;
      const outerVideo = node.tagName === 'VIDEO' ? node.parentElement?.closest('.video') : null;
      if (outerVideo && container.contains(outerVideo)) return false;
      const box = node.getBoundingClientRect();
      return box.width >= 100 && box.height >= 60;
    });
    if (!videos.length) return null;
    const target = videos[0];
    const videoEl = target.tagName === 'VIDEO' ? target : target.querySelector('video');
    const poster = videoEl?.getAttribute('poster') || '';
    if (isRemoteOrBlob(poster)) return { urls: [poster], pending: [] };
    for (const child of [target, ...Array.from(target.querySelectorAll('img, .image-placeholder, [style*="background-image"]'))]) {
      if (child.tagName === 'IMG') {
        const src = child.currentSrc || child.src;
        if (child.complete && child.naturalWidth >= 120 && child.naturalHeight >= 80 && isRemoteOrBlob(src)) {
          return { urls: [src], pending: [] };
        }
        return { urls: [], pending: [], pendingVideo: target };
      }
      if (child.matches('.image-placeholder')) {
        const img = child.querySelector('img');
        const src = img && (img.currentSrc || img.src);
        if (img && img.complete && img.naturalWidth >= 120 && img.naturalHeight >= 80 && isRemoteOrBlob(src)) {
          return { urls: [src], pending: [] };
        }
        return { urls: [], pending: [], pendingVideo: target };
      }
      const bg = getComputedStyle(child).backgroundImage;
      for (const match of bg.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g)) {
        const url = match[1] ?? match[2] ?? match[3].trim();
        if (isRemoteOrBlob(url)) return { urls: [url], pending: [] };
      }
    }
    return {
      urls: [],
      pending: [],
      videoTarget: target,
      videoReady: Boolean(videoEl && videoEl.readyState >= 2 && videoEl.videoWidth >= 100 && videoEl.videoHeight >= 60),
    };
  };
  const inspectOrVideo = container => {
    const state = inspect(container);
    if (state.urls.length || state.pending.length) return { container, ...state };
    const video = inspectVideo(container);
    return video ? { container, ...video } : { container, ...state };
  };
  const captureVideoPreview = target => {
    const videoEl = target.tagName === 'VIDEO' ? target : target.querySelector('video');
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth >= 100 && videoEl.videoHeight >= 60) {
      try {
        const scale = Math.min(1, 1280 / videoEl.videoWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(100, Math.round(videoEl.videoWidth * scale));
        canvas.height = Math.max(60, Math.round(videoEl.videoHeight * scale));
        const context = canvas.getContext('2d');
        if (context) {
          context.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          if (dataUrl.startsWith('data:image/jpeg;base64,')) return { videoDataUrl: dataUrl };
        }
      } catch { /* Внешний поток без CORS перехватываем снимком видимого блока ниже. */ }
    }
    const rect = target.getBoundingClientRect();
    const x = Math.max(0, rect.left);
    const y = Math.max(0, rect.top);
    const right = Math.min(window.innerWidth || 0, rect.right);
    const bottom = Math.min(window.innerHeight || 0, rect.bottom);
    const width = Math.floor(right - x);
    const height = Math.floor(bottom - y);
    if (width >= 100 && height >= 60) {
      return { videoClip: { x: Math.floor(x), y: Math.floor(y), width, height } };
    }
    return {};
  };
  const wrapperMatchesText = (wrapper, expectedTexts, isMediaOnly) => {
    const body = wrapper.querySelector('.bubbleContent > .text');
    const bodyText = body ? textOf(body) : '';
    if (isMediaOnly) return !bodyText && Boolean(wrapper.querySelector('.bubbleContent > .media'));
    if (bodyText && expectedTexts.includes(bodyText)) return true;
    const full = textOf(wrapper);
    return Boolean(full && expectedTexts.includes(full));
  };
  const locate = message => {
    const candidates = Array.from(document.querySelectorAll(candidateSelector));
    const text = normalize(message.text.split('\n\nКонтакты (ссылки): ')[0]);
    if (!text) return { urls: [] };
    const stableBody = normalize(message.engagement?.body?.split('\n\nКонтакты (ссылки): ')[0]);
    const expectedTexts = [...new Set([stableBody, text].filter(Boolean))];
    const isMediaOnly = text === 'Медиапубликация' && (!stableBody || stableBody === 'Медиапубликация');

    // Индекс может сместиться при виртуальной прокрутке MAX: всегда подтверждаем текст внутри обёртки.
    if (message.domIndex != null) {
      const rows = Array.from(document.querySelectorAll('.history [data-index]'))
        .filter(node => node.getAttribute('data-index') === message.domIndex);
      const wrappers = rows
        .flatMap(node => Array.from(node.querySelectorAll('.messageWrapper')))
        .filter(wrapper => wrapperMatchesText(wrapper, expectedTexts, isMediaOnly));
      if (wrappers.length === 1) return inspectOrVideo(wrappers[0]);
      if (wrappers.length > 1) return { urls: [], error: 'Не удалось однозначно связать фотографии с сообщением MAX' };
    }
    // Счётчики меняются во время загрузки фото. Сопоставляем стабильное тело сообщения,
    // сохраняя границу messageWrapper и проверку единственности совпадения.
    if (stableBody || isMediaOnly) {
      const wrappers = Array.from(document.querySelectorAll('.messageWrapper'))
        .filter(node => wrapperMatchesText(node, expectedTexts, isMediaOnly));
      const indexed = wrappers.filter(node => message.domIndex != null
        && node.closest('[data-index]')?.getAttribute('data-index') === message.domIndex);
      const matched = indexed.length === 1 ? indexed : wrappers;
      if (matched.length === 1) return inspectOrVideo(matched[0]);
      if (wrappers.length > 1) return { urls: [], error: 'Не удалось однозначно связать фотографии с сообщением MAX' };
    }
    const byId = message.id ? candidates.filter(node => visible(node)
      && [node.getAttribute('data-mid'), node.getAttribute('data-id'), node.getAttribute('data-message-id')].includes(message.id)
      && (isMediaOnly || expectedTexts.some(expected => textOf(node).includes(expected)))) : [];
    const matches = byId.length ? byId : candidates.filter(node => visible(node) && expectedTexts.includes(textOf(node)));
    // Совпавшие вложенные узлы относятся к одному сообщению; одинаковые соседние сообщения — нет.
    const leaves = matches.filter(node => !matches.some(other => other !== node && node.contains(other)));
    if (leaves.length !== 1) return {
      urls: [],
      error: leaves.length ? 'Не удалось однозначно связать фотографии с сообщением MAX' : 'Не найден контейнер сообщения MAX для сбора фотографий',
    };

    let container = leaves[0];
    for (let depth = 0; container && depth < 7 && container !== document.body; depth++, container = container.parentElement) {
      const content = textOf(container);
      const matchedText = expectedTexts.find(expected => content.includes(expected));
      if (!matchedText || content.length > matchedText.length + 180) break;
      // Не поднимаемся до списка чата, где можно захватить фотографию соседнего сообщения.
      if (Array.from(container.querySelectorAll(boundarySelector)).some(node =>
        !node.contains(leaves[0]) && !leaves[0].contains(node))) break;
      if (Array.from(container.querySelectorAll(textSelector)).some(node =>
        !node.contains(leaves[0]) && !leaves[0].contains(node) && textOf(node))) break;
      const state = inspectOrVideo(container);
      if (state.urls.length || state.pending.length || state.pendingVideo || state.videoTarget) return state;
    }
    return { urls: [] };
  };
  const deadline = Date.now() + budgetMs;
  const groups = [];
  for (const message of messages) {
    let state = locate(message);
    const messageDeadline = Math.min(deadline, Date.now() + 6000);
    while (state.pending?.length && Date.now() < messageDeadline) {
      // Прокручиваем только однозначно найденное вложение; не открываем медиапросмотрщик.
      state.pending[0].scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await new Promise(resolve => setTimeout(resolve, 100));
      // MAX может заменить узлы при виртуализации списка. Повторно проверяем привязку к тексту.
      state = locate(message);
    }
    const videoDeadline = Math.min(deadline, Date.now() + 1800);
    while (!state.urls?.length && !state.pending?.length && (state.pendingVideo || (state.videoTarget && !state.videoReady)) && Date.now() < videoDeadline) {
      (state.pendingVideo || state.videoTarget).scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await new Promise(resolve => setTimeout(resolve, 150));
      state = locate(message);
    }
    if (state.pending?.length) {
      // Частичный альбом не сохраняем: иначе позиции снимков перепутаются при повторном сборе.
      groups.push({ urls: [], error: Date.now() >= deadline
        ? 'Достигнут лимит ожидания фотографий за проход; повторите сбор'
        : 'Фотографии MAX не загрузились после прокрутки за отведённое время' });
    } else if (state.error) {
      groups.push({ urls: [], error: state.error });
    } else if (!state.urls?.length && state.videoTarget) {
      state.videoTarget.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      groups.push({ urls: [], ...captureVideoPreview(state.videoTarget) });
    } else {
      groups.push({ urls: state.urls });
    }
  }
  return groups;
}
