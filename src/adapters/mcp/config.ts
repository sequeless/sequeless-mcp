/** The configuration of the server, read from environment variables. */

export interface Config {
  entrypoint: string;
  bearerToken?: string;
  ttlSeconds: number;
  timeoutMs: number;
  resultLimitBytes: number;
}

/** Its message names the variable and never holds the value, which can be a secret. */
export class ConfigError extends Error {}

/** The longest time that a timer of Node.js holds. */
const MAX_TIMER_SECONDS = 2_147_483;

type Environment = Readonly<Record<string, string | undefined>>;

function wholeNumber(
  env: Environment,
  name: string,
  { fallback, min, max }: { fallback: number; min: number; max: number },
): number {
  const text = env[name];
  if (text === undefined || text === '') return fallback;
  const value = /^\d+$/.test(text) ? Number(text) : NaN;
  if (value >= min && value <= max) return value;
  throw new ConfigError(`${name} must be a whole number from ${min} to ${max}.`);
}

function entrypointOf(env: Environment): string {
  const name = 'SEQUELESS_API_ENTRYPOINT';
  const text = env[name];
  if (!text) throw new ConfigError(`${name} is required: set it to the entry point of the API.`);
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (url?.protocol === 'http:' || url?.protocol === 'https:') return url.href;
  throw new ConfigError(`${name} must be an http or https URL.`);
}

export function readConfig(env: Environment): Config {
  const entrypoint = entrypointOf(env);
  const bearerToken = env['SEQUELESS_API_TOKEN'];
  return {
    entrypoint,
    ...(bearerToken ? { bearerToken } : {}),
    ttlSeconds: wholeNumber(env, 'SEQUELESS_MCP_CATALOGUE_TTL', {
      fallback: 300,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    }),
    timeoutMs:
      1000 *
      wholeNumber(env, 'SEQUELESS_MCP_TIMEOUT', { fallback: 30, min: 1, max: MAX_TIMER_SECONDS }),
    resultLimitBytes: wholeNumber(env, 'SEQUELESS_MCP_MAX_RESULT_BYTES', {
      fallback: 262_144,
      min: 1,
      max: Number.MAX_SAFE_INTEGER - 1,
    }),
  };
}
