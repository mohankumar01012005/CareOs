import { useEffect, useState } from 'react';
import { authApi } from '../api/auth.api';

/** What the server can send: { phoneLogin, googleLogin, facebookLogin, smsReminders, weeklyEmail }. Empty until we know. */
export function useSmsOptions() {
  const [options, setOptions] = useState({});
  useEffect(() => {
    let active = true;
    authApi.getOptions().then(
      (found) => active && setOptions(found ?? {}),
      () => {}
    );
    return () => {
      active = false;
    };
  }, []);
  return options;
}

/** True when the server can send login codes by SMS. Hidden until we know. */
export const usePhoneLoginAvailable = () => Boolean(useSmsOptions().phoneLogin);
