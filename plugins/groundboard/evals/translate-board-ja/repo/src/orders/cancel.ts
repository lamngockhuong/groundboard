import type { Db } from "../db";

export type OrderStatus = "pending" | "paid" | "shipped" | "cancelled";

/** POST /api/orders/:id/cancel */
export async function cancelOrder(db: Db, orderId: string, userId: string) {
  const order = await db.orders.findById(orderId);
  if (!order || order.userId !== userId) {
    throw new HttpError(404, "ORDER_NOT_FOUND");
  }
  if (order.status === "shipped") {
    throw new HttpError(409, "ORDER_ALREADY_SHIPPED");
  }
  if (order.status === "paid") {
    await db.refunds.insert({ orderId, amount: order.total });
  }
  await db.orders.update(orderId, { status: "cancelled" });
  return { status: "cancelled" };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
