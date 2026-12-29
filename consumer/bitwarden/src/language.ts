import { Injectable, computed, signal } from '@angular/core';
import { TranslationService } from './upstream/common/platform/services/translation.service.js';
import { labels as en } from './upstream/locales/en.js';
import { labels as ru } from './upstream/locales/ru.js';

const locales = ['en', 'ru'] as const;
type Locale = typeof locales[number];
export type LanguageChoice = Locale | 'default';
type Message = keyof typeof en;

class DesktopCatalog extends TranslationService {
  translationLocale = 'en';
  constructor() {
    super('en', 'embedded', async locale => {
      if (locale === 'en') return en;
      if (locale === 'ru') return ru;
      throw Error('Missing embedded language');
    });
    this.supportedTranslationLocales = [...locales];
  }
}

// TranslationService initializes exactly once. Only the read-only catalogs
// are shared. Each native root provides its own DesktopLanguage selection.
const catalogs = { en: new DesktopCatalog(), ru: new DesktopCatalog() };
let ready: Promise<void[]> | undefined;
export function prepareTranslations() {
  return ready ??= Promise.all(locales.map(locale => catalogs[locale].init(locale)));
}

const help = {
  en: 'Applies to navigation and settings until the window closes. Some screens remain in English.',
  ru: 'Язык меню и настроек действует до закрытия окна. Часть экранов остаётся на английском.',
};

// Local controls and instructions that differ from the web and Electron clients.
const nativeLabels = new Map<string, string>([
  ['Appearance', 'Внешний вид'], ['All settings', 'Все настройки'], ['Search settings', 'Поиск в настройках'],
  ['Test passkeys', 'Тест passkey'], ['Back to vault', 'К хранилищу'],
  ['App sign-in', 'Вход в приложение'], ['App registration', 'Для приложения'],
  ['Vault sign-in', 'Вход в хранилище'], ['Vault registration', 'Для хранилища'],
  ['Sample requests only. No authenticator is connected.', 'Тестовые запросы. Аутентификатор не подключён.'],
  ['Test connection', 'Тест соединения'],
  ['Local simulation only. No external app is connected.', 'Локальная проверка. Внешние приложения не подключены.'],
  ['Test connection approved once.', 'Тестовое соединение одобрено один раз.'],
  ['Test connection denied.', 'Тестовое соединение отклонено.'],
  ['Test SSH request', 'Тест SSH'], ['Test SSH request for', 'Тест SSH для'],
  ['Test request only. No SSH agent is connected.', 'Тестовый запрос. SSH-агент не подключён.'],
  ['Test request authorized. Nothing was signed.', 'Тестовый запрос разрешён. Подпись не создавалась.'],
  ['Test request denied.', 'Тестовый запрос отклонён.'],
  ['Back to results', 'К результатам'], ['Search results', 'Результаты поиска'],
  ['No matching settings.', 'Настройки не найдены.'], ['Save settings', 'Сохранить настройки'],
  ['Items per page', 'Элементов на странице'], ['Show usernames', 'Показывать имена пользователей'],
  ['Show quick copy actions in vault', 'Показывать кнопки копирования в хранилище'],
  ['Confirm before moving to trash', 'Спрашивать перед перемещением в корзину'],
  ['Inactivity timeout (minutes)', 'Время бездействия (минуты)'],
  ['Inactivity timeout preset', 'Период бездействия'], ['No inactivity timer', 'Без таймера'],
  ['Open timeout', 'Таймер'], ['Open PIN', 'ПИН-код'], ['Open language', 'Выбор языка'],
  ['Open password settings', 'Настройки пароля'],
  ['Refresh devices', 'Обновить устройства'], ['Devices refreshed', 'Список устройств обновлён'],
  ['Remove device', 'Удалить устройство'], ['Remove from history', 'Удалить из истории'],
  ['Remove this sign-in from test history?', 'Удалить этот вход из тестовой истории?'],
  ['Device removed from test history', 'Устройство удалено из тестовой истории'],
  ['Could not confirm device history. Refresh to try again.', 'Не удалось проверить историю устройств. Обновите список.'],
  ['Test sign-ins only. Each sign-in creates a separate device.', 'Только тестовые входы. Для каждого входа создаётся отдельное устройство.'],
  ['Save other settings before changing your master password.',
    'Сохраните другие настройки перед изменением мастер-пароля.'],
  ['Open page size', 'Размер страницы'], ['Open usernames', 'Имена пользователей'],
  ['Open quick copy', 'Копирование'], ['Open trash', 'Корзина'],
  ['Change PIN', 'Изменить ПИН-код'], ['Configure PIN', 'Настроить ПИН-код'], ['Disable PIN', 'Отключить ПИН-код'],
  ['Save other settings before changing your PIN.', 'Сохраните другие настройки перед изменением ПИН-кода.'],
  ['Applies to login and card rows across profiles until the application closes.',
    'Для логинов и карт во всех профилях до закрытия приложения.'],
  ['Lock a profile or end a sample session after 1 to 1440 minutes. Set 0 to disable.',
    'Блокировать профиль или завершать пробный сеанс через 1–1440 минут. Значение 0 отключает таймер.'],
  ['Enter a whole number of minutes from 0 to 1440.', 'Укажите целое число минут от 0 до 1440.'],
  ['Items per page must be a whole number from 1 to 6.', 'Укажите целое число элементов от 1 до 6.'],
  ['Display 1 to 6 items in the vault list.', 'От 1 до 6 элементов хранилища на странице.'],
  ['Show separate clipboard buttons for login and card fields until the application closes.',
    'Показывать кнопки копирования для полей логинов и карт до закрытия приложения.'],
  ['Hide navigation', 'Скрыть меню'], ['Show navigation', 'Показать меню'], ['End session', 'Завершить сеанс'],
  ['Export vault', 'Экспорт данных'], ['Sample vault', 'Пример хранилища'], ['Offline vault', 'Локальное хранилище'],
  ['Test server', 'Тестовый сервер'], ['New item', 'Новая запись'], ['Bulk actions', 'Действия'],
  ['Previous', 'Назад'], ['A to Z', 'А–Я'], ['Z to A', 'Я–А'], ['No folder', 'Без папки'],
  ['All types', 'Все типы'], ['All folders', 'Все папки'], ['Filter by type', 'Фильтр по типу'],
  ['Filter by folder', 'Фильтр по папке'], ['All shared folders', 'Все общие папки'],
  ['Driver’s license', 'Водительское удостоверение'], ['Name or >name:mail', 'Имя или >name:mail'],
  ['Archive item', 'В архив'], ['Unarchive', 'Из архива'], ['Move to trash', 'В корзину'],
  ['Delete forever', 'Удалить навсегда'], ['Protected', 'Защищено'],
]);

@Injectable()
export class DesktopLanguage {
  readonly choice = signal<LanguageChoice>('default');
  readonly locale = computed(() => this.choice() === 'ru' ? 'ru' : 'en');
  readonly options = computed(() => [
    { label: this.t('default'), value: 'default' as const },
    ...locales.map(value => ({ label: value + ' - ' + catalogs[value].localeNames.get(value), value })),
  ]);

  t(id: Message, parameter?: string) {
    const value = catalogs[this.locale()].t(id, parameter);
    if (!value) throw Error('Missing Desktop message ' + id);
    return value;
  }

  label(text: string) {
    if (text === 'languageHelp') return help[this.locale()];
    if (Object.prototype.hasOwnProperty.call(en, text)) return this.t(text as Message);
    return this.locale() === 'ru' ? nativeLabels.get(text) ?? text : text;
  }
}
