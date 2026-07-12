import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageCircle, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

const sessionStorageKey = 'ai-mind-widget-session';

export default function ChatWidget() {
  const { t } = useTranslation();
  const [token, setToken] = useState<string | null>(() => window.sessionStorage.getItem(sessionStorageKey));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (token) return;
    fetch('/api/widget/session', { method: 'POST' })
      .then(async (response) => {
        if (!response.ok) throw new Error(t('widget.unavailable'));
        return response.json() as Promise<{ token: string }>;
      })
      .then((body) => {
        window.sessionStorage.setItem(sessionStorageKey, body.token);
        setToken(body.token);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('widget.unavailable')));
  }, [t, token]);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), [messages]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || !token || sending) return;
    setInput('');
    setError(null);
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', text }]);
    setSending(true);
    try {
      const response = await fetch('/api/widget/messages', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      const body = await response.json() as { reply?: string; error?: string };
      if (!response.ok || !body.reply) throw new Error(body.error ?? t('widget.sendFailed'));
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'assistant', text: body.reply! }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('widget.sendFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 p-3">
      <Card className="flex h-[min(760px,calc(100vh-24px))] w-full max-w-md flex-col overflow-hidden shadow-lg">
        <CardHeader className="flex-row items-center justify-between border-b">
          <div><CardTitle className="flex items-center gap-2"><MessageCircle className="size-5" />{t('widget.title')}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{t('widget.description')}</p></div>
          <LanguageSwitcher />
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col p-0">
          <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            {!messages.length ? <p className="rounded-lg bg-muted p-3 text-sm">{t('widget.welcome')}</p> : null}
            {messages.map((message) => (
              <div key={message.id} className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm ${message.role === 'user' ? 'ms-auto bg-primary text-primary-foreground' : 'me-auto bg-muted'}`}>{message.text}</div>
            ))}
            {sending ? <div className="me-auto flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm"><LoaderCircle className="size-4 animate-spin" />{t('widget.thinking')}</div> : null}
            <div ref={endRef} />
          </div>
          <form onSubmit={send} className="border-t p-3">
            {error ? <p role="alert" className="mb-2 text-xs text-destructive">{error}</p> : null}
            <div className="flex gap-2"><Input value={input} onChange={(event) => setInput(event.target.value)} maxLength={2000} placeholder={t('widget.placeholder')} disabled={!token || sending} aria-label={t('widget.placeholder')} /><Button type="submit" size="icon" disabled={!token || sending || !input.trim()} aria-label={t('widget.send')}><Send /></Button></div>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
