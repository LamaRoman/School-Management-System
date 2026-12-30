import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, KeyboardAvoidingView,
  Platform, Alert, TouchableOpacity,
} from 'react-native';
import { useAuth } from '../../hooks/useAuth';
import { Input, Button } from '../../components/ui';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../theme';
import { api, getErrorMessage } from '../../api/client';
import { Ionicons } from '@expo/vector-icons';

export default function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [forgotPassword, setForgotPassword] = useState(false);
  const [resetNotice, setResetNotice] = useState('');

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert('Missing fields', 'Please enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      await login(email.trim().toLowerCase(), password);
    } catch (err) {
      Alert.alert('Login failed', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const requestReset = async () => {
    if (!email.trim()) {
      Alert.alert('Email required', 'Enter your staff email address.');
      return;
    }
    setLoading(true);
    setResetNotice('');
    try {
      const response = await api.post<{ message: string }>('/auth/staff/forgot-password', { email: email.trim() });
      setResetNotice(`${response.message} The link expires after 10 minutes.`);
    } catch (error) {
      setResetNotice(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Logo */}
        <View style={styles.logoArea}>
          <Text style={styles.appName}>
            Zentara <Text style={styles.appNameAccent}>शिक्षा</Text>
          </Text>
          <Text style={styles.appSub}>A complete digital solution for modern schools</Text>
        </View>

        {/* Form */}
        <View style={styles.formCard}>
          <Input
            label="Email"
            value={email}
            onChangeText={(t) => setEmail(t.toLowerCase())}
            placeholder="admin@school.edu.np"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />

          {!forgotPassword && <View style={styles.passwordWrapper}>
            <Input
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="Enter password"
              secureTextEntry={!showPassword}
              // A password is typed exactly as stored: some Android keyboards (Samsung's) otherwise
              // capitalise the first letter or autocorrect/suggest-and-append a space.
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="password"
              textContentType="password"
              style={{ marginBottom: 0 }}
            />
            <TouchableOpacity
              style={styles.eyeBtn}
              onPress={() => setShowPassword(!showPassword)}
            >
              <Ionicons name={showPassword ? 'eye-off' : 'eye'} size={20} color={Colors.textMuted} />
            </TouchableOpacity>
          </View>}

          {forgotPassword && (
            <Text accessibilityLiveRegion="polite" style={styles.resetNotice}>
              {resetNotice || 'Teachers and accountants can request a reset link. School admins should contact Zentara Labs.'}
            </Text>
          )}
          <Button
            title={forgotPassword ? 'Send reset link' : 'Sign In'}
            onPress={forgotPassword ? requestReset : handleLogin}
            loading={loading}
            style={styles.loginBtn}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: loading }}
            disabled={loading}
            style={[styles.authLink, loading && styles.authLinkDisabled]}
            onPress={() => {
              setForgotPassword(!forgotPassword);
              setResetNotice('');
            }}
          >
            <Text style={styles.authLinkText}>{forgotPassword ? 'Back to sign in' : 'Forgot password?'}</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.footer}>A product of Zentara Labs Pvt Ltd</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: Spacing.xl },

  logoArea: { alignItems: 'center', marginBottom: Spacing.xxxl },
  appName: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, color: Colors.brandNavy },
  appNameAccent: { color: Colors.accent },
  appSub: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 4, textAlign: 'center' },

  formCard: {
    backgroundColor: Colors.white, borderRadius: Radius.xl,
    padding: Spacing.xl, borderWidth: 1, borderColor: Colors.border, shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.03,
    shadowRadius: 4, elevation: 1,
  },

  passwordWrapper: { position: 'relative', marginBottom: Spacing.md },
  eyeBtn: { position: 'absolute', right: Spacing.md, bottom: Spacing.md },

  loginBtn: { marginTop: Spacing.sm },
  authLink: { minHeight: 48, justifyContent: 'center', alignItems: 'center', backgroundColor: 'transparent' },
  authLinkText: { color: Colors.primaryDark, fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  authLinkDisabled: { opacity: 0.5 },
  resetNotice: { color: Colors.textMuted, fontSize: FontSize.sm, marginVertical: Spacing.sm },
  footer: { textAlign: 'center', color: Colors.textLight, fontSize: FontSize.xs, marginTop: Spacing.xxl },
});
