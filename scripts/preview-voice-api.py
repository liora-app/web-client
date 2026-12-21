"""Start the site's normal API with a private temporary development database."""
import os
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path

postgres = Path(os.environ.get("LIORA_PG_BIN", "C:/Program Files/PostgreSQL/18/bin"))
data = Path(tempfile.mkdtemp(prefix="liora-room-pg-"))
admin, app, migrate = (secrets.token_hex(32) for _ in range(3))
db = "127.0.0.1:55433/liora"
env = dict(os.environ, APP_ENV="dev", AUTH_DEV_LOGIN="true",
           WEB_APP_URL="http://127.0.0.1:4189", PUBLIC_BASE_URL="http://127.0.0.1:4189",
           CORS_ORIGINS="http://127.0.0.1:4189",
           DATABASE_URL=f"postgresql+asyncpg://liora_app:{app}@{db}",
           MIGRATIONS_DATABASE_URL=f"postgresql+asyncpg://liora_migrator:{migrate}@{db}",
           SESSION_SECRET=secrets.token_hex(32), LOG_SALT=secrets.token_hex(32),
           LLM_PROVIDER="openai_compat", LLM_BASE_URL="http://127.0.0.1:11434/v1",
           LLM_CHAT_MODEL="liora-qwen", LLM_SUMMARY_MODEL="liora-qwen",
           LLM_PROVIDER_NAME="Локальна модель Qwen3 4B на цьому комп’ютері", LLM_PROVIDER_COUNTRY="UA",
           LLM_HISTORY_CHAR_BUDGET="9000", LLM_MAX_TOKENS="400")

def pg(tool: str, *args: str, sql: str = "") -> None:
    subprocess.run([postgres / (tool + ".exe"), *args], check=True, input=sql,
                   text=True, env=dict(os.environ, PGPASSWORD=admin))

with tempfile.NamedTemporaryFile(mode="w", delete_on_close=False) as password:
    password.write(admin + "\n")
    password.close()
    pg("initdb", "-U", "postgres", "-D", str(data), "--auth=scram-sha-256",
       "--no-locale", "-E", "UTF8", "--pwfile=" + password.name)
pg("pg_ctl", "-D", str(data), "-l", str(data / "pg.log"), "-o", "-h 127.0.0.1 -p 55433", "-w", "start")
try:
    args = ["-X", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "55433", "-U", "postgres"]
    pg("psql", *args, "-d", "postgres", sql=f"""
    CREATE ROLE liora_migrator LOGIN PASSWORD '{migrate}';
    CREATE ROLE liora_app LOGIN PASSWORD '{app}';
    CREATE DATABASE liora OWNER liora_migrator;
    """)
    roles = Path("db/init/01-roles.sh").read_text(encoding="utf-8")
    grants = roles[roles.index("REVOKE ALL"):].split("\nSQL")[0].replace(':"db"', "liora")
    pg("psql", *args, "-d", "liora", sql=grants)
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], env=env, check=True)
    env.pop("MIGRATIONS_DATABASE_URL")
    subprocess.run([sys.executable, "-m", "uvicorn", "app.main:create_app", "--factory",
                    "--host", "127.0.0.1", "--port", "8787", "--no-access-log"], env=env, check=True)
finally:
    pg("pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop")
