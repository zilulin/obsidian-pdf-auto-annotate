# PDF Auto Annotate

An Obsidian plugin that works with [Annotator](https://github.com/elizabethmcd/obsidian-annotator) (plugin id `obsidian-annotator`).

When you drop a PDF into your source folder (default: `原件`), it automatically creates an Annotator note in your reading folder (default: `阅读文件`) whose filename is the **paper's title** from the PDF — not the journal name.

```markdown
---
annotation-target: 原件/My Paper Title.pdf
---
```

The plugin UI is currently in Chinese.

## Features

- Automatically creates an Annotator markdown note when a PDF is added to the source folder.
- Names the note with the paper title:
  1. Uses the PDF metadata `Title` when it looks like a real paper title.
  2. Rejects metadata titles that are empty, generic, filename-like, or journal names (for example *Journal of Sound and Vibration*, *Engineering Analysis with Boundary Elements*, *Computer Methods in Applied Mechanics and Engineering*, *Computer Physics Communications*, etc.).
  3. Otherwise extracts the title from the first page layout by finding the largest-font text block, skipping journal banners, headers, DOI lines, authors, etc.
  4. Falls back to the PDF filename if no title can be read.
- Never creates duplicate notes for the same PDF (existing notes are detected via their `annotation-target` frontmatter).
- Handles filename collisions by appending ` (2)`, ` (3)`, ...
- Updates an existing note's `annotation-target` when the PDF is renamed.
- Optional startup backfill: scans the source folder and creates notes for PDFs that do not have one yet.
- Command palette command to backfill missing notes on demand.

## Requirements

- Obsidian 1.5.0 or newer.
- [Annotator](https://github.com/elizabethmcd/obsidian-annotator) (`obsidian-annotator`) enabled to actually render the notes as PDF annotations.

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
   - **原件文件夹 / Source folder**: the folder where you drop PDFs (default `原件`)
   - **阅读文件夹 / Reading folder**: where Annotator notes are created (default `阅读文件`)
2. Drop a PDF into the source folder (from Finder/Explorer or inside Obsidian).
3. A note named after the paper title is created in the reading folder. If **新建后打开笔记** is on, it opens in a new tab; Annotator's default annotation mode renders it immediately.

### Settings

- **原件文件夹**: source folder (vault-relative path)
- **阅读文件夹**: output folder (vault-relative path)
- **新建后打开笔记**: open the new note after it is created (default on)
- **生成后弹出提示**: show a notice on success/failure (default on)
- **启动时补全缺失的笔记**: backfill missing notes on Obsidian startup (default on)
- **立即补全 / 立即扫描**: scan the source folder and create notes for PDFs without one

### Commands

- `PDF Auto Annotate: 为原件文件夹中缺少笔记的 PDF 生成笔记` — backfill missing notes.

## How title extraction works

The extractor reads PDF metadata and the first page's text items (with font sizes and positions) using Obsidian's bundled PDF.js through `loadPdfJs()`. It groups text into line fragments, rejects headers/journal banners/authors, selects the largest-font title block, and joins its lines. It has been tested against Elsevier, Royal Society, older APS/JSV-style PDFs, and PDFs whose metadata title is missing or equals the journal name.

Limitations:

- Scanned/image-only PDFs have no text layer; the plugin will fall back to the PDF filename.
- Very unusual first-page layouts might produce an imperfect title; you can rename the note manually (the `annotation-target` frontmatter stays valid).
- Journal-name detection is heuristic. If you find a publisher/journal it misses, please open an issue with a sample layout.

## Development

The plugin is a single self-contained `main.js` (CommonJS) with no build step and no npm dependencies. It uses only Obsidian's public plugin API (`Plugin`, `PluginSettingTab`, `Setting`, `Notice`, `loadPdfJs`, `normalizePath`).

## License

MIT — see [LICENSE](LICENSE).
