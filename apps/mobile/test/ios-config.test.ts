import { execFileSync } from 'node:child_process';
import path from 'node:path';

test('iOS prebuild enables scene lifecycle and retains the app and Google link schemes', () => {
  const mobile = path.resolve(__dirname, '..');
  const output = execFileSync(process.execPath, [path.join(mobile, 'node_modules/expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
    cwd: mobile,
    encoding: 'utf8',
    env: { ...process.env, EXPO_NO_DOTENV: '1', APP_VARIANT: 'jee', GOOGLE_IOS_URL_SCHEME_JEE: 'com.googleusercontent.apps.fixture' },
  });
  const config = JSON.parse(output) as { ios: { infoPlist: { CFBundleURLTypes: { CFBundleURLSchemes: string[] }[]; UIApplicationSceneManifest: { UISceneConfigurations: { UIWindowSceneSessionRoleApplication: { UISceneDelegateClassName: string }[] } } } } };
  expect(config.ios.infoPlist.CFBundleURLTypes.flatMap((entry) => entry.CFBundleURLSchemes)).toEqual(['smriti-jee', 'com.googleusercontent.apps.fixture']);
  expect(config.ios.infoPlist.UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication[0]?.UISceneDelegateClassName).toBe('EXExpoAppSceneDelegate');
});
