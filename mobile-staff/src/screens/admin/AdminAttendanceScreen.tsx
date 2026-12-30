import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, getErrorMessage } from '../../api/client';
import { EmptyState, ErrorState, LoadingScreen } from '../../components/ui';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../../theme';
import { countStatuses, type ServerRecord } from '../../utils/attendanceForm';
import { formatBSDateLong, getTodayBS } from '../../utils/bsDate';

interface Option { id: string; name: string }
interface Grade extends Option { sections: Option[] }
interface Catalog { yearId: string | null; grades: Grade[] }

const filters = [
  { label: 'Absent', status: 'ABSENT', color: Colors.danger },
  { label: 'Present', status: 'PRESENT', color: Colors.success },
  { label: 'Unmarked', status: null, color: Colors.textMuted },
] as const;

type Filter = (typeof filters)[number];
type AttendanceLoad = { key: string; records: ServerRecord[]; error?: string };

export default function AdminAttendanceScreen() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [gradeId, setGradeId] = useState('');
  const [sectionChoice, setSectionChoice] = useState('');
  const [filter, setFilter] = useState<Filter>(filters[0]);
  const [date, setDate] = useState(getTodayBS);
  const [refreshing, setRefreshing] = useState(false);
  const [reload, setReload] = useState(0);
  const [attendance, setAttendance] = useState<AttendanceLoad | null>(null);

  useEffect(() => {
    let ignore = false;
    const load = async () => {
      setCatalogError(null);
      try {
        const year = await api.get<{ id: string } | null>('/academic-years/active');
        const grades = year ? await api.get<Grade[]>('/grades', { academicYearId: year.id }) : [];
        if (!ignore) setCatalog({ yearId: year?.id ?? null, grades });
      } catch (error) {
        if (!ignore) setCatalogError(getErrorMessage(error));
      }
    };
    void load();
    return () => { ignore = true; };
  }, [catalogRetry]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setDate(getTodayBS());
    });
    return () => subscription.remove();
  }, []);

  const grade = catalog?.grades.find(item => item.id === gradeId) ?? catalog?.grades[0];
  const sectionId = (grade?.sections.find(item => item.id === sectionChoice) ?? grade?.sections[0])?.id;
  const academicYearId = catalog?.yearId;
  const key = `${academicYearId}/${sectionId}/${date}/${reload}`;

  useEffect(() => {
    if (!academicYearId || !sectionId) return;
    let ignore = false;
    api.get<ServerRecord[]>('/daily-attendance', { sectionId, date, academicYearId })
      .then(records => { if (!ignore) setAttendance({ key, records }); })
      .catch(error => { if (!ignore) setAttendance({ key, records: [], error: getErrorMessage(error) }); })
      .finally(() => { if (!ignore) setRefreshing(false); });
    return () => { ignore = true; };
  }, [academicYearId, sectionId, date, key]);

  if (catalogError) return <ErrorState message={catalogError} onRetry={() => setCatalogRetry(attempt => attempt + 1)} />;
  if (!catalog) return <LoadingScreen />;
  if (!catalog.yearId) return <EmptyState message="The school has no active academic year." />;
  if (!grade) return <EmptyState message="There are no classes in the active academic year." />;

  const current = attendance?.key === key ? attendance : null;
  const records = current?.records ?? [];
  const { present, absent } = countStatuses(records);
  const counts = { Present: present, Absent: absent, Unmarked: records.length - present - absent };
  const visibleRecords = records.filter(record => record.status === filter.status);
  const refresh = () => {
    setRefreshing(true);
    setDate(getTodayBS());
    setReload(attempt => attempt + 1);
  };

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={visibleRecords}
      keyExtractor={record => record.studentId}
      refreshing={refreshing}
      onRefresh={sectionId ? refresh : undefined}
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={styles.date}>{formatBSDateLong(date)} BS</Text>
          <OptionRow label="Class" options={catalog.grades} selectedId={grade.id} onSelect={id => {
            setGradeId(id);
            setSectionChoice('');
            setRefreshing(false);
          }} />
          <OptionRow label="Section" options={grade.sections} selectedId={sectionId} onSelect={id => {
            setSectionChoice(id);
            setRefreshing(false);
          }} />
          {!!sectionId && current && !current.error && records.length > 0 && (
            <View style={styles.filters}>
              {filters.map(option => (
                <Pressable
                  key={option.label}
                  accessibilityRole="button"
                  accessibilityLabel={`${option.label}, ${counts[option.label]}`}
                  accessibilityState={{ selected: filter === option }}
                  onPress={() => setFilter(option)}
                  style={[styles.filter, filter === option && styles.selectedFilter]}
                >
                  <Text style={[styles.count, { color: option.color }]}>{counts[option.label]}</Text>
                  <Text style={styles.filterLabel}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      }
      ListEmptyComponent={
        !sectionId ? <EmptyState message="This class has no sections." />
          : !current ? <ActivityIndicator accessibilityLabel="Loading attendance" color={Colors.primary} />
          : current.error ? <ErrorState message={current.error} onRetry={refresh} />
          : records.length === 0 ? <EmptyState message="There are no students in this section." />
          : <EmptyState message={`No ${filter.label.toLowerCase()} students in this section.`} />
      }
      renderItem={({ item }) => (
        <View style={styles.studentRow}>
          <Text style={styles.roll}>{item.rollNo ?? '—'}</Text>
          <Text style={styles.studentName}>{item.studentName}</Text>
          <Text style={[styles.status, { color: filter.color }]}>{filter.label}</Text>
        </View>
      )}
    />
  );
}

function OptionRow({ label, options, selectedId, onSelect }: {
  label: string; options: Option[]; selectedId?: string; onSelect: (id: string) => void;
}) {
  if (options.length === 0) return null;
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options}>
        {options.map(option => {
          const selected = option.id === selectedId;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityLabel={`${label} ${option.name}`}
              accessibilityState={{ selected }}
              onPress={() => { if (!selected) onSelect(option.id); }}
              style={[styles.option, selected && styles.selectedOption]}
            >
              <Text style={[styles.optionText, selected && styles.selectedOptionText]}>{option.name}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxxl, gap: Spacing.xs },
  header: { gap: Spacing.md, marginBottom: Spacing.sm },
  date: { color: Colors.textMuted, fontSize: FontSize.sm },
  label: { color: Colors.text, fontSize: FontSize.sm, fontWeight: FontWeight.semibold, marginBottom: Spacing.xs },
  options: { gap: Spacing.sm },
  option: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: Spacing.md, borderRadius: Radius.md,
    borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white,
  },
  selectedOption: { backgroundColor: Colors.primaryTint, borderColor: Colors.primary },
  optionText: { fontSize: FontSize.sm, color: Colors.text },
  selectedOptionText: { color: Colors.primaryDark, fontWeight: FontWeight.semibold },
  filters: { flexDirection: 'row', gap: Spacing.sm },
  filter: {
    flex: 1, alignItems: 'center', paddingVertical: Spacing.sm, borderRadius: Radius.md,
    borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white,
  },
  selectedFilter: { borderColor: Colors.primary, backgroundColor: Colors.primaryTint },
  count: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  filterLabel: { fontSize: FontSize.sm, color: Colors.text, textAlign: 'center' },
  studentRow: {
    minHeight: 48, flexDirection: 'row', gap: Spacing.sm, alignItems: 'center',
    padding: Spacing.sm, backgroundColor: Colors.white, borderRadius: Radius.sm,
  },
  roll: { minWidth: 24, textAlign: 'center', color: Colors.textMuted, fontSize: FontSize.sm },
  studentName: { flex: 1, color: Colors.text, fontSize: FontSize.md },
  status: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
});
