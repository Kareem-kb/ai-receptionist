import { Button } from '@/shared/ui/button';

export default function FullPageMessage({ title, description, action }: { title: string; description?: string; action?: { label: string; onClick: () => void } }) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-6 text-foreground">
      <div className="max-w-md text-center" role="status">
        <h1 className="text-xl font-semibold">{title}</h1>
        {description ? <p className="mt-2 text-sm text-muted-foreground">{description}</p> : null}
        {action ? <Button className="mt-5" onClick={action.onClick}>{action.label}</Button> : null}
      </div>
    </main>
  );
}
