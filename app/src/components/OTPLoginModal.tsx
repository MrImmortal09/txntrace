import React, { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { getServerUrl, setAuthToken, PRIVACY_POLICY_URL } from '../services/webSync';
import { useTheme } from '../theme/ThemeProvider';
import { APP_NAME } from '../constants/appName';
import { Dialog, Field, Pill, SheetHead, Text } from './ui';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const OTPLoginModal = ({ visible, onClose, onSuccess }: Props) => {
  const { colors } = useTheme();
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const requestOtp = async () => {
    if (phone.length !== 10) {
      setError('Enter a 10-digit mobile number');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const baseUrl = await getServerUrl();
      const res = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Failed to request OTP');
      }
      setStep('otp');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async () => {
    if (otp.length < 5) {
      setError('Enter the code from WhatsApp');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const baseUrl = await getServerUrl();
      const res = await fetch(`${baseUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otp }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Invalid OTP');
      }
      const data = await res.json();
      await setAuthToken(data.token);
      onSuccess();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const cancel = () => {
    setPhone('');
    setOtp('');
    setStep('phone');
    setError('');
    onClose();
  };

  return (
    <Dialog visible={visible} onClose={() => !loading && cancel()}>
      <SheetHead
        title={step === 'phone' ? 'Sign in' : 'Enter the code'}
        note={
          step === 'phone'
            ? 'With your mobile number, to back up and sync with the web.'
            : `Sent on WhatsApp to ${phone}.`
        }
        onClose={() => !loading && cancel()}
        closeLabel="Cancel"
      />

      {step === 'phone' ? (
        <Field
          key="phone"
          label="Mobile number"
          placeholder="10 digits"
          keyboardType="number-pad"
          textContentType="telephoneNumber"
          maxLength={10}
          value={phone}
          onChangeText={t => {
            setPhone(t);
            setError('');
          }}
        />
      ) : (
        <Field
          key="otp"
          label="Code"
          placeholder="6 digits"
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoFocus
          maxLength={6}
          value={otp}
          onChangeText={t => {
            setOtp(t);
            setError('');
          }}
        />
      )}

      {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

      {step === 'phone' ? (
        <Text style={[styles.notice, { color: colors.textSecondary }]}>
          Once you sign in, what you back up or sync is stored on the {APP_NAME} server. You can delete it any time with
          Delete account in Settings.{' '}
          <Text
            style={{ color: colors.link }}
            accessibilityRole="link"
            onPress={() => Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})}
          >
            Privacy policy
          </Text>
        </Text>
      ) : null}

      <View style={styles.actions}>
        <Pill style={styles.action} label="Cancel" kind="soft" onPress={cancel} disabled={loading} />
        <Pill
          style={styles.action}
          label={step === 'phone' ? 'Send code' : 'Sign in'}
          onPress={step === 'phone' ? requestOtp : verifyOtp}
          busy={loading}
        />
      </View>
    </Dialog>
  );
};

const styles = StyleSheet.create({
  error: { fontSize: 14, lineHeight: 20, fontWeight: '600', marginBottom: 14 },
  notice: { fontSize: 13, lineHeight: 19, marginBottom: 18 },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1, paddingHorizontal: 12 },
});
