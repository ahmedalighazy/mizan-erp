import { useEffect, useState } from 'react';
import { dirFor, otherLang, translations, type Lang } from './i18n/translations';

export function App() {
  const [lang, setLang] = useState<Lang>('ar');
  const t = translations[lang];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirFor(lang);
  }, [lang]);

  return (
    <main style={{ fontFamily: 'sans-serif', padding: '2rem', textAlign: 'center' }}>
      <h1>{t.title}</h1>
      <p>{t.subtitle}</p>
      <button type="button" onClick={() => setLang(otherLang(lang))}>
        {t.toggleLabel}
      </button>
    </main>
  );
}
