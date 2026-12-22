import { LOCALE_LABELS, LOCALES, setLocale, t, useLocale } from './index';
import './localization.css';

/** Compact RU/EN selector, usable on the login screen and in the profile popover. */
export function LanguageSwitch() {
  const locale = useLocale();
  return <div className="language-switch" role="group" aria-label={t('language.label')}>
    {LOCALES.map((code) => <button
      key={code}
      type="button"
      className={`language-switch__btn${locale === code ? ' is-active' : ''}`}
      aria-pressed={locale === code}
      onClick={() => setLocale(code)}
    >{LOCALE_LABELS[code]}</button>)}
  </div>;
}
