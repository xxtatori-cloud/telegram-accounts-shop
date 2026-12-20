"""Тесты программы доступа без реального подключения к Telegram.

Проверяются извлечение кода из сообщений 777000, конфигурация, обработка заданий
привязки входа и мониторинг заказа на подставных клиентах Telethon.
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Optional

ACCESS_DIR = Path(__file__).resolve().parents[1]
if str(ACCESS_DIR) not in sys.path:
    sys.path.insert(0, str(ACCESS_DIR))

from access_utils import (  # noqa: E402
    AccessConfig,
    ConfigError,
    build_config,
    extract_login_code,
    load_dotenv_files,
    parse_env_file,
)
import worker as worker_module  # noqa: E402
from worker import AccessWorker, Monitor  # noqa: E402
from telethon import errors  # noqa: E402
from telethon.tl import types  # noqa: E402


TEST_CONFIG = AccessConfig(
    api_base="http://127.0.0.1:3000",
    internal_key="internal-key",
    session_key="session-key",
    api_id=12345,
    api_hash="test-hash",
    poll_interval=0.5,
)


class FakeApi:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, Any]] = []
        self.get_responses: dict[str, list[Any]] = {}
        self.post_responses: dict[str, Any] = {}

    async def get(self, path: str) -> dict[str, Any]:
        self.calls.append(("GET", path, None))
        queue = self.get_responses.get(path)
        if queue:
            return queue.pop(0)
        return {}

    async def post(self, path: str, payload: Any) -> dict[str, Any]:
        self.calls.append(("POST", path, payload))
        response = self.post_responses.get(path, {})
        if callable(response):
            return response(payload)
        return response


class FakeSession:
    def __init__(self, value: str) -> None:
        self.value = value

    def save(self) -> str:
        return self.value


class FakeSentCode:
    def __init__(self, phone_code_hash: str = "phone-code-hash-1") -> None:
        self.phone_code_hash = phone_code_hash


class FakeClient:
    def __init__(
        self,
        worker: AccessWorker,
        initial_session: str = "",
        *,
        code: str = "12345",
        require_password: bool = False,
        connect_error: Optional[Exception] = None,
        auth_hashes: Optional[list[int]] = None,
    ) -> None:
        self.worker = worker
        self.session = FakeSession(initial_session or "new-pending-session")
        self.code = code
        self.require_password = require_password
        self.connect_error = connect_error
        self.auth_hashes = auth_hashes if auth_hashes is not None else [111, 222]
        self.authorized = bool(initial_session)
        self.connected = False
        self.handlers: list[tuple[Any, Any]] = []
        self.sign_in_calls: list[dict[str, Any]] = []
        self.send_code_calls: list[str] = []
        self.logged_out = False
        self.disconnected = False

    async def connect(self) -> None:
        if self.connect_error is not None:
            raise self.connect_error
        self.connected = True

    def is_connected(self) -> bool:
        return self.connected

    async def disconnect(self) -> None:
        self.connected = False
        self.disconnected = True

    async def is_user_authorized(self) -> bool:
        return self.authorized

    def add_event_handler(self, callback: Any, event: Any) -> None:
        self.handlers.append((callback, event))

    async def __call__(self, request: Any) -> Any:
        # GetAuthorizationsRequest
        return SimpleNamespace(authorizations=[SimpleNamespace(hash=h) for h in self.auth_hashes])

    async def send_code_request(self, phone: str) -> FakeSentCode:
        self.send_code_calls.append(phone)
        return FakeSentCode("phone-code-hash-1")

    async def sign_in(
        self,
        phone: Optional[str] = None,
        code: Optional[str] = None,
        *,
        password: Optional[str] = None,
        phone_code_hash: Optional[str] = None,
    ) -> Any:
        self.sign_in_calls.append(
            {"phone": phone, "code": code, "password": password, "phone_code_hash": phone_code_hash}
        )
        if code is not None:
            if code != self.code:
                raise errors.PhoneCodeInvalidError(request=None)
            if self.require_password:
                raise errors.SessionPasswordNeededError(request=None)
            self.authorized = True
            self.session.value = "full-session-string"
            return SimpleNamespace(id=1)
        if password is not None:
            if password != "cloud-pass":
                raise errors.PasswordHashInvalidError(request=None)
            self.authorized = True
            self.session.value = "full-session-string"
            return SimpleNamespace(id=1)
        raise ValueError("no credentials")

    async def log_out(self) -> bool:
        self.logged_out = True
        self.authorized = False
        return True


def make_worker(api: FakeApi, client_factory: Any = None) -> AccessWorker:
    return AccessWorker(TEST_CONFIG, api=api, client_factory=client_factory)


class ExtractCodeTests(unittest.TestCase):
    def test_english_message(self) -> None:
        text = "Login code: 12345. Do not give this code to anyone, even if they say they are from Telegram!"
        self.assertEqual(extract_login_code(text), "12345")

    def test_russian_messages(self) -> None:
        self.assertEqual(extract_login_code("Ваш код для входа: 54321"), "54321")
        self.assertEqual(extract_login_code("Код: 1234. Никому не сообщайте этот код."), "1234")
        self.assertEqual(extract_login_code("Код для входа в Telegram: 98765. Не передавайте его третьим лицам."), "98765")

    def test_other_wordings(self) -> None:
        self.assertEqual(extract_login_code("Your login code is 77788"), "77788")
        self.assertEqual(extract_login_code("Verification code: 24680"), "24680")

    def test_no_code(self) -> None:
        self.assertIsNone(extract_login_code(""))
        self.assertIsNone(extract_login_code("Никакого кода здесь нет"))
        self.assertIsNone(extract_login_code("Просто длинное число 1234567"))
        self.assertIsNone(extract_login_code("Несколько чисел 1234 и 5678 без ключевого слова"))

    def test_keyword_code_wins_over_other_digits(self) -> None:
        text = "Код для входа: 12345. Ваш номер телефона +79991234567."
        self.assertEqual(extract_login_code(text), "12345")


class ConfigTests(unittest.TestCase):
    def test_missing_variables_are_listed(self) -> None:
        with self.assertRaises(ConfigError) as ctx:
            build_config({})
        message = str(ctx.exception)
        for name in ("TG_API_ID", "TG_API_HASH", "SESSION_KEY", "INTERNAL_API_KEY"):
            self.assertIn(name, message)

    def test_valid_config_and_defaults(self) -> None:
        cfg = build_config(
            {
                "TG_API_ID": "123456",
                "TG_API_HASH": "hash-value",
                "SESSION_KEY": "session-key-value",
                "PORT": "3123",
            }
        )
        self.assertEqual(cfg.api_id, 123456)
        self.assertEqual(cfg.api_hash, "hash-value")
        self.assertEqual(cfg.internal_key, "session-key-value")
        self.assertEqual(cfg.api_base, "http://127.0.0.1:3123")

    def test_internal_url_override_and_bad_api_id(self) -> None:
        cfg = build_config(
            {
                "TG_API_ID": "1",
                "TG_API_HASH": "h",
                "SESSION_KEY": "s",
                "INTERNAL_API_KEY": "i",
                "INTERNAL_API_URL": "http://server:3000/",
            }
        )
        self.assertEqual(cfg.internal_key, "i")
        self.assertEqual(cfg.api_base, "http://server:3000")
        with self.assertRaises(ConfigError):
            build_config({"TG_API_ID": "abc", "TG_API_HASH": "h", "SESSION_KEY": "s"})

    def test_dotenv_parser_and_loader(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            first = Path(tmp) / "first.env"
            second = Path(tmp) / "second.env"
            first.write_text("# comment\nexport TG_API_ID=111\nTG_API_HASH='hash with spaces'\nQUOTED=\"value\"\n", encoding="utf-8")
            second.write_text("TG_API_ID=222\nSESSION_KEY=from-second\n", encoding="utf-8")
            self.assertEqual(parse_env_file(first)["TG_API_HASH"], "hash with spaces")
            env: dict[str, str] = {"TG_API_ID": "999"}
            load_dotenv_files([first, second], env)
            self.assertEqual(env["TG_API_ID"], "999", "существующее окружение не перезаписывается")
            self.assertEqual(env["TG_API_HASH"], "hash with spaces")
            self.assertEqual(env["SESSION_KEY"], "from-second")


class JobTests(unittest.IsolatedAsyncioTestCase):
    async def test_bind_request_job(self) -> None:
        api = FakeApi()
        api.get_responses["/internal/access/jobs/next"] = [
            {"job": {"jobId": 7, "type": "bind_request", "productId": 3, "phone": "+79990000001", "payload": {}}},
            {"job": None},
        ]
        created: list[FakeClient] = []

        def factory(initial_session: str) -> FakeClient:
            client = FakeClient(worker, initial_session)
            created.append(client)
            return client

        worker = make_worker(api, factory)
        await worker.process_jobs()

        result_calls = [c for c in api.calls if c[0] == "POST" and c[1] == "/internal/access/jobs/7/result"]
        self.assertEqual(len(result_calls), 1)
        result = result_calls[0][2]
        self.assertTrue(result["ok"])
        self.assertEqual(result["pendingSession"], "new-pending-session")
        self.assertEqual(result["phoneCodeHash"], "phone-code-hash-1")
        self.assertEqual(created[0].send_code_calls, ["+79990000001"])
        self.assertTrue(created[0].disconnected)
        self.assertEqual(worker.stats.jobs_done, 1)

    async def test_bind_confirm_success_and_baseline(self) -> None:
        api = FakeApi()
        api.get_responses["/internal/access/jobs/next"] = [
            {
                "job": {
                    "jobId": 8,
                    "type": "bind_confirm",
                    "productId": 3,
                    "phone": "+79990000001",
                    "payload": {
                        "code": "12345",
                        "cloudPassword": None,
                        "pendingSession": "pending-from-step-1",
                        "phoneCodeHash": "phone-code-hash-1",
                    },
                }
            },
            {"job": None},
        ]
        created: list[FakeClient] = []

        def factory(initial_session: str) -> FakeClient:
            client = FakeClient(worker, initial_session)
            created.append(client)
            return client

        worker = make_worker(api, factory)
        await worker.process_jobs()

        result = [c for c in api.calls if c[1] == "/internal/access/jobs/8/result"][0][2]
        self.assertTrue(result["ok"])
        self.assertEqual(result["session"], "full-session-string")
        self.assertEqual(result["baselineHashes"], ["111", "222"])
        self.assertEqual(
            created[0].sign_in_calls[0],
            {"phone": "+79990000001", "code": "12345", "password": None, "phone_code_hash": "phone-code-hash-1"},
        )
        self.assertTrue(created[0].disconnected)

    async def test_bind_confirm_with_cloud_password(self) -> None:
        api = FakeApi()
        api.get_responses["/internal/access/jobs/next"] = [
            {
                "job": {
                    "jobId": 9,
                    "type": "bind_confirm",
                    "productId": 3,
                    "phone": "+79990000001",
                    "payload": {
                        "code": "12345",
                        "cloudPassword": "cloud-pass",
                        "pendingSession": "pending",
                        "phoneCodeHash": "hash",
                    },
                }
            },
            {"job": None},
        ]
        created: list[FakeClient] = []

        def factory(initial_session: str) -> FakeClient:
            client = FakeClient(worker, initial_session, require_password=True)
            created.append(client)
            return client

        worker = make_worker(api, factory)
        await worker.process_jobs()
        result = [c for c in api.calls if c[1] == "/internal/access/jobs/9/result"][0][2]
        self.assertTrue(result["ok"])
        self.assertEqual(len(created[0].sign_in_calls), 2)
        self.assertEqual(created[0].sign_in_calls[1]["password"], "cloud-pass")
        self.assertIsNone(created[0].sign_in_calls[1]["phone_code_hash"])

    async def test_bind_confirm_errors_are_clear(self) -> None:
        cases = [
            ({"code": "00000", "cloudPassword": None}, "Неверный код"),
            ({"code": "12345", "cloudPassword": None, "requirePassword": True}, "облачный пароль"),
            ({"code": "12345", "cloudPassword": "wrong", "requirePassword": True}, "Неверный облачный пароль"),
        ]
        for index, (case, expected) in enumerate(cases):
            with self.subTest(expected=expected):
                api = FakeApi()
                api.get_responses["/internal/access/jobs/next"] = [
                    {
                        "job": {
                            "jobId": 20 + index,
                            "type": "bind_confirm",
                            "productId": 3,
                            "phone": "+79990000001",
                            "payload": {
                                "code": case["code"],
                                "cloudPassword": case["cloudPassword"],
                                "pendingSession": "pending",
                                "phoneCodeHash": "hash",
                            },
                        }
                    },
                    {"job": None},
                ]
                worker = make_worker(
                    api,
                    lambda initial: FakeClient(worker, initial, require_password=bool(case.get("requirePassword"))),
                )
                await worker.process_jobs()
                result = [c for c in api.calls if c[1] == f"/internal/access/jobs/{20 + index}/result"][0][2]
                self.assertFalse(result["ok"])
                self.assertIn(expected, result["error"])
                self.assertNotIn(case["code"], result["error"]) if case["code"] != "12345" else None
                self.assertEqual(worker.stats.jobs_failed, 1)

    async def test_flood_wait_error(self) -> None:
        api = FakeApi()
        api.get_responses["/internal/access/jobs/next"] = [
            {"job": {"jobId": 30, "type": "bind_request", "productId": 3, "phone": "+79990000001", "payload": {}}},
            {"job": None},
        ]

        class FloodClient(FakeClient):
            async def send_code_request(self, phone: str) -> Any:
                raise errors.FloodWaitError(request=None, capture=42)

        worker = make_worker(api, lambda initial: FloodClient(worker, initial))
        await worker.process_jobs()
        result = [c for c in api.calls if c[1] == "/internal/access/jobs/30/result"][0][2]
        self.assertFalse(result["ok"])
        self.assertIn("42 сек.", result["error"])
        self.assertIn("подождать", result["error"])


class MonitorTests(unittest.IsolatedAsyncioTestCase):
    async def test_code_message_is_forwarded_and_non_service_messages_are_ignored(self) -> None:
        api = FakeApi()
        api.post_responses["/internal/access/orders/55/code"] = {"accepted": True, "delivered": True}
        clients: list[FakeClient] = []

        def factory(initial: str) -> FakeClient:
            client = FakeClient(worker, initial)
            clients.append(client)
            return client

        worker = make_worker(api, factory)
        monitor = Monitor(
            worker,
            {"orderId": 55, "productId": 9, "session": "saved-session", "phone": "+79990000001", "baselineHashes": ["111", "222"]},
        )
        await monitor.start()
        self.assertFalse(monitor.closed)
        self.assertEqual(len(clients[0].handlers), 2)

        await monitor._on_message(SimpleNamespace(sender_id=777000, raw_text="Login code: 12345. Do not share it."))
        code_calls = [c for c in api.calls if c[1] == "/internal/access/orders/55/code"]
        self.assertEqual(len(code_calls), 1)
        self.assertEqual(code_calls[0][2], {"productId": 9, "code": "12345"})
        self.assertEqual(worker.stats.codes_reported, 1)
        # Текст письма и код не должны попадать в лог.
        log_text = self._captured_logs()
        self.assertNotIn("12345", log_text)
        self.assertNotIn("Do not share", log_text)

        # Сообщение от другого пользователя не обрабатывается.
        await monitor._on_message(SimpleNamespace(sender_id=123456, raw_text="Login code: 99999"))
        self.assertEqual(len([c for c in api.calls if c[1] == "/internal/access/orders/55/code"]), 1)

        # Сообщение без кода не отправляется.
        await monitor._on_message(SimpleNamespace(sender_id=777000, raw_text="Сервисное уведомление без кода"))
        self.assertEqual(len([c for c in api.calls if c[1] == "/internal/access/orders/55/code"]), 1)
        await monitor.close()
        self.assertTrue(clients[0].disconnected)

    async def test_login_detected_by_new_authorization_event_and_session_is_closed(self) -> None:
        api = FakeApi()
        api.post_responses["/internal/access/orders/56/logged-in"] = {"ok": True, "alreadyDelivered": False}
        clients: list[FakeClient] = []

        def factory(initial: str) -> FakeClient:
            client = FakeClient(worker, initial, auth_hashes=[111])
            clients.append(client)
            return client

        worker = make_worker(api, factory)
        monitor = Monitor(
            worker,
            {"orderId": 56, "productId": 9, "session": "saved-session", "phone": "+79990000001", "baselineHashes": ["111"]},
        )
        await monitor.start()
        await monitor._on_raw(types.UpdateNewAuthorization(hash=222))
        login_calls = [c for c in api.calls if c[1] == "/internal/access/orders/56/logged-in"]
        self.assertEqual(len(login_calls), 1)
        self.assertEqual(login_calls[0][2], {"productId": 9})
        self.assertTrue(clients[0].logged_out)
        self.assertTrue(monitor.closed)
        self.assertTrue(monitor.login_done)

        # Повторное событие не отправляет запрос ещё раз.
        await monitor.handle_login()
        self.assertEqual(len([c for c in api.calls if c[1] == "/internal/access/orders/56/logged-in"]), 1)

    async def test_login_detected_by_authorization_polling(self) -> None:
        api = FakeApi()
        api.post_responses["/internal/access/orders/57/logged-in"] = {"ok": True, "alreadyDelivered": False}
        clients: list[FakeClient] = []

        def factory(initial: str) -> FakeClient:
            client = FakeClient(worker, initial, auth_hashes=[111, 222])
            clients.append(client)
            return client

        worker = make_worker(api, factory)
        monitor = Monitor(
            worker,
            {"orderId": 57, "productId": 9, "session": "saved-session", "phone": "+79990000001", "baselineHashes": ["111"]},
        )
        await monitor.start()
        self.assertTrue(clients[0].logged_out)
        self.assertEqual(len([c for c in api.calls if c[1] == "/internal/access/orders/57/logged-in"]), 1)

    async def test_own_authorization_is_not_treated_as_login(self) -> None:
        api = FakeApi()
        clients: list[FakeClient] = []

        def factory(initial: str) -> FakeClient:
            client = FakeClient(worker, initial, auth_hashes=[111, 222])
            clients.append(client)
            return client

        worker = make_worker(api, factory)
        monitor = Monitor(
            worker,
            {
                "orderId": 58,
                "productId": 9,
                "session": "saved-session",
                "phone": "+79990000001",
                "baselineHashes": ["111", "222"],
            },
        )
        await monitor.start()
        self.assertFalse(monitor.closed)
        self.assertFalse([c for c in api.calls if c[1].endswith("/logged-in")])
        await monitor.close()

    def _captured_logs(self) -> str:
        return "\n".join(self._log_messages)

    async def asyncSetUp(self) -> None:
        self._log_messages: list[str] = []

        class Capture(logging.Handler):
            def emit(inner_self, record: logging.LogRecord) -> None:
                self._log_messages.append(record.getMessage())

        self._handler = Capture()
        worker_module.logger.addHandler(self._handler)

    async def asyncTearDown(self) -> None:
        worker_module.logger.removeHandler(self._handler)


class SyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_monitor_start_failure_marks_order_as_delivery_failed(self) -> None:
        api = FakeApi()
        api.get_responses["/internal/access/monitors"] = [
            {
                "monitors": [
                    {
                        "orderId": 70,
                        "productId": 11,
                        "session": "broken-session",
                        "phone": "+79990000001",
                        "baselineHashes": ["111"],
                        "cloudPassword": None,
                    }
                ]
            }
        ]
        api.post_responses["/internal/access/orders/70/delivery-failed"] = {"ok": True, "alreadyFailed": False}

        def factory(initial: str) -> FakeClient:
            return FakeClient(worker, initial, connect_error=RuntimeError("session revoked"))

        worker = make_worker(api, factory)
        await worker.sync_monitors()
        fail_calls = [c for c in api.calls if c[1] == "/internal/access/orders/70/delivery-failed"]
        self.assertEqual(len(fail_calls), 1)
        self.assertEqual(fail_calls[0][2]["productId"], 11)
        self.assertEqual(worker.monitors, {})

    async def test_monitor_removed_when_order_is_no_longer_waiting(self) -> None:
        api = FakeApi()
        first_spec = {
            "orderId": 71,
            "productId": 12,
            "session": "saved",
            "phone": "+79990000001",
            "baselineHashes": ["111", "222"],
            "cloudPassword": None,
        }
        api.get_responses["/internal/access/monitors"] = [{"monitors": [first_spec]}, {"monitors": []}]
        clients: list[FakeClient] = []

        def factory(initial: str) -> FakeClient:
            client = FakeClient(worker, initial)
            clients.append(client)
            return client

        worker = make_worker(api, factory)
        await worker.sync_monitors()
        self.assertIn(12, worker.monitors)
        await worker.sync_monitors()
        self.assertNotIn(12, worker.monitors)
        self.assertTrue(clients[0].disconnected)
        self.assertFalse(clients[0].logged_out, "при обычном снятии монитора сессия не разлогинивается")


# logging импортируется в конце, чтобы не мешать сортировке импортов выше
import logging  # noqa: E402


if __name__ == "__main__":
    unittest.main()
