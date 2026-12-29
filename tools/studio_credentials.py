"""OS credential storage and per-job Fal routing for Scratchpad."""

from contextlib import ExitStack
from configparser import ConfigParser, Error as ConfigError
import ctypes
from ipaddress import ip_address
import json
import os
from pathlib import Path
import re
import ssl
import sys
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


if sys.platform == "win32":
    from ctypes import wintypes

    class Credential(ctypes.Structure):
        _fields_ = [
            ("flags", wintypes.DWORD), ("type", wintypes.DWORD),
            ("target", wintypes.LPWSTR), ("comment", wintypes.LPWSTR),
            ("written", wintypes.FILETIME), ("size", wintypes.DWORD),
            ("blob", ctypes.POINTER(ctypes.c_ubyte)), ("persist", wintypes.DWORD),
            ("attribute_count", wintypes.DWORD), ("attributes", ctypes.c_void_p),
            ("alias", wintypes.LPWSTR), ("username", wintypes.LPWSTR),
        ]
else:
    wintypes = None
    Credential = None


class WindowsKeyStore:
    supported = sys.platform == "win32"

    def __init__(self, target="Scratchpad/Fal API key"):
        self.target = target

    def _library(self):
        if not self.supported:
            raise ValueError("This beta stores API keys through Windows Credential Manager.")
        library = ctypes.WinDLL("Advapi32", use_last_error=True)
        library.CredReadW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                     ctypes.POINTER(ctypes.POINTER(Credential)))
        library.CredWriteW.argtypes = (ctypes.POINTER(Credential), wintypes.DWORD)
        library.CredFree.argtypes = (ctypes.c_void_p,)
        library.CredFree.restype = None
        return library

    def read(self):
        library = self._library()
        pointer = ctypes.POINTER(Credential)()
        if not library.CredReadW(self.target, 1, 0, ctypes.byref(pointer)):
            if ctypes.get_last_error() == 1168:  # ERROR_NOT_FOUND
                return None
            raise ValueError("Windows Credential Manager could not read the Scratchpad key.")
        try:
            item = pointer.contents
            return ctypes.string_at(item.blob, item.size).decode("ascii") if item.size else ""
        finally:
            library.CredFree(pointer)

    def write(self, key):
        library = self._library()
        encoded = key.encode("ascii")
        buffer = (ctypes.c_ubyte * len(encoded)).from_buffer_copy(encoded)
        # Generic credential, persisted only for this Windows user on this machine.
        item = Credential(type=1, target=self.target, size=len(encoded), blob=buffer,
                          persist=2, username="Scratchpad")
        try:
            if not library.CredWriteW(ctypes.byref(item), 0):
                raise ValueError("Windows Credential Manager could not save the Scratchpad key.")
        finally:
            ctypes.memset(buffer, 0, len(encoded))


class MacKeyStore:
    supported = sys.platform == "darwin"
    missing = -25300
    duplicate = -25299
    disconnected = b"disconnected"

    def __init__(self, account="Fal API key"):
        self.account = account

    def _query(self, key=None):
        if not self.supported:
            raise ValueError("macOS Keychain is only available on macOS.")
        security = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
        core = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        ref, index, status = ctypes.c_void_p, ctypes.c_long, ctypes.c_int32
        pointer = ctypes.POINTER(ref)
        signatures = (
            (core.CFStringCreateWithCString, (ref, ctypes.c_char_p, ctypes.c_uint32), ref),
            (core.CFDataCreate, (ref, ref, index), ref),
            (core.CFDataGetLength, (ref,), index),
            (core.CFDataGetBytePtr, (ref,), ref),
            (core.CFDictionaryCreate, (ref, pointer, pointer, index, ref, ref), ref),
            (core.CFRelease, (ref,), None),
            (security.SecItemCopyMatching, (ref, pointer), status),
            (security.SecItemAdd, (ref, pointer), status),
            (security.SecItemUpdate, (ref, ref), status),
        )
        for function, arguments, result in signatures:
            function.argtypes, function.restype = arguments, result

        with ExitStack() as resources:
            def retain(value):
                if not value:
                    raise ValueError("macOS Keychain could not prepare the Scratchpad credential.")
                resources.callback(core.CFRelease, value)
                return value

            def string(value):
                return retain(core.CFStringCreateWithCString(None, value.encode("utf-8"), 0x08000100))

            def dictionary(fields):
                names = (ref * len(fields))(*(ref.in_dll(security, name).value for name in fields))
                values = (ref * len(fields))(*fields.values())
                key_callbacks = ctypes.addressof(ctypes.c_byte.in_dll(core, "kCFTypeDictionaryKeyCallBacks"))
                value_callbacks = ctypes.addressof(ctypes.c_byte.in_dll(core, "kCFTypeDictionaryValueCallBacks"))
                return retain(core.CFDictionaryCreate(None, names, values, len(fields), key_callbacks, value_callbacks))

            identity = {"kSecClass": ref.in_dll(security, "kSecClassGenericPassword").value,
                        "kSecAttrService": string("Scratchpad"),
                        "kSecAttrAccount": string(self.account)}
            if key is None:
                query = dictionary({
                    **identity,
                    "kSecReturnData": ref.in_dll(core, "kCFBooleanTrue").value,
                    "kSecMatchLimit": ref.in_dll(security, "kSecMatchLimitOne").value,
                })
                output = ref()
                result = security.SecItemCopyMatching(query, ctypes.byref(output))
                if result == self.missing:
                    return None
                if result != 0:
                    raise ValueError("macOS Keychain could not read the Scratchpad key.")
                retain(output)
                length = core.CFDataGetLength(output)
                data = ctypes.string_at(core.CFDataGetBytePtr(output), length) if length else b""
                return "" if data == self.disconnected else data.decode("ascii")
            encoded = key.encode("ascii") or self.disconnected
            buffer = ctypes.create_string_buffer(encoded)
            try:
                value = {"kSecValueData": retain(core.CFDataCreate(None, ctypes.cast(buffer, ref), len(encoded)))}
                result = security.SecItemUpdate(dictionary(identity), dictionary(value))
                if result == self.missing:
                    result = security.SecItemAdd(dictionary({**identity, **value}), None)
                    if result == self.duplicate:
                        result = security.SecItemUpdate(dictionary(identity), dictionary(value))
                if result != 0:
                    raise ValueError("macOS Keychain could not save the Scratchpad key.")
            finally:
                ctypes.memset(buffer, 0, ctypes.sizeof(buffer))

    def read(self):
        return self._query()

    def write(self, key):
        self._query(key)


def _ssl_context():
    bundle = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if not bundle:
        try:
            import certifi
            bundle = certifi.where()
        except ImportError:
            bundle = None
    return ssl.create_default_context(cafile=bundle) if bundle else ssl.create_default_context()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, newurl):
        return None


def validate_fal_proxy_url(url):
    if not isinstance(url, str) or not url.strip() or len(url) > 2048:
        raise ValueError("Invalid Fal proxy target URL.")
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or parsed.username
        or parsed.password
        or not host
        or not (
            host == "fal.ai"
            or host.endswith(".fal.ai")
            or host == "fal.run"
            or host.endswith(".fal.run")
        )
    ):
        raise ValueError("Invalid Fal proxy target URL.")
    return cleaned


def verify_key(key):
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_.:+/=-]{16,512}", key):
        raise ValueError("Paste a Fal API key created with the API preset.")
    request = Request("https://api.fal.ai/v1/models?limit=1", headers={"Authorization": f"Key {key}"})
    try:
        with build_opener(NoRedirect(), HTTPSHandler(context=_ssl_context())).open(request, timeout=10):
            pass
    except HTTPError as error:
        if error.code in (401, 403):
            raise ValueError("Fal rejected this key. Check that it is active and uses the API preset.") from None
        raise ValueError("Fal could not verify the key. Try again in a moment.") from None
    except (OSError, URLError):
        raise ValueError("Could not connect to Fal to verify the key.") from None


class FalCredentials:
    def __init__(self, store=None, legacy_config=None):
        self.store = store if store is not None else MacKeyStore() if MacKeyStore.supported else WindowsKeyStore()
        self.legacy_config = Path(legacy_config) if legacy_config else None
        self._jobs = {}
        self._lock = Lock()

    def _configured_key(self):
        key = self.store.read() if self.store.supported else None
        if key is not None:
            return key, "scratchpad" if key else "none"
        inherited = os.environ.get("FAL_KEY")
        if not inherited and self.legacy_config:
            config = ConfigParser(interpolation=None)
            try:
                config.read(self.legacy_config, encoding="utf-8")
                inherited = config.get("API", "FAL_KEY", fallback=None)
            except (ConfigError, OSError, UnicodeError):
                pass
        return (inherited, "comfy") if inherited and not inherited.startswith("<") else (None, "none")

    def status(self):
        _, source = self._configured_key()
        return {"source": source, "supported": self.store.supported}

    def auth_header(self):
        key, _ = self._configured_key()
        if not key:
            raise ValueError("Connect your Fal API key in Scratchpad Settings first.")
        return f"Key {key}"

    def upload_image_bytes(self, raw_bytes, file_name="world-start.png"):
        key, _ = self._configured_key()
        if not key:
            raise ValueError("Connect your Fal API key in Scratchpad Settings first.")
        from fal_client.client import SyncClient
        return SyncClient(key=key).upload(raw_bytes, "image/png", file_name=file_name)

    def bind(self, prompt_id):
        key, _ = self._configured_key()
        if not key:
            raise ValueError("Connect your Fal API key in Scratchpad Settings before submitting.")
        from fal_client.client import SyncClient
        with self._lock:
            self._jobs[prompt_id] = SyncClient(key=key)
        return True

    def client(self, prompt_id):
        with self._lock:
            client = self._jobs.get(prompt_id)
        if client is None:
            raise ValueError("Run this Scratchpad recipe from its cost review.")
        return client

    def release(self, prompt_id):
        with self._lock:
            self._jobs.pop(prompt_id, None)


DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1"


def _is_loopback_host(hostname):
    if not hostname:
        return False
    lowered = hostname.strip("[]").lower()
    if lowered in ("localhost", "127.0.0.1", "::1"):
        return True
    try:
        return ip_address(lowered).is_loopback
    except ValueError:
        return False


def _validate_llm_url(base_url, key=None):
    if not isinstance(base_url, str) or not base_url.strip():
        raise ValueError("Enter a valid LLM endpoint URL (e.g. http://127.0.0.1:11434/v1).")
    cleaned = base_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("LLM endpoint must be an http:// or https:// URL without embedded credentials.")
    loopback = _is_loopback_host(parsed.hostname)
    if not loopback and parsed.scheme != "https":
        raise ValueError("Remote LLM endpoints must use https://.")
    if not loopback and (not isinstance(key, str) or not key.strip()):
        raise ValueError("Provide an API key for remote LLM endpoints.")
    if key is not None and key != "":
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_.:+/=-]{8,512}", key):
            raise ValueError("Paste a valid LLM API key.")
    return cleaned, loopback


def verify_gemini_key(key):
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_.:+/=-]{16,512}", key):
        raise ValueError("Paste a valid Google Gemini API key.")
    request = Request(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
        headers={"x-goog-api-key": key},
    )
    try:
        with build_opener(NoRedirect(), HTTPSHandler(context=_ssl_context())).open(request, timeout=10):
            pass
    except HTTPError as error:
        if error.code in (400, 401, 403):
            raise ValueError("Gemini rejected this key. Check that it is active in Google AI Studio.") from None
        raise ValueError("Gemini could not verify the key. Try again in a moment.") from None
    except (OSError, URLError):
        raise ValueError("Could not connect to Google Gemini to verify the key.") from None


def verify_llm_endpoint(base_url, key=None):
    cleaned, _ = _validate_llm_url(base_url, key=key)
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    request = Request(f"{cleaned}/models", headers=headers)
    try:
        with build_opener(NoRedirect(), HTTPSHandler(context=_ssl_context())).open(request, timeout=10):
            pass
    except HTTPError as error:
        if error.code in (401, 403):
            raise ValueError("The LLM endpoint rejected this API key.") from None
        raise ValueError(f"LLM endpoint could not verify connection (HTTP {error.code}).") from None
    except (OSError, URLError):
        raise ValueError("Could not connect to the LLM endpoint.") from None


class ProviderRegistry:
    def __init__(self, fal_credentials=None, gemini_store=None, llm_store=None, config_path=None):
        self.fal = fal_credentials if fal_credentials is not None else FalCredentials()
        self.gemini_store = (
            gemini_store
            if gemini_store is not None
            else (MacKeyStore(account="Gemini API key") if MacKeyStore.supported else WindowsKeyStore(target="Scratchpad/Gemini API key"))
        )
        self.llm_store = (
            llm_store
            if llm_store is not None
            else (MacKeyStore(account="LLM API key") if MacKeyStore.supported else WindowsKeyStore(target="Scratchpad/LLM API key"))
        )
        self.config_path = Path(config_path) if config_path else None
        self._config = {}
        self._gemini_jobs = {}
        self._llm_jobs = {}
        self._lock = Lock()

    def _read_config(self):
        if self.config_path:
            if self.config_path.is_file():
                try:
                    data = json.loads(self.config_path.read_text(encoding="utf-8"))
                    if isinstance(data, dict):
                        return data
                except (ValueError, OSError, UnicodeError):
                    pass
            return {}
        return dict(self._config)

    def _write_config(self, data):
        if not self.config_path:
            self._config = dict(data)
            return
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.config_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(data, indent=2), encoding="utf-8")
        temporary.replace(self.config_path)

    def _configured_gemini_key(self):
        key = self.gemini_store.read() if self.gemini_store.supported else None
        if key is not None:
            return (key, "scratchpad") if key else (None, "none")
        inherited = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        return (inherited, "env") if inherited and not inherited.startswith("<") else (None, "none")

    def _configured_llm(self):
        config = self._read_config()
        llm_cfg = config.get("llm") if isinstance(config.get("llm"), dict) else {}
        base_url = llm_cfg.get("base_url") or DEFAULT_OLLAMA_BASE_URL
        model = llm_cfg.get("model") or ""
        ollama_enabled = bool(llm_cfg.get("ollama"))
        key = self.llm_store.read() if self.llm_store.supported else None
        if key is not None:
            if key:
                return key, base_url, model, "scratchpad"
            # Disconnected stored key; still allow local Ollama if explicitly configured on loopback.
            if ollama_enabled and _is_loopback_host(urlparse(base_url).hostname):
                return "", base_url, model, "ollama"
            return None, base_url, model, "none"
        inherited = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENROUTER_API_KEY")
        if inherited and not inherited.startswith("<"):
            if not llm_cfg.get("base_url"):
                base_url = "https://api.openai.com/v1" if os.environ.get("OPENAI_API_KEY") else "https://openrouter.ai/api/v1"
            return inherited, base_url, model, "env"
        if ollama_enabled and _is_loopback_host(urlparse(base_url).hostname):
            return "", base_url, model, "ollama"
        return None, base_url, model, "none"

    def status(self):
        fal_status = self.fal.status()
        _, gem_source = self._configured_gemini_key()
        _, base_url, model, llm_source = self._configured_llm()
        return {
            "supported": fal_status["supported"],
            "fal": {"source": fal_status["source"], "configured": fal_status["source"] != "none"},
            "gemini": {"source": gem_source, "configured": gem_source != "none"},
            "llm": {
                "source": llm_source,
                "configured": llm_source != "none",
                "base_url": base_url,
                "model": model,
            },
        }

    def configure_fal(self, key=None, disconnect=False, verify=True):
        if not self.fal.store.supported:
            raise ValueError("This beta saves API keys on Windows and macOS.")
        if not disconnect:
            if verify:
                verify_key(key)
            self.fal.store.write(key)
        else:
            self.fal.store.write("")
        return self.status()

    def configure_gemini(self, key=None, disconnect=False, verify=True):
        if not self.gemini_store.supported:
            raise ValueError("This beta saves API keys on Windows and macOS.")
        if not disconnect:
            if verify:
                verify_gemini_key(key)
            self.gemini_store.write(key)
        else:
            self.gemini_store.write("")
        return self.status()

    def configure_llm(self, base_url=None, model=None, key=None, disconnect=False, verify=True):
        config = self._read_config()
        llm_cfg = config.get("llm") if isinstance(config.get("llm"), dict) else {}
        if disconnect:
            if self.llm_store.supported:
                self.llm_store.write("")
            config["llm"] = {"base_url": DEFAULT_OLLAMA_BASE_URL, "model": "", "ollama": False}
            self._write_config(config)
            return self.status()
        target_url = (base_url if base_url is not None else llm_cfg.get("base_url") or DEFAULT_OLLAMA_BASE_URL)
        existing_key, _, _, _ = self._configured_llm()
        effective_key = existing_key if key is None else (key or None)
        cleaned_url, loopback = _validate_llm_url(target_url, key=effective_key)
        if verify:
            verify_llm_endpoint(cleaned_url, key=effective_key)
        if key:
            if not self.llm_store.supported:
                raise ValueError("This beta saves API keys on Windows and macOS.")
            self.llm_store.write(key)
        elif key == "" and self.llm_store.supported:
            self.llm_store.write("")
        target_model = (model if model is not None else llm_cfg.get("model", "")).strip()
        config["llm"] = {
            "base_url": cleaned_url,
            "model": target_model,
            "ollama": loopback and not effective_key,
        }
        self._write_config(config)
        return self.status()

    def bind_gemini(self, prompt_id):
        key, _ = self._configured_gemini_key()
        if not key:
            raise ValueError("Connect your Gemini API key in Scratchpad Settings before submitting.")
        with self._lock:
            self._gemini_jobs[prompt_id] = key
        return True

    def gemini_key(self, prompt_id):
        with self._lock:
            key = self._gemini_jobs.get(prompt_id)
        if not key:
            raise ValueError("Run this Scratchpad recipe from its cost review.")
        return key

    def release_gemini(self, prompt_id):
        with self._lock:
            self._gemini_jobs.pop(prompt_id, None)

    def bind_llm(self, prompt_id):
        key, base_url, model, source = self._configured_llm()
        if source == "none":
            raise ValueError("Connect an LLM API key or configure local Ollama in Scratchpad Settings before submitting.")
        with self._lock:
            self._llm_jobs[prompt_id] = {"key": key or "", "base_url": base_url, "model": model, "source": source}
        return True

    def llm_config(self, prompt_id):
        with self._lock:
            cfg = self._llm_jobs.get(prompt_id)
        if cfg is None:
            raise ValueError("Run this Scratchpad recipe from its cost review.")
        return cfg

    def release_llm(self, prompt_id):
        with self._lock:
            self._llm_jobs.pop(prompt_id, None)

    def release_all(self, prompt_id):
        self.fal.release(prompt_id)
        self.release_gemini(prompt_id)
        self.release_llm(prompt_id)
