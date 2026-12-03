import { maskPausedLineInline } from '../core/helplines'
import type { State } from '../core/state'
import { copyText } from './clipboard'
import { byEl, setText } from './dom'

/** A deliberate handoff to another app, available only after the conversation ends. */
export async function shareWithPerson(button: HTMLElement, state: State): Promise<void> {
  if (state.s !== 'saved' && state.s !== 'ended') return
  const root = button.closest<HTMLElement>('[data-screen]')
  if (!root || root.hidden) return
  const select = byEl<HTMLSelectElement>('share-choice', root)
  const status = byEl('share-status', root)
  const choice = select.selectedIndex
  if (choice < 0) return
  const thought = state.s === 'saved' ? state.summary.bullets[choice] : select.options[choice]?.textContent
  if (!thought?.trim()) return
  const prefix = state.s === 'saved' ? (byEl('share-prefix', root).textContent ?? '') : ''
  const text = maskPausedLineInline(`${prefix}${thought.trim()}`)
  button.setAttribute('aria-busy', 'true')
  setText(status, '')
  let result = 'share-failed'
  try {
    if (typeof navigator.share === 'function') {
      await navigator.share({ text })
      result = 'share-sent'
    } else {
      result = (await copyText(text)) ? 'share-copied' : 'share-failed'
    }
  } catch (error) {
    result = error instanceof DOMException && error.name === 'AbortError' ? 'share-cancelled' : 'share-failed'
  } finally {
    button.removeAttribute('aria-busy')
  }
  if (!root.hidden) setText(status, byEl(result, root).textContent ?? '')
}
