import * as Notifications from 'expo-notifications';
import { canRingNatively } from './callkeep';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { apiFetch } from './api';
import { tokens } from '../../../packages/design-tokens/dist/ts/tokens';
const T = tokens('light').color;

// Configure notification behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/**
 * Registers this device's push token with the backend. The phone's permission dialog is NOT shown here (owner decision 6,
 * 2026-10-10: permissions are asked in context, never at launch): on app start the token is registered only when the user
 * already allowed notifications. The dialog comes from `askNotificationsInContext`, at the first screen that needs it.
 */
export async function registerForPushNotificationsAsync(): Promise<string | null> {
  if (!Device.isDevice) {
    if (__DEV__) console.log('Must use physical device for Push Notifications');
    return null;
  }

  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();

    if (existingStatus !== 'granted') {
      return null; // not allowed (yet): nothing to register, and nothing is asked here
    }

    // Prefer native FCM token on Android (direct via our Firebase project);
    // fall back to Expo push service token otherwise (iOS until APNs keys arrive).
    let token: string | null = null;
    let provider: 'fcm' | 'expo' = 'expo';
    if (Platform.OS === 'android') {
      try {
        const nativeToken = await Notifications.getDevicePushTokenAsync();
        if (nativeToken?.data) {
          token = nativeToken.data as string;
          provider = 'fcm';
        }
      } catch (e) {
        if (__DEV__) console.warn('Native FCM token unavailable, falling back to Expo token:', e);
      }
    }
    if (!token) {
      const projectId = process.env.EXPO_PUBLIC_PROJECT_ID;
      // Skip Expo push token when no valid EAS projectId is configured (Expo Go / local dev)
      const uuidRe = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
      if (!projectId || !uuidRe.test(projectId)) {
        if (__DEV__) console.log('No valid EAS projectId configured — skipping Expo push token (Expo Go/dev).');
        return null;
      }
      let tokenData;
      try {
        tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
      } catch (e) {
        if (__DEV__) console.warn('Could not get push token:', e);
        return null;
      }
      token = tokenData?.data;
    }

    // Register token with backend
    await apiFetch('/notifications/register-token', {
      method: 'POST',
      body: JSON.stringify({
        token,
        provider,
        platform: Platform.OS,
        device_name: Device.modelName || 'Device',
        // this build rings incoming calls itself (see src/calls/ringTask.ts); false in Expo Go, where there is no native call module
        call_ring: canRingNatively(),
      }),
    });

    if (__DEV__) console.log('Push token registered successfully:', token);

    // Set up Android notification channel for calls
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: T.status.danger.fg,
        sound: 'default', // Can customize sound here
      });

      await Notifications.setNotificationChannelAsync('default', {
        name: 'Default',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: T.action.primary.bg,
      });
    }

    return token;
  } catch (e) {
    console.error('Error registering push token', e);
    return null;
  }
}

/**
 * The in-context notification request: called when the user taps "Turn on" on a notification prompt (a place that needs
 * notifications: offers waiting for pharmacies, notification settings). Shows the phone's dialog once, then registers the
 * push token when it is allowed. Returns the phone's answer; "denied" is final on the phone, so the prompt then offers
 * the phone's settings instead.
 */
export async function askNotificationsInContext(): Promise<'granted' | 'denied' | 'undetermined'> {
  try {
    const { status } = await Notifications.requestPermissionsAsync();
    if (status === 'granted') void registerForPushNotificationsAsync();
    return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'denied';
  }
}

export function initNotificationListeners(
  onNotificationReceived: (notification: Notifications.Notification) => void,
  onNotificationResponse: (response: Notifications.NotificationResponse) => void,
) {
  // Listen for notifications received when app is open
  const incomingSubscription = Notifications.addNotificationReceivedListener(onNotificationReceived);

  // Listen for notification clicks (app is in background or closed)
  const responseSubscription = Notifications.addNotificationResponseReceivedListener(onNotificationResponse);

  return () => {
    incomingSubscription.remove();
    responseSubscription.remove();
  };
}
