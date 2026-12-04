# Translation glossary for the project site

The words of groundboard.ohnice.app in English, Vietnamese and Japanese. The home page
(`apps/site/src/content/docs/index.mdx` and its `vi/`, `ja/` copies) and the interface strings
(`apps/site/src/content/i18n/*.json`) use these renderings, and the `/docs/` pages will too.

A term the viewer also shows takes the viewer's wording (`apps/web/src/locales/vi.ts`, `ja.ts`), so
a reader meets the same word on the home page and in the editor. Shop terms in the hero board
follow the example atlas's Japanese glossary (`examples/fixtures/.groundboard/glossary.ja.md`).

When the English text of a page changes, change its Vietnamese and Japanese pages in the same pull
request. A term that recurs and is missing here goes into this table first.

## Kept as they are

Product and tool names: groundboard, Excalidraw, Claude Code, MCP, GitHub, Figma, Node.js, npm.
File names and extensions (`.board.json`, `.excalidraw`), commands and skill names
(`/groundboard:atlas`, `npx groundboard serve`), HTTP methods and paths (`POST /api/orders`),
table names (`orders`), file paths and the quoted code in the hero board, and URLs. The team name
in the hero board ("Frontend") stays in English, as on the example boards.

## Register

- Vietnamese addresses the reader as "bạn" and keeps sentences plain; no "quý vị".
- Japanese uses です/ます in sentences; headings, buttons and labels are short noun or verb
  phrases without them.

## Terms

| English | Tiếng Việt | 日本語 | Note |
|---|---|---|---|
| board | board | ボード | as in the viewer |
| screen atlas | screen atlas | 画面アトラス | the viewer's home title |
| atlas | atlas | アトラス | |
| editor (the hosted one) | trình chỉnh sửa | エディター | |
| viewer | trình xem | ビューアー | the local viewer of `groundboard serve` |
| AI assistant | trợ lý AI | AI アシスタント | |
| AI model | mô hình AI | AI モデル | |
| API key | khóa API | API キー | |
| codebase | mã nguồn | コードベース | |
| code | mã | コード | |
| repository | repository | リポジトリ | |
| plugin | plugin | プラグイン | |
| MCP client | client MCP | MCP クライアント | |
| claim | nhận định | 記述 | |
| cite / citation | dẫn / trích dẫn | 引用 | |
| quote (the quoted text) | trích dẫn | 引用 | |
| source | nguồn | 出典 | the viewer's sources panel |
| checked (against the file) | đối chiếu, đã kiểm tra | 照合 / 照合済み | |
| spec only | chỉ dựa trên đặc tả | 仕様のみ | viewer `grounding.spec` |
| unresolved | chưa rõ | 未解決 | viewer `sources.unresolved` |
| stale | lỗi thời | 古い | viewer `status.stale` |
| open question | câu hỏi mở | 未解決の質問 | |
| step | bước | ステップ | |
| flow | luồng | フロー | |
| screen | màn hình | 画面 | |
| endpoint | endpoint | エンドポイント | |
| table (database) | bảng | テーブル | |
| background job | tác vụ chạy nền | バックグラウンドジョブ | |
| export | xuất | エクスポート | |
| publish (a private link) | đăng | 公開 | |
| static site | trang web tĩnh | 静的サイト | |
| private link | liên kết riêng tư | 非公開リンク | |
| open source | mã nguồn mở | オープンソース | |
| Get started | Bắt đầu | はじめる | header link and section |
| Open the editor | Mở trình chỉnh sửa | エディターを開く | button |
| customer | khách hàng | 顧客 | |
| Pay (the button) | Thanh toán | 支払う | |
| place order | đặt hàng | 注文を確定 | |
| terms (of service) | điều khoản | 利用規約 | |
| (card) authorized | (thẻ) đã được duyệt | オーソリ済み | |
| declined | bị từ chối | 決済拒否 | |
| receipt | biên nhận | レシート | |
