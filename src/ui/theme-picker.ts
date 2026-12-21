import { initTheme, onThemeChange, resolvedTheme, setTheme, themesSupported, type Theme } from './theme'

export function initThemePicker({ root, radios }: { root: HTMLElement | null; radios: HTMLElement | null }): void {
  initTheme()
  if (!themesSupported()) {
    if (radios) radios.hidden = true
    return
  }

  const button = root?.querySelector<HTMLButtonElement>('[data-theme-toggle]')
  const inputs = radios?.querySelectorAll<HTMLInputElement>('input[type="radio"]')

  function sync(theme: Theme): void {
    if (button) {
      button.dataset.choice = theme
      button.setAttribute('aria-label', theme === 'dark' ? 'Вигляд: темна' : 'Вигляд: світла')
      button.setAttribute('aria-description', theme === 'dark' ? 'Увімкнути світлу тему' : 'Увімкнути темну тему')
    }
    inputs?.forEach(input => {
      input.checked = input.value === theme
      input.closest('label')?.classList.toggle('pill--on', input.checked)
    })
  }

  sync(resolvedTheme())
  onThemeChange(sync)
  if (root && button) {
    button.addEventListener('click', () => setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark'))
    root.hidden = false
  }
  inputs?.forEach(input => input.addEventListener('click', () => setTheme(input.value)))
}
