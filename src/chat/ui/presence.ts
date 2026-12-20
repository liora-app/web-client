// data-presence ↔ the scene, the CSS orb and the label under the light (spec §9.2).
// One attribute on .presence drives all of them; without motion only the label tells the state.
// `listening` is the page's own: while the person types (and the AI is idle in the conversation)
// the light is a little more awake. It never reaches the state machine — a keystroke is not an
// action — and nothing is sent: the label says so («Ви пишете…»). `breathing` while «Подихати
// хвилину» is open (spec §3.13): the CSS light holds still beside the exercise's circle (one pace on
// the screen); the scene and later the character get the state through setPresence. «В укритті»
// is silent, like «Якщо важко».

import type { GlControl } from '../../gl/core/boot'
import type { PresenceHandle } from '../../gl/presence'
import type { Model } from '../core/state'
import { PRESENCE_LABEL, type Presence } from './copy'
import { setAttr, setText } from './dom'

/** How long `listening` outlasts the last keystroke. */
const LISTEN_MS = 1600

export function presenceOf(model: Model): Presence {
  const { state } = model
  // The crisis closes every tool in the same step (reduce), so this never outlives it.
  if (state.s !== 'crisis' && model.overlay.some((o) => o.o === 'breathe')) return 'breathing'
  switch (state.s) {
    case 'chat':
      if (state.turn.p === 'streaming') return 'speaking'
      if (state.turn.p === 'waiting' || state.turn.p === 'busy-wait') return 'thinking'
      return 'idle'
    case 'summarizing':
      return 'summary'
    case 'saved':
      return 'saved'
    case 'crisis':
      return 'quiet'
    default:
      return 'idle'
  }
}

export type PresenceView = Readonly<{
  sync(model: Model): void
  pulse(): void
  /** The person typed in the field: `listening` for a moment, if the AI is idle in the conversation. */
  listen(): void
}>

export function createPresence(
  root: HTMLElement,
  gl: GlControl<PresenceHandle> | null,
): PresenceView {
  const label = root.querySelector<HTMLElement>('[data-presence-label]')
  let current: Presence | null = null
  let booting = true
  let lastModel: Model | null = null
  let listening = false
  let listenTimer = 0
  // «Зʼєднуємося» only after 400 ms, so a fast boot does not flash it (§3.2).
  const bootTimer = window.setTimeout(() => {
    if (booting && label) label.classList.add('presence__state--on')
  }, 400)

  const apply = (model: Model): void => {
    const base = presenceOf(model)
    const next: Presence = listening && base === 'idle' && model.state.s === 'chat' ? 'listening' : base
    const isBooting = model.state.s === 'booting'
    if (!isBooting && booting) {
      booting = false
      window.clearTimeout(bootTimer)
      label?.classList.add('presence__state--on')
    }
    if (label) setText(label, isBooting ? 'Зʼєднуємося' : PRESENCE_LABEL[next])
    if (next !== current) {
      current = next
      setAttr(root, 'data-presence', next)
      gl?.handle()?.setPresence(next)
    }
  }

  return {
    sync(model) {
      lastModel = model
      // A new screen (the crisis above all) ends the typing at once, and so does a sent message: the
      // field is empty, and a quick answer must not come back to «Ви пишете…».
      if (listening && (model.state.s !== 'chat' || presenceOf(model) !== 'idle')) {
        listening = false
        window.clearTimeout(listenTimer)
      }
      apply(model)
    },
    pulse() {
      gl?.handle()?.pulse()
    },
    listen() {
      if (lastModel === null || lastModel.state.s !== 'chat') return
      window.clearTimeout(listenTimer)
      const was = listening
      listening = true
      listenTimer = window.setTimeout(() => {
        listening = false
        if (lastModel) apply(lastModel)
      }, LISTEN_MS)
      if (!was) apply(lastModel)
    },
  }
}

/** Applies the page's presence to a scene that has just started (bootGL onReady). */
export function applyPresence(handle: PresenceHandle, root: HTMLElement): void {
  const value = root.getAttribute('data-presence')
  if (value !== null && value in PRESENCE_LABEL) handle.setPresence(value as Presence)
}
