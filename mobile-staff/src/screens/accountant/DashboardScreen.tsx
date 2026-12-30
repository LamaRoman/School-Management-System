import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, StyleSheet, RefreshControl,
  TouchableOpacity, Modal, FlatList, TextInput,
  ActivityIndicator, Linking, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { api, getErrorMessage, API_BASE } from '../../api/client';
import { useAuth } from '../../hooks/useAuth';
import { useSubscription } from '../../hooks/useSubscription';
import { canCollectFees } from '../../utils/subscription';
import { Card, StatCard, LoadingScreen, EmptyState, ErrorState } from '../../components/ui';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../theme';
import { getTodayBS } from '../../utils/bsDate';
import { currentMonthCash, remainingAppliedFees, type DashboardCashCollections } from '../../utils/accountantReports';
import { selectActiveAcademicYear, type ActiveAcademicYear } from '../../utils/activeAcademicYear';

// ─── Types ────────────────────────────────────────────────────────────────────

type AcademicYear = ActiveAcademicYear;

interface ReceiptItem { category: string; amount: number; paidMonth: string | null }
interface Receipt {
  receiptNumber: string;
  studentName: string;
  className: string;
  section: string;
  rollNo: number | null;
  paymentMethod: string | null;
  items: ReceiptItem[];
  total: number;
}

interface CashbookData {
  grandTotal: number;
  grossTotal: number;
  correctionTotal: number;
  totalReceipts: number;
  receiptDetailsAvailable: boolean;
  receipts: Receipt[];
}

interface MonthProgress {
  month: string;
  collected: number;
  expected: number;
  cashReceived: number | null;
}

interface Notice { id: string; title: string; publishDate: string }

interface Student {
  id: string;
  name: string;
  rollNo: number | null;
  section: {
    name: string;
    grade: { name: string };
  };
}

interface RecentPayment {
  id: string;
  receiptNumber: string;
  studentName: string;
  className: string;
  section: string;
  rollNo: number | null;
  category: string;
  amount: number;
  paidMonth: string | null;
  paymentDate: string;
  paymentMethod: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const nepaliMonths = [
  'Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];

function getCurrentBSMonth(): string {
  const parts = getTodayBS().split('/');
  if (parts.length >= 2) {
    const idx = parseInt(parts[1], 10) - 1;
    return nepaliMonths[idx] ?? nepaliMonths[0];
  }
  return nepaliMonths[0];
}

/** Group recent payments by receipt number into Receipt objects */
function groupPaymentsToReceipts(payments: RecentPayment[]): Receipt[] {
  const map = new Map<string, Receipt>();
  for (const p of payments) {
    const key = p.receiptNumber;
    if (!map.has(key)) {
      map.set(key, {
        receiptNumber: key,
        studentName: p.studentName,
        className: p.className,
        section: p.section,
        rollNo: p.rollNo,
        paymentMethod: p.paymentMethod,
        items: [],
        total: 0,
      });
    }
    const entry = map.get(key)!;
    entry.items.push({ category: p.category, amount: p.amount, paidMonth: p.paidMonth });
    entry.total += p.amount;
  }
  return Array.from(map.values());
}

// ─── Monthly Progress Card ────────────────────────────────────────────────────

function MonthlyProgressCard({ data, showCash = true }: { data: MonthProgress; showCash?: boolean }) {
  const rate = data.expected > 0 ? (data.collected / data.expected) * 100 : null;
  const pct = Math.min(100, Math.max(0, rate ?? 0));
  const remaining = remainingAppliedFees(data.expected, data.collected);
  const color = pct >= 80 ? Colors.success : pct >= 50 ? Colors.warning : Colors.danger;

  return (
    <Card style={mp.card}>
      <View style={mp.headerRow}>
        <Text style={mp.title}>{data.month} fees applied</Text>
        <Text style={[mp.pct, { color }]}>{rate === null ? "—" : Math.round(rate) + "%"}</Text>
      </View>
      <View style={mp.track}>
        {pct > 0 && <View style={[mp.fill, { flex: pct, backgroundColor: color }]} />}
        <View style={{ flex: Math.max(0, 100 - pct) }} />
      </View>
      <View style={mp.statsRow}>
        <View style={mp.stat}>
          <Text style={mp.statLabel}>Applied</Text>
          <Text style={[mp.statValue, { color: Colors.success }]}>Rs {data.collected.toLocaleString()}</Text>
        </View>
        <View style={mp.divider} />
        <View style={mp.stat}>
          <Text style={mp.statLabel}>Remaining</Text>
          <Text style={[mp.statValue, { color: remaining > 0 ? Colors.danger : Colors.success }]}>
            Rs {remaining.toLocaleString()}
          </Text>
        </View>
        <View style={mp.divider} />
        <View style={mp.stat}>
          <Text style={mp.statLabel}>Expected</Text>
          <Text style={mp.statValue}>Rs {data.expected.toLocaleString()}</Text>
        </View>
      </View>
      {showCash && <View style={mp.cashRow}>
        <View style={{ flex: 1 }}><Text style={mp.statLabel}>This month's cash collection</Text><Text style={mp.cashHint}>Payments received by transaction date</Text></View>
        <Text style={[mp.statValue, {color:Colors.primary}]}>{data.cashReceived === null ? '—' : `Rs ${data.cashReceived.toLocaleString()}`}</Text>
      </View>}
    </Card>
  );
}

const mp = StyleSheet.create({
  card: { gap: Spacing.sm },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: FontSize.md, fontWeight: FontWeight.semibold as any, color: Colors.text },
  pct: { fontSize: FontSize.lg, fontWeight: FontWeight.bold as any },
  track: { height: 8, backgroundColor: Colors.borderLight, borderRadius: Radius.full, overflow: 'hidden', flexDirection: 'row' },
  fill: { height: '100%', borderRadius: Radius.full },
  statsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: Spacing.xs },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statLabel: { fontSize: FontSize.xs, color: Colors.textMuted, textAlign: 'center' },
  statValue: { fontSize: FontSize.sm, fontWeight: FontWeight.bold as any, color: Colors.text },
  divider: { width: 1, height: 28, backgroundColor: Colors.borderLight },
  cashRow: { borderTopWidth: 1, borderTopColor: Colors.borderLight, marginTop: Spacing.sm, paddingTop: Spacing.md, flexDirection: "row", alignItems: "center", gap: Spacing.sm },
  cashHint: { color: Colors.textMuted, fontSize: FontSize.xs, marginTop: 2 },
});

// ─── Receipt Detail Modal ─────────────────────────────────────────────────────

function ReceiptModal({ receipt, onClose }: { receipt: Receipt; onClose: () => void }) {
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={rm.container}>
        <View style={rm.header}>
          <Text style={rm.title}>Receipt</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Text style={rm.close}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: Spacing.lg, gap: Spacing.md }}>
          <View style={rm.rcpBadge}>
            <Text style={rm.rcpNum}>{receipt.receiptNumber}</Text>
          </View>
          <Card>
            <Text style={rm.studentName}>{receipt.studentName}</Text>
            <Text style={rm.meta}>
              {receipt.className} - {receipt.section}
              {receipt.rollNo != null ? `  ·  Roll #${receipt.rollNo}` : ''}
            </Text>
            {receipt.paymentMethod && <Text style={rm.meta}>Method: {receipt.paymentMethod}</Text>}
          </Card>
          <Card>
            <Text style={rm.itemsTitle}>Items</Text>
            {receipt.items.map((item, idx) => (
              <View key={idx} style={rm.itemRow}>
                <View style={{ flex: 1 }}>
                  <Text style={rm.itemCat}>{item.category}</Text>
                  {item.paidMonth && <Text style={rm.itemMonth}>{item.paidMonth}</Text>}
                </View>
                <Text style={rm.itemAmt}>Rs {item.amount.toLocaleString()}</Text>
              </View>
            ))}
            <View style={rm.totalRow}>
              <Text style={rm.totalLabel}>Total</Text>
              <Text style={rm.totalAmt}>Rs {receipt.total.toLocaleString()}</Text>
            </View>
          </Card>
        </ScrollView>
      </View>
    </Modal>
  );
}

const rm = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.lg, backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.bold as any, color: Colors.text },
  close: { fontSize: FontSize.xl, color: Colors.textMuted, padding: Spacing.sm },
  rcpBadge: { alignSelf: 'center', backgroundColor: Colors.primary, borderRadius: Radius.md, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm },
  rcpNum: { fontSize: FontSize.md, fontWeight: FontWeight.bold as any, color: Colors.white, letterSpacing: 1 },
  studentName: { fontSize: FontSize.lg, fontWeight: FontWeight.bold as any, color: Colors.text },
  meta: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 2 },
  itemsTitle: { fontSize: FontSize.sm, fontWeight: FontWeight.bold as any, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: Spacing.sm },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: Spacing.sm, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  itemCat: { fontSize: FontSize.sm, color: Colors.text, fontWeight: FontWeight.medium as any },
  itemMonth: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  itemAmt: { fontSize: FontSize.sm, color: Colors.text, fontWeight: FontWeight.medium as any },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: Spacing.sm, marginTop: Spacing.xs },
  totalLabel: { fontSize: FontSize.md, fontWeight: FontWeight.bold as any, color: Colors.text },
  totalAmt: { fontSize: FontSize.lg, fontWeight: FontWeight.bold as any, color: Colors.success },
});

// ─── Student Search Modal ─────────────────────────────────────────────────────

function StudentSearchModal({
  onSelectStudent,
  onClose,
}: {
  onSelectStudent: (student: Student) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Student[]>([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const data = await api.get<Student[]>('/students', {
          search: query.trim(),
        });
        setResults(Array.isArray(data) ? data : []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query]);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: Colors.surface }}>
        <View style={searchStyles.header}>
          <Text style={searchStyles.title}>Find Student</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Text style={searchStyles.close}>✕</Text>
          </TouchableOpacity>
        </View>

        <View style={searchStyles.searchWrap}>
          <TextInput
            style={searchStyles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Type student name..."
            placeholderTextColor={Colors.textLight}
            autoFocus
            clearButtonMode="while-editing"
          />
          {searching && (
            <ActivityIndicator size="small" color={Colors.primary} style={searchStyles.spinner} />
          )}
        </View>

        <FlatList
          data={results}
          keyExtractor={item => item.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            query.trim().length < 2 ? (
              <View style={searchStyles.hint}>
                <Text style={searchStyles.hintTxt}>Type at least 2 characters to search</Text>
              </View>
            ) : !searching ? (
              <EmptyState icon="🔍" message={`No students matching "${query}"`} />
            ) : undefined
          }
          renderItem={({ item }) => (
            <TouchableOpacity style={searchStyles.row} onPress={() => onSelectStudent(item)}>
              <View style={{ flex: 1 }}>
                <Text style={searchStyles.name}>{item.name}</Text>
                <Text style={searchStyles.meta}>
                  {item.section.grade.name} - {item.section.name}
                  {item.rollNo != null ? `  ·  Roll #${item.rollNo}` : ''}
                </Text>
              </View>
              <Text style={searchStyles.arrow}>›</Text>
            </TouchableOpacity>
          )}
        />
      </View>
    </Modal>
  );
}

const searchStyles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.lg, backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.bold as any, color: Colors.text },
  close: { fontSize: FontSize.xl, color: Colors.textMuted, padding: Spacing.sm },
  searchWrap: { padding: Spacing.lg, backgroundColor: Colors.white, flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, padding: Spacing.md, fontSize: FontSize.md, color: Colors.text, backgroundColor: Colors.surface },
  spinner: { position: 'absolute', right: Spacing.xl + Spacing.md },
  hint: { padding: Spacing.xxxl, alignItems: 'center' },
  hintTxt: { fontSize: FontSize.sm, color: Colors.textLight, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', padding: Spacing.lg, borderBottomWidth: 1, borderBottomColor: Colors.borderLight, backgroundColor: Colors.white },
  name: { fontSize: FontSize.md, fontWeight: FontWeight.medium as any, color: Colors.text },
  meta: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 2 },
  arrow: { fontSize: 20, color: Colors.textMuted },
});

// ─── Receipt Search Modal ─────────────────────────────────────────────────────

function ReceiptSearchModal({
  academicYearId,
  onViewReceipt,
  onClose,
}: {
  academicYearId: string;
  onViewReceipt: (receipt: Receipt) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Receipt[]>([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const data = await api.get<any>('/accountant-reports/payment-history', {
          academicYearId,
          search: query.trim(),
          limit: 50,
        });
        const payments: RecentPayment[] = Array.isArray(data?.payments) ? data.payments : [];
        setResults(groupPaymentsToReceipts(payments));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 400);

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, academicYearId]);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: Colors.surface }}>
        <View style={rcptSearch.header}>
          <Text style={rcptSearch.title}>Find Receipt</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Text style={rcptSearch.close}>✕</Text>
          </TouchableOpacity>
        </View>

        <View style={rcptSearch.searchWrap}>
          <TextInput
            style={rcptSearch.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Receipt number or student name..."
            placeholderTextColor={Colors.textLight}
            autoFocus
            clearButtonMode="while-editing"
          />
          {searching && (
            <ActivityIndicator size="small" color={Colors.primary} style={rcptSearch.spinner} />
          )}
        </View>

        <FlatList
          data={results}
          keyExtractor={item => item.receiptNumber}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: Spacing.lg, gap: Spacing.sm }}
          ListEmptyComponent={
            query.trim().length < 2 ? (
              <View style={rcptSearch.hint}>
                <Text style={rcptSearch.hintTxt}>Search by receipt number (e.g. RCP-00012) or student name</Text>
              </View>
            ) : !searching ? (
              <EmptyState icon="🔍" message={`No receipts matching "${query}"`} />
            ) : undefined
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              onPress={() => { onClose(); onViewReceipt(item); }}
              activeOpacity={0.7}
            >
              <Card style={rcptSearch.receiptCard}>
                <View style={rcptSearch.receiptRow}>
                  <View style={rcptSearch.rcpBadge}>
                    <Text style={rcptSearch.rcpBadgeText}>{item.receiptNumber}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={rcptSearch.receiptStudent} numberOfLines={1}>{item.studentName}</Text>
                    <Text style={rcptSearch.receiptMeta}>{item.className} {item.section}</Text>
                  </View>
                  <View style={rcptSearch.receiptRight}>
                    <Text style={rcptSearch.receiptAmt}>Rs {item.total.toLocaleString()}</Text>
                    <Text style={rcptSearch.chevron}>›</Text>
                  </View>
                </View>
              </Card>
            </TouchableOpacity>
          )}
        />
      </View>
    </Modal>
  );
}

const rcptSearch = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.lg, backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.bold as any, color: Colors.text },
  close: { fontSize: FontSize.xl, color: Colors.textMuted, padding: Spacing.sm },
  searchWrap: { padding: Spacing.lg, backgroundColor: Colors.white, flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, padding: Spacing.md, fontSize: FontSize.md, color: Colors.text, backgroundColor: Colors.surface },
  spinner: { position: 'absolute', right: Spacing.xl + Spacing.md },
  hint: { padding: Spacing.xxxl, alignItems: 'center' },
  hintTxt: { fontSize: FontSize.sm, color: Colors.textLight, textAlign: 'center', lineHeight: 20 },
  receiptCard: { padding: 0, overflow: 'hidden' },
  receiptRow: { flexDirection: 'row', alignItems: 'center', padding: Spacing.md, gap: Spacing.sm },
  rcpBadge: { backgroundColor: Colors.primaryLight, borderRadius: Radius.sm, paddingHorizontal: Spacing.sm, paddingVertical: 3 },
  rcpBadgeText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold as any, color: Colors.white, letterSpacing: 0.5 },
  receiptStudent: { fontSize: FontSize.md, fontWeight: FontWeight.semibold as any, color: Colors.text },
  receiptMeta: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  receiptRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  receiptAmt: { fontSize: FontSize.md, fontWeight: FontWeight.bold as any, color: Colors.success },
  chevron: { fontSize: 20, color: Colors.textMuted, lineHeight: 24 },
});

// ─── Main Dashboard ───────────────────────────────────────────────────────────

export default function AccountantDashboard({ navigation }: any) {
  const { user } = useAuth();
  const isAccountant = user?.role === 'ACCOUNTANT';
  const sub = useSubscription();
  const canCollect = canCollectFees(sub.entitlement, sub.fresh, user?.role);
  const hasFeeRead = sub.canRead('BASIC_FEES');
  const hasReportRead = sub.canRead('ADVANCED_FEES');
  const hasParentProofRead=isAccountant&&sub.canRead('PARENT_PORTAL');
  const [pendingProofs,setPendingProofs]=useState<{pendingCount:number;pendingAmount:string}|null>(null);
  const [pendingProofError,setPendingProofError]=useState(false);
  const pendingEpoch=useRef(0);
  const reviewUrl=API_BASE.replace(/\/+$/,'')==='https://api.school.zentaralabs.com'?'https://school.zentaralabs.com/accountant/parents#payment-proofs':null;
  const [activeYear, setActiveYear] = useState<AcademicYear | null>(null);
  const [cashbook, setCashbook] = useState<CashbookData | null>(null);
  const [monthProgress, setMonthProgress] = useState<MonthProgress | null>(null);
  const [recentReceipts, setRecentReceipts] = useState<Receipt[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // 'none' | 'partial' (some widgets failed to load) | 'all' (nothing loaded)
  const [loadIssue, setLoadIssue] = useState<'none' | 'partial' | 'all'>('none');
  const [loadMessage, setLoadMessage] = useState<string | null>(null);

  const [selectedReceipt, setSelectedReceipt] = useState<Receipt | null>(null);
  const [showAllReceipts, setShowAllReceipts] = useState(false);
  const [showStudentSearch, setShowStudentSearch] = useState(false);
  const [showReceiptSearch, setShowReceiptSearch] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const years = await api.get<AcademicYear[]>('/academic-years');
      const active = selectActiveAcademicYear(years);
      setActiveYear(active);
      if (!active) {
        setCashbook(null); setMonthProgress(null); setRecentReceipts([]);
        setLoadIssue('all'); setLoadMessage('No active academic year. Contact admin.');
        return;
      }

      const today = getTodayBS();
      const currentMonth = getCurrentBSMonth();

      // A widget that failed must be visible as failed — returning null here used to be
      // indistinguishable from "no data", and showed Rs 0 collected when the request died.
      let failures = 0;
      let lastError: unknown = null;
      const soft = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
        p.catch((e) => { failures++; lastError = e; return fallback; });

      const [cbData, cashData, summaryData, recentData, noticeData] = await Promise.all([
        soft(api.get<any>(`/accountant-reports/daily-cashbook?date=${today}&allYears=true`), null),
        soft(api.get<DashboardCashCollections>("/accountant-reports/dashboard-collections"), null),
        soft(api.get<any>(`/accountant-reports/monthly-summary?academicYearId=${active.id}&month=${currentMonth}`), null),
        isAccountant ? soft(api.get<any>('/accountant-reports/payment-history', {
          dashboard: true,
          limit: 20,
        }), null) : null,
        soft(api.get<any[]>('/notices'), [] as any[]),
      ]);
      const requestCount = isAccountant ? 5 : 4;
      setLoadIssue(failures === 0 ? 'none' : failures === requestCount ? 'all' : 'partial');
      setLoadMessage(failures > 0 ? getErrorMessage(lastError) : null);

      if (cbData || cashData) {
        setCashbook({
          grandTotal: cashData?.current.amount ?? cbData?.grandTotal ?? 0,
          grossTotal: cbData?.grossTotal ?? cbData?.grandTotal ?? cashData?.current.amount ?? 0,
          correctionTotal: cbData?.correctionTotal ?? 0,
          totalReceipts: cashData?.current.receipts ?? cbData?.totalReceipts ?? 0,
          receiptDetailsAvailable: Array.isArray(cbData?.receipts),
          receipts: Array.isArray(cbData?.receipts) ? cbData.receipts : [],
        });
      } else setCashbook(null);

      if (summaryData?.months) {
        const entry = summaryData.months.find((m: any) => m.month === currentMonth);
        if (entry) {
          setMonthProgress({
            month: currentMonth,
            collected: entry.collected ?? 0,
            expected: entry.expected ?? 0,
            cashReceived: currentMonthCash(cashData),
          });
        } else setMonthProgress(null);
      } else setMonthProgress(null);

      // Recent transactions — group payments into receipts
      if (recentData?.payments && Array.isArray(recentData.payments)) {
        setRecentReceipts(groupPaymentsToReceipts(recentData.payments));
      } else {
        setRecentReceipts([]);
      }

      setNotices(Array.isArray(noticeData) ? noticeData.slice(0, 3) : []);
    } catch (err) {
      setLoadIssue('all');
      setLoadMessage(getErrorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isAccountant]);

  const loadPendingProofs=useCallback(async()=>{
    const epoch=++pendingEpoch.current;
    if(!hasParentProofRead){setPendingProofs(null);setPendingProofError(false);return;}
    try{
      const data=await api.get<{pendingCount:number;pendingAmount:string}>('/parent-portal/management/payment-proof-summary');
      if(epoch===pendingEpoch.current){setPendingProofs(data);setPendingProofError(false);}
    }catch{if(epoch===pendingEpoch.current){setPendingProofs(null);setPendingProofError(true);}}
  },[hasParentProofRead,user?.id]);
  useFocusEffect(useCallback(()=>{void loadPendingProofs();return()=>{pendingEpoch.current++;}},[loadPendingProofs]));

  // Reload data every time this tab gets focus (e.g. after collecting a fee)
  useFocusEffect(
    useCallback(() => { load(true); }, [load])
  );

  // Navigate to Fee Collection — student name passed as hint for the accountant
  const handleSelectStudent = useCallback((student: Student) => {
    setShowStudentSearch(false);
    navigation.navigate('Collect', { prefillStudentName: student.name });
  }, [navigation]);

  if (loading) return <LoadingScreen />;
  if (loadIssue === 'all' && !activeYear && !pendingProofs?.pendingCount) return <ErrorState message={loadMessage ?? undefined} onRetry={() => load()} />;

  return (
    <>
      <ScrollView
        style={s.container}
        contentContainerStyle={{ paddingBottom: Spacing.xxxl }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); load(true); void loadPendingProofs(); }}
          />
        }
      >
        {isAccountant ? (
          <View style={compact.body}>
            <View style={compact.heading}>
              <View style={{ flex: 1 }}>
                <Text style={compact.title}>Accountant Dashboard</Text>
                <Text style={compact.context}>Today: {getTodayBS()}{activeYear ? ` · AY ${activeYear.yearBS} B.S.` : ''}</Text>
              </View>
              {hasFeeRead && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Find Student" onPress={() => setShowStudentSearch(true)} style={compact.calendar} activeOpacity={0.7}>
                <Ionicons name="search-outline" size={22} color={Colors.primaryDark} />
              </TouchableOpacity>}
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="School calendar" onPress={() => navigation.navigate('Calendar')} style={compact.calendar} activeOpacity={0.7}>
                <Ionicons name="calendar-outline" size={22} color={Colors.primaryDark} />
              </TouchableOpacity>
            </View>
            {loadIssue !== 'none' && (
              <ErrorState message={`${loadIssue === 'all' ? "Couldn't load the dashboard" : "Some figures couldn't be loaded"}${loadMessage ? ` — ${loadMessage}` : ''}`} onRetry={() => load(true)} />
            )}

            {hasParentProofRead&&!!pendingProofs?.pendingCount&&<View accessibilityRole="alert" style={{backgroundColor:'#fffbeb',borderColor:'#fcd34d',borderWidth:1,borderRadius:12,padding:16,gap:8}}>
              <View style={{flexDirection:'row',alignItems:'center',gap:8}}><Ionicons name="alert-circle-outline" color="#92400e" size={22}/><Text style={{fontSize:FontSize.lg,fontWeight:'700',color:'#78350f',flex:1}}>{pendingProofs.pendingCount} {pendingProofs.pendingCount===1?'payment awaiting verification':'payments awaiting verification'}</Text></View>
              <Text style={{fontSize:FontSize.sm,color:'#92400e'}}>Rs {Number(pendingProofs.pendingAmount).toLocaleString('en-NP',{maximumFractionDigits:2})} submitted · Not yet collected</Text>
              {reviewUrl?<TouchableOpacity accessibilityRole="button" onPress={()=>void Linking.openURL(reviewUrl).catch(()=>Alert.alert('Review payment proofs','Open the school web portal and choose Parent Portal → Payment proofs.'))} style={{backgroundColor:'#92400e',borderRadius:8,padding:10,alignItems:'center'}}><Text style={{fontWeight:'600',color:'#fff'}}>Review payments on web</Text></TouchableOpacity>:<Text style={{fontSize:FontSize.sm,color:'#78350f'}}>Review in Parent Portal → Payment proofs on the web.</Text>}
            </View>}
            {hasParentProofRead&&pendingProofError&&<TouchableOpacity accessibilityRole="button" onPress={()=>void loadPendingProofs()}><Text style={{color:'#92400e',fontSize:FontSize.sm}}>Payment verification status unavailable. Tap to retry.</Text></TouchableOpacity>}
            <View style={compact.cashCard}>
              <View style={compact.cashTop}>
                <View style={{ flex: 1 }}>
                  <Text style={compact.cashCaption}>Today's net collection</Text>
                  <Text style={compact.cashValue}>{cashbook ? `Rs ${cashbook.grandTotal.toLocaleString()}` : '—'}</Text>
                </View>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="View today's receipts" onPress={() => setShowAllReceipts(true)} disabled={!cashbook?.receiptDetailsAvailable} style={compact.receiptMetric} activeOpacity={0.8}>
                  <Text style={compact.metricValue}>{cashbook?.totalReceipts ?? '—'}</Text>
                  <View style={compact.receiptLabel}><Text style={compact.cashCaption}>Receipts</Text><Ionicons name="chevron-forward" size={14} color="#d5f2ed" /></View>
                </TouchableOpacity>
              </View>
              {!!cashbook?.correctionTotal && <Text style={compact.cashHint}>Gross Rs {cashbook.grossTotal.toLocaleString()} · Corrections Rs {cashbook.correctionTotal.toLocaleString()}</Text>}
              <View style={compact.cashBottom}>
                <View style={{ flex: 1 }}>
                  <Text style={compact.cashCaption}>This month's cash collection</Text>
                  <Text style={compact.cashHint}>By payment date</Text>
                </View>
                <Text style={compact.monthCash}>{monthProgress?.cashReceived == null ? '—' : `Rs ${monthProgress.cashReceived.toLocaleString()}`}</Text>
              </View>
            </View>
            {monthProgress && <MonthlyProgressCard data={monthProgress} showCash={false} />}

            <View style={compact.actionHeader}><Text style={compact.sectionTitle}>Quick actions</Text></View>
            {hasFeeRead && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={canCollect ? 'Collect Fee' : 'Fee Overview'} onPress={() => navigation.navigate('Collect')} activeOpacity={0.75} style={compact.primaryAction}>
                <Ionicons name="cash-outline" size={24} color={Colors.white} />
                <Text style={compact.primaryActionLabel}>{canCollect ? 'Collect Fee' : 'Fee Overview'}</Text>
                <Ionicons name="arrow-forward" size={20} color={Colors.white} />
              </TouchableOpacity>
            )}
            <View style={compact.actions}>
              {[
                ...(hasFeeRead ? [{ icon: 'receipt-outline' as const, label: 'Find Receipt', action: () => setShowReceiptSearch(true) }, { icon: 'people-outline' as const, label: 'Students', action: () => navigation.navigate('StudentsLookup') }] : []),
                ...(hasReportRead ? [{ icon: 'alert-circle-outline' as const, label: 'Fee Defaulters', action: () => navigation.navigate('ReportDefaulters') }, { icon: 'stats-chart-outline' as const, label: 'Reports', action: () => navigation.navigate('Reports') }] : []),
              ].map(item => (
                <TouchableOpacity key={item.label} accessibilityRole="button" accessibilityLabel={item.label} activeOpacity={0.75} style={compact.action} onPress={item.action}>
                  <View style={compact.actionIcon}><Ionicons name={item.icon} size={20} color={Colors.primaryDark} /></View>
                  <Text style={compact.actionLabel}>{item.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Card style={compact.receiptCard}>
              <View style={compact.receiptHeader}>
                <Text style={compact.sectionTitle}>Today's receipts</Text>
                {cashbook?.receiptDetailsAvailable && cashbook.receipts.length > 0 && <TouchableOpacity accessibilityRole="button" onPress={() => setShowAllReceipts(true)} style={compact.viewAll}><Text style={compact.viewAllText}>View all ({cashbook.receipts.length})</Text></TouchableOpacity>}
              </View>
              {cashbook?.receipts.length ? cashbook.receipts.slice(-2).reverse().map((receipt, index) => (
                <TouchableOpacity key={receipt.receiptNumber} accessibilityRole="button" onPress={() => setSelectedReceipt(receipt)} activeOpacity={0.75} style={[compact.receiptRow, index > 0 && compact.receiptSeparator]}>
                  <View style={compact.receiptIcon}><Ionicons name="receipt-outline" size={18} color={Colors.primaryDark} /></View>
                  <View style={{ flex: 1 }}><Text style={compact.receiptName} numberOfLines={1}>{receipt.studentName}</Text><Text style={compact.receiptMeta}>{receipt.receiptNumber}</Text></View>
                  <Text style={compact.receiptAmount}>Rs {receipt.total.toLocaleString()}</Text>
                  <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
                </TouchableOpacity>
              )) : <Text style={compact.empty}>{cashbook?.receiptDetailsAvailable ? 'No collections recorded today.' : 'Receipt details unavailable. Retry dashboard.'}</Text>}
            </Card>
          </View>
        ) : <>
        {/* ── Banner ── */}
        <View style={s.banner}>
          <View style={s.bannerTop}>
            <View style={{ flex: 1, minWidth: 170 }}>
              <Text style={s.bannerTitle}>{user?.role === 'ADMIN' ? 'Admin' : 'Accountant'} Dashboard</Text>
              {activeYear && <Text style={s.bannerYear}>Academic Year {activeYear.yearBS} B.S.</Text>}
              <Text style={s.bannerDate}>Today: {getTodayBS()}</Text>
            </View>
            <View style={s.bannerActions}>
              <TouchableOpacity style={s.searchBtn} onPress={() => setShowStudentSearch(true)}>
                <Ionicons name="search-outline" size={20} color={Colors.primary} />
                <Text style={s.searchBtnTxt}>Find Student</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.searchBtn} onPress={() => navigation.navigate('Calendar')} accessibilityLabel="School calendar">
                <Ionicons name="calendar-outline" size={20} color={Colors.primary} />
                <Text style={s.searchBtnTxt}>Calendar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {loadIssue !== 'none' && (
          <ErrorState
            message={`${loadIssue === 'all' ? "Couldn't load the dashboard" : "Some figures couldn't be loaded"}${loadMessage ? ` — ${loadMessage}` : ''}`}
            onRetry={() => load(true)}
          />
        )}

        {/* ── Monthly progress ── */}
        {monthProgress && (
          <View style={s.section}>
            <MonthlyProgressCard data={monthProgress} />
          </View>
        )}

        {/* ── Today's stats ── */}
        <Text style={s.sectionTitle}>Today's Collection</Text>
        <View style={s.statsRow}>
          <StatCard
            label="Net collected"
            value={cashbook ? `Rs ${cashbook.grandTotal.toLocaleString()}` : '—'}
            color={Colors.success}
          />
          <StatCard
            label="Receipts"
            value={cashbook?.totalReceipts ?? '—'}
            color={Colors.info}
          />
        </View>

        {!!cashbook?.correctionTotal && (
          <Text style={s.collectionExplanation}>Gross Rs {cashbook.grossTotal.toLocaleString()} · Corrections Rs {cashbook.correctionTotal.toLocaleString()}</Text>
        )}

        {/* ── Today's receipts ── */}
        {isAccountant && (
          <View style={s.listSection}>
            <View style={s.listHeaderRow}>
              <Text style={s.listTitle}>Today's Receipts</Text>
              {(cashbook?.receipts.length ?? 0) > 3 && (
                <TouchableOpacity onPress={() => setShowAllReceipts(true)}>
                  <Text style={s.viewAll}>View all {cashbook!.receipts.length}</Text>
                </TouchableOpacity>
              )}
            </View>
            {cashbook && cashbook.receipts.length > 0 ? (
              cashbook.receipts.slice(0, 3).map(receipt => (
                <TouchableOpacity
                  key={receipt.receiptNumber}
                  onPress={() => setSelectedReceipt(receipt)}
                  activeOpacity={0.7}
                >
                  <Card style={s.receiptCard}>
                    <View style={s.receiptRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.receiptStudent} numberOfLines={1}>{receipt.studentName}</Text>
                        <Text style={s.receiptMeta}>
                          {receipt.className} {receipt.section}  ·  {receipt.receiptNumber}
                        </Text>
                      </View>
                      <View style={s.receiptRight}>
                        <Text style={s.receiptAmt}>Rs {receipt.total.toLocaleString()}</Text>
                        <Text style={s.chevron}>›</Text>
                      </View>
                    </View>
                  </Card>
                </TouchableOpacity>
              ))
            ) : (
              <Card>
                <Text style={s.emptyTxt}>{cashbook?.receiptDetailsAvailable ? "No collections recorded today." : "Receipt details unavailable. Retry dashboard."}</Text>
              </Card>
            )}
          </View>
        )}

        {/* ── Quick actions ── */}
        <Text style={s.sectionTitle}>Quick Actions</Text>
        <View style={s.actionsGrid}>
          {[
            ...(user?.role === 'ADMIN' ? [{
              icon: 'checkmark-circle-outline' as const,
              label: 'Today’s Attendance',
              action: () => navigation.navigate('AdminAttendance'),
            }] : []),
            ...(hasFeeRead ? [{ icon: 'cash-outline' as const, label: canCollect ? 'Collect Fee' : 'Fee Overview', action: () => navigation.navigate('Collect') }] : []),
            ...(hasFeeRead ? [{ icon: 'receipt-outline' as const, label: 'Find Receipt', action: () => setShowReceiptSearch(true) }] : []),
            ...(hasFeeRead ? [{ icon: 'people-outline' as const, label: 'Students', action: () => navigation.navigate('StudentsLookup') }] : []),
            ...(hasReportRead ? [{ icon: 'stats-chart-outline' as const, label: 'Reports', action: () => navigation.navigate('Reports') }] : []),
            { icon: 'megaphone-outline' as const, label: 'Notices', action: () => navigation.navigate('Notices') },
          ].map(item => (
            <TouchableOpacity
              key={item.label}
              style={s.actionCard}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              onPress={item.action}
              activeOpacity={0.7}
            >
              <View style={s.actionIconBox}><Ionicons name={item.icon} size={24} color={Colors.primary} /></View>
              <Text style={s.actionLabel}>{item.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* ── Recent Transactions ── */}
        {isAccountant && (
          <View style={s.listSection}>
            <View style={s.listHeaderRow}>
              <Text style={s.listTitle}>Recent Transactions</Text>
            </View>
            {recentReceipts.length > 0 ? (
              recentReceipts.slice(0, 5).map(receipt => (
                <TouchableOpacity
                  key={receipt.receiptNumber}
                  onPress={() => setSelectedReceipt(receipt)}
                  activeOpacity={0.7}
                >
                  <Card style={s.receiptCard}>
                    <View style={s.receiptRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.receiptStudent} numberOfLines={1}>{receipt.studentName}</Text>
                        <Text style={s.receiptMeta}>
                          {receipt.className} {receipt.section}  ·  {receipt.receiptNumber}
                        </Text>
                      </View>
                      <View style={s.receiptRight}>
                        <Text style={s.receiptAmt}>Rs {receipt.total.toLocaleString()}</Text>
                        <Text style={s.chevron}>›</Text>
                      </View>
                    </View>
                  </Card>
                </TouchableOpacity>
              ))
            ) : (
              <Card>
                <Text style={s.emptyTxt}>No recent transactions found.</Text>
              </Card>
            )}
          </View>
        )}

        {/* ── Notices ── */}
        {notices.length > 0 && (
          <View style={s.listSection}>
            <Text style={s.listTitle}>Recent Notices</Text>
            {notices.map(n => (
              <Card key={n.id} style={s.noticeCard}>
                <Text style={s.noticeTxt} numberOfLines={1}>{n.title}</Text>
                <Text style={s.noticeDate}>{n.publishDate}</Text>
              </Card>
            ))}
          </View>
        )}
        </>}
      </ScrollView>

      {/* ── Receipt detail modal ── */}
      {selectedReceipt && (
        <ReceiptModal receipt={selectedReceipt} onClose={() => setSelectedReceipt(null)} />
      )}

      {/* ── All receipts modal ── */}
      <Modal
        visible={isAccountant && showAllReceipts}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowAllReceipts(false)}
      >
        <View style={{ flex: 1, backgroundColor: Colors.surface }}>
          <View style={s.modalHdr}>
            <Text style={s.modalTitle}>Today's Receipts</Text>
            <TouchableOpacity
              onPress={() => setShowAllReceipts(false)}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Text style={s.modalClose}>✕</Text>
            </TouchableOpacity>
          </View>
          <FlatList
            data={cashbook?.receipts ?? []}
            keyExtractor={item => item.receiptNumber}
            contentContainerStyle={{ padding: Spacing.lg, gap: Spacing.sm }}
            ListEmptyComponent={<EmptyState icon="🧾" message="No receipts today" />}
            renderItem={({ item }) => (
              <TouchableOpacity
                onPress={() => { setShowAllReceipts(false); setSelectedReceipt(item); }}
                activeOpacity={0.7}
              >
                <Card style={s.receiptCard}>
                  <View style={s.receiptRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.receiptStudent} numberOfLines={1}>{item.studentName}</Text>
                      <Text style={s.receiptMeta}>
                        {item.className} {item.section}  ·  {item.receiptNumber}
                      </Text>
                    </View>
                    <View style={s.receiptRight}>
                      <Text style={s.receiptAmt}>Rs {item.total.toLocaleString()}</Text>
                      <Text style={s.chevron}>›</Text>
                    </View>
                  </View>
                </Card>
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>

      {/* ── Student search modal ── */}
      {showStudentSearch && (
        <StudentSearchModal
          onSelectStudent={handleSelectStudent}
          onClose={() => setShowStudentSearch(false)}
        />
      )}

      {/* ── Receipt search modal ── */}
      {showReceiptSearch && activeYear && (
        <ReceiptSearchModal
          academicYearId={activeYear.id}
          onViewReceipt={(receipt) => setSelectedReceipt(receipt)}
          onClose={() => setShowReceiptSearch(false)}
        />
      )}
    </>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const compact = StyleSheet.create({
  body: { padding: Spacing.lg, gap: Spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.xs },
  title: { fontSize: 21, fontWeight: FontWeight.bold, color: Colors.text },
  context: { fontSize: 13, color: Colors.textMuted, marginTop: 4, lineHeight: 19 },
  calendar: { height: 44, width: 44, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  cashCard: { backgroundColor: Colors.primaryDark, borderRadius: Radius.lg, padding: Spacing.lg, gap: Spacing.md },
  cashTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  cashCaption: { color: '#d5f2ed', fontSize: 13, fontWeight: FontWeight.medium, lineHeight: 19 },
  cashValue: { color: Colors.white, fontSize: 30, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'], marginTop: 3, flexShrink: 1 },
  receiptMetric: { minWidth: 71, padding: Spacing.sm, borderRadius: Radius.md, backgroundColor: '#28736d', alignItems: 'center' },
  receiptLabel: { flexDirection: 'row', alignItems: 'center' },
  metricValue: { fontSize: 25, fontWeight: FontWeight.bold, color: Colors.white, fontVariant: ['tabular-nums'] },
  cashBottom: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, borderTopWidth: 1, borderTopColor: '#448681', paddingTop: Spacing.md },
  cashHint: { color: '#d5f2ed', fontSize: 12, lineHeight: 17, marginTop: 2 },
  monthCash: { color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'], flexShrink: 1 },
  actionHeader: { marginTop: Spacing.xs },
  sectionTitle: { fontSize: 17, fontWeight: FontWeight.bold, color: Colors.text },
  primaryAction: { backgroundColor: Colors.primary, borderRadius: Radius.md, minHeight: 48, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm, flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  primaryActionLabel: { color: Colors.white, fontWeight: FontWeight.semibold, fontSize: 16, flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: '2%', rowGap: Spacing.sm },
  action: { width: '49%', minHeight: 51, flexDirection: 'row', gap: Spacing.sm, alignItems: 'center', borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, backgroundColor: Colors.white, padding: Spacing.sm },
  actionIcon: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryTint, borderRadius: Radius.sm },
  actionLabel: { fontSize: 14, color: Colors.text, fontWeight: FontWeight.semibold, flex: 1 },
  receiptCard: { padding: Spacing.md, gap: 3 },
  receiptHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  viewAll: { minHeight: 44, justifyContent: 'center', paddingLeft: Spacing.xs },
  viewAllText: { color: Colors.primaryDark, fontSize: 13, fontWeight: FontWeight.semibold },
  receiptRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.sm, minHeight: 53 },
  receiptSeparator: { borderTopWidth: 1, borderTopColor: Colors.borderLight },
  receiptIcon: { width: 30, height: 30, borderRadius: Radius.sm, backgroundColor: Colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  receiptName: { fontSize: 14, fontWeight: FontWeight.semibold, color: Colors.text },
  receiptMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 3 },
  receiptAmount: { fontSize: 14, fontWeight: FontWeight.bold, color: Colors.text, fontVariant: ['tabular-nums'] },
  empty: { color: Colors.textMuted, fontSize: 13, paddingVertical: Spacing.sm },
});

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  banner: { backgroundColor: Colors.surface, padding: Spacing.lg },
  bannerTop: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, justifyContent: 'space-between', alignItems: 'flex-start' },
  bannerTitle: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold as any, color: Colors.text },
  bannerYear: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 2 },
  bannerDate: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  bannerActions: { flexDirection: 'row', gap: Spacing.sm },
  searchBtn: { backgroundColor: Colors.primaryTint, borderRadius: Radius.md, minHeight: 48, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, alignItems: 'center', gap: 4 },
  searchBtnIcon: { fontSize: 20 },
  searchBtnTxt: { fontSize: FontSize.xs, color: Colors.primaryDark, fontWeight: FontWeight.medium as any },
  section: { padding: Spacing.lg },
  sectionTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold as any, color: Colors.text, paddingHorizontal: Spacing.lg, paddingTop: Spacing.lg, paddingBottom: Spacing.sm },
  statsRow: { flexDirection: 'row', gap: Spacing.md, paddingHorizontal: Spacing.lg },
  collectionExplanation: { fontSize: FontSize.sm, color: Colors.textMuted, paddingHorizontal: Spacing.lg, marginTop: Spacing.sm },
  listSection: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.lg, gap: Spacing.sm },
  listHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  listTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold as any, color: Colors.text },
  viewAll: { fontSize: FontSize.sm, color: Colors.primary, fontWeight: FontWeight.medium as any },
  emptyTxt: { fontSize: FontSize.sm, color: Colors.textLight, fontStyle: 'italic', textAlign: 'center', paddingVertical: Spacing.sm },
  receiptCard: { padding: 0, overflow: 'hidden' },
  receiptRow: { flexDirection: 'row', alignItems: 'center', padding: Spacing.md, gap: Spacing.sm },
  receiptStudent: { fontSize: FontSize.md, fontWeight: FontWeight.semibold as any, color: Colors.text },
  receiptMeta: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
  receiptRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  receiptAmt: { fontSize: FontSize.md, fontWeight: FontWeight.bold as any, color: Colors.success },
  chevron: { fontSize: 20, color: Colors.textMuted, lineHeight: 24 },
  noticeCard: { gap: 4 },
  noticeTxt: { fontSize: FontSize.md, fontWeight: FontWeight.medium as any, color: Colors.text },
  noticeDate: { fontSize: FontSize.xs, color: Colors.textMuted },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: '2%', rowGap: Spacing.sm, paddingHorizontal: Spacing.lg, paddingTop: Spacing.sm },
  actionCard: { width: '49%', minHeight: 98, alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, padding: Spacing.md, backgroundColor: Colors.white, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border },
  actionIconBox: { width: 42, height: 42, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryTint },
  actionLabel: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold as any, color: Colors.text, textAlign: 'center' },
  modalHdr: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.lg, backgroundColor: Colors.white, borderBottomWidth: 1, borderBottomColor: Colors.border },
  modalTitle: { fontSize: FontSize.xl, fontWeight: FontWeight.bold as any, color: Colors.text },
  modalClose: { fontSize: FontSize.xl, color: Colors.textMuted, padding: Spacing.sm },
});
