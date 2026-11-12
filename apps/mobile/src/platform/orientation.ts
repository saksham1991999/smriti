import { lockAsync, OrientationLock } from 'expo-screen-orientation';

/**
 * The app is portrait (app.config `orientation`, iOS `initialOrientation`). A sim that prefers
 * landscape unlocks rotation while its card is on screen (LES-01.7, LAB-04), then portrait comes
 * back. Failures are ignored: the sim still runs in portrait.
 */
export function allowRotation(on: boolean): void {
  lockAsync(on ? OrientationLock.DEFAULT : OrientationLock.PORTRAIT_UP).catch(() => undefined);
}
