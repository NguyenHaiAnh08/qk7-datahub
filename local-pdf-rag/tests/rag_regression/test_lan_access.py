"""Authenticate real HTTPS requests without exposing a LAN listener in the tests. / Xác thực yêu cầu HTTPS thật, không mở listener LAN trong test."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from ipaddress import IPv4Address
import json
from secrets import token_urlsafe
import ssl
from threading import Thread
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from Luong1_Nap_Tai_Lieu.index import connect
from app_server.app_access import create_server
from app_server.app_http import Handler
from app_server import app_state


def certificate(tmp_path):
    """Create a short-lived test certificate for HTTPS on loopback. / Tạo chứng thư test ngắn hạn cho HTTPS loopback."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test")])
    now = datetime.now(timezone.utc)
    builder = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
               .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(minutes=1))
               .not_valid_after(now + timedelta(minutes=5))
               .add_extension(x509.SubjectAlternativeName([x509.IPAddress(IPv4Address("127.0.0.1"))]), False))
    cert = tmp_path / "test-cert.pem"
    cert.write_bytes(builder.sign(key, hashes.SHA256()).public_bytes(serialization.Encoding.PEM))
    private = tmp_path / "test-key.pem"
    private.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                          serialization.NoEncryption()))
    return cert, private


def test_https_lan_auth_and_task_ownership(tmp_path, monkeypatch):
    """Check TLS, authorization, ACL projection, queue bounds and admin denial. / Kiểm tra TLS, quyền đọc, lọc ACL, giới hạn hàng đợi và từ chối quản trị."""
    pytest.importorskip("cryptography")
    tasks = []
    users = tmp_path / "accounts.json"
    alice, bob = token_urlsafe(24), token_urlsafe(24)
    users.write_text(json.dumps({
        "alice": {"sha256": sha256(alice.encode()).hexdigest(), "acl": ["inside"]},
        "bob": {"sha256": sha256(bob.encode()).hexdigest(), "acl": ["outside"]},
    }))
    cert, private = certificate(tmp_path)
    with closing(connect(tmp_path)) as db, db:
        db.execute("INSERT INTO versions(id,doc,acl,status) VALUES(12,'fixture','[\"inside\"]','READY')")
        db.execute("INSERT INTO active VALUES('fixture',12)")
        db.execute("INSERT INTO chunks(id,version,page,raw) VALUES(42,12,2,'Source text')")
    monkeypatch.setattr(app_state, "data_root", tmp_path, raising=False)
    monkeypatch.setattr(app_state, "config", tmp_path / "config.json", raising=False)
    monkeypatch.setattr(app_state, "settings", lambda: {})
    monkeypatch.setattr(app_state, "selected_generator", lambda: "auto")
    monkeypatch.setattr(app_state, "jobs", {})
    monkeypatch.setattr(app_state, "readers", SimpleNamespace(submit=lambda *args: tasks.append(args)))
    options = SimpleNamespace(browser=True, lan_host="127.0.0.1", port=0,
                              lan_users=users, lan_cert=cert, lan_key=private)
    with create_server(options, Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"https://127.0.0.1:{server.server_port}"
        tls = ssl.create_default_context(cafile=str(cert))
        try:
            with httpx.Client(base_url=origin, verify=tls, trust_env=False) as client:
                assert client.get("/").status_code == 401
                assert "data-readonly" in client.get("/", auth=("alice", alice)).text
                assert client.get("/api/evidence/12/42", auth=("alice", alice)).json()["text"] == "Source text"
                assert client.get("/api/evidence/12/42", auth=("bob", bob)).status_code == 404
                headers = {"Origin": origin, "X-RAG": "1"}
                assert client.post("/api/dev/reset", json={}, headers=headers, auth=("alice", alice)).status_code == 403
                request = {"question": "Có bao nhiêu tài liệu?", "session": str(uuid4()), "dev": True}
                response = client.post("/api/chat", json=request, headers=headers, auth=("alice", alice))
                assert response.status_code == 200
                target = "/api/task/" + response.json()["id"]
                assert client.get(target, auth=("alice", alice)).status_code == 200
                assert client.get(target, auth=("bob", bob)).status_code == 404
                assert client.post("/api/chat", json=request, headers=headers, auth=("alice", alice)).status_code == 429
                args = tasks[0][-1]
                assert args[args.index("--user") + 1] == "lan:alice"
                assert args[args.index("--acl") + 1] == "inside" and args.count("--acl") == 1
        finally:
            server.shutdown()
            thread.join()
