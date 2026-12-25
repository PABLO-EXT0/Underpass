// The Underpass helper: the small part that runs with root rights. It holds the
// engine, the routes and the kill switch, and takes requests from one user only.
package main

import (
	"flag"
	"fmt"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

// version is a hash of the helper's source, set by build.sh, so the app knows
// when the installed helper is not the one it came with.
var version = "dev"

const (
	socketPath = "/run/underpass/helper.sock"
	stateDir   = "/var/lib/underpass"
	// How long a restarted helper keeps the kill switch for the app to come back.
	comeBack = 20 * time.Second
)

func main() {
	if err := command(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func command(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: underpass-helper version | install --uid N | uninstall | run --uid N")
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	uid := flags.Int("uid", -1, "the one user who may connect")
	socket := flags.String("socket", socketPath, "for tests")
	state := flags.String("state", stateDir, "for tests")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if args[0] == "version" {
		fmt.Println(version)
		return nil
	}
	if os.Geteuid() != 0 {
		return fmt.Errorf("this needs root")
	}
	switch args[0] {
	case "install":
		return install(*uid)
	case "uninstall":
		return uninstall()
	case "run":
		if *uid < 0 {
			return fmt.Errorf("run needs --uid")
		}
		return serve(*socket, *state, *uid)
	}
	return fmt.Errorf("unknown command %s", strconv.Quote(args[0]))
}

func serve(socket, state string, uid int) error {
	if err := os.MkdirAll(state, 0o700); err != nil {
		return err
	}
	dir := filepath.Dir(socket)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Sys().(*syscall.Stat_t).Uid != 0 || info.Mode()&0o022 != 0 {
		return fmt.Errorf("%s is not a folder that only root can change", dir)
	}
	if c, err := net.Dial("unix", socket); err == nil {
		c.Close()
		return fmt.Errorf("another helper is already running")
	}
	os.Remove(socket)
	old := syscall.Umask(0o177)
	listener, err := net.Listen("unix", socket)
	syscall.Umask(old)
	if err != nil {
		return err
	}
	if err := os.Chown(socket, uid, -1); err != nil {
		return err
	}

	s := &daemon{stateDir: state, state: "off"}
	// Left behind by a helper that died: hold the traffic until the app is back, then give up.
	routesOff()
	if guardIsOn() {
		s.set("held", "The helper restarted. Your traffic is held.", "")
		time.AfterFunc(comeBack, func() {
			s.work.Lock()
			defer s.work.Unlock()
			if s.engine == nil && s.owner == nil {
				s.off("")
			}
		})
	}

	ended := make(chan os.Signal, 1)
	signal.Notify(ended, syscall.SIGTERM, syscall.SIGINT)
	go func() {
		<-ended
		s.work.Lock()
		s.off("")
		os.Remove(socket)
		os.Exit(0)
	}()

	slots := make(chan struct{}, 8)
	for {
		c, err := listener.Accept()
		if err != nil {
			return err
		}
		if peer(c) != uid && peer(c) != 0 {
			c.Close()
			continue
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { <-slots }()
				s.serve(c)
			}()
		default:
			c.Close()
		}
	}
}

// peer is the user at the other end, or -1.
func peer(c net.Conn) int {
	u, ok := c.(*net.UnixConn)
	if !ok {
		return -1
	}
	raw, err := u.SyscallConn()
	if err != nil {
		return -1
	}
	uid := -1
	raw.Control(func(fd uintptr) {
		if cred, err := syscall.GetsockoptUcred(int(fd), syscall.SOL_SOCKET, syscall.SO_PEERCRED); err == nil {
			uid = int(cred.Uid)
		}
	})
	return uid
}
