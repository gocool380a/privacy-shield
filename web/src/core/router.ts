import { InferenceMode } from 'firebase/ai';
import type { ShieldConfig } from './config';

export type TaskKind = 'rewrite' | 'summarize' | 'reply' | 'explain' | 'custom';

export interface RouteDecision {
  mode: InferenceMode;
  model: string;
  reason: string;
}

export interface RouteContext {
  task: TaskKind;
  chars: number;
  online: boolean;
  deviceReady: boolean;
  userPreference: 'auto' | 'device' | 'cloud';
}

/**
 * Decides where the *assist* step should run. The text is already redacted at
 * this point, so this is purely a quality / cost / latency decision.
 * Thresholds come from Remote Config so they can be tuned for millions of
 * users without shipping an update.
 */
export function route(ctx: RouteContext, cfg: ShieldConfig): RouteDecision {
  const heavy = ctx.chars > cfg.routeCloudMinChars || ctx.task === 'explain' || ctx.task === 'custom';

  if (!ctx.online) {
    return {
      mode: InferenceMode.ONLY_ON_DEVICE,
      model: cfg.cloudModel,
      reason: 'You are offline, so this runs fully on-device.',
    };
  }
  if (ctx.userPreference === 'device') {
    return { mode: InferenceMode.PREFER_ON_DEVICE, model: cfg.cloudModel, reason: 'You chose on-device first.' };
  }
  if (ctx.userPreference === 'cloud') {
    return { mode: InferenceMode.PREFER_IN_CLOUD, model: cfg.cloudModelHeavy, reason: 'You chose cloud first.' };
  }
  if (!ctx.deviceReady) {
    return {
      mode: InferenceMode.PREFER_ON_DEVICE,
      model: cfg.cloudModel,
      reason: 'On-device model not ready on this device; the SDK falls back to cloud with redacted text only.',
    };
  }
  if (heavy) {
    return {
      mode: InferenceMode.PREFER_IN_CLOUD,
      model: cfg.cloudModelHeavy,
      reason: `Long or open-ended task (${ctx.chars} chars), so the larger cloud model is used. Only redacted text is sent.`,
    };
  }
  return {
    mode: InferenceMode.PREFER_ON_DEVICE,
    model: cfg.cloudModel,
    reason: 'Short, well-defined task, so it runs on-device: free, fast and private.',
  };
}
