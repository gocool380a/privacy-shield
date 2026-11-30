import type { FirebaseApp } from 'firebase/app';
import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';

/**
 * Runtime knobs, served by Firebase Remote Config. Defaults below are used
 * offline or before the first fetch, so the app never blocks on config.
 */
export interface ShieldConfig {
  cloudModel: string;
  cloudModelHeavy: string;
  routeCloudMinChars: number;
  aiScanEnabled: boolean;
  scanChunkChars: number;
  promptVersion: string;
  cloudHeavyTimeoutMs: number;
}

export const DEFAULT_CONFIG: ShieldConfig = {
  cloudModel: 'gemini-3.5-flash-lite',
  cloudModelHeavy: 'gemini-3.5-flash',
  routeCloudMinChars: 1200,
  aiScanEnabled: true,
  scanChunkChars: 2500,
  promptVersion: 'v2',
  cloudHeavyTimeoutMs: 12000,
};

const KEYS: Record<keyof ShieldConfig, string> = {
  cloudModel: 'cloud_model',
  cloudModelHeavy: 'cloud_model_heavy',
  routeCloudMinChars: 'route_cloud_min_chars',
  aiScanEnabled: 'ai_scan_enabled',
  scanChunkChars: 'scan_chunk_chars',
  promptVersion: 'prompt_version',
  cloudHeavyTimeoutMs: 'cloud_heavy_timeout_ms',
};

export async function loadConfig(app: FirebaseApp): Promise<{ config: ShieldConfig; source: 'remote' | 'defaults' }> {
  try {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 60 * 60 * 1000;
    rc.settings.fetchTimeoutMillis = 4000;
    rc.defaultConfig = Object.fromEntries(
      Object.entries(KEYS).map(([k, rk]) => [rk, (DEFAULT_CONFIG as any)[k]]),
    ) as Record<string, string | number | boolean>;
    await fetchAndActivate(rc);
    const config: ShieldConfig = {
      cloudModel: getValue(rc, KEYS.cloudModel).asString() || DEFAULT_CONFIG.cloudModel,
      cloudModelHeavy: getValue(rc, KEYS.cloudModelHeavy).asString() || DEFAULT_CONFIG.cloudModelHeavy,
      routeCloudMinChars: getValue(rc, KEYS.routeCloudMinChars).asNumber() || DEFAULT_CONFIG.routeCloudMinChars,
      aiScanEnabled: getValue(rc, KEYS.aiScanEnabled).asBoolean(),
      scanChunkChars: getValue(rc, KEYS.scanChunkChars).asNumber() || DEFAULT_CONFIG.scanChunkChars,
      promptVersion: getValue(rc, KEYS.promptVersion).asString() || DEFAULT_CONFIG.promptVersion,
      cloudHeavyTimeoutMs: getValue(rc, KEYS.cloudHeavyTimeoutMs).asNumber() || DEFAULT_CONFIG.cloudHeavyTimeoutMs,
    };
    return { config, source: 'remote' };
  } catch (err) {
    console.warn('[PrivacyShield] Remote Config unavailable, using defaults', err);
    return { config: { ...DEFAULT_CONFIG }, source: 'defaults' };
  }
}
