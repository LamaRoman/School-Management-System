jest.mock("../../config/env",()=>({env:{RESEND_API_KEY:"synthetic-mock",RESEND_FROM:"Zentara <test@example.test>"}}));
import { deliverFeeDocument } from "../../modules/fees/email/feeDocumentEmail.transport";
const content={subject:"Fee receipt",text:"Synthetic test",html:"<p>Synthetic test</p>"};
const recipient="guardian@synthetic.test";
let mock:jest.SpyInstance;
beforeEach(()=>{mock=jest.spyOn(global,"fetch");delete process.env.FEE_DOCUMENT_EMAIL_DISABLED});
afterEach(()=>{mock.mockRestore();delete process.env.FEE_DOCUMENT_EMAIL_DISABLED});
it("makes one direct, idempotent provider call only to the selected recipient",async()=>{
 mock.mockResolvedValue(new Response(JSON.stringify({id:"synthetic"}),{status:200}));
 expect(await deliverFeeDocument(recipient,content,"manual-request")).toEqual({status:"ACCEPTED",providerId:"synthetic"});
 expect(mock).toHaveBeenCalledTimes(1);
 const [url,options]=mock.mock.calls[0];expect(url).toBe("https://api.resend.com/emails");
 expect(options.headers["Idempotency-Key"]).toBe("manual-request");
 expect(JSON.parse(options.body)).toEqual({from:"Zentara <test@example.test>",to:[recipient],...content});
});
it.each([[400,"REJECTED"],[429,"REJECTED"],[500,"UNKNOWN"],[409,"UNKNOWN"]])("does not retry HTTP %s",async(status,expected)=>{
 mock.mockResolvedValue(new Response("",{status:Number(status)}));
 expect(await deliverFeeDocument(recipient,content,"manual-request")).toEqual({status:expected});
 expect(mock).toHaveBeenCalledTimes(1);
});
it("does not retry a timeout or ambiguous acceptance",async()=>{
 mock.mockRejectedValue(new Error("network"));
 expect(await deliverFeeDocument(recipient,content,"manual-request")).toEqual({status:"UNKNOWN"});
 expect(mock).toHaveBeenCalledTimes(1);
});
it("stays disabled without sending when the switch is off",async()=>{
 process.env.FEE_DOCUMENT_EMAIL_DISABLED="true";
 expect(await deliverFeeDocument(recipient,content,"manual-request")).toEqual({status:"REJECTED"});
 expect(mock).not.toHaveBeenCalled();
});
