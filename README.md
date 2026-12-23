# PDF Auto Annotate

An Obsidian plugin that works with [Annotator](https://github.com/elizabethmcd/obsidian-annotator) (`obsidian-annotator`).

- When you drop a PDF into your source folder (default: `原件`), it automatically creates an Annotator note in your reading folder (default: `阅读文件`) named after the **paper's title** from the PDF — not the journal name.
- It can also import PDFs from any local folder with duplicate checks and create reading notes for the new ones.

> **Note (v2.0.0):** Feishu Drive sync has been split into a separate plugin:
> [Feishu Drive Sync](https://github.com/zilulin/obsidian-feishu-drive-sync).

```markdown
---
annotation-target: 原件/My Paper.pdf
---
```

The plugin UI is in Chinese.

## Features

### Automatic Annotator notes

- Creates an Annotator markdown note when a PDF is added to the source folder.
- Names the note with the paper title:
  1. Uses PDF metadata `Title` when it looks like a real paper title.
  2. Rejects metadata titles that are empty, generic, filename-like, or journal names (for example *Journal of Sound and Vibration*, *Engineering Analysis with Boundary Elements*, *Computer Methods in Applied Mechanics and Engineering*, *Computer Physics Communications*, etc.).
  3. Otherwise extracts the title from the first page layout by finding the largest-font text block, skipping journal banners, headers, DOI lines, authors, etc.
  4. Falls back to the PDF filename if no title can be read.
- Detects existing notes by their `annotation-target` or `pdf-source` frontmatter, so it never creates duplicates for the same PDF.
- Handles filename collisions with ` (2)`, ` (3)`, ...
- Updates a note's `annotation-target` when the PDF is renamed.
- Optional startup backfill and a command palette command to backfill missing notes.

### Import papers from a local folder

- Settings button **从本地文件夹导入论文 → 选择文件夹并导入** (or command palette: `PDF Auto Annotate: 从本地文件夹批量导入论文`).
- Recursively reads all PDFs from the selected local folder.
- Checks duplicates against `原件` by **PDF content SHA-256 hash** and normalized **paper title**.
- Non-duplicate PDFs are copied into `原件` (preserving relative subfolders) with unique names if needed, and an Annotator note is created in `阅读文件`.
- Duplicates and PDFs already in `原件` are skipped; a summary notice reports imported / notes / skipped counts.

## Requirements

- Obsidian 1.5.0 or newer.
- [Annotator](https://github.com/elizabethmcd/obsidian-annotator) (`obsidian-annotator`) enabled to render the notes as PDF annotations.

## Installation (manual)

1. Download or clone this repository.
2. Copy `main.js`, `manifest.json`, and (optionally) `versions.json` into:

   ```text
   <your-vault>/.obsidian/plugins/pdf-auto-annotate/
   ```

3. Restart Obsidian or in **Settings → Community plugins** click the refresh icon.
4. Enable **PDF Auto Annotate**.

## Settings

- **原件文件夹**: source folder (vault-relative path)
- **阅读文件夹**: output folder (vault-relative path)
- **新建后打开笔记**: open the new note after creation
- **生成后弹出提示**: show notices on success/failure
- **启动时补全缺失的笔记**: backfill missing notes on startup
- **立即补全 / 立即扫描**: scan the source folder and create notes for PDFs without one
- **从本地文件夹导入论文**: pick a local folder and import its PDFs with duplicate checks

## How title extraction works

The extractor reads PDF metadata and the first page's text items (with font sizes and positions) using Obsidian's bundled PDF.js through `loadPdfJs()`. It groups text into line fragments, rejects headers/journal banners/authors, selects the largest-font title block, and joins its lines. It has been tested against Elsevier, Royal Society, older APS/JSV-style PDFs, and PDFs whose metadata title is missing or equals the journal name.

## Development

The plugin is a single self-contained `main.js` (CommonJS) with no build step and no npm dependencies.

## License

MIT — see [LICENSE](LICENSE).
