const VACANCY = /(?:^|[^\p{L}])(?:требу(?:ется|ются)|нуж(?:ен|на|ны)|ищем|приглашаем|набираем|ваканси[яи])(?:$|[^\p{L}])/iu;
const RESUME = /(?:^|[^\p{L}])(?:ищу работу|ищем работу|ищет работу|бригада ищет|предлагаю услуги|предлагаем услуги|предоставляем услуги|оказываем услуги|выполним работы|выполняем работы)(?:$|[^\p{L}])/iu;
const PROMOTION = /(?:^|[^\p{L}])(?:казино|ставки на спорт|крипта|заработок в интернете|эскорт|интим)(?:$|[^\p{L}])/iu;

export function hasVacancyIntent(text: string): boolean {
  return VACANCY.test(text);
}

/** Причина локального решения для режима «Целевые». */
export function leadSpamReason(text: string, customWords = '', includeCommunityAndResume = true): string | null {
  const lower = text.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const stop = customWords.split(/[,;\n]+/).map(word => word.normalize('NFKC').trim().toLowerCase().replace(/ё/g, 'е'))
    .find(word => word && lower.includes(word));
  if (stop) return 'Стоп-фраза администратора «' + stop.slice(0, 100) + '»';
  if (/(?:внесите|переведите|оплатите)\s+(?:залог|депозит|доступ)\s+(?:до собеседования|за отклик|для отклика|к (?:базе )?вакансиям)/iu.test(lower)) {
    return 'Запрошена оплата за доступ к вакансии или собеседованию';
  }
  if (/^(?:закажите|купите|продаем|предлагаем)\s+(?:платное\s+)?(?:размещение рекламы|рекламн(?:ое место|ый пост)|накрутку подписчиков)/imu.test(lower)
    || /(?:купить рекламу|по вопросам размещения рекламы)\s*[:—–-]/iu.test(lower)
    || (includeCommunityAndResume && /(?:подписывайтесь|наш канал|размещение рекламы|накрутка|раскрутка|переходите.*в чат|переходи.*в чат|оставьте.*объявление|приглашаю.*в чат|вступай.*в чат)/iu.test(lower))) {
    return 'Реклама канала, рекламного размещения или накрутки';
  }
  if (PROMOTION.test(lower)) return 'Рекламное или спам-предложение';
  if (includeCommunityAndResume && !hasVacancyIntent(lower) && RESUME.test(lower)) return 'Соискатель ищет работу или предлагает услуги';
  return null;
}

export function detectLeadSpam(text: string, customWords = ''): boolean {
  return Boolean(leadSpamReason(text, customWords, true));
}
