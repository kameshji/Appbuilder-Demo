# Installing Appbuilder Personal on Windows

For the people who use Appbuilder Personal. This text can go on the download page as it is. The texts of the terms and the privacy notice are written by a lawyer, not here.

## What you need

- Windows 10 or 11, 64-bit, about 1.5 GB of free space.
- An internet connection the first time (the licence is checked once), and then at least once a week.
- Your licence file, `personal-licence.json`. You get it when you sign up: open the link in the e-mail and choose **Download my licence file**.

## 1. Download and unpack

1. On the page from the e-mail, choose **Download Appbuilder Personal**. You get a ZIP file.
2. In your Downloads folder, right-click the ZIP file and choose **Extract All...**, then **Extract**.
3. Open the new folder and double-click **Appbuilder Personal.exe**.

## 2. "Windows protected your PC"

Appbuilder Personal is not signed with a code-signing certificate yet. Because of that, Windows shows a blue window the first time:

> **Windows protected your PC**
> Microsoft Defender SmartScreen prevented an unrecognised app from starting.

This is expected. To start it:

1. Choose **More info**.
2. Check that the app name is **Appbuilder Personal.exe** and the publisher is **Unknown publisher**.
3. Choose **Run anyway**.

Windows asks only once for this file. Download Appbuilder Personal only from the address in your sign-up e-mail. If Windows shows this window for a file from anywhere else, do not run it.

Some antivirus programs also ask about new, unsigned programs. Allow **Appbuilder Personal.exe** if you downloaded it from our page.

## 3. Install

Appbuilder Personal asks: **Install Appbuilder Personal for this Windows user?**

- **Install**: the program is copied to `C:\Users\<you>\AppData\Local\Programs\Appbuilder Personal`, with an entry in the Start menu and on the desktop. You do not need administrator rights. After it is installed you can delete the downloaded ZIP and its folder.
- **Run without installing**: it runs from the folder you unpacked, but it does not update itself.

## 4. Your licence

At the first start Appbuilder Personal shows **Activate Appbuilder Personal**:

1. Create your sign-in (name, e-mail, password). This account exists only on your computer.
2. Choose **Choose your licence file** and pick `personal-licence.json` (usually in your Downloads folder).

The licence is checked online once and then at least once a week. Your tables, files and automations stay on your computer.

After an upgrade you get a new licence file. Open **Settings > Edition > New licence file** and choose it.

## Updates

Appbuilder Personal checks for a new version twice a day. When there is one, a strip under the top bar says so.

- **What is new** opens **Settings > Updates** with what changed.
- **Download the update** downloads it and checks that it is ours and complete.
- **Restart and update** closes the program, installs the new version and opens it again.

Your data is not touched by an update. The version before stays on the computer until the next update.

Which updates you get depends on your edition. Super Hero gets updates for life. Hero gets updates for 2 years from purchase, and after that the version you have keeps working. Free gets each version a few days after the paid editions. Security fixes go to everybody at once.

## Removing it

Open **Settings > Apps > Installed apps** in Windows, find **Appbuilder Personal**, and choose **Uninstall**. The program is removed. Your data stays in `C:\Users\<you>\AppData\Roaming\Appbuilder Personal`. Delete that folder yourself if you want your data gone too.
