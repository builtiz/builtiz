import { UnauthorizedException } from '@nestjs/common';

/** Who is asking, read from the cookie by the signed-in guard and kept on the request. */
export interface SignedIn {
  userId: string;
  accountId: string;
  email: string;
  name: string;
  /** This browser's own sign-in, to tell it apart from the person's other devices. Never sent to a browser. */
  sessionToken: string;
}

/** Where the guard keeps it on the request. */
export const SIGNED_IN = Symbol('builtiz.signedIn');

type WithSignedIn = { [SIGNED_IN]?: SignedIn };

export function notSignedIn(): UnauthorizedException {
  return new UnauthorizedException('Sign in to use Builtiz. Nothing was changed.');
}

/** The signed-in person of a request. A route that is reached without one refuses, it never guesses. */
export function signedIn(request: object): SignedIn {
  const who = (request as WithSignedIn)[SIGNED_IN];
  if (!who) throw notSignedIn();
  return who;
}

/**
 * Whose data a request works on: the signed-in person's account. This is the
 * one place that says who is asking; every query takes its answer as a parameter.
 */
export function currentAccount(request: object): string {
  return signedIn(request).accountId;
}
