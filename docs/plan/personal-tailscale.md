# Works with Tailscale (PA Studio, desktop side)

Built 4 Dec 2026 on `claude/personal-edition-1f0fd5`. The person's guide is [phone-with-tailscale.md](../guide/phone-with-tailscale.md).

A person who already uses Tailscale on their computer and phone can pair the phone with the computer's Tailscale
address. The phone then reaches the computer away from home exactly as it does on home Wi-Fi: the same door, the same
certificate, the same gate. Tailscale is another company's product; the person installs it and signs in themselves.
PA Studio only looks for the address. No account, no key and no call to Tailscale is involved.

## How it works

- **The setting.** `devices.json` has `tailscale: boolean` (off by default, read as `o.tailscale === true`). It is set by
  `PUT /api/v1/devices/reach { tailscale }` (signed in, `pass: 'full'`: a phone is refused by `deviceRefusal`; audited
  `personal.phone_reach.tailscale_on|off`). Switching on is refused (422) while the computer has no Tailscale address.
  `phoneAccess(services)` now also returns `tailscale`.
- **The address.** `tailscaleAddress(interfaces = os.networkInterfaces())` in `listener.ts`: the first IPv4 address in
  100.64.0.0/10 on an adapter whose name matches `/tailscale/i`. Both conditions: the range is also used by carriers
  and other VPNs, and a Tailscale adapter without such an address is not connected. `lanAddress()` is unchanged (it
  still puts Tailscale adapters last and never ranks 100.x).
- **Two listeners, one certificate.** `createPhoneListener` starts the home door exactly as before. After it is open,
  `refreshTailscale()` opens a second `https.Server` made by the same `makeServer(cert)`: same certificate, same handler,
  same `markPhoneRequest` (so `phoneGate` applies), same realtime-socket check. It listens on the Tailscale address,
  on the home door's port when free, else any free port. `refreshTailscale()` runs at start, every 30 seconds (timer
  `unref`'d), on `PUT /devices/reach`, and before a pairing code is made. Calls are queued, never throw, and open,
  move or close only the Tailscale door. `stop()` closes both.
- **Host header.** `allowedHosts()` is `[home, tailscale (while its door is open), 'localhost']`; `phoneHosts()` passes
  it to `router.ts` and `live/hub.ts` as before. Any other Host is refused (403).
- **Pairing.** `POST /devices/pairing` puts the Tailscale door's URL into the QR payload and the response when that door
  is open, and returns `via: 'tailscale' | 'home'`. When the setting is on but the door is not open (Tailscale away),
  the code carries the home URL and the page says which one it is.
- **The view.** `GET /devices` has `tailscale: { on, address, url }`: the setting, the address found now (also while
  access is off), and the Tailscale door's URL while access is on. `listening` is still the home door, so every
  existing check of it is unchanged.
- **Firewall.** `GET|POST /devices/firewall` adds `tailscale: { state, network }` while the Tailscale door is open,
  checked by the same `fw.check(address)`. `firewall.ts` is unchanged: the Allow rule is program-wide for the Private
  profile, so it covers a Tailscale adapter Windows calls private, and a public one is never opened.
- **The page** (`src/portal/personal/PhonePage.tsx`). Inside the phone-access card, when `showReachChoice()` (an address is
  found, or the setting is on): the radio pair "Home Wi-Fi" / "Home Wi-Fi and Tailscale" (`phone-reach-choice`,
  `phone-reach-home`, `phone-reach-tailscale`), the explanation (`phone-tailscale-note`), the state
  (`tailscaleStatus()`, `phone-tailscale-status`) and the firewall line (`tailscaleFirewallText()`,
  `phone-tailscale-firewall`, with its own "Let phones through" only when the home warning does not already show one).
  The code card names the Tailscale address (`phone-code-address`, `phone-code-via`).

## Decisions

- **A second listener, not 0.0.0.0.** Listening on every address would expose the door on every adapter (other VPNs,
  virtual switches, a public Wi-Fi). Two explicit addresses keep the rule "only where the person chose".
- **One certificate.** The phone pins the SHA-256 fingerprint and ignores the name in the certificate
  (`PinnedClient.java` sets a host-name verifier that accepts any name; the pin check comes first). So the certificate
  made at the first start serves every address, and phones paired at home are not affected. No new certificate is made.
- **The phone app is unchanged.** `Door.origin()` accepts any `https://host:port`; `Vault` keeps one origin per pairing.
  A phone paired through Tailscale simply has the Tailscale origin. The consequence, said on the page and in the guide:
  a phone paired at home keeps its home address and must be paired again to use Tailscale, and a phone paired through
  Tailscale needs Tailscale on at home too. Keeping two origins per phone would need a phone release; left for later.
- **A setting kept by the server, not an environment variable.** The installed program removes every `APPBUILDER_`
  variable (`desktop/lib.mjs serverEnv`). While `APPBUILDER_PHONE_BIND` is set (development, `scripts/exit-check`) the
  default finder returns null, so those doors stay on exactly one address. Tests inject the finder
  (`createPhoneListener(..., { tailscale: () => address })`); there is no environment way in.
- **The home door never depends on Tailscale.** The Tailscale door is opened after the home door, and any failure there
  is swallowed and retried at the next look.
- **New pairings go through Tailscale while it is chosen** (as recommended). The alternative, choosing per pairing,
  was left out to keep one choice on the page.
- **`phoneRules.ts` is not touched.** It holds the Community rules for phones, not the Phone page; the page's pure
  functions sit in `PhonePage.tsx` beside `firewallWarning` and are tested in `firewall.test.ts` like it.
- **No entry in `HelpPage.tsx`.** That page is the contact form; it lists message topics, not guides.

## Adding another such network later

For another overlay network that gives the computer a stable address (ZeroTier, a WireGuard tunnel, Nebula):

1. Write a finder like `tailscaleAddress` (adapter name and address range), with tests of made-up adapters.
2. Generalise the second door: `syncTailscale` already takes "the address wanted now"; turn the single `ts` slot into a
   map keyed by network, and `devices.json`'s boolean into a list of chosen networks.
3. Add the network to the view and to `/devices/firewall`, and a line of page text per firewall state.
4. Keep `lanAddress()` as it is: such adapters stay out of the home choice (`NOT_HOME`).

MagicDNS names (`computer.tailnet.ts.net`) are not supported: the code carries the IP address, and a request whose
Host is the name is refused. Supporting it would mean adding the name to `allowedHosts()`; the phone would not need it.
Tailscale's IPv6 address (fd7a:115c:a1e0::/48) is not used.

## Tested

- `server/core/devices/devices.integration.test.ts` (with `APPBUILDER_TEST_DB`, 16 tests, all ran): the address finder with
  made-up adapters (range edges, other adapters with the range, a disconnected or internal adapter, `lanAddress`
  unchanged); the setting refused without an address and for a non-boolean; setting off with an address found: one
  door, `allowedHosts` unchanged, the code carries the home address; setting on: a second door on 127.0.0.2 (standing in
  for the Tailscale address) on the same port with the same certificate, a wrong pin refused, a phone paired at home keeps
  working, the gate on the second door (no pairing 401, password sign-in 404, the computer's own session 401, Host
  `evil.example` 403, its own Host 200), a pairing through the second door, a phone there refused on building; the
  firewall checked for both addresses; Tailscale going away (the second door closes, the home door stays, the view
  says so, the code falls back to home); access off and on while Tailscale is away (the home door starts); Tailscale
  back (same address and port, the phone comes back with its token); back to home only; access off closes both. The
  route list of the suite now includes `PUT /devices/reach` (404 there). Result: 16 of 16; with `firewall.test.ts`
  28 of 28.
- `server/core/devices/firewall.test.ts`: the page's choice, state and firewall texts for every state (no "controls").
- `server/core/cloud/cloud-sync.integration.test.ts` and `src/portal/personal/nav.test.ts` still pass (21 of 21).
- Type checks: no new errors (`tsconfig.app.json` clean; `tsconfig.server.json` only the known ones in
  `server/core/personal/contact.ts` and `src/portal/personal/PhonePage.tsx`).

## Not tested

- **No real Tailscale network.** No account may be created here and Tailscale was not installed; 127.0.0.2 stood in for
  the Tailscale address. The real adapter name on Windows, Android and macOS was taken from Tailscale's usual naming
  ("Tailscale", `tailscale0`), not observed.
- **The Windows network category of the Tailscale adapter is unknown.** The page has text for every firewall state
  (ok, blocked, missing, public, unknown), but which one a real install gives was not seen. If it is public, phones
  are not let in through Tailscale by design.
- **No real phone** was used, and no screen check (`scripts/exit-check`) was run or extended for the new UI components.
- If the home door's port is taken on the Tailscale address, a free port is used and not remembered; after a restart
  in that case, phones paired through Tailscale must be paired again.
