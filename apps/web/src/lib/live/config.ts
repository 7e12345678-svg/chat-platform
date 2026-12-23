/* ============================================================
 * Live video settings (server only).
 *
 * Live needs Cloudflare's video server (Realtime SFU) and a
 * private R2 bucket for recordings. Until the owner has set all
 * six values, live is "not ready": no Live button, and the live
 * routes answer 503.
 * ============================================================ */

export interface LiveConfig {
  sfuAppId: string;
  sfuToken: string;
  r2AccountId: string;
  r2AccessKeyId: string;
  r2SecretAccessKey: string;
  r2Bucket: string;
}

const value = (name: string) => process.env[name]?.trim() ?? "";

export function readLiveConfig(): LiveConfig | null {
  const config: LiveConfig = {
    sfuAppId: value("CLOUDFLARE_REALTIME_APP_ID"),
    sfuToken: value("CLOUDFLARE_REALTIME_APP_TOKEN"),
    r2AccountId: value("R2_ACCOUNT_ID"),
    r2AccessKeyId: value("R2_ACCESS_KEY_ID"),
    r2SecretAccessKey: value("R2_SECRET_ACCESS_KEY"),
    r2Bucket: value("R2_LIVE_BUCKET"),
  };

  return Object.values(config).every(Boolean) ? config : null;
}

export function liveReady(): boolean {
  return readLiveConfig() !== null;
}
