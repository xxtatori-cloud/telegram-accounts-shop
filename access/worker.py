#!/usr/bin/env python3
"""Программа доступа Telegram-магазина аккаунтов.

Отдельный процесс Python 3.12 + Telethon. Общается с основным сервером через
внутренний API на localhost (заголовок X-Internal-Key). Отвечает за:
  * привязку входа в аккаунт по коду от администратора;
  * слежение за сообщениями служебного аккаунта 777000 (коды входа покупателя);
  * обнаружение нового входа покупателя, завершение своей сессии и уведомление сервера.

Токены, коды входа и облачные пароли не пишутся в логи. Текст сообщений 777000 не логируется.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import signal
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Mapping, Optional
from urllib import error as urlerror
from urllib import request as urlrequest

ACCESS_DIR = Path(__file__).resolve().parent
ROOT_DIR = ACCESS_DIR.parent
if str(ACCESS_DIR) not in sys.path:
    sys.path.insert(0, str(ACCESS_DIR))

from access_utils import (  # noqa: E402
    SERVICE_ACCOUNT_ID,
    AccessConfig,
    ConfigError,
    build_config,
    extract_login_code,
    load_dotenv_files,
)

try:
    from telethon import TelegramClient, errors, events  # noqa: E402
    from telethon.sessions import StringSession  # noqa: E402
    from telethon.tl import functions, types  # noqa: E402
except ImportError as exc:  # pragma: no cover - защита от запуска без зависимостей
    print(
        "Не установлен Telethon. Выполните: pip install -r access/requirements.txt",
        file=sys.stderr,
    )
    raise SystemExit(1) from exc

logger = logging.getLogger("access")

DEVICE_MODEL = "Account Shop Access"
SYSTEM_VERSION = "1.0"
APP_VERSION = "1.0"
AUTH_POLL_INTERVAL = 4.0
MAX_JOBS_PER_LOOP = 5


class ApiError(RuntimeError):
    def __init__(self, status: int, message: str, code: Optional[str] = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


class AccessError(RuntimeError):
    """Ошибка сценария входа с понятным администратору текстом."""


class ApiClient:
    """Минимальный HTTP-клиент к внутреннему API сервера."""

    def __init__(self, base_url: str, internal_key: str, timeout: float = 20.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.internal_key = internal_key
        self.timeout = timeout

    def _request(self, method: str, path: str, payload: Optional[Mapping[str, Any]] = None) -> dict[str, Any]:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        req = urlrequest.Request(
            self.base_url + path,
            data=data,
            method=method,
            headers={
                "X-Internal-Key": self.internal_key,
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
        )
        try:
            with urlrequest.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read()
                return json.loads(raw.decode("utf-8")) if raw else {}
        except urlerror.HTTPError as exc:
            raw = exc.read()
            message = f"HTTP {exc.code}"
            code = None
            try:
                parsed = json.loads(raw.decode("utf-8"))
                message = str(parsed.get("error") or message)
                code = parsed.get("code")
            except Exception:
                pass
            raise ApiError(exc.code, message, code) from exc
        except (urlerror.URLError, TimeoutError, ConnectionError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise ApiError(0, f"Сервер API недоступен: {reason}") from exc

    def get(self, path: str) -> dict[str, Any]:
        return self._request("GET", path)

    def post(self, path: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        return self._request("POST", path, payload)


class Monitor:
    """Слежение за одним аккаунтом, ожидающим входа покупателя."""

    def __init__(self, worker: "AccessWorker", spec: Mapping[str, Any]) -> None:
        self.worker = worker
        self.order_id = int(spec["orderId"])
        self.product_id = int(spec["productId"])
        self.session = str(spec["session"])
        self.phone = str(spec.get("phone") or "")
        self.pending_baseline = {str(h) for h in (spec.get("baselineHashes") or [])}
        self.baseline: set[str] = set()
        self.client: Any = None
        self.closed = False
        self.login_started = False
        self.login_done = False
        self.last_auth_check = 0.0

    async def start(self) -> None:
        client = self.worker.create_client(self.session)
        self.client = client
        await client.connect()
        if not await client.is_user_authorized():
            raise AccessError("Сохранённый вход не авторизован в Telegram.")
        baseline = set(self.pending_baseline)
        if not baseline:
            # Если базовая линия не сохранилась, фиксируем текущие авторизации,
            # чтобы не принять нашу собственную сессию за вход покупателя.
            baseline = await self.worker.fetch_authorization_hashes(client)
        self.baseline = baseline
        client.add_event_handler(self._on_message, events.NewMessage(from_users=SERVICE_ACCOUNT_ID))
        client.add_event_handler(self._on_raw, events.Raw)
        await self.check_authorizations()

    async def _on_message(self, event: Any) -> None:
        try:
            if getattr(event, "sender_id", None) != SERVICE_ACCOUNT_ID:
                return
            text = getattr(event, "raw_text", None) or ""
            code = extract_login_code(text)
            if not code:
                logger.info("Сообщение служебного аккаунта без кода входа проигнорировано (заказ %s)", self.order_id)
                return
            logger.info("Получен код входа от служебного аккаунта (заказ %s, товар %s)", self.order_id, self.product_id)
            await self.worker.report_code(self.order_id, self.product_id, code)
        except ApiError as exc:
            logger.warning("Не удалось передать код на сервер (заказ %s): %s", self.order_id, exc)
        except Exception as exc:  # noqa: BLE001 - обработчик события не должен падать
            logger.warning("Ошибка обработки сообщения 777000 (заказ %s): %s", self.order_id, type(exc).__name__)

    async def _on_raw(self, event: Any) -> None:
        try:
            if isinstance(event, types.UpdateNewAuthorization):
                new_hash = str(getattr(event, "hash", ""))
                if new_hash and new_hash not in self.baseline:
                    logger.info("Событие нового входа в аккаунт (заказ %s)", self.order_id)
                    await self.handle_login()
        except Exception as exc:  # noqa: BLE001
            logger.warning("Ошибка обработки события входа (заказ %s): %s", self.order_id, type(exc).__name__)

    async def check_authorizations(self) -> None:
        """Резервная проверка входа по списку активных авторизаций аккаунта."""
        if self.closed or self.login_done or self.login_started or self.client is None:
            return
        hashes = await self.worker.fetch_authorization_hashes(self.client)
        if hashes - self.baseline:
            logger.info("Обнаружена новая авторизация в аккаунте (заказ %s)", self.order_id)
            await self.handle_login()

    async def handle_login(self) -> None:
        if self.closed or self.login_started or self.login_done:
            return
        self.login_started = True
        try:
            await self.worker.api.post(
                f"/internal/access/orders/{self.order_id}/logged-in",
                {"productId": self.product_id},
            )
        except ApiError as exc:
            if exc.status == 409 and exc.code == "ALREADY_DELIVERED":
                # Заказ уже завершён другим путём (например, ручной выдачей). Свою сессию всё равно закрываем.
                logger.info("Заказ %s уже завершён; закрываем свою сессию", self.order_id)
            else:
                self.login_started = False
                logger.warning("Сервер не принял событие входа (заказ %s): %s", self.order_id, exc)
                return
        self.login_done = True
        logger.info("Покупатель вошёл в аккаунт (заказ %s, товар %s); завершаем свою сессию", self.order_id, self.product_id)
        await self.logout_own_session()

    async def logout_own_session(self) -> None:
        """Сбрасывает только авторизацию программы доступа; покупатель остаётся в аккаунте."""
        if self.client is not None:
            try:
                await self.client.log_out()
                logger.info("Своя сессия входа завершена (заказ %s)", self.order_id)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Не удалось завершить свою сессию (заказ %s): %s", self.order_id, type(exc).__name__)
        await self.close()

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        if self.client is not None:
            try:
                if self.client.is_connected():
                    await self.client.disconnect()
            except Exception as exc:  # noqa: BLE001
                logger.debug("Ошибка отключения клиента: %s", type(exc).__name__)


@dataclass
class WorkerStats:
    jobs_done: int = 0
    jobs_failed: int = 0
    monitors_started: int = 0
    codes_reported: int = 0
    deliveries_completed: int = 0


class AccessWorker:
    def __init__(
        self,
        config: AccessConfig,
        api: Optional[ApiClient] = None,
        client_factory: Optional[Callable[[str], Any]] = None,
    ) -> None:
        self.config = config
        self.api = api or ApiClient(config.api_base, config.internal_key)
        self._client_factory = client_factory
        self.monitors: dict[int, Monitor] = {}
        self.failed_monitors: dict[tuple[int, int, str], float] = {}
        self.stats = WorkerStats()
        self._stop_event = asyncio.Event()

    # ---------- клиенты Telethon ----------

    def create_client(self, session: str = "") -> Any:
        if self._client_factory is not None:
            return self._client_factory(session)
        return TelegramClient(
            StringSession(session or None),
            self.config.api_id,
            self.config.api_hash,
            device_model=DEVICE_MODEL,
            system_version=SYSTEM_VERSION,
            app_version=APP_VERSION,
            connection_retries=2,
            retry_delay=1,
            timeout=15,
        )

    async def fetch_authorization_hashes(self, client: Any) -> set[str]:
        try:
            result = await client(functions.account.GetAuthorizationsRequest())
            return {str(auth.hash) for auth in result.authorizations}
        except Exception as exc:  # noqa: BLE001
            logger.warning("Не удалось получить список авторизаций: %s", type(exc).__name__)
            return set()

    # ---------- задания привязки входа ----------

    async def process_jobs(self, max_jobs: int = MAX_JOBS_PER_LOOP) -> None:
        for _ in range(max_jobs):
            data = await self.api.get("/internal/access/jobs/next")
            job = data.get("job")
            if not job:
                return
            await self.handle_job(job)

    async def handle_job(self, job: Mapping[str, Any]) -> None:
        job_id = int(job["jobId"])
        job_type = str(job.get("type"))
        product_id = int(job["productId"])
        phone = str(job.get("phone") or "")
        payload = job.get("payload") or {}
        client: Any = None
        result: dict[str, Any]

        try:
            if job_type == "bind_request":
                client = self.create_client()
                await client.connect()
                sent = await client.send_code_request(phone)
                pending_session = client.session.save()
                phone_code_hash = getattr(sent, "phone_code_hash", None)
                result = {
                    "ok": True,
                    "pendingSession": pending_session,
                    "phoneCodeHash": phone_code_hash,
                }
                logger.info("Код входа запрошен у Telegram (товар %s)", product_id)
            elif job_type == "bind_confirm":
                code = str(payload.get("code") or "")
                cloud_password = payload.get("cloudPassword") or None
                pending_session = str(payload.get("pendingSession") or "")
                phone_code_hash = payload.get("phoneCodeHash") or None
                client = self.create_client(pending_session)
                await client.connect()
                try:
                    await client.sign_in(phone=phone, code=code, phone_code_hash=phone_code_hash)
                except errors.SessionPasswordNeededError as exc:
                    if not cloud_password:
                        raise AccessError(
                            "У аккаунта включён облачный пароль. Введите облачный пароль и нажмите «Войти» ещё раз."
                        ) from exc
                    try:
                        await client.sign_in(password=str(cloud_password))
                    except errors.PasswordHashInvalidError as pwd_exc:
                        raise AccessError("Неверный облачный пароль. Проверьте пароль и попробуйте снова.") from pwd_exc
                baseline = await self.fetch_authorization_hashes(client)
                session_string = client.session.save()
                if not session_string:
                    raise AccessError("Не удалось сохранить сессию входа. Попробуйте ещё раз.")
                result = {"ok": True, "session": session_string, "baselineHashes": sorted(baseline)}
                logger.info("Вход в аккаунт выполнен, сессия сохранена (товар %s)", product_id)
            else:
                raise AccessError("Неизвестный тип задания программы доступа.")
        except AccessError as exc:
            result = {"ok": False, "error": str(exc)}
        except errors.PhoneCodeInvalidError:
            result = {"ok": False, "error": "Неверный код. Проверьте код из Telegram и попробуйте снова."}
        except errors.PhoneCodeExpiredError:
            result = {"ok": False, "error": "Код устарел. Запросите новый код входа и попробуйте снова."}
        except errors.PhoneCodeEmptyError:
            result = {"ok": False, "error": "Введите код из Telegram."}
        except errors.PasswordHashInvalidError:
            result = {"ok": False, "error": "Неверный облачный пароль. Проверьте пароль и попробуйте снова."}
        except errors.FloodWaitError as exc:
            wait_seconds = max(1, int(getattr(exc, "seconds", 0) or 0))
            result = {"ok": False, "error": f"Telegram просит подождать {wait_seconds} сек. перед повторной попыткой."}
        except errors.PhoneNumberInvalidError:
            result = {"ok": False, "error": "Telegram считает номер аккаунта некорректным. Проверьте номер в товаре."}
        except errors.PhoneNumberBannedError:
            result = {"ok": False, "error": "Номер заблокирован в Telegram."}
        except errors.ApiIdInvalidError:
            result = {"ok": False, "error": "Неверные TG_API_ID или TG_API_HASH. Проверьте данные с my.telegram.org."}
        except errors.AuthKeyUnregisteredError:
            result = {"ok": False, "error": "Сессия входа недействительна. Запросите код входа заново."}
        except ValueError as exc:
            logger.warning("Ошибка данных для входа (товар %s): %s", product_id, type(exc).__name__)
            result = {"ok": False, "error": "Не удалось выполнить вход. Запросите код входа заново и попробуйте снова."}
        except Exception as exc:  # noqa: BLE001 - процесс не должен падать из-за ошибки Telegram
            logger.warning("Ошибка выполнения задания %s (товар %s): %s", job_type, product_id, type(exc).__name__)
            result = {"ok": False, "error": f"Ошибка программы доступа ({type(exc).__name__}). Попробуйте ещё раз."}
        finally:
            if client is not None:
                try:
                    if client.is_connected():
                        await client.disconnect()
                except Exception:  # noqa: BLE001
                    pass

        if result.get("ok"):
            self.stats.jobs_done += 1
        else:
            self.stats.jobs_failed += 1
            logger.warning("Задание %s не выполнено (товар %s): %s", job_type, product_id, result.get("error"))
        try:
            await self.api.post(f"/internal/access/jobs/{job_id}/result", result)
        except ApiError as exc:
            logger.warning("Не удалось передать результат задания %s на сервер: %s", job_id, exc)

    # ---------- мониторинг заказов ----------

    async def report_code(self, order_id: int, product_id: int, code: str) -> None:
        response = await self.api.post(
            f"/internal/access/orders/{order_id}/code",
            {"productId": product_id, "code": code},
        )
        self.stats.codes_reported += 1
        logger.info(
            "Код передан на сервер (заказ %s): принят=%s, отправлен покупателю=%s",
            order_id,
            bool(response.get("accepted")),
            bool(response.get("delivered")),
        )

    async def sync_monitors(self) -> None:
        data = await self.api.get("/internal/access/monitors")
        specs = {int(item["productId"]): item for item in (data.get("monitors") or [])}
        now = time.monotonic()

        # Убираем мониторы, которых больше нет в списке сервера, или у которых изменилась сессия/заказ.
        for product_id in list(self.monitors.keys()):
            monitor = self.monitors[product_id]
            spec = specs.get(product_id)
            if monitor.closed:
                del self.monitors[product_id]
                continue
            if spec is None or int(spec["orderId"]) != monitor.order_id or str(spec["session"]) != monitor.session:
                await monitor.close()
                del self.monitors[product_id]
                logger.info("Мониторинг заказа %s остановлен", monitor.order_id)

        # Запускаем новые мониторы.
        for product_id, spec in specs.items():
            if product_id in self.monitors:
                continue
            order_id = int(spec["orderId"])
            key = (product_id, order_id, str(spec["session"]))
            last_failure = self.failed_monitors.get(key)
            if last_failure is not None and now - last_failure < 30.0:
                continue
            monitor = Monitor(self, spec)
            try:
                await monitor.start()
            except Exception as exc:  # noqa: BLE001
                self.failed_monitors[key] = now
                logger.warning(
                    "Не удалось начать слежение за заказом %s (товар %s): %s",
                    order_id,
                    product_id,
                    type(exc).__name__,
                )
                await monitor.close()
                try:
                    await self.api.post(
                        f"/internal/access/orders/{order_id}/delivery-failed",
                        {"productId": product_id, "reason": f"monitor_start_failed:{type(exc).__name__}"},
                    )
                    logger.warning("Заказ %s переведён в статус «нужна помощь»", order_id)
                except ApiError as api_exc:
                    logger.warning("Не удалось сообщить серверу о сбое выдачи (заказ %s): %s", order_id, api_exc)
                continue
            if monitor.closed:
                # Вход покупателя обнаружен сразу при подключении; монитор уже закрыт.
                self.stats.deliveries_completed += 1
                continue
            self.monitors[product_id] = monitor
            self.stats.monitors_started += 1
            logger.info("Следим за входом покупателя (заказ %s, товар %s)", order_id, product_id)

        # Чистим устаревшие записи о сбоях.
        active_keys = {(pid, int(spec["orderId"]), str(spec["session"])) for pid, spec in specs.items()}
        for key in list(self.failed_monitors.keys()):
            if key not in active_keys:
                del self.failed_monitors[key]

        # Резервная проверка списка активных авторизаций (раз в AUTH_POLL_INTERVAL секунд).
        for product_id in list(self.monitors.keys()):
            monitor = self.monitors[product_id]
            if monitor.closed:
                del self.monitors[product_id]
                continue
            if now - monitor.last_auth_check < AUTH_POLL_INTERVAL:
                continue
            monitor.last_auth_check = now
            try:
                await monitor.check_authorizations()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Не удалось проверить активные сессии (заказ %s): %s", monitor.order_id, type(exc).__name__)
            if monitor.closed and product_id in self.monitors:
                del self.monitors[product_id]
                self.stats.deliveries_completed += 1

    # ---------- жизненный цикл ----------

    async def wait_for_api(self, timeout: float = 90.0) -> bool:
        deadline = time.monotonic() + timeout
        last_error: Optional[ApiError] = None
        while time.monotonic() < deadline:
            try:
                await self.api.get("/internal/access/health")
                return True
            except ApiError as exc:
                last_error = exc
                if exc.status in (401, 403):
                    logger.error("Внутренний API отклонил ключ: проверьте INTERNAL_API_KEY (и SESSION_KEY).")
                    return False
                await asyncio.sleep(1.5)
        logger.error("Сервер API не ответил за %s сек.: %s", int(timeout), last_error or "нет ответа")
        return False

    def stop(self) -> None:
        self._stop_event.set()

    async def shutdown(self) -> None:
        for monitor in list(self.monitors.values()):
            await monitor.close()
        self.monitors.clear()

    async def run(self, wait_timeout: float = 90.0) -> None:
        if not await self.wait_for_api(wait_timeout):
            raise RuntimeError("API недоступен для программы доступа.")
        logger.info("Программа доступа запущена (опрос каждые %.1f сек.)", self.config.poll_interval)
        next_jobs_poll = 0.0
        try:
            while not self._stop_event.is_set():
                loop_started = time.monotonic()
                try:
                    await self.sync_monitors()
                except ApiError as exc:
                    logger.warning("Ошибка связи с API при синхронизации мониторов: %s", exc)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Ошибка синхронизации мониторов: %s", type(exc).__name__)
                if loop_started >= next_jobs_poll:
                    try:
                        await self.process_jobs()
                    except ApiError as exc:
                        logger.warning("Ошибка связи с API при получении заданий: %s", exc)
                    except Exception as exc:  # noqa: BLE001
                        logger.warning("Ошибка обработки заданий: %s", type(exc).__name__)
                    next_jobs_poll = time.monotonic() + 1.0
                try:
                    await asyncio.wait_for(self._stop_event.wait(), timeout=self.config.poll_interval)
                except asyncio.TimeoutError:
                    pass
        finally:
            await self.shutdown()
            logger.info(
                "Программа доступа остановлена. Заданий выполнено: %s, ошибок: %s, кодов передано: %s",
                self.stats.jobs_done,
                self.stats.jobs_failed,
                self.stats.codes_reported,
            )


async def async_main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
    )
    load_dotenv_files([ROOT_DIR / ".env", ACCESS_DIR / ".env"], os.environ)
    try:
        config = build_config(os.environ)
    except ConfigError as exc:
        logger.error("%s", exc)
        logger.error("Программа доступа не запущена. API и бот могут работать, но автоматическая выдача недоступна.")
        return 2
    logging.getLogger().setLevel(getattr(logging, config.log_level, logging.INFO))
    worker = AccessWorker(config)
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, worker.stop)
        except NotImplementedError:  # pragma: no cover
            pass
    try:
        await worker.run()
    except RuntimeError as exc:
        logger.error("%s", exc)
        return 1
    return 0


def main() -> int:
    try:
        return asyncio.run(async_main())
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
