import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, getErrorMessage } from '../../api/client';
import { Button } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { Colors, FontSize, Spacing } from '../../theme';

export default function StaffActivationScreen() {
  const { user, refreshProfile, logout } = useAuth();
  const [pending, setPending] = useState<'resend' | 'check' | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void refreshProfile().catch(() => {});
    });
    return () => listener.remove();
  }, [refreshProfile]);

  const run = async (action: 'resend' | 'check') => {
    setPending(action);
    setStatus('');
    try {
      if (action === 'resend') {
        const response = await api.post<{ message: string }>('/auth/staff/activation/resend', {});
        setStatus(response.message);
      }
      if (!(await refreshProfile()).emailVerified && action === 'check') {
        setStatus('Email verification is still pending. Check your inbox for the activation link.');
      }
    } catch (error) {
      setStatus(getErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>Activate your email</Text>
        <Text style={styles.description}>Open the activation link sent to {user?.email} to unlock your dashboard. The link expires after 10 minutes.</Text>
        <Button title="Resend activation email" onPress={() => void run('resend')} loading={pending === 'resend'} disabled={pending !== null} />
        <Button title="I’ve activated my email" variant="outline" onPress={() => void run('check')} loading={pending === 'check'} disabled={pending !== null} />
        {status !== '' && <Text accessibilityLiveRegion="polite" style={styles.description}>{status}</Text>}
        <Button title="Sign out" variant="ghost" onPress={logout} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', backgroundColor: Colors.surface, padding: Spacing.xl },
  content: { gap: Spacing.md },
  title: { color: Colors.primary, fontSize: FontSize.xxl, fontWeight: '700' },
  description: { color: Colors.text, fontSize: FontSize.md, lineHeight: 22 },
});
