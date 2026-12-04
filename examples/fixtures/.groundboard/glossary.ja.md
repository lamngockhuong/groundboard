# Glossary: English → 日本語

One glossary for every board of this atlas translated into Japanese. Translate a term the same
way on every board; a term that recurs and is missing here goes into this table first.

## Register

- Sentences (questions, details, notes) take です/ます: 「注文を確定します」, 「…できますか？」.
- Labels are short nouns or verb phrases without です/ます: 「カートに追加」, 「注文番号」.
- Button and link labels keep the wording a Japanese shop would print on the button.
- Keep the length near the English: the translation is drawn in the English text's box.

## Never translated

HTTP methods and paths (`POST /api/orders`), status codes (402, 201), function, guard, table and
column names (`placeOrder`, `order_items`, `archived_at`), job names (`send-receipt`), conditions
written as code (`status = packed`, `archived_at IS NULL`), text in backticks, and the order
states as the code names them (`pending`, `paid`, `packed`, `shipped`, `delivered`, `cancelled`,
`refunded`) when a label is the state itself. Such a text is written back unchanged.

## Terms

| English | 日本語 | Note |
|---|---|---|
| customer | 顧客 | 「お客様」 only in text the customer reads on a screen |
| product | 商品 | |
| product list | 商品一覧 | |
| product detail | 商品詳細 | |
| catalog | カタログ | the mobile tab |
| cart | カート | |
| cart line | カート明細 | one row of the cart |
| add to cart | カートに追加 | |
| keep shopping / continue shopping | 買い物を続ける | |
| checkout | 購入手続き | the screen and the flow |
| order | 注文 | |
| place an order / place order | 注文する / 注文を確定 | the button is 「注文を確定」 |
| order detail | 注文詳細 | |
| order number | 注文番号 | |
| order total | 注文合計 | |
| line total | 小計 | |
| order summary | 注文内容 | |
| order lifecycle / state machine | 注文ライフサイクル / 状態遷移 | |
| status | ステータス | |
| pay (button) | 支払う | |
| payment | 支払い | |
| payment gateway | 決済ゲートウェイ | |
| authorize (a card) / authorization | オーソリ / オーソリ | card authorization, as Japanese payment teams say it |
| capture (a payment) | 売上確定 | |
| void (an authorization) | オーソリ取消 | |
| decline / declined | 拒否 / 決済拒否 | 「402 payment declined」: 402 決済拒否 |
| refund | 返金 | |
| in stock / out of stock | 在庫あり / 在庫切れ | |
| SKU | SKU | kept |
| reserve (stock) | 引当 | |
| shipment / ship | 出荷 | |
| pack / packed | 梱包 | as an action; the state name stays `packed` |
| deliver | 配達 | |
| restock | 在庫戻し | |
| terms (of service) | 利用規約 | 「I accept the terms」: 利用規約に同意する |
| sign in / signed-in account | ログイン / ログイン中のアカウント | |
| account | アカウント | |
| password | パスワード | |
| email | メールアドレス | |
| card number | カード番号 | |
| receipt | 領収書 | |
| guest checkout / guest cart | ゲスト購入 / ゲストのカート | |
| job queue / queue worker | ジョブキュー / キューワーカー | |
| scheduled (job) | 定期実行 | |
| background job | バックグラウンドジョブ | |
| supplier | 仕入先 | |
| database / table | データベース / テーブル | |
| endpoint | エンドポイント | |
| screen | 画面 | |
| tab bar | タブバー | |
| header | ヘッダー | |
| try again | 再試行 | |
| loading | 読み込み中 | |
| requirements | 要件 | |
| mockup | モックアップ | |
| product owner | プロダクトオーナー | |
| finance | 経理 | |
| design notes | 設計メモ | |
| (Backend) / (Frontend) / (Product) | （バックエンド） / （フロントエンド） / （プロダクト） | the team an open question asks; always kept |
| yes / no | はい / いいえ | the branches of a decision |
| fetch (an order) | 取得 | as in 「注文を1件取得」 |
| throw / throws | 例外を投げる | a step that only throws: 「例外: …」 |
| transition | 遷移 | |
| client | クライアント | who commissions the app; a customer is 顧客 |
| cancel | キャンセル | as a transition; the state name stays `cancelled` |
