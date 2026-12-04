import { useMemo, useState } from 'react'
import { useDemoOutbox } from '../../../api/queries'
import type { OutboxMessage } from '../../../api/types'
import { LONG_MONTHS } from '../../../api/format'
import { C } from '../../../theme/tokens'
import { Icon } from '../../../components/Icon'
import { Mono } from '../../../components/primitives'

/**
 * The designed demo outbox (proposal §4.6) — a separate demo route, opened in
 * a second tab so the demoer can keep it on the side while driving the console.
 *
 * The route takes no session: console tokens live in memory in their own tab,
 * so a second tab has no session to show, and the outbox endpoint is public
 * and double-gated server-side (seed/demo profile, mock integrations) — the
 * same anonymous read the sign-in screens already use to find the code. Where
 * the gates are closed the endpoint answers 404 and this screen says so. The
 * screen itself is labelled DEMO throughout, and nothing here sends anything:
 * every message is a rendered representation of what the person would have
 * received.
 *
 * Member messages are the SMS they would have received (members have no email
 * on record — the roster holds phones only), addressed by name and phone.
 * Officer messages are rendered emails to their @csp.ng addresses.
 */
export function DemoOutboxPage() {
  return (
    <div style={{ minHeight: '100dvh', background: C.surface }}>
      <ConsoleOutboxScreen />
    </div>
  )
}

type Filter = 'all' | 'email' | 'sms'

const TEMPLATE_LABELS: Record<string, string> = {
  otp: 'Sign-in code',
  return_arrived: 'Return file arrived',
  exceptions_waiting: 'Exceptions waiting',
  batch_authorised: 'Batch authorised',
  enrolled: 'Enrolled',
  left_payroll: 'Left payroll',
}

function templateLabel(message: OutboxMessage): string {
  if (message.template && TEMPLATE_LABELS[message.template]) return TEMPLATE_LABELS[message.template]
  if (message.kind === 'otp') return 'Sign-in code'
  return 'Notification'
}

function subjectOf(message: OutboxMessage): string {
  if (message.subject) return message.subject
  return message.channel === 'email' ? 'Message from Civil Servant Protect' : 'SMS from Civil Servant Protect'
}

/** "4 Dec 2026, 09:41" — the time is local, as the demoer reads the clock. */
function sentLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getDate()} ${LONG_MONTHS[date.getMonth()].slice(0, 3)} ${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function ConsoleOutboxScreen() {
  const outbox = useDemoOutbox(undefined, true)
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<string | null>(null)

  const messages = useMemo(() => {
    const all = outbox.data?.messages ?? []
    // Newest first: the list arrives oldest first.
    const ordered = [...all].reverse()
    if (filter === 'all') return ordered
    return ordered.filter((m) => (m.channel ?? 'sms') === filter)
  }, [outbox.data, filter])

  const counts = useMemo(() => {
    const all = outbox.data?.messages ?? []
    return {
      all: all.length,
      email: all.filter((m) => m.channel === 'email').length,
      sms: all.filter((m) => m.channel !== 'email').length,
    }
  }, [outbox.data])

  const failed = outbox.isError

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '28px clamp(16px, 4vw, 32px) 48px' }}>
      <header>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-.01em', margin: 0 }}>
            Demo outbox
          </h1>
          <Mono
            size={10}
            color={C.ochreInk}
            style={{ background: C.ochreBg, border: `1px solid ${C.ochreBorder}`, borderRadius: 99, padding: '3px 9px', letterSpacing: '.1em' }}
          >
            DEMO
          </Mono>
        </div>
        <p style={{ fontSize: 14, lineHeight: 1.55, color: C.mut, margin: '10px 0 0', maxWidth: 620 }}>
          The messages the demo sent, as the people who would have received them see them. No
          real email or SMS is sent — everything here lives in the demo outbox only. Officer
          messages are emails to their @csp.ng addresses; member messages are the SMS they
          would have received, addressed by name and phone.
        </p>
        <p style={{ fontSize: 13, margin: '12px 0 0' }}>
          <a href="/console" style={{ color: C.g, fontWeight: 600, textDecoration: 'none' }}>
            ← Back to the console
          </a>
        </p>
      </header>

      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          marginTop: 22, paddingBottom: 14, borderBottom: `1px solid ${C.line}`,
        }}
        role="group"
        aria-label="Filter messages"
      >
        {(
          [
            ['all', `All (${counts.all})`],
            ['email', `Officer email (${counts.email})`],
            ['sms', `Member SMS (${counts.sms})`],
          ] as [Filter, string][]
        ).map(([value, label]) => {
          const on = filter === value
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() => setFilter(value)}
              style={{
                padding: '7px 12px', borderRadius: 99, cursor: 'pointer',
                border: `1px solid ${on ? C.g : C.line}`,
                background: on ? C.g : C.white,
                color: on ? C.white : C.mut,
                fontSize: 12.5, fontWeight: on ? 600 : 500, fontFamily: 'inherit',
              }}
            >
              {label}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => void outbox.refetch()}
          disabled={outbox.isFetching}
          style={{
            marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6,
            padding: '7px 12px', borderRadius: 99, cursor: outbox.isFetching ? 'default' : 'pointer',
            border: `1px solid ${C.line}`, background: C.white, color: C.mut,
            fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
            opacity: outbox.isFetching ? 0.6 : 1,
          }}
        >
          <Icon name="ph ph-arrow-clockwise" size={14} color={C.mut} />
          {outbox.isFetching ? 'Checking…' : 'Refresh'}
        </button>
      </div>

      {outbox.isPending && (
        <p style={{ fontSize: 14, color: C.mut, marginTop: 24 }}>Checking the outbox…</p>
      )}

      {failed && (
        <div
          style={{
            marginTop: 24, padding: 18, borderRadius: 12, background: C.white,
            border: `1px solid ${C.line}`,
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 700 }}>The demo outbox is not available here</div>
          <p style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, margin: '8px 0 0' }}>
            The outbox only answers in the demo — with the seed or demo profile running and
            mock integrations on. In any other deployment there is no outbox to read, and
            this screen stays empty rather than showing messages that were never sent.
          </p>
        </div>
      )}

      {!outbox.isPending && !failed && messages.length === 0 && (
        <div
          style={{
            marginTop: 24, padding: 18, borderRadius: 12, background: C.white,
            border: `1px solid ${C.line}`,
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 700 }}>Nothing sent yet</div>
          <p style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, margin: '8px 0 0' }}>
            {filter === 'all'
              ? 'Authorise a batch, receive a return file, propose an exception fix, or sign a member in — the message will land here.'
              : filter === 'email'
                ? 'No officer emails yet. Authorise a batch, receive a return file, or propose an exception fix and the email will land here.'
                : 'No member SMS yet. Enrol a member, take one off the schedule, or send a member a sign-in code and the SMS will land here.'}
          </p>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
        {messages.map((message) => (
          <OutboxCard
            key={message.id}
            message={message}
            open={openId === message.id}
            onToggle={() => setOpenId(openId === message.id ? null : message.id)}
          />
        ))}
      </div>
    </div>
  )
}

function OutboxCard({
  message,
  open,
  onToggle,
}: {
  message: OutboxMessage
  open: boolean
  onToggle: () => void
}) {
  const isEmail = message.channel === 'email'
  const toName = message.recipientName ?? (isEmail ? 'Officer' : 'Member')
  return (
    <article
      style={{
        background: C.white, border: `1px solid ${C.line}`, borderRadius: 12,
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        style={{
          display: 'flex', alignItems: 'flex-start', gap: 12, width: '100%',
          padding: '14px 16px', border: 0, background: 'transparent',
          textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
        }}
      >
        <span
          style={{
            flex: 'none', width: 34, height: 34, borderRadius: 9, marginTop: 1,
            background: isEmail ? C.gTint : C.ochreBg,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Icon
            name={isEmail ? 'ph ph-envelope' : 'ph ph-chat-text'}
            size={17}
            color={isEmail ? C.g : C.ochre}
          />
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span
            style={{
              display: 'block', fontSize: 14.5, fontWeight: 650, color: C.ink,
              lineHeight: 1.35,
            }}
          >
            {subjectOf(message)}
          </span>
          <span
            style={{
              display: 'block', fontSize: 12.5, color: C.mut, marginTop: 3,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}
          >
            To {toName} · {message.msisdn}
          </span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 7, flexWrap: 'wrap' }}>
            <Mono
              size={10}
              color={isEmail ? C.gInk : C.ochreInk}
              style={{
                background: isEmail ? C.gTint : C.ochreBg,
                borderRadius: 99, padding: '2px 8px', letterSpacing: '.06em',
              }}
            >
              {templateLabel(message).toUpperCase()}
            </Mono>
            <span style={{ fontSize: 12, color: C.faint }}>{sentLabel(message.sentAt)}</span>
          </span>
        </span>
          <Icon
            name={open ? 'ph ph-caret-up' : 'ph ph-caret-down'}
            size={16}
            color={C.faint}
            style={{ flex: 'none', marginTop: 4 }}
          />
      </button>

      {open && (
        <div style={{ borderTop: `1px solid ${C.line}`, padding: '16px' }}>
          {isEmail ? (
            <div>
              <div style={{ fontSize: 13, lineHeight: 1.6, color: C.mut }}>
                <div>
                  <span style={{ fontWeight: 600, color: C.ink }}>Subject: </span>
                  {subjectOf(message)}
                </div>
                <div>
                  <span style={{ fontWeight: 600, color: C.ink }}>To: </span>
                  {toName} &lt;{message.msisdn}&gt;
                </div>
                <div>
                  <span style={{ fontWeight: 600, color: C.ink }}>From: </span>
                  Civil Servant Protect &lt;no-reply@csp.ng&gt;
                </div>
              </div>
              <div style={{ borderTop: `1px solid ${C.line}`, margin: '12px 0' }} />
              <p
                style={{
                  fontSize: 14, lineHeight: 1.65, color: C.ink, margin: 0,
                  whiteSpace: 'pre-line',
                }}
              >
                {message.body}
              </p>
            </div>
          ) : (
            <div>
              <div style={{ fontSize: 13, lineHeight: 1.6, color: C.mut }}>
                <span style={{ fontWeight: 600, color: C.ink }}>SMS to </span>
                {toName} · {message.msisdn}
              </div>
              <div
                style={{
                  marginTop: 12, padding: '12px 14px', borderRadius: '4px 16px 16px 16px',
                  background: C.gTint, maxWidth: 480,
                }}
              >
                <p
                  style={{
                    fontSize: 14, lineHeight: 1.65, color: C.ink, margin: 0,
                    whiteSpace: 'pre-line',
                  }}
                >
                  {message.body}
                </p>
              </div>
              <p style={{ fontSize: 12, color: C.faint, margin: '10px 0 0' }}>
                Rendered as the SMS the member would have received · {sentLabel(message.sentAt)}
              </p>
            </div>
          )}
        </div>
      )}
    </article>
  )
}
