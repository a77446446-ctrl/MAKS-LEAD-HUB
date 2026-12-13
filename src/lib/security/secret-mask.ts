export const SECRET_MASK = '••••••••';
export const POSITION_API_SETTING_KEY = 'position_api_config';
export const MASTERSLOT_FEED_SETTING_KEY = 'masterslot_feed_config';

export function isSecretSettingKey(key: string): boolean {
  return key === 'maks_ai_api_key' || key === 'maks_proxy_draft_encrypted' || key === MASTERSLOT_FEED_SETTING_KEY;
}
