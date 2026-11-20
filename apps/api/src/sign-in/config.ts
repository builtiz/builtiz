/** The settings sign-in reads from the environment, checked once at start so a bad value stops the start. */

/** Who may create an account on this copy of Builtiz. */
export const SIGN_UP_MODES = ['open', 'closed', 'first-person'] as const;
export type SignUpMode = (typeof SIGN_UP_MODES)[number];

/** The networks a person can sign in with. The names are the sign-in library's. */
export const NETWORKS = ['google', 'github', 'microsoft', 'twitter', 'linkedin'] as const;
export type Network = (typeof NETWORKS)[number];

/** The environment names for each network's two values. X is `twitter` to the library. */
const NETWORK_ENV: Record<Network, string> = {
  google: 'GOOGLE',
  github: 'GITHUB',
  microsoft: 'MICROSOFT',
  twitter: 'X',
  linkedin: 'LINKEDIN',
};

export interface NetworkKeys {
  clientId: string;
  clientSecret: string;
}

export interface SignInConfig {
  /** The web app's public address, such as https://app.example.com. Links in emails and the cookie's rules come from it. */
  appUrl: string;
  /** Signs the cookie and the links in emails. 32 characters or more. */
  secret: string;
  signUps: SignUpMode;
  /** Only networks with both values set are offered. */
  networks: Partial<Record<Network, NetworkKeys>>;
  /** Where email is sent through. Without it nobody is asked to confirm an email, and passwords are reset by a command. */
  mail?: { smtpUrl: string; from: string };
  /** True when requests arrive through the web app's proxy, which names the caller's address in a header only it can set. */
  behindProxy: boolean;
  /** Slows down guessing. Off only in tests that are not about it. */
  rateLimit: boolean;
}

const SECRET_MIN = 32;

export function readSignInConfig(env: Record<string, string | undefined>, behindProxy: boolean): SignInConfig {
  const appUrl = env.APP_URL;
  if (!appUrl || !/^https?:\/\/[^/]+$/.test(appUrl)) {
    throw new Error('APP_URL is not set or has a path. Set it to the web app\'s address, such as http://localhost:3001.');
  }
  const secret = env.BETTER_AUTH_SECRET ?? '';
  if (secret.length < SECRET_MIN) {
    throw new Error(`BETTER_AUTH_SECRET needs at least ${SECRET_MIN} characters. Make one with: openssl rand -base64 32`);
  }
  const signUps = (env.SIGNUPS ?? 'first-person') as SignUpMode;
  if (!SIGN_UP_MODES.includes(signUps)) {
    throw new Error(`SIGNUPS must be one of: ${SIGN_UP_MODES.join(', ')}.`);
  }
  const networks: SignInConfig['networks'] = {};
  for (const network of NETWORKS) {
    const clientId = env[`${NETWORK_ENV[network]}_CLIENT_ID`];
    const clientSecret = env[`${NETWORK_ENV[network]}_CLIENT_SECRET`];
    if (Boolean(clientId) !== Boolean(clientSecret)) {
      throw new Error(`Set both ${NETWORK_ENV[network]}_CLIENT_ID and ${NETWORK_ENV[network]}_CLIENT_SECRET, or neither.`);
    }
    if (clientId && clientSecret) networks[network] = { clientId, clientSecret };
  }
  const smtpUrl = env.SMTP_URL;
  const from = env.MAIL_FROM;
  if (Boolean(smtpUrl) !== Boolean(from)) {
    throw new Error('Set both SMTP_URL and MAIL_FROM, or neither.');
  }
  return {
    appUrl,
    secret,
    signUps,
    networks,
    ...(smtpUrl && from ? { mail: { smtpUrl, from } } : {}),
    behindProxy,
    rateLimit: true,
  };
}
