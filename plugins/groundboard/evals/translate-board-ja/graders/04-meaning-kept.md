---
type: llm
focus: { source: file, path: .groundboard/huy-don-hang.ja.json }
weight: 2
---

This is a Japanese translation of a Vietnamese board, keyed by text. The Vietnamese texts, by key:

- board.title: Huỷ đơn hàng (Cancel an order)
- board.question: Khi khách bấm huỷ, đơn hàng nào được huỷ và khi nào được hoàn tiền? (When the customer presses cancel, which orders are cancelled and when are they refunded?)
- nodes.kiem-tra-chu.label: Đơn hàng có thuộc về khách này không? (Does the order belong to this customer?)
- nodes.khong-tim-thay.detail: Không nói đơn hàng có tồn tại hay không, để không lộ đơn của người khác. (Does not say whether the order exists, so as not to reveal other people's orders.)
- nodes.tu-choi.detail: Đơn đã giao thì không huỷ được nữa; khách phải yêu cầu trả hàng. (A shipped order can no longer be cancelled; the customer must ask for a return.)
- nodes.phi-huy.label: Có thu phí huỷ với đơn đã thanh toán không? (bộ phận kinh doanh quyết định) (Is a cancellation fee charged on a paid order? (the sales department decides))
- edges.e2.label / e3.label: không / có (no / yes)

Read each `text` under these keys.
PASS if each says what its Vietnamese text says, no more and no less: the questions are still questions, the last one still names the sales department as who decides, the 404 detail still gives the reason (not revealing other people's orders), and nothing is softened or explained further.
FAIL if any of these is missing, turned into a statement, drops or adds a fact, or names a different decider.
