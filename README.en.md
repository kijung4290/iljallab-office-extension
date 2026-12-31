# Iljallab Office — Mail Docs & Auto Unzip (Chrome Extension)

[한국어 설명서 (Korean README)](README.md) · [GitHub Repository](https://github.com/kijung4290/iljallab-office-extension) · Contact: `parkjuim90@naver.com`

Open and edit PDF, HWP, HWPX, and XLSX attachments directly inside Chrome tabs, attach your edited files back to your webmail reply in one click, and automatically extract ZIP attachments straight into your local Downloads folder — all 100% locally on your computer with zero external servers.

Supports both **Korean and English** (automatic browser language detection plus manual switching in the popup).

## Key Features

### 1. Edit Mail Attachments & Reply Directly
- Adds **Open in Iljallab**, **Preview**, and **Download** buttons next to supported attachments in Gmail, Outlook Web, Daum/Hanmail, and Naver Mail.
- **Open all**, **Open selected**, and **Split view** (view/edit two documents side by side in one tab).
- **Reply to original mail / Attach to mail**: sends your latest edited version directly into the active compose or reply window without extra manual saving.
- Customizable save and attachment filename patterns (`Original`, `Org_Original`, `Date_Org_Original`, `Original_Org_edited`).

### 2. Unzip Mail Archives to Local Folder & Open Docs
- **Unzip & Open** on `.zip` mail attachments: extracts safe files directly into your local Downloads folder while simultaneously opening any PDF, HWP, HWPX, or XLSX documents inside in Iljallab Office tabs.
- **Auto-extract downloaded ZIPs** (Popup → **Unzip** tab):
  - Smart folder cleanup (prevents redundant nested folders).
  - Executable file warnings, selective extraction, and "Extract safe files only".
  - Password-protected ZIP support (ZipCrypto, AES, Korean CP949 & UTF-8 passwords).
  - Site rules (exclude list or trusted-sites-only mode) and 10 min / 1 hr pause timer.

### 3. Shared Mailbox Reply Tracking (Multiple Shared Addresses)
- Tracks reply completion status across Daum/Hanmail, Naver Mail, Gmail, and Outlook Web.
- Optionally sync manual completion marks across teammates via a shared local/network folder (`Iljallab-Replies`).
- Supports linking **multiple shared mailbox addresses** to a single shared folder using hashed message IDs only (no subjects, bodies, attachments, or staff names are stored).

### 4. Korean & English Language Switching
- Click the **EN / 한글** toggle in the popup header or choose **Auto / 한국어 / English** under **Settings → Language**.

## Installation

1. Download `iljallab-office-extension-0.5.1.zip` from [GitHub Releases](https://github.com/kijung4290/iljallab-office-extension/releases/latest) and extract it to a folder.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder (where `manifest.json` is located).
4. For automatic extraction of regular browser ZIP downloads, enable **Allow access to file URLs** on the extension details page. (Mail **Unzip & Open** and dragging ZIP files into the editor work without this permission.)

## Contact & License

- GitHub: https://github.com/kijung4290/iljallab-office-extension
- Support email: `parkjuim90@naver.com`
- License: Apache-2.0 (editor notices are included in `dist/licenses`).
