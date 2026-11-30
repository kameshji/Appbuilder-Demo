# Installing PA Studio without security warnings

Written 30 Nov 2026. Prices and rules move: check each provider's own page before paying. The owner buys every
certificate and account and holds every key; nothing here needs Claude to touch them.

## Where we are

- **Windows**: an unsigned ZIP. The first start shows SmartScreen's "Windows protected your PC" (Unknown publisher),
  then the program offers to install itself per user (`desktop/install.mjs`). Updates are checked by our own Ed25519
  signature (`latest.json`), not by Windows.
- **Android**: an APK signed with the owner's key, downloaded from our host. Android asks to allow the browser as a
  source, and Play Protect may ask to scan an app it has not seen.

## What causes each warning

| Warning | Cause | What removes it |
|---|---|---|
| SmartScreen "Windows protected your PC" | the file has no reputation (unsigned, or signed by a certificate with little history) | a signature from a trusted certificate **and** reputation, or the Microsoft Store |
| "Unknown publisher" in the UAC/SmartScreen box | no Authenticode signature | any trusted code-signing certificate |
| Defender / antivirus quarantine | heuristics (unsigned, new, downloads and runs scripts) | signing, and submitting false positives to Microsoft |
| "Mark of the Web" on files from the ZIP | Windows marks downloaded files | a signed installer, or the PowerShell install (no browser download, so no mark) |
| Android "Install unknown apps" | the APK does not come from a store | Google Play |
| Play Protect "app scan recommended" / block | Google has not seen the app or the developer | Google Play, or (from 2026/27) a verified developer identity |

## Windows: signing options

Since 2024 EV certificates **no longer skip** SmartScreen; every new certificate (OV or EV) builds reputation from
downloads over weeks. Since 1 Mar 2026 a certificate is valid at most 460 days, and the private key must sit on a
hardware token or a cloud HSM. Reputation sticks to the certificate's identity, so renewing with the same name and
provider helps.

| Option | Cost (approx.) | Fits PA Studio? |
|---|---|---|
| **Microsoft Store (MSIX)** | free account (individuals and companies, since 2025/26); Microsoft signs the package | yes: no SmartScreen, no unknown publisher; Store updates instead of ours (see below) |
| **Azure Artifact Signing** (was Trusted Signing) | US$9.99 a month (5,000 signatures) | **no for now**: individuals only in the USA/Canada; organisations in a short list of countries that does not clearly include India |
| **OV certificate** (Certum, SSL.com, Sectigo resellers) | about €100–€400 a year; Certum Standard in the cloud (SimplySign) is the cheapest | yes, as an individual or a business; needs ID checks; warnings fade as downloads build reputation |
| **EV certificate** | about €250–€600 a year | no gain over OV for SmartScreen now; needs a registered company |
| **Certum Open Source** / **SignPath Foundation** | €25–€70 / free | **no**: only for non-commercial open-source projects; PA Studio is sold |

### Reputation building

- Sign every exe and DLL we ship (PA Studio.exe, the PostgreSQL programs, the Setup.exe) and the installer, always
  with the same certificate.
- Keep one download address on our own domain over https; do not rename the file every release more than needed.
- Expect warnings to fade after some hundreds of clean installs over a few weeks; Microsoft gives no number.
- Submit each new release to Microsoft's malware analysis as a **software developer**
  (https://www.microsoft.com/wdsi/filesubmission). It clears Defender false positives; it does not grant SmartScreen
  reputation by itself, but it helps when a file was wrongly flagged.

### The Microsoft Store route (free)

The Store signs an MSIX and installs it with no SmartScreen and no unknown publisher. The costs are on our side:

- an MSIX installs to a read-only folder: our folder-swap updater (`desktop/install.mjs`) cannot run there; the Store
  updates the app. Edition rules (Hero updates for 2 years, Free a few days later) would need a check inside the app
  instead of withholding the download.
- the Store reviews each release (up to 3 working days); our own "security fix to everybody at once" is slower.
- payments stay ours (the licence file); the Store allows apps that sell outside the Store when it is a free listing
  ("Free" with an in-app activation) — read the Store policies on this before choosing it.
- PostgreSQL inside an MSIX works, but needs testing (data under the package's virtualised AppData).

A Win32 Setup.exe can also be listed in the Store, but then the Setup.exe must be signed by us with a trusted
certificate, so it does not save buying one.

## Windows: how people install

Built now (no purchase needed):

1. **One-line PowerShell install** — `scripts/personal/install.ps1`, served at
   `https://cloud.pothipath.com/updates/personal/install.ps1`:

   ```powershell
   irm https://cloud.pothipath.com/updates/personal/install.ps1 | iex
   ```

   It downloads `latest.json`, checks its Ed25519 signature against the release keys written into the script, downloads
   the ZIP, checks size and SHA-256, unpacks it into `%LOCALAPPDATA%\Programs\Appbuilder Personal\app` (the previous
   one to `app.previous`), makes the Start menu and desktop shortcuts, writes the entry in Installed apps (uninstall
   runs `PA Studio.exe --uninstall`, as now) and starts PA Studio. No administrator rights. Because PowerShell, not a
   browser, downloads the files, they carry no Mark of the Web, so SmartScreen does not stop the unsigned exe.
   Limits: some people (and some antivirus) distrust `irm | iex`; corporate PCs may block scripts. The script itself
   is trusted only through https to our host.
2. **Setup.exe with Inno Setup** — `scripts/personal/installer.mjs` writes an Inno Setup script for a release folder
   and builds `pa-studio-<version>-setup.exe` when Inno Setup 6 (free) is installed. Per user, no administrator rights,
   the same folders, shortcuts and Installed-apps entry as the program's own install, so our updater keeps working.
   With `--sign "<signtool command>"` it signs the Setup.exe and its uninstaller once there is a certificate.

### Installer tools compared

| Tool | Licence | Per-user, no admin | Fits our updater | Notes |
|---|---|---|---|---|
| **Inno Setup 6** | free | yes (`PrivilegesRequired=lowest`) | yes: plain files in our folder | one small script, signs with any signtool command; **chosen** |
| NSIS | free | yes | yes | more scripting for the same result |
| WiX 4/5 (MSI) | free | per-user MSI is awkward | MSI repair can fight the folder swap | good for companies that deploy MSI |
| MSIX | free | yes | no (read-only folder; updates by Store or App Installer) | needs a trusted signature outside the Store |
| electron-builder | free | yes (NSIS/Squirrel) | would replace our signed updater with its own | large change to the build; no gain |

Unsigned, a Setup.exe still meets SmartScreen; it becomes the main route once it is signed.

## Android

| Option | Cost | Effect |
|---|---|---|
| **Google Play (production)** | US$25 once, ID check; new personal accounts must run a closed test with 12 testers for 14 days first | no unknown-sources step, no Play Protect warning; Play updates the app |
| Play Console **internal testing** | same account | installs from Play for up to 100 named testers: good for trying, not for selling |
| **Developer verification** (Android Developer Console) | free (limited, few devices) or US$25 (full distribution) | from 30 Sep 2026 in Brazil, Indonesia, Singapore and Thailand, globally in 2027: apps outside Play from **unverified** developers need a long "advanced flow" on the phone (developer options, a one-day wait). Registering our package name and signing key keeps the plain sideload working |
| Play Protect appeal | free | when Play Protect blocks or warns wrongly: https://developers.google.com/android/play-protect/warning-dev-guidance |

Play and our own APK can live together only if both use the **same signing key** (Play App Signing with our upload
key as the app key, or we sign the sideload APK with the Play key); otherwise a phone cannot update from one to the
other. The phone app's own updater (from our host) is not allowed for an app installed from Play: a Play build must
leave updates to Play (a build flag).

## Recommendation

1. **Now, free**: use the one-line PowerShell install as the main Windows instruction on the download page; keep the ZIP
   as the fallback. Register the Android developer identity and the package `com.appbuilder.personal.phone` with its
   signing key before verification reaches India (2027).
2. **Next, about €100–€200 a year**: buy an **OV code-signing certificate** (Certum Standard in the cloud is the cheapest
   that fits a sold program; buy in the name the customers see, "Pothipath Studio" if it is a registered business).
   Sign PA Studio.exe, the PostgreSQL programs and the Inno Setup Setup.exe; make Setup.exe the main download.
3. **Then, US$25 once**: publish the phone app on Google Play (closed test of 14 days first). Keep the APK on our host
   for people without Play.
4. **Later, if Windows warnings still cost sales**: try the Microsoft Store (free) as a second channel; it needs the
   updater and edition changes above. Re-check Azure Artifact Signing yearly: if it opens to India at US$120 a year, it
   is cheaper than an OV certificate and its reputation builds the same way.

## What the owner must do himself

- Windows certificate: choose the provider, pass the identity check, keep the token or cloud signing account and its
  PIN. Then give the build a signtool command (for example the SimplySign or SSL.com eSigner command) through
  `--sign` of `scripts/personal/installer.mjs`; the certificate never goes into the repository.
- Install Inno Setup 6 (https://jrsoftware.org/isinfo.php) on the release PC to build Setup.exe.
- Upload `install.ps1` with each release: `scripts/personal/release.mjs --publish` now uploads it next to `latest.json`.
- Microsoft malware submission for each release (signed in with his Microsoft account).
- Google Play developer account (US$25, ID), and/or the Android developer verification registration; keep the upload
  key and keystore passwords.
- Microsoft Store account (free, ID and selfie) if he chooses that channel.
