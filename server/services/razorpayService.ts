import crypto from 'crypto';
import Razorpay from 'razorpay';
import { SERVER_CONFIG } from '../config';
import { verifyRazorpayPaymentSignature } from '../utils/security';

let razorpayInstance: Razorpay | null = null;

function getRazorpayClient(): Razorpay | null {
  if (
    SERVER_CONFIG.razorpayMode !== 'live' ||
    !SERVER_CONFIG.razorpayKeyId ||
    !SERVER_CONFIG.razorpayKeySecret
  ) {
    return null;
  }
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: SERVER_CONFIG.razorpayKeyId,
      key_secret: SERVER_CONFIG.razorpayKeySecret,
    });
  }
  return razorpayInstance;
}

export async function createPaymentOrder(
  amountInPaise: number,
  receiptId: string
): Promise<{
  id: string;
  amount: number;
  currency: string;
  keyId: string | null;
  sandbox: boolean;
}> {
  const client = getRazorpayClient();
  if (!client) {
    return {
      id: `order_sandbox_${crypto.randomBytes(6).toString('hex')}`,
      amount: amountInPaise,
      currency: 'INR',
      keyId: null,
      sandbox: true,
    };
  }
  const order = await client.orders.create({
    amount: amountInPaise,
    currency: 'INR',
    receipt: receiptId.slice(0, 40),
  });
  return {
    id: order.id,
    amount: Number(order.amount),
    currency: order.currency,
    keyId: SERVER_CONFIG.razorpayKeyId,
    sandbox: false,
  };
}

export async function verifyLiveRazorpayPayment(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  expectedAmountInPaise: number;
}): Promise<{ ok: boolean; status?: 'captured' | 'authorized'; method?: string; reason?: string }> {
  const client = getRazorpayClient();
  if (!client || !SERVER_CONFIG.razorpayKeySecret) {
    return { ok: false, reason: 'Live Razorpay is not configured on the server.' };
  }

  const sigValid = verifyRazorpayPaymentSignature(
    params.orderId,
    params.paymentId,
    params.signature,
    SERVER_CONFIG.razorpayKeySecret
  );
  if (!sigValid) {
    return { ok: false, reason: 'Invalid Razorpay payment signature.' };
  }

  const payment = await client.payments.fetch(params.paymentId);
  if (!payment) {
    return { ok: false, reason: 'Payment could not be retrieved from Razorpay.' };
  }
  if (payment.order_id !== params.orderId) {
    return { ok: false, reason: 'Payment order ID mismatch.' };
  }
  if (Number(payment.amount) !== params.expectedAmountInPaise) {
    return { ok: false, reason: 'Payment amount mismatch.' };
  }
  if (payment.currency !== 'INR') {
    return { ok: false, reason: 'Unsupported payment currency.' };
  }
  if (payment.status !== 'captured' && payment.status !== 'authorized') {
    return { ok: false, reason: `Unexpected payment status: ${payment.status}` };
  }

  return {
    ok: true,
    status: payment.status,
    method: payment.method || 'razorpay',
  };
}
