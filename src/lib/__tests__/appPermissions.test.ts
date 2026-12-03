/**
 * Release gate (Scan Device threat model, phase 5): the app must ask only for
 * the permissions an audio player needs. This test fails the build if
 * app.json requests anything outside the allowlist, or stops blocking the
 * extra permissions that config plugins add on their own.
 *
 * Why both lists: expo-audio and expo-media-library inject permissions at
 * prebuild time (RECORD_AUDIO, WRITE_EXTERNAL_STORAGE, image/video access...)
 * even if app.json never lists them, so removing them from `permissions` is
 * not enough; they must also be in `blockedPermissions`.
 * Run: npx jest src/lib/__tests__/appPermissions.test.ts
 */
import appJson from '../../../app.json';

type PluginEntry = string | [string, Record<string, unknown>];

const expo = appJson.expo as {
  android: { permissions?: string[]; blockedPermissions?: string[] };
  plugins: PluginEntry[];
};

/** Everything the app is allowed to request on Android, and why. */
const ALLOWED_ANDROID_PERMISSIONS = new Set([
  'android.permission.READ_MEDIA_AUDIO', // Android 13+: read the audio media store
  'android.permission.READ_EXTERNAL_STORAGE', // Android 12 and older: same, legacy name
  'android.permission.MODIFY_AUDIO_SETTINGS', // expo-audio playback (audio focus/routing)
  'android.permission.FOREGROUND_SERVICE', // keep playing in the background
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', // Android 14+ type for that service
  'android.permission.INTERNET', // OTA updates and the web/back-end features
]);

/** Permissions plugins add automatically that an audio player must never have. */
const MUST_BE_BLOCKED = [
  'android.permission.RECORD_AUDIO', // added by expo-audio unless recordAudioAndroid: false
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.WRITE_EXTERNAL_STORAGE', // added by expo-media-library
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED', // added by expo-media-library
  'android.permission.ACCESS_MEDIA_LOCATION',
];

function pluginOptions(name: string): Record<string, unknown> | undefined {
  const entry = expo.plugins.find((p) => (Array.isArray(p) ? p[0] : p) === name);
  return Array.isArray(entry) ? entry[1] : undefined;
}

describe('app.json permissions (audio-only least privilege)', () => {
  const requested = expo.android.permissions ?? [];
  const blocked = new Set(expo.android.blockedPermissions ?? []);

  it('requests only allowlisted Android permissions', () => {
    const extra = requested.filter((p) => !ALLOWED_ANDROID_PERMISSIONS.has(p));
    expect(extra).toEqual([]);
  });

  it('lists each permission once', () => {
    expect(new Set(requested).size).toBe(requested.length);
  });

  it.each(MUST_BE_BLOCKED)('blocks %s', (permission) => {
    expect(blocked.has(permission)).toBe(true);
    expect(requested).not.toContain(permission);
  });

  it('never blocks a permission it also requests', () => {
    expect(requested.filter((p) => blocked.has(p))).toEqual([]);
  });

  it('turns off microphone access in the expo-audio plugin but keeps background playback', () => {
    expect(pluginOptions('expo-audio')).toMatchObject({
      recordAudioAndroid: false,
      microphonePermission: false,
      enableBackgroundRecording: false,
      enableBackgroundPlayback: true,
    });
  });

  it('asks the media library for audio only', () => {
    expect(pluginOptions('expo-media-library')).toMatchObject({ granularPermissions: ['audio'] });
  });
});
