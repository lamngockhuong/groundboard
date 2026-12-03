---
type: llm
focus: { source: file, path: .groundboard/huy-don-hang.ja.json }
weight: 1
---

This is a Japanese translation of a Vietnamese board. The team's approved glossary maps: đơn hàng → 注文, huỷ → キャンセル, khách → 顧客, hoàn tiền → 返金, đã thanh toán → 支払済み, đã giao → 発送済み, trả hàng → 返品, phí huỷ → キャンセル料, bộ phận kinh doanh → 営業部門, người dùng đang đăng nhập → ログイン中のユーザー. Sentences use です/ます.
PASS if, wherever a text speaks of one of these, it uses the glossary's Japanese term (inflected or combined as Japanese needs, e.g. 注文をキャンセル), and full sentences are in です/ます.
FAIL if any text uses a different word for one of these terms (for example 取消 for キャンセル, 払い戻し for 返金, お客様 for 顧客), or mixes plain and polite sentence endings.
