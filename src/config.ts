import dotenv from 'dotenv';
dotenv.config();

export interface Settings {
  environment: string;
  mock_mode: boolean;
  api_key: string;
  require_api_key: boolean;
  allow_insecure_local_dev: boolean;
  cors_origins: string[];
  cors_strict: boolean;
  request_timeout_seconds: number;

  model_a_base_url: string;
  model_a_api_key: string;
  model_a_name: string;

  model_b_base_url: string;
  model_b_api_key: string;
  model_b_name: string;

  model_c_base_url: string;
  model_c_api_key: string;
  model_c_name: string;

  host: string;
  port: number;

  brand_name: string;
  project_name: string;
  project_abbr: string;
  tagline: string;
  version: string;
}

let parsedCorsOrigins: string[] = ['*'];
if (process.env.CORS_ORIGINS) {
  try {
    parsedCorsOrigins = JSON.parse(process.env.CORS_ORIGINS);
  } catch {
    parsedCorsOrigins = process.env.CORS_ORIGINS.split(',').map((s) => s.trim());
  }
}

export const settings: Settings = {
  environment: process.env.ENVIRONMENT || 'development',
  mock_mode: process.env.MOCK_MODE !== 'false',
  api_key: process.env.API_KEY || '',
  require_api_key: process.env.REQUIRE_API_KEY === 'true',
  allow_insecure_local_dev: process.env.ALLOW_INSECURE_LOCAL_DEV === 'true',
  cors_origins: parsedCorsOrigins,
  cors_strict: process.env.CORS_STRICT === 'true',
  request_timeout_seconds: parseFloat(process.env.REQUEST_TIMEOUT_SECONDS || '60.0'),

  model_a_base_url: process.env.MODEL_A_BASE_URL || 'http://localhost:11434/v1',
  model_a_api_key: process.env.MODEL_A_API_KEY || 'ollama',
  model_a_name: process.env.MODEL_A_NAME || 'llama3.2',

  model_b_base_url: process.env.MODEL_B_BASE_URL || 'http://localhost:11434/v1',
  model_b_api_key: process.env.MODEL_B_API_KEY || 'ollama',
  model_b_name: process.env.MODEL_B_NAME || 'mistral',

  model_c_base_url: process.env.MODEL_C_BASE_URL || 'http://localhost:11434/v1',
  model_c_api_key: process.env.MODEL_C_API_KEY || 'ollama',
  model_c_name: process.env.MODEL_C_NAME || 'phi3',

  host: process.env.HOST || '0.0.0.0',
  port: parseInt(process.env.DEFAULT_APP_PORT || '3000', 10),

  brand_name: 'Cloud Dynasty',
  project_name: 'Infinity Universal Intelligence Network',
  project_abbr: 'IUIN',
  tagline: 'Beyond Boundaries. Beyond Time.',
  version: '0.3.0',
};

export function getSettings(): Settings {
  return settings;
}

export function isProductionEnvironment(): boolean {
  return settings.environment.toLowerCase() === 'production';
}

export function isAuthRequired(): boolean {
  if (settings.require_api_key) return true;
  if (isProductionEnvironment() && !settings.allow_insecure_local_dev) return true;
  return false;
}
