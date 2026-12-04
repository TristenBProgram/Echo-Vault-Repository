import { Alert, Platform, type AlertButton } from 'react-native';

/**
 * Same as Alert.alert, but it also works in a web browser, where React
 * Native's Alert does nothing. On the web, a message with a Cancel button and
 * an action becomes the browser's OK/Cancel dialog; anything else is a plain
 * browser alert.
 */
export function showAlert(title: string, message?: string, buttons?: AlertButton[]): void {
  if (Platform.OS !== 'web') {
    Alert.alert(title, message, buttons);
    return;
  }

  const text = message ? `${title}\n\n${message}` : title;
  const cancel = buttons?.find(button => button.style === 'cancel');
  const action = buttons?.filter(button => button.style !== 'cancel').pop();

  if (action && cancel) {
    (window.confirm(text) ? action : cancel).onPress?.();
    return;
  }
  window.alert(text);
  (action ?? cancel)?.onPress?.();
}
