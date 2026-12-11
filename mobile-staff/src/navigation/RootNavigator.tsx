import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import { LoadingScreen } from '../components/ui';
import { Colors, FontSize, FontWeight, Spacing } from '../theme';
import LoginScreen from '../screens/auth/LoginScreen';
import TeacherDashboard from '../screens/teacher/DashboardScreen';
import AttendanceScreen from '../screens/teacher/AttendanceScreen';
import MarksScreen from '../screens/teacher/MarksScreen';
import ResultsScreen from '../screens/teacher/ResultsScreen';
import StudentsScreen from '../screens/teacher/StudentsScreen';
import ExamRoutineScreen from '../screens/teacher/ExamRoutineScreen';
import ObservationsScreen from '../screens/teacher/ObservationsScreen';
import ReportCardsScreen from '../screens/teacher/ReportCardsScreen';
import HomeworkScreen from '../screens/teacher/HomeworkScreen';
import AccountantDashboard from '../screens/accountant/DashboardScreen';
import { ReportsMenuScreen, CashBookScreen, DefaultersScreen, PaymentHistoryScreen, MonthlySummaryScreen } from '../screens/accountant/ReportsScreens';
import StudentsLookupScreen from '../screens/accountant/StudentsLookupScreen';
import FeeCollectionScreen from '../screens/accountant/FeeCollectionScreen';
import NoticesScreen from '../screens/shared/NoticesScreen';
import CalendarScreen from '../screens/shared/CalendarScreen';
import ProfileScreen from '../screens/shared/ProfileScreen';

const Stack = createStackNavigator();
const Tab = createBottomTabNavigator();

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const makeOptions = (icons: Record<string, [IconName, IconName]>, bottomInset: number) => ({ route }: any) => ({
  tabBarStyle: { backgroundColor: Colors.white, borderTopColor: Colors.border, paddingBottom: bottomInset + 4, paddingTop: 4, height: 60 + bottomInset },
  tabBarActiveTintColor: Colors.primary, tabBarInactiveTintColor: Colors.textMuted,
  tabBarLabelStyle: { fontSize: FontSize.xs, fontWeight: FontWeight.medium as any },
  tabBarIcon: ({ focused, color }: { focused: boolean; color: string }) => {
    const [active, inactive] = icons[route.name] || ['ellipse', 'ellipse-outline'];
    return <Ionicons name={focused ? active : inactive} size={22} color={color} />;
  },
  headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white,
  headerTitleStyle: { fontWeight: FontWeight.bold as any, fontSize: FontSize.lg },
});

function TeacherTabs() {
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator screenOptions={makeOptions({
      Home: ['home', 'home-outline'],
      Attendance: ['checkmark-circle', 'checkmark-circle-outline'],
      Marks: ['create', 'create-outline'],
      Homework: ['book', 'book-outline'],
      Profile: ['person', 'person-outline'],
    }, insets.bottom)}>
      <Tab.Screen name="Home" component={TeacherDashboard} options={{ title: 'Dashboard' }} />
      <Tab.Screen name="Attendance" component={AttendanceScreen} />
      <Tab.Screen name="Marks" component={MarksScreen} options={{ title: 'Mark Entry' }} />
      <Tab.Screen name="Homework" component={HomeworkScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function AccountantTabs() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator screenOptions={makeOptions({
      Home: ['home', 'home-outline'],
      Collect: ['cash', 'cash-outline'],
      Notices: ['megaphone', 'megaphone-outline'],
      Profile: ['person', 'person-outline'],
    }, insets.bottom)}>
      <Tab.Screen name="Home" component={AccountantDashboard} options={{ title: 'Dashboard' }} />
      <Tab.Screen name="Collect" component={FeeCollectionScreen} options={{ title: user?.role === 'ACCOUNTANT' ? 'Fee Collection' : 'Fee Overview' }} />
      <Tab.Screen name="Notices" component={NoticesScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function WrongAppScreen() {
  const { logout } = useAuth();
  return (
    <View style={s.wrongApp}>
      <Text style={s.icon}>🏫</Text>
      <Text style={s.title}>Wrong App</Text>
      <Text style={s.msg}>This app is for school staff only (teachers and accountants).{'\n\n'}Parents and guardians should use the <Text style={s.bold}>Zentara Parent</Text> app.</Text>
      <TouchableOpacity style={s.btn} onPress={logout}><Text style={s.btnText}>Log out</Text></TouchableOpacity>
    </View>
  );
}

export default function RootNavigator() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!user ? <Stack.Screen name="Login" component={LoginScreen} />
          : user.role === 'TEACHER' ? (
            <>
              <Stack.Screen name="Teacher" component={TeacherTabs} />
              {/* Reached from the dashboard's "Notices" quick action (teachers have no Notices tab). */}
              <Stack.Screen
                name="Notices"
                component={NoticesScreen}
                options={{ headerShown: true, title: 'Notices', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
              <Stack.Screen
                name="Calendar"
                component={CalendarScreen}
                options={{ headerShown: true, title: 'Calendar', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
              <Stack.Screen
                name="Students"
                component={StudentsScreen}
                options={{ headerShown: true, title: 'My Students', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
              <Stack.Screen
                name="ExamRoutine"
                component={ExamRoutineScreen}
                options={{ headerShown: true, title: 'Exam Routine', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
              <Stack.Screen
                name="Observations"
                component={ObservationsScreen}
                options={{ headerShown: true, title: 'Observations', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
              <Stack.Screen
                name="ReportCards"
                component={ReportCardsScreen}
                options={{ headerShown: true, title: 'Report Cards', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
              {/* Class teachers mark an exam complete here; reached from the dashboard. */}
              <Stack.Screen
                name="Results"
                component={ResultsScreen}
                options={{ headerShown: true, title: 'Results', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
            </>
          )
          : user.role === 'ACCOUNTANT' || user.role === 'ADMIN' ? (
            <>
              <Stack.Screen name="Accountant" component={AccountantTabs} />
              <Stack.Screen name="StudentsLookup" component={StudentsLookupScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white, title: 'Students' }} />
              <Stack.Screen name="Reports" component={ReportsMenuScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white, title: 'Reports' }} />
              <Stack.Screen name="ReportCashBook" component={CashBookScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white, title: 'Daily Cash Book' }} />
              <Stack.Screen name="ReportDefaulters" component={DefaultersScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white, title: 'Fee Defaulters' }} />
              <Stack.Screen name="ReportPayments" component={PaymentHistoryScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white, title: 'Payment History' }} />
              <Stack.Screen name="ReportMonthly" component={MonthlySummaryScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white, title: 'Monthly Summary' }} />
              <Stack.Screen
                name="Calendar"
                component={CalendarScreen}
                options={{ headerShown: true, title: 'Calendar', headerStyle: { backgroundColor: Colors.primary }, headerTintColor: Colors.white }}
              />
            </>
          )
          : <Stack.Screen name="Wrong" component={WrongAppScreen} />}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const s = StyleSheet.create({
  wrongApp: { flex: 1, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center', padding: Spacing.xxxl, gap: Spacing.lg },
  icon: { fontSize: 64 }, title: { fontSize: 24, fontWeight: FontWeight.bold as any, color: Colors.text },
  msg: { fontSize: FontSize.md, color: Colors.textMuted, textAlign: 'center', lineHeight: 24 },
  bold: { fontWeight: FontWeight.bold as any, color: Colors.primary },
  btn: { backgroundColor: Colors.danger, paddingHorizontal: Spacing.xxxl, paddingVertical: Spacing.md, borderRadius: 8, marginTop: Spacing.md },
  btnText: { color: Colors.white, fontWeight: FontWeight.bold as any, fontSize: FontSize.md },
});