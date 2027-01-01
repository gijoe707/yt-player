const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

interface CheckoutWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => { open(): void };
}

/** Loads Razorpay's script only when a parent presses the upgrade button. */
function loadScript(): Promise<void> {
  if ((window as CheckoutWindow).Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: SCRIPT });
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Could not load the payment page'));
    };
    document.head.append(script);
  });
}

/** Resolves with the signed result, or null if the parent closed the window. */
export async function openCheckout(subscription: { subscription_id: string; key_id: string }): Promise<unknown> {
  await loadScript();
  const Razorpay = (window as CheckoutWindow).Razorpay;
  if (!Razorpay) throw new Error('Could not load the payment page');
  return new Promise((resolve) => {
    new Razorpay({
      key: subscription.key_id,
      subscription_id: subscription.subscription_id,
      name: 'Learning Room',
      description: 'Premium Cloud Sync, monthly',
      theme: { color: '#1865F2' },
      handler: resolve,
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
}
