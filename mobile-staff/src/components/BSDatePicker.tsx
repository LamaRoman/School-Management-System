import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../theme';
import {
  BS_MONTH_NAMES, formatBSDate, getDaysInBSMonth, getStartWeekday, getTodayBS,
  isSupportedBSYear, parseBSDate,
} from '../utils/bsDate';
import { dayLabel, shiftMonth } from '../utils/calendarMonth';

interface Props {
  label: string;
  value: string;
  onChange: (date: string) => void;
  initialDate?: string;
  disabled?: boolean;
}

export default function BSDatePicker({ label, value, onChange, initialDate, disabled }: Props) {
  const [month, setMonth] = useState<{ year: number; month: number } | null>(null);
  const today = getTodayBS();
  const open = () => {
    const parsed = parseBSDate(value || initialDate || today);
    setMonth(parsed && isSupportedBSYear(parsed.year) ? parsed : parseBSDate(today));
  };
  const close = () => setMonth(null);
  const select = (date: string) => {
    onChange(date);
    close();
  };

  const startWeekday = month ? getStartWeekday(month.year, month.month) : 0;
  const daysInMonth = month ? getDaysInBSMonth(month.year, month.month) : 0;
  const navigationButton = (
    direction: string,
    icon: React.ComponentProps<typeof Ionicons>['name'],
    target: { year: number; month: number },
  ) => {
    const unavailable = !isSupportedBSYear(target.year);
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={direction} disabled={unavailable}
        onPress={() => setMonth(target)} style={styles.navButton}>
        <Ionicons name={icon} size={18} color={unavailable ? Colors.textLight : Colors.primary} />
      </Pressable>
    );
  };

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={value ? `${label}, ${value}` : label}
        accessibilityState={{ disabled, expanded: !!month }}
        disabled={disabled}
        onPress={open}
        style={styles.trigger}
      >
        <Ionicons name="calendar-outline" size={19} color={Colors.primary} />
        <Text style={value ? styles.value : styles.placeholder}>{value || 'Choose date'}</Text>
      </Pressable>

      {month && (
        <Modal transparent visible animationType="fade" onRequestClose={close}>
          <View style={styles.overlay}>
            <ScrollView style={styles.dialog} contentContainerStyle={styles.dialogContent} accessibilityViewIsModal>
              <Text accessibilityRole="header" style={styles.title}>{label}</Text>
              <View style={styles.monthNav}>
                {navigationButton('Previous year', 'play-back', { ...month, year: month.year - 1 })}
                {navigationButton('Previous month', 'chevron-back', shiftMonth(month.year, month.month, -1))}
                <Text accessibilityLiveRegion="polite" style={styles.month}>{BS_MONTH_NAMES[month.month - 1]} {month.year}</Text>
                {navigationButton('Next month', 'chevron-forward', shiftMonth(month.year, month.month, 1))}
                {navigationButton('Next year', 'play-forward', { ...month, year: month.year + 1 })}
              </View>
              <View style={styles.grid}>
                {Array.from({ length: 7 }, (_, index) => (
                  <Text key={index} style={[styles.cell, styles.weekday]}>{dayLabel(index)}</Text>
                ))}
                {Array.from({ length: startWeekday }, (_, index) => (
                  <View key={`blank-${index}`} style={styles.cell} />
                ))}
                {Array.from({ length: daysInMonth }, (_, index) => {
                  const date = formatBSDate(month.year, month.month, index + 1);
                  const selected = date === value;
                  return (
                    <View key={date} style={styles.cell}>
                      <Pressable accessibilityRole="button" accessibilityLabel={date}
                        accessibilityState={{ selected }} onPress={() => select(date)}
                        style={[styles.day, date === today && styles.today, selected && styles.selected]}>
                        <Text style={[styles.dayText, selected && styles.selectedText]}>{index + 1}</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
              <View style={styles.footer}>
                <Pressable accessibilityRole="button" onPress={() => select(today)} style={styles.footerButton}>
                  <Text style={styles.footerText}>Today</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={close} style={styles.footerButton}>
                  <Text style={styles.footerText}>Cancel</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginTop: Spacing.md },
  label: { color: Colors.text, fontSize: FontSize.sm, fontWeight: FontWeight.medium, marginBottom: Spacing.xs },
  trigger: {
    minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, paddingHorizontal: Spacing.md,
  },
  value: { color: Colors.text, fontSize: FontSize.md },
  placeholder: { color: Colors.textMuted, fontSize: FontSize.md },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.md, backgroundColor: '#0007' },
  dialog: { flexGrow: 0, width: '100%', maxWidth: 390, maxHeight: '90%', backgroundColor: Colors.white, borderRadius: Radius.lg },
  dialogContent: { padding: Spacing.md },
  title: { color: Colors.text, fontSize: FontSize.lg, fontWeight: FontWeight.bold, marginBottom: Spacing.sm },
  monthNav: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.sm },
  navButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  month: { flex: 1, textAlign: 'center', color: Colors.primary, fontSize: FontSize.md, fontWeight: FontWeight.bold },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '14.28%' },
  weekday: { paddingVertical: Spacing.xs, textAlign: 'center', color: Colors.textMuted, fontSize: FontSize.xs },
  day: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.sm },
  today: { backgroundColor: Colors.surfaceAlt },
  selected: { backgroundColor: Colors.primaryTint, borderWidth: 1, borderColor: Colors.primary },
  dayText: { color: Colors.text, fontSize: FontSize.sm },
  selectedText: { color: Colors.primaryDark, fontWeight: FontWeight.bold },
  footer: { flexDirection: 'row', justifyContent: 'space-between', marginTop: Spacing.sm },
  footerButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Spacing.sm },
  footerText: { color: Colors.primary, fontWeight: FontWeight.semibold },
});
