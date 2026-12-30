import { useRefreshOnFocus } from '../../hooks/useRefreshOnFocus';
import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TouchableOpacity, RefreshControl, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../hooks/useAuth';
import { useSubscription } from '../../hooks/useSubscription';
import { api, getErrorMessage } from '../../api/client';
import { Card, ErrorState, LoadingScreen, Row, Divider } from '../../components/ui';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../theme';
import { countStatuses, unsavedCount, type ServerRecord } from '../../utils/attendanceForm';
import { getTodayBS } from '../../utils/bsDate';

interface ClassSection {
  sectionId: string;
  sectionName: string;
  gradeName: string;
  academicYearId: string;
}

interface TeacherAssignments {
  classTeacherSections?: ClassSection[];
  subjectAssignments?: unknown[];
}

type AttendanceCount = { present: number; total: number; unmarked: number };

const quickActionGroups = [
  {
    title: 'Classroom',
    actions: [
      { label: 'Take Attendance', icon: 'checkmark-circle', screen: 'Attendance', color: '#18754C', tint: '#E8F6EF' },
      { label: 'My Students', icon: 'people', screen: 'Students', color: '#2455A4', tint: '#EAF1FE' },
      { label: 'Homework', icon: 'book', screen: 'Homework', color: '#995318', tint: '#FFF1E2' },
    ],
  },
  {
    title: 'Exams and Results',
    actions: [
      { label: 'Enter Marks', icon: 'create', screen: 'Marks', color: '#6941B0', tint: '#F1EBFC' },
      { label: 'Exam Routine', icon: 'time', screen: 'ExamRoutine', color: '#147483', tint: '#E4F5F7' },
      { label: 'Results', icon: 'stats-chart', screen: 'Results', color: '#494FA2', tint: '#EDEFFE' },
      { label: 'Observations', icon: 'star', screen: 'Observations', color: '#896006', tint: '#FFF5D7' },
      { label: 'Report Cards', icon: 'document-text', screen: 'ReportCards', color: '#22657B', tint: '#E7F3F8' },
    ],
  },
  {
    title: 'School',
    actions: [
      { label: 'Notices', icon: 'megaphone', screen: 'Notices', color: '#AD453E', tint: '#FDECE9' },
      { label: 'Calendar', icon: 'calendar', screen: 'Calendar', color: '#9D3C70', tint: '#FBEAF4' },
    ],
  },
] satisfies {
  title: string;
  actions: {
    label: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    screen: string;
    color: string;
    tint: string;
  }[];
}[];

export default function TeacherDashboard({ navigation }: any) {
  const { user, logout } = useAuth();
  const sub = useSubscription();
  const canEdit = sub.canWrite('CORE');
  const { width, fontScale } = useWindowDimensions();
  const [data, setData] = useState<TeacherAssignments | null>(null);
  const [attendance, setAttendance] = useState<Partial<Record<string, AttendanceCount | null>>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchId = useRef(0);

  const fetchData = async () => {
    const id = ++fetchId.current;
    try {
      const assignments = await api.get<TeacherAssignments>('/teacher-assignments/my');
      if (id !== fetchId.current) return;
      setAttendance({});
      setData(assignments);
      setError(null);
      setLoading(false);

      const sections = assignments.classTeacherSections ?? [];
      const date = getTodayBS();
      const results = await Promise.allSettled(sections.map(async ({ sectionId, academicYearId }) => {
        const records = await api.get<ServerRecord[]>('/daily-attendance', { sectionId, date, academicYearId });
        return { present: countStatuses(records).present, total: records.length, unmarked: unsavedCount(records) };
      }));
      if (id !== fetchId.current) return;
      setAttendance(Object.fromEntries(sections.map(({ sectionId }, index) => {
        const result = results[index];
        return [sectionId, result.status === 'fulfilled' ? result.value : null];
      })));
    } catch (err) {
      if (id === fetchId.current) setError(getErrorMessage(err));
    } finally {
      if (id === fetchId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  useEffect(() => { fetchData(); }, []);
  useRefreshOnFocus(fetchData);

  if (loading) return <LoadingScreen />;
  if (error && !data) return <ErrorState message={error} onRetry={() => { setLoading(true); fetchData(); }} />;

  const sections = data?.classTeacherSections || [];
  const hasSubjectAssignments = !!data?.subjectAssignments?.length;
  const tileWidth = width < 360 || fontScale > 1.3 ? styles.tileWide : styles.tileStandard;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchData(); }} />}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1, marginRight: Spacing.md }}>
          <Text style={styles.greeting}>Welcome back,</Text>
          <Text style={styles.name}>{user?.teacher?.name || user?.email}</Text>
        </View>
        <TouchableOpacity onPress={logout} style={styles.logoutBtn}>
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </View>

      {sections.length > 0 && (
        <View style={styles.attendanceSummary}>
          <Text accessibilityRole="header" style={styles.sectionLabel}>Today’s Attendance</Text>
          <Card>
            {sections.map((section, index) => {
              const count = attendance[section.sectionId];
              const hasMarks = !!count && count.unmarked < count.total;
              const label = hasMarks ? `${count.present}/${count.total} present`
                : count === undefined ? 'Loading…'
                : count === null ? 'Unavailable'
                : count.total === 0 ? 'No students' : 'Not recorded yet';
              return (
                <View key={section.sectionId}>
                  {index > 0 && <Divider />}
                  <Row style={styles.attendanceRow}>
                    <Text style={styles.attendanceClass}>{section.gradeName}-{section.sectionName}</Text>
                    <View style={styles.attendanceStatus}>
                      <Text style={[styles.sectionMeta, hasMarks && styles.attendanceCount]}>{label}</Text>
                      {hasMarks && count.unmarked > 0 && (
                        <Text style={styles.sectionMeta}>{count.unmarked} unmarked</Text>
                      )}
                    </View>
                  </Row>
                </View>
              );
            })}
          </Card>
        </View>
      )}

      <Text accessibilityRole="header" style={styles.sectionLabel}>Quick Actions</Text>
      <View style={styles.actionGroups}>
        {quickActionGroups.map((group) => (
          <View key={group.title}>
            <Text accessibilityRole="header" style={styles.actionGroupTitle}>{group.title}</Text>
            <View style={styles.actionGrid}>
              {group.actions.filter(action => sub.canRead(action.screen === 'Observations' ? 'OBSERVATIONS' : 'CORE')).map((action) => (
                <Pressable
                  key={action.screen}
                  accessibilityRole="button"
                  accessibilityLabel={!canEdit && action.screen === 'Attendance' ? 'View Attendance' : !canEdit && action.screen === 'Marks' ? 'View Marks' : action.label}
                  onPress={() => navigation.navigate(action.screen)}
                  style={({ pressed }) => [
                    styles.actionTile,
                    tileWidth,
                    pressed && styles.actionPressed,
                  ]}
                >
                  <View style={[styles.actionIcon, { backgroundColor: action.tint }]}>
                    <Ionicons name={action.icon} size={22} color={action.color} />
                  </View>
                  <Text style={styles.actionLabel}>{!canEdit && action.screen === 'Attendance' ? 'View Attendance' : !canEdit && action.screen === 'Marks' ? 'View Marks' : action.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
      </View>

      {/* My Sections */}
      {sections.length > 0 && (
        <>
          <Text style={styles.sectionLabel}>My Class Sections</Text>
          <Card>
            {sections.map((sec, i) => (
              <View key={sec.sectionId}>
                {i > 0 && <Divider />}
                <Row style={styles.sectionRow}>
                  <View style={styles.sectionBadge}>
                    <Text style={styles.sectionBadgeText}>
                      {sec.gradeName}-{sec.sectionName}
                    </Text>
                  </View>
                  <Text style={styles.sectionMeta}>Class Teacher</Text>
                </Row>
              </View>
            ))}
          </Card>
        </>
      )}

      {sections.length === 0 && !hasSubjectAssignments && (
        <Card style={styles.emptyCard}>
          <Text style={styles.emptyText}>No assignments yet. Contact admin to get assigned to sections.</Text>
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },

  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Spacing.xl },
  greeting: { fontSize: FontSize.sm, color: Colors.textMuted },
  name: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, color: Colors.text, marginTop: 2 },
  logoutBtn: { paddingHorizontal: Spacing.md, paddingVertical: Spacing.xs, backgroundColor: Colors.primaryTint, minHeight: 44, justifyContent: 'center', borderRadius: Radius.md },
  logoutText: { fontSize: FontSize.sm, color: Colors.primaryDark, fontWeight: FontWeight.semibold },

  attendanceSummary: { marginBottom: Spacing.lg },
  attendanceRow: { justifyContent: 'space-between', gap: Spacing.md, paddingVertical: Spacing.xs },
  attendanceClass: { flex: 1, fontSize: FontSize.md, fontWeight: FontWeight.semibold, color: Colors.text },
  attendanceStatus: { flexShrink: 1, alignItems: 'flex-end' },
  attendanceCount: { color: Colors.primary, fontSize: FontSize.md, fontWeight: FontWeight.semibold },

  sectionLabel: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold, color: Colors.text, marginBottom: Spacing.sm, marginTop: Spacing.xs },

  actionGroups: { gap: Spacing.lg, marginBottom: Spacing.xl },
  actionGroupTitle: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.textMuted, marginBottom: Spacing.sm },
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: '2%', rowGap: Spacing.sm },
  actionTile: {
    minHeight: 116, alignItems: 'center', justifyContent: 'center', gap: Spacing.sm,
    padding: Spacing.sm, backgroundColor: Colors.white,
    borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md,
  },
  tileStandard: { width: '32%' },
  tileWide: { width: '49%' },
  actionPressed: { backgroundColor: Colors.primaryTint },
  actionIcon: { width: 38, height: 38, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { textAlign: 'center', fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.text },

  sectionRow: { justifyContent: 'space-between', paddingVertical: Spacing.xs },
  sectionBadge: { backgroundColor: Colors.primaryTint, paddingHorizontal: Spacing.sm, paddingVertical: 3, borderRadius: Radius.sm },
  sectionBadgeText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.primary },
  sectionMeta: { fontSize: FontSize.sm, color: Colors.textMuted },

  emptyCard: { alignItems: 'center', paddingVertical: Spacing.xxl },
  emptyText: { fontSize: FontSize.md, color: Colors.textMuted, textAlign: 'center', lineHeight: 22 },
});
