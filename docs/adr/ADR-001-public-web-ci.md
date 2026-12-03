# ADR-001: CI публічного web-client

Після публікації `web-client` GitHub Actions дозволяє йому викликати reusable workflows у публічних репозиторіях. Спільні перевірки з приватного `devops` доступні приватним репозиторіям Liora.

Для `web-client` pre-commit, gitleaks і Playwright запускаються через локальні reusable workflows. Перевірка Conventional Commits у заголовку працює на `pull_request` з правом читання. Для незавершених PR використовуємо draft. Обидві назви обов’язкових перевірок збережено.

Зміни лише у workflows чи документації не запускають автоматичний деплой застосунку. Для ручного деплою з `main` є workflow `Deploy`.
