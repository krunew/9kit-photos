"""Make the ADMIN_PASS value for config.js (PBKDF2-SHA256, random salt).

Usage:  python tools/make_admin_hash.py          (asks for the password, nothing is echoed)
Paste the printed line into config.js, replacing the old ADMIN_PASS line.

The page is static, so this only keeps casual visitors out of the admin page:
use a long password (12+ characters, not a number) to make the hash hard to crack.
"""
import base64, getpass, hashlib, os, sys

ITER = 310_000

pw = sys.stdin.readline().rstrip("\r\n") if not sys.stdin.isatty() else getpass.getpass("รหัสผ่านแอดมินใหม่: ")
pw = pw.lstrip("﻿")   # Windows PowerShell adds a BOM when piping text in
if not pw:
    sys.exit("ไม่ได้ใส่รหัสผ่าน")
salt = os.urandom(16)
h = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt, ITER)
b64 = lambda b: base64.b64encode(b).decode()
print(f"  ADMIN_PASS: {{ salt: '{b64(salt)}', iter: {ITER}, hash: '{b64(h)}' }},")
