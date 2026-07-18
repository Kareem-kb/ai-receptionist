import { useTranslation } from 'react-i18next';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';

export default function ResourceErrorState({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Card role="alert" className="border-amber-200 bg-amber-50/50">
      <CardHeader>
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-amber-700" />
          <div><CardTitle className="text-base text-amber-950">{title}</CardTitle><CardDescription className="mt-1 text-amber-900/80">{description}</CardDescription></div>
        </div>
      </CardHeader>
      <CardContent><Button variant="outline" size="sm" onClick={onRetry}>{t('common.tryAgain')}</Button></CardContent>
    </Card>
  );
}
