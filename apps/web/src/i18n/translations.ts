// CMN-18: Arabic/English, RTL from day one. The document's printed language
// is independent of the signed-in user's UI language (that distinction
// matters a lot later — M06/M22 — but the toggle itself starts here).
export type Lang = 'ar' | 'en';

export interface Translation {
  title: string;
  subtitle: string;
  toggleLabel: string;
}

export const translations: Record<Lang, Translation> = {
  ar: {
    title: 'ميزان',
    subtitle: 'نظام إدارة موارد المؤسسات',
    toggleLabel: 'English',
  },
  en: {
    title: 'Mizan',
    subtitle: 'Enterprise Resource Planning',
    toggleLabel: 'عربي',
  },
};

export function otherLang(lang: Lang): Lang {
  return lang === 'ar' ? 'en' : 'ar';
}

export function dirFor(lang: Lang): 'rtl' | 'ltr' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}
