import { useMemo } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';

import SignInScreen from './signin';
import SetNewPasswordSheet from '@/components/auth/SetNewPasswordSheet';
import { cancelPasswordReset } from '@/services/auth';

/**
 * Where the link in the reset email lands (pania://reset-password).
 * Shows the sign-in screen with the "Set a new password" sheet over it.
 *
 * Supabase adds the result after a "#": either access_token and refresh_token,
 * or an error (for example an expired or already-used link).
 */
export default function ResetPasswordScreen() {
  const params = useLocalSearchParams();
  // The router does not always pass on the part after "#", so read the link itself as well
  const linkUrl = Linking.useLinkingURL();

  const link = useMemo(() => {
    const routerFragment = Array.isArray(params['#']) ? params['#'][0] : params['#'];
    const isResetLink = !!linkUrl && linkUrl.split(/[?#]/)[0].endsWith('reset-password');
    const urlFragment = isResetLink && linkUrl.includes('#') ? linkUrl.slice(linkUrl.indexOf('#') + 1) : '';

    const values = new URLSearchParams(urlFragment || routerFragment || '');
    const failed = !!values.get('error') || !!params.error || !!params.error_code;

    return {
      accessToken: failed ? undefined : values.get('access_token') ?? undefined,
      refreshToken: failed ? undefined : values.get('refresh_token') ?? undefined,
    };
  }, [linkUrl, params]);

  const backToSignIn = async () => {
    await cancelPasswordReset();
    router.replace('/signin');
  };

  const sendNewLink = async () => {
    await cancelPasswordReset();
    router.replace({ pathname: '/signin', params: { forgot: '1' } });
  };

  return (
    <>
      <SignInScreen />
      <SetNewPasswordSheet
        visible
        accessToken={link.accessToken}
        refreshToken={link.refreshToken}
        onClose={backToSignIn}
        onContinue={() => router.replace('/chat')}
        onSendNewLink={sendNewLink}
      />
    </>
  );
}
