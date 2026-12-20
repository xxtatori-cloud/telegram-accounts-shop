"""Вспомогательные функции программы доступа (без зависимости от Telethon)."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Mapping, MutableMapping, Optional

SERVICE_ACCOUNT_ID = 777000

# «Ваш код для входа: 12345», «Login code: 12345», «Код: 12345» и похожие варианты.
_CODE_WITH_KEYWORD = re.compile(
    r"(?:код(?:\s+для\s+входа)?|login\s+code|sign[-\s]?in\s+code|your\s+code|code|verification\s+code)"
    r"[^\d]{0,60}?(?<!\d)(\d{4,6})(?!\d)",
    re.IGNORECASE | re.DOTALL,
)
_CODE_ANY = re.compile(r"(?<!\d)(\d{4,6})(?!\d)")


def extract_login_code(text: str) -> Optional[str]:
    """Извлекает код входа из текста сообщения служебного аккаунта Telegram (777000).

    Возвращает только цифры кода или None. Текст сообщения никогда не логируется.
    """
    if not text or not isinstance(text, str):
        return None
    normalized = text.replace("\u00a0", " ").replace("\u2009", " ").strip()
    if not normalized:
        return None

    match = _CODE_WITH_KEYWORD.search(normalized)
    if match:
        return match.group(1)

    candidates = _CODE_ANY.findall(normalized)
    unique = list(dict.fromkeys(candidates))
    if len(unique) == 1:
        return unique[0]
    return None


def parse_env_file(path: Path) -> dict[str, str]:
    """Простой парсер .env: KEY=VALUE, комментарии, кавычки, префикс export."""
    result: dict[str, str] = {}
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return result
    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        result[key] = value
    return result


def load_dotenv_files(
    paths: Iterable[Path],
    environ: Optional[MutableMapping[str, str]] = None,
) -> None:
    """Загружает .env-файлы, не перезаписывая уже заданные переменные окружения."""
    env = environ if environ is not None else os.environ
    for path in paths:
        for key, value in parse_env_file(Path(path)).items():
            env.setdefault(key, value)


class ConfigError(RuntimeError):
    """Понятная ошибка конфигурации программы доступа."""


@dataclass(frozen=True)
class AccessConfig:
    api_base: str
    internal_key: str
    session_key: str
    api_id: int
    api_hash: str
    poll_interval: float = 2.0
    log_level: str = "INFO"


def build_config(environ: Mapping[str, str]) -> AccessConfig:
    """Собирает конфигурацию из окружения. Значения ключей никогда не выводятся в лог."""
    api_id_raw = (environ.get("TG_API_ID") or "").strip()
    api_hash = (environ.get("TG_API_HASH") or "").strip()
    session_key = (environ.get("SESSION_KEY") or "").strip()
    internal_key = (environ.get("INTERNAL_API_KEY") or "").strip() or session_key
    port = (environ.get("PORT") or "3000").strip()
    api_base = (environ.get("INTERNAL_API_URL") or f"http://127.0.0.1:{port}").strip().rstrip("/")
    poll_raw = (environ.get("ACCESS_POLL_INTERVAL") or "2").strip()
    log_level = (environ.get("LOG_LEVEL") or "INFO").strip().upper()

    missing: list[str] = []
    if not api_id_raw:
        missing.append("TG_API_ID")
    if not api_hash:
        missing.append("TG_API_HASH")
    if not session_key:
        missing.append("SESSION_KEY")
    if not internal_key:
        missing.append("INTERNAL_API_KEY")
    if missing:
        raise ConfigError(
            "Программа доступа не настроена. Задайте переменные окружения: "
            + ", ".join(missing)
            + ". Значения берите из my.telegram.org и раздела секретов хостинга."
        )
    try:
        api_id = int(api_id_raw)
    except ValueError as exc:
        raise ConfigError("TG_API_ID должен быть числом из my.telegram.org.") from exc
    if api_id <= 0:
        raise ConfigError("TG_API_ID должен быть положительным числом.")
    try:
        poll_interval = max(0.5, float(poll_raw))
    except ValueError:
        poll_interval = 2.0
    return AccessConfig(
        api_base=api_base,
        internal_key=internal_key,
        session_key=session_key,
        api_id=api_id,
        api_hash=api_hash,
        poll_interval=poll_interval,
        log_level=log_level,
    )
