import { useTranslation } from 'react-i18next';
import type { SupportedLanguage } from '@/i18n';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const languageOptions: Array<{ code: SupportedLanguage; labelKey: 'common.english' | 'common.arabic' }> = [
  { code: 'en', labelKey: 'common.english' },
  { code: 'ar', labelKey: 'common.arabic' },
];

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const currentLanguage: SupportedLanguage = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';

  const changeLanguage = (language: unknown) => {
    if (language === 'en' || language === 'ar') {
      void i18n.changeLanguage(language);
    }
  };

  return (
    <Select value={currentLanguage} onValueChange={changeLanguage}>
      <SelectTrigger size="sm" className="min-w-14" aria-label={t('common.language')} title={t('common.language')}>
        <SelectValue className="font-semibold">{currentLanguage.toUpperCase()}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false} className="min-w-40">
        {languageOptions.map((option) => (
          <SelectItem key={option.code} value={option.code}>{t(option.labelKey)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
