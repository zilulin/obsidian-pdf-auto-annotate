# PDF Auto Annotate

An Obsidian plugin that works with [Annotator](https://github.com/elizabethmcd/obsidian-annotator) (`obsidian-annotator`).

- When you drop a PDF into your source folder (default: `原件`), it automatically creates an Annotator note in your reading folder (default: `阅读文件`) named after the **paper's title** from the PDF — not the journal name.
- It can also **sync your PDFs and Markdown notes with a Feishu (Lark) Drive folder** in both directions.

```markdown
---
annotation-target: 原件/My Paper.pdf
---
```

The plugin UI is in Chinese. It is desktop-only because the Feishu OAuth flow uses a local loopback callback server.

## Features

### Automatic Annotator notes

- Creates an Annotator markdown note when a PDF is added to the source folder.
- Names the note with the paper title:
  1. Uses PDF metadata `Title` when it looks like a real paper title.
  2. Rejects metadata titles that are empty, generic, filename-like, or journal names (for example *Journal of Sound and Vibration*, *Engineering Analysis with Boundary Elements*, *Computer Methods in Applied Mechanics and Engineering*, *Computer Physics Communications*, etc.).
  3. Otherwise extracts the title from the first page layout by finding the largest-font text block, skipping journal banners, headers, DOI lines, authors, etc.
  4. Falls back to the PDF filename if no title can be read.
- Detects existing notes by their `annotation-target` frontmatter, so it never creates duplicates for the same PDF.
- Handles filename collisions with ` (2)`, ` (3)`, ...
- Updates a note's `annotation-target` when the PDF is renamed.
- Optional startup backfill and a command palette command to backfill missing notes.

### Import papers from a local folder

- Settings button **从本地文件夹导入论文 → 选择文件夹并导入** (or command palette: `PDF Auto Annotate: 从本地文件夹批量导入论文`).
- Recursively reads all PDFs from the selected local folder.
- Checks duplicates against `原件` by **PDF content SHA-256 hash** and normalized **paper title** (title extraction uses the same metadata/first-page logic).
- Non-duplicate PDFs are copied into `原件` (preserving relative subfolders) with unique names if needed, and an Annotator note is created in `阅读文件`.
- Duplicates and PDFs already in `原件` are skipped; a summary notice reports imported / notes / skipped counts.

### Feishu Drive sync

- Upload local PDFs (`原件文件夹`) and Markdown reading notes (`阅读文件夹`) to a chosen Feishu Drive folder.
- **Folder structure mirroring (default on):** inside the target Feishu folder the plugin creates `原件/` and `阅读文件/` subfolders (using the local folder basenames) and mirrors the complete nested folder structure, including empty folders. It can be turned off with the **保留文件夹结构** toggle to upload everything flat into the target root folder instead.
- Download PDFs and Markdown files from that Feishu folder into the local folders:
  - A downloaded PDF triggers the automatic Annotator note feature, just like a manually added PDF.
- Sync directions: **both**, **upload only**, or **download only**.
- Two-way sync keeps a local sync state per file, compares modification times, and lets the newer side win.
- Renames are propagated when the sync state can identify the file (local rename → remote rename via Feishu Drive API; remote rename → local rename by matching file token).
- Never deletes any file during normal sync. A deleted local file is not resurrected by two-way sync; use **download only** if you want to restore it from Feishu.
- A separate **清理文件夹下的所有文件** command/settings button deletes **all files** recursively under the target Feishu folder (including files inside `原件/` and `阅读文件/`). Folders themselves are kept, local files are not touched, and it asks for confirmation in a modal listing the files first. After cleanup the sync state is cleared, so the next sync re-uploads local files.
- Files larger than 20 MB are uploaded with Feishu's multipart upload API; smaller files use `upload_all`.
- Manual sync via settings buttons or command palette:
  - `PDF Auto Annotate: 同步飞书云文档`
  - `PDF Auto Annotate: 上传本地论文到飞书云文档`
  - `PDF Auto Annotate: 从飞书云文档下载论文`

## Requirements

- Obsidian 1.5.0 or newer (desktop).
- [Annotator](https://github.com/elizabethmcd/obsidian-annotator) (`obsidian-annotator`) enabled to render the notes as PDF annotations.
- For Feishu sync: a Feishu custom app with the permissions listed below.

## Installation (manual)

1. Download or clone this repository.
2. Copy `main.js`, `manifest.json`, and (optionally) `versions.json` into:

   ```text
   <your-vault>/.obsidian/plugins/pdf-auto-annotate/
   ```

3. Restart Obsidian or in **Settings → Community plugins** click the refresh icon.
4. Enable **PDF Auto Annotate**.

## Usage

1. Open plugin settings and set:
   - **原件文件夹 / Source folder**: where you drop PDFs (default `原件`)
   - **阅读文件夹 / Reading folder**: where Annotator notes are created (default `阅读文件`)
2. Drop a PDF into the source folder (from Finder/Explorer or inside Obsidian).
3. A note named after the paper title is created in the reading folder. If **新建后打开笔记** is on, it opens in a new tab; Annotator's default annotation mode renders it immediately.

### Settings

- **原件文件夹**: source folder (vault-relative path)
- **阅读文件夹**: output folder (vault-relative path)
- **新建后打开笔记**: open the new note after creation (default on)
- **生成后弹出提示**: show notices on success/failure (default on)
- **启动时补全缺失的笔记**: backfill missing notes on startup (default on)
- **立即补全 / 立即扫描**: scan the source folder and create notes for PDFs without one

## Feishu sync setup

The plugin signs in as **you** using Feishu OAuth (`user_access_token`), so it uses your own permission to a Feishu Drive folder you can edit. The folder, the app, and the account used for browser authorization must all belong to the same Feishu account/organization (a folder in a personal `my.feishu.cn` account may not be accessible through the Open API; use a team/organization account's `云空间 → 我的空间` folder if you hit 1061004).

### 1. Create a Feishu custom app

1. Go to [Feishu Open Platform](https://open.feishu.cn/app) and create a **Custom App** (自建应用).
2. Under **Credentials & Basic Info** (凭证与基础信息), copy the **App ID** and **App Secret**.
3. Under **Permissions & Scopes** (权限管理), enable these **user-identity** (用户身份) permissions:

| Scope | 飞书后台权限名称 | Identity | Used for |
|---|---|---|---|
| `drive:drive:readonly` | 查看、评论和下载云空间中所有文件 | 用户身份 | List the target folder contents and download PDF/Markdown files |
| `drive:file:upload` | 上传文件 | 用户身份 | Upload new files, overwrite files, rename files, and multipart upload for files > 20 MB |
| `drive:file:download` | 下载云空间下的文件 | 用户身份 | Download files (requested by the plugin's authorization URL; `drive:drive:readonly` also covers downloading, but keep both enabled so the OAuth scope request matches the app) |
| `space:folder:create` | 创建云空间文件夹 | 用户身份 | Create the mirrored `原件/` and `阅读文件/` folders and subfolders in the target Feishu folder |
| `space:document:delete` | 删除云空间文件夹和云文档 | 用户身份 | Only needed for the optional **清理文件夹下的所有文件** command (deletes all files under the target Feishu folder; normal sync never deletes) |
| `offline_access` | 离线访问（刷新用户授权） | 用户身份 | Get a refresh token so the plugin can refresh `user_access_token` without asking you to log in every 2 hours |

Not needed: `drive:drive` (full read/write), `drive:drive.metadata:readonly` (not enough for folder listing), `space:document:retrieve` (an alternative to `drive:drive:readonly`, not needed if you enable the latter), wiki permissions, bot/robot capability, or any tenant/app-identity scopes such as `tenant:tenant:readonly`.

> After adding or changing permissions, you must create and publish a new app version. Then click **断开连接** and **连接飞书** again in the plugin settings: existing tokens do not gain new scopes automatically.

4. Under **Security Settings** (安全设置) → **Redirect URLs** (重定向 URL), add exactly:

   ```text
   http://127.0.0.1:17890/callback
   ```

   If you use a different port in the plugin's "本地回调地址" setting, add that exact URL instead.
5. Publish a new app version after changing permissions (approval by the organization admin may be required).

### 2. Configure the plugin

1. In the plugin settings, fill in **飞书 App ID**, **飞书 App Secret**, and **本地回调地址**.
2. Paste the target Feishu folder URL into **飞书云文档文件夹**:

   ```text
   https://xxx.feishu.cn/drive/folder/fldcn...
   ```

   (A raw folder token starting with `fld...` also works.)
3. Click **连接飞书**. Your browser opens the Feishu authorization page; after you approve, it redirects to the local callback and the plugin stores the access/refresh tokens.
4. Optionally toggle **同步 PDF 原件** / **同步阅读笔记**, choose **同步方向**, and click **立即同步**.

### Sync behavior

- With **保留文件夹结构** on (default), the plugin mirrors the local folder trees recursively: `原件/...` (PDFs) and `阅读文件/...` (Markdown notes) are created under the target Feishu folder, including subfolders and empty folders. Only PDF files under `原件` and `.md` files under `阅读文件` are synced; other local file types and Feishu online documents (docx/sheets/bitable/...) are ignored. Unrelated remote top-level folders/files are left untouched.
- With **保留文件夹结构** off, only the direct files of `原件` and `阅读文件` are synced flat into the target root folder (legacy v1.1 behavior, no subfolders).
- Previously uploaded flat files in the target root are not deleted or moved when switching to folder mirroring. Run **清理文件夹下的所有文件** (settings button or command palette: `PDF Auto Annotate: 清理飞书目标文件夹下的所有文件`) to delete all files recursively under the target folder, then run a sync again to re-upload the local files into the mirrored folder structure. The cleanup command requires the `space:document:delete` permission and shows a confirmation dialog listing the files first; folders themselves are kept and local files are not touched.
- Upload overwrite uses the existing `file_token` field of Feishu's `upload_all` (or `upload_prepare` for >20 MB files). This field is supported by current Feishu Drive backends; if your tenant reports the overwrite protocol as unsupported, the sync report will show the failed item.
- Deletions are never propagated.
- Sync is manual (button or command palette); you can assign a hotkey to the command in Obsidian's Hotkeys settings.
- Tokens and App Secret are stored in plain text in `<vault>/.obsidian/plugins/pdf-auto-annotate/data.json`. Keep that file private (it is in `.gitignore` of this repository) and be careful if your vault is synced to shared devices. Revoke access by disconnecting in the plugin and/or deleting the app in Feishu.
- Feishu requires re-authorization after 365 days even with a refresh token.
- If the plugin refreshes an access token while syncing and `refresh_token` is returned, the new refresh token replaces the old one.

## How title extraction works

The extractor reads PDF metadata and the first page's text items (with font sizes and positions) using Obsidian's bundled PDF.js through `loadPdfJs()`. It groups text into line fragments, rejects headers/journal banners/authors, selects the largest-font title block, and joins its lines. It has been tested against Elsevier, Royal Society, older APS/JSV-style PDFs, and PDFs whose metadata title is missing or equals the journal name.

Limitations:

- Scanned/image-only PDFs have no text layer; the plugin will fall back to the PDF filename.
- Very unusual first-page layouts might produce an imperfect title; you can rename the note manually (the `annotation-target` frontmatter stays valid).
- Journal-name detection is heuristic. If you find a publisher/journal it misses, please open an issue with a sample layout.

## Development

The plugin is a single self-contained `main.js` (CommonJS) with no build step and no npm dependencies. It uses Obsidian's public plugin API (`Plugin`, `PluginSettingTab`, `Setting`, `Notice`, `loadPdfJs`, `normalizePath`, `requestUrl`) plus Node's built-in `http` for the OAuth loopback callback. Feishu API calls are made with Obsidian's `requestUrl` to avoid CORS issues.

## License

MIT — see [LICENSE](LICENSE).
