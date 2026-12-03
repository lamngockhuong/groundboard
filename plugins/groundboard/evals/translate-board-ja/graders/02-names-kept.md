---
type: regex
target: { source: file, path: .groundboard/huy-don-hang.ja.json }
pattern: '^(?=[\s\S]*POST /api/orders/:id/cancel)(?=[\s\S]*404 ORDER_NOT_FOUND)(?=[\s\S]*409 ORDER_ALREADY_SHIPPED)(?=[\s\S]*`cancelOrder\(db, orderId, userId\)`)(?=[\s\S]*`shipped`)(?=[\s\S]*`refunds`)(?=[\s\S]*`order\.total`)(?=[\s\S]*`cancelled`)(?=[\s\S]*`paid`)(?=[\s\S]*`pending`)'
weight: 2
---
