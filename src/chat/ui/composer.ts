// The message field (spec §3.7.3). No <form>, no maxlength (it would cut a pasted text silently).
// - Lengths in code points, the way the server counts them.
// - pointer: fine — Enter sends, Shift+Enter is a new line; pointer: coarse — Enter is a new line and
//   only the button sends; Ctrl/Cmd+Enter always sends; never during IME composition.
// - The button keeps the focus in the field on touch (pointerdown → preventDefault).
// - A pill: «Інструменти» on the left and «Надіслати» / «Зупинити» on the right sit inside the field;
//   the field grows with its text (field-sizing: content, the scrollHeight fallback below).

import { CONTENT_COUNTER_FROM, MAX_CONTENT, codePoints } from '../core/limits'
import { SAY_INSERTED, counter, moodSentence } from './copy'
import { byEl, finePointer, fromTemplate, setAttr, setText, show } from './dom'

export type ComposerMode = 'send' | 'stop'
const emptyChoices = () => ({ starter: new Set<string>(), mood: new Set<string>() })
type Choices = ReturnType<typeof emptyChoices>

// The chat API takes a single user message. Keep its context out of the editable draft.
function contextText({ starter, mood }: Choices): string {
  return [mood.size ? moodSentence([...mood].join(', ')) : '', ...starter].filter(Boolean).join('\n')
}

export type Composer = Readonly<{
  value(): string
  clear(): void
  sent(): void
  put(text: string): void
  toggleStarter(text: string): void
  clearStarters(): void
  addMoods(words: readonly string[]): void
  focus(): void
  setPlaceholder(text: string): void
  /** send: «Надіслати» (aria-disabled while empty or blocked); stop: «Зупинити відповідь». */
  setMode(mode: ComposerMode, blocked: boolean): void
  element: HTMLElement
}>

export function createComposer(
  root: HTMLElement,
  onSend: () => void,
  onStop: () => void,
  onType: () => void = () => {},
  say: (text: string) => void = () => {},
): Composer {
  const input = root.querySelector<HTMLTextAreaElement>('textarea')!
  const button = byEl<HTMLButtonElement>('composer-send', root)
  const count = byEl('composer-count', root)
  const keys = root.querySelector<HTMLElement>('.composer__keys')!
  const choices = byEl('choices', root)
  const kinds = ['starter', 'mood'] as const
  const done = byEl('choices-done', root)
  const tools = byEl('composer-tools', root)
  let selected = emptyChoices()
  let pending = emptyChoices()
  const value = (): string => [contextText(selected), input.value].filter(Boolean).join('\n')
  let mode: ComposerMode = 'send'
  let blocked = false
  const autoSize = !CSS.supports('field-sizing', 'content')

  const grow = (): void => {
    if (!autoSize) return
    input.style.setProperty('height', 'auto')
    input.style.setProperty('height', `${input.scrollHeight + 2}px`)
  }

  const refresh = (): void => {
    const text = value()
    const length = codePoints(text)
    const over = length > MAX_CONTENT
    show(count, length >= CONTENT_COUNTER_FROM)
    setText(count, length >= CONTENT_COUNTER_FROM ? counter(length, MAX_CONTENT) : '')
    count.classList.toggle('composer__count--over', over)
    if (mode === 'stop') {
      setAttr(button, 'aria-label', 'Зупинити відповідь')
      setAttr(button, 'aria-disabled', null)
      button.dataset.mode = 'stop'
      return
    }
    // Over 4000 code points it is as inactive as it looks (§3.7.3); a press still reaches onSend and
    // repeats the hint.
    const inactive = text.trim() === '' || blocked || over
    button.dataset.mode = inactive ? 'empty' : 'ready'
    setAttr(button, 'aria-label', 'Надіслати')
    setAttr(button, 'aria-disabled', inactive ? 'true' : null)
  }

  const describe = (): void => {
    // The key hint is true only for a fine pointer.
    const ids = Array.from(choices.querySelectorAll('span'), (label) => label.id)
    if (finePointer()) ids.push('composer-keys')
    ids.push('composer-note')
    setAttr(input, 'aria-describedby', ids.join(' '))
    setAttr(input, 'enterkeyhint', finePointer() ? 'send' : 'enter')
    show(keys, finePointer())
  }

  const renderChoices = (): void => {
    choices.replaceChildren()
    for (const kind of kinds) {
      for (const text of selected[kind]) {
        const chip = fromTemplate<HTMLButtonElement>('choice')
        chip.querySelector(`[data-icon]:not([data-icon="${kind}"])`)?.remove()
        const label = chip.querySelector('span')!
        label.id = `choice-${choices.childElementCount}`
        label.textContent = kind === 'mood' ? `Настрій · ${text}` : text
        chip.setAttribute('aria-label', `Прибрати «${label.textContent}»`)
        chip.addEventListener('click', () => {
          selected[kind].delete(text)
          renderChoices()
          const target = finePointer() ? input : tools
          target.focus({ preventScroll: true })
        })
        choices.append(chip)
      }
    }
    for (const option of root.querySelectorAll('.starter')) {
      setAttr(option, 'aria-pressed', String(selected.starter.has(option.textContent ?? '')))
    }
    show(done, selected.starter.size > 0)
    show(choices, choices.childElementCount > 0)
    describe()
    refresh()
  }

  const finishChoice = (): void => {
    if (finePointer()) input.focus()
    else {
      tools.focus({ preventScroll: true })
      say(SAY_INSERTED)
    }
  }
  done.addEventListener('click', () => {
    done.closest<HTMLElement>('[popover]')?.hidePopover()
    finishChoice()
  })

  const reset = (): void => {
    selected = emptyChoices()
    input.value = ''
    grow()
    renderChoices()
  }

  input.addEventListener('input', () => {
    grow()
    refresh()
    onType()
  })
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
    const always = event.ctrlKey || event.metaKey
    if (!always && (event.shiftKey || !finePointer())) return
    event.preventDefault()
    // While the answer comes, Enter neither sends nor stops (§3.7.3).
    if (mode === 'send') onSend()
  })
  button.addEventListener('pointerdown', (event) => event.preventDefault())
  button.addEventListener('click', () => {
    if (mode === 'stop') onStop()
    else onSend()
  })
  window.matchMedia('(pointer: fine)').addEventListener('change', describe)
  describe()
  refresh()

  return {
    element: root,
    value,
    clear() {
      pending = emptyChoices()
      reset()
    },
    sent() {
      // Keep only the choices for «Змінити» on a stopped or failed turn.
      pending = selected
      reset()
    },
    put(text) {
      const prefix = contextText(pending)
      const restore = prefix !== '' && (text === prefix || text.startsWith(prefix + '\n'))
      selected = restore ? pending : emptyChoices()
      pending = emptyChoices()
      input.value = restore ? text.slice(prefix.length + 1) : text
      grow()
      renderChoices()
      input.focus()
    },
    toggleStarter(text) {
      if (!selected.starter.delete(text)) selected.starter.add(text)
      renderChoices()
      choices.scrollTop = 0
    },
    clearStarters() {
      if (!selected.starter.size) return
      selected.starter.clear()
      renderChoices()
    },
    addMoods(words) {
      for (const word of words) selected.mood.add(word)
      renderChoices()
      choices.scrollTop = choices.scrollHeight
      finishChoice()
    },
    focus: () => input.focus(),
    setPlaceholder(text) {
      setAttr(input, 'placeholder', text)
    },
    setMode(next, isBlocked) {
      if (next === mode && isBlocked === blocked) return
      mode = next
      blocked = isBlocked
      refresh()
    },
  }
}
