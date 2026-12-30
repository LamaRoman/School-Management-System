import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Alert,
  Modal,
  FlatList,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useAuth } from '../../hooks/useAuth';
import { useSubscription } from '../../hooks/useSubscription';
import { canCollectFees, canWriteFeature } from '../../utils/subscription';
import { api, getErrorMessage } from '../../api/client';
import { Card, Button, EmptyState, LoadingScreen } from '../../components/ui';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../theme';
import { getTodayBS, BS_MONTH_NAMES } from '../../utils/bsDate';
import { feeGroups, selectPayment, feeAmount, remainingFee, matchingReceipt, shouldReloadBalance, type FeeLedger, type FeeLedgerLine, type SelectedFeeGroup } from '../../utils/feeCollection';
import { selectActiveAcademicYear, activeGradeQuery, type ActiveAcademicYear } from '../../utils/activeAcademicYear';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Grade { id: string; name: string }
interface Section { id: string; name: string; grade: Grade }
interface Student { id: string; name: string; rollNo?: number }
type AcademicYear = ActiveAcademicYear;

interface ReceiptConfirmation { receiptNumber: string; totalAmount: number; studentName: string }

function FeeChoice({ group, checked, disabled, title, detail, lines, onPress }: { group: SelectedFeeGroup; checked: boolean; disabled: boolean; title: string; detail: string; lines?: FeeLedgerLine[]; onPress: () => void }) {
  return <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{checked,disabled}} accessibilityLabel={`${title}, ${detail}, Rs ${feeAmount(group.balance)}`} disabled={disabled} onPress={onPress} activeOpacity={0.75} style={[s.feeChoice, checked && s.feeChoiceOn]}>
    <View style={[s.checkbox, checked && s.checkboxOn, disabled && !checked && s.checkboxDisabled]}>{checked && <Text style={s.checkText}>✓</Text>}</View>
    <View style={{flex: 1}}><Text style={s.choiceTitle}>{title}</Text><Text style={s.choiceDetail}>{detail}</Text>
      {checked && lines?.map(line => remainingFee(line.amount,line.paid)>0 ? <Text key={line.categoryId} style={s.choiceDetail}>{line.categoryName} · Rs {feeAmount(remainingFee(line.amount,line.paid))}</Text> : null)}
    </View><Text style={[s.choiceAmount,group.balance===0&&s.choiceDetail]}>Rs {feeAmount(group.balance)}</Text>
  </TouchableOpacity>;
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function FeeCollectionScreen() {
  const { user } = useAuth();
  const sub = useSubscription();
  const canCollect = canCollectFees(sub.entitlement, sub.fresh, user?.role);
  const canSend = user?.role==="ACCOUNTANT" && canCollect && canWriteFeature(sub.entitlement, sub.fresh, "PARENT_PORTAL");
  // Reference data
  const [grades, setGrades] = useState<Grade[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [activeYear, setActiveYear] = useState<AcademicYear | null>(null);

  // Selections
  const [selectedGrade, setSelectedGrade] = useState<Grade | null>(null);
  const [selectedSection, setSelectedSection] = useState<Section | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);

  // Full-year ledger matching web. Never infer selected fees from the current month.
  const [ledger, setLedger] = useState<FeeLedger | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [partial, setPartial] = useState('');
  const [paidDateBS, setPaidDateBS] = useState<string>(getTodayBS);
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [externalReceipt, setExternalReceipt] = useState('');
  const [receivedFrom, setReceivedFrom] = useState('');
  const [receipt, setReceipt] = useState<ReceiptConfirmation | null>(null);
  const [ledgerError, setLedgerError] = useState('');
  const ledgerEpoch = useRef(0);

  // UI
  const [searchText, setSearchText] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sectionsLoading, setSectionsLoading] = useState(false);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [paying, setPaying] = useState(false);
  const paymentPending = useRef(false);
  const paymentRequest = useRef<{ signature: string; key: string } | null>(null);
  const [initError, setInitError] = useState('');
  const [sendingNotice,setSendingNotice]=useState(false);
  const [noticeDue,setNoticeDue]=useState('');
  const [showSent,setShowSent]=useState(false);
  type SentRow={id:string;sentAt:string;recipient:string;sender:string;snapshot:{student:{name:string;className:string;section:string};month:string;yearBS:string;amount:number;dueDate:string|null;items:{category:string;amount:number;paidMonth?:string}[]}};
  const [sentHistory,setSentHistory]=useState<SentRow[]>([]);
  const [sentNext,setSentNext]=useState<string|null>(null);
  const [historyBusy,setHistoryBusy]=useState(false);
  const noticePending=useRef(false);
  const noticeRequest=useRef<{signature:string;key:string}|null>(null);


  // ── Boot ──────────────────────────────────────────────────────────────────

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const yearData = await api.get<AcademicYear[]>('/academic-years');
        const active = selectActiveAcademicYear(yearData);
        const gradeQuery = activeGradeQuery(active);
        if (!active || !gradeQuery) {
          if (mounted) setInitError('No active academic year. Contact admin.');
          return;
        }
        const gradeData = await api.get<Grade[]>('/grades', gradeQuery);
        if (!mounted) return;
        setActiveYear(active);
        setGrades(Array.isArray(gradeData) ? gradeData : []);
      } catch (err) {
        if (mounted) setInitError(getErrorMessage(err));
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  // ── Load sections ─────────────────────────────────────────────────────────

  useEffect(() => {
    if (!selectedGrade) { setSections([]); return; }
    let mounted = true;
    setSectionsLoading(true);
    api.get<Section[]>('/sections', { gradeId: selectedGrade.id })
      .then(d => { if (mounted) setSections(Array.isArray(d) ? d : []); })
      .catch(err => { if (mounted) Alert.alert('Error', getErrorMessage(err)); })
      .finally(() => { if (mounted) setSectionsLoading(false); });
    return () => { mounted = false; };
  }, [selectedGrade]);

  // ── Load students ─────────────────────────────────────────────────────────

  useEffect(() => {
    if (!selectedSection) { setStudents([]); return; }
    let mounted = true;
    setStudentsLoading(true);
    api.get<Student[]>('/students', { sectionId: selectedSection.id })
      .then(d => { if (mounted) setStudents(Array.isArray(d) ? d : []); })
      .catch(err => { if (mounted) Alert.alert('Error', getErrorMessage(err)); })
      .finally(() => { if (mounted) setStudentsLoading(false); });
    return () => { mounted = false; };
  }, [selectedSection]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  const clearDraft = useCallback(() => {
    setSelection([]); setPartial(''); setPaidDateBS(getTodayBS()); setPaymentMethod('CASH');
    setExternalReceipt(''); setReceivedFrom(''); paymentRequest.current = null;
  }, []);
  const resetStudent = useCallback(() => {
    ledgerEpoch.current++; setSelectedStudent(null); setLedger(null); setLedgerError(''); setLedgerLoading(false); setReceipt(null); clearDraft();
  }, [clearDraft]);
  const handleSelectGrade = (grade: Grade) => {
    if (paymentPending.current) return;
    setSelectedGrade(grade); setSelectedSection(null); setSearchText(''); resetStudent();
  };
  const handleSelectSection = (section: Section) => {
    if (paymentPending.current) return;
    setSelectedSection(section); setSearchText(''); resetStudent();
  };
  const handleClosePicker = useCallback(() => { setShowPicker(false); setSearchText(''); }, []);

  const fetchLedger = useCallback(async (student: Student) => {
    if (!activeYear) return;
    const epoch = ++ledgerEpoch.current;
    setLedgerLoading(true); setLedgerError(''); setLedger(null);
    try {
      const data = await api.get<FeeLedger>(`/fees/student-ledger/${encodeURIComponent(student.id)}`, { academicYearId: activeYear.id });
      if (epoch !== ledgerEpoch.current) return;
      if (!data || data.student.id !== student.id) throw new Error('Student ledger did not match the requested student.');
      setLedger(data);
    } catch (err) {
      if (epoch === ledgerEpoch.current) setLedgerError(getErrorMessage(err));
    } finally { if (epoch === ledgerEpoch.current) setLedgerLoading(false); }
  }, [activeYear]);
  const loadLedger = useCallback(async (student: Student) => {
    if (paymentPending.current) return;
    setSelectedStudent(student); setShowPicker(false); setSearchText(''); setReceipt(null); clearDraft();
    await fetchLedger(student);
  }, [fetchLedger, clearDraft]);
  const groups = useMemo(() => ledger ? feeGroups(ledger) : [], [ledger]);
  const payment = useMemo(() => selectPayment(groups, selection, partial), [groups, selection, partial]);
  const todayMonthIndex = Number(getTodayBS().split('/')[1]);
  const todayMonth = BS_MONTH_NAMES[todayMonthIndex - 1] ?? '';
  async function sendNotice(single:boolean) {
    if (!canSend||noticePending.current||!activeYear||!todayMonth||(single?!selectedStudent:!selectedSection)) return;
    if (noticeDue.trim()&&!/^\d{4}\/\d{2}\/\d{2}$/.test(noticeDue.trim())) return Alert.alert("Payment deadline","Use YYYY/MM/DD (BS), or leave blank.");
    const payload={academicYearId:activeYear.id,month:todayMonth,dueDate:noticeDue.trim()||undefined,...(single?{studentId:selectedStudent!.id}:{sectionId:selectedSection!.id})};
    noticePending.current=true;
    const confirmed=await new Promise<boolean>(r=>Alert.alert(single?"Send to linked parent(s)?":"Send to class parents?", "Sends current "+todayMonth+" dues only. Students without linked parents or outstanding fees are skipped. No new charge.",[{text:"Cancel",style:"cancel",onPress:()=>r(false)},{text:"Send",onPress:()=>r(true)}],{cancelable:true,onDismiss:()=>r(false)}));
    if(!confirmed){noticePending.current=false;return;}
    setSendingNotice(true);
    try{
      const signature=JSON.stringify(payload);
      if(noticeRequest.current?.signature!==signature)noticeRequest.current={signature,key:`mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`};
      const result=await api.post<{sent:number;unlinked:number;settled:number;replayed:boolean}>("/parent-portal/management/fee-notices",{...payload,requestKey:noticeRequest.current.key});
      noticeRequest.current=null;
      Alert.alert("Fee notices",result.replayed?"Already sent: "+result.sent+" deliveries.":result.sent+" sent · "+result.unlinked+" without linked parents · "+result.settled+" with no fees due");
      if(showSent)void loadSent();
    }catch(e){Alert.alert("Could not send notice",getErrorMessage(e));}
    finally{noticePending.current=false;setSendingNotice(false);}
  }
  async function loadSent(before?:string) {
    if(!activeYear||historyBusy)return;
    setHistoryBusy(true);
    try{const page=await api.get<{rows:SentRow[];next:string|null}>("/parent-portal/management/fee-notices",{academicYearId:activeYear.id,...(before?{before}:{})});
      setSentHistory(old=>before?[...old,...page.rows]:page.rows);setSentNext(page.next);setShowSent(true);}
    catch(e){Alert.alert("Could not load history",getErrorMessage(e));}
    finally{setHistoryBusy(false);}
  }
  const toggle = (key: string) => {
    if (!canCollect || paying || paymentPending.current) return;
    setPartial(''); setSelection(prev => prev.includes(key) ? prev.filter(k=>k!==key) : [...prev,key]);
  };
  const askRepeat = (number: string) => new Promise<boolean>(resolve => Alert.alert('Record a separate payment?', `Receipt ${number} already records the same amount for these fees. Confirm only if you received a second payment.`, [{text:'Cancel',style:'cancel',onPress:()=>resolve(false)},{text:'Record separate payment',onPress:()=>resolve(true)}], {cancelable:true,onDismiss:()=>resolve(false)}));
  const handleCollect = async () => {
    if (!canCollect || !ledger || !selectedStudent || ledger.student.id!==selectedStudent.id || !activeYear || ledgerLoading || paymentPending.current || !payment.valid || !payment.items.length) return;
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(paidDateBS.trim())) { Alert.alert('Error','Enter a valid payment date in YYYY/MM/DD format.'); return; }
    const payload = {studentId:ledger.student.id,academicYearId:activeYear.id,paymentDate:paidDateBS.trim(),paymentMethod,receivedFrom:receivedFrom.trim()||undefined,externalReceipt:externalReceipt.trim()||undefined,items:payment.items};
    const signature=JSON.stringify(payload);
    if (paymentRequest.current?.signature!==signature) paymentRequest.current={signature,key:`mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`};
    const requestKey=paymentRequest.current.key;
    const post = (confirmedRepeatOf?: string) => api.post<{receiptNumber:string;totalAmount:number}>('/fees/payments/bulk',{...payload,requestKey,confirmedRepeatOf});
    paymentPending.current=true;setPaying(true);
    try {
      let result;
      try { result=await post(); }
      catch (error) {
        const number=matchingReceipt(error);
        if (!number) throw error;
        if (!await askRepeat(number)) { clearDraft(); await fetchLedger(selectedStudent); return; }
        result=await post(number);
      }
      setReceipt({...result,studentName:selectedStudent.name});clearDraft();
      await fetchLedger(selectedStudent);
      Alert.alert('Payment recorded',`Rs ${feeAmount(result.totalAmount)} collected for ${selectedStudent.name} · Receipt ${result.receiptNumber}`);
    } catch (err) {
      // A known stale balance/validation rejection requires fresh selection. If the
      // network failed after recording, retry the identical draft/idempotency key.
      if (shouldReloadBalance(err)) { clearDraft(); await fetchLedger(selectedStudent); }
      Alert.alert('Unable to collect',getErrorMessage(err));
    } finally { paymentPending.current=false;setPaying(false); }
  };
  const filteredStudents = students.filter(s=>s.name.toLowerCase().includes(searchText.toLowerCase()));
  const hasAnythingDue=groups.some(g=>g.balance>0);

  // ── Render ────────────────────────────────────────────────────────────────

  if (loading) return <LoadingScreen />;

  if (initError) {
    return (
      <View style={s.errorBox}>
        <Text style={s.errorIcon}>⚠️</Text>
        <Text style={s.errorText}>{initError}</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={s.container} contentContainerStyle={{ paddingBottom: 120 }} keyboardShouldPersistTaps="handled">

        {/* Grade */}
        <View style={s.section}>
          <Text style={s.label}>Grade {activeYear ? `· ${activeYear.yearBS} B.S.` : ''}</Text>
          {grades.length === 0 ? <Text style={s.hint}>No grades available.</Text> : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={s.row}>
                {grades.map(g => (
                  <TouchableOpacity key={g.id} style={[s.chip, selectedGrade?.id === g.id && s.chipOn]} onPress={() => handleSelectGrade(g)} disabled={paying}>
                    <Text style={[s.chipTxt, selectedGrade?.id === g.id && s.chipTxtOn]}>{g.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          )}
        </View>

        {/* Section */}
        {selectedGrade && (
          <View style={s.section}>
            <Text style={s.label}>Section</Text>
            {sectionsLoading ? <ActivityIndicator size="small" color={Colors.primary} /> :
              sections.length === 0 ? <Text style={s.hint}>No sections for this grade.</Text> : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={s.row}>
                    {sections.map(sec => (
                      <TouchableOpacity key={sec.id} style={[s.chip, selectedSection?.id === sec.id && s.chipOn]} onPress={() => handleSelectSection(sec)} disabled={paying}>
                        <Text style={[s.chipTxt, selectedSection?.id === sec.id && s.chipTxtOn]}>{sec.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              )}
          </View>
        )}

        {/* Student */}
        {selectedSection && (
          <View style={s.section}>
            <Text style={s.label}>Student</Text>
            {studentsLoading ? <ActivityIndicator size="small" color={Colors.primary} /> : (
              <TouchableOpacity style={s.picker} onPress={() => setShowPicker(true)} disabled={paying}>
                <Text style={selectedStudent ? s.pickerVal : s.pickerPh}>
                  {selectedStudent ? selectedStudent.name : 'Tap to select student...'}
                </Text>
                <Text style={s.arrow}>▼</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {canSend&&selectedSection&&<View style={{paddingHorizontal:Spacing.lg,paddingVertical:Spacing.md}}><Card>
          <Text style={s.invName}>Fee notices · {todayMonth}</Text>
          <Text style={s.choiceDetail}>Send to the linked parent's app. Printing is available on web.</Text>
          <TextInput accessibilityLabel="Payment deadline (BS, optional)" placeholder="Deadline (YYYY/MM/DD BS, optional)" value={noticeDue} onChangeText={setNoticeDue} style={s.picker} editable={!sendingNotice}/>
          {selectedStudent&&<Button title="Send to parents" disabled={sendingNotice||paying||ledgerLoading} onPress={()=>void sendNotice(true)}/>}
          <Button title="Send to class parents" variant="outline" disabled={sendingNotice||paying} onPress={()=>void sendNotice(false)}/>
          <Button title={showSent?"Hide sent history":"Sent history"} variant="outline" disabled={historyBusy} onPress={()=>showSent?setShowSent(false):void loadSent()}/>
          {showSent&&<View>{sentHistory.length?sentHistory.map(n=><View key={n.id} style={{paddingVertical:8,borderTopWidth:1,borderTopColor:Colors.border}}><Text style={s.choiceTitle}>{n.snapshot.student.name} · {n.snapshot.student.className} {n.snapshot.student.section} · Rs {feeAmount(n.snapshot.amount)}</Text><Text style={s.choiceDetail}>To {n.recipient} · {n.snapshot.month} {n.snapshot.yearBS}</Text><Text style={s.choiceDetail}>{new Date(n.sentAt).toLocaleString('en-GB',{timeZone:'Asia/Kathmandu'})} · {n.sender}{n.snapshot.dueDate?' · Due '+n.snapshot.dueDate:''}</Text>{n.snapshot.items.map((i,k)=><Text key={k} style={s.choiceDetail}>{i.category}{i.paidMonth?' · '+i.paidMonth:''} · Rs {feeAmount(i.amount)}</Text>)}</View>):<Text style={s.choiceDetail}>No sent fee notices.</Text>}{sentNext&&<Button title="Load more" disabled={historyBusy} variant="outline" onPress={()=>void loadSent(sentNext)}/>}</View>}
        </Card></View>}
        {/* Invoice loading */}
        {ledgerLoading && (
          <View style={s.center}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={s.loadingTxt}>Loading fee ledger...</Text>
          </View>
        )}

        {ledgerError && selectedStudent && !ledgerLoading && <Card style={{margin:Spacing.lg}}><Text style={s.hint}>{ledgerError}</Text><Button title="Retry ledger" variant="outline" onPress={()=>void fetchLedger(selectedStudent)} /></Card>}
        {receipt && <View style={{paddingHorizontal:Spacing.lg,paddingTop:Spacing.md}}><Card style={s.receiptSuccess}><Text style={s.allPaid}>Payment recorded · {receipt.receiptNumber}</Text><Text style={s.choiceDetail}>{receipt.studentName} · Rs {feeAmount(receipt.totalAmount)}</Text></Card></View>}
        {ledger && selectedStudent && !ledgerLoading && (
          <View style={{padding:Spacing.lg,gap:Spacing.md}}>
            <Card><Text style={s.invName}>{ledger.student.name}</Text><Text style={s.invMeta}>{ledger.student.className} – {ledger.student.section}{ledger.student.rollNo!=null?` · Roll #${ledger.student.rollNo}`:''}</Text><Text style={s.invMeta}>Academic year {activeYear?.yearBS} B.S. · Current month {todayMonth}</Text></Card>
            {!hasAnythingDue && <Card><Text style={s.allPaid}>All fees paid for this academic year</Text></Card>}
            <Card>
              <Text style={s.invName}>Monthly fees</Text>
              <Text style={s.advanceSub}>{canCollect?'Select only the months you want to collect. Past and future months can be selected independently.':'View full-year fee balances.'}</Text>
              {ledger.monthGrid.map(month=>{
                const group=groups.find(g=>g.key===`month:${month.month}`)!;
                const detail=month.status==='NOT_APPLICABLE'?'Not applicable':group.balance===0?(month.totalDue>0?'Paid':'No fee'):month.monthIndex<todayMonthIndex?'Overdue':month.monthIndex===todayMonthIndex?'Due this month':'Advance payment';
                return <FeeChoice key={group.key} group={group} checked={selection.includes(group.key)} disabled={!canCollect||group.balance===0||paying} title={month.month} detail={detail} lines={month.categories} onPress={()=>toggle(group.key)} />;
              })}
            </Card>
            {ledger.fixedFees.length>0 && <Card><Text style={s.invName}>Other fees</Text><Text style={s.advanceSub}>Select fixed fees separately from monthly fees.</Text>{ledger.fixedFees.map(fee=>{
              const group=groups.find(g=>g.key===`fixed:${fee.categoryId}`)!;
              const detail=group.balance===0?'Paid':fee.dueMonth&&BS_MONTH_NAMES.indexOf(fee.dueMonth)<todayMonthIndex-1?`Carried forward from ${fee.dueMonth}`:fee.dueMonth?`Due ${fee.dueMonth}`:'Fixed fee';
              return <FeeChoice key={group.key} group={group} checked={selection.includes(group.key)} disabled={!canCollect||group.balance===0||paying} title={fee.categoryName} detail={detail} onPress={()=>toggle(group.key)} />;
            })}</Card>}
            {canCollect && hasAnythingDue && <Card style={s.totalCard}>
              <Text style={s.invName}>Record payment</Text>
              {payment.chosen.length ? <>
                {payment.chosen.map(group=><View key={group.key} style={s.totalRow}><Text style={s.breakdown}>{group.label}</Text><Text style={s.choiceAmount}>Rs {feeAmount(group.balance)}</Text></View>)}
                <View style={s.totalRow}><Text style={s.totalLabel}>Selected balance</Text><Text style={s.totalAmt}>Rs {feeAmount(payment.balance)}</Text></View>
                <Text style={s.fieldLbl}>Amount received (Rs)</Text><TextInput accessibilityLabel="Amount received (Rs)" style={s.dateInput} value={partial} onChangeText={setPartial} placeholder={feeAmount(payment.balance)} keyboardType="decimal-pad" editable={!paying}/>
                <Text style={s.choiceDetail}>Leave blank to collect the full selection. Partial payments apply to selected months in calendar order, then selected other fees.</Text>
                {!payment.valid && <Text style={{color:Colors.danger}}>Enter a positive amount within the selected balance, with up to two decimal places.</Text>}
                <Text style={s.fieldLbl}>Payment Date (BS) *</Text><TextInput accessibilityLabel="Payment Date (BS)" style={s.dateInput} value={paidDateBS} onChangeText={setPaidDateBS} placeholder="YYYY/MM/DD" keyboardType="default" maxLength={10} editable={!paying}/>
                <Text style={s.fieldLbl}>Payment method</Text><View style={s.row}>{['CASH','BANK','ONLINE'].map(method=><TouchableOpacity key={method} accessibilityRole="radio" accessibilityState={{checked:paymentMethod===method}} disabled={paying} style={[s.chip,paymentMethod===method&&s.chipOn]} onPress={()=>setPaymentMethod(method)}><Text style={[s.chipTxt,paymentMethod===method&&s.chipTxtOn]}>{method==='CASH'?'Cash':method==='BANK'?'Bank':'Online'}</Text></TouchableOpacity>)}</View>
                <Text style={s.fieldLbl}>External receipt no. (optional)</Text><TextInput accessibilityLabel="External receipt no. (optional)" style={s.dateInput} value={externalReceipt} onChangeText={setExternalReceipt} maxLength={100} editable={!paying}/>
                <Text style={s.fieldLbl}>Received from (optional)</Text><TextInput accessibilityLabel="Received from (optional)" style={s.dateInput} value={receivedFrom} onChangeText={setReceivedFrom} maxLength={120} editable={!paying}/>
                <View style={s.totalRow}><Text style={s.totalLabel}>Payment total</Text><Text style={s.totalAmt}>Rs {feeAmount(payment.total)}</Text></View>
                <Button title={`Collect Rs ${feeAmount(payment.total)}`} onPress={handleCollect} loading={paying} disabled={!payment.valid||!paidDateBS.trim()} style={{marginTop:Spacing.sm}}/>
              </>:<Text style={s.choiceDetail}>Select one or more months or other fees above to collect.</Text>}
            </Card>}
          </View>
        )}
      </ScrollView>

      {/* Student picker modal */}
      <Modal visible={showPicker} animationType="slide" presentationStyle="pageSheet">
        <View style={s.modal}>
          <View style={s.modalHdr}>
            <Text style={s.modalTitle}>Select Student</Text>
            <TouchableOpacity onPress={handleClosePicker} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
              <Text style={s.modalClose}>✕</Text>
            </TouchableOpacity>
          </View>
          <View style={{ padding: Spacing.lg }}>
            <TextInput
              style={s.search}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="Search by name..."
              placeholderTextColor={Colors.textLight}
              autoFocus
              clearButtonMode="while-editing"
            />
          </View>
          <FlatList
            data={filteredStudents}
            keyExtractor={item => item.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<EmptyState icon="🔍" message={searchText ? `No students matching "${searchText}"` : 'No students found'} />}
            renderItem={({ item }) => (
              <TouchableOpacity style={s.stuRow} onPress={() => loadLedger(item)}>
                <Text style={s.stuName}>{item.name}</Text>
                {item.rollNo != null && <Text style={s.stuRoll}>Roll #{item.rollNo}</Text>}
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.surface },
  section: { backgroundColor: Colors.white, padding: Spacing.lg, borderBottomWidth: 1, borderBottomColor: Colors.border },
  label: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold as any, color: Colors.textMuted, marginBottom: Spacing.sm, textTransform: 'uppercase', letterSpacing: 0.5 },
  row: { flexDirection: 'row', gap: Spacing.sm },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, borderRadius: Radius.full, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white },
  chipOn: { backgroundColor: Colors.primaryTint, borderColor: Colors.primary },
  chipTxt: { fontSize: FontSize.sm, color: Colors.textMuted, fontWeight: FontWeight.medium as any },
  chipTxtOn: { color: Colors.primaryDark },
  picker: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, padding: Spacing.md, backgroundColor: Colors.white },
  pickerVal: { fontSize: FontSize.md, color: Colors.text, flex: 1 },
  pickerPh: { fontSize: FontSize.md, color: Colors.textLight, flex: 1 },
  arrow: { color: Colors.textMuted, marginLeft: Spacing.sm },
  center: { padding: Spacing.xxxl, alignItems: 'center' },
  loadingTxt: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: Spacing.sm },
  hint: { fontSize: FontSize.sm, color: Colors.textLight, fontStyle: 'italic' },
  errorBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.xxxl, gap: Spacing.md },
  errorIcon: { fontSize: 40 },
  errorText: { fontSize: FontSize.md, color: Colors.textMuted, textAlign: 'center' },
  // Invoice header
  invHeader: { backgroundColor: Colors.white, borderRadius: Radius.lg, padding: Spacing.lg, borderWidth: 1, borderColor: Colors.border },
  invName: { fontSize: FontSize.lg, fontWeight: FontWeight.bold as any, color: Colors.text },
  invMeta: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 2 },
  allPaid: { fontSize: FontSize.md, color: Colors.success, fontWeight: FontWeight.medium as any, paddingVertical: Spacing.sm },
  // Fee selection
  feeChoice: {flexDirection:"row",alignItems:"center",gap:Spacing.sm,paddingVertical:Spacing.md,borderBottomWidth:1,borderBottomColor:Colors.borderLight,minHeight:48},
  feeChoiceOn: {backgroundColor:Colors.primaryTint,borderRadius:Radius.sm,paddingHorizontal:Spacing.xs},
  checkbox: {width:23,height:23,borderWidth:1.5,borderColor:Colors.primary,borderRadius:Radius.sm,alignItems:"center",justifyContent:"center"},
  checkboxOn: {backgroundColor:Colors.primary},checkboxDisabled: {borderColor:Colors.border,backgroundColor:Colors.surfaceAlt},checkText: {fontSize:16,color:Colors.white,fontWeight:FontWeight.bold},
  choiceTitle: {fontSize:FontSize.md,fontWeight:FontWeight.semibold,color:Colors.text},choiceDetail: {fontSize:FontSize.sm,color:Colors.textMuted,marginTop:2},choiceAmount: {fontSize:FontSize.sm,fontWeight:FontWeight.bold,color:Colors.text},receiptSuccess:{backgroundColor:Colors.successBg,borderColor:Colors.success},
  // Arrears banner
  arrearsBanner: { backgroundColor: '#FEF2F2', borderRadius: Radius.sm, padding: Spacing.sm, marginBottom: Spacing.sm },
  arrearsBannerTxt: { fontSize: FontSize.sm, color: Colors.danger, fontWeight: FontWeight.medium as any },
  // Advance stepper
  advanceSub: { fontSize: FontSize.sm, color: Colors.textMuted, marginBottom: Spacing.md },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepBtn: { width: 44, height: 44, borderRadius: Radius.full, backgroundColor: Colors.primary, justifyContent: 'center', alignItems: 'center' },
  stepBtnOff: { backgroundColor: Colors.border },
  stepBtnTxt: { fontSize: 22, color: Colors.white, fontWeight: FontWeight.bold as any, lineHeight: 26 },
  stepBtnTxtOff: { color: Colors.textLight },
  stepCenter: { flex: 1, alignItems: 'center' },
  stepCount: { fontSize: 28, fontWeight: FontWeight.bold as any, color: Colors.text },
  stepLabel: { fontSize: FontSize.xs, color: Colors.textMuted, textAlign: 'center', marginTop: 2 },
  // Total card
  totalCard: { gap: Spacing.sm },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  totalLabel: { fontSize: FontSize.lg, fontWeight: FontWeight.bold as any, color: Colors.text },
  totalAmt: { fontSize: FontSize.xl, fontWeight: FontWeight.bold as any, color: Colors.success },
  breakdown: { fontSize: FontSize.sm, color: Colors.textMuted },
  fieldLbl: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold as any, color: Colors.text, marginTop: Spacing.xs },
  dateInput: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, padding: Spacing.md, fontSize: FontSize.md, color: Colors.text, marginTop: Spacing.xs, backgroundColor: Colors.white },
  // Modal
  modal: { flex: 1, backgroundColor: Colors.white },
  modalHdr: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.lg, borderBottomWidth: 1, borderBottomColor: Colors.border },
  modalTitle: { fontSize: FontSize.xl, fontWeight: FontWeight.bold as any, color: Colors.text },
  modalClose: { fontSize: FontSize.xl, color: Colors.textMuted, padding: Spacing.sm },
  search: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, padding: Spacing.md, fontSize: FontSize.md, color: Colors.text, backgroundColor: Colors.surface },
  stuRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.lg, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  stuName: { fontSize: FontSize.md, color: Colors.text, fontWeight: FontWeight.medium as any, flex: 1 },
  stuRoll: { fontSize: FontSize.sm, color: Colors.textMuted },
});
