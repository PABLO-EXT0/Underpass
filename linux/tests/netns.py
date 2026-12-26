#!/usr/bin/env python3
"""Runs the helper against a made-up server inside network namespaces.

Needs root, iproute2, nftables, openssl, the built helper and a sing-box binary for
the pretend server. Touches only namespaces named up-*. No real server is used.

    client 198.51.100.2 -- router -- server 203.0.113.10 -- web 192.0.2.80 (and 1.1.1.1)
                              \\-- home network host 10.9.9.2

Usage: sudo python3 -I netns.py <underpass-helper> <sing-box>
"""
import base64, json, os, pathlib, shutil, signal, socket, struct, subprocess, sys, tempfile, time

HELPER, SINGBOX = (os.path.abspath(a) for a in sys.argv[1:3])
WORK = pathlib.Path(tempfile.mkdtemp(prefix="underpass-test-"))
UUID = "00000000-1111-2222-3333-444444444444"
UID = 4242
procs, results = [], []


def sh(cmd, ns=None, check=True):
    args = (["ip", "netns", "exec", ns] if ns else []) + ["sh", "-c", cmd]
    r = subprocess.run(args, capture_output=True, text=True, timeout=60)
    if check and r.returncode:
        raise RuntimeError(f"{cmd}: {r.stderr.strip()}")
    return r.stdout


def spawn(ns, args, name):
    log = open(WORK / f"{name}.log", "a")
    p = subprocess.Popen(["ip", "netns", "exec", ns, *args], stdout=log, stderr=log)
    procs.append(p)
    return p


def check(name, ok, note=""):
    results.append(bool(ok))
    print(f"{'PASS' if ok else 'FAIL'}: {name}{f' ({note})' if note else ''}", flush=True)


def link_ns(a, a_if, a_ip, b, b_if, b_ip):
    # Made under spare names and then moved: older iproute2 can't do both in one step.
    sh("ip link add up-a type veth peer name up-b")
    sh(f"ip link set up-a netns {a} name {a_if} && ip link set up-b netns {b} name {b_if}")
    for ns, dev, ip in ((a, a_if, a_ip), (b, b_if, b_ip)):
        sh(f"ip addr add {ip} dev {dev} && ip link set {dev} up", ns)


WEB = r'''
import socket, ssl, sys, threading, struct, http.server, socketserver
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/generate_204":
            self.send_response(204); self.end_headers(); return
        body = self.client_address[0].encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
class T(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
def reply(q):
    i = 12
    while q[i]: i += q[i] + 1
    question = q[12:i + 5]
    a = struct.unpack(">H", q[i + 1:i + 3])[0] == 1
    head = q[:2] + struct.pack(">HHHHH", 0x8180, 1, 1 if a else 0, 0, 0)
    answer = b"\xc0\x0c" + struct.pack(">HHIH", 1, 1, 5, 4) + socket.inet_aton("192.0.2.80") if a else b""
    return head + question + answer
def dns(address):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((address, 53))
    while True:
        q, who = s.recvfrom(2048)
        s.sendto(reply(q), who)
def dot():
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(sys.argv[1], sys.argv[2])
    class D(socketserver.StreamRequestHandler):
        def handle(self):
            try:
                with c.wrap_socket(self.connection, server_side=True) as t:
                    f = t.makefile("rb")
                    while True:
                        size = f.read(2)
                        if len(size) < 2: return
                        a = reply(f.read(struct.unpack(">H", size)[0]))
                        t.sendall(struct.pack(">H", len(a)) + a)
            except OSError: pass
    class S(socketserver.ThreadingTCPServer): daemon_threads = True; allow_reuse_address = True
    S(("192.0.2.80", 853), D).serve_forever()
def echo():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("192.0.2.80", 6881))
    while True:
        d, who = s.recvfrom(2048); s.sendto(who[0].encode(), who)
for f, a in ((dns, "1.1.1.1"), (dot, None), (echo, None)):
    threading.Thread(target=f, args=(a,) if a else (), daemon=True).start()
T(("192.0.2.80", 80), H).serve_forever()
'''


def setup():
    for ns in ("up-client", "up-router", "up-server", "up-web", "up-home"):
        sh(f"ip netns del {ns}", check=False)
        sh(f"ip netns add {ns}")
        sh("ip link set lo up", ns)
        sh("sysctl -qw net.ipv4.conf.all.rp_filter=2 net.ipv4.conf.default.rp_filter=2", ns, check=False)
    link_ns("up-client", "eth0", "198.51.100.2/24", "up-router", "r0", "198.51.100.1/24")
    link_ns("up-server", "eth0", "203.0.113.10/24", "up-router", "r1", "203.0.113.1/24")
    link_ns("up-web", "eth0", "192.0.2.80/24", "up-router", "r2", "192.0.2.1/24")
    link_ns("up-home", "eth0", "10.9.9.2/24", "up-router", "r3", "10.9.9.1/24")
    sh("ip addr add 1.1.1.1/32 dev lo", "up-web")
    sh("ip route add default via 198.51.100.1", "up-client")
    sh("ip route add default via 203.0.113.1", "up-server")
    sh("ip route add default via 192.0.2.1", "up-web")
    sh("ip route add default via 10.9.9.1", "up-home")
    sh("sysctl -qw net.ipv4.ip_forward=1", "up-router")
    sh("ip route add 1.1.1.1 via 192.0.2.80", "up-router")
    # Counts what the client sends to anything but the server or the home network.
    sh("""nft -f - <<'E'
table inet count {
 counter leak { }
 chain f { type filter hook prerouting priority 0;
  iifname "r0" meta nfproto ipv4 ip daddr != { 203.0.113.10, 10.9.9.0/24, 224.0.0.0/4 } counter name leak
 }
}
E""", "up-router")
    pathlib.Path("/etc/netns/up-client").mkdir(parents=True, exist_ok=True)
    pathlib.Path("/etc/netns/up-client/resolv.conf").write_text("nameserver 198.51.100.1\n")

    sh(f"openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 "
       f"-subj /CN=made.up.example -keyout {WORK}/key.pem -out {WORK}/cert.pem 2>/dev/null")
    (WORK / "server.json").write_text(json.dumps({
        "log": {"level": "error"},
        "inbounds": [{"type": "vless", "listen": "203.0.113.10", "listen_port": 443, "users": [{"uuid": UUID}],
                      "tls": {"enabled": True, "certificate_path": f"{WORK}/cert.pem", "key_path": f"{WORK}/key.pem"}}],
        "outbounds": [{"type": "direct"}]}))
    (WORK / "web.py").write_text(WEB)
    # A made-up DNS over TLS server; the helper is told to trust its certificate.
    sh(f"openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=dns.made.up.example "
       f"-addext subjectAltName=DNS:dns.made.up.example -keyout {WORK}/dot.key -out {WORK}/dot.pem 2>/dev/null")
    spawn("up-web", [sys.executable, "-I", str(WORK / "web.py"), str(WORK / "dot.pem"), str(WORK / "dot.key")], "web")
    spawn("up-home", [sys.executable, "-I", "-m", "http.server", "80", "--directory", str(WORK / "empty")], "home")
    (WORK / "empty").mkdir()
    (WORK / "ads.txt").write_text("||ads.made.up.example^\n")
    subprocess.run([SINGBOX, "rule-set", "convert", "--type", "adguard", "--output", WORK / "ads.srs", WORK / "ads.txt"],
                   check=True, capture_output=True)


def listening(ns, address):
    """Waits for a server: Python's looks its own name up first, which is slow with no DNS."""
    for _ in range(400):
        if address in sh("ss -lnt", ns):
            return
        time.sleep(0.1)
    raise RuntimeError(f"nothing listens on {address}")


def server():
    return spawn("up-server", [SINGBOX, "run", "-c", str(WORK / "server.json")], "server")


# The capabilities that the service file leaves the helper, and no others.
CAPS = ["setpriv", "--bounding-set=-all,+net_admin,+net_raw,+net_bind_service,+chown,+sys_ptrace,+dac_read_search", "--no-new-privs"]


def helper():
    p = spawn("up-client", ["env", f"SSL_CERT_FILE={WORK}/dot.pem", *CAPS, HELPER, "run", "--uid", str(UID), "--socket", str(WORK / "run/helper.sock"),
                            "--state", str(WORK / "state")], "helper")
    for _ in range(100):
        time.sleep(0.05)
        try:
            App().close()
            return p
        except OSError:
            pass
    raise RuntimeError("the helper did not start: " + (WORK / "helper.log").read_text())


class App:
    def __init__(self):
        self.s = socket.socket(socket.AF_UNIX)
        self.s.settimeout(30)
        self.s.connect(str(WORK / "run/helper.sock"))
        self.f = self.s.makefile("rb")

    def ask(self, op, **more):
        self.s.sendall(json.dumps({"op": op, **more}).encode() + b"\n")
        return json.loads(self.f.readline())

    def close(self):
        self.f.close()
        self.s.close()


def client(code, timeout=6):
    r = subprocess.run(["ip", "netns", "exec", "up-client", sys.executable, "-I", "-c", code],
                       capture_output=True, text=True, timeout=timeout + 20)
    return r.stdout.strip() if r.returncode == 0 else None


def get(url="http://192.0.2.80/", timeout=4):
    return client(f"import urllib.request as u;o=u.build_opener(u.ProxyHandler({{}}));print(o.open({url!r},timeout={timeout}).read().decode()[:40])", timeout)


def udp(host="192.0.2.80"):
    return client(f"import socket;s=socket.socket(2,2);s.settimeout(4);s.sendto(b'x',({host!r},6881));print(s.recv(100).decode())")


def lookup(name, at="198.51.100.1"):
    """(rcode, answers) from a DNS question to the router's address, or None."""
    q = struct.pack(">HHHHHH", 7, 0x0100, 1, 0, 0, 0) + b"".join(bytes([len(p)]) + p.encode() for p in name.split(".")) + b"\0\0\1\0\1"
    out = client(f"import socket,struct;s=socket.socket(2,2);s.settimeout(4);s.sendto({q!r},({at!r},53));a=s.recv(512);"
                 "f=struct.unpack('>HHHH',a[:8]);print(f[1]&15,f[3])")
    return tuple(map(int, out.split())) if out else None


def network():
    """The client's rules, routes and firewall, to compare before and after."""
    return sh("ip rule; ip route show table all | grep -v 'table local' | sed 's/ linkdown//'; nft list ruleset; ip -br link | awk '{print $1}'", "up-client")


def leaked():
    out = json.loads(sh("nft -j list counter inet count leak", "up-router"))
    return next(o["counter"]["packets"] for o in out["nftables"] if "counter" in o)


def wait_state(app, want, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        r = app.ask("status")
        if r.get("state") == want:
            return r
        time.sleep(0.5)
    return app.ask("status")


def virtual_machines(app, options, excepted_dir):
    """A machine on a bridge like libvirt's, made while the VPN is already on, and
    a program named like QEMU for machines without a network of their own."""
    on = {**options, "vms": True}
    r = app.ask("connect", **on)
    check("virtual machines switch: connects", r.get("ok") and wait_state(app, "on").get("state") == "on", r.get("error", ""))
    sh("ip netns del up-vm", check=False)
    sh("ip netns add up-vm")
    sh("ip link set lo up", "up-vm")
    sh("ip link add virbr0 type bridge && ip addr add 192.168.122.1/24 dev virbr0 && ip link set virbr0 up && "
       "ip link add vm-port type veth peer name vm-eth && ip link set vm-port master virbr0 up && "
       "ip link set vm-eth netns up-vm name eth0 && sysctl -qw net.ipv4.ip_forward=1", "up-client")
    sh("ip addr add 192.168.122.2/24 dev eth0 && ip link set eth0 up && ip route add default via 192.168.122.1", "up-vm")
    sh("""nft -f - <<'E'
table ip libvirt {
 chain nat { type nat hook postrouting priority srcnat; ip saddr 192.168.122.0/24 oifname != "virbr0" masquerade; }
}
E""", "up-client")

    def vm(code):
        r = subprocess.run(["ip", "netns", "exec", "up-vm", sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=30)
        return r.stdout.strip() if r.returncode == 0 else None

    web = "import urllib.request as u;print(u.urlopen('http://192.0.2.80/',timeout=4).read().decode())"
    dns = ("import socket;s=socket.socket(2,2);s.settimeout(4);"
           "s.sendto(bytes.fromhex('000701000001000000000000')+b'\\x03ads\\x04made\\x02up\\x07example\\0\\0\\x01\\0\\x01',('1.1.1.1',53));"
           "print(s.recv(512)[3]&15)")
    time.sleep(3)
    check("a machine goes straight out, with a network started after connecting", vm(web) == "198.51.100.2", str(vm(web)))
    check("its own DNS is left alone", vm(dns) == "0", str(vm(dns)))
    check("this computer still uses the server", get() == "203.0.113.10")
    if shutil.which("dnsmasq"):
        # As libvirt runs it for the machines on its network.
        conf = excepted_dir / "libvirt/dnsmasq/default.conf"
        conf.parent.mkdir(parents=True)
        conf.write_text("interface=virbr0\nbind-interfaces\nno-resolv\nserver=1.1.1.1\ncache-size=0\nuser=root\n")
        masq = spawn("up-client", ["dnsmasq", "-k", f"--conf-file={conf}"], "dnsmasq")
        time.sleep(1)
        asked = dns.replace("('1.1.1.1',53)", "('192.168.122.1',53)")
        check("libvirt's DNS for the machines is looked up directly", vm(asked) == "0", str(vm(asked)))
        r = lookup("ads.made.up.example")
        check("this computer's own names still go through Underpass", r and r[0] == 3, str(r))
        masq.kill()
        sh("pkill -9 -x dnsmasq || true", "up-client", check=False)
    else:
        print("SKIP: no dnsmasq")
    r = app.ask("connect", **{**on, "home": False})
    check("with the home network off, a machine still goes straight out",
          r.get("ok") and wait_state(app, "on").get("state") == "on" and vm(web) == "198.51.100.2", str(vm(web)))
    shutil.copy("/usr/bin/curl", excepted_dir / "qemu-system-x86_64")
    app.ask("connect", **on)
    wait_state(app, "on")
    r = subprocess.run(["ip", "netns", "exec", "up-client", str(excepted_dir / "qemu-system-x86_64"), "-s", "--noproxy", "*", "-m", "4",
                        "http://192.0.2.80/"], capture_output=True, text=True)
    check("a machine without its own network goes straight out", r.stdout == "198.51.100.2", r.stdout)
    app.ask("connect", **options)
    wait_state(app, "on")
    check("switch off: the machine uses the server", vm(web) == "203.0.113.10", str(vm(web)))
    sh("nft delete table ip libvirt; ip link del virbr0; sysctl -qw net.ipv4.ip_forward=0", "up-client")
    sh("ip netns del up-vm")


def main():
    setup()
    srv = server()
    hp = helper()
    listening("up-web", "192.0.2.80:80")
    listening("up-home", ":80")
    listening("up-server", "203.0.113.10:443")
    before = network()
    check("without the VPN the web sees this computer", get() == "198.51.100.2")

    pin_link = f"vless://{UUID}@203.0.113.10:443?type=tcp&security=tls&sni=made.up.example&fp=ios#Made%20up"
    app = App()
    r = app.ask("parse", link=pin_link)
    check("reads the link", r.get("name") == "Made up" and r.get("cert"), str(r.get("error", "")))
    seen = app.ask("look", link=pin_link)
    check("a self-made certificate is not trusted, and its key is told", seen.get("ok") and not seen.get("trusted") and seen.get("pin"))
    check("ping answers", app.ask("ping", link=pin_link).get("ms", 0) >= 1)
    sealed = app.ask("seal", data=base64.b64encode(b"secret").decode())
    check("saved servers can be sealed and opened",
          base64.b64decode(app.ask("open", data=sealed["data"])["data"]) == b"secret" and b"secret" not in base64.b64decode(sealed["data"]))
    check("takes the ad list", app.ask("adlist", data=base64.b64encode((WORK / "ads.srs").read_bytes()).decode()).get("ok"))
    check("refuses a file that is no ad list", not app.ask("adlist", data=base64.b64encode(b"hello world").decode()).get("ok"))

    options = dict(link=pin_link, pin=seen["pin"], ads=True, dns="1.1.1.1", home=True)
    r = app.ask("connect", **options)
    check("connects", r.get("ok"), r.get("error", ""))
    check("status turns on", wait_state(app, "on").get("state") == "on")
    start = leaked()
    check("the web sees the server, not this computer", get() == "203.0.113.10")
    check("UDP (torrents) goes through the server", udp() == "203.0.113.10")
    check("DNS to the router's address is answered through the tunnel", lookup("good.made.up.example") == (0, 1))
    r = lookup("ads.made.up.example")
    check("an ad name is refused", r and r[0] == 3, str(r))
    check("names work for programs", get("http://site.made.up.example/") == "203.0.113.10")
    check("the home network is reached directly", get("http://10.9.9.2/") is not None)
    check("IPv6 does not leave", client("import socket;s=socket.socket(10,2);s.sendto(b'x',('2001:db8::1',9));print('sent')") is None)
    check("nothing went around the tunnel", leaked() == start, f"{leaked() - start} packets")

    # The ad blocking switch, flipped while connected.
    r = app.ask("connect", **{**options, "ads": False})
    check("ad blocking switched off while connected", r.get("ok") and wait_state(app, "on").get("state") == "on", r.get("error", ""))
    r = lookup("ads.made.up.example")
    check("off: the ad name answers", r == (0, 1), str(r))
    check("off: traffic still goes through the server", get() == "203.0.113.10")
    r = app.ask("connect", **options)
    check("switched on again", r.get("ok") and wait_state(app, "on").get("state") == "on", r.get("error", ""))
    r = lookup("ads.made.up.example")
    check("on: the ad name is refused again", r and r[0] == 3, str(r))
    check("nothing went around the tunnel while switching", leaked() == start, f"{leaked() - start} packets")

    # The owner's own DNS: checked before use, through the server.
    own = "dns.made.up.example"
    r = app.ask("dns", own=own, link=pin_link, pin=seen["pin"])
    check("an own DNS that answers is accepted", r.get("ok") and r.get("name") == "DNS over TLS", r.get("error", ""))
    r = app.ask("dns", own="tls://192.0.2.99", link=pin_link, pin=seen["pin"])
    check("one that doesn't answer is refused, without its address", not r.get("ok") and "192.0.2.99" not in r.get("error", ""), r.get("error", ""))
    r = app.ask("connect", **{**options, "dns": "own", "own": own})
    check("connects with the own DNS", r.get("ok") and wait_state(app, "on").get("state") == "on", r.get("error", ""))
    check("names are answered by it", lookup("good.made.up.example") == (0, 1))
    check("nothing went around the tunnel with it", leaked() == start, f"{leaked() - start} packets")

    # Exceptions: a program, a site and an address go straight to the router.
    # The program itself: a "curl" on PATH may be a script around it.
    shutil.copy("/usr/bin/curl", WORK / "up-excepted")
    def excepted():
        r = subprocess.run(["ip", "netns", "exec", "up-client", str(WORK / "up-excepted"), "-s", "--noproxy", "*", "-m", "4",
                            "http://192.0.2.80/"], capture_output=True, text=True)
        return r.stdout
    for what, more in (("a program", {"programs": ["up-excepted"]}), ("a site", {"sites": ["made.up.example"]}),
                       ("an address", {"sites": ["192.0.2.80"]})):
        r = app.ask("connect", **{**options, **more})
        check(f"{what} excepted: connects", r.get("ok") and wait_state(app, "on").get("state") == "on", r.get("error", ""))
        if what == "a program":
            seen_as, others = excepted(), get()
            check("an excepted program goes straight out", seen_as == "198.51.100.2", seen_as)
            check("other programs still use the server", others == "203.0.113.10", str(others))
        elif what == "a site":
            seen_as, others = get("http://site.made.up.example/"), get()
            check("an excepted site goes straight out", seen_as == "198.51.100.2", str(seen_as))
            check("other sites still use the server", others == "203.0.113.10", str(others))
        else:
            check("an excepted address goes straight out", get() == "198.51.100.2")
    virtual_machines(app, options, excepted_dir=WORK)

    r = app.ask("connect", **options)
    check("exceptions removed: through the server again", r.get("ok") and wait_state(app, "on").get("state") == "on" and get() == "203.0.113.10")
    start = leaked()

    for what, broken in (("the firewall is flushed", "nft flush ruleset"),
                         ("the rules and routes are flushed", "ip rule del pref 8993; ip route flush table 5511")):
        intact = network()
        sh(broken, "up-client")
        time.sleep(5)
        check(f"{what}: put back", network() == intact and get() == "203.0.113.10")

    r = app.ask("connect", **options)
    check("switching servers works without a gap", r.get("ok") and wait_state(app, "on").get("state") == "on" and leaked() == start)

    srv.terminate(); srv.wait()
    check("server down: the web is not reached", get() is None and udp() is None)
    check("server down: status says so", wait_state(app, "no_answer", 45).get("state") == "no_answer")
    check("server down: nothing leaks", leaked() == start, f"{leaked() - start} packets")
    srv = server()
    check("server back: connected again", wait_state(app, "on", 45).get("state") == "on")

    r = app.ask("connect", **{**options, "pin": base64.b64encode(bytes(32)).decode()})
    check("a changed server key is not accepted", get() is None)
    r = wait_state(app, "no_answer", 45)
    check("and it is said", "key has changed" in r.get("problem", ""), r.get("problem", ""))
    app.ask("connect", **options)

    hp.send_signal(signal.SIGKILL); hp.wait()
    sh("pkill -9 -f 'run --uid 4242 --socket' || true", check=False)
    time.sleep(0.5)
    app.close()
    check("helper killed: traffic is held, not leaked", get() is None and udp() is None and lookup("good.made.up.example") is None and leaked() == start,
          f"{leaked() - start} packets")
    hp = helper()
    app = App()
    check("restarted helper still holds", app.ask("status").get("state") == "held" and get() is None)
    r = app.ask("connect", **options)
    check("the app comes back and connects", r.get("ok") and wait_state(app, "on").get("state") == "on" and get() == "203.0.113.10", r.get("error", ""))
    check("still nothing leaked", leaked() == start, f"{leaked() - start} packets")

    app.close()
    time.sleep(1.5)
    after = network()
    check("app closed: the network is exactly as before", after == before, "" if after == before else after)
    check("app closed: direct again", get() == "198.51.100.2")

    app = App()
    app.ask("connect", **options)
    app.ask("disconnect")
    check("disconnect puts everything back", network() == before)

    app.ask("connect", **options)
    hp.send_signal(signal.SIGKILL); hp.wait()
    sh("pkill -9 -f 'run --uid 4242 --socket' || true", check=False)
    app.close()
    hp = helper()
    time.sleep(23)
    check("helper died and the app never returned: restored after 20 s", network() == before and get() == "198.51.100.2")

    app = App()
    app.ask("connect", **options)
    hp.send_signal(signal.SIGTERM)
    sh("pkill -TERM -f 'run --uid 4242 --socket' || true", check=False)
    hp.wait(10)
    time.sleep(1)
    check("helper stopped: the network is put back", network() == before)
    hp = helper()

    app = App()
    sh("ip tuntap add dev tun0 mode tun && ip addr add 10.66.0.2/24 dev tun0 && ip link set tun0 up && "
       "ip route add 0.0.0.0/1 dev tun0 && ip route add 128.0.0.0/1 dev tun0", "up-client")
    r = app.ask("connect", **options)
    check("another VPN: refused and said", not r.get("ok") and "Another VPN" in r.get("error", ""), r.get("error", ""))
    sh("ip link del tun0", "up-client")
    check("another VPN: nothing was changed", network() == before)

    # A stand-in for Tailscale: its interface, table 52, rules and packet mark.
    link_ns("up-client", "tailscale0", "100.90.0.1/32", "up-home", "ts1", "100.90.0.2/32")
    sh("ip route add 100.90.0.1 dev ts1 && ip addr add 100.100.100.100/32 dev lo", "up-home")
    sh("ip route add 100.90.0.2 dev tailscale0 table 52 && ip route add 100.100.100.100 dev tailscale0 table 52 && "
       "ip rule add pref 5210 fwmark 0x80000/0xff0000 lookup main && ip rule add pref 5270 lookup 52", "up-client")
    spawn("up-home", [sys.executable, "-I", "-m", "http.server", "81", "--bind", "100.90.0.2", "--directory", str(WORK / "empty")], "tail")
    listening("up-home", "100.90.0.2:81")
    with_tail = network()
    check("tailnet is reached before connecting", get("http://100.90.0.2:81/") is not None)
    r = app.ask("connect", **options)
    check("connects beside Tailscale", r.get("ok") and wait_state(app, "on").get("state") == "on", r.get("error", ""))
    start = leaked()
    check("tailnet addresses still work", get("http://100.90.0.2:81/") is not None)
    check("Tailscale's own marked packets still pass",
          client("import socket;s=socket.socket();s.setsockopt(1,36,0x80000);s.settimeout(4);s.connect(('192.0.2.80',80));print('ok')") == "ok")
    start = leaked()
    check("other traffic still uses the server", get() == "203.0.113.10")
    check("DNS to Tailscale's resolver goes through the tunnel", lookup("good.made.up.example", "100.100.100.100") == (0, 1))
    check("and ads are refused there too", (lookup("ads.made.up.example", "100.100.100.100") or (0,))[0] == 3)
    check("nothing else leaked", leaked() == start, f"{leaked() - start} packets")
    app.ask("disconnect")
    check("Tailscale's rules are untouched", network() == with_tail)

    other = client(f"import os,socket;os.setuid(1234);s=socket.socket(1);s.connect({str(WORK / 'run/helper.sock')!r});print('in')")
    check("another user cannot connect to the helper", other != "in")
    logs = (WORK / "helper.log").read_text()
    check("the helper's log holds no server details", UUID not in logs and "203.0.113.10" not in logs, logs[-600:])


try:
    main()
finally:
    for p in procs:
        p.kill()
    sh("pkill -9 -f 'run --uid 4242 --socket' || true", check=False)
    for ns in ("up-client", "up-router", "up-server", "up-web", "up-home"):
        sh(f"ip netns del {ns}", check=False)
    shutil.rmtree("/etc/netns/up-client", ignore_errors=True)
    if all(results) and results:
        shutil.rmtree(WORK, ignore_errors=True)
    else:
        print("logs kept in", WORK)
print(f"{sum(results)} of {len(results)} passed")
sys.exit(0 if results and all(results) else 1)
