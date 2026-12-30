import React from 'react';
import {ScrollView,View,Text,StyleSheet,TouchableOpacity} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useAuth} from '../../hooks/useAuth';
import {useSubscription} from '../../hooks/useSubscription';
import {PLAN_COMPARISON,planComparisonInheritance,planLabel,canViewPlanDetails} from '../../utils/subscription';
import {SubscriptionBanner} from '../../components/SubscriptionAccess';
import {Colors,Spacing,FontSize,Radius} from '../../theme';
const money=(n:number)=>'NPR '+Math.round(n).toLocaleString('en-NP');
export default function SchoolSubscriptionScreen(){
 const {user}=useAuth();const sub=useSubscription();
 if(!canViewPlanDetails(user?.role))return null;
 return <ScrollView style={s.page} contentContainerStyle={s.content}><SubscriptionBanner always/>
 <Text style={s.title}>Compare plans</Text><Text style={s.detail}>Review published prices and included features. Contact Zentara to request a trial, upgrade or renewal.</Text>
 {sub.entitlement?.planCatalog ? PLAN_COMPARISON.map(item=>{
  const config=sub.entitlement?.planCatalog?.find(p=>p.plan===item.plan);if(!config)return null;
  const bands=[['Up to 300 students',config.monthlyPrice,config.annualPrice],['301–600 students',config.midMonthlyPrice,config.midAnnualPrice],['601–1,000 students',config.largeMonthlyPrice,config.largeAnnualPrice]] as const;
  return <View key={item.plan} style={[s.card,sub.entitlement?.plan===item.plan&&s.selected]}>
   <View style={s.heading}><Text style={s.plan}>{planLabel(item.plan)}</Text>{sub.entitlement?.plan===item.plan&&<Text style={s.badge}>Current access</Text>}</View>
   <View style={s.priceBox}>{bands.map(([label,monthly,annual])=><View key={label} style={s.priceRow}><Text style={s.detail}>{label}</Text><Text style={s.price}>{money(monthly)}/mo · {money(annual)}/yr</Text></View>)}<Text style={s.detail}>Above 1,000 students: custom quote</Text></View>
   {planComparisonInheritance(item.plan)&&<Text style={s.inherited}>{planComparisonInheritance(item.plan)}</Text>}
   {item.features.map(feature=><View key={feature} style={s.feature}><Ionicons name="checkmark-circle-outline" color={Colors.primary} size={19}/><Text style={s.featureText}>{feature}</Text></View>)}
   {item.plan!=='BASIC'&&<Text style={s.detail}>{config.trialDays? `Default trial: ${config.trialDays} days. Ask about eligibility.`:'Ask about trial availability.'}</Text>}
   {item.plan==='PRO'&&<Text style={s.detail}>Default website media: {config.galleryQuotaMb} MiB. Individual quotas may vary.</Text>}
  </View>
 }):<TouchableOpacity accessibilityRole="button" onPress={()=>void sub.refresh(true,true)} style={s.card}><Text style={s.price}>{sub.error?'Could not load plans. Tap to retry.':'Loading plan details…'}</Text></TouchableOpacity>}
 <Text style={s.detail}>Indicative published prices. This page does not initiate a plan change or take payment.</Text>
 </ScrollView>
}
const s=StyleSheet.create({page:{flex:1,backgroundColor:Colors.surface},content:{padding:Spacing.lg,gap:Spacing.md,paddingBottom:Spacing.xxxl},title:{fontSize:FontSize.xl,fontWeight:'700',color:Colors.text},detail:{fontSize:FontSize.sm,color:Colors.textMuted,lineHeight:21},card:{backgroundColor:Colors.white,borderRadius:Radius.lg,borderWidth:1,borderColor:Colors.border,padding:Spacing.lg,gap:Spacing.md},selected:{borderColor:Colors.primary,borderWidth:2},heading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:Spacing.sm},plan:{fontSize:FontSize.xl,color:Colors.text,fontWeight:'700'},badge:{padding:Spacing.sm,backgroundColor:Colors.primaryTint,color:Colors.primaryDark,borderRadius:Radius.md,fontWeight:'600'},priceBox:{backgroundColor:Colors.surface,borderRadius:Radius.md,padding:Spacing.md,gap:Spacing.md},priceRow:{gap:Spacing.xs},price:{fontSize:FontSize.md,fontWeight:'600',color:Colors.text},inherited:{fontSize:FontSize.sm,fontWeight:'700',color:Colors.primaryDark},feature:{flexDirection:'row',gap:Spacing.sm,alignItems:'flex-start'},featureText:{flex:1,color:Colors.text,fontSize:FontSize.sm,lineHeight:21}});
