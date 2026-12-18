// Дополняет уже найденный текст: не меняет селекторы и правила основного парсера.
async (input) => {
  const messages = Array.isArray(input) ? input : input.messages;
  const budgetMs = Array.isArray(input) ? 30000 : Math.max(0, Math.min(90000, input.budgetMs));
  const perMessageWaitMs = (!Array.isArray(input) && Number.isFinite(input.waitMs) && input.waitMs > 0)
    ? Math.min(20000, Math.max(500, input.waitMs))
    : 10000;
  const textSelector = '[class*="MessageText"], [class*="messageText"], .text-content, [class*="text-content"]';
  const boundarySelector = '[data-mid], [role="article"], article, div[data-id], .MessageList .Message, .messageWrapper, [class*="messageItem"], [class*="MessageItem"], [class*="message-item"]';
  const candidateSelector = '[data-mid], [role="article"], article, div[data-id], .MessageList .Message, [class*="Message"], [class*="message"], ' + textSelector;
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const stripUiTail = value => normalize(value)
    .replace(/(?:\s+(?:разместить вакансию|разместить объявление|опубликовать объявление|подать объявление|предложить новость|оставить комментарий|написать комментарий|подробнее|(?:[01]?\d|2[0-3]):[0-5]\d|\d{1,7}(?:[.,]\d+)?\s*[kкmм]?))+$/iu, '')
    .trim();
  const textOf = node => normalize(node.innerText || node.textContent);
  const visible = node => { const box = node.getBoundingClientRect(); return box.width > 150 && box.height > 0; };
  const baseExcluded = '[class*="avatar" i], [class*="sticker" i], [class*="emoji" i], [class*="link-preview" i], [class*="linkPreview" i], [class*="urlPreview" i], button.reaction, .reactions';
  const videoSelector = '.video, video, [class*="videoPlayer" i], [class*="video-player" i], [class*="videoPreview" i], [class*="videoContainer" i], [class*="mediaVideo" i], [data-video]';
  const excluded = baseExcluded + ', ' + videoSelector;
  const isRemoteOrBlob = url => typeof url === 'string' && /^(https:\/\/|blob:)/.test(url);
  const isDataImageUrl = url => typeof url === 'string'
    && /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(url)
    && url.length > 120;
  const isFullDataImageUrl = url => isDataImageUrl(url) && url.length > 2048;
  const extractUrlsFromStyle = (node) => {
    const found = [];
    const background = getComputedStyle(node).backgroundImage;
    for (const match of background.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g)) {
      const url = match[1] ?? match[2] ?? match[3].trim();
      // Миниатюрный data:image фон заглушки не является исходной фотографией.
      if (isRemoteOrBlob(url)) found.push(url);
    }
    return found;
  };
  const extractFullDataUrlsFromStyle = (node) => {
    const found = [];
    const background = getComputedStyle(node).backgroundImage;
    for (const match of background.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g)) {
      const url = match[1] ?? match[2] ?? match[3].trim();
      if (isFullDataImageUrl(url)) found.push(url);
    }
    return found;
  };
  const isLoadedImage = (img, minW, minH, allowData = false) => {
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return false;
    if (img.naturalWidth < minW || img.naturalHeight < minH) return false;
    const src = img.currentSrc || img.src;
    return isRemoteOrBlob(src) || (allowData && isDataImageUrl(src));
  };
  const siblingLoadedImage = (placeholder, container) => {
    const phBox = placeholder.getBoundingClientRect();
    const tile = placeholder.closest('.tile, [class*="tile" i], [class*="item" i], [class*="photo" i]') || placeholder.parentElement;
    if (tile && tile !== container && container.contains(tile) && tile.querySelectorAll('.image-placeholder').length <= 1) {
      const siblingImg = Array.from(tile.querySelectorAll('img')).find(img => !placeholder.contains(img) && isLoadedImage(img, 100, 60, false));
      if (siblingImg) return siblingImg;
      const siblingBg = Array.from(tile.querySelectorAll('*')).find(el => el !== placeholder && !placeholder.contains(el) && !el.contains(placeholder) && extractUrlsFromStyle(el).length > 0);
      if (siblingBg) return siblingBg;
    }
    const scope = container.querySelector('.media') || container;
    const phArea = phBox.width * phBox.height;
    if (phArea <= 0) return null;
    const overlapsPlaceholder = (el) => {
      const box = el.getBoundingClientRect();
      const ix = Math.max(0, Math.min(phBox.right, box.right) - Math.max(phBox.left, box.left));
      const iy = Math.max(0, Math.min(phBox.bottom, box.bottom) - Math.max(phBox.top, box.top));
      return (ix * iy) / phArea >= 0.5;
    };
    const matchedImg = Array.from(scope.querySelectorAll('img')).find(img => {
      if (placeholder.contains(img) || !isLoadedImage(img, 100, 60, false)) return false;
      return overlapsPlaceholder(img);
    });
    if (matchedImg) return matchedImg;
    return Array.from(scope.querySelectorAll('[style*="background-image"], [class*="image" i]')).find(el => {
      if (el === placeholder || placeholder.contains(el) || el.contains(placeholder)) return false;
      if (!extractUrlsFromStyle(el).length) return false;
      return overlapsPlaceholder(el);
    }) || null;
  };
  const isVideoNode = (node) => {
    if (!node || node.closest(baseExcluded)) return false;
    if (node.tagName === 'VIDEO' || node.matches(videoSelector)) return true;
    return Boolean(node.closest('.media') && node.querySelector('video') && !node.matches('.media, .messageWrapper, .bubble, .bubbleContent'));
  };
  const inspect = container => {
    const entries = [];
    // В MAX img появляется внутри image-placeholder только после прокрутки к фото.
    // Миниатюрный data:image фон заглушки не является исходной фотографией.
    for (const node of container.querySelectorAll('*')) {
      if (entries.length >= 6) break;
      if (node.closest(excluded) || isVideoNode(node)) continue;
      const box = node.getBoundingClientRect();
      const inMedia = Boolean(node.closest('.media'));
      const minBoxW = inMedia ? 72 : 100;
      const minBoxH = inMedia ? 48 : 60;
      if (box.width < minBoxW || box.height < minBoxH) continue;
      const minNatW = 100;
      const minNatH = 60;

      if (node.matches('.image-placeholder') || node.tagName === 'IMG') {
        if (node.tagName === 'IMG' && node.closest('.image-placeholder')) continue;
        if (node.matches('.image-placeholder')) {
          const siblingImg = siblingLoadedImage(node, container);
          if (siblingImg) continue;
          const imgs = Array.from(node.querySelectorAll('img'));
          const loadedInner = imgs.find(img => isLoadedImage(img, minNatW, minNatH, false))
            || imgs.find(img => img.complete && img.naturalWidth >= 200 && img.naturalHeight >= 140 && isFullDataImageUrl(img.currentSrc || img.src));
          if (loadedInner) {
            entries.push({ target: node, url: loadedInner.currentSrc || loadedInner.src });
            continue;
          }
          const styleUrls = [
            ...extractUrlsFromStyle(node),
            ...Array.from(node.querySelectorAll('*')).flatMap(extractUrlsFromStyle),
          ];
          if (styleUrls.length) {
            for (const url of [...new Set(styleUrls)]) {
              if (entries.length < 6) entries.push({ target: node, url });
            }
            continue;
          }
          if (imgs.length && imgs.every(img => img.complete && img.naturalWidth > 0 && img.naturalWidth < 40 && img.naturalHeight < 40 && !isRemoteOrBlob(img.currentSrc || img.src))) {
            continue;
          }
          entries.push({ target: node, url: null });
          continue;
        }
        const img = node;
        if (img.complete && img.naturalWidth > 0 && img.naturalWidth < 40 && img.naturalHeight < 40) continue;
        const url = isLoadedImage(img, minNatW, minNatH, true) ? (img.currentSrc || img.src) : null;
        entries.push({ target: node, url });
      } else {
        for (const url of extractUrlsFromStyle(node)) {
          if (entries.length < 6) entries.push({ target: node, url });
        }
      }
    }
    return {
      found: true,
      urls: [...new Set(entries.map(entry => entry.url).filter(Boolean))],
      pending: entries.filter(entry => !entry.url).map(entry => entry.target),
    };
  };
  const inspectVideo = container => {
    const videos = Array.from(container.querySelectorAll(videoSelector)).filter(node => {
      if (node.closest(baseExcluded)) return false;
      if (node.matches('.messageWrapper, .bubble, .bubbleContent, .media, .text')) return false;
      const outerVideo = node.tagName === 'VIDEO' ? node.parentElement?.closest(videoSelector) : null;
      if (outerVideo && container.contains(outerVideo) && !outerVideo.matches('.messageWrapper, .bubble, .bubbleContent, .media')) return false;
      const box = node.getBoundingClientRect();
      return box.width >= 80 && box.height >= 48;
    });
    if (!videos.length) return null;
    const target = videos[0];
    const videoEl = target.tagName === 'VIDEO' ? target : target.querySelector('video');
    const poster = videoEl?.getAttribute('poster') || '';
    if (isRemoteOrBlob(poster)) return { found: true, urls: [poster], pending: [] };
    for (const child of [target, ...Array.from(target.querySelectorAll('img, .image-placeholder, [style*="background-image"]'))]) {
      if (child.tagName === 'IMG') {
        const src = child.currentSrc || child.src;
        if (isLoadedImage(child, 120, 80, false)) return { found: true, urls: [src], pending: [] };
        return { found: true, urls: [], pending: [], pendingVideo: target, videoTarget: target };
      }
      if (child.matches('.image-placeholder')) {
        const img = child.querySelector('img');
        const src = img && (img.currentSrc || img.src);
        if (img && isLoadedImage(img, 120, 80, false)) return { found: true, urls: [src], pending: [] };
        const styleUrls = extractUrlsFromStyle(child);
        if (styleUrls.length) return { found: true, urls: [styleUrls[0]], pending: [] };
        return { found: true, urls: [], pending: [], pendingVideo: target, videoTarget: target };
      }
      const styleUrls = extractUrlsFromStyle(child);
      if (styleUrls.length) return { found: true, urls: [styleUrls[0]], pending: [] };
    }
    return {
      found: true,
      urls: [],
      pending: [],
      videoTarget: target,
      videoReady: Boolean(videoEl && videoEl.readyState >= 2 && videoEl.videoWidth >= 80 && videoEl.videoHeight >= 48),
    };
  };
  const inspectOrVideo = container => {
    const state = inspect(container);
    const hasMediaSlot = Boolean(container.querySelector('.media'));
    if (state.urls.length || state.pending.length) return { container, hasMediaSlot, ...state };
    const video = inspectVideo(container);
    return video ? { container, hasMediaSlot, ...video } : { container, hasMediaSlot, ...state };
  };
  const captureVideoPreview = target => {
    const videoEl = target.tagName === 'VIDEO' ? target : target.querySelector('video');
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth >= 80 && videoEl.videoHeight >= 48) {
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
    let headerBottom = 0;
    for (const hdr of document.querySelectorAll('.top-info, .chat-info, .ChatHeader, [class*="ChatHeader"], [class*="chat-header"], header')) {
      const hBox = hdr.getBoundingClientRect();
      if (hBox.top <= 4 && hBox.bottom > headerBottom && hBox.bottom < (window.innerHeight || 800) * 0.4 && hBox.width > 150) {
        headerBottom = hBox.bottom;
      }
    }
    const x = Math.max(0, rect.left);
    const y = Math.max(headerBottom, rect.top, 0);
    const right = Math.min(window.innerWidth || 0, rect.right);
    const bottom = Math.min(window.innerHeight || 0, rect.bottom);
    const width = Math.floor(right - x);
    const height = Math.floor(bottom - y);
    if (width >= 80 && height >= 48) {
      return { videoClip: { x: Math.floor(x), y: Math.floor(y), width, height } };
    }
    return {};
  };
  const wrapperMatchesText = (wrapper, expectedTexts, isMediaOnly) => {
    const body = wrapper.querySelector('.bubbleContent > .text');
    const bodyText = body ? textOf(body) : '';
    if (isMediaOnly) return !bodyText && Boolean(wrapper.querySelector('.bubbleContent > .media'));
    if (bodyText && expectedTexts.includes(bodyText)) return true;
    const strippedBody = bodyText ? stripUiTail(bodyText) : '';
    if (strippedBody && expectedTexts.some(expected => expected === strippedBody || stripUiTail(expected) === strippedBody)) return true;
    const full = textOf(wrapper);
    if (!full) return false;
    if (expectedTexts.includes(full)) return true;
    const strippedFull = stripUiTail(full);
    return Boolean(strippedFull && expectedTexts.some(expected => stripUiTail(expected) === strippedFull));
  };
  const wrapperTime = (wrapper) => {
    const meta = wrapper.querySelector('.bubbleContent > .meta');
    return normalize(meta?.textContent).match(/\b((?:[01]?\d|2[0-3]):[0-5]\d)\b/)?.[1] || '';
  };
  const wrapperHasId = (node, id) => {
    if (!id) return false;
    const attrMatch = (el) => [el?.getAttribute('data-mid'), el?.getAttribute('data-id'), el?.getAttribute('data-message-id')].includes(id);
    if (attrMatch(node) || attrMatch(node.closest('[data-mid], [data-id], [data-message-id]'))) return true;
    try {
      return Boolean(node.querySelector(`[data-mid="${CSS.escape(id)}"], [data-id="${CSS.escape(id)}"], [data-message-id="${CSS.escape(id)}"]`));
    } catch { return false; }
  };
  const narrowDuplicateWrappers = (wrappers, message) => {
    if (wrappers.length <= 1) return wrappers;
    let pool = wrappers;
    const expectedTime = message.engagement?.time;
    if (expectedTime) {
      const byTime = pool.filter(w => wrapperTime(w) === expectedTime);
      if (byTime.length === 1) return byTime;
      if (byTime.length > 0 && byTime.length < pool.length) pool = byTime;
    }
    if (message.prevText || message.nextText) {
      const allWrappers = Array.from(document.querySelectorAll('.messageWrapper'));
      const byNeighbor = pool.filter(w => {
        const idx = allWrappers.indexOf(w);
        if (idx < 0) return false;
        const prev = idx > 0 ? textOf(allWrappers[idx - 1].querySelector('.bubbleContent > .text') || allWrappers[idx - 1]).slice(0, 140) : '';
        const next = idx + 1 < allWrappers.length ? textOf(allWrappers[idx + 1].querySelector('.bubbleContent > .text') || allWrappers[idx + 1]).slice(0, 140) : '';
        const prevOk = !message.prevText || (message.prevText === 'Медиапубликация' ? !prev : prev === message.prevText);
        const nextOk = !message.nextText || (message.nextText === 'Медиапубликация' ? !next : next === message.nextText);
        return prevOk && nextOk;
      });
      if (byNeighbor.length === 1) return byNeighbor;
      if (byNeighbor.length > 0 && byNeighbor.length < pool.length) pool = byNeighbor;
    }
    if (message.domIndex != null && /^\d+$/.test(String(message.domIndex))) {
      const targetIdx = Number(message.domIndex);
      const withIdx = pool.map(w => ({
        w,
        idx: Number(w.closest('[data-index]')?.getAttribute('data-index')),
      })).filter(item => Number.isFinite(item.idx));
      if (withIdx.length === pool.length && new Set(withIdx.map(item => item.idx)).size === withIdx.length) {
        withIdx.sort((a, b) => Math.abs(a.idx - targetIdx) - Math.abs(b.idx - targetIdx));
        return [withIdx[0].w];
      }
    }
    return pool;
  };
  const locate = message => {
    const candidates = Array.from(document.querySelectorAll(candidateSelector));
    const text = normalize(message.text.split('\n\nКонтакты (ссылки): ')[0]);
    if (!text) return { found: true, urls: [] };
    const stableBody = normalize(message.engagement?.body?.split('\n\nКонтакты (ссылки): ')[0]);
    const expectedTexts = [...new Set([stableBody, text].filter(Boolean))];
    const isMediaOnly = text === 'Медиапубликация' && (!stableBody || stableBody === 'Медиапубликация');

    if (message.id) {
      const wrapperById = Array.from(document.querySelectorAll('.messageWrapper'))
        .filter(wrapper => wrapperHasId(wrapper, message.id) && wrapperMatchesText(wrapper, expectedTexts, isMediaOnly));
      if (wrapperById.length === 1) return inspectOrVideo(wrapperById[0]);
    }

    // Индекс может сместиться при виртуальной прокрутке MAX: всегда подтверждаем текст внутри обёртки.
    if (message.domIndex != null) {
      const rows = Array.from(document.querySelectorAll('.history [data-index]'))
        .filter(node => node.getAttribute('data-index') === message.domIndex);
      const wrappers = rows
        .flatMap(node => Array.from(node.querySelectorAll('.messageWrapper')))
        .filter(wrapper => wrapperMatchesText(wrapper, expectedTexts, isMediaOnly));
      if (wrappers.length === 1) return inspectOrVideo(wrappers[0]);
      if (wrappers.length > 1) {
        const narrowed = narrowDuplicateWrappers(wrappers, message);
        if (narrowed.length === 1) return inspectOrVideo(narrowed[0]);
        return { found: true, urls: [], error: 'Не удалось однозначно связать фотографии с сообщением MAX' };
      }
    }
    // Счётчики меняются во время загрузки фото. Сопоставляем стабильное тело сообщения,
    // сохраняя границу messageWrapper и проверку единственности совпадения.
    if (stableBody || isMediaOnly) {
      const wrappers = Array.from(document.querySelectorAll('.messageWrapper'))
        .filter(node => wrapperMatchesText(node, expectedTexts, isMediaOnly));
      const indexed = wrappers.filter(node => message.domIndex != null
        && node.closest('[data-index]')?.getAttribute('data-index') === message.domIndex);
      const pool = indexed.length === 1 ? indexed : narrowDuplicateWrappers(wrappers, message);
      if (pool.length === 1) return inspectOrVideo(pool[0]);
      if (wrappers.length > 1) return { found: true, urls: [], error: 'Не удалось однозначно связать фотографии с сообщением MAX' };
    }
    const byId = message.id ? candidates.filter(node => visible(node)
      && wrapperHasId(node, message.id)
      && (isMediaOnly || expectedTexts.some(expected => textOf(node).includes(expected)))) : [];
    const strippedCandidates = expectedTexts.map(stripUiTail).filter(Boolean);
    const matches = byId.length ? byId : (() => {
      const exact = candidates.filter(node => visible(node) && expectedTexts.includes(textOf(node)));
      if (exact.length || !strippedCandidates.length) return exact;
      return candidates.filter(node => visible(node) && strippedCandidates.includes(stripUiTail(textOf(node))));
    })();
    // Совпавшие вложенные узлы относятся к одному сообщению; одинаковые соседние сообщения — нет.
    const leaves = matches.filter(node => !matches.some(other => other !== node && node.contains(other)));
    if (leaves.length !== 1) return {
      found: false,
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
    return { found: true, urls: [] };
  };
  const findScroller = (el) => {
    const direct = el?.closest?.('.scrollListScrollable');
    if (direct && direct.scrollHeight > direct.clientHeight + 20) return direct;
    let cur = el?.parentElement;
    while (cur && cur !== document.body) {
      const style = getComputedStyle(cur);
      if (/(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight + 20) return cur;
      cur = cur.parentElement;
    }
    const history = document.querySelector('.history');
    return history?.querySelector('.scrollListScrollable')
      || history?.closest('.scrollListScrollable')
      || document.querySelector('.scrollListScrollable');
  };
  const nextFrames = () => new Promise(resolve => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(); } };
    setTimeout(done, 70);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(done));
    }
  });
  const isWellVisible = (node, scroller) => {
    if (!node) return false;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const viewTop = scroller ? Math.max(0, scroller.getBoundingClientRect().top) : 0;
    const viewBottom = scroller
      ? Math.min(window.innerHeight || 800, scroller.getBoundingClientRect().bottom)
      : (window.innerHeight || 800);
    const visibleHeight = Math.min(rect.bottom, viewBottom) - Math.max(rect.top, viewTop);
    return visibleHeight >= Math.min(48, rect.height * 0.5);
  };
  const ensureInView = async (node, force = false) => {
    if (!node) return;
    const scroller = findScroller(node);
    if (!force && isWellVisible(node, scroller)) return;
    node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    if (scroller) {
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
    try { window.dispatchEvent(new Event('scroll')); } catch {}
    await nextFrames();
  };
  const describePending = (node) => {
    const summarizeImgs = (list) => list.slice(0, 2).map(img => {
      const src = img.currentSrc || img.src || '';
      const kind = !src ? 'empty' : src.startsWith('data:') ? 'data' : src.startsWith('blob:') ? 'blob' : 'https';
      return `${img.naturalWidth}x${img.naturalHeight}:${img.complete ? 'c1' : 'c0'}:${kind}`;
    }).join(',');
    const pBox = node.getBoundingClientRect();
    const cls = String(node.className || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    const tag = String(node.tagName || 'node').toLowerCase() + (cls ? '.' + cls : '');
    const imgs = node.tagName === 'IMG' ? [node] : Array.from(node.querySelectorAll('img'));
    const imgSummary = summarizeImgs(imgs);
    const scope = node.closest('.tile, .media, .messageWrapper') || node.parentElement;
    const siblingImgs = scope
      ? Array.from(scope.querySelectorAll('img')).filter(img => img !== node && !node.contains(img))
      : [];
    const sibSummary = summarizeImgs(siblingImgs);
    const canvases = Array.from((scope || node).querySelectorAll('canvas'));
    const bg = getComputedStyle(node).backgroundImage || '';
    const bgKind = !bg || bg === 'none' ? 'none' : bg.includes('data:') ? 'data' : bg.includes('blob:') ? 'blob' : 'url';
    return `${tag} ${Math.round(pBox.width)}x${Math.round(pBox.height)}; imgs=${imgs.length}${imgSummary ? '[' + imgSummary + ']' : ''}; sib=${siblingImgs.length}${sibSummary ? '[' + sibSummary + ']' : ''}; can=${canvases.length}; ch=${node.children?.length || 0}; bg=${bgKind}`;
  };
  const revealMissingMessage = async (message, initialState, deadline) => {
    if (initialState.found || initialState.error?.includes('однозначно')) return initialState;
    const scroller = findScroller(document.querySelector('.history'));
    if (!scroller) return initialState;
    const targetIdx = message.domIndex != null && /^\d+$/.test(String(message.domIndex)) ? Number(message.domIndex) : null;
    for (let step = 0; step < 8 && Date.now() < deadline; step++) {
      const indices = Array.from(document.querySelectorAll('.history [data-index]'))
        .map(el => Number(el.getAttribute('data-index')))
        .filter(Number.isFinite);
      if (targetIdx !== null && indices.length) {
        const minIdx = Math.min(...indices);
        const maxIdx = Math.max(...indices);
        const delta = Math.max(200, Math.floor((scroller.clientHeight || 500) * 0.75));
        if (targetIdx < minIdx) scroller.scrollTop = Math.max(0, scroller.scrollTop - delta);
        else if (targetIdx > maxIdx) scroller.scrollTop = Math.min(scroller.scrollHeight, scroller.scrollTop + delta);
        else break;
      } else {
        const delta = Math.max(200, Math.floor((scroller.clientHeight || 500) * 0.75));
        if (scroller.scrollTop <= 0) break;
        scroller.scrollTop = Math.max(0, scroller.scrollTop - delta);
      }
      await new Promise(resolve => setTimeout(resolve, 120));
      const next = locate(message);
      if (next.found) return next;
    }
    return initialState;
  };
  const deadline = Date.now() + budgetMs;
  const groups = [];
  for (const message of messages) {
    let state = await revealMissingMessage(message, locate(message), deadline);
    if (state.hasMediaSlot && !state.urls?.length && !state.pending?.length && !state.videoTarget && Date.now() < deadline) {
      const mediaSlot = state.container?.querySelector?.('.media');
      if (mediaSlot) {
        mediaSlot.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        await new Promise(resolve => setTimeout(resolve, 120));
        state = locate(message);
      }
    }
    const messageDeadline = Math.min(deadline, Date.now() + perMessageWaitMs);
    let attempt = 0;
    while (state.pending?.length && Date.now() < messageDeadline) {
      if (attempt === 0) {
        // Прокручиваем блок вложения в центр один раз и не дёргаем скроллер, чтобы MAX не отменял начатый fetch.
        const anchor = state.container?.querySelector?.('.media') || state.pending[0];
        await ensureInView(anchor, true);
      } else if (attempt === 24) {
        // Мягкая проверка только если блок выехал из видимой зоны из-за догрузки соседних сообщений.
        await ensureInView(state.pending[0], false);
      }
      attempt++;
      await new Promise(resolve => setTimeout(resolve, 150));
      // MAX может заменить узлы при виртуализации списка. Повторно проверяем привязку к тексту.
      state = locate(message);
    }
    const videoDeadline = Math.min(deadline, Date.now() + 2000);
    while (!state.urls?.length && !state.pending?.length && (state.pendingVideo || (state.videoTarget && !state.videoReady)) && Date.now() < videoDeadline) {
      const targetNode = state.pendingVideo || state.videoTarget;
      await ensureInView(targetNode, false);
      const videoEl = targetNode.tagName === 'VIDEO' ? targetNode : targetNode.querySelector?.('video');
      if (videoEl && videoEl.readyState === 0) {
        try {
          videoEl.muted = true;
          videoEl.play().then(() => videoEl.pause()).catch(() => {});
        } catch {}
      }
      await new Promise(resolve => setTimeout(resolve, 150));
      state = locate(message);
    }
    let resolvedUrls = Array.isArray(state.urls) ? [...state.urls] : [];
    let remainingPending = Array.isArray(state.pending) ? [...state.pending] : [];
    if (remainingPending.length) {
      const stillPending = [];
      for (const pendingNode of remainingPending) {
        const fullDataUrls = [
          ...extractFullDataUrlsFromStyle(pendingNode),
          ...Array.from(pendingNode.querySelectorAll?.('*') || []).flatMap(extractFullDataUrlsFromStyle),
        ];
        if (fullDataUrls.length) {
          for (const url of fullDataUrls) {
            if (!resolvedUrls.includes(url) && resolvedUrls.length < 6) resolvedUrls.push(url);
          }
        } else {
          stillPending.push(pendingNode);
        }
      }
      remainingPending = stillPending;
    }
    if (resolvedUrls.length > 0) {
      // Сохраняем все загрузившиеся фотографии сообщения, даже если отдельная плитка альбома не догрузилась через прокси.
      groups.push({ urls: resolvedUrls.slice(0, 6) });
    } else if (remainingPending.length) {
      const diag = describePending(remainingPending[0]);
      groups.push({ urls: [], error: Date.now() >= deadline
        ? `Достигнут лимит ожидания фотографий за проход (${diag}); повторите сбор`
        : `Фотографии MAX не загрузились после прокрутки за отведённое время (${diag})` });
    } else if (state.error) {
      groups.push({ urls: [], error: state.error });
    } else if (!resolvedUrls.length && state.videoTarget) {
      await ensureInView(state.videoTarget, false);
      await new Promise(resolve => setTimeout(resolve, 120));
      groups.push({ urls: [], ...captureVideoPreview(state.videoTarget) });
    } else {
      groups.push({ urls: resolvedUrls });
    }
  }
  return groups;
}
