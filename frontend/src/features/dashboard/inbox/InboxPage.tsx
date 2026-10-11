import ResourceErrorState from '@/features/dashboard/ResourceErrorState'
import { usePollingResource } from '@/features/dashboard/usePollingResource'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { Skeleton } from '@/shared/ui/skeleton'
import type { Session } from '@supabase/supabase-js'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  claimHandoff,
  closeHandoff,
  getHandoffDetail,
  getHandoffQueues,
  releaseHandoff,
  sendHandoffMessage,
} from './inbox.api'
import type { HandoffDetail, HandoffSummary, TranscriptMessage } from './inbox.types'

interface InboxPageProps {
  session: Session
  onUpdated: (date: Date) => void
}

const waitingMinutes = (createdAt: string): number =>
  Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000))

function HandoffListItem({
  handoff,
  selected,
  onSelect,
}: {
  handoff: HandoffSummary
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const label = handoff.customerName?.trim() || t('inbox.customer')
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected}
      className={`w-full rounded-md border p-3 text-start transition-colors hover:bg-accent ${
        selected ? 'border-primary bg-accent' : 'border-border'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{label}</span>
        {handoff.status === 'queued' ? (
          <Badge variant="secondary">{t('inbox.waitMinutes', { count: waitingMinutes(handoff.createdAt) })}</Badge>
        ) : (
          <Badge variant="outline">{t(`inbox.status.${handoff.status}`)}</Badge>
        )}
      </div>
      {handoff.lastMessageText ? (
        <p className="mt-1 truncate text-sm text-muted-foreground">{handoff.lastMessageText}</p>
      ) : null}
    </button>
  )
}

function HandoffList({
  title,
  handoffs,
  emptyText,
  selectedId,
  onSelect,
}: {
  title: string
  handoffs: HandoffSummary[]
  emptyText: string
  selectedId: string | null
  onSelect: (handoffId: string) => void
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {title}
          <Badge variant="secondary" className="ms-2">
            {handoffs.length}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {handoffs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          handoffs.map((handoff) => (
            <HandoffListItem
              key={handoff.id}
              handoff={handoff}
              selected={handoff.id === selectedId}
              onSelect={() => onSelect(handoff.id)}
            />
          ))
        )}
      </CardContent>
    </Card>
  )
}

function TranscriptLine({ message }: { message: TranscriptMessage }) {
  const { t } = useTranslation()
  if (message.purpose === 'handoff_notice') {
    return (
      <p className="mx-auto max-w-md rounded-md bg-muted px-3 py-2 text-center text-xs text-muted-foreground">
        {message.contentText ?? t('inbox.systemNotice')}
      </p>
    )
  }
  if (message.status === 'skipped') {
    return (
      <p className="mx-auto max-w-md rounded-md bg-muted px-3 py-2 text-center text-xs italic text-muted-foreground">
        {t('inbox.suppressedReply')}
        {message.contentText ? `: ${message.contentText}` : ''}
      </p>
    )
  }
  if (!message.contentText) return null
  const fromCustomer = message.direction === 'inbound'
  return (
    <div className={`flex ${fromCustomer ? 'justify-start' : 'justify-end'}`}>
      <div
        className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${
          fromCustomer ? 'bg-muted' : 'bg-primary text-primary-foreground'
        }`}
      >
        <p className="whitespace-pre-wrap">{message.contentText}</p>
        <p className="mt-1 text-[10px] opacity-70">{fromCustomer ? t('inbox.customer') : t('inbox.you')}</p>
      </div>
    </div>
  )
}

export default function InboxPage({ session, onUpdated }: InboxPageProps) {
  const { t } = useTranslation()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<HandoffDetail | null>(null)
  const [detailError, setDetailError] = useState(false)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(false)

  const load = useCallback(() => getHandoffQueues(session.access_token), [session.access_token])
  const resource = usePollingResource(load, onUpdated, 5000)

  // Drop the selection when the chat leaves both lists (claimed by someone
  // else, closed by a timeout, or finished).
  useEffect(() => {
    if (!selectedId || !resource.data) return
    const stillListed =
      resource.data.queue.some((handoff) => handoff.id === selectedId) ||
      resource.data.mine.some((handoff) => handoff.id === selectedId)
    if (!stillListed) {
      setSelectedId(null)
      setDetail(null)
    }
  }, [resource.data, selectedId])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    let active = true
    setDetailError(false)
    getHandoffDetail(session.access_token, selectedId)
      .then((loaded) => {
        if (active) setDetail(loaded)
      })
      .catch(() => {
        if (active) setDetailError(true)
      })
    return () => {
      active = false
    }
  }, [selectedId, session.access_token])

  const refreshDetail = useCallback(async () => {
    if (!selectedId) return
    try {
      setDetail(await getHandoffDetail(session.access_token, selectedId))
    } catch {
      setDetailError(true)
    }
  }, [selectedId, session.access_token])

  const act = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true)
      setActionError(false)
      try {
        await action()
      } catch {
        setActionError(true)
      } finally {
        setBusy(false)
      }
      await resource.reload(false, true)
      await refreshDetail()
    },
    [refreshDetail, resource],
  )

  const sendReply = useCallback(async () => {
    const text = reply.trim()
    if (!text || !selectedId) return
    // Going through act keeps one busy/error path and also refreshes the
    // lists, so the chat moves to the right place after a reply.
    await act(async () => {
      await sendHandoffMessage(session.access_token, selectedId, text)
      setReply('')
    })
  }, [act, reply, selectedId, session.access_token])

  if (resource.loading && !resource.data) return <Skeleton className="h-170 rounded-xl" />
  if (resource.error && !resource.data) {
    return (
      <ResourceErrorState
        title={t('inbox.unavailable')}
        description={t('inbox.unavailableDescription')}
        onRetry={() => void resource.reload(true, true)}
      />
    )
  }

  const queue = resource.data?.queue ?? []
  const mine = resource.data?.mine ?? []
  const selected = detail?.handoff ?? null
  const canReply = Boolean(selected && mine.some((handoff) => handoff.id === selected.id))

  return (
    <div className="space-y-4">
      {resource.error ? (
        <Card role="alert" className="border-amber-200 bg-amber-50/50">
          <CardContent className="text-sm text-amber-900">{t('inbox.refreshFailed')}</CardContent>
        </Card>
      ) : null}
      {actionError ? (
        <Card role="alert" className="border-destructive/50 bg-destructive/5">
          <CardContent className="text-sm text-destructive">{t('inbox.actionFailed')}</CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <div className="space-y-4">
          <HandoffList
            title={t('inbox.queue')}
            handoffs={queue}
            emptyText={t('inbox.emptyQueue')}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
          <HandoffList
            title={t('inbox.mine')}
            handoffs={mine}
            emptyText={t('inbox.emptyMine')}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </div>

        <Card className="flex min-h-[28rem] flex-col">
          <CardHeader>
            <CardTitle className="text-base">
              {selected ? selected.customerName?.trim() || t('inbox.customer') : t('inbox.selectChat')}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            {detailError ? <p className="text-sm text-destructive">{t('inbox.loadFailed')}</p> : null}
            <div className="flex-1 space-y-2 overflow-y-auto">
              {selected
                ? (detail?.messages ?? []).map((message) => <TranscriptLine key={message.id} message={message} />)
                : null}
            </div>
            {selected ? (
              <div className="space-y-2 border-t pt-3">
                <div className="flex flex-wrap gap-2">
                  {selected.status === 'queued' ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void act(() => claimHandoff(session.access_token, selected.id))}
                    >
                      {t('inbox.claim')}
                    </Button>
                  ) : null}
                  {canReply ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void act(() => releaseHandoff(session.access_token, selected.id))}
                      >
                        {t('inbox.release')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void act(() => closeHandoff(session.access_token, selected.id))}
                      >
                        {t('inbox.close')}
                      </Button>
                    </>
                  ) : null}
                </div>
                {canReply ? (
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void sendReply()
                    }}
                  >
                    <Input
                      value={reply}
                      onChange={(event) => setReply(event.target.value)}
                      placeholder={t('inbox.replyPlaceholder')}
                      maxLength={2000}
                      aria-label={t('inbox.replyPlaceholder')}
                    />
                    <Button type="submit" size="sm" disabled={busy || !reply.trim()}>
                      {busy ? t('inbox.sending') : t('inbox.send')}
                    </Button>
                  </form>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
