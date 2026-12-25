package main

import (
	"context"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter/certificate"
	"github.com/sagernet/sing-box/adapter/endpoint"
	"github.com/sagernet/sing-box/adapter/inbound"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/adapter/service"
	"github.com/sagernet/sing-box/dns"
	"github.com/sagernet/sing-box/dns/transport"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/protocol/direct"
	"github.com/sagernet/sing-box/protocol/mixed"
	"github.com/sagernet/sing-box/protocol/tun"
	"github.com/sagernet/sing-box/protocol/vless"
	"github.com/sagernet/sing/common/json"
)

// startEngine runs sing-box inside this process with only the parts Underpass uses.
// The settings hold the server's secrets and stay in memory.
func startEngine(config string) (*box.Box, context.CancelFunc, error) {
	in := inbound.NewRegistry()
	tun.RegisterInbound(in)
	mixed.RegisterInbound(in)
	out := outbound.NewRegistry()
	direct.RegisterOutbound(out)
	vless.RegisterOutbound(out)
	names := dns.NewTransportRegistry()
	transport.RegisterUDP(names)

	ctx, cancel := context.WithCancel(box.Context(context.Background(), in, out,
		endpoint.NewRegistry(), names, service.NewRegistry(), certificate.NewRegistry()))
	options, err := json.UnmarshalExtendedContext[option.Options](ctx, []byte(config))
	if err != nil {
		cancel()
		return nil, nil, err
	}
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		cancel()
		return nil, nil, err
	}
	if err := instance.Start(); err != nil {
		instance.Close()
		cancel()
		return nil, nil, err
	}
	return instance, cancel, nil
}
