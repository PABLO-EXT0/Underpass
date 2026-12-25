#!/usr/bin/env python3
"""Tries the app's engine settings on a computer, as a LOCAL PROXY only.

Downloads the official sing-box release (checksum pinned), starts it on 127.0.0.1,
and checks the connection, DNS and ad blocking. Changes nothing in the computer's
network, needs no root, and prints no address, ID or key.

Usage: python3 -I proxy-test.py [link file]     (default ~/vpn-test/link.txt)
"""
import base64, copy, hashlib, json, pathlib, random, re, socket, ssl, struct, subprocess, sys, tarfile, tempfile, time
import urllib.parse as parse, urllib.request as request

VERSION = "1.14.11"
NAME = f"sing-box-{VERSION}-linux-amd64"
URL = f"https://github.com/SagerNet/sing-box/releases/download/v{VERSION}/{NAME}.tar.gz"
SHA256 = "4ee312005becc6cdb9315508f42238d2908eac62cde895d2000aa278ec7feeec"
ADS = "https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt"
PROXY, DNS = 2080, 15353
# What the app's Config.kt builds (a unit test writes it); the server is filled in below.
TEMPLATE = json.loads(r'''{
 "route": {
  "final": "proxy",
  "rule_set": [{
   "path": "ADBLOCK",
   "format": "binary",
   "tag": "adblock",
   "type": "local"
  }],
  "rules": [
   {"action": "sniff"},
   {
    "protocol": "dns",
    "action": "hijack-dns"
   },
   {
    "rule_set": ["adblock"],
    "action": "reject"
   },
   {
    "ip_is_private": true,
    "outbound": "direct"
   }
  ],
  "auto_detect_interface": true,
  "default_domain_resolver": "direct-dns"
 },
 "log": {"level": "error"},
 "outbounds": [
  {
   "server": "vpn.example.com",
   "packet_encoding": "xudp",
   "domain_resolver": "direct-dns",
   "server_port": 443,
   "tls": {
    "utls": {
     "fingerprint": "ios",
     "enabled": true
    },
    "server_name": "sni.example.org",
    "alpn": ["h2"],
    "enabled": true
   },
   "tag": "proxy",
   "type": "vless",
   "uuid": "00000000-1111-2222-3333-444444444444"
  },
  {
   "tag": "direct",
   "type": "direct"
  }
 ],
 "dns": {
  "servers": [
   {
    "server": "1.1.1.1",
    "detour": "proxy",
    "tag": "remote-dns",
    "type": "udp"
   },
   {
    "server": "1.1.1.1",
    "tag": "direct-dns",
    "type": "udp"
   }
  ],
  "final": "remote-dns",
  "rules": [{
   "rule_set": ["adblock"],
   "action": "predefined",
   "rcode": "NXDOMAIN"
  }],
  "strategy": "ipv4_only"
 },
 "inbounds": [{
  "listen_port": 2080,
  "tag": "in",
  "type": "mixed",
  "listen": "127.0.0.1"
 }]
}''')


def config(link, adblock):
    if not link.startswith("vless://"):
        sys.exit("FAIL: the file does not hold a vless:// link")
    u = parse.urlsplit(link.split("#")[0])
    q = dict(parse.parse_qsl(u.query))
    kind, security = q.get("type", "tcp"), q.get("security", "none")
    print(f"link kind: {kind[:12]} / {security[:12]} / flow {q.get('flow', 'none')[:20]}")
    if kind not in ("tcp", "raw") or security not in ("none", "tls"):
        sys.exit("FAIL: this script only tries plain TCP links, with or without TLS")
    c = copy.deepcopy(TEMPLATE)
    out = c["outbounds"][0]
    out.update(server=u.hostname, server_port=u.port, uuid=u.username)
    if q.get("flow"):
        out["flow"] = q["flow"]
    if security == "tls":
        tls = {"enabled": True, "server_name": q.get("sni") or u.hostname}
        if q.get("alpn"):
            tls["alpn"] = q["alpn"].split(",")
        if q.get("fp"):
            tls["utls"] = {"enabled": True, "fingerprint": q["fp"]}
        if q.get("allowInsecure") in ("1", "true"):
            tls["insecure"] = True
        if not tls.get("insecure"):
            pin = pin_if_untrusted(u.hostname, u.port, tls["server_name"])
            if pin:
                tls["certificate_public_key_sha256"] = [pin]
        out["tls"] = tls
    else:
        out.pop("tls", None)
    c["route"]["rule_set"][0]["path"] = adblock
    c["route"]["auto_detect_interface"] = False   # binding to a device would need root
    c["inbounds"][0].update(listen_port=PROXY)
    c["inbounds"].append({"type": "direct", "tag": "dns-in", "listen": "127.0.0.1", "listen_port": DNS})
    return c, [u.hostname, u.username, q.get("sni"), q.get("host")]


def pin_if_untrusted(host, port, sni):
    """Like the app: a certificate that fails the normal check has its public key pinned."""
    try:
        with socket.create_connection((host, port), 10) as s, ssl.create_default_context().wrap_socket(s, server_hostname=sni):
            print("certificate: trusted, nothing pinned")
            return None
    except ssl.SSLCertVerificationError:
        pass
    loose = ssl.create_default_context()
    loose.check_hostname, loose.verify_mode = False, ssl.CERT_NONE
    with socket.create_connection((host, port), 10) as s, loose.wrap_socket(s, server_hostname=sni) as t:
        der = t.getpeercert(True)
    openssl = lambda args, data: subprocess.run(["openssl", *args], input=data, capture_output=True, check=True).stdout
    key = openssl(["x509", "-inform", "DER", "-pubkey", "-noout"], der)
    print("certificate: self-made or unusual, pinning its key for this run")
    return base64.b64encode(hashlib.sha256(openssl(["pkey", "-pubin", "-outform", "DER"], key)).digest()).decode()


def lookup(name):
    """One A query to the engine. Gives (rcode, number of answers)."""
    ident = random.randrange(65536)
    q = struct.pack(">HHHHHH", ident, 0x0100, 1, 0, 0, 0)
    q += b"".join(bytes([len(p)]) + p.encode() for p in name.split(".")) + b"\0" + struct.pack(">HH", 1, 1)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(10)
        s.sendto(q, ("127.0.0.1", DNS))
        a = s.recv(2048)
    _, flags, _, answers = struct.unpack(">HHHH", a[:8])
    return flags & 15, answers


def fetch(url, proxy=True):
    opener = request.build_opener(request.ProxyHandler(
        {"http": f"http://127.0.0.1:{PROXY}", "https": f"http://127.0.0.1:{PROXY}"} if proxy else {}))
    with opener.open(url, timeout=15) as r:
        return r.status, r.read(200)


def check(name, fn):
    try:
        ok, note = fn()
    except Exception as e:
        ok, note = False, type(e).__name__          # the message could hold the address
    print(f"{'PASS' if ok else 'FAIL'}: {name}{' (' + note + ')' if note else ''}")
    return ok


def main():
    path = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "~/vpn-test/link.txt").expanduser()
    link = path.read_text().strip()
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d)
        tar = d / "sing-box.tar.gz"
        request.urlretrieve(URL, tar)
        if hashlib.sha256(tar.read_bytes()).hexdigest() != SHA256:
            sys.exit("FAIL: the engine download does not match its checksum")
        with tarfile.open(tar) as t:
            (d / "sing-box").write_bytes(t.extractfile(f"{NAME}/sing-box").read())
            (d / "libcronet.so").write_bytes(t.extractfile(f"{NAME}/libcronet.so").read())
        engine = d / "sing-box"
        engine.chmod(0o700)
        request.urlretrieve(ADS, d / "ads.txt")
        subprocess.run([engine, "rule-set", "convert", "--type", "adguard", "--output", d / "ads.srs", d / "ads.txt"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        conf, secrets = config(link, str(d / "ads.srs"))
        log = open(d / "log", "w+")
        # The settings go in through a pipe, so the secrets are never written to disk.
        p = subprocess.Popen([engine, "run", "-c", "stdin"], stdin=subprocess.PIPE, stdout=log, stderr=log, cwd=d)
        try:
            p.stdin.write(json.dumps(conf).encode())
            p.stdin.close()
            time.sleep(3)
            if p.poll() is not None:
                print("FAIL: the engine did not start")
                results = [False]
            else:
                results = [
                    check("connects through the server", lambda: (fetch("http://cp.cloudflare.com/generate_204")[0] == 204, "")),
                    check("HTTPS through the server", lambda: (fetch("https://www.gstatic.com/generate_204")[0] == 204, "")),
                    check("the outside address differs from this computer's", lambda: (
                        fetch("https://api.ipify.org")[1] != fetch("https://api.ipify.org", False)[1],
                        "no difference is expected if this computer already uses that server")),
                    check("DNS over the server answers", lambda: ((lambda r: r[0] == 0 and r[1] > 0)(lookup("example.com")), "")),
                    check("an ad domain is refused by DNS", lambda: (lookup("ad.doubleclick.net")[0] == 3, "")),
                ]
        finally:
            p.terminate()
            p.wait(10)
        if not all(results):
            log.seek(0)
            text = log.read()
            for s in filter(None, secrets):
                text = text.replace(s, "<hidden>")
            text = re.sub(r"\b\d{1,3}(\.\d{1,3}){3}\b|\[?[0-9a-fA-F]{1,4}(:[0-9a-fA-F]{0,4}){2,}\]?", "<address>", text)
            print("engine errors:\n" + "\n".join(text.splitlines()[-6:]))
        sys.exit(0 if all(results) else 1)


main()
