import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from 'react-native';
import { api, getErrorMessage } from '../../api/client';
import { useSubscription } from '../../hooks/useSubscription';
import { Button, Card, EmptyState, ErrorState, LoadingScreen } from '../../components/ui';
import BSDatePicker from '../../components/BSDatePicker';
import { useRefreshOnFocus } from '../../hooks/useRefreshOnFocus';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../theme';
import {
  ResultStatus, SubjectRow, statusInfo, availableAction, missingLine, progressFraction,
} from '../../utils/resultsView';

// Class teacher: see how complete a section's marks are for an exam, then mark it complete
// or reopen it for entry.

interface ClassSection { assignmentId: string; sectionId: string; sectionName: string; gradeId: string; gradeName: string; academicYearId: string }
interface ExamType { id: string; name: string }
interface AttendanceDates { startDate: string; endDate: string }
interface AttendancePeriod extends AttendanceDates { savedAt: string }
interface AttendanceDraft extends AttendanceDates { original: AttendanceDates; expectedSavedAt?: string }
type AcademicYearDates = { startDate?: string | null; endDate?: string | null };
type AcademicYear = AcademicYearDates & { id: string; yearBS: string };
interface StatusData {
  attendance: AttendancePeriod | null;
  suggestedAttendance: AttendanceDates | null;
  status: ResultStatus;
  markedReadyBy: string | null;
  completeness: { totalStudents: number; totalSubjects: number; subjectsComplete: number; missingCount: number; bySubject: SubjectRow[] };
}

function ReportCardAttendance({ sectionId, examTypeId, saved, suggested, yearDates, onSaved }: {
  sectionId: string; examTypeId: string; saved: AttendancePeriod | null; suggested: AttendanceDates | null;
  yearDates: AcademicYearDates | null;
  onSaved: (snapshot: AttendancePeriod) => void;
}) {
  const { canWrite } = useSubscription();
  const canEdit = canWrite('CORE');
  const [draft, setDraft] = useState<AttendanceDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const defaults = { startDate: saved?.startDate ?? suggested?.startDate ?? '', endDate: saved?.endDate ?? suggested?.endDate ?? '' };
  const { startDate, endDate } = (canEdit ? draft : null) ?? defaults;
  const stale = !!draft && draft.expectedSavedAt !== saved?.savedAt;
  const reversed = !!startDate && !!endDate && startDate > endDate;
  const yearStart = yearDates?.startDate?.replace(/-/g, '/');
  const yearEnd = yearDates?.endDate?.replace(/-/g, '/');
  const outsideYear = [startDate, endDate].some(date =>
    !!date && ((!!yearStart && date < yearStart) || (!!yearEnd && date > yearEnd)));
  const canSave = canEdit && !!draft && !stale && !!startDate && !!endDate && !reversed && !outsideYear;

  const changeDate = (field: keyof AttendanceDates, value: string) => {
    if (!canEdit) return;
    setDraft(current => {
      const next = {
        ...(current ?? { ...defaults, original: defaults, expectedSavedAt: saved?.savedAt }),
        [field]: value,
      };
      return next.startDate === next.original.startDate && next.endDate === next.original.endDate ? null : next;
    });
  };

  const discardEdits = () => {
    setDraft(null);
    setSaveError(null);
  };

  const save = async () => {
    if (!draft || !canSave || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await api.post<AttendancePeriod & { studentCount: number }>('/result-status/attendance', {
        sectionId, examTypeId, startDate, endDate,
        ...(draft.expectedSavedAt ? { expectedSavedAt: draft.expectedSavedAt } : {}),
      });
      onSaved(result);
      discardEdits();
      Alert.alert('Attendance saved', `Saved report-card attendance for ${result.studentCount} students.`);
    } catch (err) {
      setSaveError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card style={styles.card}>
      <Text style={styles.statusTitle}>Report-card attendance</Text>
      {!canEdit && !saved && suggested && <Text style={styles.statusDetail}>Suggested dates only; no report-card attendance dates have been saved.</Text>}
      <BSDatePicker label="Start date (BS)" value={startDate} initialDate={endDate} onChange={value => changeDate('startDate', value)} disabled={saving || !canEdit} />
      {!startDate && <Text style={styles.statusDetail}>The attendance register has no suggested start date for this terminal.</Text>}
      <BSDatePicker label="End date (BS)" value={endDate} initialDate={startDate} onChange={value => changeDate('endDate', value)} disabled={saving || !canEdit} />
      {!endDate && <Text style={styles.statusDetail}>No end date was suggested. Choose an end date from the register.</Text>}
      {reversed && <Text style={styles.dateError}>Choose an end date on or after the start date.</Text>}
      {outsideYear && <Text style={styles.dateError}>Choose dates within this class’s academic year.</Text>}
      {canEdit && stale && <Text accessibilityLiveRegion="polite" style={styles.dateError}>Saved attendance was updated elsewhere. Cancel your changes to see the latest dates.</Text>}
      {saveError && <Text accessibilityLiveRegion="polite" style={styles.dateError}>{saveError}</Text>}
      {canEdit && draft && (
        <>
          <Button title="Save date changes" onPress={save} loading={saving} disabled={!canSave} style={styles.actionBtn} />
          <Button title="Cancel date changes" onPress={discardEdits} variant="outline" disabled={saving} style={styles.actionBtn} />
        </>
      )}
    </Card>
  );
}

const TONE: Record<string, string> = { muted: Colors.textMuted, info: Colors.primary, success: Colors.success };

export default function ResultsScreen() {
  const { canWrite } = useSubscription();
  const canEdit = canWrite('CORE');
  const [year, setYear] = useState<AcademicYear | null>(null);
  const [sections, setSections] = useState<ClassSection[]>([]);
  const [examTypes, setExamTypes] = useState<ExamType[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [examId, setExamId] = useState('');
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [status, setStatus] = useState<(StatusData & { selection: string }) | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);

  const init = async (pullToRefresh = false) => {
    if (pullToRefresh) setRefreshing(true);
    else setInitLoading(true);
    requestId.current++;
    setStatus(null);
    setStatusLoading(false);
    setStatusError(null);
    setInitError(null);
    try {
      const [activeYear, assignments] = await Promise.all([
        api.get<AcademicYear | null>('/academic-years/active'),
        api.get<{ classTeacherSections?: ClassSection[] }>('/teacher-assignments/my'),
      ]);
      const secs = activeYear
        ? (assignments.classTeacherSections ?? []).filter(item => item.academicYearId === activeYear.id)
        : [];
      const exams = activeYear && secs.length > 0
        ? await api.get<ExamType[]>('/exam-types', { academicYearId: activeYear.id })
        : [];
      setYear(activeYear);
      setSections(secs);
      setSectionId(prev => secs.some(item => item.sectionId === prev) ? prev : secs[0]?.sectionId ?? '');
      setExamTypes(exams);
      setExamId(prev => exams.some(item => item.id === prev) ? prev : exams[0]?.id ?? '');
    } catch (err) {
      setInitError(getErrorMessage(err));
    } finally {
      setInitLoading(false);
      setRefreshing(false);
    }
  };
  useEffect(() => { init(); }, []);
  useRefreshOnFocus(() => init());

  // The buttons below write, so a late response for a previous selection must never be shown
  // under the new one (it could lead to marking the wrong class complete).
  const selection = `${sectionId}/${examId}`;
  const loadStatus = useCallback(async () => {
    if (!year || !sectionId || !examId) { setStatus(null); return; }
    const mine = ++requestId.current;
    setStatusLoading(true);
    setStatusError(null);
    setStatus(null);
    try {
      const data = await api.get<StatusData>(`/result-status/section/${sectionId}/${examId}`);
      if (mine === requestId.current) setStatus({ ...data, selection });
    } catch (err) {
      if (mine === requestId.current) setStatusError(getErrorMessage(err));
    } finally {
      if (mine === requestId.current) setStatusLoading(false);
    }
  }, [sectionId, examId, year, selection]);
  useEffect(() => { loadStatus(); }, [loadStatus]);
  const currentStatus = status?.selection === selection ? status : null;

  const act = async (path: 'ready' | 'reopen') => {
    if (!canEdit) return;
    const selectionRequest = requestId.current;
    setSaving(true);
    try {
      await api.post(`/result-status/${path}`, { sectionId, examTypeId: examId });
      if (requestId.current === selectionRequest) await loadStatus();
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (initLoading) return <LoadingScreen />;
  if (initError) return <ErrorState message={initError} onRetry={() => init()} />;
  if (!year) return <EmptyState icon="📋" message="The school has no active academic year." />;
  if (sections.length === 0) return <EmptyState icon="📋" message={`You have no class-teacher assignments for ${year.yearBS} BS.`} />;

  const c = currentStatus?.completeness;
  const info = status ? statusInfo(status.status, status.markedReadyBy) : null;
  const action = status ? availableAction(status.status) : null;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => init(true)} />}
    >
      <Text style={styles.statusTitle}>Academic year {year.yearBS} BS</Text>
      <Text style={styles.intro}>{canEdit ? 'Check for missing marks and mark entry complete when ready.' : 'View saved results and missing marks.'}</Text>

      {sections.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow} style={styles.pills}>
          {sections.map(s => (
            <TouchableOpacity key={s.sectionId} style={[styles.pill, sectionId === s.sectionId && styles.pillActive]} onPress={() => setSectionId(s.sectionId)}>
              <Text style={[styles.pillText, sectionId === s.sectionId && styles.pillTextActive]}>{s.gradeName}-{s.sectionName}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow} style={styles.pills}>
        {examTypes.map(et => (
          <TouchableOpacity key={et.id} style={[styles.pill, examId === et.id && styles.pillActive]} onPress={() => setExamId(et.id)}>
            <Text style={[styles.pillText, examId === et.id && styles.pillTextActive]}>{et.name}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {statusLoading && <Text style={styles.muted}>Loading…</Text>}
      {statusError && <ErrorState message={statusError} onRetry={() => loadStatus()} />}

      {currentStatus && c && info && (
        <>
          <ReportCardAttendance
            key={currentStatus.selection}
            sectionId={sectionId}
            examTypeId={examId}
            saved={currentStatus.attendance}
            suggested={currentStatus.suggestedAttendance}
            yearDates={year}
            onSaved={attendance => setStatus(current =>
              current?.selection === selection && (!current.attendance || current.attendance.savedAt <= attendance.savedAt)
                ? { ...current, attendance, suggestedAttendance: null }
                : current
            )}
          />
          <Card style={styles.card}>
            <Text style={[styles.statusTitle, { color: TONE[info.tone] }]}>{info.title}</Text>
            <Text style={styles.statusDetail}>{info.detail}</Text>
            {canEdit && action === 'ready' && <Button title="Mark complete" onPress={() => act('ready')} loading={saving} style={styles.actionBtn} />}
            {canEdit && action === 'reopen' && <Button title="Re-open for entry" variant="outline" onPress={() => act('reopen')} loading={saving} style={styles.actionBtn} />}
          </Card>

          <Card style={styles.card}>
            <View style={styles.progressHead}>
              <Text style={styles.progressTitle}>{c.subjectsComplete} of {c.totalSubjects} subjects fully entered</Text>
              <Text style={[styles.progressNote, { color: c.missingCount === 0 ? Colors.success : Colors.warning }]}>
                {c.missingCount === 0 ? 'Nothing missing' : `${c.missingCount} marks missing`}
              </Text>
            </View>
            <View style={styles.track}>
              <View style={[styles.fill, {
                width: `${progressFraction(c.subjectsComplete, c.totalSubjects) * 100}%`,
                backgroundColor: c.subjectsComplete === c.totalSubjects ? Colors.success : Colors.warning,
              }]} />
            </View>
            {c.missingCount > 0 && currentStatus.status === 'DRAFT' && (
              <Text style={styles.hint}>You can still mark this complete — some gaps are legitimate, like a student who joined after the exam.</Text>
            )}
            {c.bySubject.map(s => {
              const missing = missingLine(s);
              return (
                <View key={s.subjectId} style={styles.subjectRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.subjectName}>{s.subjectName}{s.isOptional ? '  · optional' : ''}</Text>
                    {missing && <Text style={styles.missing}>{missing}</Text>}
                  </View>
                  <Text style={[styles.count, { color: s.entered === s.expected ? Colors.success : Colors.warning }]}>{s.entered}/{s.expected}</Text>
                </View>
              );
            })}
          </Card>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
  intro: { fontSize: FontSize.sm, color: Colors.textMuted, marginBottom: Spacing.md, lineHeight: 20 },
  pills: { marginBottom: Spacing.md },
  pillRow: { gap: Spacing.sm, flexDirection: 'row' },
  pill: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Spacing.lg, paddingVertical: Spacing.xs, borderRadius: Radius.full, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border },
  pillActive: { backgroundColor: Colors.primaryTint, borderColor: Colors.primary },
  pillText: { fontSize: FontSize.sm, color: Colors.textMuted },
  pillTextActive: { color: Colors.primaryDark, fontWeight: FontWeight.medium },
  muted: { color: Colors.textMuted, textAlign: 'center', padding: Spacing.lg },
  card: { marginBottom: Spacing.md },
  statusTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  statusDetail: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 4, lineHeight: 20 },
  dateError: { fontSize: FontSize.sm, color: Colors.danger, marginTop: Spacing.sm },
  actionBtn: { marginTop: Spacing.md },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm, gap: Spacing.sm },
  progressTitle: { flex: 1, fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.text },
  progressNote: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold },
  track: { height: 8, backgroundColor: Colors.borderLight, borderRadius: 4, overflow: 'hidden', marginBottom: Spacing.md },
  fill: { height: 8, borderRadius: 4 },
  hint: { fontSize: FontSize.xs, color: Colors.textMuted, marginBottom: Spacing.sm, lineHeight: 18 },
  subjectRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, borderTopWidth: 1, borderTopColor: Colors.borderLight, paddingVertical: Spacing.sm },
  subjectName: { fontSize: FontSize.md, color: Colors.text, fontWeight: FontWeight.medium },
  missing: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  count: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
});
