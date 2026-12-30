import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import { useSubscription } from '../hooks/useSubscription';
import { entitlementEnd, planLabel, canViewPlanDetails, subscriptionAlert, type Feature } from '../utils/subscription';
import { Colors, FontSize, Radius, Spacing } from '../theme';

function dateLabel(value: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kathmandu', year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d) + ' NPT';
  } catch { return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }
}

/** The banner never changes school branding or academic-date formatting. The
 * subscription timestamps explicitly use Nepal time (UTC when unsupported). */
export function SubscriptionBanner({ always = false, dashboard = false }: { always?: boolean; dashboard?: boolean }) {
  const sub = useSubscription();
  const { user } = useAuth();
  const s = sub.entitlement;
  const accountantRestricted = user?.role === 'ACCOUNTANT' && !!s && !s.features.includes('ACCOUNTANT');
  const unavailable = !sub.fresh || sub.error;
  const admin = canViewPlanDetails(user?.role);
  const blocked = s?.readOnly || accountantRestricted;
  const showDetails = admin && always;
  if (admin && !showDetails && !dashboard) return null;
  const alert = admin && dashboard && !showDetails ? subscriptionAlert(s) : null;
  if (!showDetails && !alert && !blocked && !unavailable) return null;
  if (!s && !sub.error && !showDetails) return null;
  const statusText = s?.status === 'TRIAL' ? 'Trial' : s?.status === 'GRACE' ? 'Grace period' :
    s?.status === 'EXPIRED' ? 'Expired' : s?.status === 'UNASSIGNED' ? 'No subscription' :
      s?.status === 'LEGACY' ? 'Legacy access' : s?.status === 'ACTIVE' ? 'Active' : 'Checking access';
  const critical = !!alert && alert.tone === 'red';
  const warning = unavailable || (!showDetails && (!!alert || !!blocked));
  const plan = planLabel(alert?.plan);
  const alertTitle = alert?.kind === 'unassigned' ? 'No subscription assigned' : alert?.kind === 'expired' ? 'Subscription expired' :
    alert?.kind === 'grace' ? `${plan} grace period` : alert?.kind === 'trial' ? `${plan} trial ending soon` : `${plan} renewal due soon`;
  const title = unavailable ? 'Checking access' : showDetails && s ? `${planLabel(s.plan)} · ${statusText}` : alert ? alertTitle : 'Editing restricted';
  const end = admin ? dateLabel(alert?.date ?? (showDetails ? entitlementEnd(s) : null)) : null;
  const datePrefix = alert?.kind === 'expired' ? 'Access ended' : alert?.kind === 'grace' ? 'Grace ends' :
    alert?.kind === 'trial' ? 'Trial ends' : alert?.kind === 'payment' ? 'Paid term ends' :
      s?.status === 'GRACE' ? 'Grace ends' : s?.status === 'TRIAL' ? 'Trial ends' : 'Paid until';
  const details = unavailable ? sub.error ? 'Unable to verify access. Editing is paused; retry when connected.' : 'Checking current access. Editing is paused.' :
    blocked ? 'Available school records are read-only. Contact your school administrator.' :
    alert?.kind === 'grace' ? 'Renew before grace ends to keep editing.' :
    alert?.kind === 'trial' ? 'Contact Zentara if you want to continue the trial features.' :
    alert?.kind === 'payment' ? 'Arrange renewal before the paid term ends.' : null;
  return <View style={[styles.banner, warning&&styles.warning,critical&&styles.critical]} accessibilityLiveRegion="polite">
    <View style={{flex:1}}>
      <Text style={[styles.title,warning&&styles.warningText,critical&&styles.criticalText]}>{title}</Text>
      {!unavailable&&end&&<Text style={styles.detail}>{datePrefix}: {end}</Text>}
      {details&&<Text style={styles.detail}>{details}</Text>}
      {showDetails&&s?.periodEnd&&s.status==='TRIAL'&&<Text style={styles.detail}>Paid {planLabel(s.paidPlan)} term ends: {dateLabel(s.periodEnd)}</Text>}
      {showDetails&&s?.nextPlan&&s.nextPeriodStart&&<Text style={styles.detail}>Next paid term recorded: {planLabel(s.nextPlan)} · {dateLabel(s.nextPeriodStart)} – {dateLabel(s.nextPeriodEnd??null)}</Text>}
    </View>
    {(showDetails||warning)&&<TouchableOpacity onPress={()=>void sub.refresh(true,true)} accessibilityRole="button" accessibilityLabel="Refresh access" style={styles.refresh}><Ionicons name="refresh" size={21} color={critical?Colors.danger:warning?Colors.warning:Colors.primary}/></TouchableOpacity>}
  </View>;

}

/** Preserve reading/filtering/navigation when the server says history is readable;
 * completely locked screens never mount or issue their underlying requests. */
export function SubscriptionPage({ feature, profile = false, dashboard = false, children }: {
  feature?: Feature; profile?: boolean; dashboard?: boolean; children: React.ReactNode;
}) {
  const sub = useSubscription();
  const { user } = useAuth();
  if (profile) return <View style={styles.page}><SubscriptionBanner dashboard={dashboard} />{children}</View>;
  if (sub.loading) return <View style={styles.locked}><ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.lockText}>Checking school access…</Text></View>;
  if (!sub.canReadWorkspace(user?.role) || (feature && !sub.canRead(feature))) {
    const unknown = !sub.entitlement;
    return (
      <View style={styles.page}>
        <SubscriptionBanner dashboard={dashboard} />
        <View style={styles.locked}>
          <View style={styles.iconBox}><Ionicons name={unknown ? 'cloud-offline-outline' : 'lock-closed-outline'} size={30} color={Colors.primary} /></View>
          <Text style={styles.lockTitle}>{unknown ? 'Access unavailable' : 'This feature is not available'}</Text>
          <Text style={styles.lockText}>{unknown ? 'Connect to the server and retry to check access.' : 'These records are unavailable. Contact your school administrator.'}</Text>
          <TouchableOpacity onPress={() => void sub.refresh(true, true)} accessibilityRole="button" style={styles.retry}><Text style={styles.retryText}>Check access again</Text></TouchableOpacity>
        </View>
      </View>
    );
  }
  return <View style={styles.page}><SubscriptionBanner dashboard={dashboard} />{children}</View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: Colors.surface },
  banner: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.primaryTint, borderBottomWidth: 1, borderBottomColor: Colors.border, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.lg, gap: Spacing.sm },
  warning: { backgroundColor: Colors.warningBg },
  critical: { backgroundColor: Colors.dangerBg },
  criticalText: { color: Colors.danger },
  title: { color: Colors.primaryDark, fontSize: FontSize.sm, fontWeight: '700' },
  warningText: { color: Colors.warning },
  detail: { marginTop: 2, fontSize: FontSize.xs, color: Colors.textMuted, lineHeight: 18 },
  refresh: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  locked: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface, padding: Spacing.xxl, gap: Spacing.md },
  iconBox: { padding: Spacing.lg, borderRadius: Radius.lg, backgroundColor: Colors.primaryTint },
  lockTitle: { fontSize: FontSize.lg, color: Colors.text, fontWeight: '700', textAlign: 'center' },
  lockText: { color: Colors.textMuted, fontSize: FontSize.md, textAlign: 'center' },
  retry: { backgroundColor: Colors.primary, paddingHorizontal: Spacing.lg, minHeight: 44, justifyContent: 'center', borderRadius: Radius.md },
  retryText: { color: Colors.white, fontWeight: '600', fontSize: FontSize.sm },
});
