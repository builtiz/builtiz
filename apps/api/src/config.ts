export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env, or set it in the host's environment.`);
  }
  return value;
}

export function port(): number {
  return Number(process.env.PORT ?? 3000);
}
