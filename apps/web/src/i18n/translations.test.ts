import { describe, expect, it } from 'vitest';
import { dirFor, otherLang, translations } from './translations';

describe('i18n', () => {
  it('has a translation for every supported language', () => {
    expect(Object.keys(translations).sort()).toEqual(['ar', 'en']);
  });

  it('maps Arabic to RTL and English to LTR', () => {
    expect(dirFor('ar')).toBe('rtl');
    expect(dirFor('en')).toBe('ltr');
  });

  it('toggles between the two languages', () => {
    expect(otherLang('ar')).toBe('en');
    expect(otherLang('en')).toBe('ar');
  });
});
