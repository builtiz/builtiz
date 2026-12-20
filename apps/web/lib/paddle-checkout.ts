import { allowsPaddleCheckout, paddleClientToken, type PaddleCheckoutConfig } from './billing-config';

// Paddle.js is loaded after a person asks for checkout. It holds the payment fields in Paddle's overlay.
type CheckoutEvent = { name?: string; data?: { transaction_id?: string } };
type CheckoutListener = (event: CheckoutEvent) => void;

interface PaddleCheckoutSdk {
  Environment: { set: (environment: 'sandbox') => void };
  Initialize: (options: { token: string; eventCallback: CheckoutListener }) => void;
  Checkout: {
    open: (options: { transactionId: string }) => void;
    close?: () => void;
  };
}

let sdk: { config: PaddleCheckoutConfig; loading: Promise<PaddleCheckoutSdk> } | undefined;
let listener: CheckoutListener | undefined;

export function loadPaddleCheckout(config: PaddleCheckoutConfig): Promise<PaddleCheckoutSdk> {
  const { mode, token } = config;
  const unavailable = () => new Error('The payment form could not load.');
  if (!allowsPaddleCheckout(mode) || !paddleClientToken(mode, token)) return Promise.reject(unavailable());
  if (sdk && (sdk.config.mode !== mode || sdk.config.token !== token)) return Promise.reject(unavailable());
  // A URL must never choose the transaction that Paddle.js opens automatically on initialization.
  const here = new URL(window.location.href);
  if (here.searchParams.has('_ptxn')) {
    here.searchParams.delete('_ptxn');
    window.history.replaceState(window.history.state, '', here);
  }
  if (sdk) return sdk.loading;
  const loading = new Promise<PaddleCheckoutSdk>((resolve, reject) => {
    const script = document.createElement('script');
    const failed = () => {
      window.clearTimeout(timeout);
      script.remove();
      script.onload = null;
      script.onerror = null;
      reject(unavailable());
    };
    const timeout = window.setTimeout(failed, 15_000);
    script.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    script.async = true;
    script.onerror = failed;
    script.onload = () => {
      window.clearTimeout(timeout);
      const paddle = (window as Window & { Paddle?: PaddleCheckoutSdk }).Paddle;
      try {
        if (!paddle || new URL(window.location.href).searchParams.has('_ptxn')) return failed();
        // Production is Paddle.js's default environment. A loaded sandbox instance is never reused on live.
        if (mode === 'sandbox') paddle.Environment.set('sandbox');
        paddle.Initialize({ token, eventCallback: (event) => listener?.(event) });
        resolve(paddle);
      } catch {
        failed();
      }
    };
    document.head.append(script);
  }).catch((failure) => {
    sdk = undefined;
    throw failure;
  });
  sdk = { config: { mode, token }, loading };
  return loading;
}

// The SDK can report completion separately from dismissing the overlay. Accept
// only a completion that explicitly identifies this order. A new listener supersedes it.
export function listenToPaddleCheckout(
  paddle: PaddleCheckoutSdk, transactionId: string, onEvent: CheckoutListener, onDelay: () => void,
): () => void {
  let open = true;
  // Silence after open() does not mean the buyer closed the form or payment failed.
  const timer = window.setTimeout(() => {
    if (listener === receive && open) onDelay();
  }, 15_000);
  const receive: CheckoutListener = (event) => {
    const id = event.data?.transaction_id;
    if (event.name === 'checkout.completed') {
      if (id !== transactionId) return;
      listener = undefined;
    } else {
      if (!open || (id && id !== transactionId)) return;
      if (event.name === 'checkout.closed' || event.name === 'checkout.error') open = false;
    }
    if (event.name === 'checkout.loaded' || event.name === 'checkout.completed' || !open) {
      window.clearTimeout(timer);
    }
    onEvent(event);
  };
  listener = receive;
  return () => {
    window.clearTimeout(timer);
    if (listener !== receive) return;
    listener = undefined;
    if (open) paddle.Checkout.close?.();
  };
}
