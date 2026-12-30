import type { Request,Response } from 'express';
import { sendSuccess } from '../../shared/http/response';
import { getSchoolId } from '../auth/auth';
import * as service from './subscription.service';
export async function current(req:Request,res:Response){res.set('Cache-Control','no-store');const access=await service.getSchoolEntitlements(getSchoolId(req)); if(req.user?.role==='ADMIN'){const planCatalog=await service.listPlanConfigs();sendSuccess(res,{...access,planCatalog});}else{sendSuccess(res,{plan:null,status:access.readOnly?'EXPIRED':'ACTIVE',readOnly:access.readOnly,features:access.features,readableFeatures:access.readableFeatures});}}
export async function configs(_req:Request,res:Response){res.set('Cache-Control','no-store');sendSuccess(res,await service.listPlanConfigs());}
export async function saveConfig(req:Request,res:Response){sendSuccess(res,await service.updatePlanConfig(service.planSchema.parse(req.params.plan),service.planConfigSchema.parse(req.body),req.user!.userId));}
export async function detail(req:Request,res:Response){res.set('Cache-Control','no-store');sendSuccess(res,await service.getSchoolSubscription(req.params.id));}
export async function update(req:Request,res:Response){sendSuccess(res,await service.updateSchoolSubscription(req.params.id,req.user!.userId,service.subscriptionActionSchema.parse(req.body)));}
