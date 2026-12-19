// Paddle.js is loaded after a person asks for sandbox checkout. It holds the payment fields in Paddle's overlay.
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

let sdk: Promise<PaddleCheckoutSdk> | undefined;
let listener: CheckoutListener | undefined;

export function loadSandboxPaddle(token: string): Promise<PaddleCheckoutSdk> {
  // A URL must never choose the transaction that Paddle.js opens automatically on initialization.
  const here = new URL(window.location.href);
  if (here.searchParams.has('_ptxn')) {
    here.searchParams.delete('_ptxn');
    window.history.replaceState(window.history.state, '', here);
  }
  sdk ??= new Promise<PaddleCheckoutSdk>((resolve, reject) => {
    const script = document.createElement('script');
    const failed = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error('The sandbox payment form could not load.'));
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
        paddle.Environment.set('sandbox');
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
  return sdk;
}

export function listenToPaddleCheckout(onEvent: CheckoutListener): () => void {
  listener = onEvent;
  return () => {
    if (listener === onEvent) listener = undefined;
  };
}
