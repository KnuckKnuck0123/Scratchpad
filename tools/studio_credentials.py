"""OS credential storage and per-job Fal routing for Scratchpad."""

from contextlib import ExitStack
from configparser import ConfigParser, Error as ConfigError
import ctypes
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


class ProviderRegistry:
    def __init__(self, fal_credentials=None, gemini_store=None):
        self.fal = fal_credentials if fal_credentials is not None else FalCredentials()
        self.gemini_store = (
            gemini_store
            if gemini_store is not None
            else (MacKeyStore(account="Gemini API key") if MacKeyStore.supported else WindowsKeyStore(target="Scratchpad/Gemini API key"))
        )
        self._gemini_jobs = {}
        self._lock = Lock()

    def _configured_gemini_key(self):
        key = self.gemini_store.read() if self.gemini_store.supported else None
        if key is not None:
            return (key, "scratchpad") if key else (None, "none")
        inherited = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        return (inherited, "env") if inherited and not inherited.startswith("<") else (None, "none")

    def status(self):
        fal_status = self.fal.status()
        _, gem_source = self._configured_gemini_key()
        return {
            "supported": fal_status["supported"],
            "fal": {"source": fal_status["source"], "configured": fal_status["source"] != "none"},
            "gemini": {"source": gem_source, "configured": gem_source != "none"},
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

    def release_all(self, prompt_id):
        self.fal.release(prompt_id)
        self.release_gemini(prompt_id)
