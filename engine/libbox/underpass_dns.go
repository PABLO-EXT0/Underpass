// Added to sing-box's libbox by engine/build.sh.

package libbox

import (
	"context"
	"errors"
	"time"

	mDNS "github.com/miekg/dns"
	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing/service"
)

// UnderpassCheckDNS starts an engine with no way in, asks its DNS one question and closes it.
// The settings come from Config.check. Its errors can hold addresses, so Underpass doesn't show them.
func UnderpassCheckDNS(config string, platformInterface PlatformInterface) error {
	ctx, cancel := context.WithTimeout(baseContext(platformInterface), 12*time.Second)
	defer cancel()
	ctx = service.ExtendContext(ctx)
	service.MustRegister[adapter.PlatformInterface](ctx, &platformInterfaceWrapper{iif: platformInterface})
	options, err := parseConfig(ctx, config)
	if err != nil {
		return err
	}
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		return err
	}
	defer instance.Close()
	if err := instance.Start(); err != nil {
		return err
	}
	question := new(mDNS.Msg)
	question.SetQuestion("example.com.", mDNS.TypeA)
	router := service.FromContext[adapter.DNSRouter](ctx)
	// Android tells which network is in use a moment after the start, so a first try can be too early.
	answer, err := router.Exchange(ctx, question.Copy(), adapter.DNSQueryOptions{})
	for err != nil && ctx.Err() == nil {
		time.Sleep(300 * time.Millisecond)
		answer, err = router.Exchange(ctx, question.Copy(), adapter.DNSQueryOptions{})
	}
	if err != nil {
		return err
	}
	if answer.Rcode != mDNS.RcodeSuccess || len(answer.Answer) == 0 {
		return errors.New("no answer")
	}
	return nil
}
