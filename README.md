# Underpass

A VPN app for your own server, for Android and Linux.

- Sends every app's traffic through your VLESS server (TCP, WebSocket, gRPC,
  HTTPUpgrade or HTTP; with TLS or Reality).
- Add servers by pasting a `vless://` link or scanning its QR code. Keep as
  many as you like, name them and switch between them, also while connected.
- Blocks ads and trackers by domain with AdGuard's DNS filter, with a switch on
  the main screen for when blocking breaks something. It cannot remove ads that
  come from the same domain as the video, such as YouTube's.
- Servers are stored encrypted and are left out of backups.
- Tests each server's speed, and shows live traffic while connected.
- A living ball of scales closes around your server when you connect, and a
  flower of armor rises to hold it. Dark and
  without sound. Touching it only plays with it. Days you're protected open more
  skins.
- Choose the DNS, or type your own (such as a private AdGuard DNS). It is checked
  through your server before it is used, and stored encrypted.
- Exceptions: chosen apps (on Linux, programs), websites and addresses go straight
  through your router. Connect again after a restart.
  On Linux, one switch sends virtual machines straight out.
- A server with a self-made certificate is trusted only after you say so, by its key.
- On Android, Boxcar always goes around the VPN, so it can send files to your other
  device while you're connected. This includes its update checks. Backseat does too,
  to reach your laptop.
- On Android, the Lastgig quota app can cut chosen apps' internet while the VPN
  stays on. Only Lastgig can ask, and you can resume them in Underpass.
- On Android, Grabbit can ask whether you're connected, so that it downloads
  torrents only through your server. Only Grabbit can ask, and it can change nothing.
- On Android, stays connected when swiped away from recent apps, and connects
  again after a phone restart or an update. It asks to be left out of battery
  saving, and offers Android's Always-on VPN. Disconnect stays disconnected,
  unless Always-on VPN is on: then Android connects it again after a restart.
- Updates itself from this repository's releases.

## Linux

Download the AppImage from the newest release. The first start asks for your
password once, to install the helper that runs the VPN. Closing the window
disconnects. See [docs/LINUX.md](docs/LINUX.md).

## Limits

- Android and Linux. Windows is planned.
- IPv6 is blocked while connected, not tunnelled.
- With Android's "Block connections without VPN" on, excepted apps get no internet.
- Android does not send hotspot devices through a phone's VPN.
- Android's "Private DNS" setting skips the DNS part of ad blocking.
- If the app or its engine stops, only Android's "Block connections without VPN"
  setting keeps traffic from going out directly. Turn it on.

## Building

Needs Go 1.27, JDK 21, Gradle 9.9.4, and the Android SDK with NDK 28.2.

```sh
engine/build.sh                      # the engine and the ad list
gradle :app:testDebugUnitTest :app:assembleDebug
```

`tools/proxy-test.py` tries the app's settings on a Linux computer as a local
proxy, without changing its network.

## License and thanks

GPL-3.0-or-later. The engine is [sing-box](https://github.com/SagerNet/sing-box)
(GPL-3.0-or-later); Underpass is not affiliated with it. The ad list is compiled
from [AdGuard's DNS filter](https://github.com/AdguardTeam/AdGuardSDNSFilter)
(GPL-3.0). QR codes are read with [ZXing](https://github.com/zxing/zxing).
