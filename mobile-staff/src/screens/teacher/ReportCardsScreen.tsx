import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { api, getErrorMessage } from '../../api/client';
import { Button, Card, EmptyState, ErrorState, LoadingScreen } from '../../components/ui';
import { useRefreshOnFocus } from '../../hooks/useRefreshOnFocus';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../theme';
import { RosterStudent, sortRoster } from '../../utils/studentList';
import { studentReportPath, type ExamRef, type StudentReport } from '../../utils/reportCards';

interface ClassSection { sectionId: string; sectionName: string; gradeName: string; academicYearId: string }

export default function ReportCardsScreen() {
  const [sections, setSections] = useState<ClassSection[]>([]);
  const [exams, setExams] = useState<ExamRef[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [examId, setExamId] = useState('');
  const [students, setStudents] = useState<RosterStudent[]>([]);
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<RosterStudent | null>(null);
  const [report, setReport] = useState<StudentReport | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const requestId = useRef(0);
  const reportRequestId = useRef(0);

  const section = sections.find(s => s.sectionId === sectionId);
  const exam = exams.find(e => e.id === examId);

  const init = async () => {
    setInitLoading(true);
    setInitError(null);
    try {
      const data = await api.get<{ classTeacherSections?: ClassSection[] }>('/teacher-assignments/my');
      const secs: ClassSection[] = data.classTeacherSections || [];
      setSections(secs);
      setSectionId(prev => secs.some(item => item.sectionId === prev) ? prev : secs[0]?.sectionId ?? '');
    } catch (err) {
      setInitError(getErrorMessage(err));
    } finally {
      setInitLoading(false);
    }
  };
  useEffect(() => { init(); }, []);

  const loadSection = useCallback(async () => {
    if (!section) return;
    const mine = ++requestId.current;
    setLoading(true);
    setError(null);
    setStudents([]);
    setExams([]);
    try {
      const [roster, examTypes] = await Promise.all([
        api.get<RosterStudent[]>(`/students?sectionId=${section.sectionId}`),
        api.get<ExamRef[]>(`/exam-types?academicYearId=${section.academicYearId}`),
      ]);
      if (mine === requestId.current) {
        setStudents(roster);
        setExams(examTypes);
        setExamId(prev => examTypes.some(item => item.id === prev) ? prev : examTypes[0]?.id ?? '');
      }
    } catch (err) {
      if (mine === requestId.current) setError(getErrorMessage(err));
    } finally {
      if (mine === requestId.current) setLoading(false);
    }
  }, [section]);
  useEffect(() => { void loadSection(); }, [loadSection]);

  const sorted = useMemo(() => sortRoster(students), [students]);

  const openStudent = async (student: RosterStudent) => {
    if (!section || !exam) return;
    const mine = ++reportRequestId.current;
    setSelectedStudent(student);
    setReport(null);
    setReportError(null);
    try {
      const data = await api.get<StudentReport>(studentReportPath(exam, student.id, section.academicYearId));
      if (mine === reportRequestId.current) setReport(data);
    } catch (err) {
      if (mine === reportRequestId.current) setReportError(getErrorMessage(err));
    }
  };

  const closeReport = () => {
    reportRequestId.current++;
    setSelectedStudent(null);
  };

  useRefreshOnFocus(() => {
    if (selectedStudent) void openStudent(selectedStudent);
  });

  if (initLoading) return <LoadingScreen />;
  if (initError) return <ErrorState message={initError} onRetry={init} />;
  if (sections.length === 0) return <EmptyState icon="📄" message="You are not a class teacher of any section." />;

  if (selectedStudent) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <Button title="Back to students" variant="outline" onPress={closeReport} style={styles.card} />
        {reportError ? <ErrorState message={reportError} onRetry={() => void openStudent(selectedStudent)} />
          : report ? <ReportView report={report} />
          : <ActivityIndicator accessibilityLabel="Loading report card" color={Colors.primary} />}
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {sections.length > 1 && (
        <Pills items={sections.map(s => ({ id: s.sectionId, label: `${s.gradeName}-${s.sectionName}` }))} value={sectionId} onPick={setSectionId} />
      )}
      <Pills items={exams.map(e => ({ id: e.id, label: e.name }))} value={examId} onPick={setExamId} />

      {exam && <Text style={styles.hint}>Select a student to view their report card.</Text>}

      {loading && <Text style={styles.muted}>Loading…</Text>}
      {error && <ErrorState message={error} onRetry={loadSection} />}

      {exam && sorted.map(s => (
        <TouchableOpacity key={s.id} activeOpacity={0.7} onPress={() => void openStudent(s)} accessibilityLabel={`Open report card for ${s.name}`}>
          <Card style={styles.card}>
            <View style={styles.row}>
              <View style={styles.roll}><Text style={styles.rollText}>{s.rollNo ?? '–'}</Text></View>
              <Text style={styles.name}>{s.name}</Text>
              <Text style={styles.open}>View ›</Text>
            </View>
          </Card>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

function ReportView({ report }: { report: StudentReport }) {
  const { student, attendance, finalTermAttendance } = report;
  const placement = [student.className, student.section && `Section ${student.section}`].filter(Boolean).join(' · ');
  return (
    <Card>
      <Text style={styles.reportTitle}>{student.name}</Text>
      <Text style={styles.hint}>{report.examType} · {report.academicYear} B.S.</Text>
      <Text style={styles.hint}>{placement}{student.rollNo != null ? ` · Roll ${student.rollNo}` : ''}</Text>
      <View style={styles.subjectRow}>
        <Text style={styles.name}>Subject</Text>
        <Text style={styles.resultCell}>Credit</Text>
        <Text style={styles.resultCell}>Grade</Text>
        <Text style={styles.resultCell}>GP</Text>
      </View>
      {report.subjects.map((subject, index) => (
        <View key={index} style={styles.subjectRow}>
          <Text style={styles.name}>{subject.subjectName}</Text>
          <Text style={styles.resultCell}>{subject.creditHour}</Text>
          <Text style={styles.resultCell}>{subject.isAbsent ? 'AB' : subject.notEntered ? '—' : subject.finalGrade ?? '—'}</Text>
          <Text style={styles.resultCell}>{subject.isAbsent || subject.notEntered ? '—' : subject.gradePoint ?? '—'}</Text>
        </View>
      ))}
      <Text style={styles.summary}>GPA: {report.incomplete ? '—' : report.overallGpa ?? '—'}</Text>
      {!!finalTermAttendance && <Text style={styles.hint}>Final term attendance: {finalTermAttendance.presentDays}/{finalTermAttendance.totalDays}</Text>}
      {!!attendance && <Text style={styles.hint}>{report.isTermReport ? 'Attendance' : 'Annual attendance'}: {attendance.presentDays}/{attendance.totalDays}</Text>}
      {report.annualAttendancePending && <Text style={styles.hint}>Annual attendance pending</Text>}
      {report.isTermReport === false && report.promoted === true && <Text style={styles.hint}>{report.promotedTo ? `Promoted to ${report.promotedTo}` : "Promoted"}</Text>}
    </Card>
  );
}

function Pills({ items, value, onPick }: { items: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow} style={styles.pills}>
      {items.map(i => (
        <TouchableOpacity key={i.id} style={[styles.pill, value === i.id && styles.pillActive]} onPress={() => onPick(i.id)}>
          <Text style={[styles.pillText, value === i.id && styles.pillTextActive]}>{i.label}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
  pills: { marginBottom: Spacing.md },
  pillRow: { gap: Spacing.sm, flexDirection: 'row' },
  pill: { paddingHorizontal: Spacing.lg, paddingVertical: Spacing.xs, borderRadius: Radius.full, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border },
  pillActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  pillText: { fontSize: FontSize.sm, color: Colors.textMuted },
  pillTextActive: { color: Colors.white, fontWeight: FontWeight.medium },
  reportTitle: { fontSize: FontSize.xl, fontWeight: FontWeight.bold, color: Colors.primary, marginBottom: Spacing.sm },
  subjectRow: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: Colors.border, paddingVertical: Spacing.md },
  resultCell: { width: 46, textAlign: 'center', color: Colors.text },
  summary: { fontSize: FontSize.md, fontWeight: FontWeight.bold, marginTop: Spacing.md, marginBottom: Spacing.sm, color: Colors.primary },
  hint: { fontSize: FontSize.xs, color: Colors.textMuted, marginBottom: Spacing.md, lineHeight: 18 },
  muted: { color: Colors.textMuted, textAlign: 'center', padding: Spacing.lg, fontSize: FontSize.sm },
  card: { marginBottom: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: 36 },
  roll: { minWidth: 34, height: 34, borderRadius: 17, backgroundColor: Colors.primary + '14', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  rollText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.primary },
  name: { flex: 1, fontSize: FontSize.md, fontWeight: FontWeight.medium, color: Colors.text },
  open: { color: Colors.primary, fontWeight: FontWeight.semibold, fontSize: FontSize.sm },
});
