import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import { SubscriptionProvider, useSubscription } from '../hooks/useSubscription';
import { SubscriptionPage } from '../components/SubscriptionAccess';
import type { Feature } from '../utils/subscription';
import { canCollectFees } from '../utils/subscription';
import { LoadingScreen } from '../components/ui';
import { Colors, FontSize, FontWeight, Spacing, Radius } from '../theme';
import LoginScreen from '../screens/auth/LoginScreen';
import ParentScreen from '../screens/parent/ParentScreen';
import StaffActivationScreen from '../screens/auth/StaffActivationScreen';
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
import AdminAttendanceScreen from '../screens/admin/AdminAttendanceScreen';
import NoticesScreen from '../screens/shared/NoticesScreen';
import CalendarScreen from '../screens/shared/CalendarScreen';
import ProfileScreen from '../screens/shared/ProfileScreen';
import SchoolSubscriptionScreen from '../screens/admin/SchoolSubscriptionScreen';

const Stack = createStackNavigator();
const Tab = createBottomTabNavigator();

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const makeOptions = (icons: Record<string, [IconName, IconName]>, bottomInset: number) => ({ route }: any) => ({
  tabBarStyle: { backgroundColor: Colors.white, borderTopColor: Colors.border, paddingBottom: bottomInset + 4, paddingTop: 4, height: 60 + bottomInset },
  tabBarActiveTintColor: Colors.primary, tabBarInactiveTintColor: Colors.textMuted,
  tabBarLabelStyle: { fontSize: FontSize.xs, fontWeight: FontWeight.medium as any },
  tabBarItemStyle: { paddingHorizontal: 2 },
  tabBarIcon: ({ focused, color }: { focused: boolean; color: string }) => {
    const [active, inactive] = icons[route.name] || ['ellipse', 'ellipse-outline'];
    return <View style={[s.tabIcon, focused && s.tabIconActive]}><Ionicons name={focused ? active : inactive} size={22} color={color} /></View>;
  },
  headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text,
  headerTitleStyle: { fontWeight: FontWeight.bold as any, fontSize: FontSize.lg },
});

const tabFeature: Record<string, Feature> = { Home: 'CORE', Attendance: 'CORE', Marks: 'CORE', Homework: 'CORE', Collect: 'BASIC_FEES', Notices: 'CORE' };
function tabLayout({ children, route }: any) {
  return <SubscriptionPage profile={route.name === 'Profile'} dashboard={route.name === 'Home'} feature={tabFeature[route.name]}>{children}</SubscriptionPage>;
}

function TeacherTabs() {
  const sub = useSubscription();
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator screenLayout={tabLayout} screenOptions={makeOptions({
      Home: ['home', 'home-outline'],
      Attendance: ['checkmark-circle', 'checkmark-circle-outline'],
      Marks: ['create', 'create-outline'],
      Homework: ['book', 'book-outline'],
      Profile: ['person', 'person-outline'],
    }, insets.bottom)}>
      <Tab.Screen name="Home" component={TeacherDashboard} options={{ title: 'Dashboard' }} />
      {sub.canReadWorkspace('TEACHER') && sub.canRead('CORE') && <Tab.Screen name="Attendance" component={AttendanceScreen} />}
      {sub.canReadWorkspace('TEACHER') && sub.canRead('CORE') && <Tab.Screen name="Marks" component={MarksScreen} options={{ title: sub.canWrite('CORE') ? 'Mark Entry' : 'View Marks', tabBarLabel: 'Marks' }} />}
      {sub.canReadWorkspace('TEACHER') && sub.canRead('CORE') && <Tab.Screen name="Homework" component={HomeworkScreen} />}
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function AccountantTabs() {
  const { user } = useAuth();
  const sub = useSubscription();
  const insets = useSafeAreaInsets();
  const canCollect = canCollectFees(sub.entitlement, sub.fresh, user?.role);
  return (
    <Tab.Navigator screenLayout={tabLayout} screenOptions={makeOptions({
      Home: ['home', 'home-outline'],
      Collect: ['cash', 'cash-outline'],
      Notices: ['megaphone', 'megaphone-outline'],
      Profile: ['person', 'person-outline'],
    }, insets.bottom)}>
      <Tab.Screen name="Home" component={AccountantDashboard} options={{ title: 'Dashboard' }} />
      {sub.canReadWorkspace(user?.role) && sub.canRead('BASIC_FEES') && <Tab.Screen name="Collect" component={FeeCollectionScreen} options={{ title: canCollect ? 'Fee Collection' : 'Fee Overview' }} />}
      {sub.canReadWorkspace(user?.role) && sub.canRead('CORE') && <Tab.Screen name="Notices" component={NoticesScreen} />}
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
      <Text style={s.msg}>Use this app with a teacher or accountant account.</Text>
      <TouchableOpacity style={s.btn} onPress={logout}><Text style={s.btnText}>Log out</Text></TouchableOpacity>
    </View>
  );
}

const stackFeature: Record<string, Feature> = {
  Notices: 'CORE', Calendar: 'CORE', Students: 'CORE', ExamRoutine: 'CORE',
  Observations: 'OBSERVATIONS', ReportCards: 'CORE', Results: 'CORE',
  AdminAttendance: 'CORE', StudentsLookup: 'BASIC_FEES', Reports: 'ADVANCED_FEES',
  ReportCashBook: 'ADVANCED_FEES', ReportDefaulters: 'ADVANCED_FEES',
  ReportPayments: 'ADVANCED_FEES', ReportMonthly: 'ADVANCED_FEES',
};
function stackLayout({ children, route }: any) {
  if (route.name === 'Teacher' || route.name === 'Accountant' || route.name === 'SchoolSubscription') return <>{children}</>;
  return <SubscriptionPage feature={stackFeature[route.name]}>{children}</SubscriptionPage>;
}

export default function RootNavigator() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (user?.role === 'PARENT') return <ParentScreen key={user.id} />;
  const supportedRole = user && ['TEACHER', 'ACCOUNTANT', 'ADMIN'].includes(user.role);
  const needsActivation = (user?.role === 'TEACHER' || user?.role === 'ACCOUNTANT') && user.emailVerified !== true;
  if (supportedRole && !needsActivation) return <SubscriptionProvider key={user!.id}><SubscribedNavigator /></SubscriptionProvider>;
  return <NavigationTree />;
}

function SubscribedNavigator() {
  const { refresh } = useSubscription();
  return <NavigationTree onNavigationChange={() => void refresh()} subscribed />;
}

function NavigationTree({ onNavigationChange, subscribed = false }: { onNavigationChange?: () => void; subscribed?: boolean }) {
  const { user } = useAuth();
  const needsActivation = (user?.role === 'TEACHER' || user?.role === 'ACCOUNTANT') && user.emailVerified !== true;
  return (
    <NavigationContainer onStateChange={onNavigationChange} theme={{ ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: Colors.primary, background: Colors.surface, card: Colors.white, text: Colors.text, border: Colors.border, notification: Colors.danger } }}>
      <Stack.Navigator screenLayout={subscribed ? stackLayout : undefined} screenOptions={{ headerShown: false }}>
        {!user ? <Stack.Screen name="Login" component={LoginScreen} />
          : needsActivation ? <Stack.Screen name="StaffActivation" component={StaffActivationScreen} />
          : user.role === 'TEACHER' ? (
            <>
              <Stack.Screen name="Teacher" component={TeacherTabs} />
              {/* Reached from the dashboard's "Notices" quick action (teachers have no Notices tab). */}
              <Stack.Screen
                name="Notices"
                component={NoticesScreen}
                options={{ headerShown: true, title: 'Notices', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
              <Stack.Screen
                name="Calendar"
                component={CalendarScreen}
                options={{ headerShown: true, title: 'Calendar', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
              <Stack.Screen
                name="Students"
                component={StudentsScreen}
                options={{ headerShown: true, title: 'My Students', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
              <Stack.Screen
                name="ExamRoutine"
                component={ExamRoutineScreen}
                options={{ headerShown: true, title: 'Exam Routine', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
              <Stack.Screen
                name="Observations"
                component={ObservationsScreen}
                options={{ headerShown: true, title: 'Observations', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
              <Stack.Screen
                name="ReportCards"
                component={ReportCardsScreen}
                options={{ headerShown: true, title: 'Report Cards', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
              {/* Class teachers mark an exam complete here; reached from the dashboard. */}
              <Stack.Screen
                name="Results"
                component={ResultsScreen}
                options={{ headerShown: true, title: 'Results', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
            </>
          )
          : user.role === 'ACCOUNTANT' || user.role === 'ADMIN' ? (
            <>
              <Stack.Screen name="Accountant" component={AccountantTabs} />
              {user.role === 'ADMIN' && <Stack.Screen name="SchoolSubscription" component={SchoolSubscriptionScreen} options={{headerShown:true,title:'Subscription plans',headerStyle:{backgroundColor:Colors.white},headerTintColor:Colors.text}}/>}
              {user.role === 'ADMIN' && (
                <Stack.Screen
                  name="AdminAttendance"
                  component={AdminAttendanceScreen}
                  options={{ headerShown: true, title: 'Today’s Attendance', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
                />
              )}
              <Stack.Screen name="StudentsLookup" component={StudentsLookupScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text, title: 'Students' }} />
              <Stack.Screen name="Reports" component={ReportsMenuScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text, title: 'Reports' }} />
              <Stack.Screen name="ReportCashBook" component={CashBookScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text, title: 'Daily Cash Book' }} />
              <Stack.Screen name="ReportDefaulters" component={DefaultersScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text, title: 'Fee Defaulters' }} />
              <Stack.Screen name="ReportPayments" component={PaymentHistoryScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text, title: 'Payment History' }} />
              <Stack.Screen name="ReportMonthly" component={MonthlySummaryScreen} options={{ headerShown: true, headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text, title: 'Monthly Summary' }} />
              <Stack.Screen
                name="Calendar"
                component={CalendarScreen}
                options={{ headerShown: true, title: 'Calendar', headerStyle: { backgroundColor: Colors.white }, headerTintColor: Colors.text }}
              />
            </>
          )
          : <Stack.Screen name="Wrong" component={WrongAppScreen} />}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const s = StyleSheet.create({
  tabIcon: { width: 48, height: 30, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  tabIconActive: { backgroundColor: Colors.primaryTint },
  wrongApp: { flex: 1, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center', padding: Spacing.xxxl, gap: Spacing.lg },
  icon: { fontSize: 64 }, title: { fontSize: 24, fontWeight: FontWeight.bold as any, color: Colors.text },
  msg: { fontSize: FontSize.md, color: Colors.textMuted, textAlign: 'center', lineHeight: 24 },
  btn: { backgroundColor: Colors.danger, paddingHorizontal: Spacing.xxxl, paddingVertical: Spacing.md, borderRadius: 8, marginTop: Spacing.md },
  btnText: { color: Colors.white, fontWeight: FontWeight.bold as any, fontSize: FontSize.md },
});
