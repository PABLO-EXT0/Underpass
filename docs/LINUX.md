# Underpass on Linux

## Parts

| Where | What it does |
|---|---|
| `linux/helper/` | Runs as root (systemd service): the engine (sing-box, built in), routes, DNS and the kill switch |
| `linux/app/` | The window (Tauri). No network logic: it passes requests to the helper |
| `shared/ui/` | The page in the window, the same one the Android app shows |
| `linux/tests/netns.py` | The helper against a made-up server, in network namespaces |

If the moving picture takes the page down (seen with NVIDIA drivers), the window
loads once more without it.

## What the helper accepts

It takes requests on `/run/underpass/helper.sock` from one user, the one who set
it up. The app sends a `vless://` link, the pinned key, the choices, an own DNS
address and the exceptions; the
helper builds the engine's settings itself. It accepts no settings file, no path
and no command. Any program running as that user could send the same requests,
so it could send your traffic to a server of its own. It could not get root.

## The network

- Everything goes into `underpass0` through routing table 5511 (rules 8990 to 8993).
- The kill switch is the nftables table `inet underpass`. While it is there,
  nothing leaves outside the tunnel except to the engine's server, the home
  network (unless turned off) and Tailscale.
- Server unreachable, or the engine can't restart: traffic is held.
- Disconnect, closing the window, the app crashing, or stopping the service:
  everything is removed. The helper crashing: it comes back, keeps the traffic
  held for 20 seconds for the app to reconnect, then removes everything.
- A restart of the computer clears all of it; nothing is written to the system's
  network settings.

## Virtual machines

The Virtual machines switch, under Exceptions, sends them straight out. Their
settings and networks are not changed.

- Machines on a libvirt or VMware network (`virbr*`, `vmnet*`): what arrives from
  it is marked before routing and takes the computer's usual route.
- Machines without one (QEMU user sessions, VirtualBox): matched by the program
  that carries their traffic.
- libvirt's `dnsmasq` looks names up directly too. Where the computer uses
  systemd-resolved, or runs another dnsmasq, machines on a libvirt network have
  their names looked up through the server.
- The window lists running machines by name among the programs, from their
  command lines, and asks the first time it finds one.
- virt-manager itself is a Python program, so its own downloads use the server.

## Limits

- IPv6 is blocked while connected.
- Excepted programs are matched by their file name. Their names are still looked
  up through the server.
- Nothing connects before the app is opened. If it connects on opening and there
  is no network yet, it keeps trying until there is.
- If another VPN starts while connected, traffic is held and the app says so.
- Tested in network namespaces, not on a real desktop with NVIDIA, Hyprland,
  Tailscale or Karing.

## Removing it

    sudo /usr/local/lib/underpass/underpass-helper uninstall

then delete the AppImage and `~/.config/space.vortexmc.underpass`.

## Building

    linux/build.sh                    # the helper and the ad list
    linux/package.sh 0.3.0 out.AppImage
    sudo python3 -I linux/tests/netns.py linux/app/src-tauri/resources/underpass-helper <sing-box>
