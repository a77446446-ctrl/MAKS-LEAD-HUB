import { POSITION_API_BASE, decryptPositionApiConfig, positionApiThinkingOption } from '@/lib/position-api';
import { POSITION_API_SETTING_KEY } from '@/lib/security/secret-mask';
import { AI_PROVIDER_KEY, DEEPSEEK_MODEL, DEEPSEEK_COMPLETIONS_URL } from '@/lib/ai-analysis-settings';
import { buildLeadTitle } from '@/lib/lead-title';
import { allowsLeadCategory, classifyLeadCategory, type LeadCategoryMatch, type LeadCategoryRule } from '@/lib/lead-category';
import { prisma } from '@/lib/prisma';
import { cleanLeadText } from '@/lib/lead-content';
import { hasVacancyIntent, leadSpamReason } from '@/lib/lead-moderation';

export interface RawLead {
  text: string;
  source?: string;
}

export interface ProcessedLead {
  title: string;
  category: string;
  city: string;
  budget: string;
  score: number;
  isSpam: boolean;
  spamReason?: string;
  categoryMatched: boolean;
  cleanedText?: string;
}

// Функция для очистки текста от технического мусора из интерфейса мессенджера
function cleanRawText(text: string): string {
  return cleanLeadText(text);
}

// Вспомогательная функция локального парсинга без ИИ
function fallbackScriptParse(
  rawText: string,
  categories: LeadCategoryRule[],
  categoryMatch: LeadCategoryMatch = classifyLeadCategory(rawText, categories),
): ProcessedLead {
  const lowerText = rawText.toLowerCase();

  // Базовый антиспам теперь проверяется глобально в processLead перед вызовом fallbackScriptParse
  const isSpam = false;

  // 2. Расширенный список городов России (с использованием границ слов \b для коротких аббревиатур)
  const cities: Record<string, RegExp[]> = {
    'Москва': [/москв/i, /\bмск\b/i, /химки/i, /люберц/i, /мытищ/i, /подольск/i, /балаших/i, /одинцово/i, /зеленоград/i, /красногорск/i, /видное/i, /реутов/i],
    'Санкт-Петербург': [/санкт-петербург/i, /\bспб\b/i, /\bпитер/i, /ленинград/i, /парголово/i, /мурино/i, /кудрово/i, /шушар/i, /колпино/i, /пушкин/i, /петергоф/i, /кронштадт/i, /сестрорецк/i, /янино/i],
    'Новосибирск': [/новосибирск/i, /\bнск\b/i],
    'Екатеринбург': [/екатеринбург/i, /\bекб\b/i],
    'Казань': [/казан/i],
    'Нижний Новгород': [/нижни.*новгород/i, /\bнн\b/i],
    'Тюмень': [/тюмен/i],
    'Краснодар': [/краснодар/i, /\bкрд\b/i],
    'Сочи': [/сочи/i],
    'Ростов-на-Дону': [/ростов/i, /\bрнд\b/i],
    'Уфа': [/\bуфа\b/i, /\bуфу\b/i, /\bуфе\b/i],
    'Самара': [/самар/i],
    'Челябинск': [/челябинск/i, /\bчел\b/i],
    'Омск': [/\bомск/i],
    'Красноярск': [/красноярск/i, /\bкрск\b/i],
    'Воронеж': [/воронеж/i],
    'Пермь': [/перм/i],
    'Волгоград': [/волгоград/i, /\bвлг\b/i],
    'Саратов': [/саратов/i],
    'Тольятти': [/тольятти/i, /\bтлт\b/i],
    'Ижевск': [/ижевск/i],
    'Барнаул': [/барнаул/i, /\bбрн\b/i],
    'Ульяновск': [/ульяновск/i, /\bулск\b/i],
    'Иркутск': [/иркутск/i, /\bирк\b/i],
    'Хабаровск': [/хабаровск/i, /\bхбр\b/i],
    'Ярославль': [/ярославл/i],
    'Владивосток': [/владивосток/i, /\bвдк\b/i, /\bвл\b/i],
    'Махачкала': [/махачкал/i],
    'Томск': [/томск/i],
    'Оренбург': [/оренбург/i],
    'Кемерово': [/кемеров/i],
    'Новокузнецк': [/новокузнецк/i, /\bнкз\b/i],
    'Рязань': [/рязан/i],
    'Астрахань': [/астрахан/i],
    'Набережные Челны': [/набережн.*челн/i, /\bчелн/i],
    'Пенза': [/пенз/i],
    'Липецк': [/липецк/i],
    'Киров': [/киров/i]
  };
  
  let detectedCity = 'Не указан'; // Если город не найден, лучше ставить "Не указан"
  for (const [city, regexes] of Object.entries(cities)) {
    if (regexes.some(regex => regex.test(lowerText))) {
      detectedCity = city;
      break;
    }
  }

  // Заголовок строится по смысловой фразе и никогда не обрывается посреди слова.
  const title = buildLeadTitle(rawText);

  return {
    title,
    category: categoryMatch.categorySlug,
    city: detectedCity,
    budget: 'По договоренности',
    score: isSpam ? 0 : 80,
    isSpam,
    categoryMatched: categoryMatch.matched,
    cleanedText: cleanRawText(rawText)
  };
}

async function readLeadSpamReason(rawText: string, legacy = false): Promise<string | null> {
  const setting = await prisma.setting.findUnique({ where: { key: 'maks_spam_keywords' } });
  return leadSpamReason(cleanLeadText(rawText), setting?.value || '', legacy);
}

export const aiService = {
  readLeadSpamReason,
  processLead: async (rawText: string, mode: 'ingest' | 'all' | 'targeted' = 'ingest'): Promise<ProcessedLead> => {
    try {
      rawText = cleanLeadText(rawText);
      const spamReason = mode === 'ingest' ? await readLeadSpamReason(rawText, true) : null;
      if (spamReason) {
        return {
          title: buildLeadTitle(rawText),
          category: 'other',
          city: 'Не определён',
          budget: '',
          score: 0,
          isSpam: true,
          spamReason,
          categoryMatched: false,
          cleanedText: cleanRawText(rawText),
        };
      }

      // 1. Fetch active categories and keywords from DB
      const dbCategories = await prisma.category.findMany({
        where: { active: true }
      });
      const categoryMatch = classifyLeadCategory(rawText, dbCategories);

      if (dbCategories.length === 0) {
        return fallbackScriptParse(rawText, [], categoryMatch);
      }

      // 2. Проверяем, включен ли ИИ вообще
      const aiEnabledSetting = await prisma.setting.findUnique({
        where: { key: 'maks_ai_enabled' }
      });
      const isAiEnabled = aiEnabledSetting?.value === 'true';

      if (!isAiEnabled) {
        console.log('AI is disabled (Feature Toggle). Using local script parser.');
        return fallbackScriptParse(rawText, dbCategories, categoryMatch);
      }

      const provider = (await prisma.setting.findUnique({ where: { key: AI_PROVIDER_KEY } }))?.value;
      const position = provider === 'position-api';

      const aiKeySetting = await prisma.setting.findUnique({
        where: { key: position ? POSITION_API_SETTING_KEY : 'maks_ai_api_key' }
      });
      const dbApiKey = aiKeySetting?.value?.trim();

      const categoriesList = dbCategories.map(c => 
        `ID: "${c.slug}" (Имя: ${c.name}, Ключи: ${c.plusKeywords || 'любые'})`
      ).join('\n');

      let attempts = 0;
      const maxAttempts = 3;

      while (attempts < maxAttempts) {
        try {
          const config = position && dbApiKey ? decryptPositionApiConfig(dbApiKey) : null;
          const legacy = !provider && !dbApiKey && Boolean(process.env.OPENAI_API_KEY);
          const apiKey = position ? config?.apiKey : dbApiKey || (legacy ? process.env.OPENAI_API_KEY : process.env.DEEPSEEK_API_KEY);
          const modelName = position ? config?.model : legacy ? 'gpt-4o-mini' : DEEPSEEK_MODEL;
          if (!apiKey || !modelName) return fallbackScriptParse(rawText, dbCategories, categoryMatch);
          const apiUrl = position ? POSITION_API_BASE + '/chat/completions' : legacy ? 'https://api.openai.com/v1/chat/completions' : DEEPSEEK_COMPLETIONS_URL;
          const response = await fetch(apiUrl, {
            signal: AbortSignal.timeout(position ? 20_000 : 10_000),
            redirect: 'error',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
              model: modelName,
              ...(position ? positionApiThinkingOption(modelName) : !legacy ? { thinking: { type: "disabled" } } : {}),
              temperature: 0.1, // Строгое соответствие
              messages: [
                {
                  role: 'system',
                  content: `Ты модератор лидов. Выдай только JSON.
КАТЕГОРИИ:
${categoriesList}

ПРАВИЛА:
1. category: ID подходящей категории из списка (или 'other').
2. title: Суть работы (без шапок, без воды). Пример: "Бригада кровельщиков", "Грузчики на склад". Максимум 4-6 слов.
3. city: Точный город, метро, район, поселок или улица из текста (например: "Санкт-Петербург", "Парголово", "метро Автово"). Если это пригород (Мурино, Химки) — обязательно укажи его, либо главный город (СПБ/Москва). Не пиши "НЕ УКАЗАН", если есть хоть какой-то адрес. Если вообще никаких гео-данных нет - пиши "НЕ УКАЗАН".
4. budget: Зарплата (или 'По договоренности').
5. isSpam: true для рекламы канала, накрутки, мошенничества, продажи рекламы или требований оплаты от соискателя за отклик и доступ к вакансии. Реальная вакансия работодателя допустима и при платном размещении.
6. score: от 0 до 100. Спам и сообщения, не относящиеся к работе, получают меньше 30.`
                },
                {
                  role: 'user',
                  content: cleanRawText(rawText)
                }
              ]
            })
          });

          if (!response.ok) {
             throw new Error('ИИ вернул HTTP ' + response.status);
          }

          const data = await response.json();
          let content = data.choices[0].message.content;
          
          if (content.includes('```json')) {
            content = content.replace(/```json/g, '').replace(/```/g, '').trim();
          }
          
          const result = JSON.parse(content);
          
          const modelCategory = result.category !== 'other'
            ? dbCategories.find(category => category.slug === result.category && allowsLeadCategory(rawText, category))
            : undefined;
          const isSpam = result.isSpam === true && (mode !== 'ingest' || !hasVacancyIntent(rawText));
          return {
            title: buildLeadTitle(rawText, result.title),
            category: modelCategory?.slug ?? categoryMatch.categorySlug,
            city: result.city || 'НЕ УКАЗАН',
            budget: result.budget || 'По договоренности',
            score: Number.isFinite(result.score) ? Math.min(100, Math.max(0, result.score)) : 70,
            isSpam,
            spamReason: isSpam ? 'ИИ распознал спам или рекламу' : undefined,
            categoryMatched: Boolean(modelCategory) || categoryMatch.matched,
            cleanedText: cleanRawText(rawText) // Не тратим токены ИИ на очистку, чистим скриптом
          };
        } catch (error) {
          attempts++;
          console.error(`DeepSeek API Attempt ${attempts} failed:`, error);
          if (attempts < maxAttempts) {
             await new Promise(r => setTimeout(r, 2000));
          }
        }
      }

      console.warn('DeepSeek attempts exhausted. Falling back to script parser.');
      return fallbackScriptParse(rawText, dbCategories, categoryMatch);
    } catch (error: any) {
      console.error('AI Pipeline Fatal Error:', error);
      throw new Error(`AI Pipeline Error: ${error.message || 'Unknown'}`);
    }
  }
};

