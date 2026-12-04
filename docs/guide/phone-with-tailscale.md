# Using your phone away from home with Tailscale

For people who use PA Studio and already use Tailscale, or want to. With Tailscale your phone reaches PA Studio on your
computer from anywhere, just as it does on your home Wi-Fi.

## Before you start

Tailscale is a separate product from another company. We are not part of Tailscale and are not paid by it. Tailscale has
its own terms and prices: check them on its website before you use it. You install Tailscale and sign in to it yourself.
PA Studio does not install it, does not sign you in, and sends nothing to Tailscale. It only finds out whether your
computer has a Tailscale address.

You need:

- PA Studio on your computer, with the Android app on your phone ([installing the app](../install/android.md)).
- Tailscale installed on your computer **and** on your phone.
- Both signed in to the **same** Tailscale account, and switched on.

## Set it up

1. Install Tailscale on your computer and sign in.
2. Install Tailscale on your phone and sign in with the same account. Switch it on.
3. On your computer, open **Phone** in PA Studio and switch on **Let paired phones connect**.
4. Under **Phones reach this computer over**, choose **Home Wi-Fi and Tailscale**.
   You only see this choice while Tailscale is connected on your computer.
5. Choose **Add a phone**. The code now carries your computer's Tailscale address, and says so under the code.
6. In the phone app choose **Scan the QR code** and point it at the code. Confirm the phone on the computer.

## What to expect

- A phone you pair this way uses your computer's Tailscale address. It needs Tailscale switched on whenever you use
  PA Studio, **also at home**.
- A phone you paired at home before keeps its home address. It still works at home. To use it through Tailscale, remove
  it on the **Phone** page and add it again.
- When Tailscale is not connected on your computer, the **Phone** page says so. Phones paired through Tailscale cannot
  reach the computer until Tailscale is back. Phones paired at home still can.
- If you choose **Home Wi-Fi** again, phones paired through Tailscale stop connecting. Phones paired at home keep working.
- Your computer must be on, and PA Studio running, for the phone to reach it. This is the same at home.

## What it protects, and what it does not

- Only phones you paired get in. A phone is let in only with the token it got when you confirmed it on your computer.
- Everything between phone and computer is encrypted by PA Studio, with the certificate your phone learned when you
  paired it. This is the same as at home. Tailscale adds its own encryption on top.
- Everybody in your Tailscale network can reach your computer's Tailscale address and see that PA Studio answers there.
  They cannot get in without pairing. If you share your Tailscale network with other people, keep that in mind.
- Keep your Tailscale account safe. Whoever controls it decides which devices are in your Tailscale network.
- How Tailscale handles your connection is set by Tailscale's own terms, not ours.

## When it does not connect

- **The choice is not on the Phone page.** Tailscale is not connected on your computer. Open Tailscale, sign in, and
  open the **Phone** page again.
- **The page says Tailscale is not connected on this computer now.** Open Tailscale on your computer and switch it on.
  PA Studio looks again every half minute.
- **The phone cannot reach the computer.** Check that Tailscale is switched on, on the phone, and signed in to the same
  account as your computer. Android runs one VPN app at a time: if another VPN app is on, Tailscale may be off.
- **The Phone page talks about Windows Firewall.** Follow what it says. If it says Windows treats the Tailscale network
  as public: PA Studio never opens a public network. Phones can come in through Tailscale only if Windows treats that
  network as private. That is your choice. On a private network, other devices in your Tailscale network can also see
  what this computer shares.
- **A phone paired at home does not work away from home.** It still uses your home address. Remove it and add it again
  while **Home Wi-Fi and Tailscale** is chosen.
- **A phone paired through Tailscale does not work at home.** Switch Tailscale on, on the phone.
- **It worked before and stopped after a restart.** Your computer may have had to use another port. Remove the phone and
  add it again.

Still stuck? Write to us from **Help** in PA Studio.
