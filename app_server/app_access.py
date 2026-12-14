"""Authenticating, rate-limited HTTPS listener for LAN readers. / Máy chủ HTTPS cho người đọc LAN, có xác thực và giới hạn tần suất."""
from base64 import b64decode
from binascii import Error as Base64Error
from collections import OrderedDict
from dataclasses import dataclass
from hashlib import sha256
from hmac import compare_digest
from http.server import ThreadingHTTPServer
from ipaddress import IPv4Address
import json
import re
import ssl
from threading import BoundedSemaphore, Lock
from time import monotonic


@dataclass(frozen=True)
class Principal:
    name: str
    acl: tuple


LOCAL = Principal("local", ("noi-bo",))


class LanAccess:
    """Bind a high-entropy credential to explicit read grants. / Gắn thông tin xác thực khó đoán với quyền đọc cụ thể."""

    def __init__(self, settings):
        """Validate local account digests and their document grants. / Kiểm tra mã băm tài khoản cục bộ và quyền đọc tài liệu."""
        self.accounts = {}
        self.windows = OrderedDict()
        self.lock = Lock()
        if not isinstance(settings, dict) or not 1 <= len(settings) <= 128:
            raise ValueError("LAN_ACCOUNTS_REQUIRED")
        for name, data in settings.items():
            if not isinstance(data, dict) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,32}", name):
                raise ValueError("INVALID_LAN_ACCOUNT")
            digest, acl = data.get("sha256"), data.get("acl")
            if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
                raise ValueError("LAN_REQUIRES_SHA256_OF_A_RANDOM_TOKEN")
            if (not isinstance(acl, list) or not 1 <= len(acl) <= 32
                    or not all(isinstance(label, str) and 1 <= len(label) <= 64 for label in acl)):
                raise ValueError("LAN_REQUIRES_EXPLICIT_READ_GRANTS")
            self.accounts[name] = digest, Principal("lan:" + name, tuple(sorted(set(acl))))

    def principal(self, header):
        """Use Basic authentication over TLS with a random token as the password. / Dùng Basic qua TLS, với mật khẩu là token ngẫu nhiên."""
        if not header or not header.startswith("Basic ") or len(header) > 512:
            return None
        try:
            name, token = b64decode(header[6:], validate=True).decode("ascii").split(":", 1)
        except (Base64Error, ValueError):
            return None
        if not re.fullmatch(r"[A-Za-z0-9_-]{24,128}", token):
            return None
        saved, principal = self.accounts.get(name, ("0" * 64, None))
        return principal if compare_digest(saved, sha256(token.encode("ascii")).hexdigest()) else None

    def admit(self, key, limit, seconds=60):
        """Limit authentication attempts and chat admission in bounded time windows. / Giới hạn lượt xác thực và hỏi đáp trong từng khoảng thời gian."""
        now = monotonic()
        with self.lock:
            count, expiry = self.windows.pop(key, (0, now + seconds))
            if now >= expiry:
                count, expiry = 0, now + seconds
            self.windows[key] = (count + 1, expiry)
            while len(self.windows) > 512:
                self.windows.popitem(last=False)
            return count < limit


class LanServer(ThreadingHTTPServer):
    """Bound concurrent requests and perform TLS handshakes off the accept loop. / Giới hạn yêu cầu đồng thời; bắt tay TLS ngoài vòng nhận kết nối."""

    def __init__(self, address, handler, access, tls):
        """Limit concurrent TLS requests on the LAN listener. / Giới hạn yêu cầu TLS đồng thời trên LAN."""
        self.lan_access = access
        self.tls = tls
        self.slots = BoundedSemaphore(24)
        super().__init__(address, handler)

    def process_request(self, request, address):
        """Close connections when all worker slots are occupied. / Đóng kết nối khi hết lượt worker."""
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        """Never hand plaintext or unauthenticated TLS handshakes to the handler. / Không chuyển kết nối không mã hóa hoặc bắt tay TLS chưa xác thực cho handler."""
        try:
            request.settimeout(15)
            with self.tls.wrap_socket(request, server_side=True) as encrypted:
                self.finish_request(encrypted, address)
        except (ssl.SSLError, OSError):
            pass
        finally:
            self.shutdown_request(request)
            self.slots.release()


def create_server(args, handler):
    """Keep loopback as the default; LAN requires a private address, accounts and TLS. / Mặc định loopback; LAN cần địa chỉ riêng, tài khoản và TLS."""
    if not args.lan_host:
        return ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    host = IPv4Address(args.lan_host)
    if (not args.browser or not host.is_private or host.is_unspecified
            or host.is_multicast or host.is_reserved or host.is_link_local):
        raise ValueError("LAN_REQUIRES_BROWSER_AND_PRIVATE_IPV4")
    if not (args.lan_users and args.lan_cert and args.lan_key):
        raise ValueError("LAN_REQUIRES_USERS_CERTIFICATE_AND_KEY")
    access = LanAccess(json.loads(args.lan_users.read_text(encoding="utf-8-sig")))
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(args.lan_cert, args.lan_key)
    return LanServer((str(host), args.port), handler, access, tls)
